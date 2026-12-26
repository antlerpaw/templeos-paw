// Rope and gap buffer: the two text-storage structures behind the editor.
//
// Rope is a treap (randomised BST) of string chunks keyed by position, so
// insert/delete/slice stay O(log n) on large documents. GapBuffer keeps one
// contiguous array with a movable gap, which is fastest for the common
// editor pattern of many small edits near one cursor. The editor uses the
// gap buffer for the live document and the rope for snapshots / large pastes;
// both expose the same small interface and are interchangeable in tests.

const CHUNK_SIZE = 512;
let prioritySeed = 0x9e3779b9;

function nextPriority() {
  // xorshift32: deterministic priorities keep tests reproducible.
  prioritySeed ^= prioritySeed << 13;
  prioritySeed ^= prioritySeed >>> 17;
  prioritySeed ^= prioritySeed << 5;
  prioritySeed >>>= 0;
  return prioritySeed;
}

function chunkText(text) {
  const chunks = [];
  for (let i = 0; i < text.length; i += CHUNK_SIZE) {
    chunks.push(text.slice(i, i + CHUNK_SIZE));
  }
  return chunks;
}

class RopeNode {
  constructor(text) {
    this.text = text;
    this.priority = nextPriority();
    this.left = null;
    this.right = null;
    this.length = text.length;
    this.lines = countNewlines(text);
  }

  recalc() {
    this.length = this.text.length
      + (this.left?.length ?? 0) + (this.right?.length ?? 0);
    this.lines = countNewlines(this.text)
      + (this.left?.lines ?? 0) + (this.right?.lines ?? 0);
    return this;
  }
}

function countNewlines(text) {
  let count = 0;
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') count++;
  return count;
}

function mergeNodes(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.priority < b.priority) {
    a.right = mergeNodes(a.right, b);
    return a.recalc();
  }
  b.left = mergeNodes(a, b.left);
  return b.recalc();
}

/** Split into [first `at` chars, rest]. */
function splitNode(root, at) {
  if (!root) return [null, null];
  const leftLength = root.left?.length ?? 0;
  if (at < leftLength) {
    const [l, r] = splitNode(root.left, at);
    root.left = r;
    return [l, root.recalc()];
  }
  if (at > leftLength + root.text.length) {
    const [l, r] = splitNode(root.right, at - leftLength - root.text.length);
    root.right = l;
    return [root.recalc(), r];
  }
  const cut = at - leftLength;
  const leftText = root.text.slice(0, cut);
  const rightText = root.text.slice(cut);
  const left = leftText
    ? mergeNodes(root.left, new RopeNode(leftText))
    : root.left;
  const right = rightText
    ? mergeNodes(new RopeNode(rightText), root.right)
    : root.right;
  return [left, right];
}

function collectText(root, out) {
  if (!root) return;
  collectText(root.left, out);
  out.push(root.text);
  collectText(root.right, out);
}

function nodeCharAt(root, index) {
  let current = root;
  let at = index;
  while (current) {
    const leftLength = current.left?.length ?? 0;
    if (at < leftLength) {
      current = current.left;
    } else if (at < leftLength + current.text.length) {
      return current.text[at - leftLength];
    } else {
      at -= leftLength + current.text.length;
      current = current.right;
    }
  }
  return '';
}

function nodeDepth(root) {
  if (!root) return 0;
  return 1 + Math.max(nodeDepth(root.left), nodeDepth(root.right));
}

export class Rope {
  constructor(text = '') {
    this.root = null;
    if (text) this.root = Rope.fromText(text).root;
  }

  static fromText(text) {
    const rope = new Rope();
    for (const chunk of chunkText(String(text))) {
      rope.root = mergeNodes(rope.root, new RopeNode(chunk));
    }
    return rope;
  }

  get length() {
    return this.root?.length ?? 0;
  }

  get lineCount() {
    return (this.root?.lines ?? 0) + 1;
  }

  get depth() {
    return nodeDepth(this.root);
  }

  insert(index, text) {
    const value = String(text);
    if (!value) return this;
    const at = clampIndex(index, this.length);
    const [left, right] = splitNode(this.root, at);
    let middle = null;
    for (const chunk of chunkText(value)) {
      middle = mergeNodes(middle, new RopeNode(chunk));
    }
    this.root = mergeNodes(mergeNodes(left, middle), right);
    return this;
  }

  delete(start, end) {
    const from = clampIndex(start, this.length);
    const to = clampIndex(end, this.length);
    if (to <= from) return this;
    const [left, rest] = splitNode(this.root, from);
    const [, right] = splitNode(rest, to - from);
    this.root = mergeNodes(left, right);
    return this;
  }

  replace(start, end, text) {
    this.delete(start, end);
    this.insert(start, text);
    return this;
  }

  append(text) {
    return this.insert(this.length, text);
  }

  prepend(text) {
    return this.insert(0, text);
  }

  charAt(index) {
    if (index < 0 || index >= this.length) return '';
    return nodeCharAt(this.root, index);
  }

  slice(start = 0, end = this.length) {
    const from = clampIndex(start, this.length);
    const to = clampIndex(end, this.length);
    if (to <= from) return '';
    const [left, rest] = splitNode(this.root, from);
    const [middle, right] = splitNode(rest, to - from);
    const parts = [];
    collectText(middle, parts);
    this.root = mergeNodes(left, mergeNodes(middle, right));
    return parts.join('');
  }

  substring(start, length) {
    return this.slice(start, start + Math.max(0, length));
  }

  toString() {
    const parts = [];
    collectText(this.root, parts);
    return parts.join('');
  }

  /** Offset of the first character of `line` (0-based), or -1. */
  offsetOfLine(line) {
    if (line <= 0) return 0;
    const text = this.toString();
    let seen = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\n') {
        seen++;
        if (seen === line) return i + 1;
      }
    }
    return -1;
  }

  lineAt(line) {
    const start = this.offsetOfLine(line);
    if (start === -1) return null;
    const text = this.toString();
    const end = text.indexOf('\n', start);
    return text.slice(start, end === -1 ? text.length : end);
  }

  lines() {
    return this.toString().split('\n');
  }

  /** {line, col} (0-based) for a character offset. */
  positionAt(offset) {
    const at = clampIndex(offset, this.length);
    const before = this.slice(0, at);
    const line = countNewlines(before);
    const lastBreak = before.lastIndexOf('\n');
    return { line, col: at - lastBreak - 1 };
  }

  offsetAt(line, col) {
    const start = this.offsetOfLine(line);
    if (start === -1) return this.length;
    const lineText = this.lineAt(line) ?? '';
    return start + Math.min(Math.max(0, col), lineText.length);
  }

  indexOf(needle, from = 0) {
    return this.toString().indexOf(needle, from);
  }

  clone() {
    return Rope.fromText(this.toString());
  }

  equals(other) {
    return other instanceof Rope && this.length === other.length
      && this.toString() === other.toString();
  }
}

function clampIndex(index, length) {
  if (!Number.isFinite(index)) return 0;
  return Math.min(length, Math.max(0, Math.trunc(index)));
}

export class GapBuffer {
  constructor(text = '', capacity = 1024) {
    const initial = String(text);
    this.buffer = new Array(Math.max(capacity, initial.length * 2, 16));
    this.gapStart = initial.length;
    this.gapEnd = this.buffer.length;
    for (let i = 0; i < initial.length; i++) this.buffer[i] = initial[i];
  }

  get length() {
    return this.buffer.length - (this.gapEnd - this.gapStart);
  }

  get gapSize() {
    return this.gapEnd - this.gapStart;
  }

  get capacity() {
    return this.buffer.length;
  }

  /** Move the gap so it starts at `index` (the usual cursor position). */
  moveGap(index) {
    const at = clampIndex(index, this.length);
    if (at < this.gapStart) {
      const count = this.gapStart - at;
      for (let i = 0; i < count; i++) {
        this.buffer[this.gapEnd - 1 - i] = this.buffer[this.gapStart - 1 - i];
      }
      this.gapStart = at;
      this.gapEnd -= count;
    } else if (at > this.gapStart) {
      const count = at - this.gapStart;
      for (let i = 0; i < count; i++) {
        this.buffer[this.gapStart + i] = this.buffer[this.gapEnd + i];
      }
      this.gapStart = at;
      this.gapEnd += count;
    }
    return this;
  }

  grow(needed) {
    if (this.gapSize >= needed) return;
    const old = this.toString();
    const newCapacity = Math.max(this.buffer.length * 2, old.length + needed + 64);
    const next = new Array(newCapacity);
    for (let i = 0; i < old.length; i++) next[i] = old[i];
    this.buffer = next;
    this.gapStart = old.length;
    this.gapEnd = newCapacity;
  }

  insert(index, text) {
    const value = String(text);
    if (!value) return this;
    const at = clampIndex(index, this.length);
    this.moveGap(at);
    this.grow(value.length);
    this.moveGap(at);
    for (let i = 0; i < value.length; i++) {
      this.buffer[this.gapStart + i] = value[i];
    }
    this.gapStart += value.length;
    return this;
  }

  delete(start, end) {
    const from = clampIndex(start, this.length);
    const to = clampIndex(end, this.length);
    if (to <= from) return this;
    this.moveGap(from);
    this.gapEnd += to - from;
    return this;
  }

  replace(start, end, text) {
    this.delete(start, end);
    this.insert(start, text);
    return this;
  }

  append(text) {
    return this.insert(this.length, text);
  }

  charAt(index) {
    if (index < 0 || index >= this.length) return '';
    return index < this.gapStart
      ? this.buffer[index]
      : this.buffer[index + this.gapSize];
  }

  slice(start = 0, end = this.length) {
    const from = clampIndex(start, this.length);
    const to = clampIndex(end, this.length);
    if (to <= from) return '';
    let out = '';
    for (let i = from; i < to; i++) out += this.charAt(i);
    return out;
  }

  toString() {
    const before = this.buffer.slice(0, this.gapStart).join('');
    const after = this.buffer.slice(this.gapEnd).join('');
    return before + after;
  }

  get lineCount() {
    return countNewlines(this.toString()) + 1;
  }

  lines() {
    return this.toString().split('\n');
  }

  offsetOfLine(line) {
    if (line <= 0) return 0;
    const text = this.toString();
    let seen = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\n') {
        seen++;
        if (seen === line) return i + 1;
      }
    }
    return -1;
  }

  lineAt(line) {
    const start = this.offsetOfLine(line);
    if (start === -1) return null;
    const text = this.toString();
    const end = text.indexOf('\n', start);
    return text.slice(start, end === -1 ? text.length : end);
  }

  positionAt(offset) {
    const at = clampIndex(offset, this.length);
    const before = this.slice(0, at);
    const line = countNewlines(before);
    return { line, col: at - before.lastIndexOf('\n') - 1 };
  }

  offsetAt(line, col) {
    const start = this.offsetOfLine(line);
    if (start === -1) return this.length;
    const lineText = this.lineAt(line) ?? '';
    return start + Math.min(Math.max(0, col), lineText.length);
  }

  indexOf(needle, from = 0) {
    return this.toString().indexOf(needle, from);
  }

  clone() {
    return new GapBuffer(this.toString());
  }

  toRope() {
    return Rope.fromText(this.toString());
  }

  static fromRope(rope) {
    return new GapBuffer(rope.toString());
  }
}

export { countNewlines, clampIndex };
