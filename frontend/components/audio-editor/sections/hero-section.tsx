"use client";

import { useEffect, useState } from "react";
import type { ChangeEvent, RefObject } from "react";
import { AudioLines, Upload } from "lucide-react";

import {
  YOUTUBE_AUTH_EVENT,
  clearYoutubeCookies,
  getStoredYoutubeCookies,
  looksLikeCookieFile,
  saveYoutubeCookies,
} from "../youtube-cookies";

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
  const [cookieOpen, setCookieOpen] = useState(false);
  const [cookieDraft, setCookieDraft] = useState("");
  const [cookieSaved, setCookieSaved] = useState(false);
  const [cookieError, setCookieError] = useState<string | null>(null);

  useEffect(() => {
    setCookieSaved(Boolean(getStoredYoutubeCookies()));
    const onAuthRequired = () => {
      setCookieSaved(false);
      setCookieOpen(true);
    };
    window.addEventListener(YOUTUBE_AUTH_EVENT, onAuthRequired);
    return () => window.removeEventListener(YOUTUBE_AUTH_EVENT, onAuthRequired);
  }, []);

  const handleSaveCookies = () => {
    if (!looksLikeCookieFile(cookieDraft)) {
      setCookieError(
        "That does not look like a cookies.txt export that contains youtube.com cookies.",
      );
      return;
    }
    saveYoutubeCookies(cookieDraft);
    setCookieDraft("");
    setCookieError(null);
    setCookieSaved(true);
    setCookieOpen(false);
  };

  const handleClearCookies = () => {
    clearYoutubeCookies();
    setCookieSaved(false);
  };

  return (
    <header className="rounded-[22px] border border-sand/90 bg-[#111A18] p-4 shadow-soft sm:rounded-[26px] sm:p-6">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.24em] text-gold">
            Audio Morph
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
            Shape A Song While It Plays
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-muted sm:text-base sm:leading-7">
            Upload a track, wait for its layers to load, then switch between vocals, drums,
            bass, synth, or the full mix and adjust each one live without stopping playback.
          </p>
        </div>

        <div className="flex w-full max-w-[520px] flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={onTriggerUpload}
              className="inline-flex w-full items-center justify-center gap-3 rounded-2xl bg-lilac-600 px-5 py-3.5 text-sm font-medium text-[#08110F] transition hover:bg-[#0FC9B5] sm:text-base"
            >
              <Upload className="h-5 w-5" />
              Upload Track
            </button>
            <button
              type="button"
              onClick={onExport}
              disabled={!hasSession || isAnalyzing || isExporting}
              className="inline-flex w-full items-center justify-center gap-3 rounded-2xl border border-sand bg-[#111A18] px-5 py-3.5 text-sm font-medium text-wave transition hover:border-accent/50 hover:bg-mint disabled:cursor-not-allowed disabled:opacity-50 sm:text-base"
            >
              <AudioLines className="h-5 w-5" />
              {isExporting ? "Exporting..." : "Export WAV"}
            </button>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              type="url"
              value={sourceLink}
              onChange={(event) => onSourceLinkChange(event.target.value)}
              placeholder="Paste a YouTube video or Spotify track link"
              className="min-w-0 flex-1 rounded-2xl border border-sand bg-[#0F1715] px-4 py-3 text-sm text-ink outline-none transition placeholder:text-muted/80 focus:border-lilac-500 sm:text-base"
            />
            <button
              type="button"
              onClick={onLoadLink}
              disabled={isAnalyzing}
              className="inline-flex min-h-[48px] items-center justify-center rounded-2xl border border-sand bg-[#0F1715] px-5 py-3 text-sm font-medium text-ink transition hover:border-accent/50 hover:bg-mint disabled:cursor-not-allowed disabled:opacity-50 sm:text-base"
            >
              Load Link
            </button>
          </div>

          <div className="text-xs text-muted">
            <button
              type="button"
              onClick={() => setCookieOpen((open) => !open)}
              className="underline underline-offset-2 hover:text-ink"
            >
              {cookieSaved ? "YouTube cookie saved in this browser" : "YouTube link not loading?"}
            </button>
            {cookieSaved ? (
              <button
                type="button"
                onClick={handleClearCookies}
                className="ml-3 underline underline-offset-2 hover:text-ink"
              >
                Remove
              </button>
            ) : null}
            {cookieOpen ? (
              <div className="mt-2 flex flex-col gap-2 rounded-2xl border border-sand bg-[#0F1715] p-3">
                <p className="leading-5">
                  YouTube sometimes blocks servers. Export your YouTube cookies as a
                  Netscape-format cookies.txt (for example with the &quot;Get cookies.txt
                  LOCALLY&quot; browser extension) and paste it here. It is kept only in this
                  browser, sent with your link requests, and never stored on the server.
                  Using a secondary Google account is safest.
                </p>
                <textarea
                  value={cookieDraft}
                  onChange={(event) => setCookieDraft(event.target.value)}
                  rows={4}
                  placeholder="# Netscape HTTP Cookie File ..."
                  className="w-full rounded-xl border border-sand bg-[#111A18] p-2 font-mono text-xs text-ink outline-none focus:border-lilac-500"
                />
                {cookieError ? <p className="text-red-400">{cookieError}</p> : null}
                <button
                  type="button"
                  onClick={handleSaveCookies}
                  disabled={!cookieDraft.trim()}
                  className="self-start rounded-xl border border-sand px-4 py-2 text-ink transition hover:border-accent/50 hover:bg-mint disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Save cookie
                </button>
              </div>
            ) : null}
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
