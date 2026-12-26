import { mod, clamp, pitchClass } from "./theory.mjs";
import { degreeToMidi, getScale, midiToDegree, quantizeToScale } from "./scales.mjs";
export class MarkovChain {
  constructor(order = 1) {
    this.order = Math.max(1, order);
    this.transitions = new Map();
    this.starts = [];
    this.vocabulary = new Set();
  }
  key(state) {
    return state.join(",");
  }
  train(sequence) {
    if (!Array.isArray(sequence) || sequence.length <= this.order) return this;
    this.starts.push(sequence.slice(0, this.order));
    for (const item of sequence) this.vocabulary.add(item);
    for (let i = 0; i + this.order < sequence.length; i++) {
      const state = sequence.slice(i, i + this.order);
      const next = sequence[i + this.order];
      const key = this.key(state);
      if (!this.transitions.has(key)) this.transitions.set(key, new Map());
      const bucket = this.transitions.get(key);
      bucket.set(next, (bucket.get(next) ?? 0) + 1);
    }
    return this;
  }
  trainMany(sequences) {
    for (const sequence of sequences) this.train(sequence);
    return this;
  }
  probabilities(state) {
    const bucket = this.transitions.get(this.key(state.slice(-this.order)));
    if (!bucket) return [];
    const total = [...bucket.values()].reduce((a, b) => a + b, 0);
    return [...bucket.entries()].map(([value, count]) => ({ value, probability: count / total, count }));
  }
  next(rng, state, temperature = 1) {
    const options = this.probabilities(state);
    if (!options.length) return null;
    const weights = options.map((option) => Math.pow(option.probability, 1 / Math.max(0.05, temperature)));
    return rng.weighted(options.map((option) => option.value), weights);
  }
  generate(rng, length, start = null, temperature = 1) {
    if (length <= 0) return [];
    let state = start ? [...start] : [...(this.starts.length ? rng.pick(this.starts) : [])];
    const out = [...state];
    while (out.length < length) {
      const value = this.next(rng, state, temperature);
      if (value === null) break;
      out.push(value);
      state = [...state.slice(1), value];
      if (state.length > this.order) state = state.slice(-this.order);
    }
    return out.slice(0, length);
  }
  entropy(state) {
    return -this.probabilities(state)
      .reduce((sum, option) => sum + option.probability * Math.log2(option.probability), 0);
  }
  size() {
    return { states: this.transitions.size, vocabulary: this.vocabulary.size, starts: this.starts.length };
  }
  toJSON() {
    return {
      order: this.order, starts: this.starts,
      transitions: [...this.transitions.entries()].map(([key, bucket]) => [key, [...bucket.entries()]]),
    };
  }
  static fromJSON(data) {
    const chain = new MarkovChain(data.order);
    chain.starts = data.starts;
    for (const [key, entries] of data.transitions) {
      chain.transitions.set(key, new Map(entries));
      for (const [value] of entries) chain.vocabulary.add(value);
    }
    return chain;
  }
}
export const MELODY_CORPUS = [
  [0, 2, 4, 2, 0, 2, 4, 7, 4, 2, 0],
  [4, 4, 5, 7, 7, 5, 4, 2, 0, 0, 2, 4, 4, 2, 2],
  [0, 0, 7, 7, 9, 9, 7, 5, 5, 4, 4, 2, 2, 0],
  [7, 4, 2, 4, 5, 4, 2, 0, 2, 4, 0],
  [0, 4, 7, 4, 9, 7, 4, 5, 4, 2, 0],
  [2, 4, 5, 4, 2, 0, 2, 4, 7, 9, 7, 4],
  [9, 7, 5, 7, 4, 2, 4, 5, 2, 0],
  [0, 2, 3, 5, 3, 2, 0, 2, 3, 7, 5, 3],
];
export function trainMelodyMarkov(order = 2, corpus = MELODY_CORPUS) {
  return new MarkovChain(order).trainMany(corpus);
}
export function intervalsOf(notes) {
  return notes.slice(1).map((note, i) => note - notes[i]);
}
export function notesFromIntervals(start, intervals) {
  const notes = [start];
  for (const interval of intervals) notes.push(notes[notes.length - 1] + interval);
  return notes;
}
export function generateMarkovMelody(rng, options = {}) {
  const {
    length = 16, rootMidi = 60, scaleName = "major", order = 2,
    temperature = 1, corpus = MELODY_CORPUS, endOnTonic = true, range = [55, 84],
  } = options;
  const chain = trainMelodyMarkov(order, corpus);
  let degrees = chain.generate(rng, length, null, temperature);
  while (degrees.length < length) degrees.push(rng.int(0, getScale(scaleName).length - 1));
  if (endOnTonic && degrees.length) degrees[degrees.length - 1] = 0;
  if (degrees.length > 1 && endOnTonic) degrees[degrees.length - 2] = rng.pick([1, 4, 6]);
  return degrees.map((degree) => {
    let note = degreeToMidi(rootMidi, degree, scaleName);
    while (note < range[0]) note += 12;
    while (note > range[1]) note -= 12;
    return note;
  });
}
export function generateStepwiseMelody(rng, options = {}) {
  const {
    length = 16, rootMidi = 60, scaleName = "major",
    leapProbability = 0.18, restProbability = 0, startDegree = 0,
  } = options;
  const notes = [];
  let degree = startDegree;
  let direction = 1;
  for (let i = 0; i < length; i++) {
    if (restProbability && rng.bool(restProbability)) {
      notes.push(null);
      continue;
    }
    notes.push(degreeToMidi(rootMidi, degree, scaleName));
    if (rng.bool(0.22)) direction *= -1;
    const step = rng.bool(leapProbability)
      ? rng.pick([2, 3, 4, -2, -3]) * direction
      : rng.pick([-2, -1, -1, 0, 1, 1, 2]) * (rng.bool(0.7) ? direction : 1);
    degree = clamp(degree + step, -2, getScale(scaleName).length + 4);
    if (degree > getScale(scaleName).length + 2) direction = -1;
    if (degree < 0) direction = 1;
  }
  if (notes.length && notes[notes.length - 1] !== null) notes[notes.length - 1] = rootMidi;
  return notes;
}
export function motifVariations(motif, rootMidi = 60, scaleName = "major") {
  const degrees = motif.map((note) => midiToDegree(note, rootMidi, scaleName) ?? 0);
  return {
    original: [...motif],
    transposedUp: degrees.map((degree) => degreeToMidi(rootMidi, degree + 2, scaleName)),
    transposedDown: degrees.map((degree) => degreeToMidi(rootMidi, degree - 2, scaleName)),
    inverted: degrees.map((degree) => degreeToMidi(rootMidi, degrees[0] * 2 - degree, scaleName)),
    retrograde: [...motif].reverse(),
    augmentedDegrees: degrees.map((degree) => degreeToMidi(rootMidi, degree * 1, scaleName)),
    sequence: [0, 1, 2].flatMap((shift) =>
      degrees.map((degree) => degreeToMidi(rootMidi, degree + shift, scaleName))),
  };
}
export function applyContour(notes, contour = "arch", rootMidi = 60, scaleName = "major") {
  const length = notes.length;
  return notes.map((note, i) => {
    const position = length > 1 ? i / (length - 1) : 0;
    let lift = 0;
    if (contour === "arch") lift = Math.round(Math.sin(position * Math.PI) * 4);
    if (contour === "rising") lift = Math.round(position * 5);
    if (contour === "falling") lift = Math.round((1 - position) * 5);
    if (contour === "valley") lift = Math.round((1 - Math.sin(position * Math.PI)) * 4);
    if (contour === "wave") lift = Math.round(Math.sin(position * Math.PI * 4) * 2);
    const degree = midiToDegree(quantizeToScale(note, rootMidi, scaleName), rootMidi, scaleName) ?? 0;
    return degreeToMidi(rootMidi, degree + lift - 2, scaleName);
  });
}
export function phraseMelody(rng, options = {}) {
  const { bars = 4, notesPerBar = 8, rootMidi = 60, scaleName = "major" } = options;
  const question = generateMarkovMelody(rng, {
    length: Math.floor(bars * notesPerBar / 2), rootMidi, scaleName, endOnTonic: false,
  });
  const answerSeed = question.slice(0, Math.ceil(question.length / 2));
  const answer = [...answerSeed];
  while (answer.length < bars * notesPerBar - question.length) {
    answer.push(degreeToMidi(rootMidi, rng.pick([0, 1, 2, 4]), scaleName));
  }
  answer[answer.length - 1] = rootMidi;
  return [...question, ...answer];
}
export function callAndResponse(rng, options = {}) {
  const call = generateStepwiseMelody(rng, { ...options, length: options.length ?? 8 });
  const response = call.map((note, i) => {
    if (note === null) return null;
    if (i === call.length - 1) return options.rootMidi ?? 60;
    return quantizeToScale(note + (i % 2 ? -2 : 2), options.rootMidi ?? 60, options.scaleName ?? "major");
  });
  return { call, response, combined: [...call, ...response] };
}
export function ornamentMelody(rng, notes, options = {}) {
  const { probability = 0.25, rootMidi = 60, scaleName = "major" } = options;
  const out = [];
  for (const note of notes) {
    if (note !== null && rng.bool(probability)) {
      const degree = midiToDegree(quantizeToScale(note, rootMidi, scaleName), rootMidi, scaleName) ?? 0;
      const type = rng.pick(["mordent", "turn", "grace", "trill"]);
      if (type === "mordent") out.push(note, degreeToMidi(rootMidi, degree + 1, scaleName), note);
      else if (type === "turn") out.push(
        degreeToMidi(rootMidi, degree + 1, scaleName), note,
        degreeToMidi(rootMidi, degree - 1, scaleName), note);
      else if (type === "grace") out.push(degreeToMidi(rootMidi, degree - 1, scaleName), note);
      else out.push(note, degreeToMidi(rootMidi, degree + 1, scaleName),
        note, degreeToMidi(rootMidi, degree + 1, scaleName), note);
    } else {
      out.push(note);
    }
  }
  return out;
}
export function snapToChordTones(notes, chords, notesPerChord = 4) {
  return notes.map((note, i) => {
    if (note === null) return null;
    const chord = chords[Math.floor(i / notesPerChord) % chords.length];
    const chordPcs = chord.pitchClasses ??
      (chord.notes ? chord.notes.map(pitchClass) : [mod(chord.rootPc, 12)]);
    if (i % notesPerChord !== 0) return note;
    const candidates = chordPcs.map((pc) => {
      let candidate = note - mod(note - pc, 12);
      if (Math.abs(candidate + 12 - note) < Math.abs(candidate - note)) candidate += 12;
      return candidate;
    });
    return candidates.sort((a, b) => Math.abs(a - note) - Math.abs(b - note))[0];
  });
}
export function melodyStats(notes) {
  const pitched = notes.filter((note) => note !== null && note !== undefined);
  const intervals = intervalsOf(pitched);
  return {
    count: pitched.length,
    rests: notes.length - pitched.length,
    range: pitched.length ? Math.max(...pitched) - Math.min(...pitched) : 0,
    mean: pitched.length ? pitched.reduce((a, b) => a + b, 0) / pitched.length : 0,
    leaps: intervals.filter((interval) => Math.abs(interval) > 4).length,
    steps: intervals.filter((interval) => Math.abs(interval) <= 2 && interval !== 0).length,
    repeats: intervals.filter((interval) => interval === 0).length,
    uniquePitches: new Set(pitched).size,
    largestLeap: intervals.length ? Math.max(...intervals.map(Math.abs)) : 0,
  };
}
export function repairMelody(notes, options = {}) {
  const { maxLeap = 12, range = [48, 88], rootMidi = 60, scaleName = "major" } = options;
  const out = [];
  let previous = null;
  for (const raw of notes) {
    if (raw === null) {
      out.push(null);
      continue;
    }
    let note = quantizeToScale(raw, rootMidi, scaleName);
    while (note < range[0]) note += 12;
    while (note > range[1]) note -= 12;
    if (previous !== null && Math.abs(note - previous) > maxLeap) {
      note = quantizeToScale(previous + Math.sign(note - previous) * maxLeap, rootMidi, scaleName);
    }
    out.push(note);
    previous = note;
  }
  return out;
}
export function harmonizeMelody(notes, intervalDegrees = 2, rootMidi = 60, scaleName = "major") {
  return notes.map((note) => {
    if (note === null) return null;
    const degree = midiToDegree(quantizeToScale(note, rootMidi, scaleName), rootMidi, scaleName) ?? 0;
    return degreeToMidi(rootMidi, degree + intervalDegrees, scaleName);
  });
}
export function bassLineFromChords(chords, pattern = "rootFifth") {
  const line = [];
  for (const chord of chords) {
    const root = 36 + mod(chord.rootPc, 12);
    const adjusted = root < 40 ? root + 12 : root;
    if (pattern === "root") line.push(adjusted);
    else if (pattern === "walking") line.push(adjusted, adjusted + 4, adjusted + 7, adjusted + 11);
    else if (pattern === "octave") line.push(adjusted, adjusted + 12, adjusted, adjusted + 12);
    else if (pattern === "syncopated") line.push(adjusted, null, adjusted + 7, adjusted);
    else line.push(adjusted, adjusted + 7);
  }
  return line;
}
export function generateMelody(rng, options = {}) {
  const method = options.method ?? "markov";
  let notes;
  if (method === "stepwise") notes = generateStepwiseMelody(rng, options);
  else if (method === "phrase") notes = phraseMelody(rng, options);
  else notes = generateMarkovMelody(rng, options);
  notes = repairMelody(notes, options);
  if (options.chords) notes = snapToChordTones(notes, options.chords, options.notesPerChord ?? 4);
  if (options.ornaments) notes = ornamentMelody(rng, notes, options);
  return notes;
}
