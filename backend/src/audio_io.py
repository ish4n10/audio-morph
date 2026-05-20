"""Audio loading, conversion, saving, and shape helpers."""

from __future__ import annotations

from pathlib import Path

import librosa
import numpy as np
import soundfile as sf


def load_audio(
    path: Path,
    sample_rate: int | None = None,
    mono: bool = False,
    duration_seconds: float | None = None,
) -> tuple[np.ndarray, int]:
    """Load audio as mono `(samples,)` or stereo `(samples, channels)`."""

    audio, loaded_sr = librosa.load(
        str(path),
        sr=sample_rate,
        mono=mono,
        duration=duration_seconds,
    )

    if mono:
        return audio.astype(np.float32), loaded_sr

    if audio.ndim == 1:
        stereo = np.stack([audio, audio], axis=-1)
        return stereo.astype(np.float32), loaded_sr

    return audio.T.astype(np.float32), loaded_sr


def save_audio(path: Path, audio: np.ndarray, sample_rate: int) -> None:
    """Write audio as float WAV/FLAC/etc while preserving current levels."""

    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(path), audio.astype(np.float32), sample_rate, subtype="FLOAT")


def ensure_mono(audio: np.ndarray) -> np.ndarray:
    """Convert stereo `(samples, 2)` to mono `(samples,)` by averaging."""

    if audio.ndim == 1:
        return audio.astype(np.float32, copy=False)
    return audio.mean(axis=1).astype(np.float32, copy=False)


def ensure_stereo(audio: np.ndarray) -> np.ndarray:
    """Convert mono `(samples,)` to stereo `(samples, 2)`."""

    if audio.ndim == 2:
        return audio.astype(np.float32, copy=False)
    return np.column_stack([audio, audio]).astype(np.float32, copy=False)


def safe_normalize(audio: np.ndarray, ceiling: float = 0.98) -> np.ndarray:
    """Rescale only when the signal would otherwise clip."""

    peak = float(np.max(np.abs(audio))) if audio.size else 0.0
    if peak > 1.0:
        audio = audio / peak * ceiling
    return audio.astype(np.float32, copy=False)


def clamp_time_range(
    length_samples: int,
    sample_rate: int,
    start: float | None,
    end: float | None,
) -> tuple[int, int]:
    """Convert optional time values to a safe sample slice."""

    start_seconds = 0.0 if start is None else max(0.0, start)
    end_seconds = length_samples / sample_rate if end is None else max(0.0, end)

    start_index = min(length_samples, int(start_seconds * sample_rate))
    end_index = min(length_samples, int(end_seconds * sample_rate))

    if end_index < start_index:
        start_index, end_index = end_index, start_index

    return start_index, end_index
