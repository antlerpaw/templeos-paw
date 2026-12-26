import { clamp, dbToGain, mixInto, panLaw, SeededRandom, hashString } from "./util.mjs";
import { Orchestra } from "./instruments.mjs";
import { renderPizzicato, renderSpiccato } from "./karplus.mjs";
import { renderBowedNote } from "./bowed.mjs";
import { articulationParams } from "./score.mjs";
import { ConvolutionReverb } from "./reverb.mjs";
import { Compressor, Limiter, encodeWav, stereoPlacement } from "./mixer.mjs";
import { analyzeBuffer } from "./fft.mjs";
export function renderVoice(note, {
  instrument = "violin",
  durationSeconds = 1,
  sampleRate = 44100,
  detuneCents = 0,
  vibratoRate = null,
  vibratoDepthCents = null,
  seed = 1,
  legatoFrom = false,
} = {}) {
  const articulation = note.articulation || "arco";
  const params = articulationParams(articulation);
  const velocity = clamp(Math.round(note.velocity * params.velocityFactor), 1, 127);
  const audibleDuration = Math.max(0.03, durationSeconds * params.lengthFactor);
  if (articulation === "pizzicato") {
    return renderPizzicato({
      midi: note.midi,
      velocity,
      duration: Math.max(audibleDuration, 0.7),
      sampleRate,
      instrument,
      detuneCents: detuneCents + (note.detuneCents || 0),
      seed,
      snap: false,
    });
  }
  if (articulation === "snapPizzicato") {
    return renderPizzicato({
      midi: note.midi,
      velocity,
      duration: Math.max(audibleDuration, 0.8),
      sampleRate,
      instrument,
      detuneCents: detuneCents + (note.detuneCents || 0),
      seed,
      snap: true,
    });
  }
  if (articulation === "spiccato" || articulation === "colLegno") {
    return renderSpiccato({
      midi: note.midi,
      velocity,
      duration: Math.max(0.12, audibleDuration),
      sampleRate,
      instrument,
      detuneCents: detuneCents + (note.detuneCents || 0),
      seed,
    });
  }
  const isGliss = articulation === "glissando" || articulation === "portamento" || note.glissando;
  return renderBowedNote({
    midi: note.midi,
    endMidi: note.endMidi,
    velocity,
    duration: audibleDuration,
    sampleRate,
    instrument,
    detuneCents: detuneCents + (note.detuneCents || 0),
    seed,
    articulation,
    vibrato: note.vibrato === null || note.vibrato === undefined ? params.vibrato : note.vibrato,
    vibratoRate,
    vibratoDepthCents,
    tremoloRate: articulation === "tremolo" ? (note.tremoloRate || 11) : (note.tremoloRate || 0),
    tremoloDepth: articulation === "tremolo" ? 0.74 : 0,
    glissando: isGliss ? (note.glissando || {}) : null,
    harmonicPartial: articulation === "harmonic" ? (note.harmonicPartial || 2) : (note.harmonicPartial || 0),
    sulPonticello: articulation === "sulPonticello",
    sulTasto: articulation === "sulTasto",
    legatoFrom: legatoFrom || note.tieFromPrevious,
  });
}
export function groupChords(notes) {
  const groups = new Map();
  for (const note of notes) {
    const key = note.startBeat.toFixed(6);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(note);
  }
  return [...groups.values()].map((group) => group.sort((a, b) => a.midi - b.midi));
}
export function renderPart(part, {
  sampleRate = 44100,
  tempoMap,
  section = null,
  maxPlayersPerNote = 6,
  seed = 100,
  solo = false,
} = {}) {
  if (!tempoMap) throw new TypeError("tempoMap required");
  const durationSeconds = tempoMap.beatToSeconds(part.durationBeats()) + 1.2;
  const length = Math.max(1, Math.ceil(durationSeconds * sampleRate));
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const pan = part.pan === null || part.pan === undefined ? (section ? section.pan : 0) : part.pan;
  const depth = part.depth === null || part.depth === undefined ? (section ? section.depth : 0.3) : part.depth;
  const placement = stereoPlacement({ pan, depth, sampleRate });
  const partGain = dbToGain(part.gainDb || 0);
  const chords = groupChords(part.notes);
  const rng = new SeededRandom(seed + hashString(part.name));
  let voicesRendered = 0;
  for (const chord of chords) {
    chord.forEach((note, chordIndex) => {
      const startSeconds = tempoMap.beatToSeconds(note.startBeat + (note.timingOffsetBeats || 0));
      const endSeconds = tempoMap.beatToSeconds(note.startBeat + note.durationBeats);
      const noteDuration = Math.max(0.04, endSeconds - startSeconds);
      let players;
      if (solo || !section) {
        players = [{ detuneCents: 0, vibratoRate: null, vibratoDepthCents: null, panOffset: 0, timingOffsetMs: 0, gain: 1, index: 0 }];
      } else {
        const effectiveDivisi = Math.max(part.divisi || 1, chord.length > 1 ? chord.length : 1);
        const previousDivisi = section.divisi;
        section.setDivisi(effectiveDivisi);
        players = section.playersForNote(chordIndex, chord.length, maxPlayersPerNote);
        section.setDivisi(previousDivisi);
      }
      const ensembleGain = players.length > 1 ? 1 / Math.sqrt(players.length) : 1;
      const previousNote = part.notes.find((candidate) => candidate !== note && Math.abs(candidate.endBeat - note.startBeat) < 0.03);
      const legatoFrom = Boolean(previousNote && (previousNote.articulation === "legato" || note.articulation === "legato"));
      for (const player of players) {
        const voiceSeed = seed + hashString(`${part.name}:${note.midi}:${note.startBeat}:${player.index}`) % 100000;
        const buffer = renderVoice(note, {
          instrument: part.instrument,
          durationSeconds: noteDuration,
          sampleRate,
          detuneCents: player.detuneCents,
          vibratoRate: player.vibratoRate,
          vibratoDepthCents: player.vibratoDepthCents,
          seed: voiceSeed,
          legatoFrom,
        });
        voicesRendered++;
        const playerPan = clamp(pan + (player.panOffset || 0), -1, 1);
        const gains = panLaw(playerPan);
        const offset = Math.round(startSeconds * sampleRate + ((player.timingOffsetMs || 0) / 1000) * sampleRate) + placement.delaySamples;
        const gain = partGain * ensembleGain * (player.gain || 1) * placement.gain * 0.62;
        mixInto(left, buffer, offset, gain * gains.left);
        mixInto(right, buffer, offset, gain * gains.right);
      }
    });
  }
  void rng;
  return { left, right, sampleRate, voicesRendered, pan, depth, name: part.name, instrument: part.instrument };
}
export function renderScore(score, {
  sampleRate = 44100,
  orchestra = null,
  layout = "standard",
  maxPlayersPerNote = 5,
  hall = "concert",
  reverbWet = null,
  seed = 2026,
  master = true,
  tailSeconds = null,
} = {}) {
  const ensemble = orchestra || new Orchestra({ seed, layout });
  const scoreSeconds = score.durationSeconds();
  const reverb = hall ? new ConvolutionReverb({ sampleRate, preset: hall, wet: reverbWet, seed }) : null;
  const tail = tailSeconds === null ? (reverb ? Math.min(3.2, reverb.tailSeconds()) : 0.8) : tailSeconds;
  const totalSeconds = scoreSeconds + tail + 0.4;
  const length = Math.max(1, Math.ceil(totalSeconds * sampleRate));
  const dryLeft = new Float32Array(length);
  const dryRight = new Float32Array(length);
  const partRenders = [];
  const anySolo = score.parts.some((part) => part.solo);
  for (const part of score.parts) {
    if (part.muted || (anySolo && !part.solo)) continue;
    const section = ensemble.sections.get(part.instrument) || null;
    const rendered = renderPart(part, {
      sampleRate,
      tempoMap: score.tempoMap,
      section,
      maxPlayersPerNote,
      seed,
    });
    mixInto(dryLeft, rendered.left, 0, 1);
    mixInto(dryRight, rendered.right, 0, 1);
    partRenders.push({
      name: rendered.name,
      instrument: rendered.instrument,
      voicesRendered: rendered.voicesRendered,
      peak: Math.max(...peakOf(rendered.left), ...peakOf(rendered.right)),
    });
  }
  let left = dryLeft;
  let right = dryRight;
  if (reverb) {
    const wet = reverb.processStereo(dryLeft, dryRight);
    left = wet.left.slice(0, length);
    right = wet.right.slice(0, length);
  }
  if (master) {
    const compressor = new Compressor({ sampleRate, thresholdDb: -14, ratio: 2.2, makeupDb: 1 });
    const compressed = compressor.processStereo(left, right);
    const limiter = new Limiter({ ceilingDb: -0.8, lookaheadSamples: 32 });
    const limited = limiter.processStereo(compressed.left, compressed.right);
    left = limited.left;
    right = limited.right;
  }
  return {
    left,
    right,
    sampleRate,
    durationSeconds: length / sampleRate,
    scoreSeconds,
    partRenders,
    analysis: {
      left: analyzeBuffer(left.subarray(0, Math.min(left.length, sampleRate * 4)), sampleRate),
      right: analyzeBuffer(right.subarray(0, Math.min(right.length, sampleRate * 4)), sampleRate),
    },
  };
}
function peakOf(buffer) {
  let value = 0;
  for (let i = 0; i < buffer.length; i++) value = Math.max(value, Math.abs(buffer[i]));
  return [value];
}
export function renderScoreToWav(score, options = {}) {
  const rendered = renderScore(score, options);
  const wav = encodeWav({ left: rendered.left, right: rendered.right, sampleRate: rendered.sampleRate, bitDepth: options.bitDepth || 16 });
  return { wav, ...rendered };
}
export function renderStem(part, score, options = {}) {
  const sampleRate = options.sampleRate || 44100;
  const ensemble = options.orchestra || new Orchestra({ seed: options.seed || 2026, layout: options.layout || "standard" });
  const section = ensemble.sections.get(part.instrument) || null;
  return renderPart(part, {
    sampleRate,
    tempoMap: score.tempoMap,
    section,
    maxPlayersPerNote: options.maxPlayersPerNote || 5,
    seed: options.seed || 2026,
    solo: options.solo || false,
  });
}
export function estimateRenderCost(score, { maxPlayersPerNote = 5, sampleRate = 44100 } = {}) {
  let voices = 0;
  let voiceSeconds = 0;
  for (const part of score.parts) {
    for (const note of part.notes) {
      const players = Math.min(maxPlayersPerNote, 14);
      voices += players;
      voiceSeconds += players * (note.durationBeats * 60 / score.tempoMap.bpmAtBeat(note.startBeat) + 0.16);
    }
  }
  return {
    notes: score.noteCount(),
    voices,
    voiceSeconds,
    estimatedSamples: Math.round(voiceSeconds * sampleRate),
    estimatedSecondsAtRealtimeFactor: voiceSeconds / 18,
  };
}
