"use client";

import type { MouseEvent as ReactMouseEvent, RefObject } from "react";

import clsx from "clsx";
import { Pause, Play } from "lucide-react";

import { STEM_BORDERS, STEM_COLORS } from "../constants";
import { formatTime } from "../settings";
import type { TimelineFilter } from "../types";
import styles from "../../editor-shell.module.css";

type TrackWorkspaceProps = {
  fileName: string;
  currentTime: number;
  duration: number;
  volume: number;
  isPlaying: boolean;
  originalUrl: string | null;
  isOriginalReady: boolean;
  liveReady: boolean;
  playbackMode: "original" | "live_stems";
  waveformBars: number[];
  timelineFilters: TimelineFilter[];
  selectedTimelineId: string | null;
  selectedTimelineFilter: TimelineFilter | null;
  timelineStart: number;
  timelineEnd: number;
  statusText: string;
  processingError: string | null;
  isAnalyzing: boolean;
  liveControlsDisabled: boolean;
  waveformPanelRef: RefObject<HTMLDivElement | null>;
  onTogglePlayback: () => void;
  onSwitchPlaybackMode: (mode: "original" | "live_stems") => void;
  onVolumeChange: (value: number) => void;
  onWaveformSeek: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onSeek: (value: number) => void;
  onTimelineStartChange: (value: number) => void;
  onTimelineEndChange: (value: number) => void;
  onAddTimelineFilter: () => void;
  onLoadTimelineFilter: (region: TimelineFilter) => void;
  onRemoveTimelineFilter: (regionId: string) => void;
};

export function TrackWorkspace({
  fileName,
  currentTime,
  duration,
  volume,
  isPlaying,
  originalUrl,
  isOriginalReady,
  liveReady,
  playbackMode,
  waveformBars,
  timelineFilters,
  selectedTimelineId,
  selectedTimelineFilter,
  timelineStart,
  timelineEnd,
  statusText,
  processingError,
  isAnalyzing,
  liveControlsDisabled,
  waveformPanelRef,
  onTogglePlayback,
  onSwitchPlaybackMode,
  onVolumeChange,
  onWaveformSeek,
  onSeek,
  onTimelineStartChange,
  onTimelineEndChange,
  onAddTimelineFilter,
  onLoadTimelineFilter,
  onRemoveTimelineFilter,
}: TrackWorkspaceProps) {
  return (
    <section className="rounded-[26px] border border-[#eadcc6]/80 bg-[#fffdf8]/90 p-6 shadow-soft">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-sm uppercase tracking-[0.2em] text-slate-400">Current Track</p>
          <h2 className="mt-2 text-3xl font-semibold text-ink">{fileName}</h2>
          <p className="mt-1 text-base text-slate-500">
            {formatTime(currentTime)} / {formatTime(duration)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={onTogglePlayback}
            disabled={playbackMode === "original" ? !originalUrl || !isOriginalReady : !liveReady}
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
          onClick={() => onSwitchPlaybackMode("original")}
          disabled={!originalUrl}
          className={clsx(
            "rounded-2xl border px-4 py-3 text-sm font-medium transition",
            playbackMode === "original"
              ? "border-lilac-300 bg-lilac-50 text-lilac-700"
              : "border-[#e6d7bf] text-slate-600 hover:bg-[#faf1e3]",
          )}
        >
          Original
        </button>
        <button
          type="button"
          onClick={() => onSwitchPlaybackMode("live_stems")}
          disabled={!liveReady}
          className={clsx(
            "rounded-2xl border px-4 py-3 text-sm font-medium transition",
            playbackMode === "live_stems"
              ? "border-lilac-300 bg-lilac-50 text-lilac-700"
              : "border-[#e6d7bf] text-slate-600 hover:bg-[#faf1e3] disabled:opacity-50",
          )}
        >
          Live Mix
        </button>
      </div>

      <div className="mt-6 rounded-[24px] border border-[#eadcc6]/80 bg-[#fbf3e8]/85 p-5">
        <div
          ref={waveformPanelRef}
          className={styles.wavePanel}
          onClick={onWaveformSeek}
          role="presentation"
        >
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
                const width = Math.max(2, ((region.end - region.start) / duration) * 100);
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
                    onClick={(event) => {
                      event.stopPropagation();
                      onLoadTimelineFilter(region);
                    }}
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
            onInput={(event) => onSeek(Number((event.target as HTMLInputElement).value))}
            onChange={(event) => onSeek(Number(event.target.value))}
            disabled={duration <= 0}
          />
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-[1fr_1fr_auto]">
          <label className="space-y-2">
            <span className="text-sm uppercase tracking-[0.18em] text-slate-400">Region Start</span>
            <input
              className="w-full rounded-2xl border border-[#e6d7bf] bg-[#fffaf2] px-4 py-3 text-base text-slate-700 outline-none transition focus:border-lilac-400"
              type="number"
              min={0}
              max={Math.max(duration, 0)}
              step={0.1}
              value={timelineStart}
              onChange={(event) => onTimelineStartChange(Number(event.target.value))}
            />
          </label>
          <label className="space-y-2">
            <span className="text-sm uppercase tracking-[0.18em] text-slate-400">Region End</span>
            <input
              className="w-full rounded-2xl border border-[#e6d7bf] bg-[#fffaf2] px-4 py-3 text-base text-slate-700 outline-none transition focus:border-lilac-400"
              type="number"
              min={0}
              max={Math.max(duration, 0)}
              step={0.1}
              value={timelineEnd}
              onChange={(event) => onTimelineEndChange(Number(event.target.value))}
            />
          </label>
          <div className="flex items-end">
            <button
              type="button"
              onClick={onAddTimelineFilter}
              disabled={liveControlsDisabled}
              className="inline-flex w-full items-center justify-center rounded-2xl border border-lilac-200 px-4 py-3 text-sm font-medium text-lilac-700 transition hover:bg-lilac-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Save Region Preset
            </button>
          </div>
        </div>
      </div>

      <div className="mt-5 rounded-2xl bg-lilac-50 px-4 py-4 text-sm leading-6 text-lilac-800">
        {statusText}
      </div>
      {isAnalyzing ? (
        <p className="mt-3 rounded-2xl bg-slate-100 px-4 py-3 text-sm text-slate-600">
          Preparing layers. The first upload can take a little longer while everything is being set
          up.
        </p>
      ) : null}
      {processingError ? (
        <p className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-600">
          {processingError}
        </p>
      ) : null}
      {timelineFilters.length > 0 ? (
        <section className="mt-4 rounded-[24px] border border-[#eadcc6]/80 bg-[#fffdf8]/90 p-5 shadow-soft">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm uppercase tracking-[0.2em] text-slate-400">Timeline Presets</p>
              <h3 className="mt-1 text-2xl font-semibold text-ink">
                {timelineFilters.length} region{timelineFilters.length > 1 ? "s" : ""}
              </h3>
            </div>
            {selectedTimelineFilter ? (
              <button
                type="button"
                onClick={() => onRemoveTimelineFilter(selectedTimelineFilter.id)}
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
                  onClick={() => onLoadTimelineFilter(region)}
                  className={clsx(
                    "flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left transition",
                    isSelected
                      ? "border-lilac-300 bg-lilac-50"
                      : "border-[#e6d7bf] bg-[#fffaf2] hover:bg-[#faf1e3]",
                  )}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={styles.timelineLegend}
                      style={{
                        background: STEM_BORDERS[region.target_stem] ?? STEM_BORDERS.full_mix,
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
                    <div>
                      {region.bass_gain_db > 0 ? `+${region.bass_gain_db}` : region.bass_gain_db} dB
                      {" "}bass
                    </div>
                    <div>{Math.round(region.effect_8d_depth * 100)}% 8D</div>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedTimelineFilter ? (
            <div className="mt-4 rounded-2xl bg-[#f8efe1] px-4 py-4 text-sm leading-7 text-slate-600">
              <div>
                Selected: <strong>{selectedTimelineFilter.target_stem.replace("_", " ")}</strong>
              </div>
              <div>
                Bass: {selectedTimelineFilter.bass_gain_db > 0 ? "+" : ""}
                {selectedTimelineFilter.bass_gain_db} dB at{" "}
                {selectedTimelineFilter.bass_cutoff_hz} Hz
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
  );
}
