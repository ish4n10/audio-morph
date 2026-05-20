"""CLI demo for the backend audio-processing core."""

from __future__ import annotations

import argparse
from pathlib import Path

from .audio_io import save_audio
from .config import (
    DEFAULT_8D_DEPTH,
    DEFAULT_8D_SPEED_HZ,
    OUTPUTS_DIR,
    RENDERS_DIRNAME,
    TEST_RENDER_LIMIT_SECONDS,
)
from .effects import apply_effect
from .mixer import mix_processed_target
from .models import EffectSettings, RenderRequest, TimeRange
from .selectors import save_selection_artifacts, select_target
from .stem_separator import separate_stems
from .target_resolver import resolve_target


def parse_args() -> RenderRequest:
    """Parse CLI arguments into a small request object."""

    parser = argparse.ArgumentParser(description="Audio-processing backend CLI demo")
    parser.add_argument("input", help="input audio file")
    parser.add_argument("--target", default="tabla", help="target stem or instrument text")
    parser.add_argument(
        "--effect",
        default="none",
        choices=["none", "8d", "counter_8d", "bass_boost"],
        help="effect to apply to the selected target",
    )
    parser.add_argument("--start", type=float, help="effect start time in seconds")
    parser.add_argument("--end", type=float, help="effect end time in seconds")
    parser.add_argument("--speed", type=float, default=DEFAULT_8D_SPEED_HZ, help="8D pan speed in Hz")
    parser.add_argument("--depth", type=float, default=DEFAULT_8D_DEPTH, help="8D pan depth from 0 to 1")
    parser.add_argument(
        "--bass-gain-db",
        type=float,
        default=6.0,
        help="bass boost gain in dB",
    )
    parser.add_argument(
        "--bass-cutoff",
        type=float,
        default=180.0,
        help="bass boost low band cutoff in Hz",
    )
    parser.add_argument("--model", default="htdemucs", help="Demucs model name")
    parser.add_argument("--device", default="cpu", help="Demucs device, e.g. cpu or cuda")
    parser.add_argument("--output", help="final render name or full output path")
    args = parser.parse_args()

    return RenderRequest(
        input_path=Path(args.input),
        target_text=args.target,
        output_name=args.output,
        model_name=args.model,
        device=args.device,
        effect=EffectSettings(
            name=args.effect,
            speed=args.speed,
            depth=args.depth,
            bass_gain_db=args.bass_gain_db,
            bass_cutoff=args.bass_cutoff,
        ),
        time_range=TimeRange(start=args.start, end=args.end),
    )


def resolve_render_path(song_dir: Path, requested_output: str | None, effect_name: str, target_name: str) -> Path:
    """Pick the render path, defaulting to `outputs/<song>/renders/`."""

    renders_dir = song_dir / RENDERS_DIRNAME
    renders_dir.mkdir(parents=True, exist_ok=True)

    if requested_output:
        requested_path = Path(requested_output)
        if requested_path.parent == Path("."):
            return renders_dir / requested_path.name
        return requested_path

    return renders_dir / f"{target_name}_{effect_name}.wav"


def main() -> None:
    """Run the CLI demo end to end."""

    request = parse_args()
    if not request.input_path.exists():
        raise SystemExit(f"Input file not found: {request.input_path}")

    resolved_target = resolve_target(request.target_text)
    bundle = separate_stems(
        input_path=request.input_path,
        model_name=request.model_name,
        device=request.device,
        output_root=OUTPUTS_DIR,
    )

    selection = select_target(bundle, resolved_target)
    artifact_paths = save_selection_artifacts(bundle, selection)
    processed_target = apply_effect(
        audio=selection.target_audio,
        sample_rate=selection.sample_rate,
        settings=request.effect,
        time_range=request.time_range,
        target_name=selection.resolved_target,
        layers=selection.layers,
    )
    final_mix = mix_processed_target(
        full_mix=selection.full_mix,
        dry_target=selection.target_audio,
        processed_target=processed_target,
    )

    output_path = resolve_render_path(
        song_dir=bundle.song_dir,
        requested_output=request.output_name,
        effect_name=request.effect.name,
        target_name=selection.resolved_target,
    )
    save_audio(output_path, final_mix, selection.sample_rate)

    print("Audio render finished")
    print(f"Input: {request.input_path}")
    print(f"Resolved target: {selection.resolved_target}")
    print(f"Target note: {selection.note}")
    print(f"Demucs model: {bundle.model_name}")
    print(f"Demucs bag model: {bundle.is_bag_model}")
    print(f"Render limit: first {TEST_RENDER_LIMIT_SECONDS:.0f} seconds only")
    print(f"Stems folder: {bundle.stems_dir}")
    if artifact_paths:
        print("Derived artifacts:")
        for path in artifact_paths:
            print(f"  {path}")
    print(f"Final output: {output_path}")


if __name__ == "__main__":
    main()
