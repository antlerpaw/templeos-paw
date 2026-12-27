import { clamp, clamp01, parseNoteName, secondsToSamples } from "./util.mjs";
import { DIVISION_NAMES, getStop, hasStop, validateStopSelection } from "./stops.mjs";
import { midiToFreq } from "./temperament.mjs";
import { PipeVoice, SwellBox, Tremulant, WindSystem, renderDrawbarNote, validateDrawbars } from "./pipe.mjs";
import { Mixer, applyReverb, generateHallPreset } from "./dsp.mjs";
export const COUPLER_DEFS = [
  {
    id: "swell-to-great",
    name: "Swell to Great",
    from: "swell",
    to: "great",
    octaveShift: 0,
  },
  {
    id: "swell-to-great-16",
    name: "Swell to Great 16",
    from: "swell",
    to: "great",
    octaveShift: -12,
  },
  {
    id: "swell-to-great-4",
    name: "Swell to Great 4",
    from: "swell",
    to: "great",
    octaveShift: 12,
  },
  {
    id: "choir-to-great",
    name: "Choir to Great",
    from: "choir",
    to: "great",
    octaveShift: 0,
  },
  {
    id: "great-to-pedal",
    name: "Great to Pedal",
    from: "great",
    to: "pedal",
    octaveShift: 0,
  },
  {
    id: "swell-to-pedal",
    name: "Swell to Pedal",
    from: "swell",
    to: "pedal",
    octaveShift: 0,
  },
  {
    id: "choir-to-pedal",
    name: "Choir to Pedal",
    from: "choir",
    to: "pedal",
    octaveShift: 0,
  },
  {
    id: "swell-to-choir",
    name: "Swell to Choir",
    from: "swell",
    to: "choir",
    octaveShift: 0,
  },
  {
    id: "great-octave",
    name: "Great Octave Coupler",
    from: "great",
    to: "great",
    octaveShift: 12,
  },
  {
    id: "swell-octave",
    name: "Swell Octave Coupler",
    from: "swell",
    to: "swell",
    octaveShift: 12,
  },
  {
    id: "pedal-octave",
    name: "Pedal Octave Coupler",
    from: "pedal",
    to: "pedal",
    octaveShift: 12,
  },
];
export function getCoupler(id) {
  const found = COUPLER_DEFS.find((coupler) => coupler.id === id);
  if (!found) {
    throw new Error("unknown coupler: " + id);
  }
  return found;
}
export const MANUAL_RANGES = {
  great: {
    low: 36,
    high: 96,
    keys: 61,
  },
  swell: {
    low: 36,
    high: 96,
    keys: 61,
  },
  choir: {
    low: 36,
    high: 96,
    keys: 61,
  },
  pedal: {
    low: 24,
    high: 55,
    keys: 32,
  },
};
export class Organ {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.a4 = options.a4 ?? 440;
    this.temperament = options.temperament ?? "equal";
    this.stops = {
      great: [],
      swell: [],
      choir: [],
      pedal: [],
    };
    this.couplers = new Set(options.couplers ?? []);
    this.swellBox = new SwellBox({
      openness: options.swell ?? 0.75,
    });
    this.choirSwellBox = new SwellBox({
      openness: options.choirSwell ?? 0.85,
    });
    this.tremulant = new Tremulant(options.tremulant ?? {});
    this.swellTremulant = new Tremulant(options.swellTremulant ?? options.tremulant ?? {});
    this.wind = new WindSystem(options.wind ?? {});
    this.drawbars = validateDrawbars(options.drawbars ?? [8, 8, 8, 0, 0, 0, 0, 0, 0]);
    this.drawbarEnabled = options.drawbarEnabled ?? false;
    this.percussion = options.percussion ?? null;
    this.masterGain = options.masterGain ?? 0.85;
    this.seed = options.seed ?? 1234;
    this.mixer = new Mixer({
      sampleRate: this.sampleRate,
      masterGain: 1,
    });
    this.mixer.addChannel("great", {
      gain: 1,
      pan: -0.08,
    });
    this.mixer.addChannel("swell", {
      gain: 0.92,
      pan: 0.12,
    });
    this.mixer.addChannel("choir", {
      gain: 0.85,
      pan: 0.22,
    });
    this.mixer.addChannel("pedal", {
      gain: 1.05,
      pan: 0,
    });
    this.mixer.addChannel("drawbar", {
      gain: 0.9,
      pan: 0,
    });
    if (options.stops) {
      this.setStops(options.stops);
    }
  }
  setStops(selection) {
    const problems = validateStopSelection(selection);
    if (problems.length > 0) {
      throw new Error("invalid stop selection: " + problems.join("; "));
    }
    for (const division of DIVISION_NAMES) {
      if (selection[division]) {
        this.stops[division] = selection[division].slice();
      }
    }
    return this;
  }
  addStop(division, stopId) {
    this.assertDivision(division);
    const stop = getStop(stopId);
    if (!stop.divisions.includes(division)) {
      throw new Error(stopId + " is not available on " + division);
    }
    if (!this.stops[division].includes(stopId)) {
      this.stops[division].push(stopId);
    }
    return this;
  }
  removeStop(division, stopId) {
    this.assertDivision(division);
    this.stops[division] = this.stops[division].filter((id) => id !== stopId);
    return this;
  }
  toggleStop(division, stopId) {
    this.assertDivision(division);
    if (this.stops[division].includes(stopId)) {
      return this.removeStop(division, stopId);
    }
    return this.addStop(division, stopId);
  }
  clearStops(division) {
    if (division) {
      this.assertDivision(division);
      this.stops[division] = [];
    } else {
      for (const name of DIVISION_NAMES) {
        this.stops[name] = [];
      }
    }
    return this;
  }
  assertDivision(division) {
    if (!DIVISION_NAMES.includes(division)) {
      throw new Error("unknown division: " + division);
    }
  }
  setCoupler(id, enabled = true) {
    getCoupler(id);
    if (enabled) {
      this.couplers.add(id);
    } else {
      this.couplers.delete(id);
    }
    return this;
  }
  setSwell(value) {
    this.swellBox.setImmediate(clamp01(value));
    return this;
  }
  setTremulant(options) {
    if (options.enabled !== undefined) {
      this.tremulant.enabled = Boolean(options.enabled);
      this.swellTremulant.enabled = Boolean(options.enabled);
    }
    if (options.rateHz !== undefined) {
      this.tremulant.setRate(options.rateHz);
      this.swellTremulant.setRate(options.rateHz);
    }
    if (options.depth !== undefined) {
      this.tremulant.setDepth(options.depth);
      this.swellTremulant.setDepth(options.depth);
    }
    return this;
  }
  setDrawbars(drawbars) {
    this.drawbars = validateDrawbars(drawbars);
    this.drawbarEnabled = true;
    return this;
  }
  setTemperament(temperament) {
    this.temperament = temperament;
    return this;
  }
  noteFreq(midi) {
    return midiToFreq(midi, {
      a4: this.a4,
      temperament: this.temperament,
    });
  }
  expandEvent(event) {
    const division = event.division ?? "great";
    this.assertDivision(division);
    const expanded = [
      {
        midi: event.midi,
        division,
        velocity: event.velocity ?? 0.85,
        viaCoupler: null,
      },
    ];
    for (const couplerId of this.couplers) {
      const coupler = getCoupler(couplerId);
      if (coupler.to !== division) {
        continue;
      }
      const shiftedMidi = event.midi + coupler.octaveShift;
      if (shiftedMidi < 12 || shiftedMidi > 108) {
        continue;
      }
      const duplicate = expanded.some((row) => row.division === coupler.from && row.midi === shiftedMidi);
      if (!duplicate) {
        expanded.push({
          midi: shiftedMidi,
          division: coupler.from,
          velocity: (event.velocity ?? 0.85) * 0.92,
          viaCoupler: couplerId,
        });
      }
    }
    return expanded;
  }
  countActivePipes(events) {
    let count = 0;
    for (const event of events) {
      for (const expanded of this.expandEvent(event)) {
        count += this.stops[expanded.division].length;
      }
    }
    return count;
  }
  renderNote(event, options = {}) {
    const midi = typeof event.midi === "string" ? parseNoteName(event.midi) : event.midi;
    const durationSeconds = options.durationSeconds ?? event.durationSeconds ?? 1;
    const gateSeconds = options.gateSeconds ?? event.gateSeconds ?? Math.max(durationSeconds - 0.2, durationSeconds * 0.8);
    const velocity = clamp01(event.velocity ?? 0.85);
    const expanded = this.expandEvent({
      ...event,
      midi,
      velocity,
    });
    const pipeCount = expanded.reduce((sum, row) => sum + this.stops[row.division].length, 0);
    this.wind.setActivePipes(Math.max(pipeCount, 1));
    this.wind.advance(0.12);
    const divisionBuffers = {};
    for (const division of DIVISION_NAMES) {
      divisionBuffers[division] = new Float32Array(secondsToSamples(durationSeconds, this.sampleRate));
    }
    divisionBuffers.drawbar = new Float32Array(secondsToSamples(durationSeconds, this.sampleRate));
    for (const row of expanded) {
      const baseFreq = this.noteFreq(row.midi);
      for (const stopId of this.stops[row.division]) {
        const stop = getStop(stopId);
        const voice = new PipeVoice({
          stop,
          midi: row.midi,
          baseFreq,
          sampleRate: this.sampleRate,
          velocity: row.velocity,
          seed: this.seed + row.midi * 131 + stopId.length * 17,
          wind: this.wind,
          tremulant: row.division === "swell" ? this.swellTremulant : this.tremulant,
          swell: row.division === "swell" ? this.swellBox : row.division === "choir" ? this.choirSwellBox : null,
        });
        const buffer = voice.render(durationSeconds, {
          gateSeconds,
          chiff: options.chiff,
          keyNoise: options.keyNoise,
        });
        const gain = stop.gain * (0.32 + 0.68 * row.velocity) * 0.55;
        const target = divisionBuffers[row.division];
        for (let i = 0; i < target.length; i += 1) {
          target[i] += buffer[i] * gain;
        }
      }
    }
    if (this.drawbarEnabled) {
      const drawbarBuffer = renderDrawbarNote({
        baseFreq: this.noteFreq(midi),
        drawbars: this.drawbars,
        sampleRate: this.sampleRate,
        durationSeconds,
        gateSeconds,
        velocity,
        percussion: this.percussion,
        keyClick: options.keyClick,
        seed: this.seed,
      });
      for (let i = 0; i < divisionBuffers.drawbar.length; i += 1) {
        divisionBuffers.drawbar[i] += drawbarBuffer[i];
      }
    }
    if (options.mono) {
      const mono = new Float32Array(secondsToSamples(durationSeconds, this.sampleRate));
      for (const buffer of Object.values(divisionBuffers)) {
        for (let i = 0; i < mono.length; i += 1) {
          mono[i] += buffer[i] * this.masterGain;
        }
      }
      return mono;
    }
    const stereo = this.mixer.mix(divisionBuffers);
    for (let ch = 0; ch < 2; ch += 1) {
      for (let i = 0; i < stereo[ch].length; i += 1) {
        stereo[ch][i] *= this.masterGain;
      }
    }
    return stereo;
  }
  renderScore(events, options = {}) {
    const normalized = events.map((event) => {
      return {
        ...event,
        midi: typeof event.midi === "string" ? parseNoteName(event.midi) : event.midi,
        startSeconds: event.startSeconds ?? event.start ?? 0,
        durationSeconds: event.durationSeconds ?? event.duration ?? 0.5,
        division: event.division ?? "great",
        velocity: clamp01(event.velocity ?? 0.85),
      };
    });
    normalized.sort((a, b) => a.startSeconds - b.startSeconds);
    const tailSeconds = options.tailSeconds ?? 0.6;
    let endSeconds = 0;
    for (const event of normalized) {
      endSeconds = Math.max(endSeconds, event.startSeconds + event.durationSeconds);
    }
    const totalSeconds = options.durationSeconds ?? endSeconds + tailSeconds;
    const totalSamples = secondsToSamples(totalSeconds, this.sampleRate);
    const left = new Float32Array(totalSamples);
    const right = new Float32Array(totalSamples);
    const maxPolyphony = this.estimateMaxPolyphony(normalized);
    this.wind.setActivePipes(this.countActivePipes(normalized.slice(0, Math.max(maxPolyphony, 1))));
    this.wind.advance(0.2);
    for (const event of normalized) {
      const noteDuration = event.durationSeconds + tailSeconds;
      const stereo = this.renderNote(event, {
        durationSeconds: noteDuration,
        gateSeconds: event.durationSeconds,
        chiff: options.chiff,
        keyNoise: options.keyNoise,
      });
      const startSample = secondsToSamples(event.startSeconds, this.sampleRate);
      const count = Math.min(stereo[0].length, totalSamples - startSample);
      for (let i = 0; i < count; i += 1) {
        left[startSample + i] += stereo[0][i];
        right[startSample + i] += stereo[1][i];
      }
    }
    let channels = [left, right];
    if (options.reverb) {
      const hallName = typeof options.reverb === "string" ? options.reverb : options.reverb.hall ?? "concertHall";
      const wet = typeof options.reverb === "object" ? options.reverb.wet ?? 0.3 : 0.3;
      const ir = generateHallPreset(hallName, {
        sampleRate: this.sampleRate,
        seed: this.seed,
      });
      channels = applyReverb(channels, ir, {
        wet,
        keepTail: options.keepReverbTail ?? true,
      });
    }
    if (options.normalize) {
      let peak = 0;
      for (const channel of channels) {
        for (let i = 0; i < channel.length; i += 1) {
          peak = Math.max(peak, Math.abs(channel[i]));
        }
      }
      if (peak > 0) {
        const gain = (options.targetPeak ?? 0.95) / peak;
        for (const channel of channels) {
          for (let i = 0; i < channel.length; i += 1) {
            channel[i] *= gain;
          }
        }
      }
    }
    return {
      sampleRate: this.sampleRate,
      channels,
      durationSeconds: channels[0].length / this.sampleRate,
      eventCount: normalized.length,
      maxPolyphony,
    };
  }
  estimateMaxPolyphony(events) {
    const points = [];
    for (const event of events) {
      points.push({
        time: event.startSeconds,
        delta: 1,
      });
      points.push({
        time: event.startSeconds + event.durationSeconds,
        delta: -1,
      });
    }
    points.sort((a, b) => a.time - b.time || a.delta - b.delta);
    let current = 0;
    let max = 0;
    for (const point of points) {
      current += point.delta;
      if (current > max) {
        max = current;
      }
    }
    return max;
  }
  registrationSummary() {
    const summary = {};
    let totalStops = 0;
    for (const division of DIVISION_NAMES) {
      summary[division] = this.stops[division].map((stopId) => {
        const stop = getStop(stopId);
        return {
          id: stop.id,
          name: stop.name,
          family: stop.family,
          footage: stop.footage,
        };
      });
      totalStops += this.stops[division].length;
    }
    return {
      divisions: summary,
      totalStops,
      couplers: [...this.couplers],
      swell: this.swellBox.snapshot(),
      tremulant: this.tremulant.snapshot(),
      wind: this.wind.snapshot(),
      temperament: this.temperament,
      a4: this.a4,
      drawbars: this.drawbars.slice(),
      drawbarEnabled: this.drawbarEnabled,
    };
  }
  applyPreset(preset) {
    if (preset.stops) {
      this.clearStops();
      this.setStops(preset.stops);
    }
    this.couplers = new Set(preset.couplers ?? []);
    if (preset.swell !== undefined) {
      this.setSwell(preset.swell);
    }
    if (preset.tremulant) {
      this.setTremulant(preset.tremulant);
    } else {
      this.setTremulant({
        enabled: false,
      });
    }
    if (preset.drawbars) {
      this.setDrawbars(preset.drawbars);
    } else {
      this.drawbarEnabled = false;
    }
    this.percussion = preset.percussion ?? null;
    if (preset.temperament) {
      this.temperament = preset.temperament;
    }
    if (preset.a4) {
      this.a4 = preset.a4;
    }
    if (preset.masterGain) {
      this.masterGain = preset.masterGain;
    }
    return this;
  }
  clone() {
    const copy = new Organ({
      sampleRate: this.sampleRate,
      a4: this.a4,
      temperament: this.temperament,
      couplers: [...this.couplers],
      swell: this.swellBox.openness,
      drawbars: this.drawbars.slice(),
      drawbarEnabled: this.drawbarEnabled,
      percussion: this.percussion,
      masterGain: this.masterGain,
      seed: this.seed,
    });
    copy.setStops(JSON.parse(JSON.stringify(this.stops)));
    copy.tremulant = new Tremulant(this.tremulant.snapshot());
    copy.swellTremulant = new Tremulant(this.swellTremulant.snapshot());
    return copy;
  }
}
export function createOrgan(options = {}) {
  return new Organ(options);
}
export function isStopAvailable(division, stopId) {
  if (!hasStop(stopId)) {
    return false;
  }
  return getStop(stopId).divisions.includes(division);
}
export function clampMidiToManual(midi, division) {
  const range = MANUAL_RANGES[division];
  if (!range) {
    throw new Error("unknown division: " + division);
  }
  return clamp(Math.round(midi), range.low, range.high);
}
