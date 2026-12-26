import { Mixer } from "./mixer.mjs";
import { EffectsChain } from "./effects.mjs";
import { encodeWav } from "./wav.mjs";
import { dbToGain, gainToDb, peak, rms, clamp } from "./util.mjs";
export class OfflineRenderer {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.mixer = new Mixer(sampleRate);
    this.effects = new EffectsChain(sampleRate);
    this.tracks = [];
  }
  addTrack(name, engine, channelOpts = {}) {
    const channel = this.mixer.addChannel({ name, ...channelOpts });
    const track = { name, engine, channel, events: [] };
    this.tracks.push(track);
    return track;
  }
  addEvents(trackName, events) {
    const track = this.tracks.find((t) => t.name === trackName);
    if (!track) throw new Error(`unknown track: ${trackName}`);
    track.events.push(...events);
    track.events.sort((a, b) => a.time - b.time);
    return track;
  }
  renderMixdown(seconds, opts = {}) {
    const frames = Math.round(seconds * this.sampleRate);
    const blockSize = opts.blockSize ?? 512;
    const trackStates = this.tracks.map((track) => ({
      track,
      eventIndex: 0,
      events: expandEvents(track.events),
    }));
    const mixL = new Float32Array(frames);
    const mixR = new Float32Array(frames);
    for (let pos = 0; pos < frames; pos += blockSize) {
      const currentBlock = Math.min(blockSize, frames - pos);
      const blockEndTime = (pos + currentBlock) / this.sampleRate;
      const channelBlocks = [];
      for (const state of trackStates) {
        while (state.eventIndex < state.events.length && state.events[state.eventIndex].time < blockEndTime) {
          dispatchEvent(state.track.engine, state.events[state.eventIndex++]);
        }
        channelBlocks.push(renderEngineDry(state.track.engine, currentBlock));
      }
      const mixed = this.mixer.mixBlocks(channelBlocks, pos / this.sampleRate);
      const delayBlock = this.effects.delaySend;
      const reverbBlock = this.effects.reverbSend;
      delayBlock.beginBlock(currentBlock);
      reverbBlock.beginBlock(currentBlock);
      delayBlock.send(mixed.sends.delay.left, mixed.sends.delay.right, 1);
      reverbBlock.send(mixed.sends.reverb.left, mixed.sends.reverb.right, 1);
      const blockL = Float32Array.from(mixed.left);
      const blockR = Float32Array.from(mixed.right);
      delayBlock.renderReturn(blockL, blockR);
      reverbBlock.renderReturn(blockL, blockR);
      for (let i = 0; i < currentBlock; i++) {
        mixL[pos + i] = this.mixer.limit(blockL[i]);
        mixR[pos + i] = this.mixer.limit(blockR[i]);
      }
    }
    let result = { left: mixL, right: mixR, sampleRate: this.sampleRate };
    if (opts.normalizeDb !== undefined && opts.normalizeDb !== null) {
      const normalized = this.mixer.normalizeMix(mixL, mixR, opts.normalizeDb);
      result = { left: normalized.left, right: normalized.right, sampleRate: this.sampleRate, normalizeGainDb: normalized.gainDb };
    }
    if (opts.fadeOutSeconds) applyFadeOut(result.left, result.right, opts.fadeOutSeconds, this.sampleRate);
    if (opts.fadeInSeconds) applyFadeIn(result.left, result.right, opts.fadeInSeconds, this.sampleRate);
    result.analysis = this.mixer.analyze(result.left, result.right);
    return result;
  }
  renderStems(seconds) {
    const stems = {};
    for (const track of this.tracks) {
      const soloState = this.tracks.map((t) => t.channel.soloed);
      this.tracks.forEach((t) => {
        t.channel.soloed = t === track;
      });
      for (const t of this.tracks) t.engine.allSoundOff();
      this.effects.clear();
      stems[track.name] = this.renderMixdown(seconds);
      this.tracks.forEach((t, i) => {
        t.channel.soloed = soloState[i];
      });
    }
    return stems;
  }
  exportMixdownWav(seconds, opts = {}) {
    const rendered = this.renderMixdown(seconds, opts);
    const wav = encodeWav([rendered.left, rendered.right], this.sampleRate, {
      bitsPerSample: opts.bitsPerSample ?? 24,
      float: opts.float ?? false,
      dither: opts.dither ?? true,
    });
    return { wav, rendered };
  }
}
function expandEvents(events) {
  const expanded = [];
  for (const event of events) {
    expanded.push(event);
    if (event.type === "noteOn" && event.duration !== undefined) {
      expanded.push({ type: "noteOff", note: event.note, channel: event.channel ?? 0, time: event.time + event.duration });
    }
  }
  return expanded.sort((a, b) => a.time - b.time);
}
function dispatchEvent(engine, event) {
  if (event.type === "noteOn") engine.noteOn(event.note, event.velocity ?? 96, event.channel ?? 0);
  else if (event.type === "noteOff") engine.noteOff(event.note, event.velocity ?? 0, event.channel ?? 0);
  else if (event.type === "controlChange") engine.controlChange(event.controller, event.value, event.channel ?? 0);
  else if (event.type === "pitchBend") engine.pitchBend(event.value, event.channel ?? 0);
  else if (event.type === "sustain") engine.setSustainPedal(event.down, event.channel ?? 0);
}
function renderEngineDry(engine, frames) {
  const dryL = new Float32Array(frames);
  const dryR = new Float32Array(frames);
  for (const voice of engine.allocator.voices.slice()) {
    if (voice.isActive) voice.renderBlock(frames, dryL, dryR, 0);
  }
  engine.allocator.prune();
  for (const gv of engine.granularVoices) {
    if (gv.isActive) gv.renderBlock(frames, dryL, dryR, 0);
  }
  engine.granularVoices = engine.granularVoices.filter((g) => g.isActive);
  const gain = dbToGain(engine.masterGainDb);
  for (let i = 0; i < frames; i++) {
    dryL[i] *= gain;
    dryR[i] *= gain;
  }
  return { left: dryL, right: dryR };
}
export function applyFadeIn(left, right, seconds, sampleRate) {
  const frames = Math.min(left.length, Math.round(seconds * sampleRate));
  for (let i = 0; i < frames; i++) {
    const gain = 0.5 - 0.5 * Math.cos((Math.PI * i) / Math.max(1, frames - 1));
    left[i] *= gain;
    right[i] *= gain;
  }
}
export function applyFadeOut(left, right, seconds, sampleRate) {
  const frames = Math.min(left.length, Math.round(seconds * sampleRate));
  const start = left.length - frames;
  for (let i = 0; i < frames; i++) {
    const gain = 0.5 + 0.5 * Math.cos((Math.PI * i) / Math.max(1, frames - 1));
    left[start + i] *= gain;
    right[start + i] *= gain;
  }
}
export function bounceRegion(engine, events, startSeconds, endSeconds) {
  const shifted = events
    .filter((e) => e.time >= startSeconds && e.time < endSeconds)
    .map((e) => ({ ...e, time: e.time - startSeconds }));
  return engine.renderOffline(shifted, endSeconds - startSeconds);
}
export function measureLoudnessApprox(left, right, sampleRate) {
  const windowSamples = Math.round(sampleRate * 0.4);
  const hop = Math.round(sampleRate * 0.1);
  const blockEnergies = [];
  for (let start = 0; start + windowSamples <= left.length; start += hop) {
    let sum = 0;
    for (let i = start; i < start + windowSamples; i++) sum += left[i] * left[i] + right[i] * right[i];
    blockEnergies.push(sum / windowSamples);
  }
  if (!blockEnergies.length) return { integratedLufs: -Infinity, momentaryMaxLufs: -Infinity };
  const loudness = blockEnergies.map((e) => -0.691 + 10 * Math.log10(Math.max(1e-12, e)));
  const gated = loudness.filter((l) => l > -70);
  const meanEnergy = gated.length
    ? gated.reduce((acc, l) => acc + Math.pow(10, (l + 0.691) / 10), 0) / gated.length
    : 0;
  return {
    integratedLufs: meanEnergy > 0 ? -0.691 + 10 * Math.log10(meanEnergy) : -Infinity,
    momentaryMaxLufs: Math.max(...loudness),
    peakDb: gainToDb(Math.max(peak(left), peak(right))),
    rmsDb: gainToDb(Math.sqrt((rms(left) ** 2 + rms(right) ** 2) / 2)),
  };
}
export function trimRendered(rendered, thresholdDb = -60) {
  const threshold = dbToGain(thresholdDb);
  let start = 0;
  let end = rendered.left.length;
  while (start < end && Math.abs(rendered.left[start]) < threshold && Math.abs(rendered.right[start]) < threshold) start++;
  while (end > start && Math.abs(rendered.left[end - 1]) < threshold && Math.abs(rendered.right[end - 1]) < threshold) end--;
  return {
    left: rendered.left.slice(start, end),
    right: rendered.right.slice(start, end),
    sampleRate: rendered.sampleRate,
    trimmedStartSamples: start,
    trimmedEndSamples: rendered.left.length - end,
  };
}
export function sumRenders(renders, gainsDb = []) {
  const frames = Math.max(...renders.map((r) => r.left.length));
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  renders.forEach((rendered, idx) => {
    const gain = dbToGain(gainsDb[idx] ?? 0);
    for (let i = 0; i < rendered.left.length; i++) {
      left[i] += rendered.left[i] * gain;
      right[i] += rendered.right[i] * gain;
    }
  });
  for (let i = 0; i < frames; i++) {
    left[i] = clamp(left[i], -1, 1);
    right[i] = clamp(right[i], -1, 1);
  }
  return { left, right, sampleRate: renders[0]?.sampleRate ?? 48000 };
}
