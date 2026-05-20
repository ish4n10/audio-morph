"""Small dataclasses shared across modules."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import numpy as np


@dataclass
class TimeRange:
    """Optional time range in seconds."""

    start: float | None = None
    end: float | None = None


@dataclass
class EffectSettings:
    """Effect configuration for one render."""

    name: str
    speed: float = 0.55
    depth: float = 1.0
    bass_gain_db: float = 6.0
    bass_cutoff: float = 180.0


@dataclass
class RenderRequest:
    """CLI request normalized into one object."""

    input_path: Path
    target_text: str
    output_name: str | None
    model_name: str
    device: str
    effect: EffectSettings
    time_range: TimeRange


@dataclass
class StemBundle:
    """Separated stems and their output locations."""

    input_path: Path
    song_dir: Path
    stems_dir: Path
    sample_rate: int
    stems: dict[str, np.ndarray]
    model_name: str
    model_sources: list[str]
    is_bag_model: bool = False


@dataclass
class TargetSelection:
    """One resolved target layer plus the full mix for reconstruction."""

    resolved_target: str
    note: str
    target_audio: np.ndarray
    full_mix: np.ndarray
    sample_rate: int
    artifacts: dict[str, np.ndarray] = field(default_factory=dict)
    layers: dict[str, np.ndarray] = field(default_factory=dict)
