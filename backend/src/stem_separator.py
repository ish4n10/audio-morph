"""Demucs stem separation isolated from the rest of the prototype."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import torch
from demucs.apply import BagOfModels, apply_model
from demucs.audio import convert_audio
from demucs.pretrained import get_model

from .audio_io import load_audio, save_audio
from .config import (
    MODEL_CACHE_DIR,
    OUTPUTS_DIR,
    STEMS_DIRNAME,
    TEST_RENDER_LIMIT_SECONDS,
    WORKING_SAMPLE_RATE,
)
from .models import StemBundle


def prepare_input_tensor(input_path: Path) -> torch.Tensor:
    """Load audio and convert it to a stereo tensor for Demucs."""

    audio, sample_rate = load_audio(
        input_path,
        sample_rate=None,
        mono=False,
        duration_seconds=TEST_RENDER_LIMIT_SECONDS,
    )
    channels_first = torch.tensor(audio.T, dtype=torch.float32)
    return convert_audio(
        wav=channels_first,
        from_samplerate=sample_rate,
        to_samplerate=WORKING_SAMPLE_RATE,
        channels=2,
    )


def _tensor_to_stereo_audio(audio_tensor: torch.Tensor) -> np.ndarray:
    """Convert Demucs channel-first tensor to `(samples, 2)` numpy audio."""

    return audio_tensor.detach().cpu().numpy().T.astype(np.float32, copy=False)


def configure_model_cache() -> Path:
    """Force Demucs/Torch model downloads into a repo-local cache directory."""

    cache_dir = MODEL_CACHE_DIR.resolve()
    cache_dir.mkdir(parents=True, exist_ok=True)
    torch.hub.set_dir(str(cache_dir))
    return cache_dir


def separate_stems(
    input_path: Path,
    model_name: str,
    device: str,
    output_root: Path | None = None,
) -> StemBundle:
    """Run Demucs and store separated stems under `outputs/<song>/stems/`."""

    output_root = output_root or OUTPUTS_DIR
    song_dir = output_root / input_path.stem
    stems_dir = song_dir / STEMS_DIRNAME
    stems_dir.mkdir(parents=True, exist_ok=True)

    configure_model_cache()
    model = get_model(model_name)
    is_bag_model = isinstance(model, BagOfModels)
    model.cpu()
    model.eval()

    demucs_input = prepare_input_tensor(input_path)
    if model.samplerate != WORKING_SAMPLE_RATE or model.audio_channels != 2:
        demucs_input = convert_audio(
            wav=demucs_input,
            from_samplerate=WORKING_SAMPLE_RATE,
            to_samplerate=model.samplerate,
            channels=model.audio_channels,
        )

    ref = demucs_input.mean(0)
    ref_mean = ref.mean()
    ref_std = ref.std().clamp_min(1e-8)
    normalized_input = (demucs_input - ref_mean) / ref_std

    separated = apply_model(
        model,
        normalized_input[None],
        device=device,
        shifts=1,
        split=True,
        overlap=0.25,
        progress=True,
    )[0]
    separated = separated * ref_std
    separated = separated + ref_mean

    stems: dict[str, np.ndarray] = {}
    for stem_name, stem_tensor in zip(model.sources, separated):
        stem_audio = _tensor_to_stereo_audio(stem_tensor)
        stems[stem_name] = stem_audio
        save_audio(stems_dir / f"{stem_name}.wav", stem_audio, model.samplerate)

    if not stems:
        raise RuntimeError("Demucs did not return any stems.")

    return StemBundle(
        input_path=input_path,
        song_dir=song_dir,
        stems_dir=stems_dir,
        sample_rate=model.samplerate,
        stems=stems,
        model_name=model_name,
        model_sources=list(model.sources),
        is_bag_model=is_bag_model,
    )
