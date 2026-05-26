"use client";

import { createLiveStemEngine, applyAllLiveSettingsToEngine } from "./live-audio";
import {
  loadCachedStemSettings,
  normalizeStemSettings,
} from "./settings";
import type { AnalyzeUploadResponse } from "./types";

export async function prepareAnalyzedSession(
  payload: AnalyzeUploadResponse,
  cacheKey: string,
  volume: number,
  onProgress?: (message: string) => void,
) {
  const nextStemOptions = payload.stem_options?.length
    ? payload.stem_options
    : [{ value: "full_mix", label: "Full Mix" }];
  const cachedSettings = loadCachedStemSettings(cacheKey);
  const normalizedSettings = normalizeStemSettings(nextStemOptions, cachedSettings);

  const liveEngine = await createLiveStemEngine(payload.stem_urls ?? {}, onProgress);
  liveEngine.masterGain.gain.value = volume / 100;
  applyAllLiveSettingsToEngine(liveEngine, normalizedSettings);

  return {
    nextStemOptions,
    normalizedSettings,
    liveEngine,
  };
}
