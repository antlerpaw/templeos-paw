// Rhythm: durations as fractions of a whole note, meter, tuplets, quantization.
export const PPQ = 480;
export function gcd(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) { [a, b] = [b, a % b]; } return a || 1; }
export function lcm(a, b) { return (a / gcd(a, b)) * b; }
export function makeFraction(numerator, denominator = 1) {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || denominator === 0) throw new RangeError('fraction needs integers');
  let n = numerator; let d = denominator;
  if (d < 0) { n = -n; d = -d; }
  const g = gcd(n, d);
  return Object.freeze({ numerator: n / g, denominator: d / g, value: n / d });
}
export function fractionValue(f) { return typeof f === 'number' ? f : f.numerator / f.denominator; }
export function addFractions(a, b) { return makeFraction(a.numerator * b.denominator + b.numerator * a.denominator, a.denominator * b.denominator); }
export function subtractFractions(a, b) { return makeFraction(a.numerator * b.denominator - b.numerator * a.denominator, a.denominator * b.denominator); }
export function multiplyFraction(a, b) { const bf = typeof b === 'number' ? makeFraction(b) : b; return makeFraction(a.numerator * bf.numerator, a.denominator * bf.denominator); }
export function compareFractions(a, b) { return a.numerator * b.denominator - b.numerator * a.denominator; }
export function fractionToString(f) { return f.denominator === 1 ? String(f.numerator) : `${f.numerator}/${f.denominator}`; }
export function parseFraction(text) {
  const m = String(text).trim().match(/^(-?\d+)(?:\/(\d+))?$/);
  if (!m) throw new SyntaxError(`cannot parse fraction: ${text}`);
  return makeFraction(Number(m[1]), m[2] ? Number(m[2]) : 1);
}
export function approximateFraction(value, maxDenominator = 64) {
  let best = makeFraction(Math.round(value), 1);
  let bestErr = Math.abs(value - best.value);
  for (let d = 1; d <= maxDenominator; d++) {
    const n = Math.round(value * d);
    const err = Math.abs(value - n / d);
    if (err < bestErr - 1e-12) { best = makeFraction(n, d); bestErr = err; }
  }
  return best;
}
export const DURATIONS = Object.freeze({
  longa: makeFraction(4), breve: makeFraction(2), whole: makeFraction(1), half: makeFraction(1, 2),
  quarter: makeFraction(1, 4), eighth: makeFraction(1, 8), sixteenth: makeFraction(1, 16),
  thirtySecond: makeFraction(1, 32), sixtyFourth: makeFraction(1, 64), oneTwentyEighth: makeFraction(1, 128),
});
export const DURATION_ALIASES = Object.freeze({
  semibreve: 'whole', minim: 'half', crotchet: 'quarter', quaver: 'eighth', semiquaver: 'sixteenth',
  demisemiquaver: 'thirtySecond', w: 'whole', h: 'half', q: 'quarter', e: 'eighth', s: 'sixteenth', t: 'thirtySecond',
  '1': 'whole', '2': 'half', '4': 'quarter', '8': 'eighth', '16': 'sixteenth', '32': 'thirtySecond', '64': 'sixtyFourth',
});
export function durationFraction(name) {
  const key = DURATIONS[name] ? name : DURATION_ALIASES[String(name).toLowerCase()] ?? DURATION_ALIASES[name];
  if (!key || !DURATIONS[key]) throw new RangeError(`unknown duration: ${name}`);
  return DURATIONS[key];
}
export function dotted(fraction, dots = 1) {
  let result = fraction; let add = fraction;
  for (let i = 0; i < dots; i++) { add = makeFraction(add.numerator, add.denominator * 2); result = addFractions(result, add); }
  return result;
}
export function parseDuration(text) {
  const raw = String(text).trim();
  const tuplet = raw.match(/^(.+?)\*(\d+)\/(\d+)$/);
  if (tuplet) return multiplyFraction(parseDuration(tuplet[1]), makeFraction(Number(tuplet[2]), Number(tuplet[3])));
  const frac = raw.match(/^(\d+)\/(\d+)(\.*)$/);
  if (frac) return dotted(makeFraction(Number(frac[1]), Number(frac[2])), frac[3].length);
  const m = raw.match(/^([A-Za-z]+|\d+)(\.*)$/);
  if (!m) throw new SyntaxError(`cannot parse duration: ${text}`);
  return dotted(durationFraction(m[1]), m[2].length);
}
export function durationName(fraction) {
  const entries = Object.entries(DURATIONS);
  for (const [name, f] of entries) if (compareFractions(f, fraction) === 0) return name;
  for (const [name, f] of entries) for (let dots = 1; dots <= 3; dots++) {
    if (compareFractions(dotted(f, dots), fraction) === 0) return `${name}${'.'.repeat(dots)}`;
  }
  return fractionToString(fraction);
}
export function durationType(fraction) {
  // MusicXML-style type + dots, choosing the largest base that fits exactly.
  const types = [['breve', 2], ['whole', 1], ['half', 2], ['quarter', 4], ['eighth', 8], ['16th', 16], ['32nd', 32], ['64th', 64], ['128th', 128]];
  for (const [type, denom] of types) {
    const base = denom === 2 && type === 'breve' ? makeFraction(2) : makeFraction(1, denom);
    for (let dots = 0; dots <= 3; dots++) if (compareFractions(dotted(base, dots), fraction) === 0) return { type, dots };
  }
  return { type: 'quarter', dots: 0, approximate: true };
}
export function flagsFor(fraction) {
  const v = fractionValue(fraction);
  if (v >= 1 / 4) return 0;
  return Math.max(1, Math.round(Math.log2(1 / (v * 4))));
}
export function isBeamable(fraction) { return fractionValue(fraction) < 1 / 4 && fractionValue(fraction) > 0; }
export function durationToTicks(fraction, ppq = PPQ) { return Math.round(fractionValue(fraction) * 4 * ppq); }
export function ticksToDuration(ticks, ppq = PPQ) { return approximateFraction(ticks / (4 * ppq), 256); }
export function durationToBeats(fraction, beatUnit = 4) { return fractionValue(fraction) * beatUnit; }
export function beatsToDuration(beats, beatUnit = 4) { return approximateFraction(beats / beatUnit, 256); }
export function durationSeconds(fraction, bpm = 120, beatUnit = 4) {
  if (!(bpm > 0)) throw new RangeError('bpm must be positive');
  return durationToBeats(fraction, beatUnit) * (60 / bpm);
}
export function bpmToSecondsPerBeat(bpm) { return 60 / bpm; }
export function secondsToBpm(secondsPerBeat) { return 60 / secondsPerBeat; }
export const TEMPO_MARKS = Object.freeze([
  ['larghissimo', 20], ['grave', 30], ['largo', 45], ['lento', 52], ['adagio', 66], ['andante', 76],
  ['moderato', 108], ['allegretto', 116], ['allegro', 132], ['vivace', 156], ['presto', 176], ['prestissimo', 208],
]);
export function tempoMarkForBpm(bpm) {
  let best = TEMPO_MARKS[0];
  for (const mark of TEMPO_MARKS) if (Math.abs(mark[1] - bpm) < Math.abs(best[1] - bpm)) best = mark;
  return best[0];
}
export function bpmForTempoMark(mark) {
  const found = TEMPO_MARKS.find(([name]) => name === String(mark).toLowerCase());
  if (!found) throw new RangeError(`unknown tempo mark: ${mark}`);
  return found[1];
}
export function makeTimeSignature(numerator, denominator) {
  if (!Number.isInteger(numerator) || numerator < 1 || numerator > 32) throw new RangeError('bad numerator');
  if (![1, 2, 4, 8, 16, 32].includes(denominator)) throw new RangeError('denominator must be a power of two');
  return Object.freeze({ numerator, denominator, measure: makeFraction(numerator, denominator), label: `${numerator}/${denominator}` });
}
export function parseTimeSignature(text) {
  const raw = String(text).trim().toLowerCase();
  if (raw === 'c' || raw === 'common') return makeTimeSignature(4, 4);
  if (raw === 'cut' || raw === 'alla breve' || raw === '¢') return makeTimeSignature(2, 2);
  const m = raw.match(/^(\d+)\/(\d+)$/);
  if (!m) throw new SyntaxError(`cannot parse time signature: ${text}`);
  return makeTimeSignature(Number(m[1]), Number(m[2]));
}
export function isCompoundMeter(ts) { return ts.numerator > 3 && ts.numerator % 3 === 0 && ts.denominator >= 8; }
export function isSimpleMeter(ts) { return !isCompoundMeter(ts); }
export function beatsPerMeasure(ts) { return isCompoundMeter(ts) ? ts.numerator / 3 : ts.numerator; }
export function beatUnitFraction(ts) { return isCompoundMeter(ts) ? makeFraction(3, ts.denominator) : makeFraction(1, ts.denominator); }
export function beatPositions(ts) {
  const unit = beatUnitFraction(ts);
  const out = [];
  let pos = makeFraction(0);
  for (let i = 0; i < beatsPerMeasure(ts); i++) { out.push(pos); pos = addFractions(pos, unit); }
  return out;
}
export function subdivisionsPerBeat(ts) { return isCompoundMeter(ts) ? 3 : 2; }
export function metricAccent(ts, position) {
  const pos = fractionValue(position);
  const measure = fractionValue(ts.measure);
  const within = ((pos % measure) + measure) % measure;
  if (Math.abs(within) < 1e-9) return 3;
  const beat = fractionValue(beatUnitFraction(ts));
  const ratio = within / beat;
  if (Math.abs(ratio - Math.round(ratio)) < 1e-9) return ts.numerator === 4 && Math.round(ratio) === 2 ? 2 : 1;
  const sub = beat / subdivisionsPerBeat(ts);
  if (Math.abs(within / sub - Math.round(within / sub)) < 1e-9) return 0.5;
  return 0;
}
export function isDownbeat(ts, position) { return metricAccent(ts, position) === 3; }
export function isSyncopated(ts, onset, duration) {
  const startAccent = metricAccent(ts, onset);
  const end = addFractions(onset, duration);
  const nextBeat = beatPositions(ts).map((b) => fractionValue(b)).find((b) => b > fractionValue(onset) + 1e-9);
  return startAccent < 1 && nextBeat !== undefined && fractionValue(end) > nextBeat + 1e-9;
}
export function tupletDuration(baseFraction, actualNotes, normalNotes) {
  return multiplyFraction(baseFraction, makeFraction(normalNotes, actualNotes));
}
export function triplet(baseFraction) { return tupletDuration(baseFraction, 3, 2); }
export function quintuplet(baseFraction) { return tupletDuration(baseFraction, 5, 4); }
export function makeTuplet(count, baseName = 'eighth') {
  const normal = count === 3 ? 2 : count === 5 || count === 6 || count === 7 ? 4 : count === 9 ? 8 : count - 1;
  const each = tupletDuration(durationFraction(baseName), count, normal);
  return { count, normal, each, total: multiplyFraction(each, count) };
}
export function splitDuration(fraction, maxFraction) {
  const out = [];
  let remaining = fraction;
  while (compareFractions(remaining, maxFraction) > 0) { out.push(maxFraction); remaining = subtractFractions(remaining, maxFraction); }
  if (remaining.numerator > 0) out.push(remaining);
  return out;
}
export function decomposeDuration(fraction) {
  // Greedy decomposition into dotted/plain note values, largest first.
  const candidates = [];
  for (const [, f] of Object.entries(DURATIONS)) for (let dots = 0; dots <= 1; dots++) candidates.push(dotted(f, dots));
  candidates.sort((a, b) => b.value - a.value);
  const out = [];
  let remaining = fraction;
  let guard = 0;
  while (remaining.numerator > 0 && guard++ < 64) {
    const pick = candidates.find((c) => compareFractions(c, remaining) <= 0);
    if (!pick) break;
    out.push(pick);
    remaining = subtractFractions(remaining, pick);
  }
  return out;
}
export function restsForGap(fraction) { return decomposeDuration(fraction).map((duration) => ({ type: 'rest', duration })); }
export function sumDurations(fractions) { return fractions.reduce((acc, f) => addFractions(acc, f), makeFraction(0)); }
export function measureFill(durations, ts) {
  const total = sumDurations(durations);
  const diff = subtractFractions(ts.measure, total);
  return { total, remaining: diff, complete: diff.numerator === 0, overfull: diff.numerator < 0, underfull: diff.numerator > 0 };
}
export function quantizeDuration(fraction, grid = makeFraction(1, 16)) {
  const units = Math.max(1, Math.round(fractionValue(fraction) / fractionValue(grid)));
  return multiplyFraction(grid, units);
}
export function quantizeOnset(position, grid = makeFraction(1, 16)) {
  const units = Math.round(fractionValue(position) / fractionValue(grid));
  return multiplyFraction(grid, units);
}
export function swingOffset(position, swing = 0.5, subdivision = makeFraction(1, 8)) {
  // swing 0.5 = straight, 0.67 ≈ triplet swing. Odd subdivisions are delayed.
  const unit = fractionValue(subdivision);
  const index = Math.round(fractionValue(position) / unit);
  if (index % 2 === 0) return makeFraction(0);
  const delay = (swing - 0.5) * 2 * unit;
  return approximateFraction(delay, 256);
}
export function applySwing(onset, swing, subdivision) { return addFractions(onset, swingOffset(onset, swing, subdivision)); }
export function humanizeOffset(seed, amountTicks = 8) {
  let x = Math.trunc(seed) || 1;
  x = (x * 1103515245 + 12345) & 0x7fffffff;
  return ((x / 0x7fffffff) * 2 - 1) * amountTicks;
}
export function tieChain(durations) {
  return durations.map((duration, i) => ({ duration, tieStart: i < durations.length - 1, tieStop: i > 0 }));
}
export function mergeTied(events) {
  const out = [];
  for (const event of events) {
    const prev = out[out.length - 1];
    if (prev && event.tieStop && prev.tieStart && prev.type === event.type) {
      prev.duration = addFractions(prev.duration, event.duration);
      prev.tieStart = Boolean(event.tieStart);
      prev.merged = (prev.merged ?? 1) + 1;
    } else out.push({ ...event });
  }
  return out;
}
export function splitAtBarlines(onset, duration, ts) {
  const measureLen = fractionValue(ts.measure);
  const parts = [];
  let pos = fractionValue(onset);
  let remaining = fractionValue(duration);
  let guard = 0;
  while (remaining > 1e-12 && guard++ < 128) {
    const inMeasure = ((pos % measureLen) + measureLen) % measureLen;
    const toBar = measureLen - inMeasure;
    const take = Math.min(remaining, toBar);
    parts.push({ onset: approximateFraction(pos, 512), duration: approximateFraction(take, 512), measureIndex: Math.floor(pos / measureLen) });
    pos += take; remaining -= take;
  }
  return parts.map((p, i) => ({ ...p, tieStart: i < parts.length - 1, tieStop: i > 0 }));
}
export function groupBeams(events, ts) {
  // Group consecutive beamable events within one beat.
  const groups = [];
  let current = [];
  let pos = makeFraction(0);
  const beatLen = fractionValue(beatUnitFraction(ts));
  const flush = () => { if (current.length) groups.push(current); current = []; };
  events.forEach((event, index) => {
    const start = fractionValue(pos);
    const beatIndex = Math.floor(start / beatLen + 1e-9);
    if (!isBeamable(event.duration) || event.type === 'rest') { flush(); groups.push([index]); }
    else {
      if (current.length && Math.floor(fractionValue(current[0].onset) / beatLen + 1e-9) !== beatIndex) flush();
      current.push({ index, onset: pos });
    }
    pos = addFractions(pos, event.duration);
  });
  flush();
  return groups.map((g) => g.map((x) => (typeof x === 'number' ? x : x.index)));
}
export function onsetList(events) {
  let pos = makeFraction(0);
  return events.map((event, index) => {
    const onset = pos;
    pos = addFractions(pos, event.duration);
    return { index, event, onset, end: pos };
  });
}
export function totalDuration(events) { return sumDurations(events.map((e) => e.duration)); }
export function validateMeasure(events, ts) {
  const fill = measureFill(events.map((e) => e.duration), ts);
  const problems = [];
  if (fill.overfull) problems.push(`overfull by ${fractionToString(makeFraction(-fill.remaining.numerator, fill.remaining.denominator))}`);
  if (fill.underfull) problems.push(`underfull by ${fractionToString(fill.remaining)}`);
  events.forEach((e, i) => { if (!e.duration || fractionValue(e.duration) <= 0) problems.push(`event ${i} has non-positive duration`); });
  return { ok: problems.length === 0, ...fill, problems };
}
export function pickupMeasure(events, ts) {
  const fill = measureFill(events.map((e) => e.duration), ts);
  return fill.underfull ? { isPickup: true, complement: fill.remaining } : { isPickup: false, complement: makeFraction(0) };
}
export const COMMON_METERS = Object.freeze(['2/4', '3/4', '4/4', '6/8', '3/8', '2/2', '5/4', '7/8', '9/8', '12/8'].map(parseTimeSignature));
export function meterName(ts) {
  const names = { '2/4': 'march', '3/4': 'waltz', '4/4': 'common time', '6/8': 'compound duple', '9/8': 'compound triple', '12/8': 'compound quadruple', '2/2': 'cut time', '5/4': 'quintuple', '7/8': 'septuple' };
  return names[ts.label] ?? ts.label;
}
export function metronomeClicks(ts, measures = 1, bpm = 120) {
  const clicks = [];
  const beat = beatUnitFraction(ts);
  for (let m = 0; m < measures; m++) {
    for (let b = 0; b < beatsPerMeasure(ts); b++) {
      const onset = addFractions(multiplyFraction(ts.measure, m), multiplyFraction(beat, b));
      clicks.push({ measure: m, beat: b, onset, accent: b === 0, seconds: durationSeconds(onset, bpm, ts.denominator === 8 && isCompoundMeter(ts) ? 4 : ts.denominator) });
    }
  }
  return clicks;
}
export function ritardandoBpm(startBpm, endBpm, progress) { return startBpm + (endBpm - startBpm) * Math.max(0, Math.min(1, progress)); }
export function interpolateTempo(points, position) {
  const sorted = [...points].sort((a, b) => fractionValue(a.onset) - fractionValue(b.onset));
  if (!sorted.length) return 120;
  const pos = fractionValue(position);
  if (pos <= fractionValue(sorted[0].onset)) return sorted[0].bpm;
  for (let i = 1; i < sorted.length; i++) {
    if (pos <= fractionValue(sorted[i].onset)) {
      const a = sorted[i - 1]; const b = sorted[i];
      const span = fractionValue(b.onset) - fractionValue(a.onset);
      const t = span === 0 ? 1 : (pos - fractionValue(a.onset)) / span;
      return a.bpm + (b.bpm - a.bpm) * t;
    }
  }
  return sorted[sorted.length - 1].bpm;
}
