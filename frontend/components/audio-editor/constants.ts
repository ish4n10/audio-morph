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
  full_mix: "rgba(15, 118, 110, 0.16)",
  vocals: "rgba(11, 79, 74, 0.16)",
  drums: "rgba(15, 118, 110, 0.22)",
  bass: "rgba(11, 79, 74, 0.22)",
  synth: "rgba(15, 118, 110, 0.12)",
  other: "rgba(122, 113, 101, 0.18)",
};

export const STEM_BORDERS: Record<string, string> = {
  full_mix: "#0F766E",
  vocals: "#0B4F4A",
  drums: "#0F766E",
  bass: "#0B4F4A",
  synth: "#7A7165",
  other: "#7A7165",
};
