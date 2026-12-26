import { assertDate, MS_PER_MINUTE } from "./datetime.mjs";
import { mergeIntervals, isFreeAt, workingWindows, intersectIntervals } from "./freebusy.mjs";
import { detectConflicts } from "./conflicts.mjs";
export function normalizeParticipants(participants) {
  const map = new Map();
  if (!participants) return map;
  const entries = Array.isArray(participants)
    ? participants.map((p) => [p.id ?? p.email ?? p.name, p])
    : Object.entries(participants);
  for (const [id, participant] of entries) {
    map.set(id, {
      id,
      busy: mergeIntervals(participant.busy ?? participant.events ?? []),
      workingHours: participant.workingHours ?? null,
      timezone: participant.timezone ?? null,
      preferences: participant.preferences ?? {},
    });
  }
  return map;
}
export function normalizeRooms(rooms) {
  return (rooms ?? []).map((room) => ({
    ...room,
    capacity: room.capacity ?? Infinity,
    features: room.features ?? [],
    busy: mergeIntervals(room.busy ?? []),
  }));
}
export function meetingAttendees(meeting) {
  const required = meeting.requiredAttendees ?? meeting.attendees ?? meeting.participants ?? [];
  const optional = meeting.optionalAttendees ?? [];
  return {
    required: required.map((a) => typeof a === "string" ? a : a.id ?? a.email),
    optional: optional.map((a) => typeof a === "string" ? a : a.id ?? a.email),
  };
}
function candidateWindowsFor(meeting, context) {
  const earliest = meeting.earliest ? assertDate(meeting.earliest) : context.windowStart;
  const latestEnd = meeting.latest ?? meeting.deadline ? assertDate(meeting.latest ?? meeting.deadline) : context.windowEnd;
  const lo = new Date(Math.max(earliest.getTime(), context.windowStart.getTime()));
  const hi = new Date(Math.min(latestEnd.getTime(), context.windowEnd.getTime()));
  let windows = [{ start: lo, end: hi }];
  const working = meeting.workingHours ?? context.workingHours;
  if (working) {
    windows = intersectIntervals(windows, workingWindows(lo, hi, working));
  }
  for (const personId of meetingAttendees(meeting).required) {
    const participant = context.participants.get(personId);
    if (!participant) continue;
    if (participant.workingHours) {
      windows = intersectIntervals(windows, workingWindows(lo, hi, participant.workingHours));
    }
  }
  return { windows, lo, hi };
}
function roomOptionsFor(meeting, context, start, end, headcount) {
  if (!context.rooms.length) return [null];
  const wanted = meeting.roomIds ?? meeting.resourceIds ?? (meeting.roomId ? [meeting.roomId] : null);
  const pool = wanted ? context.rooms.filter((r) => wanted.includes(r.id)) : context.rooms;
  const fitting = pool.filter((room) => {
    if (room.capacity < headcount) return false;
    if ((meeting.requiredFeatures ?? []).some((f) => !room.features.includes(f))) return false;
    return isFreeAt(room.busy, start, end);
  });
  return meeting.roomRequired === false ? [...fitting, null] : fitting;
}
export function scoreCandidate(meeting, candidate, context) {
  let score = 100;
  const reasons = [];
  const optionalPresent = candidate.optionalPresent?.length ?? 0;
  const optionalTotal = meetingAttendees(meeting).optional.length;
  if (optionalTotal > 0) {
    const bonus = (optionalPresent / optionalTotal) * 30;
    score += bonus;
    reasons.push(`optional attendees ${optionalPresent}/${optionalTotal} (+${bonus.toFixed(1)})`);
  }
  if (meeting.preferredStart) {
    const distanceHours = Math.abs(candidate.start - assertDate(meeting.preferredStart)) / 3600000;
    const penalty = Math.min(40, distanceHours * 2);
    score -= penalty;
    reasons.push(`distance from preferred start ${distanceHours.toFixed(1)}h (-${penalty.toFixed(1)})`);
  }
  for (const window of meeting.preferredWindows ?? []) {
    if (candidate.start >= assertDate(window.start) && candidate.end <= assertDate(window.end)) {
      score += window.weight ?? 15;
      reasons.push(`inside preferred window (+${window.weight ?? 15})`);
    }
  }
  const startMinute = candidate.start.getUTCHours() * 60 + candidate.start.getUTCMinutes();
  const preferredMinute = meeting.preferredMinuteOfDay ?? context.preferredMinuteOfDay;
  if (preferredMinute !== undefined) {
    const penalty = Math.min(20, Math.abs(startMinute - preferredMinute) / 30);
    score -= penalty;
    reasons.push(`time-of-day preference (-${penalty.toFixed(1)})`);
  }
  if (candidate.roomId) {
    const room = context.rooms.find((r) => r.id === candidate.roomId);
    if (room && Number.isFinite(room.capacity)) {
      const waste = room.capacity - candidate.headcount;
      const penalty = Math.min(10, waste * 0.5);
      score -= penalty;
      reasons.push(`room capacity waste ${waste} (-${penalty.toFixed(1)})`);
    }
  }
  const earlinessHours = (candidate.start - context.windowStart) / 3600000;
  const earlinessPenalty = Math.min(15, earlinessHours * (context.earlinessWeight ?? 0.05));
  score -= earlinessPenalty;
  score *= meeting.priority ?? 1;
  return { score, reasons };
}
export function generateCandidates(meeting, context) {
  const duration = meeting.durationMinutes ?? meeting.duration ?? 60;
  if (!(duration > 0)) throw new RangeError(`Meeting ${meeting.id} has non-positive duration`);
  const { required, optional } = meetingAttendees(meeting);
  const headcount = required.length + optional.length;
  const { windows } = candidateWindowsFor(meeting, context);
  const step = Math.max(1, meeting.granularityMinutes ?? context.granularityMinutes ?? 15) * MS_PER_MINUTE;
  const buffer = (meeting.bufferMinutes ?? context.bufferMinutes ?? 0) * MS_PER_MINUTE;
  const candidates = [];
  for (const window of windows) {
    let cursor = Math.ceil(window.start.getTime() / step) * step;
    while (cursor + duration * MS_PER_MINUTE <= window.end.getTime()) {
      const start = new Date(cursor);
      const end = new Date(cursor + duration * MS_PER_MINUTE);
      const paddedStart = new Date(cursor - buffer);
      const paddedEnd = new Date(end.getTime() + buffer);
      const requiredFree = required.every((personId) => {
        const participant = context.participants.get(personId);
        return !participant || isFreeAt(participant.busy, paddedStart, paddedEnd);
      });
      if (requiredFree) {
        const optionalPresent = optional.filter((personId) => {
          const participant = context.participants.get(personId);
          return !participant || isFreeAt(participant.busy, start, end);
        });
        const rooms = context.rooms.length && meeting.roomRequired !== false || meeting.roomIds || meeting.roomId
          ? roomOptionsFor(meeting, context, start, end, headcount)
          : [null];
        for (const room of rooms) {
          const candidate = {
            meetingId: meeting.id, start, end, durationMinutes: duration,
            roomId: room?.id ?? null, attendees: required, optionalPresent, headcount,
          };
          const { score, reasons } = scoreCandidate(meeting, candidate, context);
          candidate.score = score;
          candidate.scoreReasons = reasons;
          candidates.push(candidate);
        }
      }
      cursor += step;
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.start - b.start);
  const cap = context.maxCandidatesPerMeeting ?? 2000;
  return candidates.slice(0, cap);
}
function buildContext(problem) {
  const windowStart = assertDate(problem.windowStart ?? problem.start, "windowStart");
  const windowEnd = assertDate(problem.windowEnd ?? problem.end, "windowEnd");
  if (windowEnd <= windowStart) throw new RangeError("windowEnd must be after windowStart");
  return {
    windowStart, windowEnd,
    participants: normalizeParticipants(problem.participants),
    rooms: normalizeRooms(problem.rooms ?? problem.resources),
    workingHours: problem.workingHours ?? null,
    granularityMinutes: problem.granularityMinutes ?? 15,
    bufferMinutes: problem.bufferMinutes ?? 0,
    preferredMinuteOfDay: problem.preferredMinuteOfDay,
    earlinessWeight: problem.earlinessWeight,
    maxCandidatesPerMeeting: problem.maxCandidatesPerMeeting,
  };
}
function candidatesCompatible(a, meetingA, b, meetingB, bufferMinutes) {
  const buffer = bufferMinutes * MS_PER_MINUTE;
  const overlap = a.start.getTime() - buffer < b.end.getTime() && b.start.getTime() - buffer < a.end.getTime();
  if (!overlap) return true;
  const attendeesA = new Set([...meetingAttendees(meetingA).required, ...meetingAttendees(meetingA).optional]);
  const shared = meetingAttendees(meetingB).required.some((id) => attendeesA.has(id))
    || meetingAttendees(meetingA).required.some((id) => meetingAttendees(meetingB).optional.includes(id));
  if (shared) return false;
  if (a.roomId && a.roomId === b.roomId) return false;
  return true;
}
function precedenceOk(meeting, candidate, assignments, meetingsById) {
  for (const depId of meeting.dependsOn ?? meeting.after ?? []) {
    const dependency = assignments.get(depId);
    if (dependency && candidate.start < dependency.end) return false;
  }
  for (const [otherId, otherCandidate] of assignments) {
    const other = meetingsById.get(otherId);
    if ((other.dependsOn ?? other.after ?? []).includes(meeting.id) && otherCandidate.start < candidate.end) return false;
  }
  return true;
}
export function solveSchedule(problem, options = {}) {
  const context = buildContext(problem);
  const meetings = problem.meetings ?? problem.requests ?? [];
  const meetingsById = new Map(meetings.map((m) => [m.id, m]));
  if (meetingsById.size !== meetings.length) throw new RangeError("Meeting ids must be unique");
  const candidatesById = new Map();
  const diagnostics = [];
  for (const meeting of meetings) {
    const candidates = generateCandidates(meeting, context);
    candidatesById.set(meeting.id, candidates);
    diagnostics.push({ meetingId: meeting.id, candidateCount: candidates.length });
  }
  const maxSolutions = options.maxSolutions ?? problem.maxSolutions ?? 5;
  const optimize = options.optimize ?? problem.optimize ?? true;
  const timeLimitMs = options.timeLimitMs ?? problem.timeLimitMs ?? 10000;
  const startedAt = Date.now();
  const solutions = [];
  const assignments = new Map();
  const stats = { nodes: 0, backtracks: 0, pruned: 0, timedOut: false };
  let bestScore = -Infinity;
  const maxRemainingScore = (unassigned) => unassigned.reduce((sum, meeting) => {
    const candidates = candidatesById.get(meeting.id);
    return sum + (candidates.length ? Math.max(...candidates.map((c) => c.score)) : 0);
  }, 0);
  const feasibleCandidates = (meeting) => candidatesById.get(meeting.id).filter((candidate) => {
    if (!precedenceOk(meeting, candidate, assignments, meetingsById)) return false;
    for (const [otherId, otherCandidate] of assignments) {
      if (!candidatesCompatible(candidate, meeting, otherCandidate, meetingsById.get(otherId), context.bufferMinutes)) return false;
    }
    return true;
  });
  const search = (currentScore) => {
    if (solutions.length >= maxSolutions && !optimize) return;
    if (Date.now() - startedAt > timeLimitMs) {
      stats.timedOut = true;
      return;
    }
    if (assignments.size === meetings.length) {
      const solution = {
        assignments: Object.fromEntries([...assignments].map(([id, c]) => [id, { ...c }])),
        score: currentScore,
        events: [...assignments.values()].map((c) => ({
          id: c.meetingId, start: c.start, end: c.end, attendees: c.attendees, roomId: c.roomId,
        })),
      };
      solutions.push(solution);
      solutions.sort((a, b) => b.score - a.score);
      if (solutions.length > maxSolutions) solutions.length = maxSolutions;
      bestScore = Math.max(bestScore, currentScore);
      return;
    }
    const unassigned = meetings.filter((m) => !assignments.has(m.id));
    if (optimize && bestScore > -Infinity && solutions.length >= maxSolutions) {
      const optimistic = currentScore + maxRemainingScore(unassigned);
      const worstKept = solutions[solutions.length - 1]?.score ?? -Infinity;
      if (optimistic <= worstKept) {
        stats.pruned += 1;
        return;
      }
    }
    let chosen = null;
    let chosenCandidates = null;
    for (const meeting of unassigned) {
      const feasible = feasibleCandidates(meeting);
      if (feasible.length === 0) {
        stats.backtracks += 1;
        return;
      }
      if (!chosenCandidates || feasible.length < chosenCandidates.length) {
        chosen = meeting;
        chosenCandidates = feasible;
        if (feasible.length === 1) break;
      }
    }
    for (const candidate of chosenCandidates) {
      stats.nodes += 1;
      assignments.set(chosen.id, candidate);
      search(currentScore + candidate.score);
      assignments.delete(chosen.id);
      if (stats.timedOut) return;
      if (!optimize && solutions.length >= maxSolutions) return;
    }
  };
  search(0);
  solutions.sort((a, b) => b.score - a.score);
  return {
    solutions,
    best: solutions[0] ?? null,
    satisfiable: solutions.length > 0,
    stats,
    diagnostics,
    explanation: solutions.length ? null : explainUnsat(problem, diagnostics, context),
    elapsedMs: Date.now() - startedAt,
  };
}
export function explainUnsat(problem, diagnostics, context = buildContext(problem)) {
  const meetings = problem.meetings ?? problem.requests ?? [];
  const reasons = [];
  for (const diagnostic of diagnostics) {
    if (diagnostic.candidateCount === 0) {
      const meeting = meetings.find((m) => m.id === diagnostic.meetingId);
      reasons.push({
        meetingId: diagnostic.meetingId,
        reason: "no statically feasible slot",
        detail: zeroCandidateDetail(meeting, context),
      });
    }
  }
  if (!reasons.length) {
    reasons.push({
      reason: "combination infeasible",
      detail: "Each meeting has candidate slots alone, but no combination avoids attendee/room/precedence conflicts.",
      candidateCounts: diagnostics,
    });
  }
  return { reasons, suggestions: unsatSuggestions(reasons) };
}
function zeroCandidateDetail(meeting, context) {
  const { required } = meetingAttendees(meeting);
  const busyPeople = required.filter((id) => (context.participants.get(id)?.busy.length ?? 0) > 0);
  return {
    durationMinutes: meeting.durationMinutes ?? 60,
    requiredAttendees: required,
    attendeesWithBusyTime: busyPeople,
    roomsConsidered: context.rooms.map((r) => r.id),
    window: { start: context.windowStart.toISOString(), end: context.windowEnd.toISOString() },
  };
}
function unsatSuggestions(reasons) {
  const suggestions = ["widen the search window", "shorten the meeting duration", "make some required attendees optional"];
  if (reasons.some((r) => r.detail?.roomsConsidered?.length)) suggestions.push("add rooms or relax room features/capacity");
  suggestions.push("relax working-hours constraints", "allow a coarser or finer granularity");
  return suggestions;
}
export function greedySchedule(problem) {
  const context = buildContext(problem);
  const meetings = [...(problem.meetings ?? problem.requests ?? [])]
    .sort((a, b) => (b.priority ?? 1) - (a.priority ?? 1));
  const meetingsById = new Map(meetings.map((m) => [m.id, m]));
  const assignments = new Map();
  const unplaced = [];
  for (const meeting of meetings) {
    const candidates = generateCandidates(meeting, context);
    const chosen = candidates.find((candidate) => {
      if (!precedenceOk(meeting, candidate, assignments, meetingsById)) return false;
      return [...assignments].every(([otherId, other]) =>
        candidatesCompatible(candidate, meeting, other, meetingsById.get(otherId), context.bufferMinutes));
    });
    if (chosen) assignments.set(meeting.id, chosen);
    else unplaced.push(meeting.id);
  }
  return {
    assignments: Object.fromEntries(assignments),
    unplaced,
    score: [...assignments.values()].reduce((sum, c) => sum + c.score, 0),
  };
}
export function findMeetingSlots(meeting, problem, limit = 10) {
  const context = buildContext(problem);
  return generateCandidates(meeting, context).slice(0, limit);
}
export function rankSlots(slots, meeting, problem) {
  const context = buildContext(problem);
  return slots
    .map((slot) => {
      const candidate = { ...slot, start: assertDate(slot.start), end: assertDate(slot.end), optionalPresent: slot.optionalPresent ?? [] };
      const { score, reasons } = scoreCandidate(meeting, candidate, context);
      return { ...candidate, score, scoreReasons: reasons };
    })
    .sort((a, b) => b.score - a.score);
}
export function rescheduleMeeting(event, problem, options = {}) {
  const meeting = {
    id: event.id, durationMinutes: (assertDate(event.end) - assertDate(event.start)) / MS_PER_MINUTE,
    attendees: event.attendees ?? [], roomId: event.roomId, ...options,
  };
  const slots = findMeetingSlots(meeting, problem, options.limit ?? 10)
    .filter((slot) => slot.start.getTime() !== assertDate(event.start).getTime());
  return { original: event, alternatives: slots };
}
export function validateSolution(solution, problem) {
  const events = solution.events ?? Object.values(solution.assignments ?? {});
  const conflicts = detectConflicts(events.map((e) => ({ ...e, attendees: e.attendees ?? [] })), {
    rooms: problem.rooms ?? [],
  });
  return { valid: conflicts.length === 0, conflicts };
}
export function scheduleReport(result) {
  const lines = [];
  lines.push(result.satisfiable ? `Found ${result.solutions.length} solution(s); best score ${result.best.score.toFixed(1)}.` : "No feasible schedule found.");
  lines.push(`Search: ${result.stats.nodes} nodes, ${result.stats.backtracks} backtracks, ${result.stats.pruned} pruned, ${result.elapsedMs}ms.`);
  for (const diagnostic of result.diagnostics) lines.push(`- ${diagnostic.meetingId}: ${diagnostic.candidateCount} candidate slots`);
  if (result.best) {
    for (const [id, assignment] of Object.entries(result.best.assignments)) {
      lines.push(`- ${id}: ${assignment.start.toISOString()} .. ${assignment.end.toISOString()}${assignment.roomId ? ` in ${assignment.roomId}` : ""}`);
    }
  }
  if (result.explanation) {
    for (const reason of result.explanation.reasons) lines.push(`Unsat: ${reason.meetingId ?? ""} ${reason.reason} — ${typeof reason.detail === "string" ? reason.detail : JSON.stringify(reason.detail)}`);
    lines.push(`Suggestions: ${result.explanation.suggestions.join("; ")}`);
  }
  return lines.join("\n");
}
