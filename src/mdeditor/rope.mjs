const LEAF_SIZE = 512;
class RopeNode {
  constructor(text) {
    this.text = text ?? null;
    this.left = null;
    this.right = null;
    this.length = text ? text.length : 0;
    this.lineCount = text ? countNewlines(text) : 0;
    this.height = 0;
  }
  get isLeaf() {
    return this.text !== null;
  }
  recalculate() {
    if (this.isLeaf) {
      this.length = this.text.length;
      this.lineCount = countNewlines(this.text);
      this.height = 0;
      return this;
    }
    const leftLength = this.left ? this.left.length : 0;
    const rightLength = this.right ? this.right.length : 0;
    const leftLines = this.left ? this.left.lineCount : 0;
    const rightLines = this.right ? this.right.lineCount : 0;
    const leftHeight = this.left ? this.left.height : -1;
    const rightHeight = this.right ? this.right.height : -1;
    this.length = leftLength + rightLength;
    this.lineCount = leftLines + rightLines;
    this.height = Math.max(leftHeight, rightHeight) + 1;
    return this;
  }
}
function countNewlines(text) {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) if (text[i] === "\n") count += 1;
  return count;
}
function makeBranch(left, right) {
  if (!left) return right;
  if (!right) return left;
  const node = new RopeNode(null);
  node.left = left;
  node.right = right;
  return node.recalculate();
}
function buildFromText(text) {
  if (text === "") return new RopeNode("");
  const leaves = [];
  for (let i = 0; i < text.length; i += LEAF_SIZE) leaves.push(new RopeNode(text.slice(i, i + LEAF_SIZE)));
  return buildBalanced(leaves, 0, leaves.length);
}
function buildBalanced(leaves, start, end) {
  if (end - start === 1) return leaves[start];
  const mid = start + Math.floor((end - start) / 2);
  const left = buildBalanced(leaves, start, mid);
  const right = buildBalanced(leaves, mid, end);
  return makeBranch(left, right);
}
function collectLeaves(node, out) {
  if (!node) return;
  if (node.isLeaf) {
    if (node.text !== "") out.push(node.text);
    return;
  }
  collectLeaves(node.left, out);
  collectLeaves(node.right, out);
}
function splitNode(node, index) {
  if (!node) return [null, null];
  if (node.isLeaf) {
    const leftText = node.text.slice(0, index);
    const rightText = node.text.slice(index);
    const left = leftText === "" ? null : new RopeNode(leftText);
    const right = rightText === "" ? null : new RopeNode(rightText);
    return [left, right];
  }
  const leftLength = node.left ? node.left.length : 0;
  if (index < leftLength) {
    const [leftLeft, leftRight] = splitNode(node.left, index);
    return [leftLeft, makeBranch(leftRight, node.right)];
  }
  if (index > leftLength) {
    const [rightLeft, rightRight] = splitNode(node.right, index - leftLength);
    return [makeBranch(node.left, rightLeft), rightRight];
  }
  return [node.left, node.right];
}
function nodeToString(node, parts) {
  if (!node) return;
  if (node.isLeaf) {
    parts.push(node.text);
    return;
  }
  nodeToString(node.left, parts);
  nodeToString(node.right, parts);
}
function nodeCharAt(node, index) {
  if (!node || index < 0 || index >= node.length) return "";
  if (node.isLeaf) return node.text[index] ?? "";
  const leftLength = node.left ? node.left.length : 0;
  if (index < leftLength) return nodeCharAt(node.left, index);
  return nodeCharAt(node.right, index - leftLength);
}
function nodeSlice(node, start, end, parts) {
  if (!node || start >= end) return;
  if (node.isLeaf) {
    parts.push(node.text.slice(start, end));
    return;
  }
  const leftLength = node.left ? node.left.length : 0;
  if (start < leftLength) nodeSlice(node.left, start, Math.min(end, leftLength), parts);
  if (end > leftLength) nodeSlice(node.right, Math.max(0, start - leftLength), end - leftLength, parts);
}
export class Rope {
  constructor(text = "") {
    this.root = buildFromText(String(text ?? ""));
  }
  static from(text) {
    return new Rope(text);
  }
  get length() {
    return this.root ? this.root.length : 0;
  }
  get lineCount() {
    const newlines = this.root ? this.root.lineCount : 0;
    if (this.length === 0) return 1;
    return newlines + 1;
  }
  get height() {
    return this.root ? this.root.height : 0;
  }
  isEmpty() {
    return this.length === 0;
  }
  toString() {
    const parts = [];
    nodeToString(this.root, parts);
    return parts.join("");
  }
  charAt(index) {
    const at = Math.floor(index);
    if (at < 0 || at >= this.length) return "";
    return nodeCharAt(this.root, at);
  }
  slice(start = 0, end = this.length) {
    const from = clampIndex(start, this.length);
    const to = clampIndex(end, this.length);
    if (from >= to) return "";
    const parts = [];
    nodeSlice(this.root, from, to, parts);
    return parts.join("");
  }
  insert(index, text) {
    const value = String(text ?? "");
    if (value === "") return this;
    const at = clampIndex(index, this.length);
    const [left, right] = splitNode(this.root, at);
    const middle = buildFromText(value);
    this.root = makeBranch(makeBranch(left, middle), right);
    this.maybeRebalance();
    return this;
  }
  delete(start, end) {
    const from = clampIndex(start, this.length);
    const to = clampIndex(end, this.length);
    if (from >= to) return this;
    const [left] = splitNode(this.root, from);
    const [, right] = splitNode(this.root, to);
    this.root = makeBranch(left, right) ?? new RopeNode("");
    this.maybeRebalance();
    return this;
  }
  replace(start, end, text) {
    const from = clampIndex(start, this.length);
    const to = clampIndex(end, this.length);
    const [left] = splitNode(this.root, from);
    const [, right] = splitNode(this.root, to);
    const middle = buildFromText(String(text ?? ""));
    this.root = makeBranch(makeBranch(left, middle), right) ?? new RopeNode("");
    this.maybeRebalance();
    return this;
  }
  append(text) {
    return this.insert(this.length, text);
  }
  prepend(text) {
    return this.insert(0, text);
  }
  concat(other) {
    const text = other instanceof Rope ? other.toString() : String(other ?? "");
    return new Rope(this.toString() + text);
  }
  clone() {
    return new Rope(this.toString());
  }
  maybeRebalance() {
    const leaves = [];
    collectLeaves(this.root, leaves);
    const expected = Math.ceil(Math.log2(Math.max(2, leaves.length))) + 2;
    if (this.height > expected * 2 + 8) this.rebalance();
  }
  rebalance() {
    this.root = buildFromText(this.toString());
    return this;
  }
  leafCount() {
    const leaves = [];
    collectLeaves(this.root, leaves);
    return leaves.length;
  }
  leaves() {
    const leaves = [];
    collectLeaves(this.root, leaves);
    return leaves;
  }
  indexOf(search, fromIndex = 0) {
    const needle = String(search ?? "");
    if (needle === "") return clampIndex(fromIndex, this.length);
    return this.toString().indexOf(needle, fromIndex);
  }
  lastIndexOf(search, fromIndex = this.length) {
    return this.toString().lastIndexOf(String(search ?? ""), fromIndex);
  }
  includes(search) {
    return this.indexOf(search) !== -1;
  }
  startsWith(prefix) {
    return this.slice(0, String(prefix).length) === String(prefix);
  }
  endsWith(suffix) {
    const text = String(suffix);
    return this.slice(this.length - text.length) === text;
  }
  lineStartOffset(line) {
    const target = Math.max(0, Math.floor(line) || 0);
    if (target === 0) return 0;
    const text = this.toString();
    let seen = 0;
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === "\n") {
        seen += 1;
        if (seen === target) return i + 1;
      }
    }
    return text.length;
  }
  lineEndOffset(line) {
    const start = this.lineStartOffset(line);
    const text = this.toString();
    const newline = text.indexOf("\n", start);
    return newline === -1 ? text.length : newline;
  }
  getLine(line) {
    const start = this.lineStartOffset(line);
    const end = this.lineEndOffset(line);
    return this.slice(start, end);
  }
  getLines(startLine = 0, endLine = this.lineCount) {
    const lines = [];
    const from = Math.max(0, Math.floor(startLine) || 0);
    const to = Math.min(this.lineCount, Math.floor(endLine) || 0);
    for (let line = from; line < to; line += 1) lines.push(this.getLine(line));
    return lines;
  }
  offsetToPosition(offset) {
    const at = clampIndex(offset, this.length);
    const before = this.slice(0, at);
    const lines = before.split("\n");
    return { line: lines.length - 1, column: lines[lines.length - 1].length, offset: at };
  }
  positionToOffset(line, column) {
    const targetLine = Math.min(Math.max(0, Math.floor(line) || 0), this.lineCount - 1);
    const start = this.lineStartOffset(targetLine);
    const end = this.lineEndOffset(targetLine);
    const targetColumn = Math.max(0, Math.floor(column) || 0);
    return Math.min(start + targetColumn, end);
  }
  *[Symbol.iterator]() {
    yield* this.toString();
  }
  equals(other) {
    const text = other instanceof Rope ? other.toString() : String(other ?? "");
    return this.toString() === text;
  }
}
function clampIndex(index, length) {
  let value = Math.floor(Number(index) || 0);
  if (value < 0) value = Math.max(0, length + value);
  if (value > length) value = length;
  return value;
}
