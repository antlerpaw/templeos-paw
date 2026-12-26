import { clamp } from "./rng.mjs";
export const STATUS_KINDS = ["slow", "poison", "burn", "stun", "freeze", "vulnerability", "regenBoost", "shieldBreak"];
export function createStatusState() {
  return { effects: [], nextId: 1 };
}
export function applyStatus(enemy, effect) {
  const st = enemy.status;
  const kind = effect.kind;
  if (kind === "slow" || kind === "freeze") {
    const resist = enemy.slowResist || 0;
    const factor = clamp(effect.factor * (1 - resist), 0, 0.92);
    const existing = st.effects.find((e) => e.kind === kind);
    if (existing) {
      existing.factor = Math.max(existing.factor, factor);
      existing.ticksLeft = Math.max(existing.ticksLeft, effect.ticks);
      existing.sourceId = effect.sourceId ?? existing.sourceId;
      return existing;
    }
    const e = { id: st.nextId++, kind, factor, ticksLeft: effect.ticks, sourceId: effect.sourceId ?? null };
    st.effects.push(e);
    return e;
  }
  if (kind === "stun") {
    if (enemy.boss && effect.ticks > 6) effect = { ...effect, ticks: 6 };
    const existing = st.effects.find((e) => e.kind === "stun");
    if (existing) {
      existing.ticksLeft = Math.max(existing.ticksLeft, effect.ticks);
      return existing;
    }
    const e = { id: st.nextId++, kind, ticksLeft: effect.ticks, sourceId: effect.sourceId ?? null };
    st.effects.push(e);
    return e;
  }
  if (kind === "poison" || kind === "burn") {
    const maxStacks = effect.maxStacks ?? 5;
    const stacks = st.effects.filter((e) => e.kind === kind);
    if (stacks.length >= maxStacks) {
      stacks.sort((a, b) => a.dps - b.dps);
      const weakest = stacks[0];
      if (effect.dps > weakest.dps) {
        weakest.dps = effect.dps;
        weakest.ticksLeft = effect.ticks;
        weakest.sourceId = effect.sourceId ?? weakest.sourceId;
      } else {
        weakest.ticksLeft = Math.max(weakest.ticksLeft, effect.ticks);
      }
      return weakest;
    }
    const e = { id: st.nextId++, kind, dps: effect.dps, ticksLeft: effect.ticks, sourceId: effect.sourceId ?? null, maxStacks };
    st.effects.push(e);
    return e;
  }
  if (kind === "vulnerability") {
    const existing = st.effects.find((e) => e.kind === kind);
    if (existing) {
      existing.factor = clamp(existing.factor + effect.factor, 0, 0.8);
      existing.ticksLeft = Math.max(existing.ticksLeft, effect.ticks);
      return existing;
    }
    const e = { id: st.nextId++, kind, factor: clamp(effect.factor, 0, 0.8), ticksLeft: effect.ticks, sourceId: effect.sourceId ?? null };
    st.effects.push(e);
    return e;
  }
  const e = { id: st.nextId++, kind, factor: effect.factor || 0, dps: effect.dps || 0, ticksLeft: effect.ticks, sourceId: effect.sourceId ?? null };
  st.effects.push(e);
  return e;
}
export function speedMultiplier(enemy) {
  let mult = 1;
  for (const e of enemy.status.effects) {
    if (e.kind === "stun" || e.kind === "freeze") {
      if (e.kind === "stun") return 0;
      mult *= 1 - e.factor;
    } else if (e.kind === "slow") {
      mult *= 1 - e.factor;
    }
  }
  return clamp(mult, 0.05, 1);
}
export function isStunned(enemy) {
  return enemy.status.effects.some((e) => e.kind === "stun" && e.ticksLeft > 0);
}
export function vulnerabilityFactor(enemy) {
  let total = 0;
  for (const e of enemy.status.effects) if (e.kind === "vulnerability") total += e.factor;
  return 1 + clamp(total, 0, 0.8);
}
export function dotDps(enemy) {
  let total = 0;
  for (const e of enemy.status.effects) if (e.kind === "poison" || e.kind === "burn") total += e.dps;
  return total;
}
export function stackCount(enemy, kind) {
  return enemy.status.effects.filter((e) => e.kind === kind).length;
}
export function hasStatus(enemy, kind) {
  return enemy.status.effects.some((e) => e.kind === kind);
}
export function tickStatuses(enemy, dtSeconds) {
  let damage = 0;
  const expired = [];
  const sources = new Map();
  for (const e of enemy.status.effects) {
    if ((e.kind === "poison" || e.kind === "burn") && e.dps > 0) {
      const dmg = e.dps * dtSeconds;
      damage += dmg;
      sources.set(e.sourceId, (sources.get(e.sourceId) || 0) + dmg);
    }
    e.ticksLeft--;
    if (e.ticksLeft <= 0) expired.push(e);
  }
  if (expired.length) {
    const dead = new Set(expired.map((e) => e.id));
    enemy.status.effects = enemy.status.effects.filter((e) => !dead.has(e.id));
  }
  return { damage, expired, sources };
}
export function clearStatuses(enemy, kinds = null) {
  if (!kinds) {
    const n = enemy.status.effects.length;
    enemy.status.effects = [];
    return n;
  }
  const before = enemy.status.effects.length;
  enemy.status.effects = enemy.status.effects.filter((e) => !kinds.includes(e.kind));
  return before - enemy.status.effects.length;
}
export function dispelSlow(enemy) {
  return clearStatuses(enemy, ["slow", "freeze"]);
}
export function statusSummary(enemy) {
  const summary = {};
  for (const e of enemy.status.effects) {
    if (!summary[e.kind]) summary[e.kind] = { stacks: 0, maxTicksLeft: 0, totalDps: 0, maxFactor: 0 };
    const s = summary[e.kind];
    s.stacks++;
    s.maxTicksLeft = Math.max(s.maxTicksLeft, e.ticksLeft);
    s.totalDps += e.dps || 0;
    s.maxFactor = Math.max(s.maxFactor, e.factor || 0);
  }
  return summary;
}
export function serializeStatus(enemy) {
  return { effects: enemy.status.effects.map((e) => ({ ...e })), nextId: enemy.status.nextId };
}
export function deserializeStatus(data) {
  return { effects: (data?.effects || []).map((e) => ({ ...e })), nextId: data?.nextId || 1 };
}
