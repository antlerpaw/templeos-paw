import { Rng } from './rng.mjs';
import { argmax, softmaxRowsData } from './tensor.mjs';
export function applyRepetitionPenalty(logits, historyIds, penalty = 1.0) {
  const out = Float64Array.from(logits);
  if (penalty === 1.0) {
    return out;
  }
  if (!(penalty > 0)) {
    throw new RangeError('repetition penalty must be positive');
  }
  const seen = new Set(historyIds);
  for (const id of seen) {
    if (id < 0 || id >= out.length) {
      continue;
    }
    if (out[id] > 0) {
      out[id] /= penalty;
    } else {
      out[id] *= penalty;
    }
  }
  return out;
}
export function applyFrequencyPenalty(logits, historyIds, penalty = 0) {
  const out = Float64Array.from(logits);
  const counts = new Map();
  for (const id of historyIds) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const [id, count] of counts) {
    if (id >= 0 && id < out.length) {
      out[id] -= penalty * count;
    }
  }
  return out;
}
export function applyTemperature(logits, temperature) {
  if (!(temperature > 0)) {
    throw new RangeError('temperature must be positive');
  }
  const out = new Float64Array(logits.length);
  for (let i = 0; i < logits.length; i++) {
    out[i] = logits[i] / temperature;
  }
  return out;
}
export function topKFilter(logits, topK) {
  const out = Float64Array.from(logits);
  if (!topK || topK >= logits.length) {
    return out;
  }
  const sorted = Array.from(logits).sort((a, b) => b - a);
  const threshold = sorted[topK - 1];
  let kept = 0;
  for (let i = 0; i < out.length; i++) {
    if (out[i] < threshold) {
      out[i] = -Infinity;
    } else if (out[i] === threshold) {
      kept += 1;
      if (kept > topK) {
        out[i] = -Infinity;
      }
    }
  }
  return out;
}
export function topPFilter(logits, topP) {
  const out = Float64Array.from(logits);
  if (!topP || topP >= 1) {
    return out;
  }
  if (topP <= 0) {
    throw new RangeError('topP must be in (0, 1]');
  }
  const probs = softmaxRowsData(logits, 1, logits.length);
  const order = Array.from(logits.keys()).sort((a, b) => probs[b] - probs[a]);
  let cumulative = 0;
  const keep = new Set();
  for (const index of order) {
    keep.add(index);
    cumulative += probs[index];
    if (cumulative >= topP) {
      break;
    }
  }
  for (let i = 0; i < out.length; i++) {
    if (!keep.has(i)) {
      out[i] = -Infinity;
    }
  }
  return out;
}
export function minPFilter(logits, minP) {
  const out = Float64Array.from(logits);
  if (!minP || minP <= 0) {
    return out;
  }
  const probs = softmaxRowsData(logits, 1, logits.length);
  let maxProb = 0;
  for (const prob of probs) {
    maxProb = Math.max(maxProb, prob);
  }
  const threshold = minP * maxProb;
  for (let i = 0; i < out.length; i++) {
    if (probs[i] < threshold) {
      out[i] = -Infinity;
    }
  }
  return out;
}
export function processLogits(logits, historyIds, options = {}) {
  let processed = applyRepetitionPenalty(logits, historyIds, options.repetitionPenalty ?? 1.0);
  processed = applyFrequencyPenalty(processed, historyIds, options.frequencyPenalty ?? 0);
  const temperature = options.temperature ?? 1.0;
  if (temperature !== 1.0) {
    processed = applyTemperature(processed, temperature);
  }
  processed = topKFilter(processed, options.topK ?? 0);
  processed = topPFilter(processed, options.topP ?? 1.0);
  processed = minPFilter(processed, options.minP ?? 0);
  return processed;
}
export function sampleFromLogits(logits, rng) {
  const probs = softmaxRowsData(logits, 1, logits.length);
  let needle = rng.next();
  for (let i = 0; i < probs.length; i++) {
    needle -= probs[i];
    if (needle <= 0) {
      return i;
    }
  }
  return probs.length - 1;
}
export function greedyFromLogits(logits) {
  return argmax(logits);
}
export function pickNextToken(logits, historyIds, options = {}, rng = new Rng(0)) {
  const temperature = options.temperature ?? 1.0;
  if (temperature === 0 || options.greedy) {
    const processed = applyRepetitionPenalty(logits, historyIds, options.repetitionPenalty ?? 1.0);
    return greedyFromLogits(processed);
  }
  const processed = processLogits(logits, historyIds, options);
  return sampleFromLogits(processed, rng);
}
export function generate(model, promptIds, options = {}) {
  const maxNewTokens = options.maxNewTokens ?? 32;
  const rng = options.rng ?? new Rng(options.seed ?? 42);
  const eosId = options.eosId ?? null;
  const ids = Array.from(promptIds);
  if (ids.length === 0) {
    throw new RangeError('prompt must be non-empty');
  }
  const generated = [];
  if (options.useCache) {
    const cache = model.createCache();
    let logits = null;
    ids.forEach((id, position) => {
      logits = model.forwardToken(id, position, cache);
    });
    for (let step = 0; step < maxNewTokens; step++) {
      const next = pickNextToken(logits, ids, options, rng);
      ids.push(next);
      generated.push(next);
      if (eosId !== null && next === eosId) {
        break;
      }
      if (ids.length >= model.config.maxSeq) {
        break;
      }
      logits = model.forwardToken(next, ids.length - 1, cache);
    }
    return { ids, generated, cache };
  }
  for (let step = 0; step < maxNewTokens; step++) {
    const context = ids.slice(-model.config.maxSeq);
    const logits = model.nextTokenLogits(context);
    const next = pickNextToken(logits, ids, options, rng);
    ids.push(next);
    generated.push(next);
    if (eosId !== null && next === eosId) {
      break;
    }
  }
  return { ids, generated };
}
export function beamSearch(model, promptIds, options = {}) {
  const beamWidth = options.beamWidth ?? 4;
  const maxNewTokens = options.maxNewTokens ?? 16;
  const lengthPenalty = options.lengthPenalty ?? 0.6;
  const eosId = options.eosId ?? null;
  let beams = [{ ids: Array.from(promptIds), score: 0, finished: false }];
  for (let step = 0; step < maxNewTokens; step++) {
    const candidates = [];
    for (const beam of beams) {
      if (beam.finished) {
        candidates.push(beam);
        continue;
      }
      const context = beam.ids.slice(-model.config.maxSeq);
      const logits = model.nextTokenLogits(context);
      const processed = applyRepetitionPenalty(logits, beam.ids, options.repetitionPenalty ?? 1.0);
      const probs = softmaxRowsData(processed, 1, processed.length);
      const order = Array.from(processed.keys()).sort((a, b) => probs[b] - probs[a]);
      for (const token of order.slice(0, beamWidth)) {
        candidates.push({
          ids: [...beam.ids, token],
          score: beam.score + Math.log(Math.max(probs[token], 1e-300)),
          finished: eosId !== null && token === eosId,
        });
      }
    }
    candidates.sort((a, b) => {
      const scoreA = a.score / Math.pow(Math.max(a.ids.length - promptIds.length, 1), lengthPenalty);
      const scoreB = b.score / Math.pow(Math.max(b.ids.length - promptIds.length, 1), lengthPenalty);
      return scoreB - scoreA;
    });
    beams = candidates.slice(0, beamWidth);
    if (beams.every((beam) => beam.finished)) {
      break;
    }
  }
  const best = beams[0];
  return {
    ids: best.ids,
    generated: best.ids.slice(promptIds.length),
    score: best.score,
    beams,
  };
}
export function logProbOfSequence(model, ids) {
  if (ids.length < 2) {
    throw new RangeError('sequence needs at least two tokens');
  }
  const logits = model.forward(ids.slice(0, -1));
  const vocab = model.config.vocabSize;
  let total = 0;
  for (let position = 0; position < ids.length - 1; position++) {
    const row = logits.data.slice(position * vocab, (position + 1) * vocab);
    const probs = softmaxRowsData(row, 1, vocab);
    total += Math.log(Math.max(probs[ids[position + 1]], 1e-300));
  }
  return total;
}
