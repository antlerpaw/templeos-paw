import { compareStrings } from "./bytes.mjs";
import { concatBytes, hexToBytes, isHexDigest, sha256, sha256Hex, utf8Encode } from "./sha256.mjs";
export const EMPTY_ROOT = sha256Hex(new Uint8Array(0));
export function leafHash(data) {
  const bytes = typeof data === "string" ? utf8Encode(data) : data;
  return sha256Hex(concatBytes([Uint8Array.from([0]), bytes]));
}
export function nodeHash(leftHex, rightHex) {
  if (!isHexDigest(leftHex) || !isHexDigest(rightHex)) {
    throw new TypeError("node hash inputs must be sha256 hex");
  }
  return sha256Hex(concatBytes([Uint8Array.from([1]), hexToBytes(leftHex), hexToBytes(rightHex)]));
}
export function hashPairSorted(a, b) {
  return compareStrings(a, b) <= 0 ? nodeHash(a, b) : nodeHash(b, a);
}
export class MerkleTree {
  constructor(leaves = []) {
    this.leaves = [];
    this.levels = [];
    for (const leaf of leaves) {
      this.appendLeafHash(leaf);
    }
    this.#rebuild();
  }
  static fromData(items) {
    const tree = new MerkleTree();
    for (const item of items) {
      tree.leaves.push(leafHash(item));
    }
    tree.#rebuild();
    return tree;
  }
  static fromLeafHashes(hashes) {
    return new MerkleTree(hashes);
  }
  appendLeafHash(hash) {
    if (!isHexDigest(hash)) {
      throw new TypeError("leaf hash must be sha256 hex");
    }
    this.leaves.push(hash);
    this.#rebuild();
    return this.leaves.length - 1;
  }
  appendData(data) {
    return this.appendLeafHash(leafHash(data));
  }
  #rebuild() {
    this.levels = [];
    if (this.leaves.length === 0) {
      this.levels = [[EMPTY_ROOT]];
      return;
    }
    let level = [...this.leaves];
    this.levels.push(level);
    while (level.length > 1) {
      const next = [];
      for (let i = 0; i < level.length; i += 2) {
        const left = level[i];
        const right = i + 1 < level.length ? level[i + 1] : level[i];
        next.push(nodeHash(left, right));
      }
      this.levels.push(next);
      level = next;
    }
  }
  root() {
    if (this.leaves.length === 0) {
      return EMPTY_ROOT;
    }
    return this.levels[this.levels.length - 1][0];
  }
  size() {
    return this.leaves.length;
  }
  height() {
    return this.levels.length;
  }
  leafAt(index) {
    if (index < 0 || index >= this.leaves.length) {
      throw new RangeError("leaf index out of bounds");
    }
    return this.leaves[index];
  }
  proof(index) {
    if (index < 0 || index >= this.leaves.length) {
      throw new RangeError("proof index out of bounds");
    }
    const steps = [];
    let pos = index;
    for (let levelIndex = 0; levelIndex < this.levels.length - 1; levelIndex++) {
      const level = this.levels[levelIndex];
      const isRight = pos % 2 === 1;
      const siblingPos = isRight ? pos - 1 : pos + 1;
      const sibling = siblingPos < level.length ? level[siblingPos] : level[pos];
      steps.push({
        hash: sibling,
        position: isRight ? "left" : "right",
        level: levelIndex,
      });
      pos = Math.floor(pos / 2);
    }
    return {
      index,
      leaf: this.leaves[index],
      root: this.root(),
      steps,
      treeSize: this.leaves.length,
    };
  }
  verifyProof(proof) {
    return verifyMerkleProof(proof, this.root());
  }
  multiProof(indices) {
    const unique = [...new Set(indices)].sort((a, b) => a - b);
    return unique.map((index) => this.proof(index));
  }
  diff(other) {
    const otherTree = other instanceof MerkleTree ? other : MerkleTree.fromLeafHashes(other.leaves || other);
    const differing = [];
    const max = Math.max(this.leaves.length, otherTree.leaves.length);
    for (let i = 0; i < max; i++) {
      if (this.leaves[i] !== otherTree.leaves[i]) {
        differing.push(i);
      }
    }
    return {
      sameRoot: this.root() === otherTree.root(),
      differingIndices: differing,
      localSize: this.leaves.length,
      remoteSize: otherTree.leaves.length,
    };
  }
  subtreeRoots(depth = 1) {
    if (depth < 0 || depth >= this.levels.length) {
      return [this.root()];
    }
    const levelIndex = this.levels.length - 1 - depth;
    return [...this.levels[levelIndex]];
  }
  clone() {
    return new MerkleTree([...this.leaves]);
  }
  toJSON() {
    return {
      type: "merkle-tree",
      leaves: [...this.leaves],
      root: this.root(),
      size: this.leaves.length,
    };
  }
  static fromJSON(json) {
    const tree = new MerkleTree(json.leaves || []);
    if (json.root && tree.root() !== json.root) {
      throw new Error("merkle root mismatch on restore");
    }
    return tree;
  }
}
export function verifyMerkleProof(proof, expectedRoot = null) {
  if (!proof || !isHexDigest(proof.leaf) || !Array.isArray(proof.steps)) {
    return false;
  }
  let current = proof.leaf;
  for (const step of proof.steps) {
    if (!isHexDigest(step.hash)) {
      return false;
    }
    if (step.position === "left") {
      current = nodeHash(step.hash, current);
    } else if (step.position === "right") {
      current = nodeHash(current, step.hash);
    } else {
      return false;
    }
  }
  const root = expectedRoot || proof.root;
  return current === root;
}
export function merkleRootOfHashes(hashes) {
  return new MerkleTree(hashes).root();
}
export function merkleRootOfData(items) {
  return MerkleTree.fromData(items).root();
}
export class SparseMerkleTree {
  constructor(depth = 16) {
    if (!Number.isInteger(depth) || depth < 1 || depth > 64) {
      throw new RangeError("sparse merkle depth 1..64");
    }
    this.depth = depth;
    this.entries = new Map();
    this.emptyHashes = [EMPTY_ROOT];
    for (let i = 1; i <= depth; i++) {
      this.emptyHashes.push(nodeHash(this.emptyHashes[i - 1], this.emptyHashes[i - 1]));
    }
  }
  #keyBits(key) {
    const hash = sha256(utf8Encode(String(key)));
    const bits = [];
    for (let i = 0; i < this.depth; i++) {
      const byte = hash[Math.floor(i / 8)];
      bits.push((byte >> (7 - (i % 8))) & 1);
    }
    return bits;
  }
  set(key, valueHash) {
    if (!isHexDigest(valueHash)) {
      throw new TypeError("valueHash must be sha256 hex");
    }
    this.entries.set(String(key), valueHash);
    return this.root();
  }
  setData(key, data) {
    return this.set(key, leafHash(data));
  }
  delete(key) {
    const existed = this.entries.delete(String(key));
    return existed;
  }
  get(key) {
    return this.entries.get(String(key));
  }
  has(key) {
    return this.entries.has(String(key));
  }
  size() {
    return this.entries.size;
  }
  #nodeHashForPrefix(prefix) {
    const depth = prefix.length;
    if (depth === this.depth) {
      for (const [key, value] of this.entries) {
        const bits = this.#keyBits(key);
        if (bits.every((bit, index) => bit === prefix[index])) {
          return value;
        }
      }
      return this.emptyHashes[0];
    }
    let any = false;
    for (const key of this.entries.keys()) {
      const bits = this.#keyBits(key);
      if (prefix.every((bit, index) => bit === bits[index])) {
        any = true;
        break;
      }
    }
    if (!any) {
      return this.emptyHashes[this.depth - depth];
    }
    const left = this.#nodeHashForPrefix([...prefix, 0]);
    const right = this.#nodeHashForPrefix([...prefix, 1]);
    return nodeHash(left, right);
  }
  root() {
    if (this.entries.size === 0) {
      return this.emptyHashes[this.depth];
    }
    return this.#nodeHashForPrefix([]);
  }
  proof(key) {
    const bits = this.#keyBits(key);
    const steps = [];
    for (let level = this.depth - 1; level >= 0; level--) {
      const prefix = bits.slice(0, level);
      const siblingBit = bits[level] === 0 ? 1 : 0;
      const siblingPrefix = [...prefix, siblingBit];
      steps.push({
        hash: this.#nodeHashForPrefix(siblingPrefix),
        position: siblingBit === 0 ? "left" : "right",
        level,
      });
    }
    const value = this.get(key) || this.emptyHashes[0];
    return {
      key: String(key),
      leaf: value,
      present: this.has(key),
      root: this.root(),
      steps,
      depth: this.depth,
    };
  }
  verifyProof(proof) {
    return verifyMerkleProof(proof, this.root());
  }
  keys() {
    return [...this.entries.keys()].sort(compareStrings);
  }
  toJSON() {
    return {
      type: "sparse-merkle-tree",
      depth: this.depth,
      entries: Object.fromEntries([...this.entries].sort()),
      root: this.root(),
    };
  }
  static fromJSON(json) {
    const tree = new SparseMerkleTree(json.depth || 16);
    for (const key of Object.keys(json.entries || {})) {
      tree.entries.set(key, json.entries[key]);
    }
    if (json.root && tree.root() !== json.root) {
      throw new Error("sparse merkle root mismatch");
    }
    return tree;
  }
}
export class MerkleMountainRange {
  constructor() {
    this.leaves = [];
    this.peaks = [];
  }
  appendData(data) {
    return this.appendLeafHash(leafHash(data));
  }
  appendLeafHash(hash) {
    if (!isHexDigest(hash)) {
      throw new TypeError("leaf hash invalid");
    }
    this.leaves.push(hash);
    let peak = { hash, height: 0, size: 1 };
    const newPeaks = [];
    let carry = peak;
    for (const existing of this.peaks) {
      if (existing.height === carry.height) {
        carry = {
          hash: nodeHash(existing.hash, carry.hash),
          height: carry.height + 1,
          size: existing.size + carry.size,
        };
      } else {
        newPeaks.push(existing);
      }
    }
    newPeaks.push(carry);
    newPeaks.sort((a, b) => b.height - a.height);
    this.peaks = newPeaks;
    return this.leaves.length - 1;
  }
  root() {
    if (this.peaks.length === 0) {
      return EMPTY_ROOT;
    }
    let current = this.peaks[this.peaks.length - 1].hash;
    for (let i = this.peaks.length - 2; i >= 0; i--) {
      current = nodeHash(this.peaks[i].hash, current);
    }
    return sha256Hex(concatBytes([utf8Encode(String(this.leaves.length)), hexToBytes(current)]));
  }
  size() {
    return this.leaves.length;
  }
  peakHashes() {
    return this.peaks.map((peak) => peak.hash);
  }
  toJSON() {
    return { type: "mmr", leaves: [...this.leaves], peaks: this.peaks.map((p) => ({ ...p })), root: this.root() };
  }
  static fromJSON(json) {
    const mmr = new MerkleMountainRange();
    for (const leaf of json.leaves || []) {
      mmr.appendLeafHash(leaf);
    }
    if (json.root && mmr.root() !== json.root) {
      throw new Error("mmr root mismatch");
    }
    return mmr;
  }
}
export function reconcileMerkle(local, remote) {
  const diff = local.diff(remote);
  const needFromRemote = [];
  const sendToRemote = [];
  for (const index of diff.differingIndices) {
    if (index < remote.size()) {
      needFromRemote.push({ index, hash: remote.leafAt(index) });
    }
    if (index < local.size()) {
      sendToRemote.push({ index, hash: local.leafAt(index) });
    }
  }
  return { ...diff, needFromRemote, sendToRemote };
}
