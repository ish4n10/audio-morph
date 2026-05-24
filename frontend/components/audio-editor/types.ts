"use client";

export type StemOption = {
  value: string;
  label: string;
};

export type TimelineFilter = {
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

export type AnalyzeUploadResponse = {
  session_id: string;
  available_stems?: string[];
  stem_options?: StemOption[];
  stem_urls?: Record<string, string>;
  source_audio_url?: string;
  source_name?: string;
  source_url?: string;
  is_demo?: boolean;
};

export type StemUiSettings = {
  bassGain: number;
  bassCutoff: number;
  eqGains: number[];
  reverbMix: number;
  reverbDecay: number;
  eightDSpeed: number;
  eightDDepth: number;
};

export type ChainSettings = {
  bassGainDb: number;
  bassCutoffHz: number;
  eqGains: number[];
  reverbMix: number;
  reverbDecaySeconds: number;
  eightDSpeed: number;
  eightDDepth: number;
};

export type EffectChain = {
  input: GainNode;
  bass: BiquadFilterNode;
  eqFilters: BiquadFilterNode[];
  convolver: ConvolverNode;
  dryGain: GainNode;
  wetGain: GainNode;
  panner: StereoPannerNode;
  outputGain: GainNode;
  lfo: OscillatorNode;
  lfoDepth: GainNode;
};

export type StemChannel = {
  name: string;
  url: string;
  buffer: AudioBuffer;
  source: AudioBufferSourceNode | null;
  chain: EffectChain;
};

export type LiveStemEngine = {
  context: AudioContext;
  masterGain: GainNode;
  masterChain: EffectChain;
  stems: Record<string, StemChannel>;
  duration: number;
  playbackState: "paused" | "playing";
  pausedAt: number;
  startedAtContextTime: number;
  startedAtTrackTime: number;
  visibilityPaused: boolean;
  dispose: () => void;
};

export type AudioGraphContext = AudioContext | OfflineAudioContext;

export type StemChainHost = {
  chain: EffectChain;
};
