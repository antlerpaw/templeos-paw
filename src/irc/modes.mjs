import { casemap, normalizeMask, parseModeChange } from "./parser.mjs";
export const CHANNEL_MODE_DEFS = {
  b: { kind: "list", param: "always", description: "ban mask" },
  e: { kind: "list", param: "always", description: "ban exception mask" },
  I: { kind: "list", param: "always", description: "invite exception mask" },
  k: { kind: "setting", param: "always", description: "channel key" },
  l: { kind: "setting", param: "set-only", description: "user limit" },
  i: { kind: "flag", param: "never", description: "invite only" },
  m: { kind: "flag", param: "never", description: "moderated" },
  n: { kind: "flag", param: "never", description: "no external messages" },
  s: { kind: "flag", param: "never", description: "secret" },
  t: { kind: "flag", param: "never", description: "topic lock" },
  p: { kind: "flag", param: "never", description: "private" },
  c: { kind: "flag", param: "never", description: "no colours" },
  C: { kind: "flag", param: "never", description: "no CTCP" },
  r: { kind: "flag", param: "never", description: "registered only" },
  z: { kind: "flag", param: "never", description: "secure only" },
  o: { kind: "prefix", param: "always", description: "channel operator", symbol: "@", rank: 3 },
  h: { kind: "prefix", param: "always", description: "half operator", symbol: "%", rank: 2 },
  v: { kind: "prefix", param: "always", description: "voice", symbol: "+", rank: 1 },
};
export const USER_MODE_DEFS = {
  i: { description: "invisible" },
  w: { description: "receive wallops" },
  o: { description: "IRC operator" },
  O: { description: "local operator" },
  r: { description: "registered" },
  s: { description: "server notices" },
  a: { description: "away (pseudo)" },
  B: { description: "bot" },
  d: { description: "deaf" },
  g: { description: "caller ID" },
  R: { description: "registered messages only" },
  x: { description: "hidden host" },
  z: { description: "secure connection" },
};
export const PREFIX_RANK = { o: 3, h: 2, v: 1 };
export const PREFIX_SYMBOL = { o: "@", h: "%", v: "+" };
export const SYMBOL_PREFIX = { "@": "o", "%": "h", "+": "v" };
export function isChannelMode(mode) {
  return Object.hasOwn(CHANNEL_MODE_DEFS, mode);
}
export function isUserMode(mode) {
  return Object.hasOwn(USER_MODE_DEFS, mode);
}
export function modeNeedsParam(mode, sign) {
  const def = CHANNEL_MODE_DEFS[mode];
  if (!def) {
    return false;
  }
  if (def.param === "always") {
    return true;
  }
  if (def.param === "set-only") {
    return sign === "+";
  }
  return false;
}
export function parseChannelModeArgs(modeString, args = []) {
  const changes = parseModeChange(modeString);
  const parsed = [];
  const errors = [];
  let argIndex = 0;
  for (const change of changes) {
    if (!isChannelMode(change.mode)) {
      errors.push({ code: "472", mode: change.mode, text: "is unknown mode char to me" });
      continue;
    }
    let param = null;
    if (modeNeedsParam(change.mode, change.sign)) {
      if (argIndex >= args.length) {
        errors.push({ code: "461", mode: change.mode, text: "Not enough parameters" });
        continue;
      }
      param = args[argIndex];
      argIndex += 1;
    }
    parsed.push({ sign: change.sign, mode: change.mode, param });
  }
  return { changes: parsed, errors, consumed: argIndex, unused: args.slice(argIndex) };
}
export function highestPrefix(memberModes) {
  let best = null;
  for (const mode of memberModes ?? []) {
    if (PREFIX_RANK[mode] && (!best || PREFIX_RANK[mode] > PREFIX_RANK[best])) {
      best = mode;
    }
  }
  return best;
}
export function prefixSymbol(memberModes) {
  const best = highestPrefix(memberModes);
  return best ? PREFIX_SYMBOL[best] : "";
}
export function allPrefixSymbols(memberModes) {
  return ["o", "h", "v"]
    .filter((mode) => memberModes?.has?.(mode) || memberModes?.includes?.(mode))
    .map((mode) => PREFIX_SYMBOL[mode])
    .join("");
}
export function hasAtLeast(memberModes, needed) {
  const have = highestPrefix(memberModes);
  if (!have) {
    return false;
  }
  return PREFIX_RANK[have] >= (PREFIX_RANK[needed] ?? 99);
}
export function isChannelOp(memberModes) {
  return Boolean(memberModes?.has?.("o"));
}
export function isHalfOpOrAbove(memberModes) {
  return hasAtLeast(memberModes, "h");
}
export function canSpeak(memberModes, channelModes) {
  const flags = channelModes?.flags ?? channelModes;
  if (!flags?.has?.("m")) {
    return true;
  }
  return hasAtLeast(memberModes, "v");
}
export function createChannelModes() {
  return {
    flags: new Set(["n", "t"]),
    key: null,
    limit: null,
    bans: [],
    exceptions: [],
    invites: [],
  };
}
export function channelModeString(state) {
  const flags = [...state.flags].sort();
  let out = `+${flags.join("")}`;
  const params = [];
  if (state.key) {
    out += "k";
    params.push(state.key);
  }
  if (state.limit !== null && state.limit !== undefined) {
    out += "l";
    params.push(String(state.limit));
  }
  return { modestring: out, params };
}
export function userModeString(modes) {
  const list = [...(modes ?? [])].sort();
  return list.length > 0 ? `+${list.join("")}` : "+";
}
export function addListEntry(list, mask, setBy, time, maxEntries = 100) {
  const normalized = normalizeMask(mask);
  const key = casemap(normalized);
  const existing = list.find((entry) => casemap(entry.mask) === key);
  if (existing) {
    return { added: false, entry: existing, full: false };
  }
  if (list.length >= maxEntries) {
    return { added: false, entry: null, full: true };
  }
  const entry = { mask: normalized, setBy, time };
  list.push(entry);
  return { added: true, entry, full: false };
}
export function removeListEntry(list, mask) {
  const key = casemap(normalizeMask(mask));
  const index = list.findIndex((entry) => casemap(entry.mask) === key);
  if (index === -1) {
    return false;
  }
  list.splice(index, 1);
  return true;
}
export function applyFlagMode(state, sign, mode) {
  const had = state.flags.has(mode);
  if (sign === "+") {
    state.flags.add(mode);
  } else {
    state.flags.delete(mode);
  }
  return had !== state.flags.has(mode);
}
export function applyUserMode(modes, sign, mode) {
  const had = modes.has(mode);
  if (sign === "+") {
    modes.add(mode);
  } else {
    modes.delete(mode);
  }
  return had !== modes.has(mode);
}
export function validateLimit(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 100000) {
    return null;
  }
  return number;
}
export function validateKey(value) {
  const key = String(value ?? "");
  if (key.length === 0 || key.length > 64 || /[\s,]/.test(key)) {
    return null;
  }
  return key;
}
export function describeChannelMode(mode) {
  return CHANNEL_MODE_DEFS[mode]?.description ?? "unknown";
}
export function describeUserMode(mode) {
  return USER_MODE_DEFS[mode]?.description ?? "unknown";
}
export function chanModesToken() {
  const list = [];
  const always = [];
  const setOnly = [];
  const never = [];
  for (const [mode, def] of Object.entries(CHANNEL_MODE_DEFS)) {
    if (def.kind === "prefix") {
      continue;
    }
    if (def.kind === "list") {
      list.push(mode);
    } else if (def.param === "always") {
      always.push(mode);
    } else if (def.param === "set-only") {
      setOnly.push(mode);
    } else {
      never.push(mode);
    }
  }
  return `${list.join("")},${always.join("")},${setOnly.join("")},${never.join("")}`;
}
export function prefixToken() {
  return "(ohv)@%+";
}
export function summariseModeChanges(changes) {
  const parts = [];
  let sign = null;
  const params = [];
  for (const change of changes) {
    if (change.sign !== sign) {
      parts.push(change.sign);
      sign = change.sign;
    }
    parts.push(change.mode);
    if (change.param !== null && change.param !== undefined) {
      params.push(String(change.param));
    }
  }
  return { modestring: parts.join(""), params };
}
export function diffModeSets(before, after) {
  const added = [...after].filter((mode) => !before.has(mode));
  const removed = [...before].filter((mode) => !after.has(mode));
  return { added, removed };
}
