"use client";

import { createLiveStemEngine, applyAllLiveSettingsToEngine } from "./live-audio";
import {
  loadCachedStemSettings,
  normalizeStemSettings,
} from "./settings";
import type { AnalyzeUploadResponse, LiveStemEngine, StemUiSettings } from "./types";

export function prepareAnalyzedSessionState(
  payload: AnalyzeUploadResponse,
  cacheKey: string,
) {
  const nextStemOptions = payload.stem_options?.length
    ? payload.stem_options
    : [{ value: "full_mix", label: "Full Mix" }];
  const cachedSettings = loadCachedStemSettings(cacheKey);
  const normalizedSettings = normalizeStemSettings(nextStemOptions, cachedSettings);

  return {
    nextStemOptions,
    normalizedSettings,
  };
}

export async function prepareLiveEngine(
  payload: AnalyzeUploadResponse,
  volume: number,
  settingsByStem: Record<string, StemUiSettings>,
  onProgress?: (message: string) => void,
): Promise<LiveStemEngine> {
  const liveEngine = await createLiveStemEngine(payload.stem_urls ?? {}, onProgress);
  liveEngine.masterGain.gain.value = volume / 100;
  applyAllLiveSettingsToEngine(liveEngine, settingsByStem);
  return liveEngine;
}
