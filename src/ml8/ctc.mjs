import { logSoftmax, logSumExp, argmax } from './linalg.mjs';
export function extendLabel(label, blank = 0) {
  const extended = [blank];
  for (const token of label) {
    extended.push(token);
    extended.push(blank);
  }
  return extended;
}
export function collapsePath(path, blank = 0) {
  const out = [];
  let previous = null;
  for (const token of path) {
    if (token !== previous && token !== blank) {
      out.push(token);
    }
    previous = token;
  }
  return out;
}
export function toLogProbs(logitsFrames) {
  return logitsFrames.map((row) => logSoftmax(row));
}
export function ctcForward(logProbs, label, blank = 0) {
  const timeSteps = logProbs.length;
  const extended = extendLabel(label, blank);
  const states = extended.length;
  if (timeSteps === 0) {
    return { logLikelihood: label.length === 0 ? 0 : -Infinity, alpha: [], extended };
  }
  const alpha = [];
  for (let t = 0; t < timeSteps; t++) {
    alpha.push(new Float64Array(states).fill(-Infinity));
  }
  alpha[0][0] = logProbs[0][blank];
  if (states > 1) {
    alpha[0][1] = logProbs[0][extended[1]];
  }
  for (let t = 1; t < timeSteps; t++) {
    for (let s = 0; s < states; s++) {
      const candidates = [alpha[t - 1][s]];
      if (s - 1 >= 0) {
        candidates.push(alpha[t - 1][s - 1]);
      }
      if (s - 2 >= 0 && extended[s] !== blank && extended[s] !== extended[s - 2]) {
        candidates.push(alpha[t - 1][s - 2]);
      }
      alpha[t][s] = logSumExp(candidates) + logProbs[t][extended[s]];
    }
  }
  let logLikelihood;
  if (states === 1) {
    logLikelihood = alpha[timeSteps - 1][0];
  } else {
    logLikelihood = logSumExp([alpha[timeSteps - 1][states - 1], alpha[timeSteps - 1][states - 2]]);
  }
  return { logLikelihood, alpha, extended };
}
export function ctcBackward(logProbs, label, blank = 0) {
  const timeSteps = logProbs.length;
  const extended = extendLabel(label, blank);
  const states = extended.length;
  const beta = [];
  for (let t = 0; t < timeSteps; t++) {
    beta.push(new Float64Array(states).fill(-Infinity));
  }
  if (timeSteps === 0) {
    return { beta, extended };
  }
  beta[timeSteps - 1][states - 1] = 0;
  if (states > 1) {
    beta[timeSteps - 1][states - 2] = 0;
  }
  for (let t = timeSteps - 2; t >= 0; t--) {
    for (let s = 0; s < states; s++) {
      const candidates = [];
      candidates.push(beta[t + 1][s] + logProbs[t + 1][extended[s]]);
      if (s + 1 < states) {
        candidates.push(beta[t + 1][s + 1] + logProbs[t + 1][extended[s + 1]]);
      }
      if (s + 2 < states && extended[s + 2] !== blank && extended[s + 2] !== extended[s]) {
        candidates.push(beta[t + 1][s + 2] + logProbs[t + 1][extended[s + 2]]);
      }
      beta[t][s] = logSumExp(candidates);
    }
  }
  return { beta, extended };
}
export function ctcLoss(logitsFrames, label, blank = 0) {
  const logProbs = toLogProbs(logitsFrames);
  const forward = ctcForward(logProbs, label, blank);
  return -forward.logLikelihood;
}
export function ctcLossAndGradient(logitsFrames, label, blank = 0) {
  if (logitsFrames.length === 0) {
    return { loss: label.length === 0 ? 0 : Infinity, gradient: [], logProbs: [] };
  }
  const vocabSize = logitsFrames[0].length;
  const logProbs = toLogProbs(logitsFrames);
  const forward = ctcForward(logProbs, label, blank);
  const backward = ctcBackward(logProbs, label, blank);
  const { alpha, extended } = forward;
  const { beta } = backward;
  const logLikelihood = forward.logLikelihood;
  const gradient = [];
  for (let t = 0; t < logitsFrames.length; t++) {
    const occupancy = new Float64Array(vocabSize).fill(-Infinity);
    for (let s = 0; s < extended.length; s++) {
      const token = extended[s];
      const value = alpha[t][s] + beta[t][s];
      occupancy[token] = logSumExp([occupancy[token], value]);
    }
    const row = new Float64Array(vocabSize);
    for (let v = 0; v < vocabSize; v++) {
      const posterior = Math.exp(occupancy[v] - logLikelihood);
      row[v] = Math.exp(logProbs[t][v]) - posterior;
    }
    gradient.push(row);
  }
  return { loss: -logLikelihood, gradient, logProbs };
}
export function greedyDecode(logProbsOrLogits, options = {}) {
  const blank = options.blank ?? 0;
  const isLogProb = options.logProbs ?? false;
  const frames = isLogProb ? logProbsOrLogits : toLogProbs(logProbsOrLogits);
  const path = frames.map((row) => argmax(row));
  const tokens = collapsePath(path, blank);
  let score = 0;
  const alignments = [];
  let previous = null;
  for (let t = 0; t < path.length; t++) {
    score += frames[t][path[t]];
    if (path[t] !== blank && path[t] !== previous) {
      alignments.push({ token: path[t], frame: t, logProb: frames[t][path[t]] });
    }
    previous = path[t];
  }
  return { tokens, path, score, alignments };
}
function prefixKey(tokens) {
  return tokens.join(',');
}
export function beamSearchDecode(logitsFrames, options = {}) {
  const blank = options.blank ?? 0;
  const beamWidth = options.beamWidth ?? 10;
  const lm = options.lm ?? null;
  const lmWeight = options.lmWeight ?? 0.5;
  const wordBonus = options.wordBonus ?? 0;
  const idToToken = options.idToToken ?? null;
  const frames = options.logProbs ? logitsFrames : toLogProbs(logitsFrames);
  let beams = new Map();
  beams.set(prefixKey([]), { tokens: [], blankScore: 0, nonBlankScore: -Infinity, lmScore: 0 });
  for (let t = 0; t < frames.length; t++) {
    const nextBeams = new Map();
    const ensure = (tokens) => {
      const key = prefixKey(tokens);
      if (!nextBeams.has(key)) {
        nextBeams.set(key, { tokens: [...tokens], blankScore: -Infinity, nonBlankScore: -Infinity, lmScore: 0 });
      }
      return nextBeams.get(key);
    };
    for (const beam of beams.values()) {
      const total = logSumExp([beam.blankScore, beam.nonBlankScore]);
      const blankTarget = ensure(beam.tokens);
      blankTarget.blankScore = logSumExp([blankTarget.blankScore, total + frames[t][blank]]);
      blankTarget.lmScore = beam.lmScore;
      const lastToken = beam.tokens.length > 0 ? beam.tokens[beam.tokens.length - 1] : null;
      for (let v = 0; v < frames[t].length; v++) {
        if (v === blank) {
          continue;
        }
        const frameScore = frames[t][v];
        if (v === lastToken) {
          const sameTarget = ensure(beam.tokens);
          sameTarget.nonBlankScore = logSumExp([sameTarget.nonBlankScore, beam.nonBlankScore + frameScore]);
          sameTarget.lmScore = beam.lmScore;
          const extendedTokens = [...beam.tokens, v];
          const extendedTarget = ensure(extendedTokens);
          let lmDelta = 0;
          if (lm !== null && idToToken !== null) {
            const context = beam.tokens.map((id) => idToToken(id));
            lmDelta = lmWeight * lm.logProbability(idToToken(v), context) + wordBonus;
          }
          extendedTarget.nonBlankScore = logSumExp([
            extendedTarget.nonBlankScore,
            beam.blankScore + frameScore + lmDelta,
          ]);
          extendedTarget.lmScore = beam.lmScore + lmDelta;
        } else {
          const extendedTokens = [...beam.tokens, v];
          const extendedTarget = ensure(extendedTokens);
          let lmDelta = 0;
          if (lm !== null && idToToken !== null) {
            const context = beam.tokens.map((id) => idToToken(id));
            lmDelta = lmWeight * lm.logProbability(idToToken(v), context) + wordBonus;
          }
          extendedTarget.nonBlankScore = logSumExp([
            extendedTarget.nonBlankScore,
            total + frameScore + lmDelta,
          ]);
          extendedTarget.lmScore = beam.lmScore + lmDelta;
        }
      }
    }
    const ranked = Array.from(nextBeams.values()).map((beam) => ({
      ...beam,
      totalScore: logSumExp([beam.blankScore, beam.nonBlankScore]),
    }));
    ranked.sort((a, b) => b.totalScore - a.totalScore);
    beams = new Map();
    for (const beam of ranked.slice(0, beamWidth)) {
      beams.set(prefixKey(beam.tokens), beam);
    }
  }
  const results = Array.from(beams.values()).map((beam) => ({
    tokens: beam.tokens,
    score: logSumExp([beam.blankScore, beam.nonBlankScore]),
    lmScore: beam.lmScore,
  }));
  results.sort((a, b) => b.score - a.score);
  return results;
}
export function prefixBeamSearchWordLevel(logitsFrames, lexicon, options = {}) {
  const blank = options.blank ?? 0;
  const beamWidth = options.beamWidth ?? 20;
  const lm = options.lm ?? null;
  const lmWeight = options.lmWeight ?? 1;
  const frames = options.logProbs ? logitsFrames : toLogProbs(logitsFrames);
  const trie = lexicon.trie ?? null;
  let beams = new Map();
  beams.set('', {
    words: [],
    currentPhones: [],
    blankScore: 0,
    nonBlankScore: -Infinity,
    score: 0,
  });
  for (let t = 0; t < frames.length; t++) {
    const next = new Map();
    const ensure = (words, phones) => {
      const key = `${words.join(' ')}|${phones.join(',')}`;
      if (!next.has(key)) {
        next.set(key, {
          words: [...words],
          currentPhones: [...phones],
          blankScore: -Infinity,
          nonBlankScore: -Infinity,
          score: 0,
        });
      }
      return next.get(key);
    };
    for (const beam of beams.values()) {
      const total = logSumExp([beam.blankScore, beam.nonBlankScore]);
      const blankTarget = ensure(beam.words, beam.currentPhones);
      blankTarget.blankScore = logSumExp([blankTarget.blankScore, total + frames[t][blank]]);
      const allowed = trie !== null ? trie.nextPhones(beam.currentPhones) : null;
      for (let v = 0; v < frames[t].length; v++) {
        if (v === blank) {
          continue;
        }
        if (allowed !== null && !allowed.has(v)) {
          continue;
        }
        const last = beam.currentPhones[beam.currentPhones.length - 1];
        if (v === last) {
          const same = ensure(beam.words, beam.currentPhones);
          same.nonBlankScore = logSumExp([same.nonBlankScore, beam.nonBlankScore + frames[t][v]]);
          const extended = ensure(beam.words, [...beam.currentPhones, v]);
          extended.nonBlankScore = logSumExp([extended.nonBlankScore, beam.blankScore + frames[t][v]]);
        } else {
          const extended = ensure(beam.words, [...beam.currentPhones, v]);
          extended.nonBlankScore = logSumExp([extended.nonBlankScore, total + frames[t][v]]);
        }
      }
      if (trie !== null) {
        const completedWords = trie.wordsForPhones(beam.currentPhones);
        for (const word of completedWords) {
          const target = ensure([...beam.words, word], []);
          let lmDelta = 0;
          if (lm !== null) {
            lmDelta = lmWeight * lm.logProbability(word, beam.words);
          }
          target.blankScore = logSumExp([target.blankScore, total + lmDelta]);
        }
      }
    }
    const ranked = Array.from(next.values());
    for (const beam of ranked) {
      beam.score = logSumExp([beam.blankScore, beam.nonBlankScore]);
    }
    ranked.sort((a, b) => b.score - a.score);
    beams = new Map();
    for (const beam of ranked.slice(0, beamWidth)) {
      beams.set(`${beam.words.join(' ')}|${beam.currentPhones.join(',')}`, beam);
    }
  }
  const results = [];
  for (const beam of beams.values()) {
    let words = beam.words;
    if (trie !== null && beam.currentPhones.length > 0) {
      const completed = trie.wordsForPhones(beam.currentPhones);
      if (completed.length > 0) {
        words = [...words, completed[0]];
      }
    }
    results.push({ words, phones: beam.currentPhones, score: beam.score });
  }
  results.sort((a, b) => b.score - a.score);
  return results;
}
export function forcedAlignment(logitsFrames, label, blank = 0) {
  const frames = toLogProbs(logitsFrames);
  const extended = extendLabel(label, blank);
  const timeSteps = frames.length;
  const states = extended.length;
  const scores = [];
  const backpointers = [];
  for (let t = 0; t < timeSteps; t++) {
    scores.push(new Float64Array(states).fill(-Infinity));
    backpointers.push(new Int32Array(states).fill(-1));
  }
  if (timeSteps === 0) {
    return { alignment: [], score: -Infinity, segments: [] };
  }
  scores[0][0] = frames[0][blank];
  if (states > 1) {
    scores[0][1] = frames[0][extended[1]];
  }
  for (let t = 1; t < timeSteps; t++) {
    for (let s = 0; s < states; s++) {
      const candidates = [{ state: s, score: scores[t - 1][s] }];
      if (s - 1 >= 0) {
        candidates.push({ state: s - 1, score: scores[t - 1][s - 1] });
      }
      if (s - 2 >= 0 && extended[s] !== blank && extended[s] !== extended[s - 2]) {
        candidates.push({ state: s - 2, score: scores[t - 1][s - 2] });
      }
      let best = candidates[0];
      for (const candidate of candidates) {
        if (candidate.score > best.score) {
          best = candidate;
        }
      }
      scores[t][s] = best.score + frames[t][extended[s]];
      backpointers[t][s] = best.state;
    }
  }
  let state = states - 1;
  if (states > 1 && scores[timeSteps - 1][states - 2] > scores[timeSteps - 1][states - 1]) {
    state = states - 2;
  }
  const score = scores[timeSteps - 1][state];
  const statePath = new Array(timeSteps);
  for (let t = timeSteps - 1; t >= 0; t--) {
    statePath[t] = state;
    state = backpointers[t][state];
    if (state < 0) {
      state = 0;
    }
  }
  const alignment = statePath.map((s) => extended[s]);
  const segments = [];
  let labelIndex = -1;
  let segmentStart = null;
  for (let t = 0; t < timeSteps; t++) {
    const s = statePath[t];
    if (s % 2 === 1) {
      const currentLabelIndex = (s - 1) / 2;
      if (currentLabelIndex !== labelIndex) {
        if (segmentStart !== null) {
          segments.push({ token: label[labelIndex], labelIndex, startFrame: segmentStart, endFrame: t });
        }
        labelIndex = currentLabelIndex;
        segmentStart = t;
      }
    }
  }
  if (segmentStart !== null) {
    segments.push({ token: label[labelIndex], labelIndex, startFrame: segmentStart, endFrame: timeSteps });
  }
  return { alignment, statePath, score, segments };
}
export function blankPosterior(logitsFrames, blank = 0) {
  const frames = toLogProbs(logitsFrames);
  return frames.map((row) => Math.exp(row[blank]));
}
export function tokenConfidences(logitsFrames, tokens, blank = 0) {
  const alignment = forcedAlignment(logitsFrames, tokens, blank);
  const frames = toLogProbs(logitsFrames);
  return alignment.segments.map((segment) => {
    let sum = 0;
    let count = 0;
    for (let t = segment.startFrame; t < segment.endFrame; t++) {
      sum += Math.exp(frames[t][segment.token]);
      count++;
    }
    return { ...segment, confidence: count > 0 ? sum / count : 0 };
  });
}
