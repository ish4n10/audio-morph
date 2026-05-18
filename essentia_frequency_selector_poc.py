#!/usr/bin/env python3
"""
Small POC: keep only one frequency band from an audio file.

Example:
    python essentia_frequency_selector_poc.py manalimp3.mp3 --preset tabla

What it does:
1. loads the audio as mono,
2. keeps only one frequency range with a band-pass filter,
3. writes the filtered audio to a new wav file,
4. prints the moments where that band is strongest.
"""

import argparse
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfiltfilt


PRESETS = {
    "tabla": {
        "cutoff": 320.0,
        "bandwidth": 650.0,
        "note": "Rough low-mid tabla band. Good for experimentation, not separation.",
    },
    "kick": {
        "cutoff": 90.0,
        "bandwidth": 140.0,
        "note": "Approximate bass drum band.",
    },
    "vocal": {
        "cutoff": 2500.0,
        "bandwidth": 2500.0,
        "note": "Approximate vocal presence band.",
    },
}


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("input", help="mp3/wav/flac file")
    parser.add_argument("--preset", choices=sorted(PRESETS), default="tabla")
    parser.add_argument("--cutoff", type=float, help="center frequency in Hz")
    parser.add_argument("--bandwidth", type=float, help="bandwidth in Hz")
    parser.add_argument("--output", help="output wav path")
    return parser.parse_args()


def pick_band(args):
    if args.cutoff is not None and args.bandwidth is not None:
        return args.cutoff, args.bandwidth, "Custom frequency band."

    preset = PRESETS[args.preset]
    return preset["cutoff"], preset["bandwidth"], preset["note"]


def make_bandpass_audio(audio, sample_rate, cutoff, bandwidth):
    low = max(1.0, cutoff - bandwidth / 2.0)
    high = min(sample_rate / 2.0 - 1.0, cutoff + bandwidth / 2.0)

    if low >= high:
        raise SystemExit("Invalid cutoff/bandwidth for this sample rate.")

    sos = butter(4, [low, high], btype="bandpass", fs=sample_rate, output="sos")
    filtered = sosfiltfilt(sos, audio)

    peak = np.max(np.abs(filtered))
    if peak > 0:
        filtered = filtered / peak * 0.98

    return filtered.astype(np.float32)


def find_strong_moments(original, filtered, sample_rate):
    frame_size = 2048
    hop_size = 512
    rows = []

    for start in range(0, len(filtered) - frame_size + 1, hop_size):
        full_frame = original[start : start + frame_size]
        band_frame = filtered[start : start + frame_size]

        full_rms = float(np.sqrt(np.mean(full_frame**2)))
        band_rms = float(np.sqrt(np.mean(band_frame**2)))
        dominance = band_rms / (full_rms + 1e-9)

        rows.append(
            {
                "time": start / sample_rate,
                "band_rms": band_rms,
                "dominance": dominance,
            }
        )

    if not rows:
        return []

    loud_enough = max(row["band_rms"] for row in rows) * 0.20
    ranked = [
        row
        for row in rows
        if row["band_rms"] >= loud_enough
    ]
    ranked.sort(key=lambda row: (row["dominance"], row["band_rms"]), reverse=True)

    best = []
    for row in ranked:
        far_enough = all(abs(row["time"] - saved["time"]) >= 0.35 for saved in best)
        if far_enough:
            best.append(row)
        if len(best) == 8:
            break

    best.sort(key=lambda row: row["time"])
    return best


def main():
    args = parse_args()
    input_path = Path(args.input)

    if not input_path.exists():
        raise SystemExit(f"File not found: {input_path}")

    cutoff, bandwidth, note = pick_band(args)

    if args.output:
        output_path = Path(args.output)
    else:
        output_path = input_path.with_name(f"{input_path.stem}_{args.preset}_band.wav")

    audio, sample_rate = librosa.load(str(input_path), sr=44100, mono=True)
    filtered = make_bandpass_audio(audio, sample_rate, cutoff, bandwidth)
    sf.write(str(output_path), filtered, sample_rate)

    moments = find_strong_moments(audio, filtered, sample_rate)

    print("Frequency filter POC")
    print(f"Input: {input_path}")
    print(f"Output: {output_path}")
    print(f"Cutoff: {cutoff} Hz")
    print(f"Bandwidth: {bandwidth} Hz")
    print(f"Note: {note}")

    if not moments:
        print("\nNo strong matching moments found.")
        return

    print("\nStrong moments:")
    for row in moments:
        print(
            f"{row['time']:.2f}s | "
            f"band_rms={row['band_rms']:.4f} | "
            f"dominance={row['dominance']:.3f}"
        )


if __name__ == "__main__":
    main()
