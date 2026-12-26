import {
  TYPE_DELETE,
  TYPE_MERGE,
  TYPE_PUT,
  compareKeys,
} from "./encoding.mjs";
import { MergeIterator, resolveVersions } from "./iterator.mjs";
export const DEFAULT_LEVEL_COUNT = 7;
export function levelBudget(level, baseBytes, multiplier = 10) {
  if (level <= 0) return Number.POSITIVE_INFINITY;
  return baseBytes * Math.pow(multiplier, level - 1);
}
export function levelSize(files) {
  return files.reduce((sum, file) => sum + file.size, 0);
}
export function rangesOverlap(aSmallest, aLargest, bSmallest, bLargest) {
  return compareKeys(aSmallest, bLargest) <= 0 && compareKeys(bSmallest, aLargest) <= 0;
}
export function overlappingFiles(files, smallest, largest) {
  return files.filter((file) =>
    rangesOverlap(file.smallest, file.largest, smallest, largest),
  );
}
export function expandedRange(files) {
  let smallest = undefined;
  let largest = undefined;
  for (const file of files) {
    if (smallest === undefined || compareKeys(file.smallest, smallest) < 0) {
      smallest = file.smallest;
    }
    if (largest === undefined || compareKeys(file.largest, largest) > 0) {
      largest = file.largest;
    }
  }
  return { smallest, largest };
}
export function scoreLevels(levels, options = {}) {
  const baseBytes = options.level1BaseBytes ?? 1024 * 1024;
  const multiplier = options.levelMultiplier ?? 10;
  const l0Trigger = options.l0Trigger ?? 4;
  return levels.map((files, level) => {
    const size = levelSize(files);
    if (level === 0) {
      return {
        level,
        files: files.length,
        size,
        budget: l0Trigger,
        score: files.length / l0Trigger,
        reason: "l0-file-count",
      };
    }
    const budget = levelBudget(level, baseBytes, multiplier);
    return {
      level,
      files: files.length,
      size,
      budget,
      score: size / budget,
      reason: "level-size",
    };
  });
}
export function pickLeveledCompaction(levels, options = {}) {
  const scores = scoreLevels(levels, options);
  const candidates = scores
    .filter((score) => score.level < levels.length - 1 && score.score >= 1)
    .sort((a, b) => b.score - a.score);
  if (candidates.length === 0) return null;
  const chosen = candidates[0];
  return buildPlan(levels, chosen.level, options, chosen);
}
export function pickSizeTieredCompaction(levels, options = {}) {
  const minFiles = options.sizeTieredMinFiles ?? 4;
  const ratio = options.sizeTieredRatio ?? 2;
  for (let level = 0; level < levels.length - 1; level++) {
    const sorted = [...levels[level]].sort((a, b) => a.size - b.size);
    for (let start = 0; start < sorted.length; start++) {
      const group = [sorted[start]];
      for (let i = start + 1; i < sorted.length; i++) {
        if (sorted[i].size <= sorted[start].size * ratio) {
          group.push(sorted[i]);
        }
      }
      if (group.length >= minFiles) {
        const outputLevel = level === 0 ? 1 : level;
        return finishPlan(levels, level, group, outputLevel, {
          style: "size-tiered",
          score: group.length / minFiles,
          reason: `tier of ${group.length} similar files`,
        });
      }
    }
  }
  return null;
}
function buildPlan(levels, level, options, scoreInfo) {
  const files = levels[level];
  if (files.length === 0) return null;
  let inputs;
  if (level === 0) {
    inputs = [...files];
  } else {
    const pointer = options.compactPointers?.[level];
    inputs = [pickFileAfterPointer(files, pointer)];
  }
  return finishPlan(levels, level, inputs, level + 1, {
    style: "leveled",
    score: scoreInfo.score,
    reason: scoreInfo.reason,
  });
}
function pickFileAfterPointer(files, pointer) {
  if (pointer === undefined) return files[0];
  for (const file of files) {
    if (compareKeys(file.largest, pointer) > 0) return file;
  }
  return files[0];
}
function finishPlan(levels, inputLevel, inputs, outputLevel, info) {
  let range = expandedRange(inputs);
  let outputInputs = [];
  if (outputLevel !== inputLevel) {
    outputInputs = overlappingFiles(levels[outputLevel] ?? [], range.smallest, range.largest);
    if (outputInputs.length > 0) {
      const widened = expandedRange([...inputs, ...outputInputs]);
      if (widened.smallest !== range.smallest || widened.largest !== range.largest) {
        range = widened;
        if (inputLevel === 0) {
          inputs = overlappingFiles(levels[0], range.smallest, range.largest);
          range = expandedRange([...inputs, ...outputInputs]);
        }
      }
    }
  }
  const allInputs = [...inputs, ...outputInputs];
  return {
    style: info.style,
    reason: info.reason,
    score: info.score,
    inputLevel,
    outputLevel,
    inputs: allInputs,
    primaryInputs: inputs,
    overlappingInputs: outputInputs,
    smallest: range.smallest,
    largest: range.largest,
    inputBytes: levelSize(allInputs),
    isTrivialMove:
      allInputs.length === 1 && outputInputs.length === 0 && inputLevel > 0,
  };
}
export function pickCompaction(levels, options = {}) {
  const style = options.compactionStyle ?? "leveled";
  if (style === "size-tiered") {
    return pickSizeTieredCompaction(levels, options) ??
      pickLeveledCompaction(levels, options);
  }
  if (style === "hybrid") {
    const l0 = levels[0]?.length ?? 0;
    if (l0 >= (options.l0Trigger ?? 4)) {
      return pickLeveledCompaction(levels, options);
    }
    return pickSizeTieredCompaction(levels, options) ??
      pickLeveledCompaction(levels, options);
  }
  return pickLeveledCompaction(levels, options);
}
export function planFullCompaction(levels, targetLevel) {
  const inputs = [];
  for (let level = 0; level <= targetLevel; level++) {
    inputs.push(...(levels[level] ?? []));
  }
  if (inputs.length === 0) return null;
  const range = expandedRange(inputs);
  return {
    style: "full",
    reason: "manual full compaction",
    score: Number.POSITIVE_INFINITY,
    inputLevel: 0,
    outputLevel: targetLevel,
    inputs,
    primaryInputs: inputs,
    overlappingInputs: [],
    smallest: range.smallest,
    largest: range.largest,
    inputBytes: levelSize(inputs),
    isTrivialMove: false,
  };
}
export function* mergeForCompaction(sources, options = {}) {
  const horizon = options.horizonSeq ?? Number.POSITIVE_INFINITY;
  const bottomLevel = options.bottomLevel ?? false;
  const now = options.now ?? Date.now();
  const stats = options.stats ?? null;
  const merged = new MergeIterator(sources);
  let currentKey = undefined;
  let group = [];
  const flushGroup = function* () {
    if (currentKey === undefined) return;
    yield* retainVersions(currentKey, group, { horizon, bottomLevel, now, stats, options });
  };
  for (const entry of merged.entries()) {
    if (currentKey !== undefined && entry.key !== currentKey) {
      yield* flushGroup();
      group = [];
    }
    currentKey = entry.key;
    group.push(entry);
    if (stats) stats.entriesRead++;
  }
  yield* flushGroup();
}
function* retainVersions(key, versions, context) {
  const { horizon, bottomLevel, now, stats, options } = context;
  versions.sort((a, b) => b.seq - a.seq);
  const newer = versions.filter((version) => version.seq > horizon);
  const older = versions.filter((version) => version.seq <= horizon);
  for (const version of newer) {
    yield version;
    if (stats) stats.entriesKept++;
  }
  if (older.length === 0) return;
  const newestOlder = older[0];
  const hasMerge = older.some((version) => version.type === TYPE_MERGE);
  if (newestOlder.type === TYPE_DELETE && newer.length === 0) {
    if (bottomLevel) {
      if (stats) stats.tombstonesDropped += older.length;
      return;
    }
    yield newestOlder;
    if (stats) {
      stats.entriesKept++;
      stats.versionsDropped += older.length - 1;
    }
    return;
  }
  if (
    newestOlder.type === TYPE_PUT &&
    newestOlder.expireAt > 0 &&
    newestOlder.expireAt <= now &&
    newer.length === 0
  ) {
    if (stats) stats.expiredDropped += older.length;
    return;
  }
  if (hasMerge && newer.length === 0) {
    const resolved = resolveVersions(older, {
      mergeOperator: options.mergeOperator,
      now,
    });
    if (resolved === undefined) {
      if (!bottomLevel) {
        yield { key, seq: newestOlder.seq, type: TYPE_DELETE, value: "", expireAt: 0 };
        if (stats) stats.entriesKept++;
      } else if (stats) {
        stats.tombstonesDropped += older.length;
      }
      return;
    }
    const hasBase = older.some((version) => version.type !== TYPE_MERGE);
    if (hasBase || bottomLevel) {
      yield {
        key,
        seq: newestOlder.seq,
        type: TYPE_PUT,
        value: resolved,
        expireAt: newestOlder.expireAt ?? 0,
      };
      if (stats) {
        stats.entriesKept++;
        stats.mergesResolved++;
        stats.versionsDropped += older.length - 1;
      }
      return;
    }
  }
  let kept = 0;
  for (const version of older) {
    yield version;
    kept++;
    if (version.type !== TYPE_MERGE) break;
  }
  if (stats) {
    stats.entriesKept += kept;
    stats.versionsDropped += older.length - kept;
  }
}
export function newCompactionStats() {
  return {
    entriesRead: 0,
    entriesKept: 0,
    versionsDropped: 0,
    tombstonesDropped: 0,
    expiredDropped: 0,
    mergesResolved: 0,
    bytesRead: 0,
    bytesWritten: 0,
    filesRead: 0,
    filesWritten: 0,
    runs: 0,
  };
}
export function estimateWriteAmplification(stats, userBytesWritten) {
  if (userBytesWritten <= 0) return 0;
  return stats.bytesWritten / userBytesWritten;
}
