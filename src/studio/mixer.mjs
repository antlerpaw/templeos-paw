import {
  clamp, dbToGain, gainToDb, panLawGains, peakOf, rmsOf,
} from '../audio/util.mjs';
import {
  Chorus, Compressor, Limiter, SchroederReverb, SimpleDelay,
} from '../audio/effects.mjs';
import { Mixer } from '../audio/mixer.mjs';
export const SEND_BUSES = ['reverb', 'delay', 'chorus'];
export function volumePercentToDb(percent) {
  const p = clamp(percent, 0, 150) / 100;
  if (p <= 0) return -60;
  return clamp(20 * Math.log10(p), -60, 12);
}
export function dbToVolumePercent(db) {
  return Math.round(dbToGain(db) * 100);
}
export function panLabel(pan) {
  const p = clamp(pan, -1, 1);
  if (Math.abs(p) < 0.02) return 'C';
  const side = p < 0 ? 'L' : 'R';
  return `${side}${Math.round(Math.abs(p) * 100)}`;
}
export class StudioMixer {
  constructor(project, opts = {}) {
    this.project = project;
    this.sampleRate = opts.sampleRate ?? project.sampleRate;
    this.masterVolumeDb = opts.masterVolumeDb ?? project.masterVolumeDb ?? -3;
    this.useLimiter = opts.useLimiter ?? true;
    this.ceiling = clamp(opts.ceiling ?? 0.98, 0.1, 1);
    this.busSettings = {
      reverb: { gainDb: -14, pan: 0, ...(opts.reverb ?? {}) },
      delay: { gainDb: -16, pan: 0.2, ...(opts.delay ?? {}) },
      chorus: { gainDb: -18, pan: -0.15, ...(opts.chorus ?? {}) },
    };
    this.lastReport = null;
  }
  syncFromProject() {
    this.masterVolumeDb = this.project.masterVolumeDb;
    return this;
  }
  trackChannelState(track) {
    return {
      id: track.id,
      name: track.name,
      volumeDb: track.volumeDb,
      volumePercent: dbToVolumePercent(track.volumeDb),
      pan: track.pan,
      panLabel: panLabel(track.pan),
      muted: track.muted,
      solo: track.solo,
      audible: this.project.isTrackAudible(track),
      sends: { ...track.sends },
    };
  }
  channelStates() {
    return this.project.tracks.map((track) => this.trackChannelState(track));
  }
  setTrackVolume(idOrName, volumeDb) {
    const track = this.project.getTrack(idOrName);
    track.volumeDb = clamp(volumeDb, -60, 12);
    return track.volumeDb;
  }
  setTrackVolumePercent(idOrName, percent) {
    return this.setTrackVolume(idOrName, volumePercentToDb(percent));
  }
  nudgeTrackVolume(idOrName, deltaDb) {
    const track = this.project.getTrack(idOrName);
    return this.setTrackVolume(idOrName, track.volumeDb + deltaDb);
  }
  setTrackPan(idOrName, pan) {
    const track = this.project.getTrack(idOrName);
    track.pan = clamp(pan, -1, 1);
    return track.pan;
  }
  setTrackMute(idOrName, muted) {
    const track = this.project.getTrack(idOrName);
    track.muted = Boolean(muted);
    return track.muted;
  }
  toggleTrackMute(idOrName) {
    const track = this.project.getTrack(idOrName);
    track.muted = !track.muted;
    return track.muted;
  }
  setTrackSolo(idOrName, solo, exclusive = false) {
    const track = this.project.getTrack(idOrName);
    if (exclusive && solo) {
      for (const other of this.project.tracks) other.solo = false;
    }
    track.solo = Boolean(solo);
    return track.solo;
  }
  toggleTrackSolo(idOrName, exclusive = false) {
    const track = this.project.getTrack(idOrName);
    return this.setTrackSolo(idOrName, !track.solo, exclusive);
  }
  clearSolos() {
    for (const track of this.project.tracks) track.solo = false;
    return this.project.tracks.length;
  }
  unmuteAll() {
    for (const track of this.project.tracks) track.muted = false;
    return this.project.tracks.length;
  }
  setSend(idOrName, bus, amount) {
    const track = this.project.getTrack(idOrName);
    return track.setSend(bus, amount);
  }
  setMasterVolume(volumeDb) {
    this.masterVolumeDb = clamp(volumeDb, -60, 12);
    this.project.masterVolumeDb = this.masterVolumeDb;
    return this.masterVolumeDb;
  }
  setBusGain(bus, gainDb) {
    if (!SEND_BUSES.includes(bus)) throw new RangeError(`unknown bus ${bus}`);
    this.busSettings[bus].gainDb = clamp(gainDb, -60, 12);
    return this.busSettings[bus].gainDb;
  }
  setBusPan(bus, pan) {
    if (!SEND_BUSES.includes(bus)) throw new RangeError(`unknown bus ${bus}`);
    this.busSettings[bus].pan = clamp(pan, -1, 1);
    return this.busSettings[bus].pan;
  }
  createBusEffect(bus) {
    if (bus === 'reverb') {
      return new SchroederReverb({
        sampleRate: this.sampleRate, mix: 1, roomSize: 0.68,
      });
    }
    if (bus === 'delay') {
      const bpm = this.project.bpm;
      const dottedEighth = 60 / bpm * 0.75;
      return new SimpleDelay({
        sampleRate: this.sampleRate,
        delayTime: dottedEighth,
        feedback: 0.34,
        mix: 1,
      });
    }
    if (bus === 'chorus') {
      return new Chorus({
        sampleRate: this.sampleRate, rateHz: 0.7, depthMs: 6, mix: 1,
      });
    }
    throw new RangeError(`unknown bus ${bus}`);
  }
  buildAudioMixer() {
    const mixer = new Mixer({
      sampleRate: this.sampleRate,
      masterGainDb: this.masterVolumeDb,
      ceiling: this.ceiling,
      useLimiter: this.useLimiter,
    });
    for (const track of this.project.tracks) {
      const channel = mixer.addChannel(track.id, {
        gainDb: track.volumeDb,
        pan: track.pan,
        muted: track.muted,
        solo: track.solo,
      });
      for (const bus of SEND_BUSES) {
        if (track.sends[bus] > 0) channel.setSend(bus, track.sends[bus]);
      }
    }
    for (const bus of SEND_BUSES) {
      const needed = this.project.tracks.some((t) => t.sends[bus] > 0);
      if (!needed) continue;
      mixer.addBus(bus, this.createBusEffect(bus), {
        gainDb: this.busSettings[bus].gainDb,
        pan: this.busSettings[bus].pan,
      });
    }
    return mixer;
  }
  automationGainAt(track, beat) {
    return dbToGain(track.volumeDbAt(beat) - track.volumeDb);
  }
  applyAutomation(buffer, track, startBeat, project) {
    if (track.automation.volumeDb.length === 0 && track.automation.pan.length === 0) {
      return { left: null, right: null, mono: buffer };
    }
    const left = new Float32Array(buffer.length);
    const right = new Float32Array(buffer.length);
    const blockSamples = Math.max(1, Math.round(this.sampleRate / 100));
    for (let start = 0; start < buffer.length; start += blockSamples) {
      const beat = startBeat + project.sampleToBeat(start)
        - project.sampleToBeat(0);
      const volumeGain = dbToGain(track.volumeDbAt(beat));
      const gains = panLawGains(track.panAt(beat));
      const end = Math.min(buffer.length, start + blockSamples);
      for (let i = start; i < end; i++) {
        left[i] = buffer[i] * volumeGain * gains.left;
        right[i] = buffer[i] * volumeGain * gains.right;
      }
    }
    return { left, right, mono: null };
  }
  mixTrackBuffers(trackBuffers, opts = {}) {
    const entries = trackBuffers instanceof Map
      ? [...trackBuffers.entries()]
      : Object.entries(trackBuffers);
    let length = 0;
    for (const [, buffer] of entries) length = Math.max(length, buffer.length);
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    const busBuffers = {};
    for (const bus of SEND_BUSES) busBuffers[bus] = new Float32Array(length);
    const channelReports = [];
    for (const [trackId, buffer] of entries) {
      const track = this.project.findTrack(trackId);
      if (!track) throw new RangeError(`unknown track buffer ${trackId}`);
      const audible = this.project.isTrackAudible(track);
      const report = {
        id: track.id,
        name: track.name,
        audible,
        peak: peakOf(buffer),
        rms: rmsOf(buffer),
        peakDb: gainToDb(peakOf(buffer)),
      };
      channelReports.push(report);
      if (!audible) continue;
      const hasAutomation = track.automation.volumeDb.length > 0
        || track.automation.pan.length > 0;
      if (hasAutomation && opts.project) {
        const automated = this.applyAutomation(
          buffer, track, opts.startBeat ?? 0, opts.project,
        );
        for (let i = 0; i < buffer.length; i++) {
          left[i] += automated.left[i];
          right[i] += automated.right[i];
        }
      } else {
        const gain = dbToGain(track.volumeDb);
        const gains = panLawGains(track.pan);
        for (let i = 0; i < buffer.length; i++) {
          left[i] += buffer[i] * gain * gains.left;
          right[i] += buffer[i] * gain * gains.right;
        }
      }
      for (const bus of SEND_BUSES) {
        const amount = track.sends[bus];
        if (amount <= 0) continue;
        const busBuffer = busBuffers[bus];
        for (let i = 0; i < buffer.length; i++) {
          busBuffer[i] += buffer[i] * amount;
        }
      }
    }
    for (const bus of SEND_BUSES) {
      const dry = busBuffers[bus];
      if (peakOf(dry) === 0) continue;
      const effect = this.createBusEffect(bus);
      const wet = effect.process(dry);
      const gain = dbToGain(this.busSettings[bus].gainDb);
      const gains = panLawGains(this.busSettings[bus].pan);
      for (let i = 0; i < length; i++) {
        left[i] += wet[i] * gain * gains.left;
        right[i] += wet[i] * gain * gains.right;
      }
    }
    const masterGain = dbToGain(this.masterVolumeDb);
    for (let i = 0; i < length; i++) {
      left[i] *= masterGain;
      right[i] *= masterGain;
    }
    if (opts.compress) {
      const compressor = new Compressor({
        sampleRate: this.sampleRate,
        thresholdDb: opts.thresholdDb ?? -14,
        ratio: opts.ratio ?? 3,
        makeupDb: opts.makeupDb ?? 1,
      });
      const compressedL = compressor.process(left);
      left.set(compressedL);
      const compressorR = new Compressor({
        sampleRate: this.sampleRate,
        thresholdDb: opts.thresholdDb ?? -14,
        ratio: opts.ratio ?? 3,
        makeupDb: opts.makeupDb ?? 1,
      });
      right.set(compressorR.process(right));
    }
    let preLimiterPeak = Math.max(peakOf(left), peakOf(right));
    if (this.useLimiter) {
      const limiterL = new Limiter({
        ceiling: this.ceiling, sampleRate: this.sampleRate,
      });
      left.set(limiterL.process(left));
      const limiterR = new Limiter({
        ceiling: this.ceiling, sampleRate: this.sampleRate,
      });
      right.set(limiterR.process(right));
    }
    const masterPeak = Math.max(peakOf(left), peakOf(right));
    this.lastReport = {
      channels: channelReports,
      preLimiterPeak,
      masterPeak,
      masterPeakDb: gainToDb(masterPeak),
      leftRms: rmsOf(left),
      rightRms: rmsOf(right),
      clipped: preLimiterPeak > 1,
    };
    return { left, right, report: this.lastReport };
  }
  gainStagingAdvice(trackBuffers) {
    const advice = [];
    for (const track of this.project.tracks) {
      const buffer = trackBuffers instanceof Map
        ? trackBuffers.get(track.id)
        : trackBuffers[track.id];
      if (!buffer) continue;
      const peak = peakOf(buffer);
      const peakDb = gainToDb(peak);
      const afterFaderDb = peakDb + track.volumeDb;
      let message = 'ok';
      if (afterFaderDb > -3) message = 'hot: consider lowering fader';
      if (afterFaderDb < -30 && peak > 0) message = 'quiet: consider raising fader';
      if (peak === 0) message = 'silent buffer';
      advice.push({
        track: track.name,
        peakDb,
        faderDb: track.volumeDb,
        afterFaderDb,
        suggestedFaderDb: peak > 0 ? clamp(-12 - peakDb, -60, 12) : track.volumeDb,
        message,
      });
    }
    return advice;
  }
  balanceCheck(left, right) {
    const leftRms = rmsOf(left);
    const rightRms = rmsOf(right);
    const total = leftRms + rightRms;
    const balance = total === 0 ? 0 : (rightRms - leftRms) / total;
    return {
      leftRms,
      rightRms,
      balance,
      label: Math.abs(balance) < 0.05
        ? 'centered'
        : balance < 0 ? 'left heavy' : 'right heavy',
    };
  }
  resetTrack(track) {
    track.volumeDb = -6;
    track.pan = 0;
    track.muted = false;
    track.solo = false;
    track.sends = { reverb: 0, delay: 0, chorus: 0 };
    return this.trackChannelState(track);
  }
  copyChannelSettings(fromId, toId) {
    const from = this.project.getTrack(fromId);
    const to = this.project.getTrack(toId);
    to.volumeDb = from.volumeDb;
    to.pan = from.pan;
    to.sends = { ...from.sends };
    return this.trackChannelState(to);
  }
}
