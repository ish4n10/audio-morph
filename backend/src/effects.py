"""Realtime-style effect processors with time-range support."""

from __future__ import annotations

import numpy as np
from scipy.signal import butter, filtfilt, sosfiltfilt

from .audio_io import clamp_time_range, ensure_mono, ensure_stereo, safe_normalize
from .config import (
    DEFAULT_8D_DRY_BLEND,
    DEFAULT_8D_MAX_DELAY_MS,
    DEFAULT_EQ_BANDS_HZ,
    VOCAL_SWAP_SIDE_GAIN,
    VOCAL_SWAP_UNTIL_SECONDS,
)
from .models import EffectSettings, TimeRange


def apply_effect(
    audio: np.ndarray,
    sample_rate: int,
    settings: EffectSettings,
    time_range: TimeRange,
    target_name: str,
    layers: dict[str, np.ndarray] | None = None,
) -> np.ndarray:
    """Apply one effect only inside the selected time range."""

    output = ensure_stereo(audio).copy()
    start_index, end_index = clamp_time_range(
        len(output), sample_rate, time_range.start, time_range.end
    )

    if end_index <= start_index:
        return output

    segment = output[start_index:end_index]
    if settings.name == "none":
        processed = segment
    elif settings.name == "8d":
        if target_name == "vocals":
            processed = apply_vocal_swap_8d(
                segment,
                sample_rate,
                speed=settings.speed,
                segment_start_seconds=start_index / sample_rate,
            )
        elif target_name == "tabla_like":
            segment = apply_bass_boost(
                segment,
                sample_rate,
                settings.bass_gain_db,
                settings.bass_cutoff,
            )
            processed = apply_8d(segment, sample_rate, settings.speed, settings.depth)
        else:
            processed = apply_8d(segment, sample_rate, settings.speed, settings.depth)
    elif settings.name == "counter_8d":
        if target_name not in {"vocals_tabla_pair", "vocals_drums_pair"} or not layers:
            raise ValueError(
                "`counter_8d` requires the `vocals_drums_pair` or `vocals_tabla_pair` target."
            )
        vocals_segment = ensure_stereo(layers["vocals"])[start_index:end_index]
        partner_name = "drums" if "drums" in layers else "tabla_like"
        partner_segment = ensure_stereo(layers[partner_name])[start_index:end_index]
        processed = apply_counter_8d(
            vocals_segment,
            partner_segment,
            sample_rate,
            speed=settings.speed,
            depth=settings.depth,
            segment_start_seconds=start_index / sample_rate,
        )
    elif settings.name == "bass_boost":
        processed = apply_bass_boost(
            segment, sample_rate, settings.bass_gain_db, settings.bass_cutoff
        )
    else:
        raise ValueError(f"Unsupported effect `{settings.name}`.")

    output[start_index:end_index] = processed
    return output.astype(np.float32, copy=False)


def apply_8d(
    audio: np.ndarray,
    sample_rate: int,
    speed: float,
    depth: float,
    phase_offset: float = 0.0,
) -> np.ndarray:
    """Apply a stronger 8D-style effect using pan and moving interaural delay."""

    mono = ensure_mono(audio)
    t = np.arange(len(mono), dtype=np.float32) / sample_rate
    clipped_depth = float(np.clip(depth, 0.0, 1.0))
    pan = np.sin(2.0 * np.pi * speed * t + phase_offset) * clipped_depth
    max_delay_samples = sample_rate * (DEFAULT_8D_MAX_DELAY_MS / 1000.0) * clipped_depth
    delay_curve = np.sin(2.0 * np.pi * speed * t + np.pi / 2.0 + phase_offset) * max_delay_samples
    sample_index = np.arange(len(mono), dtype=np.float32)
    last_index = float(len(mono) - 1)

    left_gain = np.sqrt((1.0 - pan) * 0.5)
    right_gain = np.sqrt((1.0 + pan) * 0.5)
    left_positions = np.clip(sample_index - delay_curve, 0.0, last_index)
    right_positions = np.clip(sample_index + delay_curve, 0.0, last_index)
    left_delayed = np.interp(left_positions, sample_index, mono)
    right_delayed = np.interp(right_positions, sample_index, mono)

    stereo = np.column_stack([left_delayed * left_gain, right_delayed * right_gain])
    center_fill = np.column_stack([mono, mono]) * DEFAULT_8D_DRY_BLEND
    stereo = stereo * (1.0 - DEFAULT_8D_DRY_BLEND) + center_fill
    return match_rms(safe_normalize(stereo), ensure_stereo(audio))


def apply_clean_pan_motion(
    audio: np.ndarray,
    sample_rate: int,
    speed: float,
    depth: float,
    phase_offset: float = 0.0,
) -> np.ndarray:
    """Apply clean equal-power panning without delay or chorus-like widening."""

    mono = ensure_mono(audio)
    t = np.arange(len(mono), dtype=np.float32) / sample_rate
    clipped_depth = float(np.clip(depth, 0.0, 1.0))
    pan = np.sin(2.0 * np.pi * speed * t + phase_offset) * clipped_depth

    left_gain = np.sqrt((1.0 - pan) * 0.5)
    right_gain = np.sqrt((1.0 + pan) * 0.5)
    stereo = np.column_stack([mono * left_gain, mono * right_gain]).astype(np.float32)
    return match_rms(safe_normalize(stereo), ensure_stereo(audio))


def apply_vocal_swap_8d(
    audio: np.ndarray,
    sample_rate: int,
    speed: float,
    segment_start_seconds: float,
) -> np.ndarray:
    """Swap vocals hard left/right until 48s, then center them on both sides."""

    mono = ensure_mono(audio)
    local_time = np.arange(len(mono), dtype=np.float32) / sample_rate
    absolute_time = local_time + float(segment_start_seconds)
    swap_wave = np.sign(np.sin(2.0 * np.pi * speed * absolute_time))
    swap_wave[swap_wave == 0.0] = 1.0

    left_dominant = swap_wave > 0
    left = np.where(
        absolute_time < VOCAL_SWAP_UNTIL_SECONDS,
        np.where(left_dominant, mono, mono * VOCAL_SWAP_SIDE_GAIN),
        mono * 0.707,
    )
    right = np.where(
        absolute_time < VOCAL_SWAP_UNTIL_SECONDS,
        np.where(left_dominant, mono * VOCAL_SWAP_SIDE_GAIN, mono),
        mono * 0.707,
    )
    stereo = np.column_stack([left, right]).astype(np.float32)
    return match_rms(safe_normalize(stereo), ensure_stereo(audio))


def apply_counter_8d(
    vocals: np.ndarray,
    tabla: np.ndarray,
    sample_rate: int,
    speed: float,
    depth: float,
    segment_start_seconds: float,
) -> np.ndarray:
    """Move vocals and the partner stem in opposite directions until 48s, then center both.

    This path intentionally avoids delay-based widening because that can make
    vocals sound doubled or chorused.
    """

    vocals_moving = apply_clean_pan_motion(
        vocals, sample_rate, speed, depth, phase_offset=0.0
    )
    tabla_moving = apply_clean_pan_motion(
        tabla, sample_rate, speed, depth, phase_offset=np.pi
    )

    local_time = np.arange(len(vocals_moving), dtype=np.float32) / sample_rate
    absolute_time = local_time + float(segment_start_seconds)
    center_mask = absolute_time >= VOCAL_SWAP_UNTIL_SECONDS

    vocals_center = ensure_stereo(ensure_mono(vocals)) * 0.707
    tabla_center = ensure_stereo(ensure_mono(tabla)) * 0.707

    moving_mix = vocals_moving + tabla_moving
    center_mix = vocals_center + tabla_center
    combined = np.where(center_mask[:, None], center_mix, moving_mix).astype(np.float32)
    reference = ensure_stereo(vocals) + ensure_stereo(tabla)
    return match_rms(safe_normalize(combined), reference)


def apply_bass_boost(
    audio: np.ndarray,
    sample_rate: int,
    gain_db: float,
    cutoff_hz: float,
) -> np.ndarray:
    """Apply a low-shelf style bass boost.

    This follows the same shape professionals typically expose in an equalizer:
    a shelf filter with a user-controlled cutoff frequency and gain, rather than
    a stem-based or instrument-aware process.
    """

    stereo = ensure_stereo(audio)
    safe_cutoff = float(min(max(30.0, cutoff_hz), sample_rate / 2.0 - 1.0))
    if abs(gain_db) <= 1e-6:
        return stereo.astype(np.float32, copy=False)

    b, a = design_low_shelf(sample_rate, safe_cutoff, gain_db)
    boosted = np.column_stack(
        [filtfilt(b, a, stereo[:, ch]) for ch in range(stereo.shape[1])]
    ).astype(np.float32)
    return safe_normalize(match_rms(boosted, stereo))


def apply_equalizer(
    audio: np.ndarray,
    sample_rate: int,
    band_gains_db: list[float] | tuple[float, ...],
) -> np.ndarray:
    """Apply a simple fixed-band graphic EQ on the full mix."""

    stereo = ensure_stereo(audio)
    if not band_gains_db:
        return stereo.astype(np.float32, copy=False)

    processed = stereo.astype(np.float64, copy=True)
    for index, gain_db in enumerate(band_gains_db[: len(DEFAULT_EQ_BANDS_HZ)]):
        if abs(gain_db) <= 1e-6:
            continue

        frequency = float(DEFAULT_EQ_BANDS_HZ[index])
        if frequency >= sample_rate / 2.0:
            continue

        b, a = design_peaking_eq(sample_rate, frequency, gain_db)
        processed = np.column_stack(
            [filtfilt(b, a, processed[:, channel]) for channel in range(processed.shape[1])]
        )

    return safe_normalize(processed.astype(np.float32))


def design_low_shelf(
    sample_rate: int,
    cutoff_hz: float,
    gain_db: float,
    slope: float = 1.0,
) -> tuple[np.ndarray, np.ndarray]:
    """Design a classic RBJ cookbook low-shelf biquad."""

    a = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * np.pi * cutoff_hz / sample_rate
    cos_w0 = np.cos(w0)
    sin_w0 = np.sin(w0)
    alpha = sin_w0 / 2.0 * np.sqrt((a + 1.0 / a) * (1.0 / slope - 1.0) + 2.0)
    two_sqrt_a_alpha = 2.0 * np.sqrt(a) * alpha

    b0 = a * ((a + 1.0) - (a - 1.0) * cos_w0 + two_sqrt_a_alpha)
    b1 = 2.0 * a * ((a - 1.0) - (a + 1.0) * cos_w0)
    b2 = a * ((a + 1.0) - (a - 1.0) * cos_w0 - two_sqrt_a_alpha)
    a0 = (a + 1.0) + (a - 1.0) * cos_w0 + two_sqrt_a_alpha
    a1 = -2.0 * ((a - 1.0) + (a + 1.0) * cos_w0)
    a2 = (a + 1.0) + (a - 1.0) * cos_w0 - two_sqrt_a_alpha

    b = np.array([b0, b1, b2], dtype=np.float64) / a0
    a_coeffs = np.array([1.0, a1 / a0, a2 / a0], dtype=np.float64)
    return b, a_coeffs


def design_peaking_eq(
    sample_rate: int,
    center_hz: float,
    gain_db: float,
    q: float = 1.0,
) -> tuple[np.ndarray, np.ndarray]:
    """Design an RBJ cookbook peaking EQ biquad."""

    amplitude = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * np.pi * center_hz / sample_rate
    alpha = np.sin(w0) / (2.0 * q)
    cos_w0 = np.cos(w0)

    b0 = 1.0 + alpha * amplitude
    b1 = -2.0 * cos_w0
    b2 = 1.0 - alpha * amplitude
    a0 = 1.0 + alpha / amplitude
    a1 = -2.0 * cos_w0
    a2 = 1.0 - alpha / amplitude

    b = np.array([b0, b1, b2], dtype=np.float64) / a0
    a_coeffs = np.array([1.0, a1 / a0, a2 / a0], dtype=np.float64)
    return b, a_coeffs


def match_rms(processed: np.ndarray, reference: np.ndarray) -> np.ndarray:
    """Keep the processed signal near the original RMS to avoid sudden level dips."""

    processed_stereo = ensure_stereo(processed)
    reference_stereo = ensure_stereo(reference)
    processed_rms = float(np.sqrt(np.mean(processed_stereo**2)))
    reference_rms = float(np.sqrt(np.mean(reference_stereo**2)))

    if processed_rms <= 1e-8 or reference_rms <= 1e-8:
        return processed_stereo.astype(np.float32, copy=False)

    gain = reference_rms / processed_rms
    return safe_normalize(processed_stereo * gain)
