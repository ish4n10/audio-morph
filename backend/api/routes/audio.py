"""Audio processing routes."""

from __future__ import annotations

import json
from pathlib import Path
import shutil
import subprocess
from uuid import uuid4

import numpy as np
from fastapi import APIRouter, File, Form, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse

from src.audio_io import load_audio, save_audio
from src.config import (
    DEFAULT_BASS_CUTOFF_HZ,
    DEFAULT_REVERB_DECAY_SECONDS,
    DEFAULT_REVERB_MIX,
)
from src.effects import apply_8d, apply_bass_boost, apply_equalizer, apply_reverb
from src.stem_analysis import (
    analyze_uploaded_audio,
    create_analysis_session,
    load_analysis_metadata,
    load_session_stems,
    mix_stems,
    resolve_target_stem_name,
)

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


def parse_timeline_filters(raw_value: str | None) -> list[dict[str, object]]:
    """Parse optional timeline filter JSON."""

    if not raw_value:
        return []

    try:
        parsed = json.loads(raw_value)
    except json.JSONDecodeError as error:  # pragma: no cover - request validation path
        raise HTTPException(status_code=422, detail="Invalid timeline_filters payload.") from error

    if not isinstance(parsed, list):
        raise HTTPException(status_code=422, detail="timeline_filters must be a list.")

    return [item for item in parsed if isinstance(item, dict)]


def clamp_region(
    length_samples: int,
    sample_rate: int,
    start_seconds: float,
    end_seconds: float,
) -> tuple[int, int]:
    """Convert seconds to a safe sample slice."""

    start_index = max(0, min(length_samples, int(max(0.0, start_seconds) * sample_rate)))
    end_index = max(0, min(length_samples, int(max(0.0, end_seconds) * sample_rate)))
    if end_index < start_index:
        start_index, end_index = end_index, start_index
    return start_index, end_index


def apply_filter_chain(
    audio: np.ndarray,
    sample_rate: int,
    bass_gain_db: float,
    bass_cutoff_hz: float,
    effect_8d_speed: float,
    effect_8d_depth: float,
    eq_gains: list[float],
    reverb_mix: float,
    reverb_decay_seconds: float,
) -> np.ndarray:
    """Apply the current API effect stack to one audio slice."""

    processed = apply_bass_boost(audio, sample_rate, bass_gain_db, bass_cutoff_hz)
    processed = apply_equalizer(processed, sample_rate, eq_gains)
    processed = apply_reverb(processed, sample_rate, reverb_mix, reverb_decay_seconds)
    if effect_8d_depth > 0.0:
        processed = apply_8d(
            processed,
            sample_rate,
            speed=max(0.05, effect_8d_speed),
            depth=min(max(effect_8d_depth, 0.0), 1.0),
        )
    return processed


def parse_stem_settings(raw_value: str | None) -> dict[str, dict[str, object]]:
    """Parse a JSON map of per-stem live settings."""

    if not raw_value:
        return {}

    try:
        parsed = json.loads(raw_value)
    except json.JSONDecodeError as error:  # pragma: no cover - request validation path
        raise HTTPException(status_code=422, detail="Invalid stem_settings payload.") from error

    if not isinstance(parsed, dict):
        raise HTTPException(status_code=422, detail="stem_settings must be an object.")

    return {
        str(key): value
        for key, value in parsed.items()
        if isinstance(key, str) and isinstance(value, dict)
    }


def render_stem_settings_mix(
    stems: dict[str, np.ndarray],
    sample_rate: int,
    stem_settings: dict[str, dict[str, object]],
) -> np.ndarray:
    """Render a full mix from per-stem settings."""

    processed_stems = {name: audio.copy() for name, audio in stems.items()}

    full_mix_settings = stem_settings.get("full_mix")
    if full_mix_settings:
        processed = mix_stems(processed_stems)
        return apply_filter_chain(
            processed,
            sample_rate,
            float(full_mix_settings.get("bassGain", 0.0)),
            float(full_mix_settings.get("bassCutoff", DEFAULT_BASS_CUTOFF_HZ)),
            float(full_mix_settings.get("eightDSpeed", 0.55)),
            float(full_mix_settings.get("eightDDepth", 0.0)) / 100.0,
            [float(value) for value in full_mix_settings.get("eqGains", [])],
            float(full_mix_settings.get("reverbMix", 0.0)) / 100.0,
            float(full_mix_settings.get("reverbDecay", DEFAULT_REVERB_DECAY_SECONDS)),
        )

    for target_stem, settings in stem_settings.items():
        if target_stem == "full_mix":
            continue

        resolved_stem_name = resolve_target_stem_name(target_stem)
        if resolved_stem_name is None or resolved_stem_name not in processed_stems:
            continue

        processed_stems[resolved_stem_name] = apply_filter_chain(
            processed_stems[resolved_stem_name],
            sample_rate,
            float(settings.get("bassGain", 0.0)),
            float(settings.get("bassCutoff", DEFAULT_BASS_CUTOFF_HZ)),
            float(settings.get("eightDSpeed", 0.55)),
            float(settings.get("eightDDepth", 0.0)) / 100.0,
            [float(value) for value in settings.get("eqGains", [])],
            float(settings.get("reverbMix", 0.0)) / 100.0,
            float(settings.get("reverbDecay", DEFAULT_REVERB_DECAY_SECONDS)),
        )

    return mix_stems(processed_stems)


def build_stem_urls(session_id: str, available_stems: list[str]) -> dict[str, str]:
    """Build public URLs for each separated stem in one session."""

    return {
        stem_name: f"/api/v1/audio/sessions/{session_id}/stems/{stem_name}"
        for stem_name in available_stems
    }


@router.post("/analyze-upload")
async def analyze_upload(
    file: UploadFile = File(...),
    model_name: str = Form("htdemucs"),
    device: str = Form("cpu"),
) -> dict[str, object]:
    """Upload one file, analyze stems once, and return selectable stem options."""

    try:
        ensure_preview_dirs()
        source_name = file.filename or "uploaded_song.wav"
        session_id, session_dir, source_path = create_analysis_session(source_name)
        upload_bytes = await file.read()
        source_path.write_bytes(upload_bytes)
        metadata = analyze_uploaded_audio(
            source_path=source_path,
            session_dir=session_dir,
            stems_dir=session_dir / "stems",
            model_name=model_name,
            device=device,
        )
        metadata["stem_urls"] = build_stem_urls(
            str(metadata["session_id"]),
            [str(stem_name) for stem_name in metadata.get("available_stems", [])],
        )
        return metadata
    except Exception as error:  # pragma: no cover - local analysis path
        return JSONResponse({"error": str(error)}, status_code=500)


@router.get("/sessions/{session_id}")
def get_analysis_session(session_id: str) -> dict[str, object]:
    """Return one previously analyzed session and its downloadable stem URLs."""

    try:
        metadata = load_analysis_metadata(session_id)
    except FileNotFoundError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error

    metadata["stem_urls"] = build_stem_urls(
        session_id,
        [str(stem_name) for stem_name in metadata.get("available_stems", [])],
    )
    return metadata


@router.get("/sessions/{session_id}/stems/{stem_name}", response_model=None)
def get_stem_audio(session_id: str, stem_name: str) -> Response:
    """Serve one separated stem file for live client-side playback."""

    try:
        metadata = load_analysis_metadata(session_id)
    except FileNotFoundError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error

    available_stems = {str(item) for item in metadata.get("available_stems", [])}
    if stem_name not in available_stems:
        raise HTTPException(
            status_code=404,
            detail=f"Stem `{stem_name}` is not available for session `{session_id}`.",
        )

    stem_path = Path(".api-temp") / "sessions" / session_id / "stems" / f"{stem_name}.wav"
    if not stem_path.exists():
        raise HTTPException(status_code=404, detail=f"Stem file not found: {stem_name}")

    return FileResponse(path=stem_path, media_type="audio/wav", filename=stem_path.name)


@router.post("/render-eq", response_model=None)
async def render_equalized_audio(
    session_id: str = Form(...),
    target_stem: str = Form("full_mix"),
    bass_gain_db: float = Form(0.0),
    bass_cutoff_hz: float = Form(DEFAULT_BASS_CUTOFF_HZ),
    eq_gains: str = Form("0,0,0,0,0,0,0"),
    reverb_mix: float = Form(DEFAULT_REVERB_MIX),
    reverb_decay_seconds: float = Form(DEFAULT_REVERB_DECAY_SECONDS),
    effect_8d_speed: float = Form(0.55),
    effect_8d_depth: float = Form(0.0),
    timeline_filters: str | None = Form(None),
) -> Response:
    """Render a backend-processed preview from a cached analysis session."""

    try:
        ensure_preview_dirs()
        token = uuid4().hex
        stems, sample_rate = load_session_stems(session_id)
        parsed_eq_gains = parse_eq_gains(eq_gains)
        parsed_timeline_filters = parse_timeline_filters(timeline_filters)
        source_stem_name = resolve_target_stem_name(target_stem)
        if source_stem_name is not None and source_stem_name not in stems:
            raise HTTPException(
                status_code=404,
                detail=f"Stem `{target_stem}` is not available for this session.",
            )

        output_path = PREVIEW_RENDERS / f"{token}-{session_id}-{target_stem}-processed.wav"

        processed_stems = {name: audio.copy() for name, audio in stems.items()}
        if parsed_timeline_filters:
            for region in parsed_timeline_filters:
                region_target = str(region.get("target_stem", "full_mix"))
                region_stem_name = resolve_target_stem_name(region_target)
                if region_stem_name is None:
                    continue
                if region_stem_name not in processed_stems:
                    continue

                region_audio = processed_stems[region_stem_name]
                start_index, end_index = clamp_region(
                    len(region_audio),
                    sample_rate,
                    float(region.get("start", 0.0)),
                    float(region.get("end", 0.0)),
                )
                if end_index <= start_index:
                    continue

                segment = region_audio[start_index:end_index]
                processed_segment = apply_filter_chain(
                    segment,
                    sample_rate,
                    float(region.get("bass_gain_db", 0.0)),
                    float(region.get("bass_cutoff_hz", DEFAULT_BASS_CUTOFF_HZ)),
                    float(region.get("effect_8d_speed", 0.55)),
                    float(region.get("effect_8d_depth", 0.0)),
                    [float(value) for value in region.get("eq_gains", [])],
                    float(region.get("reverb_mix", 0.0)),
                    float(region.get("reverb_decay_seconds", DEFAULT_REVERB_DECAY_SECONDS)),
                )
                region_audio[start_index:end_index] = processed_segment

            processed = mix_stems(processed_stems)
        elif source_stem_name is None:
            processed = mix_stems(processed_stems)
            processed = apply_filter_chain(
                processed,
                sample_rate,
                bass_gain_db,
                bass_cutoff_hz,
                effect_8d_speed,
                effect_8d_depth,
                parsed_eq_gains,
                reverb_mix,
                reverb_decay_seconds,
            )
        else:
            target_audio = processed_stems[source_stem_name]
            target_audio = apply_filter_chain(
                target_audio,
                sample_rate,
                bass_gain_db,
                bass_cutoff_hz,
                effect_8d_speed,
                effect_8d_depth,
                parsed_eq_gains,
                reverb_mix,
                reverb_decay_seconds,
            )
            processed_stems[source_stem_name] = target_audio
            processed = mix_stems(processed_stems)
        save_audio(output_path, processed, sample_rate)

        return FileResponse(
            path=output_path,
            media_type="audio/wav",
            filename=output_path.name,
            headers={
                "X-Bass-Gain-Db": f"{bass_gain_db:.2f}",
                "X-Bass-Cutoff-Hz": f"{bass_cutoff_hz:.2f}",
                "X-Target-Stem": target_stem,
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


@router.post("/export-mp3", response_model=None)
async def export_audio_mp3(
    session_id: str = Form(...),
    stem_settings: str = Form(...),
) -> Response:
    """Render the current live mix and convert it to MP3 with ffmpeg.

    If ffmpeg is not available locally, fall back to returning the rendered WAV.
    """

    try:
        ensure_preview_dirs()
        stems, sample_rate = load_session_stems(session_id)
        parsed_stem_settings = parse_stem_settings(stem_settings)
        token = uuid4().hex
        wav_path = PREVIEW_RENDERS / f"{token}-{session_id}-export.wav"
        mp3_path = PREVIEW_RENDERS / f"{token}-{session_id}-export.mp3"

        rendered_audio = render_stem_settings_mix(stems, sample_rate, parsed_stem_settings)
        save_audio(wav_path, rendered_audio, sample_rate)

        if shutil.which("ffmpeg") is None:
            return FileResponse(
                path=wav_path,
                media_type="audio/wav",
                filename=wav_path.name,
                headers={"X-Export-Format": "wav"},
            )

        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(wav_path),
                "-codec:a",
                "libmp3lame",
                "-q:a",
                "2",
                str(mp3_path),
            ],
            check=True,
            capture_output=True,
            text=True,
        )

        return FileResponse(
            path=mp3_path,
            media_type="audio/mpeg",
            filename=mp3_path.name,
            headers={"X-Export-Format": "mp3"},
        )
    except HTTPException:
        raise
    except subprocess.CalledProcessError as error:  # pragma: no cover - local export path
        raise HTTPException(
            status_code=500,
            detail=error.stderr.strip() or "ffmpeg failed during MP3 export.",
        ) from error
    except Exception as error:  # pragma: no cover - local export path
        return JSONResponse({"error": str(error)}, status_code=500)
