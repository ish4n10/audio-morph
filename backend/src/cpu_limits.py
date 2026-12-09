"""Detect the CPU quota of the container and size native thread pools to it."""

from __future__ import annotations

import math
import os
from pathlib import Path


def container_cpu_count() -> int:
    """Return the usable CPU count: the cgroup quota when set, else the visible cores.

    Containers often see every core of the host, so libraries that size their
    thread pools from the core count (torch, OpenMP, BLAS) spawn far more
    threads than the CPU quota allows and get throttled.
    """

    override = os.getenv("AUDIO_MORPH_CPU_THREADS", "").strip()
    if override.isdigit() and int(override) > 0:
        return int(override)

    visible = len(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else (os.cpu_count() or 1)

    quota: float | None = None
    try:
        cpu_max = Path("/sys/fs/cgroup/cpu.max")
        if cpu_max.exists():
            raw_quota, raw_period = cpu_max.read_text().split()[:2]
            if raw_quota != "max":
                quota = int(raw_quota) / int(raw_period)
        else:
            raw_quota = Path("/sys/fs/cgroup/cpu/cpu.cfs_quota_us").read_text().strip()
            raw_period = Path("/sys/fs/cgroup/cpu/cpu.cfs_period_us").read_text().strip()
            if int(raw_quota) > 0:
                quota = int(raw_quota) / int(raw_period)
    except (OSError, ValueError):
        quota = None

    if quota is None:
        return max(1, visible)
    return max(1, min(visible, math.ceil(quota)))


def limit_native_threads() -> int:
    """Export thread-count env vars for OpenMP/BLAS. Call before importing numpy or torch."""

    count = container_cpu_count()
    for name in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS"):
        os.environ.setdefault(name, str(count))
    return count
