import { BAITS, BAITS_BY_ID, LINES_BY_ID, RODS_BY_ID } from './catalog.mjs';
import { clamp, roundTo } from './rng.mjs';
export function currentRod(state) {
  return RODS_BY_ID.get(state.rodId) ?? RODS_BY_ID.get('twig');
}
export function currentLine(state) {
  return LINES_BY_ID.get(state.lineId) ?? LINES_BY_ID.get('thread');
}
export function currentBait(state) {
  return BAITS_BY_ID.get(state.baitId) ?? null;
}
export function baitCount(state, baitId) {
  return state.baitInventory[baitId] ?? 0;
}
export function totalBait(state) {
  return Object.values(state.baitInventory).reduce((sum, n) => sum + n, 0);
}
export function addBait(state, baitId, amount = 1) {
  if (!BAITS_BY_ID.has(baitId)) throw new Error(`unknown bait ${baitId}`);
  state.baitInventory[baitId] = baitCount(state, baitId) + amount;
  return state.baitInventory[baitId];
}
export function consumeBait(state, baitId) {
  const bait = BAITS_BY_ID.get(baitId);
  if (!bait) return { ok: false, reason: 'unknown-bait' };
  const count = baitCount(state, baitId);
  if (count <= 0) return { ok: false, reason: 'no-bait' };
  if (bait.uses > 1) {
    state.baitWear[baitId] = (state.baitWear[baitId] ?? 0) + 1;
    if (state.baitWear[baitId] >= bait.uses) {
      state.baitInventory[baitId] = count - 1;
      state.baitWear[baitId] = 0;
      return { ok: true, broke: true, remaining: count - 1 };
    }
    return { ok: true, broke: false, remaining: count,
      wearLeft: bait.uses - state.baitWear[baitId] };
  }
  state.baitInventory[baitId] = count - 1;
  return { ok: true, broke: false, remaining: count - 1 };
}
export function tackleStats(state) {
  const rod = currentRod(state);
  const line = currentLine(state);
  const bait = currentBait(state);
  const wear = state.rodWear ?? 0;
  const condition = clamp(1 - wear / rod.durability, 0.15, 1);
  return {
    rod, line, bait,
    power: roundTo(rod.power * (0.65 + condition * 0.35), 2),
    control: roundTo(rod.control * (0.7 + condition * 0.3), 2),
    sensitivity: rod.sensitivity,
    castRange: rod.castRange,
    lineStrength: line.strength,
    stretch: line.stretch,
    visibility: line.visibility,
    condition: roundTo(condition, 3),
    attract: bait?.attract ?? 0.5,
    score: roundTo(rod.power + rod.control + rod.sensitivity + line.strength / 8, 2),
  };
}
export function wearRod(state, amount = 1) {
  const rod = currentRod(state);
  state.rodWear = clamp((state.rodWear ?? 0) + amount, 0, rod.durability);
  return {
    wear: state.rodWear,
    condition: tackleStats(state).condition,
    broken: state.rodWear >= rod.durability,
  };
}
export function repairCost(state) {
  const rod = currentRod(state);
  const wear = state.rodWear ?? 0;
  return Math.ceil(wear * (0.35 + rod.price / 900));
}
export function repairRod(state) {
  const cost = repairCost(state);
  if (cost === 0) return { ok: true, cost: 0, message: 'wedka jak nowa' };
  if (state.coins < cost) return { ok: false, cost, reason: 'not-enough-coins' };
  state.coins -= cost;
  state.rodWear = 0;
  return { ok: true, cost, message: 'wedka naprawiona i pachnie lakierem' };
}
export function equipRod(state, rodId) {
  if (!state.ownedRods.includes(rodId)) return { ok: false, reason: 'not-owned' };
  state.rodId = rodId;
  state.rodWear = state.rodWearById[rodId] ?? 0;
  return { ok: true, rod: RODS_BY_ID.get(rodId) };
}
export function equipLine(state, lineId) {
  if (!state.ownedLines.includes(lineId)) return { ok: false, reason: 'not-owned' };
  state.lineId = lineId;
  return { ok: true, line: LINES_BY_ID.get(lineId) };
}
export function equipBait(state, baitId) {
  if (!BAITS_BY_ID.has(baitId)) return { ok: false, reason: 'unknown-bait' };
  if (baitCount(state, baitId) <= 0) return { ok: false, reason: 'no-bait' };
  state.baitId = baitId;
  return { ok: true, bait: BAITS_BY_ID.get(baitId) };
}
export function bestBaitForTags(state, tags) {
  let best = null;
  let bestScore = -1;
  for (const bait of BAITS) {
    if (baitCount(state, bait.id) <= 0) continue;
    const matches = bait.tags.filter((tag) => tags.includes(tag)).length;
    const score = matches * 2 + bait.attract - bait.price / 80;
    if (score > bestScore) {
      bestScore = score;
      best = bait;
    }
  }
  return best;
}
export function recommendedBait(state, candidates) {
  const tagScores = new Map();
  for (const entry of candidates.slice(0, 8)) {
    for (const tag of entry.species.baitTags) {
      tagScores.set(tag, (tagScores.get(tag) ?? 0) + entry.weight);
    }
  }
  const tags = [...tagScores.entries()].sort((a, b) => b[1] - a[1]).map(([tag]) => tag);
  return bestBaitForTags(state, tags.slice(0, 3));
}
export function tackleWarnings(state) {
  const warnings = [];
  const stats = tackleStats(state);
  if (totalBait(state) === 0) warnings.push('brak przynety: kup sata andagi albo okruchy');
  if (baitCount(state, state.baitId) === 0) warnings.push('wybrana przyneta sie skonczyla');
  if (stats.condition < 0.35) warnings.push('wedka jest bardzo zuzyta');
  if (stats.lineStrength < 30) warnings.push('zylka jest slaba na duze ryby');
  if (state.bag.length >= state.bagCapacity) warnings.push('koszyk jest pelny');
  if (state.coins < 10) warnings.push('sakiewka prawie pusta: sprzedaj ryby');
  return warnings;
}
export function describeTackle(state) {
  const stats = tackleStats(state);
  const baitText = stats.bait
    ? `${stats.bait.name} x${baitCount(state, stats.bait.id)}` : 'brak przynety';
  return [
    `wedka: ${stats.rod.name} (stan ${Math.round(stats.condition * 100)}%)`,
    `zylka: ${stats.line.name} (wytrzymalosc ${stats.lineStrength})`,
    `przyneta: ${baitText}`,
    `moc ${stats.power}, kontrola ${stats.control}, czulosc ${stats.sensitivity}`,
  ].join('\n');
}
export function syncRodWear(state) {
  state.rodWearById[state.rodId] = state.rodWear ?? 0;
}
