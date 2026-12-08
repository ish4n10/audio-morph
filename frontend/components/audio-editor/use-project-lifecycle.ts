"use client";

import type {
  ChangeEvent,
  Dispatch,
  MutableRefObject,
  RefObject,
  SetStateAction,
} from "react";
import { useEffect } from "react";

import { BACKEND_URL, DEMO_PROJECT_CACHE_KEY } from "./constants";
import {
  analyzePreparedLinkSession,
  bootstrapDemoSession,
  createEmptyStemSettings,
  downloadSourceLink,
  exportCurrentMix,
  loadLiveMixEngine,
  loadLiveMixEngineFromPayload,
  uploadAndAnalyzeTrack,
} from "./session-actions";
import { createBrowserCacheKey } from "./settings";
import { YOUTUBE_AUTH_EVENT, YoutubeAuthRequiredError } from "./youtube-cookies";
import type {
  AnalyzeUploadResponse,
  LiveStemEngine,
  StemOption,
  StemUiSettings,
} from "./types";

type LifecycleParams = {
  volume: number;
  sourceLink: string;
  fileName: string;
  liveReady: boolean;
  sessionId: string | null;
  stemSettingsByTarget: Record<string, StemUiSettings>;
  liveEngineRef: MutableRefObject<LiveStemEngine | null>;
  demoBootstrappedRef: MutableRefObject<boolean>;
  userProjectStartedRef: MutableRefObject<boolean>;
  fileInputRef: RefObject<HTMLInputElement | null>;
  pauseCurrentMode: () => void;
  setFileName: (value: string) => void;
  setOriginalUrl: Dispatch<SetStateAction<string | null>>;
  setPlaybackMode: (value: "original" | "live_stems") => void;
  setSessionId: (value: string | null) => void;
  setProjectCacheKey: (value: string | null) => void;
  setStemOptions: (value: StemOption[]) => void;
  setSelectedStem: (value: string) => void;
  setStemSettingsByTarget: (value: Record<string, StemUiSettings>) => void;
  setTimelineStart: (value: number) => void;
  setTimelineEnd: (value: number) => void;
  setTimelineFilters: (value: any[]) => void;
  setSelectedTimelineId: (value: string | null) => void;
  setCurrentTime: (value: number) => void;
  setDuration: (value: number) => void;
  setLiveReady: (value: boolean) => void;
  setIsAnalyzing: (value: boolean) => void;
  setIsPreparingLiveMix: (value: boolean) => void;
  setIsExporting: (value: boolean) => void;
  setProcessingError: (value: string | null) => void;
  setStatusText: (value: string) => void;
};

export function useProjectLifecycle(params: LifecycleParams) {
  const resetProjectState = () => {
    params.setLiveReady(false);
    params.setPlaybackMode("original");
    params.setSessionId(null);
    params.setStemOptions([{ value: "full_mix", label: "Full Mix" }]);
    params.setSelectedStem("full_mix");
    params.setStemSettingsByTarget(createEmptyStemSettings());
    params.setTimelineStart(0);
    params.setTimelineEnd(12);
    params.setTimelineFilters([]);
    params.setSelectedTimelineId(null);
    params.setCurrentTime(0);
    params.setDuration(0);
  };

  useEffect(() => {
    if (params.demoBootstrappedRef.current || params.userProjectStartedRef.current) {
      return;
    }

    let cancelled = false;
    const loadDemoSession = async () => {
      try {
        const result = await bootstrapDemoSession(params.volume, {
          setProjectCacheKey: (value) => params.setProjectCacheKey(value),
          setSessionId: (value) => params.setSessionId(value),
          setOriginalUrl: (value) => params.setOriginalUrl(value),
          setFileName: (value) => params.setFileName(value),
          setPlaybackMode: (value) => params.setPlaybackMode(value),
          setStemOptions: (value) =>
            params.setStemOptions(value ?? [{ value: "full_mix", label: "Full Mix" }]),
          setSelectedStem: (value) => params.setSelectedStem(value),
          setStemSettingsByTarget: (value) => params.setStemSettingsByTarget(value),
          setProcessingError: (value) => params.setProcessingError(value),
          setStatusText: (value) => params.setStatusText(value),
        });
        if (!cancelled && !params.userProjectStartedRef.current && result) {
          void prepareSpecificLiveMix(
            result.payload,
            result.prepared.normalizedSettings,
            "Preparing demo editable layers in the background...",
          );
        }
        if (!cancelled && !params.userProjectStartedRef.current) {
          params.demoBootstrappedRef.current = true;
        }
      } catch (error) {
        if (!cancelled && !params.userProjectStartedRef.current) {
          params.setProcessingError(
            error instanceof Error ? error.message : "The demo track could not be prepared.",
          );
          params.setStatusText(
            "The demo track could not finish loading. You can still upload your own track.",
          );
        }
      }
    };

    void loadDemoSession();
    return () => {
      cancelled = true;
    };
  }, []);

  const triggerUpload = () => params.fileInputRef.current?.click();

  const onSongSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    params.userProjectStartedRef.current = true;
    params.pauseCurrentMode();
    params.liveEngineRef.current?.dispose();
    params.liveEngineRef.current = null;

    const cacheKey = createBrowserCacheKey(file);
    params.setProjectCacheKey(cacheKey);
    params.setOriginalUrl((current) => {
      if (current?.startsWith("blob:")) URL.revokeObjectURL(current);
      return URL.createObjectURL(file);
    });
    params.setFileName(file.name);
    resetProjectState();
    params.setProjectCacheKey(cacheKey);
    params.setIsAnalyzing(true);
    params.setProcessingError(null);
    params.setStatusText(
      "Track loaded. Preparing editable layers for vocals, drums, bass, and the rest of the mix.",
    );

    try {
      const { payload, prepared } = await uploadAndAnalyzeTrack(file, cacheKey);
      params.setSessionId(payload.session_id);
      params.setStemOptions(prepared.nextStemOptions);
      params.setStemSettingsByTarget(prepared.normalizedSettings);
      params.setStatusText(
        "Track is ready. Original playback is instant, and editable layers are preparing in the background.",
      );
      void prepareSpecificLiveMix(
        payload,
        prepared.normalizedSettings,
        "Preparing editable layers in the background...",
      );
    } catch (error) {
      params.setProcessingError(
        error instanceof Error ? error.message : "Unexpected backend analysis error.",
      );
      params.setStatusText("Could not prepare the track layers.");
    } finally {
      params.setIsAnalyzing(false);
    }
  };

  const analyzeLinkSession = async (sessionIdToAnalyze: string, cacheKey: string) => {
    try {
      const { payload, prepared } = await analyzePreparedLinkSession(sessionIdToAnalyze, cacheKey);
      params.setStemOptions(prepared.nextStemOptions);
      params.setStemSettingsByTarget(prepared.normalizedSettings);
      params.setStatusText(
        "The source track is ready. Editable layers are preparing in the background.",
      );
      void prepareSpecificLiveMix(
        payload,
        prepared.normalizedSettings,
        "Preparing editable layers in the background...",
      );
    } catch (error) {
      params.setProcessingError(
        error instanceof Error ? error.message : "Unexpected layer analysis error.",
      );
      params.setStatusText(
        "The original track is ready, but the editable layers could not be prepared.",
      );
    } finally {
      params.setIsAnalyzing(false);
    }
  };

  const analyzeSourceLink = async () => {
    if (!params.sourceLink.trim()) {
      params.setProcessingError(
        "Paste a YouTube video link or a Spotify track link first.",
      );
      return;
    }

    params.userProjectStartedRef.current = true;
    params.pauseCurrentMode();
    params.liveEngineRef.current?.dispose();
    params.liveEngineRef.current = null;

    const normalizedLabel = params.sourceLink.includes("spotify.com")
      ? "Spotify track"
      : "Linked track";

    resetProjectState();
    params.setOriginalUrl(null);
    params.setFileName(normalizedLabel);
    params.setIsAnalyzing(true);
    params.setProcessingError(null);
    params.setStatusText("Fetching the source track so it can start playing.");

    try {
      const payload = await downloadSourceLink(params.sourceLink);
      const cacheKey = `audio-morph-link-settings:${params.sourceLink.trim()}`;
      params.setProjectCacheKey(cacheKey);
      params.setSessionId(payload.session_id);
      params.setOriginalUrl(
        payload.source_audio_url
          ? new URL(payload.source_audio_url, BACKEND_URL).toString()
          : null,
      );
      params.setFileName(payload.source_name || normalizedLabel);
      params.setStatusText(
        "The source track was downloaded. Loading it into the player while editable layers are prepared in the background.",
      );
      void analyzeLinkSession(payload.session_id, cacheKey);
    } catch (error) {
      if (error instanceof YoutubeAuthRequiredError) {
        window.dispatchEvent(new CustomEvent(YOUTUBE_AUTH_EVENT));
        params.setProcessingError(
          error.hadCookies
            ? "Your saved YouTube cookie expired or was rejected. Paste a new one below."
            : "YouTube is asking for a sign-in cookie. Paste one below, then load the link again.",
        );
        params.setStatusText("YouTube needs a cookie to import that link.");
        params.setIsAnalyzing(false);
        return;
      }
      params.setProcessingError(
        error instanceof Error ? error.message : "Unexpected link import error.",
      );
      params.setStatusText("Could not import that link.");
      params.setIsAnalyzing(false);
    }
  };

  const exportWav = async () => {
    if (!params.sessionId) {
      params.setProcessingError(
        "Upload a track and wait for the layers to finish loading first.",
      );
      return;
    }

    params.setIsExporting(true);
    params.setProcessingError(null);
    params.setStatusText("Preparing your WAV export...");

    try {
      if (params.liveReady && params.liveEngineRef.current) {
        params.setStatusText("Rendering the current live mix from the browser for export...");
      }

      const { blob, baseName, exportFormat, exportSource } = await exportCurrentMix({
        sessionId: params.sessionId,
        fileName: params.fileName,
        liveReady: params.liveReady,
        liveEngine: params.liveEngineRef.current,
        stemSettingsByTarget: params.stemSettingsByTarget,
        volume: params.volume,
      });

      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = downloadUrl;
      anchor.download = `${baseName}.${exportFormat}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(downloadUrl);

      params.setStatusText(
        exportSource === "frontend-live-mix"
          ? "Your current live mix was exported as WAV."
          : "Your WAV export is ready.",
      );
    } catch (error) {
      params.setProcessingError(
        error instanceof Error ? error.message : "Unexpected WAV export error.",
      );
      params.setStatusText("Could not export WAV.");
    } finally {
      params.setIsExporting(false);
    }
  };

  const prepareLiveMix = async () => {
    return prepareSpecificLiveMix(
      params.sessionId,
      params.stemSettingsByTarget,
      "Preparing editable layers for Live Mix...",
    );
  };

  const prepareSpecificLiveMix = async (
    targetSession: string | AnalyzeUploadResponse | null,
    settingsByStem: Record<string, StemUiSettings>,
    initialStatusText: string,
  ) => {
    const targetSessionId =
      typeof targetSession === "string" || targetSession === null
        ? targetSession
        : targetSession.session_id;
    if (!targetSessionId) {
      params.setProcessingError("Upload a track and wait for it to finish preparing first.");
      return false;
    }

    if (params.liveReady && params.liveEngineRef.current && params.sessionId === targetSessionId) {
      return true;
    }

    params.setIsPreparingLiveMix(true);
    params.setProcessingError(null);
    params.setStatusText(initialStatusText);

    try {
      const { liveEngine } =
        typeof targetSession === "string" || targetSession === null
          ? await loadLiveMixEngine(
              targetSessionId,
              params.volume,
              settingsByStem,
              (message) => params.setStatusText(message),
            )
          : await loadLiveMixEngineFromPayload(
              targetSession,
              params.volume,
              settingsByStem,
              (message) => params.setStatusText(message),
            );
      if (params.liveEngineRef.current && params.liveEngineRef.current !== liveEngine) {
        params.liveEngineRef.current.dispose();
      }
      params.liveEngineRef.current = liveEngine;
      params.setLiveReady(true);
      params.setStatusText(
        "Live Mix is ready. Each layer keeps its own sound settings while you switch between them.",
      );
      return true;
    } catch (error) {
      params.setProcessingError(
        error instanceof Error ? error.message : "The editable layers could not be prepared.",
      );
      params.setStatusText("Could not prepare Live Mix.");
      return false;
    } finally {
      params.setIsPreparingLiveMix(false);
    }
  };

  return {
    triggerUpload,
    onSongSelected,
    analyzeSourceLink,
    exportWav,
    prepareLiveMix,
  };
}
