"use client";

import type { PointerEvent as ReactPointerEvent } from "react";
import clsx from "clsx";
import { AudioLines, RotateCcw, SlidersHorizontal } from "lucide-react";

import styles from "../../editor-shell.module.css";
import { EQ_BANDS } from "../constants";
import { gainToPercent } from "../settings";
import type { StemOption } from "../types";

type EffectsSidebarProps = {
  selectedStem: string;
  stemOptions: StemOption[];
  bassGain: number;
  bassCutoff: number;
  eightDSpeed: number;
  eightDDepth: number;
  reverbMix: number;
  reverbDecay: number;
  eqGains: number[];
  liveReady: boolean;
  liveControlsDisabled: boolean;
  eightDCurve: { path: string; markerPoint: { x: number; y: number } };
  onResetControls: () => void;
  onResetAllControls: () => void;
  onSelectedStemChange: (value: string) => void;
  onBassGainChange: (value: number) => void;
  onBassCutoffChange: (value: number) => void;
  onEightDSpeedChange: (value: number) => void;
  onEightDDepthChange: (value: number) => void;
  onReverbMixChange: (value: number) => void;
  onReverbDecayChange: (value: number) => void;
  onEqPointerDown: (index: number, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onEqPointerMove: (index: number, event: ReactPointerEvent<HTMLButtonElement>) => void;
  onEqPointerUp: (index: number, event: ReactPointerEvent<HTMLButtonElement>) => void;
};

export function EffectsSidebar({
  selectedStem,
  stemOptions,
  bassGain,
  bassCutoff,
  eightDSpeed,
  eightDDepth,
  reverbMix,
  reverbDecay,
  eqGains,
  liveReady,
  liveControlsDisabled,
  eightDCurve,
  onResetControls,
  onResetAllControls,
  onSelectedStemChange,
  onBassGainChange,
  onBassCutoffChange,
  onEightDSpeedChange,
  onEightDDepthChange,
  onReverbMixChange,
  onReverbDecayChange,
  onEqPointerDown,
  onEqPointerMove,
  onEqPointerUp,
}: EffectsSidebarProps) {
  return (
    <section className="space-y-6">
      <section className="rounded-[22px] border border-sand/90 bg-[#111A18] p-4 shadow-soft sm:rounded-[26px] sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.2em] text-muted/80">Bass Boost</p>
            <h3 className="mt-2 text-2xl font-semibold text-ink sm:text-3xl">Live Low Shelf</h3>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <button
              type="button"
              onClick={onResetControls}
              className="inline-flex items-center gap-2 rounded-2xl border border-sand bg-[#0F1715] px-4 py-3 text-sm font-medium text-muted transition hover:border-accent/30 hover:bg-[#13201D]"
            >
              <RotateCcw className="h-4 w-4" />
              Reset Layer
            </button>
            <button
              type="button"
              onClick={onResetAllControls}
              className="inline-flex items-center gap-2 rounded-2xl border border-sand bg-[#0F1715] px-4 py-3 text-sm font-medium text-wave transition hover:border-accent/40 hover:bg-mint"
            >
              <RotateCcw className="h-4 w-4" />
              Reset All
            </button>
          </div>
        </div>

        <div className="mt-8 space-y-6">
          <div>
            <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-muted/80">
              <span>Edit Layer</span>
              <span>{selectedStem.replace("_", " ")}</span>
            </div>
            <select
              className="w-full rounded-2xl border border-sand bg-[#0F1715] px-4 py-3 text-base text-ink outline-none transition focus:border-lilac-500"
              value={selectedStem}
              onChange={(event) => onSelectedStemChange(event.target.value)}
              disabled={liveControlsDisabled}
            >
              {stemOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-muted/80">
              <span>Gain</span>
              <span>{bassGain > 0 ? `+${bassGain}` : bassGain} dB</span>
            </div>
            <input
              type="range"
              min={-12}
              max={12}
              step={1}
              value={bassGain}
              onChange={(event) => onBassGainChange(Number(event.target.value))}
              disabled={liveControlsDisabled}
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-muted/80">
              <span>Cutoff</span>
              <span>{bassCutoff} Hz</span>
            </div>
            <input
              type="range"
              min={60}
              max={240}
              step={5}
              value={bassCutoff}
              onChange={(event) => onBassCutoffChange(Number(event.target.value))}
              disabled={liveControlsDisabled}
            />
          </div>
        </div>
      </section>

      <section className="rounded-[22px] border border-sand/90 bg-[#111A18] p-4 shadow-soft sm:rounded-[26px] sm:p-6">
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-mint text-wave">
            <AudioLines className="h-6 w-6" />
          </div>
          <div>
            <p className="text-sm uppercase tracking-[0.2em] text-muted/80">8D Audio</p>
            <h3 className="mt-1 text-2xl font-semibold text-ink sm:text-3xl">Live Motion</h3>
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
            <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-muted/80">
              <span>Speed</span>
              <span>{eightDSpeed.toFixed(2)}x</span>
            </div>
            <input
              type="range"
              min={0.2}
              max={1.4}
              step={0.01}
              value={eightDSpeed}
              onChange={(event) => onEightDSpeedChange(Number(event.target.value))}
              disabled={liveControlsDisabled}
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-muted/80">
              <span>Depth</span>
              <span>{eightDDepth}% side hold</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={eightDDepth}
              onChange={(event) => onEightDDepthChange(Number(event.target.value))}
              disabled={liveControlsDisabled}
            />
            <p className="mt-3 text-sm leading-6 text-muted">
              Add left-right motion to the selected layer while the track continues to play.
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-[22px] border border-sand/90 bg-[#111A18] p-4 shadow-soft sm:rounded-[26px] sm:p-6">
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-mint text-wave">
            <AudioLines className="h-6 w-6" />
          </div>
          <div>
            <p className="text-sm uppercase tracking-[0.2em] text-muted/80">Reverb</p>
            <h3 className="mt-1 text-2xl font-semibold text-ink sm:text-3xl">Live Space</h3>
          </div>
        </div>

        <div className="mt-8 space-y-6">
          <div>
            <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-muted/80">
              <span>Amount</span>
              <span>{reverbMix}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={reverbMix}
              onChange={(event) => onReverbMixChange(Number(event.target.value))}
              disabled={liveControlsDisabled}
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-sm uppercase tracking-[0.18em] text-muted/80">
              <span>Decay</span>
              <span>{reverbDecay.toFixed(1)}s</span>
            </div>
            <input
              type="range"
              min={0.4}
              max={4}
              step={0.1}
              value={reverbDecay}
              onChange={(event) => onReverbDecayChange(Number(event.target.value))}
              disabled={liveControlsDisabled}
            />
            <p className="mt-3 text-sm leading-6 text-muted">
              Add space and tail to the selected layer without interrupting playback.
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-[22px] border border-sand/90 bg-[#111A18] p-4 shadow-soft sm:rounded-[26px] sm:p-6">
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-mint text-wave">
            <SlidersHorizontal className="h-6 w-6" />
          </div>
          <div>
            <p className="text-sm uppercase tracking-[0.2em] text-muted/80">Equalizer</p>
            <h3 className="mt-1 text-2xl font-semibold text-ink sm:text-3xl">Live 7-Band EQ</h3>
          </div>
        </div>

        <div className="mt-8 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-4 sm:gap-x-6 xl:grid-cols-7">
          {EQ_BANDS.map((band, index) => (
            <div key={band} className={styles.eqColumn}>
              <span className={clsx(styles.eqValue, "text-base font-medium text-muted")}>
                {eqGains[index] > 0 ? `+${eqGains[index]}` : eqGains[index]} dB
              </span>
              <button
                type="button"
                className={styles.eqFader}
                onPointerDown={(event) => onEqPointerDown(index, event)}
                onPointerMove={(event) => onEqPointerMove(index, event)}
                onPointerUp={(event) => onEqPointerUp(index, event)}
                onPointerCancel={(event) => onEqPointerUp(index, event)}
                disabled={liveControlsDisabled}
                aria-label={`Adjust ${band} hertz EQ band`}
              >
                <span className={styles.eqLane} />
                <span
                  className={styles.eqFill}
                  style={{ height: `${gainToPercent(eqGains[index])}%` }}
                />
                <span
                  className={styles.eqThumb}
                  style={{ bottom: `calc(${gainToPercent(eqGains[index])}% - 10px)` }}
                />
              </button>
              <span
                className={clsx(
                  styles.eqBandLabel,
                  "text-sm uppercase tracking-[0.14em] text-muted/80",
                )}
              >
                {band >= 1000 ? `${band / 1000}kHz` : `${band}Hz`}
              </span>
            </div>
          ))}
        </div>

        <div className="mt-8 rounded-2xl border border-sand/70 bg-[#0F1715] px-4 py-4 text-sm leading-7 text-muted">
          {liveReady
            ? `You are editing ${selectedStem.replace("_", " ")}. Its settings stay saved while the track keeps playing.`
            : "Upload a track and wait for the editable layers to finish loading."}
        </div>
      </section>
    </section>
  );
}
