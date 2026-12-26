import { Batch } from './vector.mjs';
import { keyString, compareValues } from './types.mjs';
import { evalVectorFast } from './vector.mjs';
import { truthy } from './expr.mjs';
function buildOutput(left, right, pairs, joinType) {
  const columns = [];
  for (const col of left.columns) {
    columns.push({
      name: col.name,
      type: col.type,
      values: pairs.map(([l]) => (l === null ? null : left.valueAt(l, col.name))),
    });
  }
  for (const col of right.columns) {
    const name = left.hasColumn(col.name) ? `${col.name}_r` : col.name;
    columns.push({
      name,
      type: col.type,
      values: pairs.map(([, r]) => (r === null ? null : right.valueAt(r, col.name))),
    });
  }
  if (columns.length === 0) columns.push({ name: '_empty', type: 'int', values: [] });
  return new Batch(columns);
}
export function hashJoin(left, right, leftKeys, rightKeys, joinType = 'inner') {
  const rightKeyValues = rightKeys.map((k) => (typeof k === 'string' ? right.valuesOf(k) : evalVectorFast(k, right)));
  const leftKeyValues = leftKeys.map((k) => (typeof k === 'string' ? left.valuesOf(k) : evalVectorFast(k, left)));
  const table = new Map();
  for (let r = 0; r < right.length; r++) {
    const keyVals = rightKeyValues.map((c) => c[r]);
    if (keyVals.some((v) => v === null)) continue;
    const key = keyString(keyVals);
    if (!table.has(key)) table.set(key, []);
    table.get(key).push(r);
  }
  const pairs = [];
  const matchedRight = new Set();
  for (let l = 0; l < left.length; l++) {
    const keyVals = leftKeyValues.map((c) => c[l]);
    const matches = keyVals.some((v) => v === null) ? [] : table.get(keyString(keyVals)) ?? [];
    if (joinType === 'semi') {
      if (matches.length) pairs.push([l, matches[0]]);
      continue;
    }
    if (joinType === 'anti') {
      if (!matches.length) pairs.push([l, null]);
      continue;
    }
    if (matches.length) {
      for (const r of matches) {
        pairs.push([l, r]);
        matchedRight.add(r);
      }
    } else if (joinType === 'left' || joinType === 'full') {
      pairs.push([l, null]);
    }
  }
  if (joinType === 'right' || joinType === 'full') {
    for (let r = 0; r < right.length; r++) {
      if (!matchedRight.has(r)) pairs.push([null, r]);
    }
  }
  if (joinType === 'semi' || joinType === 'anti') {
    const columns = left.columns.map((col) => ({
      name: col.name,
      type: col.type,
      values: pairs.map(([l]) => left.valueAt(l, col.name)),
    }));
    return new Batch(columns);
  }
  return buildOutput(left, right, pairs, joinType);
}
export function nestedLoopJoin(left, right, condition, joinType = 'inner') {
  const pairs = [];
  const matchedRight = new Set();
  for (let l = 0; l < left.length; l++) {
    let matched = false;
    for (let r = 0; r < right.length; r++) {
      const row = { ...left.rowAt(l), ...prefixRow(right.rowAt(r), left) };
      const ok = condition ? truthy(condition(row, left.rowAt(l), right.rowAt(r))) : true;
      if (ok) {
        matched = true;
        matchedRight.add(r);
        if (joinType === 'semi') {
          pairs.push([l, r]);
          break;
        }
        pairs.push([l, r]);
      }
    }
    if (!matched && (joinType === 'left' || joinType === 'full' || joinType === 'anti')) pairs.push([l, null]);
  }
  if (joinType === 'right' || joinType === 'full') {
    for (let r = 0; r < right.length; r++) if (!matchedRight.has(r)) pairs.push([null, r]);
  }
  if (joinType === 'semi' || joinType === 'anti') {
    const columns = left.columns.map((col) => ({ name: col.name, type: col.type, values: pairs.map(([l]) => left.valueAt(l, col.name)) }));
    return new Batch(columns);
  }
  return buildOutput(left, right, pairs, joinType);
}
function prefixRow(row, left) {
  const out = {};
  for (const [k, v] of Object.entries(row)) out[left.hasColumn(k) ? `${k}_r` : k] = v;
  return out;
}
export function sortMergeJoin(left, right, leftKey, rightKey, joinType = 'inner') {
  const leftVals = left.valuesOf(leftKey);
  const rightVals = right.valuesOf(rightKey);
  const leftOrder = Array.from({ length: left.length }, (_, i) => i).sort((a, b) => compareValues(leftVals[a], leftVals[b]));
  const rightOrder = Array.from({ length: right.length }, (_, i) => i).sort((a, b) => compareValues(rightVals[a], rightVals[b]));
  const pairs = [];
  const matchedRight = new Set();
  let i = 0;
  let j = 0;
  while (i < leftOrder.length && j < rightOrder.length) {
    const lv = leftVals[leftOrder[i]];
    const rv = rightVals[rightOrder[j]];
    const c = compareValues(lv, rv);
    if (c < 0) {
      if (joinType === 'left' || joinType === 'full') pairs.push([leftOrder[i], null]);
      i++;
    } else if (c > 0) {
      if (joinType === 'right' || joinType === 'full') pairs.push([null, rightOrder[j]]);
      j++;
    } else {
      let iEnd = i;
      while (iEnd < leftOrder.length && leftVals[leftOrder[iEnd]] === lv) iEnd++;
      let jEnd = j;
      while (jEnd < rightOrder.length && rightVals[rightOrder[jEnd]] === rv) jEnd++;
      for (let a = i; a < iEnd; a++) {
        for (let b = j; b < jEnd; b++) {
          pairs.push([leftOrder[a], rightOrder[b]]);
          matchedRight.add(rightOrder[b]);
        }
      }
      i = iEnd;
      j = jEnd;
    }
  }
  while (i < leftOrder.length) {
    if (joinType === 'left' || joinType === 'full') pairs.push([leftOrder[i], null]);
    i++;
  }
  while (j < rightOrder.length) {
    if (joinType === 'right' || joinType === 'full') pairs.push([null, rightOrder[j]]);
    j++;
  }
  return buildOutput(left, right, pairs, joinType);
}
export function crossJoin(left, right) {
  return nestedLoopJoin(left, right, null, 'inner');
}
export function chooseJoinStrategy(leftRows, rightRows, hasEqualityKeys) {
  if (!hasEqualityKeys) return 'nested-loop';
  if (leftRows < 64 && rightRows < 64) return 'nested-loop';
  return 'hash';
}
export function estimateJoinRows(leftRows, rightRows, leftDistinct, rightDistinct, joinType = 'inner') {
  const denom = Math.max(leftDistinct, rightDistinct, 1);
  const inner = (leftRows * rightRows) / denom;
  if (joinType === 'left') return Math.max(leftRows, inner);
  if (joinType === 'right') return Math.max(rightRows, inner);
  if (joinType === 'full') return Math.max(leftRows + rightRows - inner, inner);
  return inner;
}
