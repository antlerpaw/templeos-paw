import { toBuffer } from './hash.mjs';

export function splitLines(text) {
  const value = Buffer.isBuffer(text) || text instanceof Uint8Array ? toBuffer(text).toString('utf8') : String(text ?? '');
  if (value === '') return [];
  const lines = value.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function hasTrailingNewline(text) {
  const value = Buffer.isBuffer(text) || text instanceof Uint8Array ? toBuffer(text).toString('utf8') : String(text ?? '');
  return value.length === 0 || value.endsWith('\n');
}

export function isBinary(data) {
  const bytes = toBuffer(data);
  const limit = Math.min(bytes.length, 8000);
  for (let index = 0; index < limit; index += 1) if (bytes[index] === 0) return true;
  return false;
}

export function myersDiff(a, b, equals = (x, y) => x === y) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return b.map((value, index) => ({ type: 'add', aIndex: 0, bIndex: index, value }));
  if (m === 0) return a.map((value, index) => ({ type: 'del', aIndex: index, bIndex: 0, value }));
  const max = n + m;
  const offset = max;
  const trace = [];
  let v = new Int32Array(2 * max + 1);
  let foundDepth = -1;
  outer: for (let depth = 0; depth <= max; depth += 1) {
    trace.push(Int32Array.from(v));
    const next = new Int32Array(2 * max + 1);
    for (let k = -depth; k <= depth; k += 2) {
      let x;
      if (k === -depth || (k !== depth && v[offset + k - 1] < v[offset + k + 1])) x = v[offset + k + 1];
      else x = v[offset + k - 1] + 1;
      let y = x - k;
      const startX = x;
      const startY = y;
      while (x < n && y < m && equals(a[x], b[y])) {
        x += 1;
        y += 1;
      }
      next[offset + k] = x;
      if (x >= n && y >= m) {
        foundDepth = depth;
        v = next;
        trace.push(Int32Array.from(v));
        break outer;
      }
      void startX;
      void startY;
    }
    v = next;
  }
  if (foundDepth < 0) throw new Error('myers diff failed to converge');
  const ops = [];
  let x = n;
  let y = m;
  for (let depth = foundDepth; depth > 0; depth -= 1) {
    const previousV = trace[depth];
    const k = x - y;
    let previousK;
    if (k === -depth || (k !== depth && previousV[offset + k - 1] < previousV[offset + k + 1])) previousK = k + 1;
    else previousK = k - 1;
    const previousX = previousV[offset + previousK];
    const previousY = previousX - previousK;
    while (x > previousX && y > previousY) {
      ops.push({ type: 'eq', aIndex: x - 1, bIndex: y - 1, value: a[x - 1] });
      x -= 1;
      y -= 1;
    }
    if (x === previousX) {
      ops.push({ type: 'add', aIndex: x, bIndex: y - 1, value: b[y - 1] });
      y -= 1;
    } else {
      ops.push({ type: 'del', aIndex: x - 1, bIndex: y, value: a[x - 1] });
      x -= 1;
    }
  }
  while (x > 0 && y > 0) {
    ops.push({ type: 'eq', aIndex: x - 1, bIndex: y - 1, value: a[x - 1] });
    x -= 1;
    y -= 1;
  }
  ops.reverse();
  return ops;
}

export function diffLines(aText, bText) {
  return myersDiff(splitLines(aText), splitLines(bText));
}

export function editDistance(a, b) {
  return myersDiff(a, b).filter((op) => op.type !== 'eq').length;
}

export function diffStats(ops) {
  let additions = 0;
  let deletions = 0;
  let unchanged = 0;
  for (const op of ops) {
    if (op.type === 'add') additions += 1;
    else if (op.type === 'del') deletions += 1;
    else unchanged += 1;
  }
  return { additions, deletions, unchanged, changed: additions + deletions };
}

export function groupHunks(ops, context = 3) {
  const hunks = [];
  const changeIndexes = ops.map((op, index) => (op.type === 'eq' ? -1 : index)).filter((index) => index >= 0);
  if (changeIndexes.length === 0) return hunks;
  let start = Math.max(0, changeIndexes[0] - context);
  let end = Math.min(ops.length, changeIndexes[0] + context + 1);
  const ranges = [];
  for (let i = 1; i < changeIndexes.length; i += 1) {
    const nextStart = Math.max(0, changeIndexes[i] - context);
    const nextEnd = Math.min(ops.length, changeIndexes[i] + context + 1);
    if (nextStart <= end) end = Math.max(end, nextEnd);
    else {
      ranges.push([start, end]);
      start = nextStart;
      end = nextEnd;
    }
  }
  ranges.push([start, end]);
  for (const [rangeStart, rangeEnd] of ranges) {
    const hunkOps = ops.slice(rangeStart, rangeEnd);
    const aStart = hunkOps.find((op) => op.type !== 'add')?.aIndex ?? hunkOps[0].aIndex;
    const bStart = hunkOps.find((op) => op.type !== 'del')?.bIndex ?? hunkOps[0].bIndex;
    const aCount = hunkOps.filter((op) => op.type !== 'add').length;
    const bCount = hunkOps.filter((op) => op.type !== 'del').length;
    hunks.push({
      aStart: aCount === 0 ? aStart : aStart + 1,
      aCount,
      bStart: bCount === 0 ? bStart : bStart + 1,
      bCount,
      ops: hunkOps,
    });
  }
  return hunks;
}

function formatRange(start, count) {
  return count === 1 ? String(start) : `${start},${count}`;
}

export function formatUnifiedDiff(aText, bText, options = {}) {
  const aLabel = options.aLabel ?? 'a/file';
  const bLabel = options.bLabel ?? 'b/file';
  const context = options.context ?? 3;
  if (isBinary(aText) || isBinary(bText)) return `Binary files ${aLabel} and ${bLabel} differ\n`;
  const ops = diffLines(aText, bText);
  if (ops.every((op) => op.type === 'eq')) return '';
  const lines = [`--- ${aLabel}`, `+++ ${bLabel}`];
  for (const hunk of groupHunks(ops, context)) {
    lines.push(`@@ -${formatRange(hunk.aStart, hunk.aCount)} +${formatRange(hunk.bStart, hunk.bCount)} @@`);
    for (const op of hunk.ops) {
      const prefix = op.type === 'add' ? '+' : op.type === 'del' ? '-' : ' ';
      lines.push(`${prefix}${op.value}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export function diffFile(path, aContent, bContent, options = {}) {
  const aExists = aContent !== null && aContent !== undefined;
  const bExists = bContent !== null && bContent !== undefined;
  const aText = aExists ? toBuffer(aContent).toString('utf8') : '';
  const bText = bExists ? toBuffer(bContent).toString('utf8') : '';
  const binary = (aExists && isBinary(aContent)) || (bExists && isBinary(bContent));
  const ops = binary ? [] : diffLines(aText, bText);
  const stats = binary
    ? { additions: 0, deletions: 0, unchanged: 0, changed: aText === bText ? 0 : 1 }
    : diffStats(ops);
  let status = 'modified';
  if (!aExists && bExists) status = 'added';
  else if (aExists && !bExists) status = 'deleted';
  else if (aText === bText) status = 'unchanged';
  const header = [`diff --git a/${path} b/${path}`];
  if (status === 'added') header.push('new file');
  if (status === 'deleted') header.push('deleted file');
  const body = status === 'unchanged'
    ? ''
    : formatUnifiedDiff(aText, bText, {
        aLabel: aExists ? `a/${path}` : '/dev/null',
        bLabel: bExists ? `b/${path}` : '/dev/null',
        context: options.context ?? 3,
      });
  return {
    path,
    status,
    binary,
    ops,
    stats,
    patch: body === '' ? '' : `${header.join('\n')}\n${body}`,
  };
}

export function diffMaps(aMap, bMap, options = {}) {
  const paths = [...new Set([...aMap.keys(), ...bMap.keys()])].sort();
  const results = [];
  for (const path of paths) {
    const a = aMap.get(path);
    const b = bMap.get(path);
    const aContent = a === undefined ? null : (a.content ?? a);
    const bContent = b === undefined ? null : (b.content ?? b);
    const aOid = a?.oid;
    const bOid = b?.oid;
    if (aOid && bOid && aOid === bOid && a.mode === b.mode) continue;
    if (aContent !== null && bContent !== null && toBuffer(aContent).equals(toBuffer(bContent)) && a?.mode === b?.mode) continue;
    results.push(diffFile(path, aContent, bContent, options));
  }
  return results;
}

export function parseUnifiedDiff(patch) {
  const lines = String(patch).split('\n');
  const files = [];
  let current = null;
  let hunk = null;
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const match = /^diff --git a\/(.*) b\/(.*)$/.exec(line);
      current = { aPath: match?.[1] ?? null, bPath: match?.[2] ?? null, hunks: [] };
      files.push(current);
      hunk = null;
      continue;
    }
    if (line.startsWith('--- ')) {
      if (!current) {
        current = { aPath: null, bPath: null, hunks: [] };
        files.push(current);
      }
      current.aLabel = line.slice(4);
      continue;
    }
    if (line.startsWith('+++ ')) {
      if (current) current.bLabel = line.slice(4);
      continue;
    }
    const hunkMatch = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunkMatch) {
      hunk = {
        aStart: Number(hunkMatch[1]),
        aCount: hunkMatch[2] === undefined ? 1 : Number(hunkMatch[2]),
        bStart: Number(hunkMatch[3]),
        bCount: hunkMatch[4] === undefined ? 1 : Number(hunkMatch[4]),
        lines: [],
      };
      if (!current) {
        current = { aPath: null, bPath: null, hunks: [] };
        files.push(current);
      }
      current.hunks.push(hunk);
      continue;
    }
    if (hunk && (line.startsWith(' ') || line.startsWith('+') || line.startsWith('-'))) {
      hunk.lines.push({ type: line[0] === '+' ? 'add' : line[0] === '-' ? 'del' : 'eq', value: line.slice(1) });
    }
  }
  return files;
}

export function applyUnifiedDiff(originalText, patch) {
  const files = parseUnifiedDiff(patch);
  if (files.length === 0) return String(originalText);
  const original = splitLines(originalText);
  const result = [];
  let cursor = 0;
  for (const hunk of files[0].hunks) {
    const hunkStart = hunk.aCount === 0 ? hunk.aStart : hunk.aStart - 1;
    while (cursor < hunkStart) {
      result.push(original[cursor]);
      cursor += 1;
    }
    for (const line of hunk.lines) {
      if (line.type === 'eq') {
        if (original[cursor] !== line.value) throw new Error(`patch context mismatch at line ${cursor + 1}`);
        result.push(line.value);
        cursor += 1;
      } else if (line.type === 'del') {
        if (original[cursor] !== line.value) throw new Error(`patch deletion mismatch at line ${cursor + 1}`);
        cursor += 1;
      } else result.push(line.value);
    }
  }
  while (cursor < original.length) {
    result.push(original[cursor]);
    cursor += 1;
  }
  return result.length === 0 ? '' : `${result.join('\n')}\n`;
}

export function wordDiff(aText, bText) {
  const tokenize = (text) => String(text).split(/(\s+)/).filter((token) => token.length > 0);
  return myersDiff(tokenize(aText), tokenize(bText));
}

export function similarityIndex(aText, bText) {
  const a = splitLines(aText);
  const b = splitLines(bText);
  if (a.length === 0 && b.length === 0) return 1;
  const ops = myersDiff(a, b);
  const common = ops.filter((op) => op.type === 'eq').length;
  return (2 * common) / (a.length + b.length);
}
