"use client";

import { DEFAULT_REVERB_DECAY } from "./constants";
import {
  applySettingsToGraph,
  createEffectChain,
  createImpulseResponse,
} from "./live-audio";
import type { LiveStemEngine, StemChainHost, StemUiSettings } from "./types";

const EXPORT_STEM_BUFFER_CACHE = new WeakMap<
  LiveStemEngine,
  Promise<Record<string, AudioBuffer>>
>();

async function fetchDecodedStemBuffers(
  engine: LiveStemEngine,
): Promise<Record<string, AudioBuffer>> {
  const cached = EXPORT_STEM_BUFFER_CACHE.get(engine);
  if (cached) {
    return cached;
  }

  const loadPromise = (async () => {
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
  })();

  EXPORT_STEM_BUFFER_CACHE.set(engine, loadPromise);
  return loadPromise;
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

export async function renderFrontendLiveMixBlob(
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
