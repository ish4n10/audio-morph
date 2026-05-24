"use client";

import { BACKEND_URL, DEFAULT_REVERB_DECAY, EQ_BANDS } from "./constants";
import { clamp, resolveStemTarget, toChainSettings } from "./settings";
import type {
  AudioGraphContext,
  EffectChain,
  LiveStemEngine,
  StemChainHost,
  StemUiSettings,
  StemChannel,
} from "./types";

export function waitForMediaReady(audio: HTMLAudioElement) {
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

export function applySettingsToGraph(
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

function clampSeekTime(audio: HTMLAudioElement, nextTime: number) {
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    return clamp(nextTime, 0, audio.duration);
  }
  return Math.max(0, nextTime);
}

export function seekAudioElement(audio: HTMLAudioElement, nextTime: number) {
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

export function waitForAudioSeek(audio: HTMLAudioElement, nextTime: number) {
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

export function syncStemTimes(engine: LiveStemEngine, nextTime: number, force = false) {
  Object.values(engine.stems).forEach((channel) => {
    const safeTime = clampSeekTime(channel.audio, nextTime);
    if (force || Math.abs(channel.audio.currentTime - safeTime) > 0.05) {
      seekAudioElement(channel.audio, safeTime);
    }
  });
}

export function pauseStemEngine(engine: LiveStemEngine) {
  Object.values(engine.stems).forEach((channel) => {
    if (!channel.audio.paused) {
      channel.audio.pause();
    }
  });
}

async function safePlayAudio(audio: HTMLAudioElement) {
  try {
    await audio.play();
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return;
    }
    throw error;
  }
}

export async function playStemEngine(engine: LiveStemEngine, nextTime: number) {
  syncStemTimes(engine, nextTime);
  if (engine.context.state === "suspended") {
    await engine.context.resume();
  }

  await Promise.all(
    Object.values(engine.stems).map((channel) => waitForAudioSeek(channel.audio, nextTime)),
  );
  await Promise.all(Object.values(engine.stems).map((channel) => safePlayAudio(channel.audio)));
}

export function resyncStemDrift(engine: LiveStemEngine, toleranceSeconds = 0.08) {
  const clockTime = engine.clock.currentTime;
  if (!Number.isFinite(clockTime) || clockTime <= 0) {
    return false;
  }

  let corrected = false;
  Object.values(engine.stems).forEach((channel) => {
    if (channel.audio === engine.clock) {
      return;
    }

    if (Math.abs(channel.audio.currentTime - clockTime) > toleranceSeconds) {
      seekAudioElement(channel.audio, clockTime);
      corrected = true;
    }
  });

  return corrected;
}

export async function createLiveStemEngine(stemUrls: Record<string, string>) {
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
