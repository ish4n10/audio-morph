"use client";

import type {
  ChangeEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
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

function normalizeBackendUrl(rawValue: string | undefined) {
  const fallback = "http://127.0.0.1:8000";
  if (!rawValue || !rawValue.trim()) {
    return fallback;
  }

  const trimmed = rawValue.trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  return `https://${trimmed}`;
}

const BACKEND_URL = normalizeBackendUrl(process.env.NEXT_PUBLIC_AUDIO_BACKEND_URL);

const EQ_BANDS = [60, 150, 400, 1000, 2500, 6000, 16000] as const;
const DEFAULT_EQ_GAINS = [0, 0, 0, 0, 0, 0, 0];
const DEFAULT_REVERB_DECAY = 1.4;
const DEMO_PROJECT_CACHE_KEY = "audio-morph-demo-session";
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

type StemOption = {
  value: string;
  label: string;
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

type AnalyzeUploadResponse = {
  session_id: string;
  available_stems?: string[];
  stem_options?: StemOption[];
  stem_urls?: Record<string, string>;
  source_audio_url?: string;
  source_name?: string;
  source_url?: string;
  is_demo?: boolean;
};

type StemUiSettings = {
  bassGain: number;
  bassCutoff: number;
  eqGains: number[];
  reverbMix: number;
  reverbDecay: number;
  eightDSpeed: number;
  eightDDepth: number;
};

type ChainSettings = {
  bassGainDb: number;
  bassCutoffHz: number;
  eqGains: number[];
  reverbMix: number;
  reverbDecaySeconds: number;
  eightDSpeed: number;
  eightDDepth: number;
};

type EffectChain = {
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

type StemChannel = {
  name: string;
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  chain: EffectChain;
};

type LiveStemEngine = {
  context: AudioContext;
  masterGain: GainNode;
  masterChain: EffectChain;
  stems: Record<string, StemChannel>;
  clock: HTMLAudioElement;
  dispose: () => void;
};

type AudioGraphContext = AudioContext | OfflineAudioContext;

type StemChainHost = {
  chain: EffectChain;
};

function createDefaultStemUiSettings(): StemUiSettings {
  return {
    bassGain: 0,
    bassCutoff: 120,
    eqGains: [...DEFAULT_EQ_GAINS],
    reverbMix: 0,
    reverbDecay: DEFAULT_REVERB_DECAY,
    eightDSpeed: 0.55,
    eightDDepth: 0,
  };
}

function toChainSettings(settings: StemUiSettings): ChainSettings {
  return {
    bassGainDb: settings.bassGain,
    bassCutoffHz: settings.bassCutoff,
    eqGains: settings.eqGains,
    reverbMix: settings.reverbMix / 100,
    reverbDecaySeconds: settings.reverbDecay,
    eightDSpeed: settings.eightDSpeed,
    eightDDepth: settings.eightDDepth / 100,
  };
}

function createBrowserCacheKey(file: File) {
  return `audio-morph-live-settings:${file.name}:${file.size}:${file.lastModified}`;
}

function loadCachedStemSettings(cacheKey: string | null) {
  if (!cacheKey || typeof window === "undefined") {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(cacheKey);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Record<string, StemUiSettings>;
    return parsed;
  } catch {
    return null;
  }
}

function normalizeStemSettings(
  options: StemOption[],
  cached: Record<string, StemUiSettings> | null,
) {
  const normalized: Record<string, StemUiSettings> = {};
  for (const option of options) {
    normalized[option.value] = cached?.[option.value]
      ? {
          ...createDefaultStemUiSettings(),
          ...cached[option.value],
          eqGains: Array.isArray(cached[option.value].eqGains)
            ? [...cached[option.value].eqGains]
            : [...DEFAULT_EQ_GAINS],
        }
      : createDefaultStemUiSettings();
  }
  if (!normalized.full_mix) {
    normalized.full_mix = createDefaultStemUiSettings();
  }
  return normalized;
}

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

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function gainToPercent(gain: number) {
  return ((clamp(gain, -12, 12) + 12) / 24) * 100;
}

function pointerEventToEqGain(
  event: ReactPointerEvent<HTMLButtonElement>,
  element: HTMLButtonElement,
) {
  const rect = element.getBoundingClientRect();
  const relativeY = clamp(event.clientY - rect.top, 0, rect.height);
  const progressFromBottom = 1 - relativeY / rect.height;
  const gain = progressFromBottom * 24 - 12;
  return Math.round(gain);
}

function applyUiSettings(
  settings: StemUiSettings,
  controls: {
    setBassGain: (value: number) => void;
    setBassCutoff: (value: number) => void;
    setEqGains: (value: number[]) => void;
    setReverbMix: (value: number) => void;
    setReverbDecay: (value: number) => void;
    setEightDSpeed: (value: number) => void;
    setEightDDepth: (value: number) => void;
  },
) {
  controls.setBassGain(settings.bassGain);
  controls.setBassCutoff(settings.bassCutoff);
  controls.setEqGains([...settings.eqGains]);
  controls.setReverbMix(settings.reverbMix);
  controls.setReverbDecay(settings.reverbDecay);
  controls.setEightDSpeed(settings.eightDSpeed);
  controls.setEightDDepth(settings.eightDDepth);
}

function resolveStemTarget(targetStem: string): string | null {
  if (targetStem === "full_mix") {
    return null;
  }
  if (targetStem === "synth") {
    return "other";
  }
  return targetStem;
}

function waitForMediaReady(audio: HTMLAudioElement) {
  return new Promise<void>((resolve, reject) => {
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Could not load ${audio.currentSrc || audio.src}`));
    };
    const cleanup = () => {
      audio.removeEventListener("canplay", onReady);
      audio.removeEventListener("canplaythrough", onReady);
      audio.removeEventListener("error", onError);
    };

    if (audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      resolve();
      return;
    }

    audio.addEventListener("canplay", onReady);
    audio.addEventListener("canplaythrough", onReady);
    audio.addEventListener("error", onError);
    audio.load();
  });
}

function createImpulseResponse(
  context: AudioGraphContext,
  decaySeconds: number,
  channels = 2,
) {
  const sampleFrames = Math.max(
    Math.floor(context.sampleRate * Math.max(decaySeconds, 0.2)),
    1024,
  );
  const impulse = context.createBuffer(channels, sampleFrames, context.sampleRate);

  for (let channel = 0; channel < channels; channel += 1) {
    const data = impulse.getChannelData(channel);
    for (let index = 0; index < sampleFrames; index += 1) {
      const decay = Math.pow(1 - index / sampleFrames, 1.85);
      data[index] = (Math.random() * 2 - 1) * decay;
    }
  }

  return impulse;
}

function smoothParam(param: AudioParam, context: AudioGraphContext, nextValue: number) {
  param.cancelScheduledValues(context.currentTime);
  param.setValueAtTime(param.value, context.currentTime);
  param.linearRampToValueAtTime(nextValue, context.currentTime + 0.08);
}

function createEffectChain(
  context: AudioGraphContext,
  destination: AudioNode,
  impulse: AudioBuffer,
) {
  const input = context.createGain();
  const bass = context.createBiquadFilter();
  bass.type = "lowshelf";
  bass.frequency.value = 120;
  bass.gain.value = 0;

  let tail: AudioNode = bass;
  const eqFilters = EQ_BANDS.map((band) => {
    const filter = context.createBiquadFilter();
    filter.type = "peaking";
    filter.frequency.value = band;
    filter.Q.value = band >= 1000 ? 1.0 : 0.85;
    filter.gain.value = 0;
    tail.connect(filter);
    tail = filter;
    return filter;
  });

  const dryGain = context.createGain();
  dryGain.gain.value = 1;
  const convolver = context.createConvolver();
  convolver.buffer = impulse;
  const wetGain = context.createGain();
  wetGain.gain.value = 0;
  const panner = context.createStereoPanner();
  panner.pan.value = 0;
  const outputGain = context.createGain();
  outputGain.gain.value = 1;

  const lfo = context.createOscillator();
  lfo.type = "sine";
  lfo.frequency.value = 0.55;
  const lfoDepth = context.createGain();
  lfoDepth.gain.value = 0;

  input.connect(bass);
  tail.connect(dryGain);
  tail.connect(convolver);
  convolver.connect(wetGain);
  dryGain.connect(panner);
  wetGain.connect(panner);
  panner.connect(outputGain);
  outputGain.connect(destination);
  lfo.connect(lfoDepth);
  lfoDepth.connect(panner.pan);
  lfo.start();

  return {
    input,
    bass,
    eqFilters,
    convolver,
    dryGain,
    wetGain,
    panner,
    outputGain,
    lfo,
    lfoDepth,
  };
}

function applySettingsToGraph(
  context: AudioGraphContext,
  masterChain: EffectChain,
  stems: Record<string, StemChainHost>,
  settingsByStem: Record<string, StemUiSettings>,
) {
  Object.values(stems).forEach((channel) => resetChain(context, channel.chain));
  resetChain(context, masterChain);

  const masterSettings = settingsByStem.full_mix;
  if (masterSettings) {
    applyChainSettings(context, masterChain, toChainSettings(masterSettings));
  }

  for (const [targetStem, settings] of Object.entries(settingsByStem)) {
    if (targetStem === "full_mix") {
      continue;
    }

    const resolvedTarget = resolveStemTarget(targetStem);
    if (!resolvedTarget) {
      continue;
    }

    const channel = stems[resolvedTarget];
    if (!channel) {
      continue;
    }

    applyChainSettings(context, channel.chain, toChainSettings(settings));
  }
}

function resetChain(
  context: AudioGraphContext,
  chain: EffectChain,
  keepReverbTail = false,
) {
  smoothParam(chain.bass.gain, context, 0);
  smoothParam(chain.bass.frequency, context, 120);
  chain.eqFilters.forEach((filter) => smoothParam(filter.gain, context, 0));
  smoothParam(chain.dryGain.gain, context, 1);
  smoothParam(chain.wetGain.gain, context, keepReverbTail ? chain.wetGain.gain.value : 0);
  smoothParam(chain.lfo.frequency, context, 0.55);
  smoothParam(chain.lfoDepth.gain, context, 0);
}

function applyChainSettings(
  context: AudioGraphContext,
  chain: EffectChain,
  settings: ChainSettings,
) {
  smoothParam(chain.bass.gain, context, settings.bassGainDb);
  smoothParam(chain.bass.frequency, context, settings.bassCutoffHz);
  chain.eqFilters.forEach((filter, index) => {
    smoothParam(filter.gain, context, settings.eqGains[index] ?? 0);
  });
  chain.convolver.buffer = createImpulseResponse(context, settings.reverbDecaySeconds);
  smoothParam(chain.dryGain.gain, context, Math.max(0, 1 - settings.reverbMix));
  smoothParam(chain.wetGain.gain, context, settings.reverbMix);
  smoothParam(chain.lfo.frequency, context, Math.max(0.05, settings.eightDSpeed));
  smoothParam(chain.lfoDepth.gain, context, Math.min(Math.max(settings.eightDDepth, 0), 1));
}

function clampSeekTime(audio: HTMLAudioElement, nextTime: number) {
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    return clamp(nextTime, 0, audio.duration);
  }
  return Math.max(0, nextTime);
}

function seekAudioElement(audio: HTMLAudioElement, nextTime: number) {
  const safeTime = clampSeekTime(audio, nextTime);

  const applySeek = () => {
    try {
      if (typeof audio.fastSeek === "function") {
        audio.fastSeek(safeTime);
      } else {
        audio.currentTime = safeTime;
      }
    } catch {
      audio.currentTime = safeTime;
    }
  };

  if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) {
    applySeek();
    return;
  }

  const onReady = () => {
    cleanup();
    applySeek();
  };
  const onError = () => {
    cleanup();
  };
  const cleanup = () => {
    audio.removeEventListener("loadedmetadata", onReady);
    audio.removeEventListener("canplay", onReady);
    audio.removeEventListener("error", onError);
  };

  audio.addEventListener("loadedmetadata", onReady, { once: true });
  audio.addEventListener("canplay", onReady, { once: true });
  audio.addEventListener("error", onError, { once: true });
}

function waitForAudioSeek(audio: HTMLAudioElement, nextTime: number) {
  const safeTime = clampSeekTime(audio, nextTime);

  return new Promise<void>((resolve) => {
    if (!audio.seeking && Math.abs(audio.currentTime - safeTime) <= 0.08) {
      resolve();
      return;
    }

    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve();
    };
    const onSettled = () => {
      if (!audio.seeking && Math.abs(audio.currentTime - safeTime) <= 0.12) {
        finish();
      }
    };
    const cleanup = () => {
      audio.removeEventListener("seeked", onSettled);
      audio.removeEventListener("timeupdate", onSettled);
      audio.removeEventListener("error", finish);
      window.clearTimeout(timeoutId);
    };

    const timeoutId = window.setTimeout(finish, 450);
    audio.addEventListener("seeked", onSettled);
    audio.addEventListener("timeupdate", onSettled);
    audio.addEventListener("error", finish, { once: true });
  });
}

function syncStemTimes(engine: LiveStemEngine, nextTime: number, force = false) {
  Object.values(engine.stems).forEach((channel) => {
    const safeTime = clampSeekTime(channel.audio, nextTime);
    if (force || Math.abs(channel.audio.currentTime - safeTime) > 0.05) {
      seekAudioElement(channel.audio, safeTime);
    }
  });
}

function pauseStemEngine(engine: LiveStemEngine) {
  Object.values(engine.stems).forEach((channel) => channel.audio.pause());
}

async function playStemEngine(engine: LiveStemEngine, nextTime: number) {
  syncStemTimes(engine, nextTime);
  if (engine.context.state === "suspended") {
    await engine.context.resume();
  }

  await Promise.all(
    Object.values(engine.stems).map((channel) => waitForAudioSeek(channel.audio, nextTime)),
  );
  await Promise.all(Object.values(engine.stems).map((channel) => channel.audio.play()));
}

async function createLiveStemEngine(
  stemUrls: Record<string, string>,
) {
  const entries = Object.entries(stemUrls);
  if (entries.length === 0) {
    throw new Error("The backend analysis did not return any playable stems.");
  }

  const context = new AudioContext();
  const masterGain = context.createGain();
  masterGain.gain.value = 0.8;
  masterGain.connect(context.destination);

  const masterChain = createEffectChain(
    context,
    masterGain,
    createImpulseResponse(context, DEFAULT_REVERB_DECAY),
  );

  const stems: Record<string, StemChannel> = {};
  for (const [stemName, relativeUrl] of entries) {
    const audio = new Audio(new URL(relativeUrl, BACKEND_URL).toString());
    audio.crossOrigin = "anonymous";
    audio.preload = "auto";
    await waitForMediaReady(audio);

    const source = context.createMediaElementSource(audio);
    const chain = createEffectChain(
      context,
      masterChain.input,
      createImpulseResponse(context, DEFAULT_REVERB_DECAY),
    );
    source.connect(chain.input);

    stems[stemName] = {
      name: stemName,
      audio,
      source,
      chain,
    };
  }

  await context.suspend();
  const clock = stems[entries[0][0]].audio;

  return {
    context,
    masterGain,
    masterChain,
    stems,
    clock,
    dispose() {
      pauseStemEngine(this);
      Object.values(this.stems).forEach((channel) => {
        channel.source.disconnect();
        channel.chain.lfo.stop();
        channel.chain.lfo.disconnect();
        channel.chain.lfoDepth.disconnect();
        channel.chain.input.disconnect();
        channel.chain.bass.disconnect();
        channel.chain.eqFilters.forEach((filter) => filter.disconnect());
        channel.chain.convolver.disconnect();
        channel.chain.dryGain.disconnect();
        channel.chain.wetGain.disconnect();
        channel.chain.panner.disconnect();
        channel.chain.outputGain.disconnect();
        channel.audio.src = "";
      });
      this.masterChain.lfo.stop();
      this.masterChain.lfo.disconnect();
      this.masterChain.lfoDepth.disconnect();
      this.masterChain.input.disconnect();
      this.masterChain.bass.disconnect();
      this.masterChain.eqFilters.forEach((filter) => filter.disconnect());
      this.masterChain.convolver.disconnect();
      this.masterChain.dryGain.disconnect();
      this.masterChain.wetGain.disconnect();
      this.masterChain.panner.disconnect();
      this.masterChain.outputGain.disconnect();
      this.masterGain.disconnect();
      void this.context.close();
    },
  };
}

function applyAllLiveSettingsToEngine(
  engine: LiveStemEngine,
  settingsByStem: Record<string, StemUiSettings>,
) {
  applySettingsToGraph(engine.context, engine.masterChain, engine.stems, settingsByStem);
}

function setPlaybackPosition(
  currentTimeRef: { current: number },
  setCurrentTime: (value: number) => void,
  nextTime: number,
) {
  const safeTime = Math.max(0, nextTime);
  currentTimeRef.current = safeTime;
  setCurrentTime(safeTime);
}

async function fetchDecodedStemBuffers(
  engine: LiveStemEngine,
): Promise<Record<string, AudioBuffer>> {
  const decodeContext = new AudioContext();

  try {
    const decodedEntries = await Promise.all(
      Object.entries(engine.stems).map(async ([stemName, channel]) => {
        const sourceUrl = channel.audio.currentSrc || channel.audio.src;
        const response = await fetch(sourceUrl);
        if (!response.ok) {
          throw new Error(`Could not fetch the ${stemName} layer for export.`);
        }

        const arrayBuffer = await response.arrayBuffer();
        const decoded = await decodeContext.decodeAudioData(arrayBuffer.slice(0));
        return [stemName, decoded] as const;
      }),
    );

    return Object.fromEntries(decodedEntries);
  } finally {
    void decodeContext.close();
  }
}

function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const channelCount = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const frameCount = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = channelCount * bytesPerSample;
  const dataSize = frameCount * blockAlign;
  const bufferView = new ArrayBuffer(44 + dataSize);
  const view = new DataView(bufferView);

  const writeString = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bytesPerSample * 8, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);

  let writeOffset = 44;
  const left = buffer.getChannelData(0);
  const right = channelCount > 1 ? buffer.getChannelData(1) : left;

  for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
    const leftSample = Math.max(-1, Math.min(1, left[frameIndex] ?? 0));
    view.setInt16(
      writeOffset,
      leftSample < 0 ? leftSample * 0x8000 : leftSample * 0x7fff,
      true,
    );
    writeOffset += 2;

    if (channelCount > 1) {
      const rightSample = Math.max(-1, Math.min(1, right[frameIndex] ?? 0));
      view.setInt16(
        writeOffset,
        rightSample < 0 ? rightSample * 0x8000 : rightSample * 0x7fff,
        true,
      );
      writeOffset += 2;
    }
  }

  return new Blob([bufferView], { type: "audio/wav" });
}

async function renderFrontendLiveMixBlob(
  engine: LiveStemEngine,
  settingsByStem: Record<string, StemUiSettings>,
  outputVolumePercent: number,
) {
  const decodedStems = await fetchDecodedStemBuffers(engine);
  const stemBuffers = Object.values(decodedStems);
  if (stemBuffers.length === 0) {
    throw new Error("There are no live layers available to export yet.");
  }

  const sampleRate = stemBuffers[0].sampleRate;
  const frameCount = Math.max(...stemBuffers.map((buffer) => buffer.length));
  const offline = new OfflineAudioContext(2, frameCount, sampleRate);

  const masterGain = offline.createGain();
  masterGain.gain.value = outputVolumePercent / 100;
  masterGain.connect(offline.destination);

  const masterChain = createEffectChain(
    offline,
    masterGain,
    createImpulseResponse(offline, DEFAULT_REVERB_DECAY),
  );

  const stemHosts: Record<string, StemChainHost> = {};
  for (const [stemName, decodedBuffer] of Object.entries(decodedStems)) {
    const source = offline.createBufferSource();
    source.buffer = decodedBuffer;

    const chain = createEffectChain(
      offline,
      masterChain.input,
      createImpulseResponse(offline, DEFAULT_REVERB_DECAY),
    );

    source.connect(chain.input);
    source.start(0);
    stemHosts[stemName] = { chain };
  }

  applySettingsToGraph(offline, masterChain, stemHosts, settingsByStem);
  const renderedBuffer = await offline.startRendering();
  return audioBufferToWavBlob(renderedBuffer);
}

async function prepareAnalyzedSession(
  payload: AnalyzeUploadResponse,
  cacheKey: string,
  volume: number,
) {
  const nextStemOptions =
    payload.stem_options?.length
      ? payload.stem_options
      : [{ value: "full_mix", label: "Full Mix" }];
  const cachedSettings = loadCachedStemSettings(cacheKey);
  const normalizedSettings = normalizeStemSettings(nextStemOptions, cachedSettings);

  const liveEngine = await createLiveStemEngine(payload.stem_urls ?? {});
  liveEngine.masterGain.gain.value = volume / 100;
  applyAllLiveSettingsToEngine(liveEngine, normalizedSettings);

  return {
    nextStemOptions,
    normalizedSettings,
    liveEngine,
  };
}

export function AudioEditorShell() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const liveEngineRef = useRef<LiveStemEngine | null>(null);
  const isLoadingProfileRef = useRef(false);
  const waveformPanelRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingRef = useRef(false);
  const scrubReleaseTimeoutRef = useRef<number | null>(null);
  const currentTimeRef = useRef(0);
  const demoBootstrappedRef = useRef(false);
  const userProjectStartedRef = useRef(false);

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
  const [stemOptions, setStemOptions] = useState<StemOption[]>([
    { value: "full_mix", label: "Full Mix" },
  ]);
  const [selectedStem, setSelectedStem] = useState("full_mix");
  const [stemSettingsByTarget, setStemSettingsByTarget] = useState<Record<string, StemUiSettings>>(
    {
      full_mix: createDefaultStemUiSettings(),
    },
  );
  const [timelineStart, setTimelineStart] = useState(0);
  const [timelineEnd, setTimelineEnd] = useState(12);
  const [timelineFilters, setTimelineFilters] = useState<TimelineFilter[]>([]);
  const [selectedTimelineId, setSelectedTimelineId] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [liveReady, setLiveReady] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [bassGain, setBassGain] = useState(createDefaultStemUiSettings().bassGain);
  const [bassCutoff, setBassCutoff] = useState(createDefaultStemUiSettings().bassCutoff);
  const [reverbMix, setReverbMix] = useState(createDefaultStemUiSettings().reverbMix);
  const [reverbDecay, setReverbDecay] = useState(createDefaultStemUiSettings().reverbDecay);
  const [eightDSpeed, setEightDSpeed] = useState(createDefaultStemUiSettings().eightDSpeed);
  const [eightDDepth, setEightDDepth] = useState(createDefaultStemUiSettings().eightDDepth);
  const [eqGains, setEqGains] = useState<number[]>(createDefaultStemUiSettings().eqGains);
  const [statusText, setStatusText] = useState(
    "Upload a track, wait a moment while its layers are prepared, then shape vocals, drums, bass, or the full mix live while the song keeps playing.",
  );
  const [processingError, setProcessingError] = useState<string | null>(null);
  const eqDragIndexRef = useRef<number | null>(null);

  const waveformBars = useMemo(() => createWaveformBars(), []);
  const eightDCurve = useMemo(
    () => createEightDCurve(eightDSpeed, eightDDepth),
    [eightDDepth, eightDSpeed],
  );
  const selectedTimelineFilter =
    timelineFilters.find((region) => region.id === selectedTimelineId) ?? null;
  const liveControlsDisabled = isAnalyzing || !liveReady;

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

      if (liveEngineRef.current) {
        liveEngineRef.current.dispose();
        liveEngineRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume / 100;
    }
    if (liveEngineRef.current) {
      liveEngineRef.current.masterGain.gain.value = volume / 100;
    }
  }, []);

  useEffect(() => {
    const currentSettings =
      stemSettingsByTarget[selectedStem] ?? createDefaultStemUiSettings();
    isLoadingProfileRef.current = true;
    applyUiSettings(currentSettings, {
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
  }, [selectedStem]);

  useEffect(() => {
    if (isLoadingProfileRef.current) {
      return;
    }

    setStemSettingsByTarget((current) => ({
      ...current,
      [selectedStem]: {
        bassGain,
        bassCutoff,
        eqGains: [...eqGains],
        reverbMix,
        reverbDecay,
        eightDSpeed,
        eightDDepth,
      },
    }));
  }, [
    bassCutoff,
    bassGain,
    eightDDepth,
    eightDSpeed,
    eqGains,
    reverbDecay,
    reverbMix,
    selectedStem,
  ]);

  useEffect(() => {
    if (!projectCacheKey || typeof window === "undefined") {
      return;
    }

    window.localStorage.setItem(projectCacheKey, JSON.stringify(stemSettingsByTarget));
  }, [projectCacheKey, stemSettingsByTarget]);

  useEffect(() => {
    const engine = liveEngineRef.current;
    if (!engine) {
      return;
    }

    applyAllLiveSettingsToEngine(engine, stemSettingsByTarget);
  }, [stemSettingsByTarget]);

  useEffect(() => {
    if (!sessionId) {
      return;
    }

      setStatusText(
        `Live profiles are cached in this browser for ${fileName}. ${selectedStem.replace(
          "_",
          " ",
        )} now has its own settings and the other layers keep theirs.`,
      );
  }, [selectedStem, sessionId, fileName]);

  useEffect(() => {
    if (demoBootstrappedRef.current || userProjectStartedRef.current) {
      return;
    }

    let cancelled = false;

    const loadDemoSession = async () => {
      try {
        const response = await fetch(`${BACKEND_URL}/api/v1/audio/demo-session`);
        if (!response.ok) {
          return;
        }

        const payload = (await response.json()) as AnalyzeUploadResponse;
        if (
          cancelled ||
          userProjectStartedRef.current ||
          !payload.session_id ||
          !payload.source_audio_url
        ) {
          return;
        }

        const { nextStemOptions, normalizedSettings, liveEngine } = await prepareAnalyzedSession(
          payload,
          DEMO_PROJECT_CACHE_KEY,
          volume,
        );

        if (cancelled || userProjectStartedRef.current) {
          liveEngine.dispose();
          return;
        }

        demoBootstrappedRef.current = true;
        setProjectCacheKey(DEMO_PROJECT_CACHE_KEY);
        setSessionId(payload.session_id);
        setOriginalUrl(new URL(payload.source_audio_url, BACKEND_URL).toString());
        setFileName(payload.source_name || "Audio Morph Demo Track");
        setPlaybackMode("original");
        setStemOptions(nextStemOptions);
        setSelectedStem("full_mix");
        setStemSettingsByTarget(normalizedSettings);
        applyUiSettings(normalizedSettings.full_mix ?? createDefaultStemUiSettings(), {
          setBassGain,
          setBassCutoff,
          setEqGains,
          setReverbMix,
          setReverbDecay,
          setEightDSpeed,
          setEightDDepth,
        });
        liveEngineRef.current = liveEngine;
        setLiveReady(true);
        setProcessingError(null);
        setStatusText(
          "A demo track is loaded so you can try the filters immediately. Upload your own track anytime.",
        );
      } catch {
        // Keep the empty state if the demo session is unavailable.
      }
    };

    void loadDemoSession();

    return () => {
      cancelled = true;
    };
  }, []);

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

      if (playbackMode === "original" && audioRef.current) {
        setPlaybackPosition(currentTimeRef, setCurrentTime, audioRef.current.currentTime || 0);
        if (audioRef.current.ended) {
          setIsPlaying(false);
        }
      } else if (playbackMode === "live_stems" && liveEngineRef.current) {
        setPlaybackPosition(
          currentTimeRef,
          setCurrentTime,
          liveEngineRef.current.clock.currentTime || 0,
        );
        if (liveEngineRef.current.clock.ended) {
          setIsPlaying(false);
        }
      }
      frameId = window.requestAnimationFrame(tick);
    };

    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [isPlaying, playbackMode]);

  function triggerUpload() {
    fileInputRef.current?.click();
  }

  function pauseCurrentMode() {
    if (playbackMode === "original") {
      audioRef.current?.pause();
    } else if (liveEngineRef.current) {
      pauseStemEngine(liveEngineRef.current);
    }
    setIsPlaying(false);
  }

  function resetControls() {
    const defaults = createDefaultStemUiSettings();
    setStemSettingsByTarget((current) => ({
      ...current,
      [selectedStem]: defaults,
    }));
    applyUiSettings(defaults, {
      setBassGain,
      setBassCutoff,
      setEqGains,
      setReverbMix,
      setReverbDecay,
      setEightDSpeed,
      setEightDDepth,
    });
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
  }

  async function onSongSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    userProjectStartedRef.current = true;
    pauseCurrentMode();
    if (liveEngineRef.current) {
      liveEngineRef.current.dispose();
      liveEngineRef.current = null;
    }

    const cacheKey = createBrowserCacheKey(file);
    setProjectCacheKey(cacheKey);
    setLiveReady(false);
    setOriginalUrl((current) => {
      if (current) {
        URL.revokeObjectURL(current);
      }
      return URL.createObjectURL(file);
    });
    setPlaybackMode("original");
    setFileName(file.name);
    currentTimeRef.current = 0;
    setCurrentTime(0);
    setDuration(0);
    setSessionId(null);
    setStemOptions([{ value: "full_mix", label: "Full Mix" }]);
    setSelectedStem("full_mix");
    setStemSettingsByTarget({ full_mix: createDefaultStemUiSettings() });
    setTimelineStart(0);
    setTimelineEnd(12);
    setTimelineFilters([]);
    setSelectedTimelineId(null);
    setIsAnalyzing(true);
    setProcessingError(null);
    setStatusText(
      "Track loaded. Preparing editable layers for vocals, drums, bass, and the rest of the mix.",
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
        throw new Error(payload?.error ?? payload?.detail ?? "Track preparation failed.");
      }

      const payload = (await response.json()) as AnalyzeUploadResponse;
      const { nextStemOptions, normalizedSettings, liveEngine } = await prepareAnalyzedSession(
        payload,
        cacheKey,
        volume,
      );

      setSessionId(payload.session_id);
      setStemOptions(nextStemOptions);
      setStemSettingsByTarget(normalizedSettings);
      applyUiSettings(normalizedSettings.full_mix ?? createDefaultStemUiSettings(), {
        setBassGain,
        setBassCutoff,
        setEqGains,
        setReverbMix,
        setReverbDecay,
        setEightDSpeed,
        setEightDDepth,
      });

      liveEngineRef.current = liveEngine;
      setLiveReady(true);
      setPlaybackMode("live_stems");
      setStatusText(
        "Layers are ready. Each one keeps its own sound settings, so you can tune vocals, switch to drums, and come back without losing anything.",
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unexpected backend analysis error.";
      setProcessingError(message);
      setStatusText("Could not prepare the track layers.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function analyzeSourceLink() {
    if (!sourceLink.trim()) {
      setProcessingError("Paste a YouTube video link or a Spotify track link first.");
      return;
    }

    userProjectStartedRef.current = true;
    pauseCurrentMode();
    if (liveEngineRef.current) {
      liveEngineRef.current.dispose();
      liveEngineRef.current = null;
    }

    const normalizedLabel = sourceLink.includes("spotify.com")
      ? "Spotify track"
      : "Linked track";

    setLiveReady(false);
    setOriginalUrl((current) => {
      if (current) {
        URL.revokeObjectURL(current);
      }
      return null;
    });
    setPlaybackMode("original");
    setFileName(normalizedLabel);
    currentTimeRef.current = 0;
    setCurrentTime(0);
    setDuration(0);
    setSessionId(null);
    setStemOptions([{ value: "full_mix", label: "Full Mix" }]);
    setSelectedStem("full_mix");
    setStemSettingsByTarget({ full_mix: createDefaultStemUiSettings() });
    setTimelineStart(0);
    setTimelineEnd(12);
    setTimelineFilters([]);
    setSelectedTimelineId(null);
    setIsAnalyzing(true);
    setProcessingError(null);
    setStatusText("Fetching the source track so it can start playing.");

    try {
      const formData = new FormData();
      formData.append("source_url", sourceLink.trim());
      const response = await fetch(`${BACKEND_URL}/api/v1/audio/download-link`, {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string; detail?: string }
          | null;
        throw new Error(payload?.error ?? payload?.detail ?? "Link import failed.");
      }

      const payload = (await response.json()) as AnalyzeUploadResponse;
      const cacheKey = `audio-morph-link-settings:${sourceLink.trim()}`;

      setProjectCacheKey(cacheKey);
      setSessionId(payload.session_id);
      setStemOptions([{ value: "full_mix", label: "Full Mix" }]);
      setStemSettingsByTarget({ full_mix: createDefaultStemUiSettings() });
      applyUiSettings(createDefaultStemUiSettings(), {
        setBassGain,
        setBassCutoff,
        setEqGains,
        setReverbMix,
        setReverbDecay,
        setEightDSpeed,
        setEightDDepth,
      });
      setOriginalUrl(
        payload.source_audio_url ? new URL(payload.source_audio_url, BACKEND_URL).toString() : null,
      );
      setFileName(payload.source_name || normalizedLabel);
      setPlaybackMode("original");
      setStatusText(
        "The source track was downloaded. Loading it into the player while editable layers are prepared in the background.",
      );
      void analyzePreparedLinkSession(payload.session_id, cacheKey);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected link import error.";
      setProcessingError(message);
      setStatusText("Could not import that link.");
    }
  }

  async function analyzePreparedLinkSession(sessionIdToAnalyze: string, cacheKey: string) {
    try {
      const formData = new FormData();
      formData.append("session_id", sessionIdToAnalyze);
      const response = await fetch(`${BACKEND_URL}/api/v1/audio/analyze-session`, {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string; detail?: string }
          | null;
        throw new Error(payload?.error ?? payload?.detail ?? "Layer analysis failed.");
      }

      const payload = (await response.json()) as AnalyzeUploadResponse;
      const { nextStemOptions, normalizedSettings, liveEngine } = await prepareAnalyzedSession(
        payload,
        cacheKey,
        volume,
      );

      setStemOptions(nextStemOptions);
      setStemSettingsByTarget(normalizedSettings);

      liveEngineRef.current = liveEngine;
      setLiveReady(true);
      setStatusText(
        "Layers are ready. You can keep listening to the original or switch to Live Mix whenever you want.",
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unexpected layer analysis error.";
      setProcessingError(message);
      setStatusText("The original track is ready, but the editable layers could not be prepared.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function togglePlayback() {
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
          const message =
            error instanceof Error ? error.message : "The track is still loading.";
          setProcessingError(message);
          setStatusText("The original track is still getting ready to play.");
        }
        return;
      }

      audio.pause();
      setIsPlaying(false);
      return;
    }

    const engine = liveEngineRef.current;
    if (!engine || !liveReady) {
      return;
    }

    if (engine.clock.paused) {
      try {
        await playStemEngine(engine, currentTimeRef.current);
        setIsPlaying(true);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "The live mix is not ready to play yet.";
        setProcessingError(message);
        setStatusText("The live mix is still getting ready. Try again in a moment.");
      }
      return;
    }

    pauseStemEngine(engine);
    setIsPlaying(false);
  }

  function onSeek(nextValue: number) {
    const safeTime = Math.max(0, nextValue);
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

    scrubReleaseTimeoutRef.current = window.setTimeout(() => {
      isScrubbingRef.current = false;
      scrubReleaseTimeoutRef.current = null;
    }, 180);
  }

  function onWaveformSeek(event: ReactMouseEvent<HTMLDivElement>) {
    const panel = waveformPanelRef.current;
    if (!panel || duration <= 0) {
      return;
    }

    const rect = panel.getBoundingClientRect();
    const progress = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    onSeek(progress * duration);
  }

  function onVolumeChange(nextValue: number) {
    setVolume(nextValue);
  }

  function updateEqBand(index: number, nextValue: number) {
    setEqGains((current) =>
      current.map((gain, gainIndex) => (gainIndex === index ? nextValue : gain)),
    );
  }

  function startEqDrag(index: number, event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    eqDragIndexRef.current = index;
    element.setPointerCapture(event.pointerId);
    updateEqBand(index, pointerEventToEqGain(event, element));
  }

  function moveEqDrag(index: number, event: ReactPointerEvent<HTMLButtonElement>) {
    if (eqDragIndexRef.current !== index) {
      return;
    }

    updateEqBand(index, pointerEventToEqGain(event, event.currentTarget));
  }

  function endEqDrag(index: number, event: ReactPointerEvent<HTMLButtonElement>) {
    if (eqDragIndexRef.current !== index) {
      return;
    }

    eqDragIndexRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function addTimelineFilter() {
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
      `Saved a ${selectedStem.replace("_", " ")} region preset from ${formatTime(
        timelineStart,
      )} to ${formatTime(safeEnd)}. Click it later to recall those live settings.`,
    );
  }

  function removeTimelineFilter(regionId: string) {
    setTimelineFilters((current) => current.filter((region) => region.id !== regionId));
    if (selectedTimelineId === regionId) {
      setSelectedTimelineId(null);
    }
  }

  function loadTimelineFilter(region: TimelineFilter) {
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
    applyUiSettings(loadedSettings, {
      setBassGain,
      setBassCutoff,
      setEqGains,
      setReverbMix,
      setReverbDecay,
      setEightDSpeed,
      setEightDDepth,
    });
    setStatusText(
      `Loaded ${region.target_stem.replace("_", " ")} region settings into the live controls.`,
    );
  }

  function switchPlaybackMode(nextMode: "original" | "live_stems") {
    if (nextMode === playbackMode) {
      return;
    }

    pauseCurrentMode();
    if (nextMode === "original" && audioRef.current) {
      seekAudioElement(audioRef.current, currentTimeRef.current);
    }
    if (nextMode === "live_stems" && liveEngineRef.current) {
      syncStemTimes(liveEngineRef.current, currentTimeRef.current, true);
    }
    setPlaybackMode(nextMode);
  }

  async function exportMp3() {
    if (!sessionId) {
      setProcessingError("Upload a track and wait for the layers to finish loading first.");
      return;
    }

    setIsExporting(true);
    setProcessingError(null);
    setStatusText("Preparing your MP3 export...");

    try {
      const baseName = fileName.replace(/\.[^/.]+$/, "") || "audio-morph-export";
      let response: globalThis.Response;

      if (liveReady && liveEngineRef.current) {
        setStatusText("Rendering the current live mix from the browser for export...");
        const wavBlob = await renderFrontendLiveMixBlob(
          liveEngineRef.current,
          stemSettingsByTarget,
          volume,
        );
        const formData = new FormData();
        formData.append("audio_file", wavBlob, `${baseName}.wav`);
        formData.append("base_name", baseName);
        response = await fetch(`${BACKEND_URL}/api/v1/audio/transcode-mp3`, {
          method: "POST",
          body: formData,
        });
      } else {
        const formData = new FormData();
        formData.append("session_id", sessionId);
        formData.append("stem_settings", JSON.stringify(stemSettingsByTarget));
        response = await fetch(`${BACKEND_URL}/api/v1/audio/export-mp3`, {
          method: "POST",
          body: formData,
        });
      }

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string; detail?: string }
          | null;
        throw new Error(payload?.detail ?? payload?.error ?? "MP3 export failed.");
      }

      const blob = await response.blob();
      const exportFormat = response.headers.get("X-Export-Format") ?? "mp3";
      const exportSource = response.headers.get("X-Export-Source") ?? "backend-render";
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = downloadUrl;
      anchor.download = `${baseName}.${exportFormat}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(downloadUrl);
      setStatusText(
        exportFormat === "mp3"
          ? exportSource === "frontend-live-mix"
            ? "Your current live mix was exported as MP3."
            : "Your MP3 export is ready."
          : exportSource === "frontend-live-mix"
            ? "ffmpeg was not available, so the current live mix was exported as WAV."
            : "ffmpeg was not available, so the track was exported as WAV.",
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected MP3 export error.";
      setProcessingError(message);
      setStatusText("Could not export MP3.");
    } finally {
      setIsExporting(false);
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
                    Audio Morph
                  </p>
                  <h1 className="mt-2 text-4xl font-semibold tracking-tight text-ink">
                    Shape A Song While It Plays
                  </h1>
                  <p className="mt-3 max-w-2xl text-base leading-7 text-slate-500">
                    Upload a track, wait for its layers to load, then switch between vocals,
                    drums, bass, synth, or the full mix and adjust each one live without stopping
                    playback.
                  </p>
                </div>

                <div className="flex w-full max-w-[520px] flex-col gap-3">
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={triggerUpload}
                      className="inline-flex items-center gap-3 rounded-2xl bg-lilac-600 px-5 py-4 text-base font-medium text-white transition hover:bg-lilac-700"
                    >
                      <Upload className="h-5 w-5" />
                      Upload Track
                    </button>
                    <button
                      type="button"
                      onClick={exportMp3}
                      disabled={!sessionId || isAnalyzing || isExporting}
                      className="inline-flex items-center gap-3 rounded-2xl border border-lilac-200 bg-white px-5 py-4 text-base font-medium text-lilac-700 transition hover:bg-lilac-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <AudioLines className="h-5 w-5" />
                      {isExporting ? "Exporting..." : "Export MP3"}
                    </button>
                  </div>
                  <div className="flex gap-3">
                    <input
                      type="url"
                      value={sourceLink}
                      onChange={(event) => setSourceLink(event.target.value)}
                      placeholder="Paste a YouTube video or Spotify track link"
                      className="min-w-0 flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-700 outline-none transition focus:border-lilac-400"
                    />
                    <button
                      type="button"
                      onClick={analyzeSourceLink}
                      disabled={isAnalyzing}
                      className="inline-flex items-center justify-center rounded-2xl border border-slate-200 bg-white px-5 py-3 text-base font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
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

            <section className="rounded-[26px] border border-slate-200/70 bg-white/80 p-6 shadow-soft">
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
                    onClick={togglePlayback}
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
                  onClick={() => switchPlaybackMode("original")}
                  disabled={!originalUrl}
                  className={clsx(
                    "rounded-2xl border px-4 py-3 text-sm font-medium transition",
                    playbackMode === "original"
                      ? "border-lilac-300 bg-lilac-50 text-lilac-700"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50",
                  )}
                >
                  Original
                </button>
                <button
                  type="button"
                  onClick={() => switchPlaybackMode("live_stems")}
                  disabled={!liveReady}
                  className={clsx(
                    "rounded-2xl border px-4 py-3 text-sm font-medium transition",
                    playbackMode === "live_stems"
                      ? "border-lilac-300 bg-lilac-50 text-lilac-700"
                      : "border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50",
                  )}
                >
                  Live Mix
                </button>
              </div>

              <div className="mt-6 rounded-[24px] border border-slate-200/80 bg-slate-50/70 p-5">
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
                              loadTimelineFilter(region);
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
                  Preparing layers. The first upload can take a little longer while everything is
                  being set up.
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
                        Timeline Presets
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
                    <div className="mt-4 rounded-2xl bg-slate-50 px-4 py-4 text-sm leading-7 text-slate-600">
                      <div>
                        Selected:{" "}
                        <strong>{selectedTimelineFilter.target_stem.replace("_", " ")}</strong>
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
          </section>

          <section className="space-y-6">
            <section className="rounded-[26px] border border-slate-200/70 bg-white/80 p-6 shadow-soft">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm uppercase tracking-[0.2em] text-slate-400">Bass Boost</p>
                  <h3 className="mt-2 text-3xl font-semibold text-ink">Live Low Shelf</h3>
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
                    <span>Edit Layer</span>
                    <span>{selectedStem.replace("_", " ")}</span>
                  </div>
                  <select
                    className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-700 outline-none transition focus:border-lilac-400"
                    value={selectedStem}
                    onChange={(event) => setSelectedStem(event.target.value)}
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
                    disabled={liveControlsDisabled}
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
                    disabled={liveControlsDisabled}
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
                  <h3 className="mt-1 text-3xl font-semibold text-ink">Live Motion</h3>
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
                    disabled={liveControlsDisabled}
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
                    disabled={liveControlsDisabled}
                  />
                  <p className="mt-3 text-sm leading-6 text-slate-500">
                    Add left-right motion to the selected layer while the track continues to play.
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
                  <h3 className="mt-1 text-3xl font-semibold text-ink">Live Space</h3>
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
                    disabled={liveControlsDisabled}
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
                    disabled={liveControlsDisabled}
                  />
                  <p className="mt-3 text-sm leading-6 text-slate-500">
                    Add space and tail to the selected layer without interrupting playback.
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
                  <h3 className="mt-1 text-3xl font-semibold text-ink">Live 7-Band EQ</h3>
                </div>
              </div>

              <div className="mt-8 grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-4 xl:grid-cols-7">
                {EQ_BANDS.map((band, index) => (
                  <div key={band} className={styles.eqColumn}>
                    <span className={clsx(styles.eqValue, "text-base font-medium text-slate-600")}>
                      {eqGains[index] > 0 ? `+${eqGains[index]}` : eqGains[index]} dB
                    </span>
                    <button
                      type="button"
                      className={styles.eqFader}
                      onPointerDown={(event) => startEqDrag(index, event)}
                      onPointerMove={(event) => moveEqDrag(index, event)}
                      onPointerUp={(event) => endEqDrag(index, event)}
                      onPointerCancel={(event) => endEqDrag(index, event)}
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
                        "text-sm uppercase tracking-[0.14em] text-slate-400",
                      )}
                    >
                      {band >= 1000 ? `${band / 1000}kHz` : `${band}Hz`}
                    </span>
                  </div>
                ))}
              </div>

              <div className="mt-8 rounded-2xl bg-slate-50 px-4 py-4 text-sm leading-7 text-slate-600">
                {liveReady
                  ? `You are editing ${selectedStem.replace("_", " ")}. Its settings stay saved while the track keeps playing.`
                  : "Upload a track and wait for the editable layers to finish loading."}
              </div>
            </section>
          </section>
        </div>

        <audio
          ref={audioRef}
          src={originalUrl ?? undefined}
          preload="auto"
          onLoadedMetadata={(event) => {
            const nextDuration = event.currentTarget.duration || 0;
            setDuration(nextDuration);
            currentTimeRef.current = 0;
            setCurrentTime(0);
            setTimelineStart(0);
            setTimelineEnd(Math.min(nextDuration || 12, 12));
          }}
          onCanPlay={() => {
            setIsOriginalReady(true);
            if (!liveReady) {
              setStatusText(
                "The original track is ready. Editable layers are still being prepared in the background.",
              );
            }
          }}
          onTimeUpdate={(event) => {
            if (playbackMode === "original") {
              setPlaybackPosition(
                currentTimeRef,
                setCurrentTime,
                event.currentTarget.currentTime,
              );
            }
          }}
          onEnded={() => setIsPlaying(false)}
          className="hidden"
        />
      </div>
    </main>
  );
}
