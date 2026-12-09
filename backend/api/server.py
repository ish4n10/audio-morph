"""FastAPI entrypoint for backend audio processing."""

from __future__ import annotations

import os
from threading import Thread

from src.cpu_limits import limit_native_threads

limit_native_threads()  # must run before numpy/torch are imported

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .routes.audio import router as audio_router
from src.stem_analysis import warm_backend_assets


def get_allowed_origins() -> list[str]:
    """Read CORS origins from env, with local defaults for development."""

    raw_value = os.getenv("ALLOWED_ORIGINS", "")
    if raw_value.strip():
        return [origin.strip() for origin in raw_value.split(",") if origin.strip()]

    return [
        "http://127.0.0.1:3000",
        "http://localhost:3000",
    ]


app = FastAPI(title="Audio Morph API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_allowed_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(audio_router, prefix="/api/v1/audio", tags=["audio"])


def should_warm_backend() -> bool:
    """Return whether the backend should warm demo/model caches after startup."""

    return os.getenv("AUDIO_MORPH_WARM_ON_STARTUP", "1").strip().lower() not in {
        "0",
        "false",
        "no",
    }


@app.on_event("startup")
async def warm_backend_on_startup() -> None:
    """Warm the demo session and Demucs model cache without blocking boot."""

    if not should_warm_backend():
        return

    model_name = os.getenv("AUDIO_MORPH_WARM_MODEL_NAME", "htdemucs").strip() or "htdemucs"
    Thread(
        target=warm_backend_assets,
        kwargs={"model_name": model_name},
        daemon=True,
    ).start()


@app.get("/health")
def healthcheck() -> dict[str, str]:
    """Simple health endpoint for local UI checks."""

    return {"status": "ok"}
