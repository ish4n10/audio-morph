"""FastAPI entrypoint for backend audio processing."""

from __future__ import annotations

import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .routes.audio import router as audio_router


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


@app.get("/health")
def healthcheck() -> dict[str, str]:
    """Simple health endpoint for local UI checks."""

    return {"status": "ok"}
