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
  canPrepareLiveMix: boolean;
  isPreparingLiveMix: boolean;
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
  canPrepareLiveMix,
  isPreparingLiveMix,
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
    <section className="rounded-[22px] border border-sand/90 bg-[#111A18] p-4 shadow-soft sm:rounded-[26px] sm:p-6">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <p className="text-sm uppercase tracking-[0.2em] text-muted/80">Current Track</p>
          <h2 className="mt-2 break-words text-2xl font-semibold text-ink sm:text-3xl">{fileName}</h2>
          <p className="mt-1 text-sm text-muted sm:text-base">
            {formatTime(currentTime)} / {formatTime(duration)}
          </p>
        </div>

        <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={onTogglePlayback}
            disabled={playbackMode === "original" ? !originalUrl || !isOriginalReady : !liveReady}
            className="inline-flex h-14 w-14 items-center justify-center self-start rounded-full bg-lilac-600 text-[#08110F] transition hover:bg-[#0FC9B5] disabled:cursor-not-allowed disabled:bg-sand disabled:text-muted sm:h-16 sm:w-16"
          >
            {isPlaying ? <Pause className="h-7 w-7" /> : <Play className="h-7 w-7" />}
          </button>

          <div className="w-full sm:min-w-[220px] sm:max-w-[260px]">
            <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-muted/80">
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

      <div className="mt-5 grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
        <button
          type="button"
          onClick={() => onSwitchPlaybackMode("original")}
          disabled={!originalUrl}
          className={clsx(
            "rounded-2xl border px-4 py-3 text-sm font-medium transition",
            playbackMode === "original"
              ? "border-accent/60 bg-[#16332F] text-wave"
              : "border-sand bg-[#0F1715] text-muted hover:border-accent/30 hover:bg-[#13201D]",
          )}
        >
          Original
        </button>
        <button
          type="button"
          onClick={() => onSwitchPlaybackMode("live_stems")}
          disabled={!canPrepareLiveMix || isPreparingLiveMix}
          className={clsx(
            "rounded-2xl border px-4 py-3 text-sm font-medium transition",
            playbackMode === "live_stems"
              ? "border-accent/60 bg-[#16332F] text-wave"
              : "border-sand bg-[#0F1715] text-muted hover:border-accent/30 hover:bg-[#13201D] disabled:opacity-50",
          )}
        >
          {isPreparingLiveMix ? "Loading Live Mix..." : "Live Mix"}
        </button>
      </div>

      <div className="mt-6 rounded-[20px] border border-sand/90 bg-[#0F1715] p-3 sm:rounded-[24px] sm:p-5">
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
                        ? "0 0 0 2px rgba(20, 184, 166, 0.24)"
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
            <span className="text-sm uppercase tracking-[0.18em] text-muted/80">Region Start</span>
            <input
              className="w-full rounded-2xl border border-sand bg-[#111A18] px-4 py-3 text-base text-ink outline-none transition focus:border-lilac-500"
              type="number"
              min={0}
              max={Math.max(duration, 0)}
              step={0.1}
              value={timelineStart}
              onChange={(event) => onTimelineStartChange(Number(event.target.value))}
            />
          </label>
          <label className="space-y-2">
            <span className="text-sm uppercase tracking-[0.18em] text-muted/80">Region End</span>
            <input
              className="w-full rounded-2xl border border-sand bg-[#111A18] px-4 py-3 text-base text-ink outline-none transition focus:border-lilac-500"
              type="number"
              min={0}
              max={Math.max(duration, 0)}
              step={0.1}
              value={timelineEnd}
              onChange={(event) => onTimelineEndChange(Number(event.target.value))}
            />
          </label>
          <div className="flex items-end md:items-end">
            <button
              type="button"
              onClick={onAddTimelineFilter}
              disabled={liveControlsDisabled}
              className="inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl border border-sand px-4 py-3 text-sm font-medium text-wave transition hover:border-accent/50 hover:bg-mint disabled:cursor-not-allowed disabled:opacity-50"
            >
              Save Region Preset
            </button>
          </div>
        </div>
      </div>

      <div className="mt-5 rounded-2xl border border-accent/15 bg-[#13332F] px-4 py-4 text-sm leading-6 text-wave">
        {statusText}
      </div>
      {isAnalyzing ? (
        <p className="mt-3 rounded-2xl border border-sand/70 bg-[#0F1715] px-4 py-3 text-sm text-muted">
          Preparing layers. The first upload can take a little longer while everything is being set
          up.
        </p>
      ) : null}
      {processingError ? (
        <p className="mt-3 rounded-2xl border border-red-900/40 bg-red-950/45 px-4 py-3 text-sm text-red-300">
          {processingError}
        </p>
      ) : null}
      {timelineFilters.length > 0 ? (
        <section className="mt-4 rounded-[20px] border border-sand/90 bg-[#111A18] p-4 shadow-soft sm:rounded-[24px] sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm uppercase tracking-[0.2em] text-muted/80">Timeline Presets</p>
              <h3 className="mt-1 text-2xl font-semibold text-ink">
                {timelineFilters.length} region{timelineFilters.length > 1 ? "s" : ""}
              </h3>
            </div>
            {selectedTimelineFilter ? (
              <button
                type="button"
                onClick={() => onRemoveTimelineFilter(selectedTimelineFilter.id)}
                className="rounded-2xl border border-red-900/40 px-4 py-3 text-sm font-medium text-red-300 transition hover:bg-red-950/45 sm:self-auto"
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
                    "flex w-full flex-col items-start gap-3 rounded-2xl border px-4 py-3 text-left transition sm:flex-row sm:items-center sm:justify-between",
                    isSelected
                      ? "border-accent/60 bg-[#16332F]"
                      : "border-sand bg-[#111A18] hover:bg-[#13201D]",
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
                      <div className="text-sm text-muted">
                        {formatTime(region.start)} to {formatTime(region.end)}
                      </div>
                    </div>
                  </div>
                  <div className="text-left text-sm text-muted sm:text-right">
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
            <div className="mt-4 rounded-2xl border border-sand/70 bg-[#0F1715] px-4 py-4 text-sm leading-7 text-muted">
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
