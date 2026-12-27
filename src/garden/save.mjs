// Save / load with checksum, schema validation, version migration,
// snapshot diffing and a compact text encoding for sharing gardens.
import { HashChain, Rng, checksumOf, crc32, stableStringify, toHex } from "./rng.mjs";
import { createGame, stateDigest } from "./engine.mjs";

export const SAVE_VERSION = 2;
const MAGIC = "SATA-GARDEN";

export function serializeGame(state) {
  const data = {
    version: SAVE_VERSION, seed: state.seed, day: state.day,
    rng: state.rng.snapshot(), weather: state.weather,
    weatherHistory: state.weatherHistory.slice(-28),
    grid: { width: state.grid.width, height: state.grid.height,
      plots: state.grid.plots.map(serializePlot) },
    inventory: state.inventory, wallet: state.wallet,
    market: { day: state.market.day, drift: state.market.drift,
      history: state.market.history, festivalBoost: state.market.festivalBoost },
    shop: state.shop, social: state.social, quests: state.quests,
    contracts: state.contracts, buffs: state.buffs,
    knownRecipes: state.knownRecipes, beneficials: state.beneficials,
    energy: state.energy, maxEnergy: state.maxEnergy, stats: state.stats,
    achievements: state.achievements, level: state.level, xp: state.xp,
    actionLog: state.actionLog, chainLinks: state.chain.links,
    digest: stateDigest(state),
  };
  const body = stableStringify(data);
  return { magic: MAGIC, version: SAVE_VERSION, checksum: toHex(crc32(body)),
    savedDay: state.day, data };
}

function serializePlot(p) {
  return { x: p.x, y: p.y, soilType: p.soilType, tilled: p.tilled,
    blocked: p.blocked, decor: p.decor, moisture: p.moisture,
    nutrients: p.nutrients, ph: p.ph, organic: p.organic,
    compaction: p.compaction, mulch: p.mulch, weed: p.weed,
    plant: p.plant, pest: p.pest, lastWateredDay: p.lastWateredDay,
    fallowDays: p.fallowDays };
}

export function encodeSave(state) {
  const save = serializeGame(state);
  const json = JSON.stringify(save);
  // Base64url without depending on Buffer-only APIs at call sites.
  const b64 = typeof Buffer !== "undefined"
    ? Buffer.from(json, "utf8").toString("base64url")
    : btoa(unescape(encodeURIComponent(json))).replaceAll("+", "-")
      .replaceAll("/", "_").replaceAll("=", "");
  return `${MAGIC}.${save.checksum}.${b64}`;
}

export function decodeSave(text) {
  if (typeof text !== "string") return { ok: false, reason: "not-text" };
  const parts = text.trim().split(".");
  if (parts.length !== 3 || parts[0] !== MAGIC) return { ok: false, reason: "bad-magic" };
  let json;
  try {
    json = typeof Buffer !== "undefined"
      ? Buffer.from(parts[2], "base64url").toString("utf8")
      : decodeURIComponent(escape(atob(parts[2].replaceAll("-", "+").replaceAll("_", "/"))));
  } catch {
    return { ok: false, reason: "bad-encoding" };
  }
  let save;
  try {
    save = JSON.parse(json);
  } catch {
    return { ok: false, reason: "bad-json" };
  }
  if (save.checksum !== parts[1]) return { ok: false, reason: "checksum-mismatch" };
  return verifySave(save);
}

export function verifySave(save) {
  if (!save || save.magic !== MAGIC) return { ok: false, reason: "bad-magic" };
  const body = stableStringify(save.data);
  const expect = toHex(crc32(body));
  if (expect !== save.checksum) {
    return { ok: false, reason: "checksum-mismatch", expect, got: save.checksum };
  }
  const schema = validateSaveData(save.data);
  if (!schema.ok) return { ok: false, reason: "schema", problems: schema.problems };
  return { ok: true, save };
}

export function validateSaveData(data) {
  const problems = [];
  if (!data || typeof data !== "object") return { ok: false, problems: ["not-object"] };
  if (typeof data.seed !== "number") problems.push("seed");
  if (typeof data.day !== "number" || data.day < 0) problems.push("day");
  if (!data.grid || !Array.isArray(data.grid.plots)) problems.push("grid");
  else if (data.grid.plots.length !== data.grid.width * data.grid.height) {
    problems.push("grid-size");
  }
  if (!data.wallet || typeof data.wallet.coins !== "number") problems.push("wallet");
  if (!data.inventory || typeof data.inventory.items !== "object") problems.push("inventory");
  if (!data.social || !data.social.friends) problems.push("social");
  for (const plot of data.grid?.plots || []) {
    if (plot.moisture < 0 || plot.moisture > 1) problems.push(`moisture ${plot.x},${plot.y}`);
    if (plot.plant && typeof plot.plant.plantId !== "string") problems.push("plant-id");
  }
  return { ok: problems.length === 0, problems };
}

// v1 saves had no buffs/beneficials/chain and stored coins at top level.
export function migrateSave(save) {
  if (save.version === SAVE_VERSION) return { ok: true, save, migrated: false };
  if (save.version === 1) {
    const data = { ...save.data };
    data.version = SAVE_VERSION;
    data.buffs = data.buffs || [];
    data.beneficials = data.beneficials || ["bee"];
    data.chainLinks = data.chainLinks || [];
    data.actionLog = data.actionLog || [];
    data.knownRecipes = data.knownRecipes || ["sata-andagi"];
    data.wallet = data.wallet || { coins: data.coins ?? 200, earned: 0, spent: 0, debt: 0 };
    data.maxEnergy = data.maxEnergy || 100;
    data.energy = data.energy ?? data.maxEnergy;
    data.level = data.level || 1;
    data.xp = data.xp || 0;
    data.achievements = data.achievements || [];
    const body = stableStringify(data);
    return { ok: true, migrated: true,
      save: { magic: MAGIC, version: SAVE_VERSION, checksum: toHex(crc32(body)),
        savedDay: data.day, data } };
  }
  return { ok: false, reason: `unsupported-version:${save.version}` };
}

export function loadGame(saveOrText) {
  let save = saveOrText;
  if (typeof saveOrText === "string") {
    const decoded = decodeSave(saveOrText);
    if (!decoded.ok) return decoded;
    save = decoded.save;
  }
  const migrated = migrateSave(save);
  if (!migrated.ok) return migrated;
  save = migrated.save;
  const verified = verifySave(save);
  if (!verified.ok) return verified;
  const d = save.data;
  const state = createGame({ seed: d.seed, width: d.grid.width, height: d.grid.height,
    startDay: d.day, coins: d.wallet.coins, inventory: {} });
  state.day = d.day;
  state.rng = Rng.restore(d.rng);
  state.weather = d.weather;
  state.weatherHistory = d.weatherHistory || [];
  state.grid = { width: d.grid.width, height: d.grid.height,
    plots: d.grid.plots.map((p) => ({ ...p, nutrients: { ...p.nutrients } })) };
  state.inventory = d.inventory;
  state.wallet = d.wallet;
  state.market = { soldToday: {}, boughtToday: {}, ...d.market };
  state.shop = d.shop || [];
  state.social = d.social;
  state.quests = d.quests || [];
  state.contracts = d.contracts || [];
  state.buffs = d.buffs || [];
  state.knownRecipes = d.knownRecipes || ["sata-andagi"];
  state.beneficials = d.beneficials || ["bee"];
  state.energy = d.energy;
  state.maxEnergy = d.maxEnergy;
  state.stats = d.stats;
  state.achievements = d.achievements || [];
  state.level = d.level || 1;
  state.xp = d.xp || 0;
  state.actionLog = d.actionLog || [];
  state.chain = HashChain.fromLinks(d.chainLinks || [], `garden-${d.seed}`);
  state.events = [{ day: d.day, kind: "loaded", text: "ogród wczytany ☁️" }];
  return { ok: true, state, migrated: migrated.migrated,
    digestMatches: d.digest ? stateDigest(state) === d.digest : null };
}

export function saveSlots() {
  // In-memory slot helper; persistence layer decides where text lives.
  const slots = new Map();
  return {
    put(name, state) {
      const text = encodeSave(state);
      slots.set(name, { name, day: state.day, coins: state.wallet.coins,
        checksum: checksumOf(text), text });
      return slots.get(name);
    },
    get(name) {
      const slot = slots.get(name);
      return slot ? loadGame(slot.text) : { ok: false, reason: "empty-slot" };
    },
    list() {
      return [...slots.values()].map(({ text, ...meta }) => meta);
    },
    remove(name) {
      return slots.delete(name);
    },
  };
}

export function diffSnapshots(a, b) {
  const changes = [];
  const walk = (path, x, y) => {
    if (stableStringify(x) === stableStringify(y)) return;
    if (x && y && typeof x === "object" && typeof y === "object"
        && !Array.isArray(x) && !Array.isArray(y)) {
      const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
      for (const k of keys) walk(path ? `${path}.${k}` : k, x[k], y[k]);
      return;
    }
    changes.push({ path, from: x, to: y });
  };
  walk("", a.data || a, b.data || b);
  return changes.slice(0, 200);
}

export function autosaveDue(state, everyDays = 7) {
  return state.day > 0 && state.day % everyDays === 0;
}

export function exportGardenCard(state) {
  const planted = state.grid.plots.filter((p) => p.plant).length;
  return [
    "☁️ ogród sata andagi ☁️",
    `dzień ${state.day}, poziom ${state.level}, monet ${state.wallet.coins}`,
    `grządki obsadzone: ${planted}/${state.grid.plots.length}`,
    `pieczątki: ${state.social.stamps.length}, zaufanie jelonka: ${state.social.deer.trust}`,
    `digest: ${stateDigest(state)}`,
  ].join("\n");
}
