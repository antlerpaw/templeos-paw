export const DEFAULT_PPQ = 480;
export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const NOTE_NAMES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
export function clamp(value, min, max) {
  if (!Number.isFinite(value)) throw new TypeError(`clamp: non-finite value ${value}`);
  if (min > max) throw new RangeError(`clamp: min ${min} greater than max ${max}`);
  return value < min ? min : value > max ? max : value;
}
export function clampInt(value, min, max) {
  return Math.round(clamp(value, min, max));
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function inverseLerp(a, b, value) {
  if (a === b) return 0;
  return (value - a) / (b - a);
}
export function remap(value, inMin, inMax, outMin, outMax) {
  return lerp(outMin, outMax, inverseLerp(inMin, inMax, value));
}
export function smoothstep(edge0, edge1, x) {
  const t = clamp(inverseLerp(edge0, edge1, x), 0, 1);
  return t * t * (3 - 2 * t);
}
export function smootherstep(edge0, edge1, x) {
  const t = clamp(inverseLerp(edge0, edge1, x), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}
export function dbToGain(db) {
  if (db === -Infinity) return 0;
  return Math.pow(10, db / 20);
}
export function gainToDb(gain) {
  if (gain <= 0) return -Infinity;
  return 20 * Math.log10(gain);
}
export function midiToFreq(pitch, tuningA4 = 440) {
  return tuningA4 * Math.pow(2, (pitch - 69) / 12);
}
export function freqToMidi(freq, tuningA4 = 440) {
  if (freq <= 0) throw new RangeError(`freqToMidi: freq must be positive, got ${freq}`);
  return 69 + 12 * Math.log2(freq / tuningA4);
}
export function freqToMidiRounded(freq, tuningA4 = 440) {
  const exact = freqToMidi(freq, tuningA4);
  const pitch = Math.round(exact);
  return { pitch, cents: Math.round((exact - pitch) * 100), exact };
}
export function pitchClass(pitch) {
  return ((Math.round(pitch) % 12) + 12) % 12;
}
export function octaveOf(pitch) {
  return Math.floor(pitch / 12) - 1;
}
export function noteName(pitch, { flats = false, octave = true } = {}) {
  const table = flats ? NOTE_NAMES_FLAT : NOTE_NAMES;
  const name = table[pitchClass(pitch)];
  return octave ? `${name}${octaveOf(pitch)}` : name;
}
const NAME_TO_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export function parseNoteName(text) {
  if (typeof text !== "string") throw new TypeError("parseNoteName: expected string");
  const match = /^([A-Ga-g])([#b♯♭x]*)(-?\d+)?$/.exec(text.trim());
  if (!match) throw new SyntaxError(`parseNoteName: cannot parse "${text}"`);
  let pc = NAME_TO_PC[match[1].toUpperCase()];
  for (const ch of match[2]) {
    if (ch === "#" || ch === "♯") pc += 1;
    else if (ch === "b" || ch === "♭") pc -= 1;
    else if (ch === "x") pc += 2;
  }
  const octave = match[3] === undefined ? 4 : Number.parseInt(match[3], 10);
  const pitch = (octave + 1) * 12 + pc;
  if (pitch < 0 || pitch > 127) throw new RangeError(`parseNoteName: "${text}" -> ${pitch} outside 0..127`);
  return pitch;
}
export function isBlackKey(pitch) {
  return [1, 3, 6, 8, 10].includes(pitchClass(pitch));
}
export function centsBetween(freqA, freqB) {
  return 1200 * Math.log2(freqB / freqA);
}
export function detuneFreq(freq, cents) {
  return freq * Math.pow(2, cents / 1200);
}
export class SeededRandom {
  #state;
  constructor(seed = 1) {
    this.#state = (seed >>> 0) || 0x9e3779b9;
  }
  nextUint32() {
    let x = this.#state;
    x ^= x << 13;
    x >>>= 0;
    x ^= x >> 17;
    x ^= x << 5;
    x >>>= 0;
    this.#state = x;
    return x;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  range(min, max) {
    return min + this.next() * (max - min);
  }
  int(min, maxInclusive) {
    return min + Math.floor(this.next() * (maxInclusive - min + 1));
  }
  pick(array) {
    if (array.length === 0) throw new RangeError("SeededRandom.pick: empty array");
    return array[Math.floor(this.next() * array.length)];
  }
  shuffle(array) {
    const out = [...array];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  chance(probability) {
    return this.next() < probability;
  }
  gaussian(mean = 0, stdDev = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return mean + stdDev * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  fork() {
    return new SeededRandom(this.nextUint32());
  }
  get state() {
    return this.#state;
  }
  set state(value) {
    this.#state = (value >>> 0) || 0x9e3779b9;
  }
}
let idCounter = 0;
export function nextId(prefix = "id") {
  idCounter += 1;
  return `${prefix}-${idCounter.toString(36)}`;
}
export function resetIdCounter(value = 0) {
  idCounter = value;
}
export function deepClone(value) {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof Float32Array) return new Float32Array(value);
  if (Array.isArray(value)) return value.map((item) => deepClone(item));
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = deepClone(item);
  return out;
}
export function sortBy(array, keyFn) {
  return [...array].sort((a, b) => {
    const ka = keyFn(a);
    const kb = keyFn(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}
export function binarySearch(sorted, target, keyFn = (x) => x) {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const key = keyFn(sorted[mid]);
    if (key === target) return mid;
    if (key < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -lo - 1;
}
export function insertionIndex(sorted, target, keyFn = (x) => x) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keyFn(sorted[mid]) < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
export function gcd(a, b) {
  a = Math.abs(Math.round(a));
  b = Math.abs(Math.round(b));
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}
export function lcm(a, b) {
  if (a === 0 || b === 0) return 0;
  return Math.abs(a * b) / gcd(a, b);
}
export function ticksPerBeat(ppq = DEFAULT_PPQ) {
  return ppq;
}
export function beatsToTicks(beats, ppq = DEFAULT_PPQ) {
  return Math.round(beats * ppq);
}
export function ticksToBeats(ticks, ppq = DEFAULT_PPQ) {
  return ticks / ppq;
}
export function barsToTicks(bars, beatsPerBar = 4, ppq = DEFAULT_PPQ) {
  return Math.round(bars * beatsPerBar * ppq);
}
export function gridTicks(division, ppq = DEFAULT_PPQ) {
  const table = { "1/1": 4, "1/2": 2, "1/4": 1, "1/8": 0.5, "1/16": 0.25, "1/32": 0.125, "1/64": 0.0625 };
  if (division in table) return Math.max(1, Math.round(table[division] * ppq));
  const triplet = /^1\/(4|8|16|32)t$/.exec(division);
  if (triplet) return Math.max(1, Math.round((ppq * 4) / Number(triplet[1]) / 3 * 2));
  const dotted = /^1\/(2|4|8|16)\.$/.exec(division);
  if (dotted) return Math.max(1, Math.round(((ppq * 4) / Number(dotted[1])) * 1.5));
  throw new RangeError(`gridTicks: unknown division "${division}"`);
}
export function snapToGrid(tick, grid, offset = 0) {
  if (grid <= 0) throw new RangeError("snapToGrid: grid must be positive");
  return offset + Math.round((tick - offset) / grid) * grid;
}
export function formatTicks(tick, ppq = DEFAULT_PPQ, beatsPerBar = 4) {
  const barTicks = ppq * beatsPerBar;
  const bar = Math.floor(tick / barTicks);
  const withinBar = tick - bar * barTicks;
  const beat = Math.floor(withinBar / ppq);
  const sub = withinBar - beat * ppq;
  return `${bar + 1}.${beat + 1}.${String(sub).padStart(3, "0")}`;
}
export function formatSeconds(seconds) {
  const sign = seconds < 0 ? "-" : "";
  const abs = Math.abs(seconds);
  const minutes = Math.floor(abs / 60);
  const secs = abs - minutes * 60;
  return `${sign}${minutes}:${secs.toFixed(3).padStart(6, "0")}`;
}
export function assertPitch(pitch, label = "pitch") {
  if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) {
    throw new RangeError(`${label} must be integer 0..127, got ${pitch}`);
  }
  return pitch;
}
export function assertVelocity(velocity, label = "velocity") {
  if (!Number.isFinite(velocity) || velocity < 0 || velocity > 127) {
    throw new RangeError(`${label} must be 0..127, got ${velocity}`);
  }
  return Math.round(velocity);
}
export function assertChannel(channel) {
  if (!Number.isInteger(channel) || channel < 0 || channel > 15) {
    throw new RangeError(`channel must be integer 0..15, got ${channel}`);
  }
  return channel;
}
export function validateNote(note) {
  if (note === null || typeof note !== "object") throw new TypeError("note must be an object");
  assertPitch(note.pitch);
  if (!Number.isFinite(note.start) || note.start < 0) throw new RangeError(`note.start must be >= 0, got ${note.start}`);
  if (!Number.isFinite(note.duration) || note.duration <= 0) throw new RangeError(`note.duration must be > 0, got ${note.duration}`);
  if (note.velocity !== undefined) assertVelocity(note.velocity);
  if (note.channel !== undefined) assertChannel(note.channel);
  return note;
}
export function normalizeNote(note, defaults = {}) {
  validateNote({ velocity: 100, channel: 0, ...defaults, ...note });
  return {
    id: note.id ?? defaults.id ?? nextId("note"),
    pitch: note.pitch,
    start: Math.round(note.start),
    duration: Math.max(1, Math.round(note.duration)),
    velocity: clampInt(note.velocity ?? defaults.velocity ?? 100, 1, 127),
    channel: note.channel ?? defaults.channel ?? 0,
    ...(note.muted !== undefined ? { muted: Boolean(note.muted) } : {}),
  };
}
export function noteEnd(note) {
  return note.start + note.duration;
}
export function notesOverlap(a, b) {
  return a.start < noteEnd(b) && b.start < noteEnd(a);
}
export function compareNotes(a, b) {
  if (a.start !== b.start) return a.start - b.start;
  if (a.pitch !== b.pitch) return a.pitch - b.pitch;
  return noteEnd(a) - noteEnd(b);
}
export function sortNotes(notes) {
  return [...notes].sort(compareNotes);
}
export function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join(" ");
}
export function concatBytes(chunks) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
