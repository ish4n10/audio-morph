"use client";

export function normalizeBackendUrl(rawValue: string | undefined) {
  const fallback = "http://127.0.0.1:8000";
  if (!rawValue || !rawValue.trim()) {
    return fallback;
  }

  const trimmed = rawValue.trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  return `https://${trimmed}`;
}

export const BACKEND_URL = normalizeBackendUrl(
  process.env.NEXT_PUBLIC_AUDIO_BACKEND_URL,
);

export const EQ_BANDS = [60, 150, 400, 1000, 2500, 6000, 16000] as const;
export const DEFAULT_EQ_GAINS = [0, 0, 0, 0, 0, 0, 0];
export const DEFAULT_REVERB_DECAY = 1.4;
export const DEMO_PROJECT_CACHE_KEY = "audio-morph-demo-session";

export const STEM_COLORS: Record<string, string> = {
  full_mix: "rgba(100, 68, 248, 0.18)",
  vocals: "rgba(255, 112, 147, 0.22)",
  drums: "rgba(88, 156, 255, 0.22)",
  bass: "rgba(52, 199, 120, 0.22)",
  synth: "rgba(255, 179, 71, 0.24)",
  other: "rgba(147, 112, 219, 0.22)",
};

export const STEM_BORDERS: Record<string, string> = {
  full_mix: "#6444f8",
  vocals: "#ff7093",
  drums: "#589cff",
  bass: "#34c778",
  synth: "#ffb347",
  other: "#9370db",
};
