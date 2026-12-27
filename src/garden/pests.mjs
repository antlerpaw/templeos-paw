// Pests, diseases, beneficial insects and treatments.
import { clamp, round2 } from "./rng.mjs";
import { getPlant } from "./catalog.mjs";
import { neighbors } from "./soil.mjs";

export const PESTS = Object.freeze([
  { id: "aphid", name: "mszyce", glyph: "🦟", kind: "pest", damage: 0.05, spread: 0.35,
    families: ["veg", "fruit", "flower"], seasons: ["spring", "summer"],
    weakness: ["ladybug", "neem"], resistGain: 0.08 },
  { id: "snail", name: "ślimaki", glyph: "🐌", kind: "pest", damage: 0.07, spread: 0.18,
    families: ["veg", "herb", "flower"], seasons: ["spring", "summer", "autumn"],
    weakness: ["duck", "ash"], resistGain: 0.04 },
  { id: "caterpillar", name: "gąsienice", glyph: "🐛", kind: "pest", damage: 0.09, spread: 0.22,
    families: ["veg", "flower", "grain"], seasons: ["spring", "summer"],
    weakness: ["bird", "neem"], resistGain: 0.06 },
  { id: "mildew", name: "mączniak", glyph: "🤍", kind: "disease", damage: 0.06, spread: 0.3,
    families: ["veg", "fruit", "herb"], seasons: ["summer", "autumn"],
    weakness: ["sun", "milk-spray"], resistGain: 0.05 },
  { id: "blight", name: "zaraza", glyph: "🖤", kind: "disease", damage: 0.12, spread: 0.4,
    families: ["veg"], seasons: ["summer", "autumn"],
    weakness: ["uproot", "copper"], resistGain: 0.1 },
  { id: "beetle", name: "stonka", glyph: "🪲", kind: "pest", damage: 0.08, spread: 0.25,
    families: ["veg"], seasons: ["summer"],
    weakness: ["handpick", "neem"], resistGain: 0.07 },
  { id: "cloud-mite", name: "roztocza chmurowe", glyph: "☁️", kind: "pest", damage: 0.04,
    spread: 0.45, families: ["cloud", "flower", "sweet"], seasons: ["spring", "summer"],
    weakness: ["rain", "ladybug"], resistGain: 0.05 },
  { id: "root-rot", name: "zgnilizna korzeni", glyph: "🟤", kind: "disease", damage: 0.1,
    spread: 0.12, families: ["veg", "fruit", "herb", "grain"], seasons: ["autumn", "winter", "spring"],
    weakness: ["drainage"], resistGain: 0.03 },
]);

export const PEST_BY_ID = new Map(PESTS.map((p) => [p.id, p]));

export const BENEFICIALS = Object.freeze({
  ladybug: { name: "biedronki", glyph: "🐞", eats: ["aphid", "cloud-mite"], power: 0.5 },
  bee: { name: "pszczoły", glyph: "🐝", eats: [], power: 0, pollination: 0.3 },
  bird: { name: "ptaszki", glyph: "🐦", eats: ["caterpillar", "beetle"], power: 0.35 },
  duck: { name: "kaczka", glyph: "🦆", eats: ["snail"], power: 0.6 },
  spider: { name: "pajączek", glyph: "🕷️", eats: ["aphid", "beetle", "cloud-mite"], power: 0.3 },
});

export function pestsForPlant(plantId, season) {
  const def = getPlant(plantId);
  return PESTS.filter((p) => p.families.includes(def.family) && p.seasons.includes(season));
}

export function infestationRisk(plot, weather, opts = {}) {
  if (!plot.plant) return 0;
  const def = getPlant(plot.plant.plantId);
  let risk = 0.02;
  if (weather.humidity > 0.7) risk += 0.05;
  if (weather.type === "rain" || weather.type === "drizzle") risk += 0.03;
  if (plot.weed > 0.5) risk += 0.04;
  if (plot.plant.health < 0.5) risk += 0.05;
  if (def.traits.includes("pest-repellent")) risk -= 0.04;
  if (opts.repellentNeighbors) risk -= 0.03 * opts.repellentNeighbors;
  if (plot.moisture > 0.92) risk += 0.06; // root rot loves soggy feet
  if (weather.season === "winter") risk *= 0.35;
  return round2(clamp(risk, 0, 0.6));
}

export function createInfestation(pestId, severity = 0.2) {
  const def = PEST_BY_ID.get(pestId);
  if (!def) throw new Error(`unknown pest: ${pestId}`);
  return { pestId, severity: round2(clamp(severity, 0.05, 1)), age: 0,
    resistance: 0, scouted: false };
}

export function maybeInfest(plot, weather, rng, opts = {}) {
  if (!plot.plant || plot.pest) return null;
  const risk = infestationRisk(plot, weather, opts);
  if (!rng.chance(risk)) return null;
  const candidates = pestsForPlant(plot.plant.plantId, weather.season);
  if (!candidates.length) return null;
  const chosen = rng.pick(candidates);
  plot.pest = createInfestation(chosen.id, rng.range(0.15, 0.35));
  return { kind: "infested", x: plot.x, y: plot.y, pestId: chosen.id,
    text: `${chosen.glyph} ${chosen.name} na: ${getPlant(plot.plant.plantId).name}!` };
}

export function scoutPlot(plot, skill = 0.7, rng = null) {
  if (!plot.pest) return { found: false, text: "czysto, tylko listki szumią" };
  const detected = !rng || rng.chance(clamp(skill + plot.pest.severity * 0.4, 0, 1));
  if (detected) plot.pest.scouted = true;
  const def = PEST_BY_ID.get(plot.pest.pestId);
  return { found: detected, pestId: detected ? def.id : null,
    severity: detected ? plot.pest.severity : null,
    text: detected ? `${def.glyph} ${def.name} (nasilenie ${Math.round(plot.pest.severity * 100)}%)`
      : "coś tu chyba jest, ale nie widać…" };
}

const TREATMENTS = {
  "neem-spray": { power: 0.75, targets: ["aphid", "caterpillar", "beetle"], eco: 0.8 },
  "ladybug-jar": { power: 0.55, targets: ["aphid", "cloud-mite"], eco: 1, beneficial: "ladybug" },
  handpick: { power: 0.45, targets: ["beetle", "caterpillar", "snail"], eco: 1 },
  "cloud-ash": { power: 0.5, targets: ["snail", "mildew"], eco: 0.9 },
  "milk-spray": { power: 0.55, targets: ["mildew"], eco: 1 },
  copper: { power: 0.7, targets: ["blight"], eco: 0.4 },
  soap: { power: 0.5, targets: ["aphid", "cloud-mite"], eco: 0.7 },
};

export function treatPlot(plot, treatmentId, rng) {
  if (!plot.pest) return { ok: false, reason: "no-pest" };
  const t = TREATMENTS[treatmentId];
  if (!t) return { ok: false, reason: "unknown-treatment" };
  const def = PEST_BY_ID.get(plot.pest.pestId);
  const onTarget = t.targets.includes(def.id);
  const resist = plot.pest.resistance;
  const kill = clamp(t.power * (onTarget ? 1 : 0.25) * (1 - resist)
    * rng.range(0.8, 1.15), 0, 1);
  plot.pest.severity = round2(clamp(plot.pest.severity * (1 - kill), 0, 1));
  plot.pest.resistance = round2(clamp(resist + def.resistGain, 0, 0.7));
  const cured = plot.pest.severity < 0.05;
  if (cured) plot.pest = null;
  return { ok: true, kill: round2(kill), cured, eco: t.eco, onTarget,
    beneficial: t.beneficial || null };
}

export function pestDayTick(grid, weather, rng, beneficials = []) {
  const events = [];
  const newInfestations = [];
  for (const plot of grid.plots) {
    if (!plot.plant) { plot.pest = null; continue; }
    if (!plot.pest) {
      const repellent = neighbors(grid, plot.x, plot.y).filter((nb) =>
        nb.plant && getPlant(nb.plant.plantId).traits.includes("pest-repellent")).length;
      const ev = maybeInfest(plot, weather, rng, { repellentNeighbors: repellent });
      if (ev) events.push(ev);
      continue;
    }
    const def = PEST_BY_ID.get(plot.pest.pestId);
    plot.pest.age++;
    let growth = 0.05 + weather.humidity * 0.06;
    if (weather.type === "rain" && def.weakness.includes("rain")) growth -= 0.18;
    if (weather.sun > 0.8 && def.weakness.includes("sun")) growth -= 0.12;
    if (weather.season === "winter") growth -= 0.08;
    for (const b of beneficials) {
      const spec = BENEFICIALS[b];
      if (spec && spec.eats.includes(def.id)) growth -= spec.power * 0.16;
    }
    plot.pest.severity = round2(clamp(plot.pest.severity + growth * rng.range(0.7, 1.3), 0, 1));
    const dmg = def.damage * plot.pest.severity;
    plot.plant.health = round2(clamp(plot.plant.health - dmg, 0, 1));
    if (plot.pest.severity > 0.65 && plot.pest.scouted) {
      events.push({ kind: "pest-severe", x: plot.x, y: plot.y, pestId: def.id,
        text: `${def.glyph} ${def.name} szaleją!` });
    }
    if (plot.pest.severity <= 0.03) {
      events.push({ kind: "pest-gone", x: plot.x, y: plot.y, pestId: def.id });
      plot.pest = null;
      continue;
    }
    // Spread to neighbours growing a susceptible family.
    for (const nb of neighbors(grid, plot.x, plot.y)) {
      if (!nb.plant || nb.pest) continue;
      const nbDef = getPlant(nb.plant.plantId);
      if (!def.families.includes(nbDef.family)) continue;
      const p = def.spread * plot.pest.severity * (nbDef.traits.includes("pest-repellent") ? 0.3 : 1);
      if (rng.chance(p)) newInfestations.push({ plot: nb, pestId: def.id });
    }
  }
  for (const { plot, pestId } of newInfestations) {
    if (!plot.pest) {
      plot.pest = createInfestation(pestId, 0.15);
      events.push({ kind: "pest-spread", x: plot.x, y: plot.y, pestId });
    }
  }
  return events;
}

export function infestedPlots(grid) {
  return grid.plots.filter((p) => p.pest);
}

export function pestPressure(grid) {
  const planted = grid.plots.filter((p) => p.plant).length || 1;
  const total = infestedPlots(grid).reduce((a, p) => a + p.pest.severity, 0);
  return round2(clamp(total / planted, 0, 1));
}

export function recommendTreatment(plot) {
  if (!plot.pest) return null;
  const def = PEST_BY_ID.get(plot.pest.pestId);
  let best = null;
  for (const [id, t] of Object.entries(TREATMENTS)) {
    const score = t.power * (t.targets.includes(def.id) ? 1 : 0.25) * (0.6 + t.eco * 0.4);
    if (!best || score > best.score) best = { treatmentId: id, score: round2(score), eco: t.eco };
  }
  return { ...best, pestId: def.id, weakness: def.weakness };
}

export function pollinationLevel(beneficials, grid, decorEffects = {}) {
  let level = decorEffects.pollination || 0;
  for (const b of beneficials) level += BENEFICIALS[b]?.pollination || 0;
  const beeFlowers = grid.plots.filter((p) => p.plant
    && getPlant(p.plant.plantId).traits.includes("bee-magnet")).length;
  level += Math.min(0.3, beeFlowers * 0.05);
  return round2(clamp(level, 0, 1));
}
