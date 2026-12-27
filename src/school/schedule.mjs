import { Rng, clamp, mean } from "./rng.mjs";
import { SUBJECT_DEFS, SLOT_DEFS, DAY_NAMES, LESSON_TOPICS, WEATHERS } from "./content.mjs";
export const TERM_WEEKS = 10;
export const DAYS_PER_WEEK = 5;
export function dayIndexToCalendar(dayIndex) {
  const week = Math.floor(dayIndex / DAYS_PER_WEEK);
  const weekday = ((dayIndex % DAYS_PER_WEEK) + DAYS_PER_WEEK) % DAYS_PER_WEEK;
  const term = Math.floor(week / TERM_WEEKS);
  const weekInTerm = week % TERM_WEEKS;
  return { dayIndex, week, weekday, dayName: DAY_NAMES[weekday], term, weekInTerm, isExamWeek: weekInTerm === TERM_WEEKS - 1, isFestivalWeek: weekInTerm === TERM_WEEKS - 2 };
}
export function calendarLabel(dayIndex) {
  const c = dayIndexToCalendar(dayIndex);
  return "Term " + (c.term + 1) + " Week " + (c.weekInTerm + 1) + " " + c.dayName;
}
export function isSchoolDay(dayIndex) {
  return dayIndex >= 0 && Number.isInteger(dayIndex);
}
export function nextSchoolDay(dayIndex) {
  return dayIndex + 1;
}
export function daysUntilFestival(dayIndex) {
  const c = dayIndexToCalendar(dayIndex);
  const festivalStartWeek = c.term * TERM_WEEKS + (TERM_WEEKS - 2);
  const festivalDay = festivalStartWeek * DAYS_PER_WEEK + 4;
  if (dayIndex <= festivalDay) return festivalDay - dayIndex;
  const nextTermFestival = (c.term + 1) * TERM_WEEKS + (TERM_WEEKS - 2);
  return nextTermFestival * DAYS_PER_WEEK + 4 - dayIndex;
}
export function daysUntilExam(dayIndex) {
  const c = dayIndexToCalendar(dayIndex);
  const examDay = (c.term * TERM_WEEKS + TERM_WEEKS - 1) * DAYS_PER_WEEK;
  if (dayIndex <= examDay) return examDay - dayIndex;
  return ((c.term + 1) * TERM_WEEKS + TERM_WEEKS - 1) * DAYS_PER_WEEK - dayIndex;
}
export function pickWeather(rng, prevId = null) {
  const weights = { sunny: 30, cloudy: 28, breeze: 16, rain: 14, rainbow: 4, fog: 8 };
  const items = WEATHERS.map((w) => {
    let weight = weights[w.id] ?? 10;
    if (prevId === "rain" && w.id === "rainbow") weight = 22;
    if (prevId === w.id) weight *= 0.55;
    if (prevId === "rainbow") weight = w.id === "sunny" ? 40 : 8;
    return { ...w, weight };
  });
  return rng.weighted(items);
}
export function weatherChain(seed, days) {
  const rng = new Rng(seed);
  const out = [];
  let prev = null;
  for (let d = 0; d < days; d++) {
    const w = pickWeather(rng, prev);
    out.push(w.id);
    prev = w.id;
  }
  return out;
}
export function generateTimetable(seed = 1, subjectIds = null) {
  const rng = new Rng("timetable:" + seed);
  const subjects = (subjectIds ?? SUBJECT_DEFS.map((s) => s.id)).filter((id) => SUBJECT_DEFS.some((s) => s.id === id));
  const quotas = quotaForSubjects(subjects);
  const bag = [];
  for (const id of subjects) {
    for (let i = 0; i < quotas[id]; i++) bag.push(id);
  }
  let best = null;
  let bestScore = -Infinity;
  for (let attempt = 0; attempt < 240; attempt++) {
    const shuffled = rng.shuffle(bag);
    const grid = buildGrid(shuffled);
    const score = scoreTimetable(grid);
    if (score > bestScore) {
      bestScore = score;
      best = grid;
    }
    if (score >= 96) break;
  }
  return { seed, grid: best, score: bestScore, quotas };
}
export function quotaForSubjects(subjectIds) {
  const slots = DAYS_PER_WEEK * 5;
  const defs = subjectIds.map((id) => SUBJECT_DEFS.find((s) => s.id === id)).filter(Boolean);
  const totalCredits = defs.reduce((a, s) => a + s.credits, 0) || 1;
  const quotas = {};
  let assigned = 0;
  for (const s of defs) {
    quotas[s.id] = Math.max(1, Math.round((s.credits / totalCredits) * slots));
    assigned += quotas[s.id];
  }
  const sorted = [...defs].sort((a, b) => b.credits - a.credits);
  let i = 0;
  while (assigned > slots) {
    const id = sorted[i % sorted.length].id;
    if (quotas[id] > 1) {
      quotas[id]--;
      assigned--;
    }
    i++;
    if (i > 500) break;
  }
  i = 0;
  while (assigned < slots) {
    quotas[sorted[i % sorted.length].id]++;
    assigned++;
    i++;
  }
  return quotas;
}
function buildGrid(flat) {
  const grid = [];
  let k = 0;
  for (let d = 0; d < DAYS_PER_WEEK; d++) {
    const row = [];
    for (let p = 0; p < 5; p++) row.push(flat[k++]);
    grid.push(row);
  }
  return grid;
}
export function scoreTimetable(grid) {
  let score = 100;
  for (let d = 0; d < grid.length; d++) {
    const row = grid[d];
    for (let p = 1; p < row.length; p++) {
      if (row[p] === row[p - 1]) score -= 9;
    }
    const counts = countBy(row);
    for (const id of Object.keys(counts)) {
      if (counts[id] >= 3) score -= (counts[id] - 2) * 7;
    }
    const hard = row.filter((id) => (SUBJECT_DEFS.find((s) => s.id === id)?.difficulty ?? 0) > 0.58).length;
    if (hard >= 4) score -= (hard - 3) * 6;
    if (row[0] === "pe") score -= 2;
    if (row[4] === "math" || row[4] === "coding") score -= 3;
  }
  for (let p = 0; p < 5; p++) {
    const col = grid.map((r) => r[p]);
    const counts = countBy(col);
    for (const id of Object.keys(counts)) {
      if (counts[id] >= 4) score -= (counts[id] - 3) * 5;
    }
  }
  return score;
}
export function countBy(arr) {
  const out = {};
  for (const x of arr) out[x] = (out[x] ?? 0) + 1;
  return out;
}
export function lessonsForDay(timetable, dayIndex, seed = 1) {
  const cal = dayIndexToCalendar(dayIndex);
  const row = timetable.grid[cal.weekday];
  const rng = new Rng("lesson:" + seed + ":" + dayIndex);
  const lessonSlots = SLOT_DEFS.filter((s) => s.kind === "lesson");
  return row.map((subjectId, i) => {
    const def = SUBJECT_DEFS.find((s) => s.id === subjectId);
    const topics = LESSON_TOPICS[subjectId] ?? ["gentle practice"];
    const topic = topics[Math.abs(cal.week * 5 + i + rng.int(0, 2)) % topics.length];
    return {
      slot: lessonSlots[i].id,
      label: lessonSlots[i].label,
      subjectId,
      subjectName: def.name,
      short: def.short,
      room: def.room,
      topic,
      difficulty: def.difficulty,
      isExam: cal.isExamWeek && i < 2,
      homeworkChance: clamp(0.35 + def.difficulty * 0.5, 0, 0.9),
    };
  });
}
export function dayPlan(timetable, dayIndex, seed = 1, weatherId = "cloudy") {
  const cal = dayIndexToCalendar(dayIndex);
  const lessons = lessonsForDay(timetable, dayIndex, seed);
  const events = [];
  if (cal.isFestivalWeek && cal.weekday === 4) events.push({ kind: "festival", label: "School Festival" });
  if (cal.isExamWeek) events.push({ kind: "exam", label: "Term exams" });
  if (cal.weekday === 2) events.push({ kind: "deer", label: "Guest deer may visit the courtyard" });
  if (weatherId === "rainbow") events.push({ kind: "rainbow", label: "Rainbow over the roof" });
  return { ...cal, label: calendarLabel(dayIndex), lessons, lunch: { slot: "lunch", label: "12:00" }, clubSlot: { slot: "club", label: "15:00" }, events, weatherId };
}
export function timetableConflicts(grid) {
  const conflicts = [];
  for (let d = 0; d < grid.length; d++) {
    for (let p = 1; p < grid[d].length; p++) {
      if (grid[d][p] === grid[d][p - 1]) conflicts.push({ day: d, period: p, kind: "double", subjectId: grid[d][p] });
    }
  }
  return conflicts;
}
export function subjectLoad(grid) {
  const flat = grid.flat();
  const counts = countBy(flat);
  return SUBJECT_DEFS.map((s) => ({ subjectId: s.id, periods: counts[s.id] ?? 0, share: (counts[s.id] ?? 0) / Math.max(1, flat.length) })).sort((a, b) => b.periods - a.periods);
}
export function averageDifficulty(grid) {
  const flat = grid.flat();
  return mean(flat, (id) => SUBJECT_DEFS.find((s) => s.id === id)?.difficulty ?? 0.5);
}
export function swapLessons(grid, a, b) {
  const copy = grid.map((r) => [...r]);
  const t = copy[a.day][a.period];
  copy[a.day][a.period] = copy[b.day][b.period];
  copy[b.day][b.period] = t;
  return copy;
}
export function improveTimetable(grid, iterations = 300, seed = 7) {
  const rng = new Rng(seed);
  let current = grid.map((r) => [...r]);
  let currentScore = scoreTimetable(current);
  for (let i = 0; i < iterations; i++) {
    const a = { day: rng.int(0, 4), period: rng.int(0, 4) };
    const b = { day: rng.int(0, 4), period: rng.int(0, 4) };
    if (a.day === b.day && a.period === b.period) continue;
    const candidate = swapLessons(current, a, b);
    const score = scoreTimetable(candidate);
    const temperature = Math.max(0.05, 2.5 * (1 - i / iterations));
    if (score >= currentScore || rng.next() < Math.exp((score - currentScore) / temperature)) {
      current = candidate;
      currentScore = score;
    }
  }
  return { grid: current, score: currentScore };
}
export function formatTimetable(grid) {
  const header = "      " + DAY_NAMES.slice(0, 5).map((d) => d.padEnd(6)).join(" ");
  const lines = [header];
  for (let p = 0; p < 5; p++) {
    const cells = grid.map((row) => (SUBJECT_DEFS.find((s) => s.id === row[p])?.short ?? row[p]).padEnd(6));
    lines.push(("P" + (p + 1)).padEnd(6) + cells.join(" "));
  }
  return lines.join("\n");
}
export function homeworkDue(dayIndex, subjectId, seed = 1) {
  const rng = new Rng("hw:" + seed + ":" + dayIndex + ":" + subjectId);
  const def = SUBJECT_DEFS.find((s) => s.id === subjectId);
  const chance = clamp(0.3 + (def?.difficulty ?? 0.5) * 0.55, 0, 0.92);
  if (!rng.bool(chance)) return null;
  return { subjectId, assignedDay: dayIndex, dueDay: dayIndex + rng.int(1, 3), effort: rng.int(1, 3), title: (def?.name ?? subjectId) + " homework" };
}
export function termProgress(dayIndex) {
  const cal = dayIndexToCalendar(dayIndex);
  const total = TERM_WEEKS * DAYS_PER_WEEK;
  const done = cal.weekInTerm * DAYS_PER_WEEK + cal.weekday;
  return { done, total, ratio: done / total, remaining: total - done };
}
