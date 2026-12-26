// Formations: slot generation + optimal assignment (Hungarian) + cohesion.
import { normalize } from './rng.mjs';
export const FORMATIONS = ['line', 'box', 'wedge', 'column', 'circle', 'echelon', 'phalanx'];
// Slots in local space: +y is forward (facing), x is right.
export function localSlots(type, count, spacing = 1.1) {
  const slots = [];
  if (count <= 0) return slots;
  if (type === 'line') {
    for (let i = 0; i < count; i++) slots.push({ x: (i - (count - 1) / 2) * spacing, y: 0, role: 'front' });
  } else if (type === 'column') {
    const cols = Math.max(1, Math.round(Math.sqrt(count / 3)));
    for (let i = 0; i < count; i++)
      slots.push({ x: (i % cols - (cols - 1) / 2) * spacing, y: -Math.floor(i / cols) * spacing, role: i < cols ? 'front' : 'rear' });
  } else if (type === 'wedge') {
    let row = 0, placed = 0;
    while (placed < count) {
      const inRow = Math.min(row + 1, count - placed);
      for (let i = 0; i < inRow; i++)
        slots.push({ x: (i - (inRow - 1) / 2) * spacing, y: -row * spacing, role: row === 0 ? 'tip' : 'wing' });
      placed += inRow; row++;
    }
  } else if (type === 'circle') {
    if (count === 1) return [{ x: 0, y: 0, role: 'center' }];
    const r = Math.max(spacing, count * spacing / (2 * Math.PI));
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      slots.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, role: 'ring' });
    }
  } else if (type === 'echelon') {
    for (let i = 0; i < count; i++) slots.push({ x: i * spacing * 0.8, y: -i * spacing * 0.8, role: 'diag' });
    const cx = slots.reduce((s, p) => s + p.x, 0) / count, cy = slots.reduce((s, p) => s + p.y, 0) / count;
    for (const s of slots) { s.x -= cx; s.y -= cy; }
  } else { // box / phalanx
    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    for (let i = 0; i < count; i++) {
      const r = Math.floor(i / cols), c = i % cols;
      slots.push({
        x: (c - (cols - 1) / 2) * spacing,
        y: ((rows - 1) / 2 - r) * spacing,
        role: r === 0 ? 'front' : r === rows - 1 ? 'rear' : 'mid',
      });
    }
  }
  return slots;
}
// Rotate local slots by facing angle (radians, 0 = +x world) and translate.
export function formationSlots(type, count, center, facing = 0, spacing = 1.1) {
  const fwd = { x: Math.cos(facing), y: Math.sin(facing) };
  const right = { x: -fwd.y, y: fwd.x };
  return localSlots(type, count, spacing).map(s => ({
    x: center.x + right.x * s.x + fwd.x * s.y,
    y: center.y + right.y * s.x + fwd.y * s.y,
    role: s.role,
  }));
}
// Role-aware ordering: melee front, ranged rear, siege last, workers center.
export const ROLE_RANK = { cavalry: 0, infantry: 1, scout: 1, archer: 3, medic: 4, siege: 5, worker: 6 };
export function sortByRole(units) {
  return [...units].sort((a, b) => (ROLE_RANK[a.type] ?? 2) - (ROLE_RANK[b.type] ?? 2) || a.id - b.id);
}
export function layeredSlots(units, center, facing = 0, spacing = 1.1) {
  const ordered = sortByRole(units);
  const slots = formationSlots('box', ordered.length, center, facing, spacing);
  // slots sorted front-first (highest forward offset first)
  const fwd = { x: Math.cos(facing), y: Math.sin(facing) };
  const sortedSlots = [...slots].sort((a, b) =>
    ((b.x - center.x) * fwd.x + (b.y - center.y) * fwd.y) - ((a.x - center.x) * fwd.x + (a.y - center.y) * fwd.y));
  return ordered.map((u, i) => ({ unit: u, slot: sortedSlots[i] }));
}
// Hungarian algorithm O(n^3) for square cost matrix; returns assignment row->col.
export function hungarian(cost) {
  const n = cost.length;
  if (!n) return [];
  const m = cost[0].length;
  const N = Math.max(n, m);
  const a = Array.from({ length: N + 1 }, (_, i) =>
    Array.from({ length: N + 1 }, (_, j) => (i > 0 && j > 0 && i <= n && j <= m) ? cost[i - 1][j - 1] : 0));
  const u = new Array(N + 1).fill(0), v = new Array(N + 1).fill(0);
  const p = new Array(N + 1).fill(0), way = new Array(N + 1).fill(0);
  for (let i = 1; i <= N; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(N + 1).fill(Infinity), used = new Array(N + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0]; let delta = Infinity, j1 = -1;
      for (let j = 1; j <= N; j++) if (!used[j]) {
        const cur = a[i0][j] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= N; j++) { if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta; }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const ans = new Array(n).fill(-1);
  for (let j = 1; j <= N; j++) if (p[j] > 0 && p[j] <= n && j <= m) ans[p[j] - 1] = j - 1;
  return ans;
}
export function assignSlots(units, slots, opts = {}) {
  const n = Math.min(units.length, slots.length);
  if (!n) return [];
  if (units.length <= 64 && !opts.greedy) {
    const cost = units.map(u => slots.map(s => {
      let c = Math.hypot(u.x - s.x, u.y - s.y);
      if (opts.roleAware) {
        const rank = ROLE_RANK[u.type] ?? 2;
        if (s.role === 'front' && rank >= 3) c += 8;
        if (s.role === 'rear' && rank <= 1) c += 4;
      }
      return c;
    }));
    const assign = hungarian(cost);
    return units.map((u, i) => ({ unit: u, slot: slots[assign[i]] })).filter(r => r.slot);
  }
  // greedy for huge groups
  const free = new Set(slots.keys());
  return units.map(u => {
    let best = -1, bd = Infinity;
    for (const i of free) { const d = (u.x - slots[i].x) ** 2 + (u.y - slots[i].y) ** 2; if (d < bd) { bd = d; best = i; } }
    free.delete(best);
    return { unit: u, slot: slots[best] };
  }).filter(r => r.slot);
}
export function formationCenter(units) {
  if (!units.length) return { x: 0, y: 0 };
  return { x: units.reduce((s, u) => s + u.x, 0) / units.length, y: units.reduce((s, u) => s + u.y, 0) / units.length };
}
export function formationFacing(units, target) {
  const c = formationCenter(units);
  return Math.atan2(target.y - c.y, target.x - c.x);
}
export function cohesion(units, slots) {
  if (!units.length) return 1;
  const pairs = assignSlots(units, slots);
  const avg = pairs.reduce((s, p) => s + Math.hypot(p.unit.x - p.slot.x, p.unit.y - p.slot.y), 0) / pairs.length;
  return 1 / (1 + avg);
}
export function groupSpeed(units, mode = 'match-slowest') {
  if (!units.length) return 0;
  const speeds = units.map(u => u.speed);
  if (mode === 'match-slowest') return Math.min(...speeds);
  if (mode === 'average') return speeds.reduce((a, b) => a + b, 0) / speeds.length;
  return Math.max(...speeds);
}
// Move formation anchor toward goal, slowing if stragglers lag (rubber-banding).
export class FormationController {
  constructor(type = 'box', spacing = 1.1) {
    this.type = type; this.spacing = spacing;
    this.anchor = null; this.facing = 0; this.goal = null;
  }
  setGoal(units, goal) {
    this.goal = goal;
    this.anchor = formationCenter(units);
    this.facing = formationFacing(units, goal);
  }
  update(units, dt, flowSample = null) {
    if (!this.goal || !units.length) return [];
    const speed = groupSpeed(units);
    const c = formationCenter(units);
    const lag = Math.hypot(c.x - this.anchor.x, c.y - this.anchor.y);
    const throttle = lag > 4 ? 0.35 : lag > 2 ? 0.65 : 1;
    let dir = normalize(this.goal.x - this.anchor.x, this.goal.y - this.anchor.y);
    if (flowSample) dir = flowSample(this.anchor.x, this.anchor.y);
    const remaining = Math.hypot(this.goal.x - this.anchor.x, this.goal.y - this.anchor.y);
    const step = Math.min(remaining, speed * throttle * dt);
    this.anchor.x += dir.x * step; this.anchor.y += dir.y * step;
    if (remaining > 0.5) this.facing = Math.atan2(dir.y, dir.x);
    const slots = formationSlots(this.type, units.length, this.anchor, this.facing, this.spacing);
    return assignSlots(units, slots, { roleAware: true });
  }
  arrived(eps = 0.6) {
    return !this.goal || Math.hypot(this.goal.x - this.anchor.x, this.goal.y - this.anchor.y) < eps;
  }
}
