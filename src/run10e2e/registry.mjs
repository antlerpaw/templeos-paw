export const RUN10_MODULES = Object.freeze([
  "daw2",
  "browser2",
  "physics3",
  "ml2",
  "db3",
  "net3",
  "platformer",
  "security2",
]);
export const MODULE_DESCRIPTIONS = Object.freeze({
  daw2: "digital audio workstation: midi, tempo, theory, sequencer, mixer, effects",
  browser2: "pawscript browser runtime: lexer, parser, interpreter, builtins",
  physics3: "vehicle physics: rigid body, tires, suspension, drivetrain, aero",
  ml2: "machine learning: tensor, autograd, transformer, tokenizer, training",
  db3: "graph database: store, cypher, traversal, algorithms, wal, transactions",
  net3: "quic-like networking: varint, frames, streams, congestion, handshake",
  platformer: "cute platformer game: levels, player, enemies, camera, replay",
  security2: "educational security: hashes, kdf, chacha, totp, vault, audit",
});
export class SkipScenario extends Error {
  constructor(reason) {
    super(reason);
    this.name = "SkipScenario";
    this.isSkip = true;
  }
}
export function moduleUrl(name) {
  return new URL(`../${name}/index.mjs`, import.meta.url);
}
export async function loadModule(name) {
  const started = performance.now();
  try {
    const mod = await import(moduleUrl(name).href);
    const exportNames = Object.keys(mod).sort();
    return {
      name,
      ok: true,
      module: mod,
      exportNames,
      exportCount: exportNames.length,
      loadMs: performance.now() - started,
      error: null,
    };
  } catch (error) {
    return {
      name,
      ok: false,
      module: null,
      exportNames: [],
      exportCount: 0,
      loadMs: performance.now() - started,
      error: String(error && error.message ? error.message : error),
    };
  }
}
export async function loadAllModules(names = RUN10_MODULES) {
  const entries = await Promise.all(names.map((name) => loadModule(name)));
  const byName = new Map();
  for (const entry of entries) byName.set(entry.name, entry);
  return {
    entries,
    byName,
    available: entries.filter((entry) => entry.ok).map((entry) => entry.name),
    missing: entries.filter((entry) => !entry.ok).map((entry) => entry.name),
    totalExports: entries.reduce((sum, entry) => sum + entry.exportCount, 0),
  };
}
export function requireModule(registry, name) {
  const entry = registry.byName.get(name);
  if (!entry || !entry.ok || !entry.module) {
    const detail = entry && entry.error ? `: ${entry.error}` : "";
    throw new SkipScenario(`module ${name} unavailable${detail}`);
  }
  return entry.module;
}
export function requireExport(mod, moduleName, exportName) {
  const value = mod ? mod[exportName] : undefined;
  if (value === undefined) {
    throw new SkipScenario(`module ${moduleName} lacks export ${exportName}`);
  }
  return value;
}
export function requireFunction(mod, moduleName, exportName) {
  const value = requireExport(mod, moduleName, exportName);
  if (typeof value !== "function") {
    throw new SkipScenario(`module ${moduleName} export ${exportName} is not a function`);
  }
  return value;
}
export function pickFunction(mod, moduleName, candidates) {
  for (const candidate of candidates) {
    if (mod && typeof mod[candidate] === "function") {
      return { name: candidate, fn: mod[candidate] };
    }
  }
  throw new SkipScenario(
    `module ${moduleName} lacks any of: ${candidates.join(", ")}`,
  );
}
export function hasExports(registry, name, exportNames) {
  const entry = registry.byName.get(name);
  if (!entry || !entry.ok) return false;
  return exportNames.every((exportName) => entry.exportNames.includes(exportName));
}
export function registrySummary(registry) {
  return registry.entries.map((entry) => ({
    name: entry.name,
    description: MODULE_DESCRIPTIONS[entry.name] || "",
    ok: entry.ok,
    exportCount: entry.exportCount,
    loadMs: Math.round(entry.loadMs * 100) / 100,
    error: entry.error,
    sampleExports: entry.exportNames.slice(0, 8),
  }));
}
export function missingReport(registry) {
  return registry.entries
    .filter((entry) => !entry.ok)
    .map((entry) => ({ name: entry.name, error: entry.error }));
}
export function availabilityRatio(registry) {
  if (registry.entries.length === 0) return 0;
  return registry.available.length / registry.entries.length;
}
export function assertKnownModule(name) {
  if (!RUN10_MODULES.includes(name)) {
    throw new RangeError(`unknown run10 module: ${name}`);
  }
  return name;
}
export function modulesForScenario(scenario) {
  const required = Array.isArray(scenario.requires) ? scenario.requires : [];
  for (const name of required) assertKnownModule(name);
  return [...required];
}
export function scenarioAvailability(registry, scenario) {
  const required = modulesForScenario(scenario);
  const missing = required.filter((name) => !registry.byName.get(name)?.ok);
  return { required, missing, runnable: missing.length === 0 };
}
