"""Concurrency limits and timeouts for heavy backend work."""

from __future__ import annotations

import os
from contextlib import contextmanager
from threading import Semaphore


ANALYSIS_CONCURRENCY = max(1, int(os.getenv("AUDIO_MORPH_ANALYSIS_CONCURRENCY", "1")))
DOWNLOAD_CONCURRENCY = max(1, int(os.getenv("AUDIO_MORPH_DOWNLOAD_CONCURRENCY", "2")))
QUEUE_WAIT_SECONDS = max(1.0, float(os.getenv("AUDIO_MORPH_QUEUE_WAIT_SECONDS", "8")))
DOWNLOAD_TIMEOUT_SECONDS = max(
    30.0, float(os.getenv("AUDIO_MORPH_DOWNLOAD_TIMEOUT_SECONDS", "240"))
)

_ANALYSIS_SEMAPHORE = Semaphore(ANALYSIS_CONCURRENCY)
_DOWNLOAD_SEMAPHORE = Semaphore(DOWNLOAD_CONCURRENCY)


class BusyError(RuntimeError):
    """Raised when the backend is too busy to accept another heavy job."""


@contextmanager
def acquire_analysis_slot():
    """Reserve one analysis slot or fail fast when the queue is saturated."""

    acquired = _ANALYSIS_SEMAPHORE.acquire(timeout=QUEUE_WAIT_SECONDS)
    if not acquired:
        raise BusyError(
            "The server is busy preparing other tracks. Please retry in a moment."
        )
    try:
        yield
    finally:
        _ANALYSIS_SEMAPHORE.release()


@contextmanager
def acquire_download_slot():
    """Reserve one download slot or fail fast when the queue is saturated."""

    acquired = _DOWNLOAD_SEMAPHORE.acquire(timeout=QUEUE_WAIT_SECONDS)
    if not acquired:
        raise BusyError(
            "The server is busy importing other links. Please retry in a moment."
        )
    try:
        yield
    finally:
        _DOWNLOAD_SEMAPHORE.release()
