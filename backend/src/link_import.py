"""Download one supported external audio source into a local session."""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlparse

from .runtime_limits import DOWNLOAD_TIMEOUT_SECONDS


YOUTUBE_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "youtu.be",
    "www.youtu.be",
}
SPOTIFY_HOSTS = {
    "open.spotify.com",
    "spotify.com",
    "www.spotify.com",
}
TOOLS_ROOT = Path(__file__).resolve().parents[1] / "bin" / "ffmpeg"
SPOTDL_HOME = Path(__file__).resolve().parents[1] / ".tool-state"
YTDLP_ATTEMPTS = 3
MAX_COOKIE_TEXT_BYTES = 256 * 1024
COOKIE_DOMAIN_SUFFIXES = ("youtube.com", "google.com", "googlevideo.com")
NETSCAPE_HEADER = "# Netscape HTTP Cookie File"


def write_youtube_cookie_file(cookie_text: str | None) -> Path | None:
    """Write user-supplied cookies (Netscape cookies.txt) to a private temp file.

    Only YouTube/Google cookie lines are kept. The caller must delete the file.
    Returns None when no cookies were supplied.
    """

    if not cookie_text or not cookie_text.strip():
        return None
    if len(cookie_text.encode("utf-8", errors="ignore")) > MAX_COOKIE_TEXT_BYTES:
        raise ValueError("The cookie text is too large.")

    kept: list[str] = []
    for raw_line in cookie_text.splitlines():
        line = raw_line.strip("\r\n")
        if not line or line.startswith("#") and not line.startswith("#HttpOnly_"):
            continue
        fields = line.split("\t")
        if len(fields) != 7:
            continue
        domain = fields[0].removeprefix("#HttpOnly_").lstrip(".").lower()
        if any(domain == suffix or domain.endswith("." + suffix) for suffix in COOKIE_DOMAIN_SUFFIXES):
            kept.append(line)
    if not kept:
        raise ValueError(
            "The cookie text is not a valid cookies.txt export with YouTube cookies."
        )

    fd, name = tempfile.mkstemp(prefix="ytcookies-", suffix=".txt")
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(NETSCAPE_HEADER + "\n" + "\n".join(kept) + "\n")
    return Path(name)


def is_youtube_auth_error(message: str) -> bool:
    """Return whether a yt-dlp error means YouTube wants a (new) signed-in cookie."""

    lowered = message.lower()
    return (
        "confirm you" in lowered and "not a bot" in lowered
    ) or "cookies are no longer valid" in lowered or (
        "sign in" in lowered and "cookies" in lowered
    )


def detect_link_provider(url: str) -> str:
    """Classify a supported media URL."""

    host = urlparse(url).netloc.lower()
    if host in YOUTUBE_HOSTS:
        return "youtube"
    if host in SPOTIFY_HOSTS:
        return "spotify"
    raise ValueError("Only single YouTube video links and Spotify track links are supported.")


def validate_supported_url(url: str) -> None:
    """Reject playlist-style links that do not map to a single playable item."""

    parsed = urlparse(url)
    path = parsed.path.lower()
    query = parsed.query.lower()

    provider = detect_link_provider(url)
    if provider == "youtube" and "list=" in query:
        raise ValueError("Paste a single YouTube video link, not a playlist link.")
    if provider == "spotify" and "/track/" not in path:
        raise ValueError("Paste a single Spotify track link.")


def _latest_audio_file(output_dir: Path) -> Path:
    candidates = sorted(
        [
            path
            for pattern in ("*.wav", "*.mp3", "*.m4a", "*.webm", "*.opus")
            for path in output_dir.glob(pattern)
        ],
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    )
    if not candidates:
        raise FileNotFoundError("The download completed but no audio file was produced.")
    return candidates[0]


def clear_download_artifacts(output_dir: Path) -> None:
    """Remove partial downloader output before a retry."""

    patterns = (
        "*.part",
        "*.ytdl",
        "*.temp",
        "*.tmp",
        "*.wav",
        "*.mp3",
        "*.m4a",
        "*.webm",
        "*.opus",
    )
    for pattern in patterns:
        for path in output_dir.glob(pattern):
            try:
                path.unlink()
            except FileNotFoundError:
                continue


def get_ffmpeg_location() -> Path:
    """Find an ffmpeg installation directory or raise a clear error."""

    local_ffmpeg = TOOLS_ROOT / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
    local_ffprobe = TOOLS_ROOT / ("ffprobe.exe" if os.name == "nt" else "ffprobe")
    if local_ffmpeg.exists() and local_ffprobe.exists():
        return TOOLS_ROOT

    explicit = os.getenv("FFMPEG_LOCATION", "").strip()
    if explicit:
        explicit_path = Path(explicit)
        if explicit_path.is_file():
            return explicit_path.parent
        if explicit_path.is_dir():
            return explicit_path

    ffmpeg_path = shutil.which("ffmpeg")
    ffprobe_path = shutil.which("ffprobe")
    if ffmpeg_path and ffprobe_path:
        return Path(ffmpeg_path).parent

    raise RuntimeError(
        "ffmpeg and ffprobe were not found. Install ffmpeg or set FFMPEG_LOCATION "
        "to the ffmpeg folder or executable path."
    )


def download_audio_from_link(
    url: str, output_dir: Path, cookie_file: Path | None = None
) -> Path:
    """Download one supported link into the given session directory."""

    validate_supported_url(url)
    provider = detect_link_provider(url)
    output_dir.mkdir(parents=True, exist_ok=True)

    if provider == "youtube":
        return download_youtube_audio(url, output_dir, cookie_file)
    return download_spotify_audio(url, output_dir, cookie_file)


def estimate_link_source_size_bytes(
    url: str, cookie_file: Path | None = None
) -> int | None:
    """Estimate the downloadable source size when the provider exposes it."""

    validate_supported_url(url)
    provider = detect_link_provider(url)
    if provider != "youtube":
        return None
    return estimate_youtube_audio_size_bytes(url, cookie_file)


def estimate_youtube_audio_size_bytes(
    url: str, cookie_file: Path | None = None
) -> int | None:
    """Estimate one YouTube audio download size from extractor metadata."""

    from yt_dlp import YoutubeDL

    options = {
        "format": "bestaudio/best",
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": DOWNLOAD_TIMEOUT_SECONDS,
    }
    if cookie_file is not None:
        options["cookiefile"] = str(cookie_file)

    with YoutubeDL(options) as downloader:
        info = downloader.extract_info(url, download=False)

    formats = info.get("formats") or []
    candidates: list[int] = []
    for format_info in formats:
        if format_info.get("vcodec") != "none":
            continue
        raw_size = format_info.get("filesize") or format_info.get("filesize_approx")
        if isinstance(raw_size, (int, float)) and raw_size > 0:
            candidates.append(int(raw_size))

    if candidates:
        return max(candidates)

    fallback_size = info.get("filesize") or info.get("filesize_approx")
    if isinstance(fallback_size, (int, float)) and fallback_size > 0:
        return int(fallback_size)
    return None


def download_youtube_audio(
    url: str, output_dir: Path, cookie_file: Path | None = None
) -> Path:
    """Download one YouTube video as audio using yt-dlp."""

    from yt_dlp import DownloadError, YoutubeDL

    ffmpeg_location = get_ffmpeg_location()
    options = {
        "format": "bestaudio/best",
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": DOWNLOAD_TIMEOUT_SECONDS,
        "retries": 10,
        "fragment_retries": 10,
        "extractor_retries": 3,
        "file_access_retries": 3,
        "retry_sleep_functions": {
            "http": lambda attempt: min(8, 1 + attempt),
            "fragment": lambda attempt: min(8, 1 + attempt),
        },
        "continuedl": False,
        "ffmpeg_location": str(ffmpeg_location),
        "outtmpl": str(output_dir / "%(title)s.%(ext)s"),
        "postprocessors": [
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": "wav",
            }
        ],
    }

    if cookie_file is not None:
        options["cookiefile"] = str(cookie_file)

    last_error: Exception | None = None
    for attempt in range(1, YTDLP_ATTEMPTS + 1):
        clear_download_artifacts(output_dir)
        try:
            with YoutubeDL(options) as downloader:
                downloader.download([url])
            return _latest_audio_file(output_dir)
        except DownloadError as error:
            last_error = error
            if attempt == YTDLP_ATTEMPTS:
                break

    message = str(last_error) if last_error else "YouTube download failed."
    raise RuntimeError(
        "Could not download the YouTube audio cleanly after multiple attempts. "
        f"Last error: {message}"
    ) from last_error



def download_spotify_audio(
    url: str, output_dir: Path, cookie_file: Path | None = None
) -> Path:
    """Download one Spotify track using spotDL's YouTube-backed resolution."""

    if shutil.which("spotdl") is None:
        raise RuntimeError("spotdl is not installed in the backend environment.")

    ffmpeg_location = get_ffmpeg_location()
    SPOTDL_HOME.mkdir(parents=True, exist_ok=True)
    output_template = str(output_dir / "{title}.{output-ext}")
    command = [
        "spotdl",
        "download",
        url,
        "--format",
        "wav",
        "--ffmpeg",
        str(ffmpeg_location / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")),
        "--output",
        output_template,
    ]
    if cookie_file is not None:
        command += ["--cookie-file", str(cookie_file)]
    process_env = os.environ.copy()
    process_env["HOME"] = str(SPOTDL_HOME)
    process_env["USERPROFILE"] = str(SPOTDL_HOME)
    try:
        result = subprocess.run(
            command,
            check=True,
            capture_output=True,
            text=True,
            env=process_env,
            timeout=DOWNLOAD_TIMEOUT_SECONDS,
        )
    except subprocess.CalledProcessError as error:
        details = "\n".join(
            part.strip() for part in (error.stderr or "", error.stdout or "") if part.strip()
        )
        tail = details[-800:] if details else "no output"
        if "not a bot" in tail.lower() or "sign in" in tail.lower():
            raise RuntimeError(f"Sign in to confirm you're not a bot (cookies): {tail}") from error
        raise RuntimeError(f"Spotify import failed (spotdl exit {error.returncode}): {tail}") from error
    try:
        return _latest_audio_file(output_dir)
    except FileNotFoundError as error:
        output = "\n".join(
            part.strip() for part in (result.stderr or "", result.stdout or "") if part.strip()
        )
        raise RuntimeError(
            "Spotify import finished but produced no audio file. "
            f"spotdl said: {output[-800:] or 'nothing'}"
        ) from error
