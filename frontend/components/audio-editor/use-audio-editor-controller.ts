"use client";

import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  applyAllLiveSettingsToEngine,
  getStemEngineCurrentTime,
  hasStemEngineEnded,
  isStemEnginePaused,
  pauseStemEngine,
  playStemEngine,
  resyncStemDrift,
  seekAudioElement,
  setPlaybackPosition,
  shouldApplyLiveSettings,
  syncStemTimes,
  waitForAudioSeek,
} from "./live-audio";
import { createOriginalAudioHandlers } from "./original-audio-handlers";
import {
  applyUiSettings,
  areStemUiSettingsEqual,
  clamp,
  createDefaultStemSettingsMap,
  createDefaultStemUiSettings,
  createEightDCurve,
  createWaveformBars,
  pointerEventToEqGain,
} from "./settings";
import type { LiveStemEngine, StemOption, StemUiSettings, TimelineFilter } from "./types";
import { createEmptyStemSettings } from "./session-actions";
import { useProjectLifecycle } from "./use-project-lifecycle";

export function useAudioEditorController() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const liveEngineRef = useRef<LiveStemEngine | null>(null);
  const waveformPanelRef = useRef<HTMLDivElement | null>(null);
  const isLoadingProfileRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const scrubReleaseTimeoutRef = useRef<number | null>(null);
  const currentTimeRef = useRef(0);
  const demoBootstrappedRef = useRef(false);
  const userProjectStartedRef = useRef(false);
  const eqDragIndexRef = useRef<number | null>(null);
  const settingsApplyFrameRef = useRef<number | null>(null);
  const settingsPersistTimeoutRef = useRef<number | null>(null);
  const seekRequestIdRef = useRef(0);
  const lastUiTickRef = useRef(0);
  const lastAppliedLiveSettingsRef = useRef<Record<string, StemUiSettings> | null>(null);

  const [fileName, setFileName] = useState("Upload a track");
  const [sourceLink, setSourceLink] = useState("");
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(80);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [isOriginalReady, setIsOriginalReady] = useState(false);
  const [playbackMode, setPlaybackMode] = useState<"original" | "live_stems">("original");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [projectCacheKey, setProjectCacheKey] = useState<string | null>(null);
  const [stemOptions, setStemOptions] = useState<StemOption[]>([{ value: "full_mix", label: "Full Mix" }]);
  const [selectedStem, setSelectedStem] = useState("full_mix");
  const [stemSettingsByTarget, setStemSettingsByTarget] = useState<Record<string, StemUiSettings>>(createEmptyStemSettings());
  const [timelineStart, setTimelineStart] = useState(0);
  const [timelineEnd, setTimelineEnd] = useState(12);
  const [timelineFilters, setTimelineFilters] = useState<TimelineFilter[]>([]);
  const [selectedTimelineId, setSelectedTimelineId] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isPreparingLiveMix, setIsPreparingLiveMix] = useState(false);
  const [liveReady, setLiveReady] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [bassGain, setBassGain] = useState(createDefaultStemUiSettings().bassGain);
  const [bassCutoff, setBassCutoff] = useState(createDefaultStemUiSettings().bassCutoff);
  const [reverbMix, setReverbMix] = useState(createDefaultStemUiSettings().reverbMix);
  const [reverbDecay, setReverbDecay] = useState(createDefaultStemUiSettings().reverbDecay);
  const [eightDSpeed, setEightDSpeed] = useState(createDefaultStemUiSettings().eightDSpeed);
  const [eightDDepth, setEightDDepth] = useState(createDefaultStemUiSettings().eightDDepth);
  const [eqGains, setEqGains] = useState<number[]>(
    createDefaultStemUiSettings().eqGains,
  );
  const [statusText, setStatusText] = useState(
    "Upload a track, wait a moment while its layers are prepared, then shape vocals, drums, bass, or the full mix live while the song keeps playing.",
  );
  const [processingError, setProcessingError] = useState<string | null>(null);

  const waveformBars = useMemo(() => createWaveformBars(), []);
  const eightDCurve = useMemo(() => createEightDCurve(eightDSpeed, eightDDepth), [eightDSpeed, eightDDepth]);
  const selectedTimelineFilter = timelineFilters.find((region) => region.id === selectedTimelineId) ?? null;
  const liveControlsDisabled = isAnalyzing || isPreparingLiveMix || !liveReady;
  const selectedStemSettings =
    stemSettingsByTarget[selectedStem] ?? createDefaultStemUiSettings();

  useEffect(() => {
    setIsOriginalReady(false);
    setDuration(0);
    currentTimeRef.current = 0;
    setCurrentTime(0);
  }, [originalUrl]);

  useEffect(() => {
    return () => {
      if (originalUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(originalUrl);
      }
    };
  }, [originalUrl]);

  useEffect(() => {
    return () => {
      if (scrubReleaseTimeoutRef.current !== null) {
        window.clearTimeout(scrubReleaseTimeoutRef.current);
      }
      if (settingsApplyFrameRef.current !== null) {
        window.cancelAnimationFrame(settingsApplyFrameRef.current);
      }
      if (settingsPersistTimeoutRef.current !== null) {
        window.clearTimeout(settingsPersistTimeoutRef.current);
      }
      liveEngineRef.current?.dispose();
      liveEngineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume / 100;
    }
    if (liveEngineRef.current) {
      liveEngineRef.current.masterGain.gain.value = volume / 100;
    }
  }, [volume]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (isPlaying) {
          setStatusText(
            "Playback is continuing in the background when your browser allows it. If this device suspends audio, tap play when you return.",
          );
        }
        return;
      }

      if (
        playbackMode === "live_stems" &&
        liveEngineRef.current &&
        !isStemEnginePaused(liveEngineRef.current) &&
        liveEngineRef.current.context.state === "suspended"
      ) {
        setIsPlaying(false);
        setStatusText("This device paused Live Mix in the background. Tap play to resume.");
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [isPlaying, playbackMode]);

  useEffect(() => {
    const visibleSettings: StemUiSettings = {
      bassGain,
      bassCutoff,
      eqGains,
      reverbMix,
      reverbDecay,
      eightDSpeed,
      eightDDepth,
    };
    if (areStemUiSettingsEqual(visibleSettings, selectedStemSettings)) {
      return;
    }
    isLoadingProfileRef.current = true;
    applyUiSettings(selectedStemSettings, {
      setBassGain,
      setBassCutoff,
      setEqGains,
      setReverbMix,
      setReverbDecay,
      setEightDSpeed,
      setEightDDepth,
    });
    queueMicrotask(() => {
      isLoadingProfileRef.current = false;
    });
  }, [selectedStem, selectedStemSettings]);

  useEffect(() => {
    if (isLoadingProfileRef.current) {
      return;
    }
    const nextSettings: StemUiSettings = {
      bassGain,
      bassCutoff,
      eqGains: [...eqGains],
      reverbMix,
      reverbDecay,
      eightDSpeed,
      eightDDepth,
    };
    setStemSettingsByTarget((current) => {
      const currentSettings = current[selectedStem] ?? createDefaultStemUiSettings();
      if (areStemUiSettingsEqual(currentSettings, nextSettings)) {
        return current;
      }
      return {
        ...current,
        [selectedStem]: nextSettings,
      };
    });
  }, [
    bassGain,
    bassCutoff,
    eqGains,
    reverbMix,
    reverbDecay,
    eightDSpeed,
    eightDDepth,
    selectedStem,
  ]);

  useEffect(() => {
    if (projectCacheKey && typeof window !== "undefined") {
      if (settingsPersistTimeoutRef.current !== null) {
        window.clearTimeout(settingsPersistTimeoutRef.current);
      }
      settingsPersistTimeoutRef.current = window.setTimeout(() => {
        window.localStorage.setItem(projectCacheKey, JSON.stringify(stemSettingsByTarget));
        settingsPersistTimeoutRef.current = null;
      }, 180);
    }
  }, [projectCacheKey, stemSettingsByTarget]);

  useEffect(() => {
    lastAppliedLiveSettingsRef.current = null;
  }, [sessionId, liveReady]);

  useEffect(() => {
    if (liveEngineRef.current) {
      if (!shouldApplyLiveSettings(lastAppliedLiveSettingsRef.current, stemSettingsByTarget)) {
        return;
      }
      if (settingsApplyFrameRef.current !== null) {
        window.cancelAnimationFrame(settingsApplyFrameRef.current);
      }
      settingsApplyFrameRef.current = window.requestAnimationFrame(() => {
        if (liveEngineRef.current) {
          applyAllLiveSettingsToEngine(liveEngineRef.current, stemSettingsByTarget);
          lastAppliedLiveSettingsRef.current = structuredClone(stemSettingsByTarget);
        }
        settingsApplyFrameRef.current = null;
      });
    }
  }, [stemSettingsByTarget]);

  useEffect(() => {
    if (sessionId && liveReady) {
      setStatusText(`Live profiles are cached in this browser for ${fileName}. ${selectedStem.replace("_", " ")} now has its own settings and the other layers keep theirs.`);
    }
  }, [fileName, selectedStem, sessionId, liveReady]);

  const pauseCurrentMode = () => {
    if (playbackMode === "original") {
      audioRef.current?.pause();
    } else if (liveEngineRef.current) {
      pauseStemEngine(liveEngineRef.current);
    }
    setIsPlaying(false);
  };

  const projectLifecycle = useProjectLifecycle({
    volume,
    sourceLink,
    fileName,
    liveReady,
    sessionId,
    stemSettingsByTarget,
    liveEngineRef,
    demoBootstrappedRef,
    userProjectStartedRef,
    fileInputRef,
    pauseCurrentMode,
    setFileName,
    setOriginalUrl,
    setPlaybackMode,
    setSessionId,
    setProjectCacheKey,
    setStemOptions,
    setSelectedStem,
    setStemSettingsByTarget,
    setTimelineStart,
    setTimelineEnd,
    setTimelineFilters,
    setSelectedTimelineId,
    setCurrentTime,
    setDuration,
    setLiveReady,
    setIsAnalyzing,
    setIsPreparingLiveMix,
    setIsExporting,
    setProcessingError,
    setStatusText,
  });

  useEffect(() => {
    if (!isPlaying) {
      return;
    }

    let frameId = 0;
    const tick = () => {
      if (isScrubbingRef.current) {
        frameId = window.requestAnimationFrame(tick);
        return;
      }
      const now = performance.now();
      const shouldUpdateUi = now - lastUiTickRef.current >= 80;
      if (playbackMode === "original" && audioRef.current) {
        if (shouldUpdateUi) {
          lastUiTickRef.current = now;
          setPlaybackPosition(currentTimeRef, setCurrentTime, audioRef.current.currentTime || 0);
        }
        if (audioRef.current.ended) {
          setIsPlaying(false);
        }
      } else if (playbackMode === "live_stems" && liveEngineRef.current) {
        resyncStemDrift(liveEngineRef.current, 0.075);
        if (shouldUpdateUi) {
          lastUiTickRef.current = now;
          setPlaybackPosition(
            currentTimeRef,
            setCurrentTime,
            getStemEngineCurrentTime(liveEngineRef.current),
          );
        }
        if (hasStemEngineEnded(liveEngineRef.current)) {
          pauseStemEngine(liveEngineRef.current);
          setIsPlaying(false);
        }
      }
      frameId = window.requestAnimationFrame(tick);
    };

    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [isPlaying, playbackMode]);

  const togglePlayback = async () => {
    if (playbackMode === "original") {
      const audio = audioRef.current;
      if (!audio || !originalUrl || !isOriginalReady) {
        return;
      }

      if (audio.paused) {
        try {
          await waitForAudioSeek(audio, currentTimeRef.current);
          await audio.play();
          setIsPlaying(true);
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
          setProcessingError(
            error instanceof Error ? error.message : "The track is still loading.",
          );
          setStatusText("The original track is still getting ready to play.");
        }
        return;
      }

      audio.pause();
      setIsPlaying(false);
      return;
    }

    if (!liveEngineRef.current || !liveReady) {
      return;
    }

    if (isStemEnginePaused(liveEngineRef.current)) {
      try {
        await playStemEngine(liveEngineRef.current, currentTimeRef.current);
        setIsPlaying(true);
      } catch (error) {
        setProcessingError(
          error instanceof Error ? error.message : "The live mix is not ready to play yet.",
        );
        setStatusText("The live mix is still getting ready. Try again in a moment.");
      }
      return;
    }

    pauseStemEngine(liveEngineRef.current);
    setIsPlaying(false);
  };

  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return;
    }

    navigator.mediaSession.metadata = new MediaMetadata({
      title: fileName,
      artist: "Audio Morph",
      album: playbackMode === "live_stems" ? "Live Mix" : "Original Track",
    });
    navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
    navigator.mediaSession.setActionHandler("play", () => {
      void togglePlayback();
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      void togglePlayback();
    });
    navigator.mediaSession.setActionHandler("seekbackward", (details) => {
      onSeek(Math.max(0, currentTimeRef.current - (details.seekOffset ?? 10)));
    });
    navigator.mediaSession.setActionHandler("seekforward", (details) => {
      onSeek(currentTimeRef.current + (details.seekOffset ?? 10));
    });
    navigator.mediaSession.setActionHandler("seekto", (details) => {
      if (typeof details.seekTime === "number") {
        onSeek(details.seekTime);
      }
    });

    return () => {
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("seekbackward", null);
      navigator.mediaSession.setActionHandler("seekforward", null);
      navigator.mediaSession.setActionHandler("seekto", null);
    };
  }, [fileName, isPlaying, playbackMode]);

  const onSeek = (nextValue: number) => {
    void (async () => {
      const requestId = ++seekRequestIdRef.current;
      const safeTime = Math.max(0, nextValue);
      const shouldResume = isPlaying;
      const activeMode = playbackMode;

      if (activeMode === "original" && audioRef.current && shouldResume) {
        audioRef.current.pause();
      }
      if (activeMode === "live_stems" && liveEngineRef.current && shouldResume) {
        pauseStemEngine(liveEngineRef.current);
      }

      isScrubbingRef.current = true;
      if (scrubReleaseTimeoutRef.current !== null) {
        window.clearTimeout(scrubReleaseTimeoutRef.current);
      }
      setPlaybackPosition(currentTimeRef, setCurrentTime, safeTime);
      if (audioRef.current) {
        seekAudioElement(audioRef.current, safeTime);
      }
      if (liveEngineRef.current) {
        syncStemTimes(liveEngineRef.current, safeTime, true);
      }

      try {
        const seekWaits: Promise<void>[] = [];
        if (audioRef.current) {
          seekWaits.push(waitForAudioSeek(audioRef.current, safeTime));
        }
        await Promise.all(seekWaits);

        if (seekRequestIdRef.current !== requestId || !shouldResume) {
          return;
        }

        if (activeMode === "original" && audioRef.current) {
          try {
            await audioRef.current.play();
            setIsPlaying(true);
          } catch (error) {
            if (!(error instanceof DOMException && error.name === "AbortError")) {
              throw error;
            }
          }
        }

        if (activeMode === "live_stems" && liveEngineRef.current) {
          await playStemEngine(liveEngineRef.current, safeTime);
          setIsPlaying(true);
        }
      } catch (error) {
        setProcessingError(
          error instanceof Error ? error.message : "The player could not seek cleanly.",
        );
      } finally {
        if (seekRequestIdRef.current === requestId) {
          scrubReleaseTimeoutRef.current = window.setTimeout(() => {
            isScrubbingRef.current = false;
            scrubReleaseTimeoutRef.current = null;
          }, 180);
        }
      }
    })();
  };

  const onWaveformSeek = (event: ReactMouseEvent<HTMLDivElement>) => {
    const panel = waveformPanelRef.current;
    if (!panel || duration <= 0) {
      return;
    }
    const rect = panel.getBoundingClientRect();
    const progress = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    onSeek(progress * duration);
  };

  const resetControls = () => {
    const defaults = createDefaultStemUiSettings();
    setStemSettingsByTarget((current) => ({
      ...current,
      [selectedStem]: defaults,
    }));
    setTimelineStart(0);
    setTimelineEnd(Math.min(duration || 12, 12));
    setTimelineFilters([]);
    setSelectedTimelineId(null);
    setProcessingError(null);
    setStatusText(
      liveReady
        ? `${selectedStem.replace("_", " ")} was reset. The rest of your layer settings are still active.`
        : "Controls reset. Upload a track and wait for the layers to be prepared.",
    );
  };

  const resetAllControls = () => {
    setStemSettingsByTarget(createDefaultStemSettingsMap(stemOptions));
    setTimelineStart(0);
    setTimelineEnd(Math.min(duration || 12, 12));
    setTimelineFilters([]);
    setSelectedTimelineId(null);
    setProcessingError(null);
    setStatusText(
      liveReady
        ? "All layer settings were reset back to default."
        : "All controls were reset.",
    );
  };

  const addTimelineFilter = () => {
    if (selectedStem === "full_mix") {
      setProcessingError(
        "Choose a specific layer like vocals, drums, bass, or synth to save a region preset.",
      );
      return;
    }

    const safeEnd = Math.max(timelineStart + 0.1, timelineEnd);
    const filter: TimelineFilter = {
      id: crypto.randomUUID(),
      target_stem: selectedStem,
      start: timelineStart,
      end: safeEnd,
      bass_gain_db: bassGain,
      bass_cutoff_hz: bassCutoff,
      eq_gains: [...eqGains],
      reverb_mix: reverbMix / 100,
      reverb_decay_seconds: reverbDecay,
      effect_8d_speed: eightDSpeed,
      effect_8d_depth: eightDDepth / 100,
    };
    setTimelineFilters((current) => [...current, filter].sort((a, b) => a.start - b.start));
    setSelectedTimelineId(filter.id);
    setStatusText(
      `Saved a ${selectedStem.replace("_", " ")} region preset from ${timelineStart.toFixed(0)}s to ${safeEnd.toFixed(0)}s.`,
    );
  };

  const removeTimelineFilter = (regionId: string) => {
    setTimelineFilters((current) => current.filter((region) => region.id !== regionId));
    if (selectedTimelineId === regionId) setSelectedTimelineId(null);
  };

  const loadTimelineFilter = (region: TimelineFilter) => {
    const loadedSettings: StemUiSettings = {
      bassGain: region.bass_gain_db,
      bassCutoff: region.bass_cutoff_hz,
      eqGains: [...region.eq_gains],
      reverbMix: Math.round(region.reverb_mix * 100),
      reverbDecay: region.reverb_decay_seconds,
      eightDSpeed: region.effect_8d_speed,
      eightDDepth: Math.round(region.effect_8d_depth * 100),
    };
    setStemSettingsByTarget((current) => ({
      ...current,
      [region.target_stem]: loadedSettings,
    }));
    setSelectedTimelineId(region.id);
    setSelectedStem(region.target_stem);
    setTimelineStart(region.start);
    setTimelineEnd(region.end);
    setStatusText(
      `Loaded ${region.target_stem.replace("_", " ")} region settings into the live controls.`,
    );
  };

  const switchPlaybackMode = (nextMode: "original" | "live_stems") => {
    void (async () => {
      if (nextMode === playbackMode) {
        return;
      }

      if (nextMode === "live_stems" && !liveReady) {
        const prepared = await projectLifecycle.prepareLiveMix();
        if (!prepared) {
          return;
        }
      }

      pauseCurrentMode();
      if (nextMode === "original" && audioRef.current) {
        seekAudioElement(audioRef.current, currentTimeRef.current);
      }
      if (nextMode === "live_stems" && liveEngineRef.current) {
        syncStemTimes(liveEngineRef.current, currentTimeRef.current, true);
      }
      setPlaybackMode(nextMode);
    })();
  };

  const startEqDrag = (index: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (!event.currentTarget || !event.currentTarget.isConnected) {
      return;
    }
    eqDragIndexRef.current = index;
    event.currentTarget.setPointerCapture(event.pointerId);
    setEqGains((current) =>
      current.map((gain, i) =>
        i === index ? pointerEventToEqGain(event, event.currentTarget, gain) : gain,
      ),
    );
  };

  const moveEqDrag = (index: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (eqDragIndexRef.current !== index) {
      return;
    }
    setEqGains((current) =>
      current.map((gain, i) =>
        i === index ? pointerEventToEqGain(event, event.currentTarget, gain) : gain,
      ),
    );
  };

  const endEqDrag = (index: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (eqDragIndexRef.current !== index) {
      return;
    }
    eqDragIndexRef.current = null;
    if (
      event.currentTarget &&
      event.currentTarget.isConnected &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const originalAudioHandlers = createOriginalAudioHandlers({
    currentTimeRef,
    setCurrentTime,
    setDuration,
    setTimelineStart,
    setTimelineEnd,
    setIsOriginalReady,
    setStatusText,
    liveReady,
    playbackMode,
  });

  return {
    refs: { audioRef, fileInputRef, waveformPanelRef },
    state: {
      fileName,
      sourceLink,
      duration,
      currentTime,
      isPlaying,
      volume,
      originalUrl,
      isOriginalReady,
      playbackMode,
      sessionId,
      stemOptions,
      selectedStem,
      timelineStart,
      timelineEnd,
      timelineFilters,
      selectedTimelineId,
      selectedTimelineFilter,
      isAnalyzing,
      isPreparingLiveMix,
      liveReady,
      isExporting,
      bassGain,
      bassCutoff,
      reverbMix,
      reverbDecay,
      eightDSpeed,
      eightDDepth,
      eqGains,
      statusText,
      processingError,
      liveControlsDisabled,
      waveformBars,
      eightDCurve,
      stemSettingsByTarget,
    },
    actions: {
      setSourceLink,
      setTimelineStart,
      setTimelineEnd,
      setSelectedStem,
      setVolume,
      setBassGain,
      setBassCutoff,
      setReverbMix,
      setReverbDecay,
      setEightDSpeed,
      setEightDDepth,
      triggerUpload: projectLifecycle.triggerUpload,
      onSongSelected: projectLifecycle.onSongSelected,
      analyzeSourceLink: projectLifecycle.analyzeSourceLink,
      togglePlayback,
      onSeek,
      onWaveformSeek,
      addTimelineFilter,
      loadTimelineFilter,
      removeTimelineFilter,
      switchPlaybackMode,
      exportWav: projectLifecycle.exportWav,
      resetControls,
      resetAllControls,
      startEqDrag,
      moveEqDrag,
      endEqDrag,
      handleOriginalLoadedMetadata: originalAudioHandlers.handleOriginalLoadedMetadata,
      handleOriginalCanPlay: originalAudioHandlers.handleOriginalCanPlay,
      handleOriginalTimeUpdate: originalAudioHandlers.handleOriginalTimeUpdate,
      setIsPlaying,
    },
  };
}
