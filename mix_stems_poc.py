#!/usr/bin/env python3
"""
Small POC: mix two stem files together.

Example:
    python mix_stems_poc.py ^
        demucs_output/htdemucs/manalimp3/drums.wav ^
        demucs_output/htdemucs/manalimp3/other.wav
"""

import argparse
from pathlib import Path

import numpy as np
import soundfile as sf


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("drums", help="path to drums.wav")
    parser.add_argument("other", help="path to other.wav")
    parser.add_argument("--output", default="mixed_drums_other.wav", help="output wav path")
    parser.add_argument("--drums-gain", type=float, default=1.0, help="volume multiplier for drums")
    parser.add_argument("--other-gain", type=float, default=1.0, help="volume multiplier for other")
    return parser.parse_args()


def load_audio(path):
    audio, sample_rate = sf.read(str(path), always_2d=True)
    return audio.astype(np.float32), sample_rate


def fit_lengths(a, b):
    length = min(len(a), len(b))
    return a[:length], b[:length]


def normalize(audio):
    peak = float(np.max(np.abs(audio)))
    if peak > 1.0:
        audio = audio / peak * 0.98
    return audio.astype(np.float32)


def main():
    args = parse_args()

    drums_path = Path(args.drums)
    other_path = Path(args.other)
    output_path = Path(args.output)

    if not drums_path.exists():
        raise SystemExit(f"File not found: {drums_path}")
    if not other_path.exists():
        raise SystemExit(f"File not found: {other_path}")

    drums_audio, drums_sr = load_audio(drums_path)
    other_audio, other_sr = load_audio(other_path)

    if drums_sr != other_sr:
        raise SystemExit(
            f"Sample rate mismatch: drums={drums_sr}, other={other_sr}. "
            "Resample first or use matching stems."
        )

    if drums_audio.shape[1] != other_audio.shape[1]:
        raise SystemExit(
            f"Channel mismatch: drums={drums_audio.shape[1]}, other={other_audio.shape[1]}."
        )

    drums_audio, other_audio = fit_lengths(drums_audio, other_audio)
    mixed = drums_audio * args.drums_gain + other_audio * args.other_gain
    mixed = normalize(mixed)

    sf.write(str(output_path), mixed, drums_sr)

    print("Stem mix finished")
    print(f"Drums: {drums_path}")
    print(f"Other: {other_path}")
    print(f"Output: {output_path}")
    print(f"Sample rate: {drums_sr}")
    print(f"Drums gain: {args.drums_gain}")
    print(f"Other gain: {args.other_gain}")


if __name__ == "__main__":
    main()
