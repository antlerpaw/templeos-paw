import { Rng, clamp, mean } from "./rng.mjs";
import { FESTIVAL_STALLS } from "./content.mjs";
export function createFestival(seed = 1) {
  const rng = new Rng("festival:" + seed);
  return {
    seed,
    readiness: clamp(rng.gaussian(18, 5), 0, 40),
    decorations: 0,
    rehearsals: 0,
    volunteers: 4,
    budget: 3000,
    spent: 0,
    stalls: FESTIVAL_STALLS.map((s) => ({ ...s, stock: rng.int(18, 42), price: s.basePrice, sold: 0, revenue: 0, quality: clamp(rng.gaussian(58, 12), 20, 95) })),
    helpers: [],
    deerInvited: false,
    weatherLuck: 0,
    held: false,
    result: null,
  };
}
export function festivalPhase(daysUntil) {
  if (daysUntil > 20) return "dreaming";
  if (daysUntil > 10) return "planning";
  if (daysUntil > 4) return "building";
  if (daysUntil > 0) return "final touches";
  if (daysUntil === 0) return "festival day";
  return "afterglow";
}
export function helpFestival(festival, kind, opts = {}) {
  const rng = opts.rng ?? new Rng("help:" + kind + ":" + festival.readiness);
  const table = {
    decorate: { gain: 4.5, cost: 120, label: "hung cloud garlands" },
    rehearse: { gain: 3.8, cost: 0, label: "rehearsed the bell song" },
    cook: { gain: 4.2, cost: 160, label: "practiced sata andagi batches" },
    stamp: { gain: 3.4, cost: 60, label: "printed stamp rally cards" },
    invite: { gain: 2.6, cost: 0, label: "invited neighbors and the guest deer" },
    clean: { gain: 3.0, cost: 40, label: "cleaned the courtyard" },
  };
  const action = table[kind];
  if (!action) return { ok: false, reason: "unknown festival help" };
  if (festival.budget < action.cost) return { ok: false, reason: "festival budget too small" };
  festival.budget -= action.cost;
  festival.spent += action.cost;
  const diminishing = clamp(1 - festival.readiness / 145, 0.25, 1);
  const gain = action.gain * diminishing * rng.float(0.8, 1.25) * (opts.multiplier ?? 1);
  festival.readiness = clamp(festival.readiness + gain, 0, 100);
  if (kind === "decorate") festival.decorations++;
  if (kind === "rehearse") festival.rehearsals++;
  if (kind === "invite") {
    festival.volunteers += rng.int(1, 3);
    festival.deerInvited = true;
  }
  festival.helpers.push({ kind, day: opts.day ?? 0, gain: Math.round(gain * 10) / 10 });
  return { ok: true, kind, label: action.label, gain, readiness: festival.readiness, cost: action.cost };
}
export function stallById(festival, stallId) {
  return festival.stalls.find((s) => s.id === stallId) ?? null;
}
export function setStallPrice(festival, stallId, price) {
  const stall = stallById(festival, stallId);
  if (!stall) return { ok: false, reason: "unknown stall" };
  stall.price = clamp(Math.round(price), 0, 400);
  return { ok: true, stallId, price: stall.price, demand: demandFor(stall, festival.readiness) };
}
export function demandFor(stall, readiness = 50, weatherOutdoor = 1) {
  if (stall.price === 0) return clamp(30 + readiness * 0.5, 0, 90);
  const priceRatio = stall.basePrice === 0 ? 1 : stall.price / stall.basePrice;
  const demand = 42 * Math.pow(priceRatio, -1.15) * (0.55 + readiness / 110) * (0.6 + stall.quality / 130) * weatherOutdoor;
  return clamp(demand, 1, 120);
}
export function optimalPrice(stall, readiness = 50) {
  let best = stall.basePrice;
  let bestRevenue = -1;
  for (let p = 10; p <= 300; p += 5) {
    const probe = { ...stall, price: p };
    const sold = Math.min(stall.stock, demandFor(probe, readiness));
    const revenue = sold * p;
    if (revenue > bestRevenue) {
      bestRevenue = revenue;
      best = p;
    }
  }
  return { price: best, expectedRevenue: Math.round(bestRevenue) };
}
export function runFestivalDay(festival, opts = {}) {
  if (festival.held) return festival.result;
  const rng = opts.rng ?? new Rng("festival-day:" + festival.seed);
  const weather = opts.weather ?? { id: "cloudy", outdoor: 1, mood: 2 };
  const visitors = Math.round(clamp(120 + festival.readiness * 3.4 + festival.volunteers * 6 + rng.gaussian(0, 25), 40, 900) * (weather.outdoor ?? 1));
  let totalRevenue = 0;
  let totalSold = 0;
  const stallResults = [];
  for (const stall of festival.stalls) {
    const demand = demandFor(stall, festival.readiness, weather.outdoor ?? 1) * rng.float(0.75, 1.3);
    const sold = Math.min(stall.stock, Math.round(demand * (visitors / 320)));
    stall.sold = sold;
    stall.revenue = sold * stall.price;
    totalRevenue += stall.revenue;
    totalSold += sold;
    stallResults.push({ stallId: stall.id, name: stall.name, sold, revenue: stall.revenue, soldOut: sold >= stall.stock });
  }
  const deerCame = festival.deerInvited && rng.bool(0.82);
  const happiness = clamp(festival.readiness * 0.62 + (weather.mood ?? 0) * 1.6 + (deerCame ? 9 : 0) + rng.gaussian(0, 5), 0, 100);
  const grade = happiness >= 85 ? "legendary cloud festival" : happiness >= 70 ? "sparkling festival" : happiness >= 52 ? "warm festival" : happiness >= 35 ? "quiet festival" : "sleepy festival";
  festival.held = true;
  festival.result = { visitors, totalRevenue, totalSold, happiness: Math.round(happiness), grade, deerCame, stallResults, readiness: Math.round(festival.readiness) };
  return festival.result;
}
export function festivalChecklist(festival) {
  return [
    { id: "decorations", label: "Decorations hung", done: festival.decorations >= 3, progress: festival.decorations },
    { id: "rehearsals", label: "Stage rehearsed", done: festival.rehearsals >= 2, progress: festival.rehearsals },
    { id: "volunteers", label: "Enough volunteers", done: festival.volunteers >= 10, progress: festival.volunteers },
    { id: "deer", label: "Guest deer invited", done: festival.deerInvited, progress: festival.deerInvited ? 1 : 0 },
    { id: "readiness", label: "Readiness 80+", done: festival.readiness >= 80, progress: Math.round(festival.readiness) },
    { id: "budget", label: "Budget healthy", done: festival.budget >= 300, progress: festival.budget },
  ];
}
export function readinessForecast(festival, daysLeft, helpPerDay = 1) {
  let readiness = festival.readiness;
  for (let d = 0; d < daysLeft; d++) {
    readiness = clamp(readiness + 4 * helpPerDay * clamp(1 - readiness / 145, 0.25, 1), 0, 100);
  }
  return Math.round(readiness);
}
export function averageStallQuality(festival) {
  return mean(festival.stalls, (s) => s.quality);
}
