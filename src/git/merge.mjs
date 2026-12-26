import { diffLines, splitLines } from './diff.mjs';
import { toBuffer } from './hash.mjs';
import { MODE_BLOB, MODE_TREE, parseTree, serializeTree } from './objects.mjs';

export function flattenTree(store, treeOid, prefix = '', output = new Map()) {
  if (!treeOid) return output;
  const object = store.read(treeOid);
  if (object.type !== 'tree') throw new Error(`object ${treeOid} is not a tree`);
  for (const entry of parseTree(object.payload)) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.mode === MODE_TREE) flattenTree(store, entry.oid, path, output);
    else output.set(path, { path, mode: entry.mode, oid: entry.oid });
  }
  return output;
}

export function buildTreeFromFlat(store, flatMap) {
  const root = new Map();
  const ensureDir = (parts) => {
    let node = root;
    for (const part of parts) {
      if (!node.has(part)) node.set(part, new Map());
      const child = node.get(part);
      if (!(child instanceof Map)) throw new Error(`path conflict while building tree at ${part}`);
      node = child;
    }
    return node;
  };
  for (const [path, entry] of [...flatMap.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const parts = path.split('/');
    const name = parts.pop();
    const dir = ensureDir(parts);
    dir.set(name, { mode: entry.mode ?? MODE_BLOB, oid: entry.oid });
  }
  const writeNode = (node) => {
    const entries = [];
    for (const [name, child] of node.entries()) {
      if (child instanceof Map) entries.push({ mode: MODE_TREE, name, oid: writeNode(child) });
      else entries.push({ mode: child.mode, name, oid: child.oid });
    }
    return store.write('tree', serializeTree(entries));
  };
  return writeNode(root);
}

function changedRanges(baseLines, otherLines) {
  const ops = diffLines(baseLines.join('\n'), otherLines.join('\n'));
  const ranges = [];
  let current = null;
  for (const op of ops) {
    if (op.type === 'eq') {
      if (current) ranges.push(current);
      current = null;
      continue;
    }
    if (!current) current = { baseStart: op.aIndex, baseEnd: op.aIndex, lines: [] };
    if (op.type === 'del') current.baseEnd = op.aIndex + 1;
    else current.lines.push(op.value);
  }
  if (current) ranges.push(current);
  return ranges;
}

function rangesOverlap(a, b) {
  if (a.baseStart === a.baseEnd && b.baseStart === b.baseEnd) return a.baseStart === b.baseStart;
  if (a.baseStart === a.baseEnd) return a.baseStart > b.baseStart && a.baseStart < b.baseEnd;
  if (b.baseStart === b.baseEnd) return b.baseStart > a.baseStart && b.baseStart < a.baseEnd;
  return a.baseStart < b.baseEnd && b.baseStart < a.baseEnd;
}

function applyRanges(baseLines, ranges, start, end) {
  const result = [];
  let cursor = start;
  for (const range of ranges) {
    while (cursor < range.baseStart) {
      result.push(baseLines[cursor]);
      cursor += 1;
    }
    result.push(...range.lines);
    cursor = Math.max(cursor, range.baseEnd);
  }
  while (cursor < end) {
    result.push(baseLines[cursor]);
    cursor += 1;
  }
  return result;
}

export function threeWayMergeText(baseText, oursText, theirsText, options = {}) {
  const base = splitLines(baseText);
  const ours = splitLines(oursText);
  const theirs = splitLines(theirsText);
  const oursRanges = changedRanges(base, ours);
  const theirsRanges = changedRanges(base, theirs);
  const oursLabel = options.oursLabel ?? 'ours';
  const theirsLabel = options.theirsLabel ?? 'theirs';
  const markerSize = options.markerSize ?? 7;
  const result = [];
  const conflicts = [];
  let cursor = 0;
  let oursIndex = 0;
  let theirsIndex = 0;
  while (oursIndex < oursRanges.length || theirsIndex < theirsRanges.length) {
    const oursRange = oursRanges[oursIndex];
    const theirsRange = theirsRanges[theirsIndex];
    if (oursRange && theirsRange && rangesOverlap(oursRange, theirsRange)) {
      const groupStart = Math.min(oursRange.baseStart, theirsRange.baseStart);
      let groupEnd = Math.max(oursRange.baseEnd, theirsRange.baseEnd);
      const groupOurs = [oursRange];
      const groupTheirs = [theirsRange];
      oursIndex += 1;
      theirsIndex += 1;
      let expanded = true;
      while (expanded) {
        expanded = false;
        while (oursIndex < oursRanges.length && rangesOverlap({ baseStart: groupStart, baseEnd: groupEnd }, oursRanges[oursIndex])) {
          groupEnd = Math.max(groupEnd, oursRanges[oursIndex].baseEnd);
          groupOurs.push(oursRanges[oursIndex]);
          oursIndex += 1;
          expanded = true;
        }
        while (theirsIndex < theirsRanges.length && rangesOverlap({ baseStart: groupStart, baseEnd: groupEnd }, theirsRanges[theirsIndex])) {
          groupEnd = Math.max(groupEnd, theirsRanges[theirsIndex].baseEnd);
          groupTheirs.push(theirsRanges[theirsIndex]);
          theirsIndex += 1;
          expanded = true;
        }
      }
      while (cursor < groupStart) {
        result.push(base[cursor]);
        cursor += 1;
      }
      const oursLines = applyRanges(base, groupOurs, groupStart, groupEnd);
      const theirsLines = applyRanges(base, groupTheirs, groupStart, groupEnd);
      if (oursLines.join('\n') === theirsLines.join('\n')) result.push(...oursLines);
      else {
        conflicts.push({ baseStart: groupStart, baseEnd: groupEnd, ours: oursLines, theirs: theirsLines });
        result.push(`${'<'.repeat(markerSize)} ${oursLabel}`);
        result.push(...oursLines);
        result.push('='.repeat(markerSize));
        result.push(...theirsLines);
        result.push(`${'>'.repeat(markerSize)} ${theirsLabel}`);
      }
      cursor = groupEnd;
      continue;
    }
    const next = !theirsRange || (oursRange && oursRange.baseStart <= theirsRange.baseStart) ? oursRange : theirsRange;
    const isOurs = next === oursRange;
    while (cursor < next.baseStart) {
      result.push(base[cursor]);
      cursor += 1;
    }
    result.push(...next.lines);
    cursor = Math.max(cursor, next.baseEnd);
    if (isOurs) oursIndex += 1;
    else theirsIndex += 1;
  }
  while (cursor < base.length) {
    result.push(base[cursor]);
    cursor += 1;
  }
  return {
    clean: conflicts.length === 0,
    conflicts,
    text: result.length === 0 ? '' : `${result.join('\n')}\n`,
    lines: result,
  };
}

function sameEntry(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.oid === b.oid && a.mode === b.mode;
}

export function mergeTrees(store, baseTreeOid, oursTreeOid, theirsTreeOid, options = {}) {
  const base = flattenTree(store, baseTreeOid);
  const ours = flattenTree(store, oursTreeOid);
  const theirs = flattenTree(store, theirsTreeOid);
  const paths = [...new Set([...base.keys(), ...ours.keys(), ...theirs.keys()])].sort();
  const merged = new Map();
  const conflicts = [];
  const autoMerged = [];
  for (const path of paths) {
    const baseEntry = base.get(path) ?? null;
    const oursEntry = ours.get(path) ?? null;
    const theirsEntry = theirs.get(path) ?? null;
    if (sameEntry(oursEntry, theirsEntry)) {
      if (oursEntry) merged.set(path, oursEntry);
      continue;
    }
    if (sameEntry(baseEntry, oursEntry)) {
      if (theirsEntry) merged.set(path, theirsEntry);
      continue;
    }
    if (sameEntry(baseEntry, theirsEntry)) {
      if (oursEntry) merged.set(path, oursEntry);
      continue;
    }
    if (baseEntry && oursEntry && theirsEntry && oursEntry.mode === theirsEntry.mode) {
      const baseContent = store.read(baseEntry.oid).payload;
      const oursContent = store.read(oursEntry.oid).payload;
      const theirsContent = store.read(theirsEntry.oid).payload;
      const binary = [baseContent, oursContent, theirsContent].some((content) => content.includes(0));
      if (!binary) {
        const result = threeWayMergeText(baseContent.toString('utf8'), oursContent.toString('utf8'), theirsContent.toString('utf8'), options);
        if (result.clean) {
          const oid = store.writeBlob(result.text);
          merged.set(path, { path, mode: oursEntry.mode, oid });
          autoMerged.push(path);
          continue;
        }
        const conflictOid = store.writeBlob(result.text);
        merged.set(path, { path, mode: oursEntry.mode, oid: conflictOid });
        conflicts.push({ path, type: 'content', base: baseEntry, ours: oursEntry, theirs: theirsEntry, mergedOid: conflictOid, hunks: result.conflicts });
        continue;
      }
    }
    let type = 'content';
    if (baseEntry && (!oursEntry || !theirsEntry)) type = 'modify/delete';
    else if (!baseEntry && oursEntry && theirsEntry) type = 'add/add';
    else if (oursEntry && theirsEntry && oursEntry.mode !== theirsEntry.mode) type = 'mode';
    const chosen = oursEntry ?? theirsEntry;
    if (chosen) merged.set(path, chosen);
    conflicts.push({ path, type, base: baseEntry, ours: oursEntry, theirs: theirsEntry, mergedOid: chosen?.oid ?? null });
  }
  return {
    clean: conflicts.length === 0,
    conflicts,
    autoMerged,
    merged,
    treeOid: buildTreeFromFlat(store, merged),
  };
}

export function mergeBlobs(store, baseOid, oursOid, theirsOid, options = {}) {
  const readText = (oid) => (oid ? store.read(oid).payload.toString('utf8') : '');
  const result = threeWayMergeText(readText(baseOid), readText(oursOid), readText(theirsOid), options);
  return { ...result, oid: store.writeBlob(toBuffer(result.text)) };
}
