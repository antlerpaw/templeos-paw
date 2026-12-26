import {
  TYPE_DELETE,
  TYPE_MERGE,
  TYPE_PUT,
  validateKey,
  validateValue,
} from "./encoding.mjs";
export class WriteBatch {
  #ops = [];
  #bytes = 0;
  put(key, value, options = {}) {
    validateKey(key);
    validateValue(value);
    const expireAt = options.expireAt ?? 0;
    if (!Number.isInteger(expireAt) || expireAt < 0) {
      throw new TypeError("expireAt must be a non-negative integer");
    }
    this.#ops.push({ type: TYPE_PUT, key, value, expireAt });
    this.#bytes += key.length + value.length + 16;
    return this;
  }
  delete(key) {
    validateKey(key);
    this.#ops.push({ type: TYPE_DELETE, key, value: "", expireAt: 0 });
    this.#bytes += key.length + 16;
    return this;
  }
  merge(key, operand) {
    validateKey(key);
    validateValue(operand);
    this.#ops.push({ type: TYPE_MERGE, key, value: operand, expireAt: 0 });
    this.#bytes += key.length + operand.length + 16;
    return this;
  }
  get size() {
    return this.#ops.length;
  }
  get approxBytes() {
    return this.#bytes;
  }
  get isEmpty() {
    return this.#ops.length === 0;
  }
  ops() {
    return this.#ops.map((op) => ({ ...op }));
  }
  keys() {
    return [...new Set(this.#ops.map((op) => op.key))];
  }
  clear() {
    this.#ops = [];
    this.#bytes = 0;
    return this;
  }
  append(other) {
    for (const op of other.ops()) {
      if (op.type === TYPE_PUT) this.put(op.key, op.value, { expireAt: op.expireAt });
      if (op.type === TYPE_DELETE) this.delete(op.key);
      if (op.type === TYPE_MERGE) this.merge(op.key, op.value);
    }
    return this;
  }
  [Symbol.iterator]() {
    return this.#ops[Symbol.iterator]();
  }
}
export function batchFromOps(ops) {
  const batch = new WriteBatch();
  for (const op of ops) {
    if (op.type === TYPE_PUT) batch.put(op.key, op.value, { expireAt: op.expireAt });
    else if (op.type === TYPE_DELETE) batch.delete(op.key);
    else if (op.type === TYPE_MERGE) batch.merge(op.key, op.value);
    else throw new TypeError(`unknown batch op type ${op.type}`);
  }
  return batch;
}
