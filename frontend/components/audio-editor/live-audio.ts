"use client";

import { BACKEND_URL, DEFAULT_REVERB_DECAY, EQ_BANDS } from "./constants";
import {
  areNumberArraysEqual,
  clamp,
  createDefaultStemUiSettings,
  resolveStemTarget,
  toChainSettings,
} from "./settings";
import type {
  AudioGraphContext,
  EffectChain,
  LiveStemEngine,
  StemChainHost,
  StemUiSettings,
  StemChannel,
} from "./types";

const IMPULSE_CACHE = new WeakMap<AudioGraphContext, Map<string, AudioBuffer>>();
const LAST_CHAIN_SETTINGS = new WeakMap<EffectChain, string>();

async function fetchAndDecodeAudioBuffer(
  context: AudioContext,
  stemName: string,
  sourceUrl: string,
) {
  const response = await fetch(sourceUrl, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Could not load ${stemName} from ${sourceUrl}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  return context.decodeAudioData(arrayBuffer);
}

export function createImpulseResponse(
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

function getCachedImpulseResponse(
  context: AudioGraphContext,
  decaySeconds: number,
  channels = 2,
) {
  let contextCache = IMPULSE_CACHE.get(context);
  if (!contextCache) {
    contextCache = new Map<string, AudioBuffer>();
    IMPULSE_CACHE.set(context, contextCache);
  }

  const cacheKey = `${channels}:${context.sampleRate}:${decaySeconds.toFixed(2)}`;
  const cached = contextCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const impulse = createImpulseResponse(context, decaySeconds, channels);
  contextCache.set(cacheKey, impulse);
  return impulse;
}

function createSettingsKey(settings: ReturnType<typeof toChainSettings>) {
  return [
    settings.bassGainDb,
    settings.bassCutoffHz,
    settings.reverbMix,
    settings.reverbDecaySeconds,
    settings.eightDSpeed,
    settings.eightDDepth,
    settings.eqGains.join(","),
  ].join("|");
}

export function smoothParam(
  param: AudioParam,
  context: AudioGraphContext,
  nextValue: number,
) {
  param.cancelScheduledValues(context.currentTime);
  param.setValueAtTime(param.value, context.currentTime);
  param.linearRampToValueAtTime(nextValue, context.currentTime + 0.08);
}

export function createEffectChain(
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
  } satisfies EffectChain;
}

export function resetChain(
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

export function applyChainSettings(
  context: AudioGraphContext,
  chain: EffectChain,
  settings: ReturnType<typeof toChainSettings>,
) {
  const settingsKey = createSettingsKey(settings);
  if (LAST_CHAIN_SETTINGS.get(chain) === settingsKey) {
    return;
  }

  LAST_CHAIN_SETTINGS.set(chain, settingsKey);
  smoothParam(chain.bass.gain, context, settings.bassGainDb);
  smoothParam(chain.bass.frequency, context, settings.bassCutoffHz);
  chain.eqFilters.forEach((filter, index) => {
    smoothParam(filter.gain, context, settings.eqGains[index] ?? 0);
  });
  chain.convolver.buffer = getCachedImpulseResponse(context, settings.reverbDecaySeconds);
  smoothParam(chain.dryGain.gain, context, Math.max(0, 1 - settings.reverbMix));
  smoothParam(chain.wetGain.gain, context, settings.reverbMix);
  smoothParam(chain.lfo.frequency, context, Math.max(0.05, settings.eightDSpeed));
  smoothParam(chain.lfoDepth.gain, context, Math.min(Math.max(settings.eightDDepth, 0), 1));
}

export function applySettingsToGraph(
  context: AudioGraphContext,
  masterChain: EffectChain,
  stems: Record<string, StemChainHost>,
  settingsByStem: Record<string, StemUiSettings>,
) {
  const defaultStemSettings = createDefaultStemUiSettings();
  const desiredStemSettings: Record<string, StemUiSettings> = Object.fromEntries(
    Object.keys(stems).map((stemName) => [
      stemName,
      {
        ...defaultStemSettings,
        eqGains: [...defaultStemSettings.eqGains],
      },
    ]),
  );

  applyChainSettings(
    context,
    masterChain,
    toChainSettings(settingsByStem.full_mix ?? createDefaultStemUiSettings()),
  );

  for (const [targetStem, settings] of Object.entries(settingsByStem)) {
    if (targetStem === "full_mix") {
      continue;
    }

    const resolvedTarget = resolveStemTarget(targetStem);
    if (!resolvedTarget) {
      continue;
    }

    if (!stems[resolvedTarget]) {
      continue;
    }

    desiredStemSettings[resolvedTarget] = {
      ...settings,
      eqGains: Array.isArray(settings.eqGains)
        ? [...settings.eqGains]
        : [...defaultStemSettings.eqGains],
    };
  }

  Object.entries(stems).forEach(([stemName, channel]) => {
    applyChainSettings(
      context,
      channel.chain,
      toChainSettings(desiredStemSettings[stemName] ?? defaultStemSettings),
    );
  });
}

export function shouldApplyLiveSettings(
  previous: Record<string, StemUiSettings> | null,
  next: Record<string, StemUiSettings>,
) {
  if (!previous) {
    return true;
  }

  const previousKeys = Object.keys(previous);
  const nextKeys = Object.keys(next);
  if (previousKeys.length !== nextKeys.length) {
    return true;
  }

  for (const key of nextKeys) {
    const previousSettings = previous[key];
    const nextSettings = next[key];
    if (!previousSettings || !nextSettings) {
      return true;
    }
    if (
      previousSettings.bassGain !== nextSettings.bassGain ||
      previousSettings.bassCutoff !== nextSettings.bassCutoff ||
      previousSettings.reverbMix !== nextSettings.reverbMix ||
      previousSettings.reverbDecay !== nextSettings.reverbDecay ||
      previousSettings.eightDSpeed !== nextSettings.eightDSpeed ||
      previousSettings.eightDDepth !== nextSettings.eightDDepth ||
      !areNumberArraysEqual(previousSettings.eqGains, nextSettings.eqGains)
    ) {
      return true;
    }
  }

  return false;
}

function stopStemSources(engine: LiveStemEngine) {
  Object.values(engine.stems).forEach((channel) => {
    if (!channel.source) {
      return;
    }

    try {
      channel.source.stop();
    } catch {
      // Ignore stale stop calls.
    }

    channel.source.disconnect();
    channel.source = null;
  });
}

function createStemSource(
  context: AudioContext,
  buffer: AudioBuffer,
  destination: AudioNode,
) {
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(destination);
  return source;
}

function clampStemTime(engine: LiveStemEngine, nextTime: number) {
  return clamp(nextTime, 0, Math.max(engine.duration, 0));
}

export function getStemEngineCurrentTime(engine: LiveStemEngine) {
  if (engine.playbackState === "paused") {
    return clampStemTime(engine, engine.pausedAt);
  }

  return clampStemTime(
    engine,
    engine.startedAtTrackTime + (engine.context.currentTime - engine.startedAtContextTime),
  );
}

export function isStemEnginePaused(engine: LiveStemEngine) {
  return engine.playbackState === "paused";
}

export function hasStemEngineEnded(engine: LiveStemEngine) {
  return getStemEngineCurrentTime(engine) >= Math.max(engine.duration - 0.05, 0);
}

export function seekAudioElement(audio: HTMLAudioElement, nextTime: number) {
  const safeTime =
    Number.isFinite(audio.duration) && audio.duration > 0
      ? clamp(nextTime, 0, audio.duration)
      : Math.max(0, nextTime);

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

export function waitForAudioSeek(audio: HTMLAudioElement, nextTime: number) {
  const safeTime =
    Number.isFinite(audio.duration) && audio.duration > 0
      ? clamp(nextTime, 0, audio.duration)
      : Math.max(0, nextTime);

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

export function syncStemTimes(engine: LiveStemEngine, nextTime: number, force = false) {
  const safeTime = clampStemTime(engine, nextTime);
  if (force || Math.abs(getStemEngineCurrentTime(engine) - safeTime) > 0.03) {
    if (engine.playbackState === "playing") {
      void playStemEngine(engine, safeTime);
      return;
    }

    engine.pausedAt = safeTime;
  }
}

export function pauseStemEngine(engine: LiveStemEngine) {
  engine.pausedAt = getStemEngineCurrentTime(engine);
  engine.playbackState = "paused";
  stopStemSources(engine);
  if (engine.context.state === "running") {
    void engine.context.suspend();
  }
}

export async function playStemEngine(engine: LiveStemEngine, nextTime: number) {
  const safeTime = clampStemTime(engine, nextTime);
  stopStemSources(engine);

  if (engine.context.state === "suspended") {
    await engine.context.resume();
  }

  Object.values(engine.stems).forEach((channel) => {
    const source = createStemSource(engine.context, channel.buffer, channel.chain.input);
    channel.source = source;
    source.start(0, safeTime);
  });

  engine.startedAtContextTime = engine.context.currentTime;
  engine.startedAtTrackTime = safeTime;
  engine.pausedAt = safeTime;
  engine.playbackState = "playing";
  engine.visibilityPaused = false;
}

export function resyncStemDrift(
  _engine?: LiveStemEngine,
  _toleranceSeconds = 0.08,
) {
  return false;
}

export async function createLiveStemEngine(
  stemUrls: Record<string, string>,
  onProgress?: (message: string) => void,
) {
  const entries = Object.entries(stemUrls);
  if (entries.length === 0) {
    throw new Error("The backend analysis did not return any playable stems.");
  }

  const context = new AudioContext({ latencyHint: "playback" });
  const masterGain = context.createGain();
  masterGain.gain.value = 0.8;
  masterGain.connect(context.destination);

  const masterChain = createEffectChain(
    context,
    masterGain,
    createImpulseResponse(context, DEFAULT_REVERB_DECAY),
  );

  const stemEntries: Array<readonly [string, StemChannel]> = [];
  let maxDuration = 0;

  for (const [index, [stemName, relativeUrl]] of entries.entries()) {
    onProgress?.(`Loading editable layer ${index + 1} of ${entries.length}: ${stemName}.`);
    const url = new URL(relativeUrl, BACKEND_URL).toString();
    const buffer = await fetchAndDecodeAudioBuffer(context, stemName, url);
    const chain = createEffectChain(
      context,
      masterChain.input,
      createImpulseResponse(context, DEFAULT_REVERB_DECAY),
    );

    stemEntries.push([
      stemName,
      {
        name: stemName,
        url,
        buffer,
        source: null,
        chain,
      } satisfies StemChannel,
    ] as const);
    maxDuration = Math.max(maxDuration, buffer.duration);
  }

  const stems = Object.fromEntries(stemEntries) as Record<string, StemChannel>;

  await context.suspend();

  return {
    context,
    masterGain,
    masterChain,
    stems,
    duration: maxDuration,
    playbackState: "paused",
    pausedAt: 0,
    startedAtContextTime: 0,
    startedAtTrackTime: 0,
    visibilityPaused: false,
    dispose() {
      pauseStemEngine(this);
      Object.values(this.stems).forEach((channel) => {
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
  } satisfies LiveStemEngine;
}

export function applyAllLiveSettingsToEngine(
  engine: LiveStemEngine,
  settingsByStem: Record<string, StemUiSettings>,
) {
  applySettingsToGraph(engine.context, engine.masterChain, engine.stems, settingsByStem);
}

export function setPlaybackPosition(
  currentTimeRef: { current: number },
  setCurrentTime: (value: number) => void,
  nextTime: number,
) {
  const safeTime = Math.max(0, nextTime);
  currentTimeRef.current = safeTime;
  setCurrentTime(safeTime);
}
