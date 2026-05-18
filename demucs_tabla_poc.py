#!/usr/bin/env python3
"""
POC: use Demucs to get the drums stem, keep the percussive part,
then narrow it to a tabla-like band.

Important:
- Demucs does not have a native `tabla` stem.
- This script is only an approximation:
  1. separate the song into stems with Demucs,
  2. take the `drums` stem,
  3. keep the percussive part of that stem,
  4. band-pass that result to a rough tabla frequency range.

Example:
    python demucs_tabla_poc.py manalimp3.mp3
"""

import argparse
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf
import torch
from demucs.apply import BagOfModels, apply_model
from demucs.audio import convert_audio
from demucs.pretrained import get_model
from scipy.signal import butter, sosfiltfilt


TABLA_CUTOFF = 320.0
TABLA_BANDWIDTH = 650.0
WORKING_SAMPLE_RATE = 44100


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("input", help="input audio file")
    parser.add_argument("--output-dir", default="demucs_output", help="base output folder")
    parser.add_argument("--model", default="htdemucs", help="Demucs model name")
    parser.add_argument("--device", default="cpu", help="Demucs device, e.g. cpu or cuda")
    return parser.parse_args()


def bandpass_audio(audio, sample_rate, cutoff, bandwidth):
    low = max(1.0, cutoff - bandwidth / 2.0)
    high = min(sample_rate / 2.0 - 1.0, cutoff + bandwidth / 2.0)

    if low >= high:
        raise SystemExit("Invalid tabla band for this sample rate.")

    sos = butter(4, [low, high], btype="bandpass", fs=sample_rate, output="sos")
    filtered = sosfiltfilt(sos, audio)

    peak = np.max(np.abs(filtered))
    if peak > 0:
        filtered = filtered / peak * 0.98

    return filtered.astype(np.float32)


def keep_percussive_part(audio):
    return librosa.effects.percussive(audio).astype(np.float32)


def prepare_wav_input(input_path):
    audio, sample_rate = librosa.load(str(input_path), sr=None, mono=False)

    if audio.ndim == 1:
        audio = np.expand_dims(audio, axis=0)

    audio = torch.tensor(audio, dtype=torch.float32)
    audio = convert_audio(
        wav=audio,
        from_samplerate=sample_rate,
        to_samplerate=WORKING_SAMPLE_RATE,
        channels=2,
    )
    return audio


def run_demucs(audio, model_name, device):
    model = get_model(model_name)
    model.cpu()
    model.eval()

    if isinstance(model, BagOfModels):
        print(
            f"Selected model is a bag of {len(model.models)} models. "
            "You will see that many progress bars per track."
        )

    if model.samplerate != WORKING_SAMPLE_RATE or model.audio_channels != 2:
        audio = convert_audio(
            wav=audio,
            from_samplerate=WORKING_SAMPLE_RATE,
            to_samplerate=model.samplerate,
            channels=model.audio_channels,
        )

    ref = audio.mean(0)
    audio = audio - ref.mean()
    audio = audio / ref.std()

    sources = apply_model(
        model,
        audio[None],
        device=device,
        shifts=1,
        split=True,
        overlap=0.25,
        progress=True,
    )[0]

    sources = sources * ref.std()
    sources = sources + ref.mean()
    return model, sources


def write_stereo_tensor(path, audio_tensor, sample_rate):
    audio_np = audio_tensor.detach().cpu().numpy().T
    sf.write(str(path), audio_np, sample_rate)


def main():
    args = parse_args()
    input_path = Path(args.input)

    if not input_path.exists():
        raise SystemExit(f"File not found: {input_path}")

    demucs_input_audio = prepare_wav_input(input_path)
    model, sources = run_demucs(demucs_input_audio, args.model, args.device)

    song_name = input_path.stem
    stem_dir = Path(args.output_dir) / args.model / song_name
    stem_dir.mkdir(parents=True, exist_ok=True)
    drums_path = stem_dir / "drums.wav"
    bass_path = stem_dir / "bass.wav"
    other_path = stem_dir / "other.wav"
    vocals_path = stem_dir / "vocals.wav"

    source_map = dict(zip(model.sources, sources))
    for stem_name, stem_path in [
        ("drums", drums_path),
        ("bass", bass_path),
        ("other", other_path),
        ("vocals", vocals_path),
    ]:
        if stem_name in source_map:
            write_stereo_tensor(stem_path, source_map[stem_name], model.samplerate)

    if not drums_path.exists():
        raise SystemExit(f"Demucs finished, but drums stem was not found: {drums_path}")

    drums_audio, sample_rate = librosa.load(
        str(drums_path), sr=WORKING_SAMPLE_RATE, mono=True
    )
    percussive_audio = keep_percussive_part(drums_audio)
    tabla_like_audio = bandpass_audio(
        percussive_audio,
        sample_rate,
        cutoff=TABLA_CUTOFF,
        bandwidth=TABLA_BANDWIDTH,
    )

    percussive_output_path = stem_dir / "drums_percussive.wav"
    tabla_output_path = stem_dir / "tabla_poc.wav"
    sf.write(str(percussive_output_path), percussive_audio, sample_rate)
    sf.write(str(tabla_output_path), tabla_like_audio, sample_rate)

    print("Demucs tabla POC finished")
    print(f"Input: {input_path}")
    print(f"Demucs model: {args.model}")
    print(f"Demucs device: {args.device}")
    print(f"Demucs stem folder: {stem_dir}")
    print(f"Drums stem: {drums_path}")
    print(f"Percussive drums stem: {percussive_output_path}")
    print(f"Tabla-like output: {tabla_output_path}")
    print(
        f"Tabla band used: {TABLA_CUTOFF} Hz center, {TABLA_BANDWIDTH} Hz bandwidth"
    )
    print("Note: this is drums-stem plus percussive filtering, not true tabla isolation.")


if __name__ == "__main__":
    main()
