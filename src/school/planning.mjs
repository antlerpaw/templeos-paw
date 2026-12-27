import { clamp, mean } from "./rng.mjs";
export const ROOM_GRAPH = {
  entrance: { courtyard: 2, "1-B": 3, library: 5 },
  courtyard: { entrance: 2, gym: 4, kitchen: 5, roof: 8, "deer-corner": 2 },
  "1-B": { entrance: 3, "1-C": 2, "2-A": 4 },
  "1-C": { "1-B": 2, library: 3 },
  "2-A": { "1-B": 4, "PC Room": 3, roof: 6 },
  "PC Room": { "2-A": 3, "Lab 1": 4 },
  "Lab 1": { "PC Room": 4, kitchen: 3 },
  kitchen: { "Lab 1": 3, courtyard: 5 },
  gym: { courtyard: 4, "Hall B": 3 },
  "Hall B": { gym: 3, atelier: 4 },
  atelier: { "Hall B": 4, library: 3 },
  library: { atelier: 3, "1-C": 3, entrance: 5, roof: 7 },
  roof: { library: 7, "2-A": 6, courtyard: 8 },
  "deer-corner": { courtyard: 2 },
};
export function shortestPath(from, to, graph = ROOM_GRAPH) {
  if (!graph[from] || !graph[to]) return { ok: false, reason: "unknown room", path: [], distance: Infinity };
  const dist = { [from]: 0 };
  const prev = {};
  const visited = new Set();
  while (true) {
    let current = null;
    let best = Infinity;
    for (const node of Object.keys(dist)) {
      if (!visited.has(node) && dist[node] < best) {
        best = dist[node];
        current = node;
      }
    }
    if (current === null) break;
    if (current === to) break;
    visited.add(current);
    for (const [next, w] of Object.entries(graph[current])) {
      const candidate = dist[current] + w;
      if (candidate < (dist[next] ?? Infinity)) {
        dist[next] = candidate;
        prev[next] = current;
      }
    }
  }
  if (dist[to] === undefined) return { ok: false, reason: "unreachable", path: [], distance: Infinity };
  const path = [to];
  let cursor = to;
  while (cursor !== from) {
    cursor = prev[cursor];
    path.unshift(cursor);
  }
  return { ok: true, path, distance: dist[to], minutes: dist[to] * 1.5 };
}
export function tourRooms(rooms, start = "entrance") {
  const remaining = [...new Set(rooms)].filter((r) => r !== start);
  const route = [start];
  let total = 0;
  let current = start;
  while (remaining.length) {
    let bestRoom = null;
    let bestDist = Infinity;
    for (const room of remaining) {
      const d = shortestPath(current, room).distance;
      if (d < bestDist) {
        bestDist = d;
        bestRoom = room;
      }
    }
    total += bestDist;
    route.push(bestRoom);
    remaining.splice(remaining.indexOf(bestRoom), 1);
    current = bestRoom;
  }
  return { route, totalDistance: total, minutes: total * 1.5 };
}
export function twoOptTour(rooms, start = "entrance") {
  const initial = tourRooms(rooms, start).route;
  const cost = (route) => {
    let total = 0;
    for (let i = 1; i < route.length; i++) total += shortestPath(route[i - 1], route[i]).distance;
    return total;
  };
  let best = [...initial];
  let bestCost = cost(best);
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 40) {
    improved = false;
    for (let i = 1; i < best.length - 1; i++) {
      for (let j = i + 1; j < best.length; j++) {
        const candidate = [...best.slice(0, i), ...best.slice(i, j + 1).reverse(), ...best.slice(j + 1)];
        const c = cost(candidate);
        if (c < bestCost) {
          best = candidate;
          bestCost = c;
          improved = true;
        }
      }
    }
  }
  return { route: best, totalDistance: bestCost, minutes: bestCost * 1.5 };
}
export function knapsackPlan(items, capacity) {
  const cap = Math.max(0, Math.floor(capacity));
  const n = items.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(cap + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    const item = items[i - 1];
    const w = Math.max(0, Math.floor(item.cost));
    for (let c = 0; c <= cap; c++) {
      dp[i][c] = dp[i - 1][c];
      if (w <= c) dp[i][c] = Math.max(dp[i][c], dp[i - 1][c - w] + item.value);
    }
  }
  const chosen = [];
  let c = cap;
  for (let i = n; i >= 1; i--) {
    if (dp[i][c] !== dp[i - 1][c]) {
      chosen.push(items[i - 1]);
      c -= Math.max(0, Math.floor(items[i - 1].cost));
    }
  }
  chosen.reverse();
  return { chosen, totalValue: dp[n][cap], totalCost: chosen.reduce((a, x) => a + x.cost, 0), capacity: cap };
}
export function planAfternoon(candidates, energyBudget = 60, minutesBudget = 180) {
  const items = candidates.map((c) => ({ ...c, cost: Math.round(c.energy * 0.6 + c.minutes / 6), value: c.value }));
  const capacity = Math.round(energyBudget * 0.6 + minutesBudget / 6);
  const plan = knapsackPlan(items, capacity);
  return {
    chosen: plan.chosen,
    totalValue: plan.totalValue,
    totalEnergy: plan.chosen.reduce((a, x) => a + x.energy, 0),
    totalMinutes: plan.chosen.reduce((a, x) => a + x.minutes, 0),
    fitsEnergy: plan.chosen.reduce((a, x) => a + x.energy, 0) <= energyBudget + 15,
  };
}
export function defaultAfternoonCandidates(state) {
  return [
    { id: "study-weak", label: "study weakest subject", energy: 18, minutes: 45, value: 42 },
    { id: "club", label: "club meeting", energy: 14, minutes: 60, value: 38 },
    { id: "chat", label: "chat with a friend", energy: 5, minutes: 25, value: 30 },
    { id: "festival", label: "festival prep", energy: 16, minutes: 50, value: 36 },
    { id: "quest", label: "do a quest", energy: 15, minutes: 45, value: 40 },
    { id: "minigame", label: "logic mini-game", energy: 8, minutes: 20, value: 26 },
    { id: "cloud", label: "cloud watching", energy: 2, minutes: 20, value: 22 },
    { id: "deer", label: "visit deer corner", energy: 6, minutes: 25, value: 28 },
    { id: "homework", label: "homework", energy: 16, minutes: 50, value: 44 },
    { id: "rest", label: "rest under tree", energy: 1, minutes: 30, value: 20 },
  ].map((c) => {
    let value = c.value;
    if (c.id === "festival" && state.festival.readiness < 60) value += 14;
    if (c.id === "rest" && state.player.energy < 40) value += 26;
    if (c.id === "study-weak" && state.daysUntilExam !== undefined && state.daysUntilExam < 8) value += 20;
    return { ...c, value };
  });
}
export function criticalPath(tasks) {
  const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
  const memo = {};
  const finish = (id, seen = new Set()) => {
    if (memo[id] !== undefined) return memo[id];
    if (seen.has(id)) throw new Error("task cycle at " + id);
    seen.add(id);
    const task = byId[id];
    const deps = task.deps ?? [];
    const start = deps.length ? Math.max(...deps.map((d) => finish(d, seen))) : 0;
    memo[id] = start + task.days;
    return memo[id];
  };
  const rows = tasks.map((t) => ({ id: t.id, finishDay: finish(t.id), startDay: finish(t.id) - t.days, days: t.days }));
  const total = Math.max(...rows.map((r) => r.finishDay), 0);
  const critical = rows.filter((r) => {
    const successors = tasks.filter((t) => (t.deps ?? []).includes(r.id));
    return r.finishDay === total || successors.some((s) => rows.find((x) => x.id === s.id).startDay === r.finishDay);
  });
  return { totalDays: total, rows: rows.sort((a, b) => a.startDay - b.startDay), criticalIds: critical.map((r) => r.id) };
}
export function festivalTaskPlan() {
  return criticalPath([
    { id: "theme", days: 2, deps: [] },
    { id: "budget", days: 1, deps: ["theme"] },
    { id: "stalls", days: 4, deps: ["budget"] },
    { id: "decorations", days: 5, deps: ["theme"] },
    { id: "rehearsal", days: 4, deps: ["theme"] },
    { id: "stamp-cards", days: 3, deps: ["budget"] },
    { id: "deer-invite", days: 1, deps: ["theme"] },
    { id: "final-check", days: 1, deps: ["stalls", "decorations", "rehearsal", "stamp-cards", "deer-invite"] },
  ]);
}
export function assignRooms(lessons, rooms) {
  const sorted = [...lessons].sort((a, b) => b.students - a.students);
  const free = [...rooms].sort((a, b) => a.capacity - b.capacity);
  const assignments = [];
  const unassigned = [];
  for (const lesson of sorted) {
    const idx = free.findIndex((r) => r.capacity >= lesson.students && (!lesson.needs || r.features?.includes(lesson.needs)));
    if (idx < 0) {
      unassigned.push(lesson);
    } else {
      const room = free.splice(idx, 1)[0];
      assignments.push({ lessonId: lesson.id, roomId: room.id, wastedSeats: room.capacity - lesson.students });
    }
  }
  return { assignments, unassigned, avgWasted: assignments.length ? mean(assignments, (a) => a.wastedSeats) : 0 };
}
export function giftOptimizer(shopItems, budget, friendLikes = []) {
  const items = shopItems
    .filter((i) => i.stock > 0)
    .map((i) => ({
      id: i.id,
      label: i.name,
      cost: i.price,
      value: Math.round(i.mood * 6 + i.energy * 0.8 + (friendLikes.includes(i.kind) ? 18 : 0)),
    }));
  return knapsackPlan(items, budget);
}
export function energyForecast(player, plannedActions) {
  let energy = player.energy;
  const series = [{ step: 0, energy: Math.round(energy) }];
  plannedActions.forEach((a, i) => {
    energy = clamp(energy - (a.energy ?? 8) + (a.type === "rest" ? 26 : a.type === "snack" ? 18 : 0), 0, 100);
    series.push({ step: i + 1, action: a.type ?? a.id, energy: Math.round(energy) });
  });
  return { series, finalEnergy: Math.round(energy), exhausted: series.some((s) => s.energy <= 5) };
}
export function studyWeekPlan(mastery, totalMinutes = 600, days = 5) {
  const allocation = {};
  for (const id of Object.keys(mastery)) allocation[id] = 0;
  const block = 15;
  let remaining = totalMinutes;
  while (remaining >= block) {
    let bestId = null;
    let bestGain = -Infinity;
    for (const [id, entry] of Object.entries(mastery)) {
      const projected = clamp(entry.level + allocation[id] / 14, 0, 100);
      const need = clamp((88 - projected) / 88, 0, 1);
      const diminishing = 1 / (1 + allocation[id] / 90);
      const gain = need * diminishing * (1 + (entry.homeworkMissed ?? 0) * 0.12);
      if (gain > bestGain) {
        bestGain = gain;
        bestId = id;
      }
    }
    allocation[bestId] += block;
    remaining -= block;
  }
  const rows = Object.entries(allocation)
    .filter(([, minutes]) => minutes > 0)
    .map(([subjectId, minutes]) => ({ subjectId, minutes, perDay: Math.round(minutes / days) }))
    .sort((a, b) => b.minutes - a.minutes);
  return { rows, totalMinutes: rows.reduce((a, r) => a + r.minutes, 0), days };
}
export function seatPlan(npcs, rows = 5, cols = 6) {
  const sorted = [...npcs].sort((a, b) => b.sociability - a.sociability);
  const grid = Array.from({ length: rows }, () => new Array(cols).fill(null));
  const centerFirst = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      centerFirst.push({ r, c, dist: Math.abs(r - (rows - 1) / 2) + Math.abs(c - (cols - 1) / 2) });
    }
  }
  centerFirst.sort((a, b) => a.dist - b.dist);
  sorted.forEach((npc, i) => {
    const seat = centerFirst[i % centerFirst.length];
    grid[seat.r][seat.c] = npc.id;
    npc.seat = { row: seat.r, col: seat.c };
  });
  let neighborPairs = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!grid[r][c]) continue;
      if (c + 1 < cols && grid[r][c + 1]) neighborPairs++;
      if (r + 1 < rows && grid[r + 1][c]) neighborPairs++;
    }
  }
  return { grid, neighborPairs, seated: Math.min(npcs.length, rows * cols) };
}
export function festivalStaffing(volunteers, stalls) {
  const assignments = stalls.map((stall) => ({ stallId: stall.id, volunteers: [], skillTotal: 0 }));
  const sorted = [...volunteers].sort((a, b) => b.skill - a.skill);
  for (const volunteer of sorted) {
    let best = null;
    let bestScore = -Infinity;
    for (const slot of assignments) {
      const stall = stalls.find((s) => s.id === slot.stallId);
      const fit = volunteer.clubId === stall.club ? 22 : 0;
      const loadPenalty = slot.volunteers.length * 16;
      const score = volunteer.skill + fit - loadPenalty;
      if (score > bestScore) {
        bestScore = score;
        best = slot;
      }
    }
    best.volunteers.push(volunteer.id);
    best.skillTotal += volunteer.skill;
  }
  for (const slot of assignments) {
    slot.avgSkill = slot.volunteers.length ? Math.round(slot.skillTotal / slot.volunteers.length) : 0;
  }
  const weakest = [...assignments].sort((a, b) => a.avgSkill - b.avgSkill)[0];
  return { assignments, weakestStall: weakest?.stallId ?? null, balanced: assignments.every((a) => a.volunteers.length > 0) };
}
export function homeworkSchedule(homework, minutesPerDay = 60, startDay = 0) {
  const sorted = [...homework].sort((a, b) => a.dueDay - b.dueDay || b.effort - a.effort);
  const days = {};
  const late = [];
  for (const hw of sorted) {
    const needed = hw.effort * 22;
    let placed = false;
    for (let d = startDay; d <= hw.dueDay; d++) {
      const used = (days[d] ?? []).reduce((a, x) => a + x.minutes, 0);
      if (used + needed <= minutesPerDay) {
        if (!days[d]) days[d] = [];
        days[d].push({ subjectId: hw.subjectId, minutes: needed, dueDay: hw.dueDay });
        placed = true;
        break;
      }
    }
    if (!placed) late.push(hw);
  }
  return { days, late, feasible: late.length === 0 };
}
