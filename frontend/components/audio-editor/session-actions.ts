"use client";

import { BACKEND_URL, DEMO_PROJECT_CACHE_KEY } from "./constants";
import { renderFrontendLiveMixBlob } from "./export-live-mix";
import { prepareAnalyzedSession } from "./project-session";
import { createDefaultStemUiSettings } from "./settings";
import type { AnalyzeUploadResponse, LiveStemEngine, StemUiSettings } from "./types";

type DemoCallbacks = {
  setProjectCacheKey: (value: string) => void;
  setSessionId: (value: string) => void;
  setOriginalUrl: (value: string) => void;
  setFileName: (value: string) => void;
  setPlaybackMode: (value: "original" | "live_stems") => void;
  setStemOptions: (value: AnalyzeUploadResponse["stem_options"]) => void;
  setSelectedStem: (value: string) => void;
  setStemSettingsByTarget: (value: Record<string, StemUiSettings>) => void;
  setLiveReady: (value: boolean) => void;
  setProcessingError: (value: string | null) => void;
  setStatusText: (value: string) => void;
  setLiveEngine: (value: LiveStemEngine) => void;
};

export async function bootstrapDemoSession(
  volume: number,
  callbacks: DemoCallbacks,
) {
  const response = await fetch(`${BACKEND_URL}/api/v1/audio/demo-session`);
  if (!response.ok) {
    return;
  }

  const payload = (await response.json()) as AnalyzeUploadResponse;
  if (!payload.session_id || !payload.source_audio_url) {
    return;
  }

  const prepared = await prepareAnalyzedSession(payload, DEMO_PROJECT_CACHE_KEY, volume);
  callbacks.setProjectCacheKey(DEMO_PROJECT_CACHE_KEY);
  callbacks.setSessionId(payload.session_id);
  callbacks.setOriginalUrl(new URL(payload.source_audio_url, BACKEND_URL).toString());
  callbacks.setFileName(payload.source_name || "Audio Morph Demo Track");
  callbacks.setPlaybackMode("original");
  callbacks.setStemOptions(prepared.nextStemOptions);
  callbacks.setSelectedStem("full_mix");
  callbacks.setStemSettingsByTarget(prepared.normalizedSettings);
  callbacks.setLiveEngine(prepared.liveEngine);
  callbacks.setLiveReady(true);
  callbacks.setProcessingError(null);
  callbacks.setStatusText(
    "A demo track is loaded so you can try the filters immediately. Upload your own track anytime.",
  );
}

export async function uploadAndAnalyzeTrack(
  file: File,
  cacheKey: string,
  volume: number,
) {
  const formData = new FormData();
  formData.append("file", file);
  const response = await fetch(`${BACKEND_URL}/api/v1/audio/analyze-upload`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { error?: string; detail?: string }
      | null;
    throw new Error(payload?.error ?? payload?.detail ?? "Track preparation failed.");
  }

  const payload = (await response.json()) as AnalyzeUploadResponse;
  const prepared = await prepareAnalyzedSession(payload, cacheKey, volume);
  return { payload, prepared };
}

export async function downloadSourceLink(sourceLink: string) {
  const formData = new FormData();
  formData.append("source_url", sourceLink.trim());
  const response = await fetch(`${BACKEND_URL}/api/v1/audio/download-link`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { error?: string; detail?: string }
      | null;
    throw new Error(payload?.error ?? payload?.detail ?? "Link import failed.");
  }

  return (await response.json()) as AnalyzeUploadResponse;
}

export async function analyzePreparedLinkSession(
  sessionId: string,
  cacheKey: string,
  volume: number,
) {
  const formData = new FormData();
  formData.append("session_id", sessionId);
  const response = await fetch(`${BACKEND_URL}/api/v1/audio/analyze-session`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { error?: string; detail?: string }
      | null;
    throw new Error(payload?.error ?? payload?.detail ?? "Layer analysis failed.");
  }

  const payload = (await response.json()) as AnalyzeUploadResponse;
  const prepared = await prepareAnalyzedSession(payload, cacheKey, volume);
  return { payload, prepared };
}

export async function exportCurrentMix(params: {
  sessionId: string;
  fileName: string;
  liveReady: boolean;
  liveEngine: LiveStemEngine | null;
  stemSettingsByTarget: Record<string, StemUiSettings>;
  volume: number;
}) {
  const baseName = params.fileName.replace(/\.[^/.]+$/, "") || "audio-morph-export";
  let response: Response;

  if (params.liveReady && params.liveEngine) {
    const wavBlob = await renderFrontendLiveMixBlob(
      params.liveEngine,
      params.stemSettingsByTarget,
      params.volume,
    );
    const formData = new FormData();
    formData.append("audio_file", wavBlob, `${baseName}.wav`);
    formData.append("base_name", baseName);
    response = await fetch(`${BACKEND_URL}/api/v1/audio/transcode-mp3`, {
      method: "POST",
      body: formData,
    });
  } else {
    const formData = new FormData();
    formData.append("session_id", params.sessionId);
    formData.append("stem_settings", JSON.stringify(params.stemSettingsByTarget));
    response = await fetch(`${BACKEND_URL}/api/v1/audio/export-mp3`, {
      method: "POST",
      body: formData,
    });
  }

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { error?: string; detail?: string }
      | null;
    throw new Error(payload?.detail ?? payload?.error ?? "MP3 export failed.");
  }

  return {
    blob: await response.blob(),
    baseName,
    exportFormat: response.headers.get("X-Export-Format") ?? "mp3",
    exportSource: response.headers.get("X-Export-Source") ?? "backend-render",
  };
}

export function createEmptyStemSettings() {
  return { full_mix: createDefaultStemUiSettings() };
}
