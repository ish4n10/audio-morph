"use client";

import type {
  PointerEvent as ReactPointerEvent,
} from "react";

import { DEFAULT_EQ_GAINS } from "./constants";
import type { StemOption, StemUiSettings, ChainSettings } from "./types";

export function createDefaultStemUiSettings(): StemUiSettings {
  return {
    bassGain: 0,
    bassCutoff: 120,
    eqGains: [...DEFAULT_EQ_GAINS],
    reverbMix: 0,
    reverbDecay: 1.4,
    eightDSpeed: 0.55,
    eightDDepth: 0,
  };
}

export function toChainSettings(settings: StemUiSettings): ChainSettings {
  return {
    bassGainDb: settings.bassGain,
    bassCutoffHz: settings.bassCutoff,
    eqGains: settings.eqGains,
    reverbMix: settings.reverbMix / 100,
    reverbDecaySeconds: settings.reverbDecay,
    eightDSpeed: settings.eightDSpeed,
    eightDDepth: settings.eightDDepth / 100,
  };
}

export function createBrowserCacheKey(file: File) {
  return `audio-morph-live-settings:${file.name}:${file.size}:${file.lastModified}`;
}

export function loadCachedStemSettings(cacheKey: string | null) {
  if (!cacheKey || typeof window === "undefined") {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(cacheKey);
    if (!raw) {
      return null;
    }
    return JSON.parse(raw) as Record<string, StemUiSettings>;
  } catch {
    return null;
  }
}

export function normalizeStemSettings(
  options: StemOption[],
  cached: Record<string, StemUiSettings> | null,
) {
  const normalized: Record<string, StemUiSettings> = {};
  for (const option of options) {
    normalized[option.value] = cached?.[option.value]
      ? {
          ...createDefaultStemUiSettings(),
          ...cached[option.value],
          eqGains: Array.isArray(cached[option.value].eqGains)
            ? [...cached[option.value].eqGains]
            : [...DEFAULT_EQ_GAINS],
        }
      : createDefaultStemUiSettings();
  }

  if (!normalized.full_mix) {
    normalized.full_mix = createDefaultStemUiSettings();
  }

  return normalized;
}

export function createDefaultStemSettingsMap(options: StemOption[]) {
  const normalized: Record<string, StemUiSettings> = {};
  for (const option of options) {
    normalized[option.value] = createDefaultStemUiSettings();
  }
  if (!normalized.full_mix) {
    normalized.full_mix = createDefaultStemUiSettings();
  }
  return normalized;
}

export function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "00:00";
  }

  const totalSeconds = Math.floor(seconds);
  const minutes = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

export function createWaveformBars() {
  return Array.from({ length: 160 }, (_, index) => {
    const pulse = Math.sin(index * 0.37) * 0.22 + Math.cos(index * 0.14) * 0.11;
    const drift = ((index * 29) % 17) / 17;
    return Math.max(0.12, Math.min(1, 0.24 + pulse + drift * 0.42));
  });
}

export function createEightDCurve(speed: number, depth: number) {
  const width = 520;
  const height = 160;
  const baseline = height / 2;
  const clippedDepth = Math.min(Math.max(depth / 100, 0), 1);
  const amplitude = 16 + clippedDepth * 48;
  const cycles = 0.75 + speed * 1.6;
  const samples = 48;
  const dwellStrength = 1 + clippedDepth * 3.5;
  const sideSpan = 0.2 + clippedDepth * 0.8;

  const points = Array.from({ length: samples + 1 }, (_, index) => {
    const x = (index / samples) * width;
    const progress = index / samples;
    const rawWave = Math.sin(progress * Math.PI * 2 * cycles);
    const shapedWave = Math.tanh(rawWave * dwellStrength) / Math.tanh(dwellStrength);
    const y = baseline - shapedWave * amplitude * sideSpan;
    return { x, y };
  });

  const path = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(" ");

  const markerPoint = points[Math.round(samples * 0.68)];
  return { path, markerPoint };
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

export function gainToPercent(gain: number) {
  return ((clamp(gain, -12, 12) + 12) / 24) * 100;
}

export function pointerEventToEqGain(
  event: ReactPointerEvent<HTMLButtonElement>,
  element: HTMLButtonElement | null,
  fallbackGain = 0,
) {
  if (!element || !element.isConnected) {
    return fallbackGain;
  }

  const rect = element.getBoundingClientRect();
  if (rect.height <= 0) {
    return fallbackGain;
  }
  const relativeY = clamp(event.clientY - rect.top, 0, rect.height);
  const progressFromBottom = 1 - relativeY / rect.height;
  const gain = progressFromBottom * 24 - 12;
  return Math.round(gain);
}

export function applyUiSettings(
  settings: StemUiSettings,
  controls: {
    setBassGain: (value: number) => void;
    setBassCutoff: (value: number) => void;
    setEqGains: (value: number[]) => void;
    setReverbMix: (value: number) => void;
    setReverbDecay: (value: number) => void;
    setEightDSpeed: (value: number) => void;
    setEightDDepth: (value: number) => void;
  },
) {
  controls.setBassGain(settings.bassGain);
  controls.setBassCutoff(settings.bassCutoff);
  controls.setEqGains([...settings.eqGains]);
  controls.setReverbMix(settings.reverbMix);
  controls.setReverbDecay(settings.reverbDecay);
  controls.setEightDSpeed(settings.eightDSpeed);
  controls.setEightDDepth(settings.eightDDepth);
}

export function areNumberArraysEqual(left: number[], right: number[]) {
  if (left.length !== right.length) {
    return false;
  }

  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }

  return true;
}

export function areStemUiSettingsEqual(left: StemUiSettings, right: StemUiSettings) {
  return (
    left.bassGain === right.bassGain &&
    left.bassCutoff === right.bassCutoff &&
    areNumberArraysEqual(left.eqGains, right.eqGains) &&
    left.reverbMix === right.reverbMix &&
    left.reverbDecay === right.reverbDecay &&
    left.eightDSpeed === right.eightDSpeed &&
    left.eightDDepth === right.eightDDepth
  );
}

export function resolveStemTarget(targetStem: string): string | null {
  if (targetStem === "full_mix") {
    return null;
  }
  if (targetStem === "synth") {
    return "other";
  }
  return targetStem;
}
