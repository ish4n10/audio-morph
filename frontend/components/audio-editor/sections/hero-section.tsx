"use client";

import type { ChangeEvent, RefObject } from "react";
import { AudioLines, Upload } from "lucide-react";

type HeroSectionProps = {
  sourceLink: string;
  isAnalyzing: boolean;
  isExporting: boolean;
  hasSession: boolean;
  onSourceLinkChange: (value: string) => void;
  onLoadLink: () => void;
  onTriggerUpload: () => void;
  onExport: () => void;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onSongSelected: (event: ChangeEvent<HTMLInputElement>) => void;
};

export function HeroSection({
  sourceLink,
  isAnalyzing,
  isExporting,
  hasSession,
  onSourceLinkChange,
  onLoadLink,
  onTriggerUpload,
  onExport,
  fileInputRef,
  onSongSelected,
}: HeroSectionProps) {
  return (
    <header className="rounded-[26px] border border-[#eadcc6]/80 bg-[#fffdf8]/90 p-6 shadow-soft">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.24em] text-lilac-500">
            Audio Morph
          </p>
          <h1 className="mt-2 text-4xl font-semibold tracking-tight text-ink">
            Shape A Song While It Plays
          </h1>
          <p className="mt-3 max-w-2xl text-base leading-7 text-slate-500">
            Upload a track, wait for its layers to load, then switch between vocals, drums,
            bass, synth, or the full mix and adjust each one live without stopping playback.
          </p>
        </div>

        <div className="flex w-full max-w-[520px] flex-col gap-3">
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onTriggerUpload}
              className="inline-flex items-center gap-3 rounded-2xl bg-lilac-600 px-5 py-4 text-base font-medium text-white transition hover:bg-lilac-700"
            >
              <Upload className="h-5 w-5" />
              Upload Track
            </button>
            <button
              type="button"
              onClick={onExport}
              disabled={!hasSession || isAnalyzing || isExporting}
              className="inline-flex items-center gap-3 rounded-2xl border border-lilac-200 bg-[#fff8ef] px-5 py-4 text-base font-medium text-lilac-700 transition hover:bg-lilac-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <AudioLines className="h-5 w-5" />
              {isExporting ? "Exporting..." : "Export WAV"}
            </button>
          </div>

          <div className="flex gap-3">
            <input
              type="url"
              value={sourceLink}
              onChange={(event) => onSourceLinkChange(event.target.value)}
              placeholder="Paste a YouTube video or Spotify track link"
              className="min-w-0 flex-1 rounded-2xl border border-[#e6d7bf] bg-[#fffaf2] px-4 py-3 text-base text-slate-700 outline-none transition focus:border-lilac-400"
            />
            <button
              type="button"
              onClick={onLoadLink}
              disabled={isAnalyzing}
              className="inline-flex items-center justify-center rounded-2xl border border-[#e6d7bf] bg-[#fff8ef] px-5 py-3 text-base font-medium text-slate-700 transition hover:bg-[#faf1e3] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Load Link
            </button>
          </div>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".mp3,.mp4,.m4a,.wav,audio/*,video/mp4"
        className="hidden"
        onChange={onSongSelected}
      />
    </header>
  );
}
