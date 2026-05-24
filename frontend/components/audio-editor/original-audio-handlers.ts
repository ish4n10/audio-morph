"use client";

import { setPlaybackPosition } from "./live-audio";

type HandlersParams = {
  currentTimeRef: { current: number };
  setCurrentTime: (value: number) => void;
  setDuration: (value: number) => void;
  setTimelineStart: (value: number) => void;
  setTimelineEnd: (value: number) => void;
  setIsOriginalReady: (value: boolean) => void;
  setStatusText: (value: string) => void;
  liveReady: boolean;
  playbackMode: "original" | "live_stems";
};

export function createOriginalAudioHandlers(params: HandlersParams) {
  return {
    handleOriginalLoadedMetadata(nextDuration: number) {
      params.setDuration(nextDuration);
      setPlaybackPosition(params.currentTimeRef, params.setCurrentTime, 0);
      params.setTimelineStart(0);
      params.setTimelineEnd(Math.min(nextDuration || 12, 12));
    },
    handleOriginalCanPlay() {
      params.setIsOriginalReady(true);
      if (!params.liveReady) {
        params.setStatusText(
          "The original track is ready. Editable layers are still being prepared in the background.",
        );
      }
    },
    handleOriginalTimeUpdate(nextTime: number) {
      if (params.playbackMode === "original") {
        setPlaybackPosition(params.currentTimeRef, params.setCurrentTime, nextTime);
      }
    },
  };
}
