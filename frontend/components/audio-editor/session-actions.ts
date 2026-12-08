"use client";

import { BACKEND_URL, DEMO_PROJECT_CACHE_KEY } from "./constants";
import { renderFrontendLiveMixBlob } from "./export-live-mix";
import { prepareAnalyzedSessionState, prepareLiveEngine } from "./project-session";
import { createDefaultStemUiSettings } from "./settings";
import {
  YoutubeAuthRequiredError,
  clearYoutubeCookies,
  getStoredYoutubeCookies,
} from "./youtube-cookies";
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
  setProcessingError: (value: string | null) => void;
  setStatusText: (value: string) => void;
};

export async function bootstrapDemoSession(
  volume: number,
  callbacks: DemoCallbacks,
) {
  const payload = await fetchDemoSession();
  if (!payload || !payload.session_id || !payload.source_audio_url) {
    return;
  }

  callbacks.setProjectCacheKey(DEMO_PROJECT_CACHE_KEY);
  callbacks.setSessionId(payload.session_id);
  callbacks.setOriginalUrl(new URL(payload.source_audio_url, BACKEND_URL).toString());
  callbacks.setFileName(payload.source_name || "Audio Morph Demo Track");
  callbacks.setPlaybackMode("original");
  callbacks.setStemOptions(
    payload.stem_options?.length
      ? payload.stem_options
      : [{ value: "full_mix", label: "Full Mix" }],
  );
  callbacks.setSelectedStem("full_mix");
  callbacks.setProcessingError(null);
  callbacks.setStatusText(
    "A demo track is loading so you can try the filters immediately.",
  );

  const prepared = prepareAnalyzedSessionState(payload, DEMO_PROJECT_CACHE_KEY);
  callbacks.setStemSettingsByTarget(prepared.normalizedSettings);
  callbacks.setStemOptions(prepared.nextStemOptions);
  callbacks.setProcessingError(null);
  callbacks.setStatusText(
    "A demo track is loaded so you can try the filters immediately. Editable layers are preparing in the background.",
  );

  return { payload, prepared };
}

export async function uploadAndAnalyzeTrack(
  file: File,
  cacheKey: string,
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

  const responsePayload = (await response.json()) as AnalyzeUploadResponse;
  if (!responsePayload.session_id) {
    throw new Error("Track analysis finished, but no session id was returned.");
  }

  const payload = await ensureHydratedSessionPayload(responsePayload);
  const prepared = prepareAnalyzedSessionState(payload, cacheKey);
  return { payload, prepared };
}

export async function downloadSourceLink(sourceLink: string) {
  const formData = new FormData();
  formData.append("source_url", sourceLink.trim());
  const cookies = getStoredYoutubeCookies();
  if (cookies) {
    formData.append("youtube_cookies", cookies);
  }
  const response = await fetch(`${BACKEND_URL}/api/v1/audio/download-link`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { error?: string; detail?: string; code?: string }
      | null;
    if (payload?.code === "youtube_auth_required") {
      // Saved cookies were rejected (expired or invalid): drop them and ask again.
      if (cookies) clearYoutubeCookies();
      throw new YoutubeAuthRequiredError(
        payload.error ?? "YouTube needs a fresh sign-in cookie.",
        Boolean(cookies),
      );
    }
    throw new Error(payload?.error ?? payload?.detail ?? "Link import failed.");
  }

  return (await response.json()) as AnalyzeUploadResponse;
}

export async function analyzePreparedLinkSession(
  sessionId: string,
  cacheKey: string,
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

  const responsePayload = (await response.json()) as AnalyzeUploadResponse;
  const payload = await ensureHydratedSessionPayload(responsePayload);
  const prepared = prepareAnalyzedSessionState(payload, cacheKey);
  return { payload, prepared };
}

export async function loadLiveMixEngine(
  sessionId: string,
  volume: number,
  settingsByStem: Record<string, StemUiSettings>,
  onProgress?: (message: string) => void,
) {
  const hydratedPayload = await fetchAnalyzedSession(sessionId);
  return loadLiveMixEngineFromPayload(
    hydratedPayload,
    volume,
    settingsByStem,
    onProgress,
  );
}

export async function loadLiveMixEngineFromPayload(
  payload: AnalyzeUploadResponse,
  volume: number,
  settingsByStem: Record<string, StemUiSettings>,
  onProgress?: (message: string) => void,
) {
  const liveEngine = await prepareLiveEngine(
    payload,
    volume,
    settingsByStem,
    onProgress,
  );
  return { payload, liveEngine };
}

async function ensureHydratedSessionPayload(payload: AnalyzeUploadResponse) {
  if (!payload.session_id) {
    throw new Error("The backend did not return a session id.");
  }
  if (isHydratedSessionPayload(payload)) {
    return payload;
  }
  return fetchAnalyzedSession(payload.session_id);
}

async function fetchAnalyzedSession(sessionId: string) {
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch(`${BACKEND_URL}/api/v1/audio/sessions/${sessionId}`, {
      cache: "no-store",
    });
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: string; detail?: string }
        | null;
      throw new Error(
        payload?.error ??
          payload?.detail ??
          "The track analysis finished, but the session could not be loaded.",
      );
    }

    const payload = (await response.json()) as AnalyzeUploadResponse;
    if (isHydratedSessionPayload(payload)) {
      return payload;
    }

    if (attempt < maxAttempts) {
      await waitForSessionHydration(250 * attempt);
      continue;
    }

    return payload;
  }

  throw new Error("The analyzed session could not be loaded.");
}

async function fetchDemoSession() {
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch(`${BACKEND_URL}/api/v1/audio/demo-session`, {
      cache: "no-store",
    });
    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as AnalyzeUploadResponse;
    if (!payload.session_id) {
      return null;
    }

    if (isHydratedSessionPayload(payload)) {
      return payload;
    }

    if (attempt < maxAttempts) {
      await waitForSessionHydration(250 * attempt);
    }
  }

  return null;
}

function isHydratedSessionPayload(payload: AnalyzeUploadResponse) {
  if (!payload.source_audio_url) {
    return false;
  }

  const availableStemCount = payload.available_stems?.length ?? 0;
  if (availableStemCount === 0) {
    return true;
  }

  const stemUrlCount = Object.keys(payload.stem_urls ?? {}).length;
  return stemUrlCount >= availableStemCount;
}

function waitForSessionHydration(delayMs: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, delayMs);
  });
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

  if (params.liveReady && params.liveEngine) {
    return {
      blob: await renderFrontendLiveMixBlob(
        params.liveEngine,
        params.stemSettingsByTarget,
        params.volume,
      ),
      baseName,
      exportFormat: "wav",
      exportSource: "frontend-live-mix",
    };
  }

  const formData = new FormData();
  formData.append("session_id", params.sessionId);
  formData.append("stem_settings", JSON.stringify(params.stemSettingsByTarget));
  const response = await fetch(`${BACKEND_URL}/api/v1/audio/export-wav`, {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { error?: string; detail?: string }
      | null;
    throw new Error(payload?.detail ?? payload?.error ?? "WAV export failed.");
  }

  return {
    blob: await response.blob(),
    baseName,
    exportFormat: response.headers.get("X-Export-Format") ?? "wav",
    exportSource: response.headers.get("X-Export-Source") ?? "backend-render",
  };
}

export function createEmptyStemSettings() {
  return { full_mix: createDefaultStemUiSettings() };
}
