"""Deterministic target resolution from user text."""

from __future__ import annotations


TARGET_ALIASES = {
    "tabla_like": ["tabla", "dholak", "tabla_like"],
    "vocals_drums_pair": ["vocals_drums", "drums_vocals", "vocal drums", "drums vocal"],
    "vocals_tabla_pair": ["vocals_tabla", "tabla_vocals", "vocal tabla", "tabla vocal"],
    "drums_percussive": ["percussion", "percussive", "drums_percussive"],
    "drums": ["drums", "drum"],
    "bass": ["bass"],
    "vocals": ["vocals", "vocal", "voice"],
    "other": ["other", "music", "instrumental"],
}


def resolve_target(text: str) -> str:
    """Map free text like `tabla` or `voice` to an internal target name."""

    normalized = text.strip().lower()

    for resolved_target, aliases in TARGET_ALIASES.items():
        if normalized in aliases:
            return resolved_target

    alias_pairs: list[tuple[str, str]] = []
    for resolved_target, aliases in TARGET_ALIASES.items():
        for alias in aliases:
            alias_pairs.append((resolved_target, alias))

    for resolved_target, alias in sorted(alias_pairs, key=lambda item: len(item[1]), reverse=True):
        if alias in normalized:
            return resolved_target

    supported = ", ".join(sorted(TARGET_ALIASES))
    raise ValueError(f"Unsupported target `{text}`. Supported targets: {supported}.")
