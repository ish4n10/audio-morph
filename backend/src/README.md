# Audio Backend Prototype

This package is a small Python-only backend core for an audio-processing prototype.

It does not expose APIs yet. It only provides:

- audio loading and saving
- Demucs stem separation
- deterministic target resolution from user text
- tabla/percussion approximation
- 8D panning
- bass boost
- effect application over a selected time range
- final render mixing

## Folder Structure

- `audio_io.py`: loading, saving, shape conversion, clipping-safe normalization
- `stem_separator.py`: Demucs separation and stem export
- `target_resolver.py`: keyword-based target resolution
- `selectors.py`: direct stem selection and tabla/percussion approximation
- `effects.py`: 8D and bass boost processing
- `mixer.py`: final output mixing
- `cli.py`: end-to-end demo

## Important Limitation

There is no true tabla stem in Demucs.

The `tabla_like` target is only an approximation:

1. separate stems with Demucs
2. take the `drums` stem
3. keep the percussive part
4. apply a rough low-mid band-pass

This is useful for prototyping, but it is not true tabla isolation.

## Output Layout

Intermediate and final files are written under:

- `outputs/<song_name>/stems/`
- `outputs/<song_name>/renders/`

## CLI Examples

```bash
python -m src.cli input.mp3 --target tabla --effect 8d --start 35 --end 50 --speed 0.25 --depth 0.9 --output output_8d_tabla.wav
```

```bash
python -m src.cli input.mp3 --target bass --effect bass_boost --start 60 --end 90 --bass-gain-db 6 --output bass_boost.wav
```

```bash
python -m src.cli input.mp3 --target drums --effect 8d --output drums_8d.wav
```

## Supported Target Text

- `tabla` -> `tabla_like`
- `dholak` -> `tabla_like`
- `percussion` -> `drums_percussive`
- `drums` -> `drums`
- `bass` -> `bass`
- `vocals` -> `vocals`
- `voice` -> `vocals`

## Dependencies

- `demucs`
- `torch`
- `librosa`
- `numpy`
- `scipy`
- `soundfile`
