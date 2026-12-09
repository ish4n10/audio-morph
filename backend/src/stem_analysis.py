"""Stem analysis and session helpers for the current API."""

from __future__ import annotations

import json
import logging
from pathlib import Path
import shutil
from threading import Lock
import time
from typing import Any
from uuid import uuid4

import numpy as np

from .audio_io import load_audio, save_audio

SESSIONS_ROOT = Path(".api-temp") / "sessions"
DEMO_LIBRARY_ROOT = Path("demo-session")
DEFAULT_DEMO_SOURCE_SESSION_ID = "9381283c93974896908a6f0fdaa01b5e"
DEFAULT_DEMO_SESSION_ID = "default"
MODEL_CACHE: dict[str, Any] = {}
MODEL_CACHE_LOCK = Lock()
DEMO_SESSION_LOCK = Lock()
LOGGER = logging.getLogger(__name__)
STEM_OPTIONS = [
    {"value": "full_mix", "label": "Full Mix"},
    {"value": "vocals", "label": "Vocals"},
    {"value": "drums", "label": "Drums"},
    {"value": "bass", "label": "Bass"},
    {"value": "synth", "label": "Synth (approx)"},
    {"value": "other", "label": "Other"},
]


def write_json_atomic(path: Path, payload: dict[str, object]) -> None:
    """Write JSON atomically so readers never see a partial file."""

    temp_path = path.with_suffix(f"{path.suffix}.tmp")
    temp_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    temp_path.replace(path)


def create_analysis_session(file_name: str) -> tuple[str, Path, Path]:
    """Create a new analysis session directory structure."""

    session_id = uuid4().hex
    session_dir = SESSIONS_ROOT / session_id
    stems_dir = session_dir / "stems"
    session_dir.mkdir(parents=True, exist_ok=True)
    stems_dir.mkdir(parents=True, exist_ok=True)
    return session_id, session_dir, session_dir / safe_name(file_name)


def resolve_session_dir(session_id: str) -> Path:
    """Resolve one session id to its directory, including the default demo alias."""

    if session_id == DEFAULT_DEMO_SESSION_ID:
        ensure_default_demo_session()
    return SESSIONS_ROOT / session_id


def ensure_default_demo_session() -> Path:
    """Ensure the stable `default` demo session folder exists."""

    with DEMO_SESSION_LOCK:
        demo_dir = SESSIONS_ROOT / DEFAULT_DEMO_SESSION_ID
        source_dir = DEMO_LIBRARY_ROOT / DEFAULT_DEMO_SESSION_ID
        if not source_dir.exists():
            source_dir = SESSIONS_ROOT / DEFAULT_DEMO_SOURCE_SESSION_ID
        if not source_dir.exists():
            raise FileNotFoundError(
                "Default demo assets were not found in the tracked demo library "
                f"or legacy session `{DEFAULT_DEMO_SOURCE_SESSION_ID}`."
            )

        metadata_path = demo_dir / "analysis.json"
        if not demo_dir.exists() or not metadata_path.exists():
            temp_demo_dir = demo_dir.with_name(f"{DEFAULT_DEMO_SESSION_ID}.tmp")
            if temp_demo_dir.exists():
                shutil.rmtree(temp_demo_dir, ignore_errors=True)

            demo_dir.parent.mkdir(parents=True, exist_ok=True)
            shutil.copytree(source_dir, temp_demo_dir)
            if demo_dir.exists():
                shutil.rmtree(demo_dir, ignore_errors=True)
            temp_demo_dir.replace(demo_dir)
            metadata_path = demo_dir / "analysis.json"

        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        source_name = str(metadata.get("source_name", "demo-track.wav"))
        metadata["session_id"] = DEFAULT_DEMO_SESSION_ID
        metadata["source_path"] = str(demo_dir / source_name)
        write_json_atomic(metadata_path, metadata)
        return demo_dir


def safe_name(name: str) -> str:
    """Create a filesystem-safe filename."""

    return "".join(char if char.isalnum() or char in "._-" else "_" for char in name)


def analyze_uploaded_audio(
    source_path: Path,
    session_dir: Path,
    stems_dir: Path,
    model_name: str = "htdemucs",
    device: str = "cpu",
) -> dict[str, object]:
    """Run Demucs separation and persist stems for later target-specific renders."""

    stems = separate_stems_with_demucs(source_path, model_name=model_name, device=device)
    sample_rate = int(stems["sample_rate"])
    stem_map = stems["stems"]

    for stem_name, stem_audio in stem_map.items():
        save_audio(
            stems_dir / f"{stem_name}.wav",
            stem_audio,
            sample_rate,
            subtype="PCM_16",
        )

    previous_metadata: dict[str, object] = {}
    metadata_path = session_dir / "analysis.json"
    if metadata_path.exists():
        previous_metadata = json.loads(metadata_path.read_text(encoding="utf-8"))

    metadata = {
        **previous_metadata,
        "session_id": session_dir.name,
        "source_path": str(source_path),
        "source_name": source_path.name,
        "sample_rate": sample_rate,
        "available_stems": sorted(stem_map.keys()),
        "stem_options": STEM_OPTIONS,
        "status": "ready",
        "notes": {
            "synth": "Synth is approximated from Demucs `other` because the model has no dedicated synth stem."
        },
    }
    write_json_atomic(metadata_path, metadata)
    return metadata


def write_analysis_metadata(session_dir: Path, metadata: dict[str, object]) -> None:
    """Persist partial or complete session metadata."""

    write_json_atomic(session_dir / "analysis.json", metadata)


def load_analysis_metadata(session_id: str) -> dict[str, object]:
    """Load a previously written session metadata file."""

    metadata_path = resolve_session_dir(session_id) / "analysis.json"
    if not metadata_path.exists():
        raise FileNotFoundError(f"Analysis session not found: {session_id}")

    for attempt in range(3):
        try:
            return json.loads(metadata_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            if session_id == DEFAULT_DEMO_SESSION_ID:
                ensure_default_demo_session()
            if attempt == 2:
                raise
            time.sleep(0.1 * (attempt + 1))

    raise FileNotFoundError(f"Analysis session could not be read: {session_id}")


def load_session_stems(session_id: str) -> tuple[dict[str, np.ndarray], int]:
    """Load separated stem files for a session."""

    metadata = load_analysis_metadata(session_id)
    stems_dir = resolve_session_dir(session_id) / "stems"
    sample_rate = int(metadata["sample_rate"])
    stems: dict[str, np.ndarray] = {}

    for stem_name in metadata["available_stems"]:
        stem_path = stems_dir / f"{stem_name}.wav"
        if stem_path.exists():
            stem_audio, _ = load_audio(stem_path, sample_rate=None, mono=False)
            stems[str(stem_name)] = stem_audio

    return stems, sample_rate


def resolve_target_stem_name(target_stem: str) -> str | None:
    """Map a UI target to the actual stored stem name."""

    if target_stem == "full_mix":
        return None
    if target_stem == "synth":
        return "other"
    return target_stem


def mix_stems(stems: dict[str, np.ndarray]) -> np.ndarray:
    """Sum stems into one stereo mix, trimming to the shortest common length."""

    if not stems:
        raise ValueError("No stems were provided for mixing.")

    min_length = min(stem.shape[0] for stem in stems.values())
    mix = np.zeros_like(next(iter(stems.values()))[:min_length], dtype=np.float32)
    for stem_audio in stems.values():
        mix += stem_audio[:min_length].astype(np.float32)
    return mix


def get_cached_demucs_model(model_name: str):
    """Load a Demucs model once per process and reuse it across requests."""

    from demucs.pretrained import get_model

    with MODEL_CACHE_LOCK:
        cached_model = MODEL_CACHE.get(model_name)
        if cached_model is None:
            cached_model = get_model(model_name)
            cached_model.cpu()
            cached_model.eval()
            MODEL_CACHE[model_name] = cached_model
        return cached_model


def warm_backend_assets(model_name: str = "htdemucs") -> None:
    """Warm demo assets and the Demucs model cache in the background."""

    try:
        ensure_default_demo_session()
    except Exception:  # pragma: no cover - startup best-effort path
        LOGGER.exception("Could not warm the default demo session.")

    try:
        get_cached_demucs_model(model_name)
    except Exception:  # pragma: no cover - startup best-effort path
        LOGGER.exception("Could not warm the Demucs model cache.")


def separate_stems_with_demucs(
    source_path: Path,
    model_name: str = "htdemucs",
    device: str = "cpu",
) -> dict[str, object]:
    """Separate stems using Demucs, decoding audio locally first.

    The import is lazy so the API can still start even if Demucs is not yet
    installed in the environment.
    """

    import torch
    from demucs.apply import BagOfModels, apply_model
    from demucs.audio import convert_audio

    from .audio_io import load_audio
    from .cpu_limits import container_cpu_count

    # Size torch's pool to the container's CPU quota, not the host's core count.
    torch.set_num_threads(container_cpu_count())

    working_sample_rate = 44_100
    audio, sample_rate = load_audio(
        source_path,
        sample_rate=None,
        mono=False,
    )

    if audio.ndim != 2 or audio.shape[1] != 2:
        raise ValueError("Demucs stem analysis requires stereo audio input.")

    audio_tensor = torch.tensor(audio.T, dtype=torch.float32)
    audio_tensor = convert_audio(
        wav=audio_tensor,
        from_samplerate=sample_rate,
        to_samplerate=working_sample_rate,
        channels=2,
    )

    model = get_cached_demucs_model(model_name)

    if model.samplerate != working_sample_rate or model.audio_channels != 2:
        audio_tensor = convert_audio(
            wav=audio_tensor,
            from_samplerate=working_sample_rate,
            to_samplerate=model.samplerate,
            channels=model.audio_channels,
        )

    reference = audio_tensor.mean(0)
    normalized = audio_tensor - reference.mean()
    normalized = normalized / reference.std()

    if isinstance(model, BagOfModels):
        pass

    sources = apply_model(
        model,
        normalized[None],
        device=device,
        shifts=1,
        split=True,
        overlap=0.25,
        progress=False,
    )[0]

    sources = sources * reference.std()
    sources = sources + reference.mean()
    stem_map = {
        stem_name: stem_tensor.detach().cpu().numpy().T.astype(np.float32)
        for stem_name, stem_tensor in zip(model.sources, sources)
    }
    return {"sample_rate": model.samplerate, "stems": stem_map}
