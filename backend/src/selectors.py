"""Target selection and tabla/percussion approximation logic."""

from __future__ import annotations

import librosa
import numpy as np
from scipy.signal import butter, sosfiltfilt

from .audio_io import ensure_stereo, save_audio
from .config import TABLA_BANDWIDTH_HZ, TABLA_CUTOFF_HZ
from .models import StemBundle, TargetSelection


def bandpass_audio(
    audio: np.ndarray,
    sample_rate: int,
    cutoff_hz: float,
    bandwidth_hz: float,
) -> np.ndarray:
    """Apply a simple band-pass filter around the requested region."""

    low = max(1.0, cutoff_hz - bandwidth_hz / 2.0)
    high = min(sample_rate / 2.0 - 1.0, cutoff_hz + bandwidth_hz / 2.0)

    if low >= high:
        raise ValueError("Invalid target band for the current sample rate.")

    sos = butter(4, [low, high], btype="bandpass", fs=sample_rate, output="sos")
    if audio.ndim == 1:
        return sosfiltfilt(sos, audio).astype(np.float32)
    return sosfiltfilt(sos, audio, axis=0).astype(np.float32)


def build_drums_percussive(bundle: StemBundle) -> np.ndarray:
    """Approximate percussion by keeping the percussive part of the drums stem."""

    drums = bundle.stems.get("drums")
    if drums is None:
        raise ValueError("The selected model did not output a `drums` stem.")

    stereo = ensure_stereo(drums)
    percussive_channels = [
        librosa.effects.percussive(stereo[:, channel]).astype(np.float32)
        for channel in range(stereo.shape[1])
    ]
    return np.column_stack(percussive_channels).astype(np.float32)


def build_tabla_like(bundle: StemBundle) -> np.ndarray:
    """Approximate tabla by filtering the percussive drums layer.

    This is not true tabla isolation. It is only a rough proxy built from:
    drums stem -> percussive extraction -> low-mid band emphasis.
    """

    percussive = build_drums_percussive(bundle)
    return bandpass_audio(
        percussive,
        bundle.sample_rate,
        cutoff_hz=TABLA_CUTOFF_HZ,
        bandwidth_hz=TABLA_BANDWIDTH_HZ,
    )


def _sum_stems(stems: dict[str, np.ndarray], include: list[str]) -> np.ndarray:
    available = [stems[name] for name in include if name in stems]
    if not available:
        raise ValueError(f"None of the requested stems were available: {include}.")

    mixed = np.zeros_like(available[0], dtype=np.float32)
    for audio in available:
        length = min(len(mixed), len(audio))
        mixed[:length] += audio[:length]
    return mixed.astype(np.float32)


def build_full_mix(bundle: StemBundle) -> np.ndarray:
    """Reconstruct the full song from the available Demucs stems."""

    included = [name for name in ["drums", "bass", "other", "vocals"] if name in bundle.stems]
    if not included:
        raise ValueError("No stems were available to reconstruct the song.")
    return ensure_stereo(_sum_stems(bundle.stems, included))


def _fit_lengths(*layers: np.ndarray) -> list[np.ndarray]:
    shortest = min(len(layer) for layer in layers)
    return [layer[:shortest] for layer in layers]


def select_target(bundle: StemBundle, resolved_target: str) -> TargetSelection:
    """Resolve a selected target into audio plus the mix to recombine with."""

    artifacts: dict[str, np.ndarray] = {}
    note = ""

    if resolved_target in {"drums", "bass", "vocals", "other"}:
        target_audio = bundle.stems.get(resolved_target)
        if target_audio is None:
            raise ValueError(f"Stem `{resolved_target}` is missing from Demucs output.")

        note = f"Direct Demucs stem: `{resolved_target}`."
        return TargetSelection(
            resolved_target=resolved_target,
            note=note,
            target_audio=ensure_stereo(target_audio),
            full_mix=build_full_mix(bundle),
            sample_rate=bundle.sample_rate,
        )

    if resolved_target == "drums_percussive":
        percussive = build_drums_percussive(bundle)
        artifacts["drums_percussive.wav"] = percussive
        note = (
            "Approximation: percussive component derived from the Demucs drums stem. "
            "The full original stem mix is preserved and only this layer is replaced."
        )
        return TargetSelection(
            resolved_target=resolved_target,
            note=note,
            target_audio=ensure_stereo(percussive),
            full_mix=build_full_mix(bundle),
            sample_rate=bundle.sample_rate,
            artifacts=artifacts,
        )

    if resolved_target == "tabla_like":
        percussive = build_drums_percussive(bundle)
        tabla_like = build_tabla_like(bundle)
        artifacts["drums_percussive.wav"] = percussive
        artifacts["tabla_poc.wav"] = tabla_like
        note = (
            "Approximation: tabla-like layer derived from drums stem, "
            "percussive extraction, and a rough band-pass. "
            "The full original stem mix is preserved and only this layer is replaced."
        )
        return TargetSelection(
            resolved_target=resolved_target,
            note=note,
            target_audio=ensure_stereo(tabla_like),
            full_mix=build_full_mix(bundle),
            sample_rate=bundle.sample_rate,
            artifacts=artifacts,
        )

    if resolved_target == "vocals_tabla_pair":
        vocals = bundle.stems.get("vocals")
        if vocals is None:
            raise ValueError("Stem `vocals` is missing from Demucs output.")

        percussive = build_drums_percussive(bundle)
        tabla_like = build_tabla_like(bundle)
        vocals_stereo, tabla_stereo = _fit_lengths(
            ensure_stereo(vocals),
            ensure_stereo(tabla_like),
        )
        combined_target = vocals_stereo + tabla_stereo
        artifacts["drums_percussive.wav"] = percussive
        artifacts["tabla_poc.wav"] = tabla_like
        note = (
            "Approximation: combined target made from the Demucs vocals stem plus the "
            "derived tabla-like layer. Useful for opposite-direction 8D prototyping."
        )
        return TargetSelection(
            resolved_target=resolved_target,
            note=note,
            target_audio=combined_target.astype(np.float32),
            full_mix=build_full_mix(bundle),
            sample_rate=bundle.sample_rate,
            artifacts=artifacts,
            layers={
                "vocals": vocals_stereo.astype(np.float32),
                "tabla_like": tabla_stereo.astype(np.float32),
            },
        )

    if resolved_target == "vocals_drums_pair":
        vocals = bundle.stems.get("vocals")
        drums = bundle.stems.get("drums")
        if vocals is None:
            raise ValueError("Stem `vocals` is missing from Demucs output.")
        if drums is None:
            raise ValueError("Stem `drums` is missing from Demucs output.")

        vocals_stereo, drums_stereo = _fit_lengths(
            ensure_stereo(vocals),
            ensure_stereo(drums),
        )
        combined_target = vocals_stereo + drums_stereo
        note = (
            "Combined target made from the real Demucs vocals stem plus the real Demucs "
            "drums stem. Useful for opposite-direction 8D processing while leaving bass "
            "and other unchanged."
        )
        return TargetSelection(
            resolved_target=resolved_target,
            note=note,
            target_audio=combined_target.astype(np.float32),
            full_mix=build_full_mix(bundle),
            sample_rate=bundle.sample_rate,
            layers={
                "vocals": vocals_stereo.astype(np.float32),
                "drums": drums_stereo.astype(np.float32),
            },
        )

    raise ValueError(f"Unsupported resolved target `{resolved_target}`.")


def save_selection_artifacts(bundle: StemBundle, selection: TargetSelection) -> list[str]:
    """Write derived selector artifacts such as `tabla_poc.wav`."""

    written_paths: list[str] = []
    for filename, audio in selection.artifacts.items():
        output_path = bundle.stems_dir / filename
        save_audio(output_path, audio, selection.sample_rate)
        written_paths.append(str(output_path))
    return written_paths
