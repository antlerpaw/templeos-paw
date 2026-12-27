import { clamp, mean, median, percentile, quantileRank, stddev, weightedMean, linearRegression } from "./rng.mjs";
import { SUBJECT_DEFS, subjectById } from "./content.mjs";
import { gradeLetter, gradePoints } from "./subjects.mjs";
export { gradeLetter, gradePoints };
export function createGradeBook() {
  return { entries: [], bySubject: {} };
}
export function addGrade(book, entry) {
  const e = {
    subjectId: entry.subjectId,
    score: clamp(Math.round(entry.score), 0, 100),
    kind: entry.kind ?? "quiz",
    day: entry.day ?? 0,
    weight: entry.weight ?? weightForKind(entry.kind ?? "quiz"),
    note: entry.note ?? "",
  };
  e.letter = gradeLetter(e.score);
  book.entries.push(e);
  if (!book.bySubject[e.subjectId]) book.bySubject[e.subjectId] = [];
  book.bySubject[e.subjectId].push(e);
  return e;
}
export function weightForKind(kind) {
  return { quiz: 1, homework: 0.6, exam: 3, project: 2, participation: 0.4, minigame: 0.5 }[kind] ?? 1;
}
export function subjectAverage(book, subjectId) {
  const list = book.bySubject[subjectId] ?? [];
  if (list.length === 0) return null;
  return weightedMean(list.map((e) => [e.score, e.weight]));
}
export function subjectStats(book, subjectId) {
  const list = book.bySubject[subjectId] ?? [];
  const scores = list.map((e) => e.score);
  return {
    subjectId,
    count: list.length,
    average: scores.length ? mean(scores) : null,
    weighted: subjectAverage(book, subjectId),
    median: scores.length ? median(scores) : null,
    best: scores.length ? Math.max(...scores) : null,
    worst: scores.length ? Math.min(...scores) : null,
    stddev: scores.length ? stddev(scores) : null,
    trend: trendOf(list),
    letter: scores.length ? gradeLetter(subjectAverage(book, subjectId)) : null,
  };
}
export function trendOf(entries) {
  if (entries.length < 2) return { slope: 0, direction: "flat" };
  const xs = entries.map((e, i) => e.day ?? i);
  const ys = entries.map((e) => e.score);
  const { slope, r } = linearRegression(xs, ys);
  const direction = slope > 0.35 ? "rising" : slope < -0.35 ? "falling" : "flat";
  return { slope, r, direction };
}
export function gpa(book) {
  const pairs = [];
  for (const s of SUBJECT_DEFS) {
    const avg = subjectAverage(book, s.id);
    if (avg !== null) pairs.push([gradePoints(gradeLetter(avg)), s.credits]);
  }
  return pairs.length ? weightedMean(pairs) : 0;
}
export function overallAverage(book) {
  const avgs = SUBJECT_DEFS.map((s) => subjectAverage(book, s.id)).filter((v) => v !== null);
  return avgs.length ? mean(avgs) : 0;
}
export function reportCard(book, mastery = null) {
  const rows = SUBJECT_DEFS.map((s) => {
    const stats = subjectStats(book, s.id);
    return {
      subjectId: s.id,
      name: s.name,
      average: stats.weighted === null ? null : Math.round(stats.weighted * 10) / 10,
      letter: stats.letter ?? "-",
      count: stats.count,
      trend: stats.trend.direction,
      mastery: mastery ? Math.round(mastery[s.id]?.level ?? 0) : null,
      comment: commentFor(stats),
    };
  });
  return { rows, gpa: Math.round(gpa(book) * 100) / 100, average: Math.round(overallAverage(book) * 10) / 10, honors: honorsFor(gpa(book), overallAverage(book)) };
}
export function commentFor(stats) {
  if (stats.count === 0) return "no marks yet, a blank cloud";
  if (stats.weighted >= 90) return "sparkling work, keep drifting upward";
  if (stats.weighted >= 80 && stats.trend.direction === "rising") return "steady and rising like morning mist";
  if (stats.weighted >= 70) return "gentle, steady progress";
  if (stats.trend.direction === "falling") return "needs a soft push and more rest";
  if (stats.weighted < 55) return "let us practice together, slowly";
  return "growing at a calm pace";
}
export function honorsFor(gpaValue, average) {
  if (gpaValue >= 3.7 && average >= 90) return "Cloudbell Honors";
  if (gpaValue >= 3.3) return "High Merit";
  if (gpaValue >= 2.7) return "Merit";
  if (gpaValue >= 2.0) return "Good Standing";
  return "Needs Support";
}
export function curveScores(scores, targetMean = 75, targetSd = 12) {
  const m = mean(scores);
  const sd = stddev(scores) || 1;
  return scores.map((s) => clamp(Math.round(targetMean + ((s - m) / sd) * targetSd), 0, 100));
}
export function percentileOf(book, subjectId, score) {
  const scores = (book.bySubject[subjectId] ?? []).map((e) => e.score);
  return Math.round(quantileRank(scores, score) * 100);
}
export function classRank(studentAverages, mine) {
  const sorted = [...studentAverages].sort((a, b) => b - a);
  const rank = sorted.findIndex((v) => v <= mine) + 1;
  return { rank: rank === 0 ? sorted.length + 1 : rank, total: sorted.length + 1, percentile: Math.round(quantileRank(studentAverages, mine) * 100) };
}
export function predictedExam(book, subjectId, masteryLevel = 50) {
  const stats = subjectStats(book, subjectId);
  const base = stats.weighted ?? masteryLevel;
  const trendBoost = clamp(stats.trend.slope * 4, -8, 8);
  const masteryPull = (masteryLevel - base) * 0.25;
  return clamp(Math.round(base + trendBoost + masteryPull), 0, 100);
}
export function atRiskSubjects(book, threshold = 60) {
  return SUBJECT_DEFS.filter((s) => {
    const avg = subjectAverage(book, s.id);
    return avg !== null && avg < threshold;
  }).map((s) => s.id);
}
export function gradeDistribution(book) {
  const dist = { S: 0, A: 0, B: 0, C: 0, D: 0, E: 0, F: 0 };
  for (const e of book.entries) dist[e.letter]++;
  return dist;
}
export function recentGrades(book, n = 10) {
  return [...book.entries].sort((a, b) => b.day - a.day).slice(0, n);
}
export function homeworkRecord(book, subjectId) {
  const list = (book.bySubject[subjectId] ?? []).filter((e) => e.kind === "homework");
  return { done: list.filter((e) => e.score > 0).length, missed: list.filter((e) => e.score === 0).length, average: list.length ? mean(list, (e) => e.score) : null };
}
export function mergeGradeBooks(a, b) {
  const out = createGradeBook();
  for (const e of [...a.entries, ...b.entries]) addGrade(out, e);
  out.entries.sort((x, y) => x.day - y.day);
  return out;
}
export function formatReportCard(card) {
  const lines = ["Report Card  GPA " + card.gpa.toFixed(2) + "  Avg " + card.average + "  " + card.honors];
  for (const r of card.rows) {
    lines.push(r.name.padEnd(20) + String(r.average ?? "-").padStart(5) + " " + r.letter + "  " + r.comment);
  }
  return lines.join("\n");
}
export function examReadiness(book, mastery) {
  const rows = SUBJECT_DEFS.map((s) => {
    const predicted = predictedExam(book, s.id, mastery?.[s.id]?.level ?? 50);
    return { subjectId: s.id, predicted, ready: predicted >= 70, gap: Math.max(0, 75 - predicted) };
  });
  return { rows, readyCount: rows.filter((r) => r.ready).length, averagePredicted: mean(rows, (r) => r.predicted) };
}
export function scoreBandCounts(scores) {
  return {
    p25: percentile(scores, 0.25),
    p50: percentile(scores, 0.5),
    p75: percentile(scores, 0.75),
    p90: percentile(scores, 0.9),
  };
}
export function subjectName(id) {
  return subjectById(id)?.name ?? id;
}
