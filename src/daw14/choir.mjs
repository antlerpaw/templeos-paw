import { analyzeStereo } from './analysis.mjs';
import { clamp, mixInto, peakOf, rmsOf } from './dsp.mjs';
import { encodeWav, midiFromCompiled } from './export.mjs';
import { Mixer } from './mixer.mjs';
import { compileScore, humanizeEvents, PART_ORDER, PART_VOICE_TYPES, splitDivisi, validateScore } from './score.mjs';
import { Singer, singerVariation, VOICE_TYPES } from './voice.mjs';

export const CHOIR_PRESETS = {
  cathedral: {
    label: 'Cathedral SATB',
    sections: { S: { count: 8, divisi: 2 }, A: { count: 8, divisi: 2 }, T: { count: 7, divisi: 2 }, B: { count: 7, divisi: 2 } },
    hall: { durationSec: 3.2, rt60: 3.0, wetGain: 0.42, predelaySec: 0.028, dampingHz: 4600, stereoWidth: 0.85 },
    humanize: { timingMs: 11, pitchCents: 5, gainVariation: 0.08 },
    sectionGainDb: { S: 0, A: -1, T: -0.5, B: 0.5 },
    sectionPan: { S: -0.28, A: 0.22, T: -0.12, B: 0.14 },
  },
  chamber: {
    label: 'Chamber choir',
    sections: { S: { count: 4, divisi: 1 }, A: { count: 4, divisi: 1 }, T: { count: 4, divisi: 1 }, B: { count: 4, divisi: 1 } },
    hall: { durationSec: 1.6, rt60: 1.45, wetGain: 0.26, predelaySec: 0.014, dampingHz: 6200, stereoWidth: 0.65 },
    humanize: { timingMs: 7, pitchCents: 4, gainVariation: 0.06 },
    sectionGainDb: { S: 0, A: -0.5, T: -0.5, B: 0 },
    sectionPan: { S: -0.34, A: 0.3, T: -0.16, B: 0.18 },
  },
  madrigal: {
    label: 'Madrigal consort',
    sections: { S: { count: 2, divisi: 1 }, A: { count: 2, divisi: 1 }, T: { count: 2, divisi: 1 }, B: { count: 2, divisi: 1 } },
    hall: { durationSec: 1.1, rt60: 1.0, wetGain: 0.18, predelaySec: 0.01, dampingHz: 7000, stereoWidth: 0.55 },
    humanize: { timingMs: 5, pitchCents: 3, gainVariation: 0.05 },
    sectionGainDb: { S: 0, A: 0, T: 0, B: 0 },
    sectionPan: { S: -0.4, A: -0.13, T: 0.13, B: 0.4 },
  },
  film: {
    label: 'Film epic choir',
    sections: { S: { count: 12, divisi: 2 }, A: { count: 12, divisi: 2 }, T: { count: 12, divisi: 2 }, B: { count: 12, divisi: 2 } },
    hall: { durationSec: 3.8, rt60: 3.6, wetGain: 0.48, predelaySec: 0.035, dampingHz: 4200, stereoWidth: 0.92 },
    humanize: { timingMs: 13, pitchCents: 7, gainVariation: 0.1 },
    sectionGainDb: { S: 1, A: 0, T: 0, B: 1.5 },
    sectionPan: { S: -0.2, A: 0.18, T: -0.1, B: 0.1 },
  },
  boysChoir: {
    label: 'Boys choir',
    sections: {
      S: { count: 8, divisi: 2, voiceType: 'child' },
      A: { count: 7, divisi: 1, voiceType: 'child' },
      T: { count: 5, divisi: 1, voiceType: 'tenor' },
      B: { count: 5, divisi: 1, voiceType: 'bass' },
    },
    hall: { durationSec: 2.6, rt60: 2.4, wetGain: 0.38, predelaySec: 0.022, dampingHz: 5600, stereoWidth: 0.8 },
    humanize: { timingMs: 9, pitchCents: 6, gainVariation: 0.09 },
    sectionGainDb: { S: 0.5, A: 0, T: -1, B: 0 },
    sectionPan: { S: -0.25, A: 0.2, T: -0.1, B: 0.12 },
  },
  dryStudio: {
    label: 'Dry studio stack',
    sections: { S: { count: 3, divisi: 1 }, A: { count: 3, divisi: 1 }, T: { count: 3, divisi: 1 }, B: { count: 3, divisi: 1 } },
    hall: { durationSec: 0.7, rt60: 0.6, wetGain: 0.08, predelaySec: 0.006, dampingHz: 7600, stereoWidth: 0.45 },
    humanize: { timingMs: 4, pitchCents: 2.5, gainVariation: 0.04 },
    sectionGainDb: { S: 0, A: 0, T: 0, B: 0 },
    sectionPan: { S: -0.3, A: 0.25, T: -0.15, B: 0.15 },
  },
};

export function listPresets() {
  return Object.entries(CHOIR_PRESETS).map(([name, preset]) => ({
    name,
    label: preset.label,
    totalSingers: Object.values(preset.sections).reduce((sum, section) => sum + section.count, 0),
    rt60: preset.hall.rt60,
  }));
}

export class Choir {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.presetName = options.preset ?? 'chamber';
    const preset = CHOIR_PRESETS[this.presetName];
    if (!preset) {
      throw new RangeError(`unknown choir preset ${this.presetName}`);
    }
    this.preset = preset;
    this.seed = options.seed ?? 20261227;
    this.sections = {};
    for (const part of PART_ORDER) {
      const base = preset.sections[part] || { count: 4, divisi: 1 };
      const override = (options.sections && options.sections[part]) || {};
      this.sections[part] = { ...base, ...override };
    }
    this.hallOptions = { ...preset.hall, ...(options.hall ?? {}) };
    this.humanizeOptions = { ...preset.humanize, ...(options.humanize ?? {}) };
    this.useHall = options.useHall ?? true;
    this.tailSec = options.tailSec ?? Math.min(this.hallOptions.durationSec, 2.5);
  }

  totalSingers() {
    return Object.values(this.sections).reduce((sum, section) => sum + section.count, 0);
  }

  renderSection(part, events, totalDurationSec, options = {}) {
    const section = this.sections[part];
    const voiceType = section.voiceType ?? PART_VOICE_TYPES[part];
    const divisiVoices = splitDivisi(events, section.divisi ?? 1);
    const length = Math.max(1, Math.ceil(totalDurationSec * this.sampleRate));
    const sectionBuffer = new Float32Array(length);
    const singersPerVoice = Math.max(1, Math.round(section.count / divisiVoices.length));
    let singerIndex = 0;
    divisiVoices.forEach((voiceEvents, divisiIndex) => {
      const humanized = humanizeEvents(voiceEvents, {
        ...this.humanizeOptions,
        seed: `${this.seed}:${part}:${divisiIndex}`,
      });
      for (let i = 0; i < singersPerVoice; i++) {
        const variation = singerVariation(this.seed, singerIndex, voiceType);
        const singer = new Singer(this.sampleRate, {
          voiceType,
          ...variation,
          quality: section.quality,
          breath: section.breath,
        });
        const rendered = singer.renderEvents(humanized, totalDurationSec);
        const gain = 1 / Math.sqrt(section.count);
        mixInto(sectionBuffer, rendered, 0, gain);
        singerIndex++;
      }
    });
    if (options.normalizeSectionPeak) {
      const peak = peakOf(sectionBuffer);
      if (peak > 0) {
        const gain = options.normalizeSectionPeak / peak;
        for (let i = 0; i < sectionBuffer.length; i++) {
          sectionBuffer[i] *= gain;
        }
      }
    }
    return {
      part,
      voiceType,
      buffer: sectionBuffer,
      singerCount: singerIndex,
      divisi: divisiVoices.length,
      peak: peakOf(sectionBuffer),
      rms: rmsOf(sectionBuffer),
    };
  }

  render(score, options = {}) {
    const validation = validateScore(score);
    if (!validation.valid) {
      throw new RangeError(`invalid score: ${validation.errors.join('; ')}`);
    }
    const compiled = compileScore(score, options);
    const scoreDurationSec = compiled.durationSec;
    const renderDurationSec = scoreDurationSec + (options.tailSec ?? this.tailSec);
    const partNames = PART_ORDER.filter((part) => compiled.parts[part] && compiled.parts[part].length > 0);
    const sectionResults = partNames.map((part) => this.renderSection(part, compiled.parts[part], scoreDurationSec + 0.25, options));
    const mixer = new Mixer(this.sampleRate, {
      reverb: this.useHall && options.useHall !== false
        ? {
            durationSec: this.hallOptions.durationSec,
            rt60: this.hallOptions.rt60,
            wetGain: options.wetGain ?? this.hallOptions.wetGain,
            dryGain: 1,
            predelaySec: this.hallOptions.predelaySec,
            dampingHz: this.hallOptions.dampingHz,
            stereoWidth: this.hallOptions.stereoWidth,
            seed: `${this.seed}:hall`,
          }
        : false,
      masterGainDb: options.masterGainDb ?? 0,
    });
    sectionResults.forEach((section) => {
      mixer.addChannel(section.part, {
        gainDb: this.preset.sectionGainDb[section.part] ?? 0,
        pan: this.preset.sectionPan[section.part] ?? 0,
        eq: sectionEq(section.part),
        compressor: { thresholdDb: -20, ratio: 2.4, kneeDb: 7, attackSec: 0.01, releaseSec: 0.18, makeupDb: 0.8 },
      });
    });
    const mixed = mixer.render(sectionResults.map((section) => section.buffer));
    const maxLength = Math.ceil(renderDurationSec * this.sampleRate);
    const left = mixed.left.slice(0, maxLength);
    const right = mixed.right.slice(0, maxLength);
    const fadeSamples = Math.min(left.length, Math.round(0.04 * this.sampleRate));
    for (let i = 0; i < fadeSamples; i++) {
      const index = left.length - 1 - i;
      const gain = i / fadeSamples;
      left[index] *= gain;
      right[index] *= gain;
    }
    return {
      left,
      right,
      sampleRate: this.sampleRate,
      durationSec: left.length / this.sampleRate,
      compiled,
      sections: sectionResults.map(({ buffer, ...rest }) => rest),
      meters: mixed.meters,
      master: mixed.master,
      preset: this.presetName,
      totalSingers: this.totalSingers(),
    };
  }

  renderToWav(score, options = {}) {
    const rendered = this.render(score, options);
    const wav = encodeWav({
      left: rendered.left,
      right: rendered.right,
      sampleRate: rendered.sampleRate,
      bitDepth: options.bitDepth ?? 16,
    });
    return { ...rendered, wav };
  }

  exportMidi(score, options = {}) {
    const compiled = compileScore(score, options);
    return midiFromCompiled(compiled, options);
  }

  analyze(score, options = {}) {
    const rendered = this.render(score, options);
    return {
      rendered,
      analysis: analyzeStereo(rendered.left, rendered.right, rendered.sampleRate, options),
    };
  }
}

function sectionEq(part) {
  switch (part) {
    case 'S':
      return { highpassHz: 140, lowGainDb: -2, midGainDb: 0.5, presenceGainDb: 1.2, highGainDb: 1 };
    case 'A':
      return { highpassHz: 110, lowGainDb: -1, midGainDb: 0.8, presenceGainDb: 0.6, highGainDb: 0.4 };
    case 'T':
      return { highpassHz: 85, lowGainDb: -0.5, midGainDb: 0.6, presenceGainDb: 1.0, highGainDb: 0.6 };
    case 'B':
      return { highpassHz: 55, lowGainDb: 1.2, midGainDb: 0.2, presenceGainDb: 0.3, highGainDb: -0.5 };
    default:
      return {};
  }
}

export function renderChoir(score, options = {}) {
  const choir = new Choir(options);
  return choir.render(score, options);
}

export function balanceReport(rendered) {
  const sections = rendered.sections || [];
  const totalRms = sections.reduce((sum, section) => sum + section.rms, 0);
  return sections.map((section) => ({
    part: section.part,
    voiceType: section.voiceType,
    singerCount: section.singerCount,
    divisi: section.divisi,
    peakDb: 20 * Math.log10(Math.max(section.peak, 1e-12)),
    rmsDb: 20 * Math.log10(Math.max(section.rms, 1e-12)),
    sharePercent: totalRms > 0 ? (section.rms / totalRms) * 100 : 0,
  }));
}

export function clampSectionCounts(sections, maxSingersPerSection = 16) {
  const out = {};
  for (const [part, section] of Object.entries(sections)) {
    out[part] = {
      ...section,
      count: clamp(Math.round(section.count ?? 4), 1, maxSingersPerSection),
      divisi: clamp(Math.round(section.divisi ?? 1), 1, 4),
    };
  }
  return out;
}

export { VOICE_TYPES };
