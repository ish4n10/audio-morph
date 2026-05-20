"""Audio processing routes."""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, File, Form, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse

from src.audio_io import load_audio, save_audio
from src.config import (
    DEFAULT_BASS_CUTOFF_HZ,
    DEFAULT_REVERB_DECAY_SECONDS,
    DEFAULT_REVERB_MIX,
)
from src.effects import apply_8d, apply_bass_boost, apply_equalizer, apply_reverb

router = APIRouter()

PREVIEW_ROOT = Path(".api-temp")
PREVIEW_UPLOADS = PREVIEW_ROOT / "uploads"
PREVIEW_RENDERS = PREVIEW_ROOT / "renders"


def ensure_preview_dirs() -> None:
    """Create the temporary upload and render folders."""

    PREVIEW_UPLOADS.mkdir(parents=True, exist_ok=True)
    PREVIEW_RENDERS.mkdir(parents=True, exist_ok=True)


def safe_name(name: str) -> str:
    """Create a filesystem-safe filename."""

    return "".join(char if char.isalnum() or char in "._-" else "_" for char in name)


def parse_eq_gains(raw_value: str) -> list[float]:
    """Parse a comma-separated EQ gain string into fixed band gains."""

    values = [part.strip() for part in raw_value.split(",") if part.strip()]
    if not values:
        return []

    try:
        return [float(value) for value in values]
    except ValueError as error:  # pragma: no cover - request validation path
        raise HTTPException(status_code=422, detail="Invalid eq_gains payload.") from error


@router.post("/render-eq", response_model=None)
async def render_equalized_audio(
    file: UploadFile = File(...),
    bass_gain_db: float = Form(0.0),
    bass_cutoff_hz: float = Form(DEFAULT_BASS_CUTOFF_HZ),
    eq_gains: str = Form("0,0,0,0,0,0,0"),
    reverb_mix: float = Form(DEFAULT_REVERB_MIX),
    reverb_decay_seconds: float = Form(DEFAULT_REVERB_DECAY_SECONDS),
    effect_8d_speed: float = Form(0.55),
    effect_8d_depth: float = Form(0.0),
) -> Response:
    """Render a backend-processed bass boost, EQ, reverb, and optional 8D preview."""

    try:
        ensure_preview_dirs()

        source_name = safe_name(file.filename or "uploaded_song.wav")
        token = uuid4().hex
        upload_path = PREVIEW_UPLOADS / f"{token}-{source_name}"
        output_path = PREVIEW_RENDERS / f"{token}-{Path(source_name).stem}-processed.wav"

        upload_bytes = await file.read()
        upload_path.write_bytes(upload_bytes)

        audio, sample_rate = load_audio(upload_path, sample_rate=None, mono=False)
        processed = apply_bass_boost(audio, sample_rate, bass_gain_db, bass_cutoff_hz)
        processed = apply_equalizer(processed, sample_rate, parse_eq_gains(eq_gains))
        processed = apply_reverb(processed, sample_rate, reverb_mix, reverb_decay_seconds)
        if effect_8d_depth > 0.0:
            processed = apply_8d(
                processed,
                sample_rate,
                speed=max(0.05, effect_8d_speed),
                depth=min(max(effect_8d_depth, 0.0), 1.0),
            )
        save_audio(output_path, processed, sample_rate)

        return FileResponse(
            path=output_path,
            media_type="audio/wav",
            filename=output_path.name,
            headers={
                "X-Bass-Gain-Db": f"{bass_gain_db:.2f}",
                "X-Bass-Cutoff-Hz": f"{bass_cutoff_hz:.2f}",
                "X-Eq-Gains": eq_gains,
                "X-Reverb-Mix": f"{reverb_mix:.2f}",
                "X-Reverb-Decay": f"{reverb_decay_seconds:.2f}",
                "X-8D-Speed": f"{effect_8d_speed:.2f}",
                "X-8D-Depth": f"{effect_8d_depth:.2f}",
            },
        )
    except HTTPException:
        raise
    except Exception as error:  # pragma: no cover - local preview path
        return JSONResponse({"error": str(error)}, status_code=500)
