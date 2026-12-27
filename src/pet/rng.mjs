export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
export function clampNeed(value) {
  return Math.round(clamp(value, 0, 100) * 100) / 100;
}
export function round2(value) {
  return Math.round(value * 100) / 100;
}
export function hashString(text) {
  let hash = 0x811c9dc5;
  const str = String(text);
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0x5bd1e995);
  hash ^= hash >>> 15;
  return (hash >>> 0).toString(16).padStart(8, "0");
}
export function seedToInt(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) {
    return Math.floor(Math.abs(seed)) >>> 0 || 1;
  }
  const hex = hashString(String(seed ?? "mofu"));
  return parseInt(hex, 16) >>> 0 || 1;
}
export function nextRandom(state) {
  let t = (state.rngState = (state.rngState + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export function randomInt(state, min, max) {
  const lo = Math.ceil(min);
  const hi = Math.floor(max);
  if (hi < lo) throw new Error("randomInt empty range");
  return lo + Math.floor(nextRandom(state) * (hi - lo + 1));
}
export function randomFloat(state, min, max) {
  return min + nextRandom(state) * (max - min);
}
export function chance(state, probability) {
  return nextRandom(state) < clamp(probability, 0, 1);
}
export function pick(state, list) {
  if (!Array.isArray(list) || list.length === 0) throw new Error("pick from empty list");
  return list[Math.floor(nextRandom(state) * list.length)];
}
export function shuffle(state, list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRandom(state) * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}
export function weightedPick(state, entries) {
  let total = 0;
  for (const entry of entries) total += Math.max(0, entry.weight);
  if (total <= 0) throw new Error("weightedPick needs positive weights");
  let roll = nextRandom(state) * total;
  for (const entry of entries) {
    roll -= Math.max(0, entry.weight);
    if (roll <= 0) return entry.value;
  }
  return entries[entries.length - 1].value;
}
export function chainHash(previousHash, payload) {
  return hashString(`${previousHash}|${JSON.stringify(payload)}`);
}
export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  const parts = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
  return `{${parts.join(",")}}`;
}
export function checksumOf(value) {
  return hashString(stableStringify(value));
}
export function createStandaloneRng(seed) {
  const box = { rngState: seedToInt(seed) };
  return {
    next: () => nextRandom(box),
    int: (min, max) => randomInt(box, min, max),
    float: (min, max) => randomFloat(box, min, max),
    pick: (list) => pick(box, list),
    shuffle: (list) => shuffle(box, list),
    chance: (p) => chance(box, p),
    state: () => box.rngState,
  };
}
