import { SeededRandom, clamp, clamp01 } from './util.mjs';
export function humanizeEvents(events, options = {}) {
  const random = new SeededRandom(options.seed ?? 42);
  const timingMs = options.timingMs ?? 14;
  const pitchCents = options.pitchCents ?? 7;
  const velocityAmount = options.velocity ?? 0.06;
  const durationAmount = options.duration ?? 0.03;
  const phraseTiming = new Map();
  const sectionTiming = new Map();
  for (const event of events) {
    const phraseKey = event.section + ':' + (event.phraseId ?? 0);
    if (!phraseTiming.has(phraseKey)) phraseTiming.set(phraseKey, random.gaussian(0, timingMs * 0.45));
    if (!sectionTiming.has(event.section)) sectionTiming.set(event.section, random.gaussian(0, timingMs * 0.3));
  }
  return events.map((event) => {
    const phraseKey = event.section + ':' + (event.phraseId ?? 0);
    const timingOffsetSec = (phraseTiming.get(phraseKey) + sectionTiming.get(event.section) + random.gaussian(0, timingMs * 0.55)) / 1000;
    const articulationFactor = event.articulation === 'staccato' ? 0.45 : event.articulation === 'marcato' ? 0.7 : 1;
    const detuneCents = (event.detuneCents ?? 0) + random.gaussian(0, pitchCents) * articulationFactor;
    const velocity = clamp01(event.velocity * (1 + random.gaussian(0, velocityAmount)));
    const durationScale = 1 + random.gaussian(0, durationAmount) * articulationFactor;
    return {
      ...event,
      start: Math.max(0, event.start + timingOffsetSec),
      duration: Math.max(0.04, event.duration * durationScale),
      velocity,
      detuneCents,
      timingOffsetSec,
      humanized: true,
    };
  });
}
export function ensembleSpread(singerCount, options = {}) {
  const random = new SeededRandom(options.seed ?? 9);
  const spread = [];
  for (let i = 0; i < singerCount; i++) {
    spread.push({
      index: i,
      detuneCents: random.gaussian(0, options.detuneStdCents ?? 6),
      timingOffsetSec: random.gaussian(0, (options.timingStdMs ?? 11) / 1000),
      gain: Math.pow(10, random.gaussian(0, options.gainStdDb ?? 0.9) / 20),
      panOffset: random.gaussian(0, options.panStd ?? 0.09),
      formantScaleFactor: 1 + random.gaussian(0, 0.022),
    });
  }
  return spread;
}
export function pitchDriftCurve(durationSec, options = {}) {
  const random = new SeededRandom(options.seed ?? 3);
  const points = [];
  const steps = Math.max(2, Math.round(durationSec * (options.pointsPerSecond ?? 2)));
  let drift = 0;
  const maxDrift = options.maxDriftCents ?? 14;
  const tendency = options.tendencyCentsPerSec ?? 0;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * durationSec;
    drift += random.gaussian(0, options.stepStdCents ?? 2.2) + tendency / (options.pointsPerSecond ?? 2);
    drift = clamp(drift, -maxDrift, maxDrift);
    drift *= 0.985;
    points.push({ t, cents: drift });
  }
  return points;
}
export function driftAt(curve, t) {
  if (!curve.length) return 0;
  if (t <= curve[0].t) return curve[0].cents;
  for (let i = 1; i < curve.length; i++) {
    if (t <= curve[i].t) {
      const span = curve[i].t - curve[i - 1].t;
      const amount = span > 0 ? (t - curve[i - 1].t) / span : 1;
      return curve[i - 1].cents + (curve[i].cents - curve[i - 1].cents) * amount;
    }
  }
  return curve[curve.length - 1].cents;
}
export function applyPitchDrift(events, options = {}) {
  const duration = events.reduce((max, e) => Math.max(max, e.start + e.duration), 0);
  const curve = pitchDriftCurve(duration, options);
  return events.map((event) => ({
    ...event,
    detuneCents: (event.detuneCents ?? 0) + driftAt(curve, event.start),
    pitchDriftCentsPerSec: duration > 0 ? (driftAt(curve, event.start + event.duration) - driftAt(curve, event.start)) / event.duration : 0,
  }));
}
export function swingEvents(events, options = {}) {
  const swing = clamp(options.swing ?? 0.08, 0, 0.45);
  const beatSeconds = 60 / (options.bpm ?? 84);
  return events.map((event) => {
    const beatFraction = ((event.beat ?? event.start / beatSeconds) % 1 + 1) % 1;
    const isOffbeat = Math.abs(beatFraction - 0.5) < 0.08;
    return { ...event, start: event.start + (isOffbeat ? swing * beatSeconds * 0.5 : 0) };
  });
}
export function rubatoEvents(events, options = {}) {
  const amount = options.amount ?? 0.05;
  const periodSec = options.periodSec ?? 9;
  const phase = options.phase ?? 0;
  return events.map((event) => {
    const stretch = 1 + amount * Math.sin((2 * Math.PI * event.start) / periodSec + phase);
    return { ...event, start: event.start * stretch, duration: event.duration * stretch };
  });
}
export function breathGaps(events, options = {}) {
  const maxPhraseSec = options.maxPhraseSec ?? 7;
  const gapSec = options.gapSec ?? 0.32;
  const bySection = new Map();
  for (const event of events) {
    if (!bySection.has(event.section)) bySection.set(event.section, []);
    bySection.get(event.section).push(event);
  }
  const result = [];
  for (const own of bySection.values()) {
    const sorted = own.slice().sort((a, b) => a.start - b.start);
    let phraseStart = sorted.length ? sorted[0].start : 0;
    let shift = 0;
    for (const event of sorted) {
      if (event.start + shift - phraseStart > maxPhraseSec) {
        shift += gapSec;
        phraseStart = event.start + shift;
      }
      result.push({ ...event, start: event.start + shift });
    }
  }
  return result.sort((a, b) => a.start - b.start);
}
export function intonationAdjust(events, options = {}) {
  const justRatios = { 0: 0, 3: 16, 4: -14, 7: 2, 9: -16, 10: -31, 11: -12 };
  const amount = clamp01(options.amount ?? 0.55);
  const tonicPc = options.tonicPc ?? 0;
  return events.map((event) => {
    const degree = ((event.midi - tonicPc) % 12 + 12) % 12;
    const correction = (justRatios[degree] ?? 0) * amount;
    return { ...event, detuneCents: (event.detuneCents ?? 0) + correction, justIntonationCents: correction };
  });
}
