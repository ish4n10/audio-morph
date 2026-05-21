"use client";

import type { ChangeEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import {
  AudioLines,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Upload,
} from "lucide-react";

import styles from "./editor-shell.module.css";

const BACKEND_URL =
  process.env.NEXT_PUBLIC_AUDIO_BACKEND_URL ?? "http://127.0.0.1:8000";

const EQ_BANDS = [60, 150, 400, 1000, 2500, 6000, 16000] as const;
const DEFAULT_EQ_GAINS = [0, 0, 0, 0, 0, 0, 0];
const STEM_COLORS: Record<string, string> = {
  full_mix: "rgba(100, 68, 248, 0.18)",
  vocals: "rgba(255, 112, 147, 0.22)",
  drums: "rgba(88, 156, 255, 0.22)",
  bass: "rgba(52, 199, 120, 0.22)",
  synth: "rgba(255, 179, 71, 0.24)",
  other: "rgba(147, 112, 219, 0.22)",
};
const STEM_BORDERS: Record<string, string> = {
  full_mix: "#6444f8",
  vocals: "#ff7093",
  drums: "#589cff",
  bass: "#34c778",
  synth: "#ffb347",
  other: "#9370db",
};

type TimelineFilter = {
  id: string;
  target_stem: string;
  start: number;
  end: number;
  bass_gain_db: number;
  bass_cutoff_hz: number;
  eq_gains: number[];
  reverb_mix: number;
  reverb_decay_seconds: number;
  effect_8d_speed: number;
  effect_8d_depth: number;
};

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "00:00";
  }

  const totalSeconds = Math.floor(seconds);
  const minutes = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

function createWaveformBars() {
  return Array.from({ length: 160 }, (_, index) => {
    const pulse = Math.sin(index * 0.37) * 0.22 + Math.cos(index * 0.14) * 0.11;
    const drift = ((index * 29) % 17) / 17;
    return Math.max(0.12, Math.min(1, 0.24 + pulse + drift * 0.42));
  });
}

function createEightDCurve(speed: number, depth: number) {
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

export function AudioEditorShell() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadedFileRef = useRef<File | null>(null);

  const [fileName, setFileName] = useState("Upload a song");
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(80);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [processedUrl, setProcessedUrl] = useState<string | null>(null);
  const [activeVersion, setActiveVersion] = useState<"original" | "processed">("original");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [stemOptions, setStemOptions] = useState<Array<{ value: string; label: string }>>([
    { value: "full_mix", label: "Full Mix" },
  ]);
  const [selectedStem, setSelectedStem] = useState("full_mix");
  const [timelineStart, setTimelineStart] = useState(0);
  const [timelineEnd, setTimelineEnd] = useState(12);
  const [timelineFilters, setTimelineFilters] = useState<TimelineFilter[]>([]);
  const [selectedTimelineId, setSelectedTimelineId] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [bassGain, setBassGain] = useState(0);
  const [bassCutoff, setBassCutoff] = useState(120);
  const [reverbMix, setReverbMix] = useState(0);
  const [reverbDecay, setReverbDecay] = useState(1.4);
  const [eightDSpeed, setEightDSpeed] = useState(0.55);
  const [eightDDepth, setEightDDepth] = useState(0);
  const [eqGains, setEqGains] = useState<number[]>(DEFAULT_EQ_GAINS);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusText, setStatusText] = useState(
    "Frontend only uploads and plays audio. Bass boost and EQ rendering come from the backend.",
  );
  const [processingError, setProcessingError] = useState<string | null>(null);

  const waveformBars = useMemo(() => createWaveformBars(), []);
  const eightDCurve = useMemo(
    () => createEightDCurve(eightDSpeed, eightDDepth),
    [eightDDepth, eightDSpeed],
  );
  const activeUrl = activeVersion === "processed" && processedUrl ? processedUrl : originalUrl;
  const selectedTimelineFilter =
    timelineFilters.find((region) => region.id === selectedTimelineId) ?? null;

  useEffect(() => {
    return () => {
      if (originalUrl) {
        URL.revokeObjectURL(originalUrl);
      }

      if (processedUrl) {
        URL.revokeObjectURL(processedUrl);
      }
    };
  }, [originalUrl, processedUrl]);

  function triggerUpload() {
    fileInputRef.current?.click();
  }

  function resetControls() {
    setBassGain(0);
    setBassCutoff(120);
    setReverbMix(0);
    setReverbDecay(1.4);
    setEightDSpeed(0.55);
    setEightDDepth(0);
    setEqGains(DEFAULT_EQ_GAINS);
    setSelectedStem("full_mix");
    setTimelineStart(0);
    setTimelineEnd(Math.min(duration || 12, 12));
    setTimelineFilters([]);
    setSelectedTimelineId(null);
    setProcessedUrl((current) => {
      if (current) {
        URL.revokeObjectURL(current);
      }
      return null;
    });
    setActiveVersion("original");
    setProcessingError(null);
    setStatusText("Bass and EQ settings reset. You are listening to the original upload.");
  }

  async function onSongSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    uploadedFileRef.current = file;

    setOriginalUrl((current) => {
      if (current) {
        URL.revokeObjectURL(current);
      }
      return URL.createObjectURL(file);
    });
    setProcessedUrl((current) => {
      if (current) {
        URL.revokeObjectURL(current);
      }
      return null;
    });
    setFileName(file.name);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    setSessionId(null);
    setStemOptions([{ value: "full_mix", label: "Full Mix" }]);
    setSelectedStem("full_mix");
    setTimelineStart(0);
    setTimelineEnd(12);
    setTimelineFilters([]);
    setSelectedTimelineId(null);
    setIsAnalyzing(true);
    setActiveVersion("original");
    setProcessingError(null);
    setStatusText(
      "Song loaded. Backend is analyzing stems for vocals, drums, bass, and synth approximation...",
    );

    try {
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
        throw new Error(payload?.error ?? payload?.detail ?? "Stem analysis failed.");
      }

      const payload = (await response.json()) as {
        session_id: string;
        stem_options?: Array<{ value: string; label: string }>;
      };
      setSessionId(payload.session_id);
      setStemOptions(payload.stem_options?.length ? payload.stem_options : stemOptions);
      setStatusText(
        "Stem analysis finished. Select a stem and render backend effects only on that target.",
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unexpected backend analysis error.";
      setProcessingError(message);
      setStatusText("Stem analysis failed.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function togglePlayback() {
    const audio = audioRef.current;
    if (!audio || !activeUrl) {
      return;
    }

    if (audio.paused) {
      await audio.play();
      setIsPlaying(true);
      return;
    }

    audio.pause();
    setIsPlaying(false);
  }

  function onSeek(nextValue: number) {
    if (!audioRef.current) {
      return;
    }

    audioRef.current.currentTime = nextValue;
    setCurrentTime(nextValue);
  }

  function onVolumeChange(nextValue: number) {
    setVolume(nextValue);

    if (audioRef.current) {
      audioRef.current.volume = nextValue / 100;
    }
  }

  function updateEqBand(index: number, nextValue: number) {
    setEqGains((current) =>
      current.map((gain, gainIndex) => (gainIndex === index ? nextValue : gain)),
    );
  }

  function addTimelineFilter() {
    if (selectedStem === "full_mix") {
      setProcessingError("Choose a specific stem like vocals, drums, bass, or synth for a timeline region.");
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
      `Added a ${selectedStem.replace("_", " ")} filter region from ${formatTime(
        timelineStart,
      )} to ${formatTime(safeEnd)}.`,
    );
  }

  function removeTimelineFilter(regionId: string) {
    setTimelineFilters((current) => current.filter((region) => region.id !== regionId));
    if (selectedTimelineId === regionId) {
      setSelectedTimelineId(null);
    }
  }

  function loadTimelineFilter(region: TimelineFilter) {
    setSelectedTimelineId(region.id);
    setSelectedStem(region.target_stem);
    setTimelineStart(region.start);
    setTimelineEnd(region.end);
    setBassGain(region.bass_gain_db);
    setBassCutoff(region.bass_cutoff_hz);
    setEqGains([...region.eq_gains]);
    setReverbMix(Math.round(region.reverb_mix * 100));
    setReverbDecay(region.reverb_decay_seconds);
    setEightDSpeed(region.effect_8d_speed);
    setEightDDepth(Math.round(region.effect_8d_depth * 100));
  }

  async function renderProcessedAudio() {
    if (!sessionId) {
      setProcessingError("Upload a song and wait for stem analysis first.");
      return;
    }

    setIsProcessing(true);
    setProcessingError(null);
    setStatusText(
      `Backend is rendering the ${selectedStem.replace("_", " ")} target with bass, EQ, reverb, and 8D...`,
    );

    try {
      const formData = new FormData();
      formData.append("session_id", sessionId);
      formData.append("target_stem", selectedStem);
      formData.append("bass_gain_db", String(bassGain));
      formData.append("bass_cutoff_hz", String(bassCutoff));
      formData.append("eq_gains", eqGains.join(","));
      formData.append("reverb_mix", String(reverbMix / 100));
      formData.append("reverb_decay_seconds", String(reverbDecay));
      formData.append("effect_8d_speed", String(eightDSpeed));
      formData.append("effect_8d_depth", String(eightDDepth / 100));
      if (timelineFilters.length > 0) {
        formData.append("timeline_filters", JSON.stringify(timelineFilters));
      }

      const response = await fetch(`${BACKEND_URL}/api/v1/audio/render-eq`, {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string; detail?: string }
          | null;
        throw new Error(payload?.error ?? payload?.detail ?? "Backend render failed.");
      }

      const blob = await response.blob();
      const nextUrl = URL.createObjectURL(blob);

      setProcessedUrl((current) => {
        if (current) {
          URL.revokeObjectURL(current);
        }
        return nextUrl;
      });
      setActiveVersion("processed");
      setCurrentTime(0);
      setIsPlaying(false);
      setStatusText(
        `Processed version is ready. Backend render used bass, EQ, and ${
          reverbMix > 0 ? "reverb, " : ""
        }${
          eightDDepth > 0 ? "8D motion" : "no 8D motion"
        }${timelineFilters.length > 0 ? " across your timeline regions." : ` on ${selectedStem.replace("_", " ")}.`}`,
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unexpected backend processing error.";
      setProcessingError(message);
      setStatusText("Backend rendering failed.");
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <main className="min-h-screen p-6 lg:p-8">
      <div
        className={clsx(
          styles.appShell,
          "mx-auto max-w-[1400px] rounded-[30px] border border-white/70 bg-white/85 p-6 shadow-panel backdrop-blur",
        )}
      >
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_420px]">
          <section className="space-y-6">
            <header className="rounded-[26px] border border-slate-200/70 bg-white/80 p-6 shadow-soft">
              <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <p className="text-sm font-medium uppercase tracking-[0.24em] text-lilac-500">
                    AudioFX
                  </p>
                  <h1 className="mt-2 text-4xl font-semibold tracking-tight text-ink">
                    Frontend Player, Backend Audio Engine
                  </h1>
                  <p className="mt-3 max-w-2xl text-base leading-7 text-slate-500">
                    The frontend only uploads and plays your file. Bass boost, EQ, reverb, and
                    8D rendering are produced by the backend API and returned as processed audio.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={triggerUpload}
                  className="inline-flex items-center gap-3 rounded-2xl bg-lilac-600 px-5 py-4 text-base font-medium text-white transition hover:bg-lilac-700"
                >
                  <Upload className="h-5 w-5" />
                  Upload MP3 Or MP4
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp3,.mp4,.m4a,.wav,audio/*,video/mp4"
                className="hidden"
                onChange={onSongSelected}
              />
            </header>

            <section className="rounded-[26px] border border-slate-200/70 bg-white/80 p-6 shadow-soft">
              <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <p className="text-sm uppercase tracking-[0.2em] text-slate-400">Current Song</p>
                  <h2 className="mt-2 text-3xl font-semibold text-ink">{fileName}</h2>
                  <p className="mt-1 text-base text-slate-500">
                    {formatTime(currentTime)} / {formatTime(duration)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={togglePlayback}
                    disabled={!activeUrl}
                    className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-lilac-600 text-white transition hover:bg-lilac-700 disabled:cursor-not-allowed disabled:bg-slate-200"
                  >
                    {isPlaying ? <Pause className="h-7 w-7" /> : <Play className="h-7 w-7" />}
                  </button>

                  <div className="min-w-[220px]">
                    <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-slate-400">
                      <span>Output Volume</span>
                      <span>{volume}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={volume}
                      onChange={(event) => onVolumeChange(Number(event.target.value))}
                    />
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => setActiveVersion("original")}
                  disabled={!originalUrl}
                  className={clsx(
                    "rounded-2xl border px-4 py-3 text-sm font-medium transition",
                    activeVersion === "original"
                      ? "border-lilac-300 bg-lilac-50 text-lilac-700"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50",
                  )}
                >
                  Play Original
                </button>
                <button
                  type="button"
                  onClick={() => setActiveVersion("processed")}
                  disabled={!processedUrl}
                  className={clsx(
                    "rounded-2xl border px-4 py-3 text-sm font-medium transition",
                    activeVersion === "processed"
                      ? "border-lilac-300 bg-lilac-50 text-lilac-700"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50",
                  )}
                >
                  Play Processed
                </button>
              </div>

              <div className="mt-6 rounded-[24px] border border-slate-200/80 bg-slate-50/70 p-5">
                <div className={styles.wavePanel}>
                  <div className={`${styles.waveBars} ${styles.waveTall}`}>
                    {waveformBars.map((height, index) => (
                      <span
                        key={index}
                        className={styles.waveBar}
                        style={{ height: `${Math.round(height * 100)}%` }}
                      />
                    ))}
                  </div>
                  {duration > 0
                    ? timelineFilters.map((region) => {
                        const left = (region.start / duration) * 100;
                        const width = Math.max(
                          2,
                          ((region.end - region.start) / duration) * 100,
                        );
                        const isSelected = region.id === selectedTimelineId;
                        return (
                          <button
                            key={region.id}
                            type="button"
                            className={styles.timelineRegion}
                            style={{
                              left: `${left}%`,
                              width: `${width}%`,
                              background: STEM_COLORS[region.target_stem] ?? STEM_COLORS.full_mix,
                              borderColor:
                                STEM_BORDERS[region.target_stem] ?? STEM_BORDERS.full_mix,
                              boxShadow: isSelected
                                ? "0 0 0 2px rgba(100, 68, 248, 0.22)"
                                : "none",
                            }}
                            onClick={() => setSelectedTimelineId(region.id)}
                          >
                            <span className={styles.timelineRegionLabel}>
                              {region.target_stem.replace("_", " ")}
                            </span>
                          </button>
                        );
                      })
                    : null}
                </div>
                <div className="mt-5">
                  <input
                    type="range"
                    min={0}
                    max={duration || 0}
                    step={0.1}
                    value={Math.min(currentTime, duration || 0)}
                    onChange={(event) => onSeek(Number(event.target.value))}
                    disabled={!activeUrl || duration <= 0}
                  />
                </div>
                <div className="mt-5 grid gap-4 md:grid-cols-[1fr_1fr_auto]">
                  <label className="space-y-2">
                    <span className="text-sm uppercase tracking-[0.18em] text-slate-400">
                      Region Start
                    </span>
                    <input
                      className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-700 outline-none transition focus:border-lilac-400"
                      type="number"
                      min={0}
                      max={Math.max(duration, 0)}
                      step={0.1}
                      value={timelineStart}
                      onChange={(event) => setTimelineStart(Number(event.target.value))}
                    />
                  </label>
                  <label className="space-y-2">
                    <span className="text-sm uppercase tracking-[0.18em] text-slate-400">
                      Region End
                    </span>
                    <input
                      className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-700 outline-none transition focus:border-lilac-400"
                      type="number"
                      min={0}
                      max={Math.max(duration, 0)}
                      step={0.1}
                      value={timelineEnd}
                      onChange={(event) => setTimelineEnd(Number(event.target.value))}
                    />
                  </label>
                  <div className="flex items-end">
                    <button
                      type="button"
                      onClick={addTimelineFilter}
                      disabled={!sessionId || isAnalyzing}
                      className="inline-flex w-full items-center justify-center rounded-2xl border border-lilac-200 px-4 py-3 text-sm font-medium text-lilac-700 transition hover:bg-lilac-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Add Region
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-5 rounded-2xl bg-lilac-50 px-4 py-4 text-sm leading-6 text-lilac-800">
                {statusText}
              </div>
              {isAnalyzing ? (
                <p className="mt-3 rounded-2xl bg-slate-100 px-4 py-3 text-sm text-slate-600">
                  Analyzing stems. First upload may take a while because the model and stems are
                  being prepared.
                </p>
              ) : null}
              {processingError ? (
                <p className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-600">
                  {processingError}
                </p>
              ) : null}
              {timelineFilters.length > 0 ? (
                <section className="mt-4 rounded-[24px] border border-slate-200/70 bg-white/80 p-5 shadow-soft">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm uppercase tracking-[0.2em] text-slate-400">
                        Timeline Filters
                      </p>
                      <h3 className="mt-1 text-2xl font-semibold text-ink">
                        {timelineFilters.length} region{timelineFilters.length > 1 ? "s" : ""}
                      </h3>
                    </div>
                    {selectedTimelineFilter ? (
                      <button
                        type="button"
                        onClick={() => removeTimelineFilter(selectedTimelineFilter.id)}
                        className="rounded-2xl border border-red-200 px-4 py-3 text-sm font-medium text-red-600 transition hover:bg-red-50"
                      >
                        Remove Selected
                      </button>
                    ) : null}
                  </div>

                  <div className="mt-4 space-y-3">
                    {timelineFilters.map((region) => {
                      const isSelected = region.id === selectedTimelineId;
                      return (
                        <button
                          key={region.id}
                          type="button"
                          onClick={() => loadTimelineFilter(region)}
                          className={clsx(
                            "flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left transition",
                            isSelected
                              ? "border-lilac-300 bg-lilac-50"
                              : "border-slate-200 bg-white hover:bg-slate-50",
                          )}
                        >
                          <div className="flex items-center gap-3">
                            <span
                              className={styles.timelineLegend}
                              style={{
                                background:
                                  STEM_BORDERS[region.target_stem] ?? STEM_BORDERS.full_mix,
                              }}
                            />
                            <div>
                              <div className="text-sm font-semibold text-ink">
                                {region.target_stem.replace("_", " ")}
                              </div>
                              <div className="text-sm text-slate-500">
                                {formatTime(region.start)} to {formatTime(region.end)}
                              </div>
                            </div>
                          </div>
                          <div className="text-right text-sm text-slate-500">
                            <div>{region.bass_gain_db > 0 ? `+${region.bass_gain_db}` : region.bass_gain_db} dB bass</div>
                            <div>{Math.round(region.effect_8d_depth * 100)}% 8D</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {selectedTimelineFilter ? (
                    <div className="mt-4 rounded-2xl bg-slate-50 px-4 py-4 text-sm leading-7 text-slate-600">
                      <div>
                        Selected: <strong>{selectedTimelineFilter.target_stem.replace("_", " ")}</strong>
                      </div>
                      <div>
                        Bass: {selectedTimelineFilter.bass_gain_db > 0 ? "+" : ""}
                        {selectedTimelineFilter.bass_gain_db} dB at {selectedTimelineFilter.bass_cutoff_hz} Hz
                      </div>
                      <div>
                        Reverb: {Math.round(selectedTimelineFilter.reverb_mix * 100)}% for{" "}
                        {selectedTimelineFilter.reverb_decay_seconds.toFixed(1)}s
                      </div>
                      <div>
                        8D: {selectedTimelineFilter.effect_8d_speed.toFixed(2)}x speed,{" "}
                        {Math.round(selectedTimelineFilter.effect_8d_depth * 100)}% depth
                      </div>
                    </div>
                  ) : null}
                </section>
              ) : null}
            </section>
          </section>

          <section className="space-y-6">
            <section className="rounded-[26px] border border-slate-200/70 bg-white/80 p-6 shadow-soft">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm uppercase tracking-[0.2em] text-slate-400">Bass Boost</p>
                  <h3 className="mt-2 text-3xl font-semibold text-ink">Backend Low Shelf</h3>
                </div>
                <button
                  type="button"
                  onClick={resetControls}
                  className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
                >
                  <RotateCcw className="h-4 w-4" />
                  Reset
                </button>
              </div>

              <div className="mt-8 space-y-6">
                <div>
                  <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-slate-400">
                    <span>Apply To</span>
                    <span>{selectedStem.replace("_", " ")}</span>
                  </div>
                  <select
                    className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-700 outline-none transition focus:border-lilac-400"
                    value={selectedStem}
                    onChange={(event) => setSelectedStem(event.target.value)}
                    disabled={isAnalyzing || !sessionId}
                  >
                    {stemOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-slate-400">
                    <span>Gain</span>
                    <span>{bassGain > 0 ? `+${bassGain}` : bassGain} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={bassGain}
                    onChange={(event) => setBassGain(Number(event.target.value))}
                  />
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-slate-400">
                    <span>Cutoff</span>
                    <span>{bassCutoff} Hz</span>
                  </div>
                  <input
                    type="range"
                    min={60}
                    max={240}
                    step={5}
                    value={bassCutoff}
                    onChange={(event) => setBassCutoff(Number(event.target.value))}
                  />
                </div>
              </div>
            </section>

            <section className="rounded-[26px] border border-slate-200/70 bg-white/80 p-6 shadow-soft">
              <div className="flex items-center gap-3">
                <div className="grid h-12 w-12 place-items-center rounded-2xl bg-lilac-50 text-lilac-700">
                  <AudioLines className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-sm uppercase tracking-[0.2em] text-slate-400">8D Audio</p>
                  <h3 className="mt-1 text-3xl font-semibold text-ink">Backend Motion</h3>
                </div>
              </div>

              <div className="mt-8 space-y-6">
                <div className={styles.curvePanel}>
                  <svg viewBox="0 0 520 160" preserveAspectRatio="none">
                    <line className={styles.curveAxis} x1="0" y1="80" x2="520" y2="80" />
                    <path className={styles.curveLine} d={eightDCurve.path} />
                    <circle
                      className={styles.curveDot}
                      cx={eightDCurve.markerPoint.x}
                      cy={eightDCurve.markerPoint.y}
                      r="7"
                    />
                  </svg>
                  <div className={styles.curveTopLabel}>Left Ear</div>
                  <div className={styles.curveBottomLabel}>Right Ear</div>
                  <div className={styles.curveTimeLabel}>Time</div>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-slate-400">
                    <span>Speed</span>
                    <span>{eightDSpeed.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={1.4}
                    step={0.01}
                    value={eightDSpeed}
                    onChange={(event) => setEightDSpeed(Number(event.target.value))}
                  />
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-slate-400">
                    <span>Depth</span>
                    <span>{eightDDepth}% side hold</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={eightDDepth}
                    onChange={(event) => setEightDDepth(Number(event.target.value))}
                  />
                  <p className="mt-3 text-sm leading-6 text-slate-500">
                    Depth controls how far the sound moves into one ear and how long it stays
                    there before crossing back.
                  </p>
                </div>
              </div>
            </section>

            <section className="rounded-[26px] border border-slate-200/70 bg-white/80 p-6 shadow-soft">
              <div className="flex items-center gap-3">
                <div className="grid h-12 w-12 place-items-center rounded-2xl bg-lilac-50 text-lilac-700">
                  <AudioLines className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-sm uppercase tracking-[0.2em] text-slate-400">Reverb</p>
                  <h3 className="mt-1 text-3xl font-semibold text-ink">Backend Space</h3>
                </div>
              </div>

              <div className="mt-8 space-y-6">
                <div>
                  <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-slate-400">
                    <span>Amount</span>
                    <span>{reverbMix}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={reverbMix}
                    onChange={(event) => setReverbMix(Number(event.target.value))}
                  />
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-slate-400">
                    <span>Decay</span>
                    <span>{reverbDecay.toFixed(1)}s</span>
                  </div>
                  <input
                    type="range"
                    min={0.4}
                    max={4}
                    step={0.1}
                    value={reverbDecay}
                    onChange={(event) => setReverbDecay(Number(event.target.value))}
                  />
                  <p className="mt-3 text-sm leading-6 text-slate-500">
                    Amount controls wet/dry mix. Decay controls how long the tail stays in the
                    room.
                  </p>
                </div>
              </div>
            </section>

            <section className="rounded-[26px] border border-slate-200/70 bg-white/80 p-6 shadow-soft">
              <div className="flex items-center gap-3">
                <div className="grid h-12 w-12 place-items-center rounded-2xl bg-lilac-50 text-lilac-700">
                  <SlidersHorizontal className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-sm uppercase tracking-[0.2em] text-slate-400">Equalizer</p>
                  <h3 className="mt-1 text-3xl font-semibold text-ink">Backend 7-Band EQ</h3>
                </div>
              </div>

              <div className="mt-8 grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-4 xl:grid-cols-7">
                {EQ_BANDS.map((band, index) => (
                  <div key={band} className={styles.eqColumn}>
                    <span className="text-base font-medium text-slate-600">
                      {eqGains[index] > 0 ? `+${eqGains[index]}` : eqGains[index]} dB
                    </span>
                    <div className={styles.eqTrack}>
                      <input
                        className={styles.eqSlider}
                        type="range"
                        min={-12}
                        max={12}
                        step={1}
                        value={eqGains[index]}
                        onChange={(event) => updateEqBand(index, Number(event.target.value))}
                      />
                    </div>
                    <span className="text-sm uppercase tracking-[0.14em] text-slate-400">
                      {band >= 1000 ? `${band / 1000}kHz` : `${band}Hz`}
                    </span>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={renderProcessedAudio}
                disabled={!originalUrl || !sessionId || isProcessing || isAnalyzing}
                className="mt-8 inline-flex w-full items-center justify-center rounded-2xl bg-lilac-600 px-5 py-4 text-base font-medium text-white transition hover:bg-lilac-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {isProcessing ? "Rendering In Backend..." : "Render Bass, EQ, Reverb, And 8D In Backend"}
              </button>
            </section>
          </section>
        </div>

        <audio
          ref={audioRef}
          src={activeUrl ?? undefined}
          preload="metadata"
          onLoadedMetadata={(event) => {
            const nextDuration = event.currentTarget.duration || 0;
            setDuration(nextDuration);
            setCurrentTime(0);
            setTimelineStart(0);
            setTimelineEnd(Math.min(nextDuration || 12, 12));
          }}
          onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
          onEnded={() => setIsPlaying(false)}
        />
      </div>
    </main>
  );
}
