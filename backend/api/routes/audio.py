"""Audio processing routes."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
import shutil
import subprocess
from uuid import uuid4

import numpy as np
from fastapi import APIRouter, File, Form, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from starlette.concurrency import run_in_threadpool

from src.audio_io import load_audio, save_audio
from src.config import (
    DEFAULT_BASS_CUTOFF_HZ,
    DEFAULT_REVERB_DECAY_SECONDS,
    DEFAULT_REVERB_MIX,
)
from src.effects import apply_8d, apply_bass_boost, apply_equalizer, apply_reverb
from src.link_import import (
    download_audio_from_link,
    estimate_link_source_size_bytes,
    get_ffmpeg_location,
    is_youtube_auth_error,
    write_youtube_cookie_file,
)
from src.runtime_limits import (
    BusyError,
    acquire_analysis_slot,
    acquire_download_slot,
)
from src.stem_analysis import (
    DEFAULT_DEMO_SESSION_ID,
    DEFAULT_DEMO_SOURCE_SESSION_ID,
    analyze_uploaded_audio,
    create_analysis_session,
    ensure_default_demo_session,
    load_analysis_metadata,
    load_session_stems,
    mix_stems,
    resolve_target_stem_name,
    resolve_session_dir,
    write_analysis_metadata,
)

LOGGER = logging.getLogger(__name__)
router = APIRouter()

PREVIEW_ROOT = Path(".api-temp")
PREVIEW_UPLOADS = PREVIEW_ROOT / "uploads"
PREVIEW_RENDERS = PREVIEW_ROOT / "renders"
PREVIEW_SESSIONS = PREVIEW_ROOT / "sessions"
DEFAULT_TEMP_DIR_LIMIT_BYTES = int(os.getenv("AUDIO_MORPH_TEMP_LIMIT_BYTES", str(100 * 1024 * 1024)))
DEFAULT_STORAGE_CAP_BYTES = int(
    os.getenv("AUDIO_MORPH_STORAGE_CAP_BYTES", str(50 * 1024 * 1024 * 1024))
)
DEFAULT_SOURCE_FILE_LIMIT_BYTES = int(
    os.getenv("AUDIO_MORPH_MAX_SOURCE_FILE_BYTES", str(1024 * 1024 * 1024))
)
DEFAULT_ANALYSIS_STORAGE_MULTIPLIER = max(
    1.0, float(os.getenv("AUDIO_MORPH_ANALYSIS_STORAGE_MULTIPLIER", "6.0"))
)
UPLOAD_STREAM_CHUNK_BYTES = 1024 * 1024
PROTECTED_DEMO_SESSION_IDS = {
    DEFAULT_DEMO_SESSION_ID,
    DEFAULT_DEMO_SOURCE_SESSION_ID,
}
CONFIGURED_DEMO_SESSION_ID = os.getenv(
    "AUDIO_MORPH_DEMO_SESSION_ID",
    DEFAULT_DEMO_SESSION_ID,
)


def ensure_preview_dirs() -> None:
    """Create the temporary upload and render folders."""

    PREVIEW_UPLOADS.mkdir(parents=True, exist_ok=True)
    PREVIEW_RENDERS.mkdir(parents=True, exist_ok=True)
    PREVIEW_SESSIONS.mkdir(parents=True, exist_ok=True)
    enforce_temp_storage_limits()


def format_bytes(value: int) -> str:
    """Format a byte count into a short human-readable string."""

    units = ("B", "KB", "MB", "GB", "TB")
    size = float(max(0, value))
    unit_index = 0
    while size >= 1024.0 and unit_index < len(units) - 1:
        size /= 1024.0
        unit_index += 1
    return f"{size:.1f} {units[unit_index]}"


def path_size_bytes(path: Path) -> int:
    """Measure one file or directory recursively."""

    if not path.exists():
        return 0
    if path.is_file():
        return path.stat().st_size
    return sum(
        child.stat().st_size
        for child in path.rglob("*")
        if child.is_file()
    )


def preview_root_size_bytes() -> int:
    """Measure the current temp footprint used by this backend."""

    return path_size_bytes(PREVIEW_ROOT)


def enforce_directory_limit(
    root: Path,
    limit_bytes: int,
    *,
    protected_names: set[str] | None = None,
) -> None:
    """Delete oldest entries in one temp folder until it fits the size limit."""

    protected_names = protected_names or set()
    if not root.exists():
        return

    entries = [entry for entry in root.iterdir() if entry.name not in protected_names]
    total_size = sum(path_size_bytes(entry) for entry in entries)
    if total_size <= limit_bytes:
        return

    entries.sort(key=lambda entry: entry.stat().st_mtime)
    for entry in entries:
        if total_size <= limit_bytes:
            break

        entry_size = path_size_bytes(entry)
        if entry.is_dir():
            shutil.rmtree(entry, ignore_errors=True)
        else:
            try:
                entry.unlink()
            except FileNotFoundError:
                entry_size = 0
        total_size -= entry_size


def enforce_temp_storage_limits(protected_session_ids: set[str] | None = None) -> None:
    """Keep render and session temp storage under the configured limit."""

    enforce_directory_limit(PREVIEW_RENDERS, DEFAULT_TEMP_DIR_LIMIT_BYTES)
    protected_sessions = set(PROTECTED_DEMO_SESSION_IDS)
    if CONFIGURED_DEMO_SESSION_ID:
        protected_sessions.add(CONFIGURED_DEMO_SESSION_ID)
    if protected_session_ids:
        protected_sessions.update(protected_session_ids)
    enforce_directory_limit(
        PREVIEW_SESSIONS,
        DEFAULT_TEMP_DIR_LIMIT_BYTES,
        protected_names=protected_sessions,
    )


def reject_if_source_too_large(source_size_bytes: int, context_label: str) -> None:
    """Reject one source file when it exceeds the configured per-file limit."""

    if source_size_bytes <= DEFAULT_SOURCE_FILE_LIMIT_BYTES:
        return

    raise HTTPException(
        status_code=413,
        detail=(
            f"{context_label} is too large for this backend. "
            f"Maximum allowed size is {format_bytes(DEFAULT_SOURCE_FILE_LIMIT_BYTES)}, "
            f"but received about {format_bytes(source_size_bytes)}."
        ),
    )


def reject_if_storage_budget_exceeded(
    source_size_bytes: int,
    context_label: str,
    *,
    multiplier: float = DEFAULT_ANALYSIS_STORAGE_MULTIPLIER,
) -> None:
    """Reject work that would exceed the configured backend storage budget."""

    current_usage = preview_root_size_bytes()
    projected_required = int(max(1, source_size_bytes) * max(1.0, multiplier))
    if current_usage + projected_required <= DEFAULT_STORAGE_CAP_BYTES:
        return

    remaining_budget = max(0, DEFAULT_STORAGE_CAP_BYTES - current_usage)
    raise HTTPException(
        status_code=413,
        detail=(
            f"{context_label} would exceed this backend's storage budget. "
            f"Available temp space is about {format_bytes(remaining_budget)}, "
            f"but this job may require about {format_bytes(projected_required)} "
            "after download, separation, and temporary renders."
        ),
    )


async def persist_upload_with_limits(file: UploadFile, destination: Path) -> int:
    """Stream one uploaded file to disk while enforcing backend size limits."""

    total_bytes = 0
    destination.parent.mkdir(parents=True, exist_ok=True)
    try:
        with destination.open("wb") as handle:
            while True:
                chunk = await file.read(UPLOAD_STREAM_CHUNK_BYTES)
                if not chunk:
                    break
                total_bytes += len(chunk)
                reject_if_source_too_large(total_bytes, "This upload")
                handle.write(chunk)
    except Exception:
        try:
            destination.unlink()
        except FileNotFoundError:
            pass
        raise
    finally:
        await file.close()

    reject_if_storage_budget_exceeded(total_bytes, "This upload")
    return total_bytes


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


def build_source_url(session_id: str) -> str:
    """Build the public URL for the original session source audio."""

    return f"/api/v1/audio/sessions/{session_id}/source"


def build_demo_stem_urls(available_stems: list[str]) -> dict[str, str]:
    """Build stable demo URLs for each separated stem."""

    return {
        stem_name: f"/api/v1/audio/demo-session/stems/{stem_name}"
        for stem_name in available_stems
    }


def build_demo_source_url() -> str:
    """Build the stable demo URL for the original source audio."""

    return "/api/v1/audio/demo-session/source"


def existing_available_stems(session_id: str, available_stems: list[str]) -> list[str]:
    """Return only stems that physically exist for one session."""

    stems_dir = resolve_session_dir(session_id) / "stems"
    return [
        stem_name
        for stem_name in available_stems
        if (stems_dir / f"{stem_name}.wav").exists()
    ]


def hydrate_session_payload(
    session_id: str,
    metadata: dict[str, object],
    *,
    use_demo_urls: bool = False,
) -> dict[str, object]:
    """Normalize one session payload for frontend consumption."""

    normalized = dict(metadata)
    available_stems = existing_available_stems(
        session_id,
        [str(stem_name) for stem_name in metadata.get("available_stems", [])],
    )
    normalized["session_id"] = session_id
    normalized["available_stems"] = available_stems
    normalized["stem_urls"] = (
        build_demo_stem_urls(available_stems)
        if use_demo_urls
        else build_stem_urls(session_id, available_stems)
    )
    normalized["source_audio_url"] = (
        build_demo_source_url() if use_demo_urls else build_source_url(session_id)
    )
    return normalized


def guess_media_type(path: Path) -> str:
    """Guess a basic media type from the file extension."""

    extension = path.suffix.lower()
    if extension == ".wav":
        return "audio/wav"
    if extension == ".mp3":
        return "audio/mpeg"
    if extension in {".m4a", ".mp4"}:
        return "audio/mp4"
    if extension == ".opus":
        return "audio/ogg"
    return "application/octet-stream"


def resolve_ffmpeg_binary() -> Path | None:
    """Return the best available ffmpeg executable path, if any."""

    try:
        ffmpeg_root = get_ffmpeg_location()
    except RuntimeError:
        ffmpeg_path = shutil.which("ffmpeg")
        return Path(ffmpeg_path) if ffmpeg_path else None

    if ffmpeg_root.is_file():
        return ffmpeg_root

    binary_name = "ffmpeg.exe" if ffmpeg_root.joinpath("ffmpeg.exe").exists() else "ffmpeg"
    candidate = ffmpeg_root / binary_name
    return candidate if candidate.exists() else None


def ffmpeg_file_response(
    wav_path: Path,
    mp3_path: Path,
    download_stem: str,
) -> FileResponse:
    """Convert a WAV render to MP3 when ffmpeg exists, else return WAV."""

    ffmpeg_binary = resolve_ffmpeg_binary()
    if ffmpeg_binary is None:
        return FileResponse(
            path=wav_path,
            media_type="audio/wav",
            filename=wav_path.name,
            headers={
                "X-Export-Format": "wav",
                "X-Export-Source": download_stem,
            },
        )

    subprocess.run(
        [
            str(ffmpeg_binary),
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
    enforce_temp_storage_limits()

    return FileResponse(
        path=mp3_path,
        media_type="audio/mpeg",
        filename=mp3_path.name,
        headers={
            "X-Export-Format": "mp3",
            "X-Export-Source": download_stem,
        },
    )


@router.post("/analyze-upload")
async def analyze_upload(
    file: UploadFile = File(...),
    model_name: str = Form("htdemucs"),
    device: str = Form("cpu"),
) -> dict[str, object]:
    """Upload one file, analyze stems once, and return selectable stem options."""

    session_dir: Path | None = None
    try:
        ensure_preview_dirs()
        source_name = file.filename or "uploaded_song.wav"
        session_id, session_dir, source_path = create_analysis_session(source_name)
        await persist_upload_with_limits(file, source_path)
        def run_analysis() -> dict[str, object]:
            with acquire_analysis_slot():
                return analyze_uploaded_audio(
                    source_path=source_path,
                    session_dir=session_dir,
                    stems_dir=session_dir / "stems",
                    model_name=model_name,
                    device=device,
                )

        metadata = await run_in_threadpool(run_analysis)
        session_id = str(metadata["session_id"])
        enforce_temp_storage_limits({session_id})
        return hydrate_session_payload(session_id, metadata)
    except HTTPException:
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        raise
    except BusyError as error:
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        return JSONResponse({"error": str(error)}, status_code=429)
    except Exception as error:  # pragma: no cover - local analysis path
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        LOGGER.exception("Audio request failed")
        return JSONResponse({"error": str(error)}, status_code=500)


@router.post("/analyze-link")
def analyze_link(
    source_url: str = Form(...),
    model_name: str = Form("htdemucs"),
    device: str = Form("cpu"),
    youtube_cookies: str = Form(""),
) -> dict[str, object]:
    """Download one supported external link and analyze it like an uploaded file."""

    session_dir: Path | None = None
    cookie_file: Path | None = None
    try:
        cookie_file = write_youtube_cookie_file(youtube_cookies)
        ensure_preview_dirs()
        session_id, session_dir, _ = create_analysis_session("linked-source.wav")
        estimated_size = estimate_link_source_size_bytes(source_url, cookie_file)
        if estimated_size is not None:
            reject_if_source_too_large(estimated_size, "This link")
            reject_if_storage_budget_exceeded(estimated_size, "This link")
        with acquire_download_slot():
            source_path = download_audio_from_link(source_url, session_dir, cookie_file)
        source_size_bytes = source_path.stat().st_size
        reject_if_source_too_large(source_size_bytes, "This link")
        reject_if_storage_budget_exceeded(source_size_bytes, "This link")
        with acquire_analysis_slot():
            metadata = analyze_uploaded_audio(
                source_path=source_path,
                session_dir=session_dir,
                stems_dir=session_dir / "stems",
                model_name=model_name,
                device=device,
            )
        metadata["source_url"] = source_url
        session_id = str(metadata["session_id"])
        enforce_temp_storage_limits({session_id})
        return hydrate_session_payload(session_id, metadata)
    except HTTPException:
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        raise
    except BusyError as error:
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        return JSONResponse({"error": str(error)}, status_code=429)
    except subprocess.TimeoutExpired as error:  # pragma: no cover - local download path
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        return JSONResponse(
            {"error": "The link import timed out. Please retry with a shorter or more stable source."},
            status_code=504,
        )
    except ValueError as error:
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        return JSONResponse({"error": str(error)}, status_code=400)
    except Exception as error:  # pragma: no cover - local download path
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        if is_youtube_auth_error(str(error)):
            return JSONResponse(
                {
                    "error": "YouTube needs a fresh sign-in cookie to import this link.",
                    "code": "youtube_auth_required",
                },
                status_code=403,
            )
        LOGGER.exception("Audio request failed")
        return JSONResponse({"error": str(error)}, status_code=500)
    finally:
        if cookie_file is not None:
            cookie_file.unlink(missing_ok=True)


@router.post("/download-link")
def download_link(
    source_url: str = Form(...),
    youtube_cookies: str = Form(""),
) -> dict[str, object]:
    """Download a supported external link and return a playable original track URL."""

    session_dir: Path | None = None
    cookie_file: Path | None = None
    try:
        cookie_file = write_youtube_cookie_file(youtube_cookies)
        ensure_preview_dirs()
        session_id, session_dir, _ = create_analysis_session("linked-source.wav")
        estimated_size = estimate_link_source_size_bytes(source_url, cookie_file)
        if estimated_size is not None:
            reject_if_source_too_large(estimated_size, "This link")
            reject_if_storage_budget_exceeded(estimated_size, "This link", multiplier=1.0)
        with acquire_download_slot():
            source_path = download_audio_from_link(source_url, session_dir, cookie_file)
        source_size_bytes = source_path.stat().st_size
        reject_if_source_too_large(source_size_bytes, "This link")
        reject_if_storage_budget_exceeded(
            source_size_bytes,
            "This link",
            multiplier=1.0,
        )
        metadata = {
            "session_id": session_id,
            "source_path": str(source_path),
            "source_name": source_path.name,
            "source_url": source_url,
            "status": "downloaded",
            "available_stems": [],
            "stem_options": [{"value": "full_mix", "label": "Full Mix"}],
        }
        write_analysis_metadata(session_dir, metadata)
        enforce_temp_storage_limits({session_id})
        return hydrate_session_payload(session_id, metadata)
    except HTTPException:
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        raise
    except BusyError as error:
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        return JSONResponse({"error": str(error)}, status_code=429)
    except subprocess.TimeoutExpired as error:  # pragma: no cover - local download path
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        return JSONResponse(
            {"error": "The link import timed out. Please retry with a shorter or more stable source."},
            status_code=504,
        )
    except ValueError as error:
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        return JSONResponse({"error": str(error)}, status_code=400)
    except Exception as error:  # pragma: no cover - local download path
        if session_dir is not None:
            shutil.rmtree(session_dir, ignore_errors=True)
        if is_youtube_auth_error(str(error)):
            return JSONResponse(
                {
                    "error": "YouTube needs a fresh sign-in cookie to import this link.",
                    "code": "youtube_auth_required",
                },
                status_code=403,
            )
        LOGGER.exception("Audio request failed")
        return JSONResponse({"error": str(error)}, status_code=500)
    finally:
        if cookie_file is not None:
            cookie_file.unlink(missing_ok=True)


@router.post("/analyze-session")
def analyze_existing_session(
    session_id: str = Form(...),
    model_name: str = Form("htdemucs"),
    device: str = Form("cpu"),
) -> dict[str, object]:
    """Analyze stems for an existing downloaded session source."""

    try:
        ensure_preview_dirs()
        metadata = load_analysis_metadata(session_id)
        session_dir = resolve_session_dir(session_id)
        source_path = Path(str(metadata.get("source_path", "")))
        if not source_path.exists():
            raise FileNotFoundError("Downloaded source audio could not be found for analysis.")
        source_size_bytes = source_path.stat().st_size
        reject_if_source_too_large(source_size_bytes, "This link")
        reject_if_storage_budget_exceeded(source_size_bytes, "This link")

        with acquire_analysis_slot():
            analyzed_metadata = analyze_uploaded_audio(
                source_path=source_path,
                session_dir=session_dir,
                stems_dir=session_dir / "stems",
                model_name=model_name,
                device=device,
            )
        analyzed_session_id = str(analyzed_metadata["session_id"])
        enforce_temp_storage_limits({analyzed_session_id})
        return hydrate_session_payload(analyzed_session_id, analyzed_metadata)
    except HTTPException:
        raise
    except BusyError as error:
        return JSONResponse({"error": str(error)}, status_code=429)
    except Exception as error:  # pragma: no cover - local analysis path
        LOGGER.exception("Audio request failed")
        return JSONResponse({"error": str(error)}, status_code=500)


@router.get("/sessions/{session_id}", response_model=None)
def get_analysis_session(session_id: str) -> Response:
    """Return one previously analyzed session and its downloadable stem URLs."""

    try:
        metadata = load_analysis_metadata(session_id)
    except FileNotFoundError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error

    return JSONResponse(
        hydrate_session_payload(session_id, metadata),
        headers={"Cache-Control": "no-store"},
    )


@router.get("/demo-session", response_model=None)
def get_demo_session() -> Response:
    """Return the built-in demo session for first-time visitors."""

    try:
        demo_session_id = (
            DEFAULT_DEMO_SESSION_ID
            if CONFIGURED_DEMO_SESSION_ID == DEFAULT_DEMO_SESSION_ID
            else CONFIGURED_DEMO_SESSION_ID
        )
        if demo_session_id == DEFAULT_DEMO_SESSION_ID:
            ensure_default_demo_session()
        metadata = load_analysis_metadata(demo_session_id)
    except FileNotFoundError as error:
        raise HTTPException(
            status_code=404,
            detail="The default demo session is not available on this server.",
        ) from error

    metadata = hydrate_session_payload(demo_session_id, metadata, use_demo_urls=True)
    metadata["is_demo"] = True
    return JSONResponse(metadata, headers={"Cache-Control": "no-store"})


@router.get("/demo-session/source", response_model=None)
def get_demo_source_audio() -> Response:
    """Serve the original demo source audio through a stable demo URL."""

    demo_session_id = (
        DEFAULT_DEMO_SESSION_ID
        if CONFIGURED_DEMO_SESSION_ID == DEFAULT_DEMO_SESSION_ID
        else CONFIGURED_DEMO_SESSION_ID
    )
    return get_source_audio(demo_session_id)


@router.get("/demo-session/stems/{stem_name}", response_model=None)
def get_demo_stem_audio(stem_name: str) -> Response:
    """Serve one demo stem through a stable demo URL."""

    demo_session_id = (
        DEFAULT_DEMO_SESSION_ID
        if CONFIGURED_DEMO_SESSION_ID == DEFAULT_DEMO_SESSION_ID
        else CONFIGURED_DEMO_SESSION_ID
    )
    return get_stem_audio(demo_session_id, stem_name)


@router.get("/sessions/{session_id}/source", response_model=None)
def get_source_audio(session_id: str) -> Response:
    """Serve the original uploaded or downloaded source audio for one session."""

    try:
        metadata = load_analysis_metadata(session_id)
    except FileNotFoundError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error

    source_path = Path(str(metadata.get("source_path", "")))
    if not source_path.exists():
        raise HTTPException(status_code=404, detail="Source audio file not found.")

    return FileResponse(
        path=source_path,
        media_type=guess_media_type(source_path),
        filename=source_path.name,
        headers={"Accept-Ranges": "bytes", "Cache-Control": "no-store"},
    )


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

    stem_path = resolve_session_dir(session_id) / "stems" / f"{stem_name}.wav"
    if not stem_path.exists():
        raise HTTPException(status_code=404, detail=f"Stem file not found: {stem_name}")

    return FileResponse(
        path=stem_path,
        media_type="audio/wav",
        filename=stem_path.name,
        headers={"Accept-Ranges": "bytes", "Cache-Control": "no-store"},
    )


@router.post("/render-eq", response_model=None)
def render_equalized_audio(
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
        enforce_temp_storage_limits()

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
        LOGGER.exception("Audio request failed")
        return JSONResponse({"error": str(error)}, status_code=500)


@router.post("/export-mp3", response_model=None)
def export_audio_mp3(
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
        enforce_temp_storage_limits()
        return ffmpeg_file_response(wav_path, mp3_path, "backend-render")
    except HTTPException:
        raise
    except subprocess.CalledProcessError as error:  # pragma: no cover - local export path
        raise HTTPException(
            status_code=500,
            detail=error.stderr.strip() or "ffmpeg failed during MP3 export.",
        ) from error
    except Exception as error:  # pragma: no cover - local export path
        LOGGER.exception("Audio request failed")
        return JSONResponse({"error": str(error)}, status_code=500)


@router.post("/export-wav", response_model=None)
def export_audio_wav(
    session_id: str = Form(...),
    stem_settings: str = Form(...),
) -> Response:
    """Render the current mix and return it directly as WAV."""

    try:
        ensure_preview_dirs()
        stems, sample_rate = load_session_stems(session_id)
        parsed_stem_settings = parse_stem_settings(stem_settings)
        token = uuid4().hex
        wav_path = PREVIEW_RENDERS / f"{token}-{session_id}-export.wav"

        rendered_audio = render_stem_settings_mix(stems, sample_rate, parsed_stem_settings)
        save_audio(wav_path, rendered_audio, sample_rate)
        enforce_temp_storage_limits()
        return FileResponse(
            path=wav_path,
            media_type="audio/wav",
            filename=wav_path.name,
            headers={
                "X-Export-Format": "wav",
                "X-Export-Source": "backend-render",
            },
        )
    except HTTPException:
        raise
    except Exception as error:  # pragma: no cover - local export path
        LOGGER.exception("Audio request failed")
        return JSONResponse({"error": str(error)}, status_code=500)


@router.post("/transcode-mp3", response_model=None)
async def transcode_frontend_mix(
    audio_file: UploadFile = File(...),
    base_name: str = Form("audio-morph-live-mix"),
) -> Response:
    """Convert a frontend-rendered live mix into MP3, with WAV fallback."""

    try:
        ensure_preview_dirs()
        token = uuid4().hex
        safe_base = safe_name(base_name or "audio-morph-live-mix")
        wav_path = PREVIEW_RENDERS / f"{token}-{safe_base}.wav"
        mp3_path = PREVIEW_RENDERS / f"{token}-{safe_base}.mp3"

        wav_path.write_bytes(await audio_file.read())
        enforce_temp_storage_limits()
        return ffmpeg_file_response(wav_path, mp3_path, "frontend-live-mix")
    except HTTPException:
        raise
    except subprocess.CalledProcessError as error:  # pragma: no cover - local export path
        raise HTTPException(
            status_code=500,
            detail=error.stderr.strip() or "ffmpeg failed during MP3 export.",
        ) from error
    except Exception as error:  # pragma: no cover - local export path
        LOGGER.exception("Audio request failed")
        return JSONResponse({"error": str(error)}, status_code=500)
