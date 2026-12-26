import { tokenizeText } from './lm.mjs';
export function levenshteinAlignment(reference, hypothesis) {
  const refLength = reference.length;
  const hypLength = hypothesis.length;
  const dp = [];
  const back = [];
  for (let i = 0; i <= refLength; i++) {
    dp.push(new Float64Array(hypLength + 1));
    back.push(new Array(hypLength + 1).fill(null));
    dp[i][0] = i;
    if (i > 0) {
      back[i][0] = 'deletion';
    }
  }
  for (let j = 0; j <= hypLength; j++) {
    dp[0][j] = j;
    if (j > 0) {
      back[0][j] = 'insertion';
    }
  }
  for (let i = 1; i <= refLength; i++) {
    for (let j = 1; j <= hypLength; j++) {
      const equal = reference[i - 1] === hypothesis[j - 1];
      const substitution = dp[i - 1][j - 1] + (equal ? 0 : 1);
      const deletion = dp[i - 1][j] + 1;
      const insertion = dp[i][j - 1] + 1;
      const best = Math.min(substitution, deletion, insertion);
      dp[i][j] = best;
      if (best === substitution) {
        back[i][j] = equal ? 'correct' : 'substitution';
      } else if (best === deletion) {
        back[i][j] = 'deletion';
      } else {
        back[i][j] = 'insertion';
      }
    }
  }
  const operations = [];
  let i = refLength;
  let j = hypLength;
  while (i > 0 || j > 0) {
    const operation = back[i][j];
    if (operation === 'correct' || operation === 'substitution') {
      operations.push({
        type: operation,
        reference: reference[i - 1],
        hypothesis: hypothesis[j - 1],
        refIndex: i - 1,
        hypIndex: j - 1,
      });
      i--;
      j--;
    } else if (operation === 'deletion') {
      operations.push({
        type: 'deletion',
        reference: reference[i - 1],
        hypothesis: null,
        refIndex: i - 1,
        hypIndex: j,
      });
      i--;
    } else {
      operations.push({
        type: 'insertion',
        reference: null,
        hypothesis: hypothesis[j - 1],
        refIndex: i,
        hypIndex: j - 1,
      });
      j--;
    }
  }
  operations.reverse();
  let substitutions = 0;
  let deletions = 0;
  let insertions = 0;
  let correct = 0;
  for (const operation of operations) {
    if (operation.type === 'substitution') {
      substitutions++;
    } else if (operation.type === 'deletion') {
      deletions++;
    } else if (operation.type === 'insertion') {
      insertions++;
    } else {
      correct++;
    }
  }
  return {
    distance: dp[refLength][hypLength],
    operations,
    substitutions,
    deletions,
    insertions,
    correct,
    referenceLength: refLength,
    hypothesisLength: hypLength,
  };
}
export function errorRate(reference, hypothesis) {
  const alignment = levenshteinAlignment(reference, hypothesis);
  const errors = alignment.substitutions + alignment.deletions + alignment.insertions;
  const rate = reference.length === 0
    ? (hypothesis.length === 0 ? 0 : 1)
    : errors / reference.length;
  return { ...alignment, errors, rate };
}
export function wordErrorRate(referenceText, hypothesisText) {
  const reference = Array.isArray(referenceText) ? referenceText : tokenizeText(referenceText);
  const hypothesis = Array.isArray(hypothesisText) ? hypothesisText : tokenizeText(hypothesisText);
  const result = errorRate(reference, hypothesis);
  return { ...result, wer: result.rate, reference, hypothesis };
}
export function characterErrorRate(referenceText, hypothesisText, options = {}) {
  const normalize = (text) => {
    let value = Array.isArray(text) ? text.join(' ') : text;
    value = value.toLowerCase();
    if (!options.keepSpaces) {
      value = value.replace(/\s+/g, '');
    }
    if (!options.keepPunctuation) {
      value = value.replace(/[^\p{L}\p{N}\s]/gu, '');
    }
    return Array.from(value);
  };
  const reference = normalize(referenceText);
  const hypothesis = normalize(hypothesisText);
  const result = errorRate(reference, hypothesis);
  return { ...result, cer: result.rate, reference, hypothesis };
}
export function phoneErrorRate(referencePhones, hypothesisPhones) {
  const result = errorRate(referencePhones, hypothesisPhones);
  return { ...result, per: result.rate };
}
export function corpusErrorRate(pairs, level = 'word') {
  let totalErrors = 0;
  let totalReference = 0;
  let totalSubstitutions = 0;
  let totalDeletions = 0;
  let totalInsertions = 0;
  const perUtterance = [];
  for (const pair of pairs) {
    let result;
    if (level === 'char') {
      result = characterErrorRate(pair.reference, pair.hypothesis);
    } else if (level === 'phone') {
      result = phoneErrorRate(pair.reference, pair.hypothesis);
    } else {
      result = wordErrorRate(pair.reference, pair.hypothesis);
    }
    totalErrors += result.errors;
    totalReference += result.referenceLength;
    totalSubstitutions += result.substitutions;
    totalDeletions += result.deletions;
    totalInsertions += result.insertions;
    perUtterance.push(result);
  }
  const rate = totalReference === 0 ? 0 : totalErrors / totalReference;
  return {
    rate,
    errors: totalErrors,
    referenceLength: totalReference,
    substitutions: totalSubstitutions,
    deletions: totalDeletions,
    insertions: totalInsertions,
    perUtterance,
    sentenceAccuracy: pairs.length === 0
      ? 0
      : perUtterance.filter((item) => item.errors === 0).length / pairs.length,
  };
}
export function confusionCounts(pairs) {
  const substitutions = new Map();
  const deletions = new Map();
  const insertions = new Map();
  const increment = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const pair of pairs) {
    const result = wordErrorRate(pair.reference, pair.hypothesis);
    for (const operation of result.operations) {
      if (operation.type === 'substitution') {
        increment(substitutions, `${operation.reference} -> ${operation.hypothesis}`);
      } else if (operation.type === 'deletion') {
        increment(deletions, operation.reference);
      } else if (operation.type === 'insertion') {
        increment(insertions, operation.hypothesis);
      }
    }
  }
  const sortedEntries = (map) => Array.from(map.entries())
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count);
  return {
    substitutions: sortedEntries(substitutions),
    deletions: sortedEntries(deletions),
    insertions: sortedEntries(insertions),
  };
}
export function formatAlignment(referenceText, hypothesisText) {
  const result = wordErrorRate(referenceText, hypothesisText);
  const refLine = [];
  const hypLine = [];
  const markerLine = [];
  for (const operation of result.operations) {
    const refWord = operation.reference ?? '*'.repeat(Math.max(1, (operation.hypothesis ?? '').length));
    const hypWord = operation.hypothesis ?? '*'.repeat(Math.max(1, (operation.reference ?? '').length));
    const width = Math.max(refWord.length, hypWord.length);
    refLine.push(refWord.padEnd(width));
    hypLine.push(hypWord.padEnd(width));
    let marker = ' ';
    if (operation.type === 'substitution') {
      marker = 'S';
    } else if (operation.type === 'deletion') {
      marker = 'D';
    } else if (operation.type === 'insertion') {
      marker = 'I';
    }
    markerLine.push(marker.padEnd(width));
  }
  return [
    `REF: ${refLine.join(' ')}`,
    `HYP: ${hypLine.join(' ')}`,
    `     ${markerLine.join(' ')}`,
    `WER: ${(result.wer * 100).toFixed(2)}% S=${result.substitutions} D=${result.deletions} I=${result.insertions} N=${result.referenceLength}`,
  ].join('\n');
}
export function precisionRecallF1(reference, hypothesis) {
  const alignment = levenshteinAlignment(reference, hypothesis);
  const truePositives = alignment.correct;
  const falsePositives = alignment.insertions + alignment.substitutions;
  const falseNegatives = alignment.deletions + alignment.substitutions;
  const precision = truePositives + falsePositives === 0
    ? 1
    : truePositives / (truePositives + falsePositives);
  const recall = truePositives + falseNegatives === 0
    ? 1
    : truePositives / (truePositives + falseNegatives);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1, truePositives, falsePositives, falseNegatives };
}
export function bleuScore(referenceText, hypothesisText, maxN = 4) {
  const reference = Array.isArray(referenceText) ? referenceText : tokenizeText(referenceText);
  const hypothesis = Array.isArray(hypothesisText) ? hypothesisText : tokenizeText(hypothesisText);
  if (hypothesis.length === 0) {
    return 0;
  }
  const precisions = [];
  const effectiveMaxN = Math.min(maxN, hypothesis.length);
  for (let n = 1; n <= effectiveMaxN; n++) {
    const refCounts = new Map();
    const hypCounts = new Map();
    for (let i = 0; i + n <= reference.length; i++) {
      const gram = reference.slice(i, i + n).join(' ');
      refCounts.set(gram, (refCounts.get(gram) ?? 0) + 1);
    }
    for (let i = 0; i + n <= hypothesis.length; i++) {
      const gram = hypothesis.slice(i, i + n).join(' ');
      hypCounts.set(gram, (hypCounts.get(gram) ?? 0) + 1);
    }
    let clipped = 0;
    let total = 0;
    for (const [gram, count] of hypCounts.entries()) {
      clipped += Math.min(count, refCounts.get(gram) ?? 0);
      total += count;
    }
    precisions.push(total === 0 ? 0 : (clipped + 1) / (total + 1));
  }
  let logSum = 0;
  for (const precision of precisions) {
    logSum += Math.log(Math.max(precision, 1e-12)) / effectiveMaxN;
  }
  const brevityPenalty = hypothesis.length >= reference.length
    ? 1
    : Math.exp(1 - reference.length / Math.max(hypothesis.length, 1));
  return brevityPenalty * Math.exp(logSum);
}
export function realTimeFactor(processingSeconds, audioSeconds) {
  if (audioSeconds <= 0) {
    throw new RangeError('audio duration must be positive');
  }
  return processingSeconds / audioSeconds;
}
export function confidenceCalibration(samples, numBins = 10) {
  const bins = [];
  for (let i = 0; i < numBins; i++) {
    bins.push({ lower: i / numBins, upper: (i + 1) / numBins, count: 0, confidenceSum: 0, correctSum: 0 });
  }
  for (const sample of samples) {
    const index = Math.min(numBins - 1, Math.floor(sample.confidence * numBins));
    bins[index].count++;
    bins[index].confidenceSum += sample.confidence;
    bins[index].correctSum += sample.correct ? 1 : 0;
  }
  let expectedCalibrationError = 0;
  for (const bin of bins) {
    bin.meanConfidence = bin.count > 0 ? bin.confidenceSum / bin.count : 0;
    bin.accuracy = bin.count > 0 ? bin.correctSum / bin.count : 0;
    if (samples.length > 0) {
      expectedCalibrationError += (bin.count / samples.length) * Math.abs(bin.accuracy - bin.meanConfidence);
    }
  }
  return { bins, expectedCalibrationError };
}
