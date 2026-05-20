"""Realtime-style effect processors with time-range support."""

from __future__ import annotations

import numpy as np
from scipy.signal import butter, filtfilt, sosfiltfilt

from .audio_io import clamp_time_range, ensure_mono, ensure_stereo, safe_normalize
from .config import (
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
    """Apply a front-arc pendulum-style 8D motion.

    This uses three cues:
    - sinusoidal left/right movement
    - far-ear delay (Haas-style timing cue)
    - far-ear high-frequency shading

    The source is kept in a front-facing arc rather than a full around-head
    orbit, so it swings like a pendulum from left to right and back.
    """

    mono = ensure_mono(audio)
    t = np.arange(len(mono), dtype=np.float32) / sample_rate
    clipped_depth = float(np.clip(depth, 0.0, 1.0))
    pan = build_8d_pan_curve(t, speed, clipped_depth, phase_offset)

    base_left = np.sqrt(np.clip((1.0 - pan) * 0.5, 0.0, 1.0))
    base_right = np.sqrt(np.clip((1.0 + pan) * 0.5, 0.0, 1.0))

    delay_ms = 0.8 + clipped_depth * 3.2
    far_signal = apply_fractional_delay(mono, sample_rate, delay_ms=delay_ms)
    far_signal = apply_lowpass_shading(
        far_signal,
        sample_rate,
        cutoff_hz=3400.0 - clipped_depth * 900.0,
    )

    dominance = np.abs(pan)
    near_boost = 1.0 + dominance * clipped_depth * 0.1
    far_attenuation = 0.84 - dominance * clipped_depth * 0.22
    front_fill = 0.16 + (1.0 - clipped_depth) * 0.08

    left_near_mix = np.clip((1.0 - pan) * 0.5, 0.0, 1.0)
    right_near_mix = np.clip((1.0 + pan) * 0.5, 0.0, 1.0)
    left_far_mix = 1.0 - left_near_mix
    right_far_mix = 1.0 - right_near_mix

    left_signal = (
        mono * left_near_mix * near_boost
        + far_signal * left_far_mix * far_attenuation
    )
    right_signal = (
        mono * right_near_mix * near_boost
        + far_signal * right_far_mix * far_attenuation
    )

    left_swing = left_signal * base_left
    right_swing = right_signal * base_right

    stereo = np.column_stack([left_swing, right_swing]).astype(np.float32)
    stereo += np.column_stack([mono, mono]).astype(np.float32) * front_fill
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
    pan = build_8d_pan_curve(t, speed, depth, phase_offset)

    left_gain = np.sqrt((1.0 - pan) * 0.5)
    right_gain = np.sqrt((1.0 + pan) * 0.5)
    stereo = np.column_stack([mono * left_gain, mono * right_gain]).astype(np.float32)
    return match_rms(safe_normalize(stereo), ensure_stereo(audio))


def apply_fractional_delay(
    audio: np.ndarray,
    sample_rate: int,
    delay_ms: float,
) -> np.ndarray:
    """Delay a mono signal by a small fractional amount using interpolation."""

    delay_samples = sample_rate * max(0.0, delay_ms) / 1000.0
    sample_index = np.arange(len(audio), dtype=np.float32)
    delayed_positions = np.clip(sample_index - delay_samples, 0.0, float(len(audio) - 1))
    return np.interp(delayed_positions, sample_index, audio).astype(np.float32)


def apply_lowpass_shading(
    audio: np.ndarray,
    sample_rate: int,
    cutoff_hz: float,
) -> np.ndarray:
    """Apply simple head-shadow shading to the far-ear signal."""

    safe_cutoff = float(min(max(500.0, cutoff_hz), sample_rate / 2.0 - 50.0))
    b, a = butter(2, safe_cutoff, btype="lowpass", fs=sample_rate)
    return filtfilt(b, a, audio).astype(np.float32)


def build_8d_pan_curve(
    time_points: np.ndarray,
    speed: float,
    depth: float,
    phase_offset: float = 0.0,
) -> np.ndarray:
    """Create the left/right position curve used by 8D rendering.

    The base motion is sinusoidal. Increasing depth both widens the motion and
    makes it linger longer near the left/right extremes.
    """

    clipped_depth = float(np.clip(depth, 0.0, 1.0))
    base_wave = np.sin(2.0 * np.pi * speed * time_points + phase_offset)
    dwell_strength = 1.0 + clipped_depth * 3.5
    shaped_wave = np.tanh(base_wave * dwell_strength) / np.tanh(dwell_strength)
    side_span = 0.2 + clipped_depth * 0.8
    return (shaped_wave * side_span).astype(np.float32)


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


def apply_reverb(
    audio: np.ndarray,
    sample_rate: int,
    mix: float,
    decay_seconds: float,
) -> np.ndarray:
    """Apply a simple stereo reverb using a small delayed tap network."""

    stereo = ensure_stereo(audio)
    wet_mix = float(np.clip(mix, 0.0, 1.0))
    if wet_mix <= 1e-6:
        return stereo.astype(np.float32, copy=False)

    decay = float(np.clip(decay_seconds, 0.2, 4.0))
    tap_times_ms = [31.0, 47.0, 71.0, 103.0, 149.0]
    wet = np.zeros_like(stereo, dtype=np.float64)

    for tap_index, tap_ms in enumerate(tap_times_ms):
        delay_samples = int(sample_rate * tap_ms / 1000.0)
        if delay_samples <= 0 or delay_samples >= len(stereo):
            continue

        gain = np.exp(-(tap_ms / 1000.0) / max(decay, 1e-3))
        crossfeed = 0.18 if tap_index % 2 else -0.12

        wet[delay_samples:, 0] += (
            stereo[:-delay_samples, 0] * gain
            + stereo[:-delay_samples, 1] * gain * crossfeed
        )
        wet[delay_samples:, 1] += (
            stereo[:-delay_samples, 1] * gain
            - stereo[:-delay_samples, 0] * gain * crossfeed
        )

    shaded_left = apply_lowpass_shading(
        wet[:, 0].astype(np.float32),
        sample_rate,
        cutoff_hz=4200.0 - min(decay, 4.0) * 400.0,
    )
    shaded_right = apply_lowpass_shading(
        wet[:, 1].astype(np.float32),
        sample_rate,
        cutoff_hz=3900.0 - min(decay, 4.0) * 380.0,
    )
    wet_stereo = np.column_stack([shaded_left, shaded_right]).astype(np.float32)
    mixed = stereo * (1.0 - wet_mix) + wet_stereo * wet_mix
    return match_rms(safe_normalize(mixed.astype(np.float32)), stereo)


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
