"use client";

import clsx from "clsx";

import styles from "./editor-shell.module.css";
import { FooterSignature } from "./audio-editor/sections/footer-signature";
import { EffectsSidebar } from "./audio-editor/sections/effects-sidebar";
import { HeroSection } from "./audio-editor/sections/hero-section";
import { TrackWorkspace } from "./audio-editor/sections/track-workspace";
import { useAudioEditorController } from "./audio-editor/use-audio-editor-controller";

export function AudioEditorShell() {
  const { refs, state, actions } = useAudioEditorController();

  return (
    <main className="min-h-screen p-3 sm:p-4 lg:p-8">
      <div
        className={clsx(
          styles.appShell,
          "mx-auto max-w-[1400px] rounded-[24px] border border-sand/90 bg-[#0B1311]/98 p-4 shadow-panel backdrop-blur sm:rounded-[30px] sm:p-5 lg:p-6",
        )}
      >
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_420px]">
          <section className="space-y-6">
            <HeroSection
              sourceLink={state.sourceLink}
              isAnalyzing={state.isAnalyzing}
              isExporting={state.isExporting}
              hasSession={Boolean(state.sessionId)}
              onSourceLinkChange={actions.setSourceLink}
              onLoadLink={actions.analyzeSourceLink}
              onTriggerUpload={actions.triggerUpload}
              onExport={actions.exportWav}
              fileInputRef={refs.fileInputRef}
              onSongSelected={actions.onSongSelected}
            />

            <TrackWorkspace
              fileName={state.fileName}
              currentTime={state.currentTime}
              duration={state.duration}
              volume={state.volume}
              isPlaying={state.isPlaying}
              originalUrl={state.originalUrl}
              isOriginalReady={state.isOriginalReady}
              liveReady={state.liveReady}
              canPrepareLiveMix={Boolean(state.sessionId)}
              isPreparingLiveMix={state.isPreparingLiveMix}
              playbackMode={state.playbackMode}
              waveformBars={state.waveformBars}
              timelineFilters={state.timelineFilters}
              selectedTimelineId={state.selectedTimelineId}
              selectedTimelineFilter={state.selectedTimelineFilter}
              timelineStart={state.timelineStart}
              timelineEnd={state.timelineEnd}
              statusText={state.statusText}
              processingError={state.processingError}
              isAnalyzing={state.isAnalyzing}
              liveControlsDisabled={state.liveControlsDisabled}
              waveformPanelRef={refs.waveformPanelRef}
              onTogglePlayback={actions.togglePlayback}
              onSwitchPlaybackMode={actions.switchPlaybackMode}
              onVolumeChange={actions.setVolume}
              onWaveformSeek={actions.onWaveformSeek}
              onSeek={actions.onSeek}
              onTimelineStartChange={actions.setTimelineStart}
              onTimelineEndChange={actions.setTimelineEnd}
              onAddTimelineFilter={actions.addTimelineFilter}
              onLoadTimelineFilter={actions.loadTimelineFilter}
              onRemoveTimelineFilter={actions.removeTimelineFilter}
            />
          </section>

          <EffectsSidebar
            selectedStem={state.selectedStem}
            stemOptions={state.stemOptions}
            bassGain={state.bassGain}
            bassCutoff={state.bassCutoff}
            eightDSpeed={state.eightDSpeed}
            eightDDepth={state.eightDDepth}
            reverbMix={state.reverbMix}
            reverbDecay={state.reverbDecay}
            eqGains={state.eqGains}
            liveReady={state.liveReady}
            liveControlsDisabled={state.liveControlsDisabled}
            eightDCurve={state.eightDCurve}
            onResetControls={actions.resetControls}
            onResetAllControls={actions.resetAllControls}
            onSelectedStemChange={actions.setSelectedStem}
            onBassGainChange={actions.setBassGain}
            onBassCutoffChange={actions.setBassCutoff}
            onEightDSpeedChange={actions.setEightDSpeed}
            onEightDDepthChange={actions.setEightDDepth}
            onReverbMixChange={actions.setReverbMix}
            onReverbDecayChange={actions.setReverbDecay}
            onEqPointerDown={actions.startEqDrag}
            onEqPointerMove={actions.moveEqDrag}
            onEqPointerUp={actions.endEqDrag}
          />
        </div>

        <audio
          ref={refs.audioRef}
          src={state.originalUrl ?? undefined}
          preload="auto"
          onLoadedMetadata={(event) => {
            const nextDuration = event.currentTarget.duration || 0;
            actions.handleOriginalLoadedMetadata(nextDuration);
          }}
          onCanPlay={actions.handleOriginalCanPlay}
          onTimeUpdate={(event) => {
            actions.handleOriginalTimeUpdate(event.currentTarget.currentTime);
          }}
          onEnded={() => actions.setIsPlaying(false)}
          className="hidden"
        />

        <FooterSignature />
      </div>
    </main>
  );
}
