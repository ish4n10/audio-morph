"""Final mixing helpers."""

from __future__ import annotations

import numpy as np

from .audio_io import ensure_stereo, safe_normalize


def fit_lengths(*layers: np.ndarray) -> list[np.ndarray]:
    """Trim all layers to the shortest length for predictable summing."""

    shortest = min(len(layer) for layer in layers)
    return [layer[:shortest] for layer in layers]


def mix_processed_target(
    full_mix: np.ndarray,
    dry_target: np.ndarray,
    processed_target: np.ndarray,
) -> np.ndarray:
    """Mix the processed target back into the original reconstructed song.

    The reconstruction is:
    `full_mix - dry_target + processed_target`

    For `tabla_like` and `drums_percussive`, the target layer itself is still
    only an approximation, but this preserves the rest of the song much better
    than dropping the original drums stem entirely.
    """

    song_stereo, dry_stereo, processed_stereo = fit_lengths(
        ensure_stereo(full_mix),
        ensure_stereo(dry_target),
        ensure_stereo(processed_target),
    )
    return safe_normalize(song_stereo - dry_stereo + processed_stereo)
