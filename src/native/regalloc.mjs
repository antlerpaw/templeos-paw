// Linear-scan register allocation over IR virtual registers.
//
// 1. Liveness: iterative backward dataflow over the CFG.
// 2. Intervals: [first definition/use, last use] per vreg, widened to
//    cover every program point where the vreg is live-in or live-out,
//    so loop-carried values span the whole loop body.
// 3. Linear scan: intervals sorted by start; expired intervals return
//    their register to the pool; when the pool is empty the interval
//    ending furthest in the future (possibly the new one) spills.
// Values live across a call may only take callee-saved registers,
// because the callee may clobber every caller-saved register.

import { buildCFG, defsOf, usesOf } from './ir.mjs';
import { ALLOCATABLE, ALLOCATABLE_CALLEE_SAVED, isCalleeSaved } from './regs.mjs';

export function computeLiveness(fn) {
  const { blocks } = buildCFG(fn.ir);
  const blockLiveIn = blocks.map(() => new Set());
  const blockLiveOut = blocks.map(() => new Set());
  let changed = true;
  while (changed) {
    changed = false;
    for (let b = blocks.length - 1; b >= 0; b -= 1) {
      const block = blocks[b];
      const liveOut = new Set();
      for (const succ of block.successors) {
        if (succ === undefined || succ === null) continue;
        for (const id of blockLiveIn[succ]) liveOut.add(id);
      }
      const live = new Set(liveOut);
      for (let i = block.end - 1; i >= block.start; i -= 1) {
        for (const id of defsOf(fn.ir[i])) live.delete(id);
        for (const id of usesOf(fn.ir[i])) live.add(id);
      }
      if (!setsEqual(liveOut, blockLiveOut[b]) || !setsEqual(live, blockLiveIn[b])) {
        blockLiveOut[b] = liveOut;
        blockLiveIn[b] = live;
        changed = true;
      }
    }
  }
  // Per-instruction live sets, derived by walking each block backwards
  // from its live-out set.
  const liveIn = fn.ir.map(() => new Set());
  const liveOut = fn.ir.map(() => new Set());
  blocks.forEach((block, b) => {
    const live = new Set(blockLiveOut[b]);
    for (let i = block.end - 1; i >= block.start; i -= 1) {
      liveOut[i] = new Set(live);
      for (const id of defsOf(fn.ir[i])) live.delete(id);
      for (const id of usesOf(fn.ir[i])) live.add(id);
      liveIn[i] = new Set(live);
    }
  });
  return { blocks, blockLiveIn, blockLiveOut, liveIn, liveOut };
}

function setsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

export function buildIntervals(fn, liveness = computeLiveness(fn)) {
  const intervals = new Map();
  const ensure = (id) => {
    let interval = intervals.get(id);
    if (!interval) {
      interval = {
        vreg: id, start: Infinity, end: -Infinity,
        defs: [], uses: [], crossesCall: false,
      };
      intervals.set(id, interval);
    }
    return interval;
  };
  fn.ir.forEach((instr, index) => {
    for (const id of defsOf(instr)) {
      const interval = ensure(id);
      interval.defs.push(index);
      interval.start = Math.min(interval.start, index);
      interval.end = Math.max(interval.end, index);
    }
    for (const id of usesOf(instr)) {
      const interval = ensure(id);
      interval.uses.push(index);
      interval.start = Math.min(interval.start, index);
      interval.end = Math.max(interval.end, index);
    }
    for (const id of liveness.liveIn[index]) {
      const interval = ensure(id);
      interval.start = Math.min(interval.start, index);
      interval.end = Math.max(interval.end, index);
    }
    for (const id of liveness.liveOut[index]) {
      const interval = ensure(id);
      interval.start = Math.min(interval.start, index);
      interval.end = Math.max(interval.end, index);
    }
  });
  const callIndices = [];
  fn.ir.forEach((instr, index) => {
    if (instr.op === 'call') callIndices.push(index);
  });
  for (const interval of intervals.values()) {
    // Live across a call means: defined before it, used after it, and
    // in the live-out set of the call (the call result itself is a
    // definition at the call, not a value crossing it).
    interval.crossesCall = callIndices.some((callIndex) => (
      interval.start < callIndex
      && interval.end > callIndex
      && liveness.liveOut[callIndex].has(interval.vreg)
    ));
    if (interval.start === Infinity) {
      interval.start = 0;
      interval.end = 0;
    }
  }
  return [...intervals.values()].sort((a, b) => a.start - b.start || a.end - b.end || a.vreg - b.vreg);
}

export function intervalsOverlap(a, b) {
  return a.start <= b.end && b.start <= a.end;
}

// Classic Poletto & Sarkar linear scan, with two register pools:
// callee-saved (usable by anything) and the full pool. An interval
// crossing a call draws only from the callee-saved pool.
export function linearScan(intervals, options = {}) {
  const calleePool = options.calleeSaved ?? ALLOCATABLE_CALLEE_SAVED;
  const fullPool = options.registers ?? ALLOCATABLE;
  const assignment = new Map();
  const active = []; // { interval, reg }
  let spillCount = 0;

  const poolFor = (interval) => (interval.crossesCall ? calleePool : fullPool);

  const expireOldIntervals = (current) => {
    for (let i = active.length - 1; i >= 0; i -= 1) {
      if (active[i].interval.end < current.start) {
        active.splice(i, 1);
      }
    }
  };

  const freeRegister = (interval) => {
    const used = new Set(active.map((entry) => entry.reg));
    // Prefer caller-saved registers for short intervals so callee-saved
    // registers stay available for values that cross calls.
    const pool = poolFor(interval);
    const ordered = interval.crossesCall
      ? pool
      : [...pool.filter((reg) => !isCalleeSaved(reg)), ...pool.filter((reg) => isCalleeSaved(reg))];
    for (const reg of ordered) {
      if (!used.has(reg)) return reg;
    }
    return null;
  };

  const spill = (interval) => {
    assignment.set(interval.vreg, { kind: 'spill', slot: spillCount++ });
  };

  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end || a.vreg - b.vreg);
  for (const interval of sorted) {
    expireOldIntervals(interval);
    const reg = freeRegister(interval);
    if (reg !== null) {
      assignment.set(interval.vreg, { kind: 'reg', reg });
      active.push({ interval, reg });
      active.sort((a, b) => a.interval.end - b.interval.end);
      continue;
    }
    // No free register: spill whichever active interval (among those
    // whose register this interval could legally take) ends last,
    // unless the new interval itself ends last.
    const pool = new Set(poolFor(interval));
    let candidate = null;
    for (const entry of active) {
      if (!pool.has(entry.reg)) continue;
      if (!candidate || entry.interval.end > candidate.interval.end) candidate = entry;
    }
    if (candidate && candidate.interval.end > interval.end) {
      const freedReg = candidate.reg;
      active.splice(active.indexOf(candidate), 1);
      spill(candidate.interval);
      assignment.set(interval.vreg, { kind: 'reg', reg: freedReg });
      active.push({ interval, reg: freedReg });
      active.sort((a, b) => a.interval.end - b.interval.end);
    } else {
      spill(interval);
    }
  }
  return { assignment, spillCount };
}

export function allocateFunction(fn, options = {}) {
  const liveness = computeLiveness(fn);
  const intervals = buildIntervals(fn, liveness);
  const { assignment, spillCount } = linearScan(intervals, options);
  // Vregs that never appear (dead definitions still appear as defs, so
  // this is only for completeness) get spill slots rather than nothing.
  let nextSlot = spillCount;
  for (let id = 0; id < fn.vregCount; id += 1) {
    if (!assignment.has(id)) {
      assignment.set(id, { kind: 'spill', slot: nextSlot++ });
    }
  }
  const usedCalleeSaved = [...new Set(
    [...assignment.values()]
      .filter((loc) => loc.kind === 'reg' && isCalleeSaved(loc.reg))
      .map((loc) => loc.reg),
  )].sort();
  const result = {
    assignment,
    intervals,
    liveness,
    spillCount: nextSlot,
    usedCalleeSaved,
    registerCount: [...assignment.values()].filter((loc) => loc.kind === 'reg').length,
  };
  const problems = verifyAllocation(intervals, assignment);
  if (problems.length > 0) {
    throw new Error(`register allocation for ${fn.name} is invalid: ${problems.join('; ')}`);
  }
  return result;
}

// Independent check: overlapping intervals never share a register, and
// call-crossing intervals never sit in a caller-saved register.
export function verifyAllocation(intervals, assignment) {
  const problems = [];
  for (const interval of intervals) {
    const loc = assignment.get(interval.vreg);
    if (!loc) {
      problems.push(`vreg ${interval.vreg} has no location`);
      continue;
    }
    if (loc.kind === 'reg' && interval.crossesCall && !isCalleeSaved(loc.reg)) {
      problems.push(`vreg ${interval.vreg} crosses a call but is in caller-saved ${loc.reg}`);
    }
  }
  for (let i = 0; i < intervals.length; i += 1) {
    for (let j = i + 1; j < intervals.length; j += 1) {
      const a = intervals[i];
      const b = intervals[j];
      if (!intervalsOverlap(a, b)) continue;
      const locA = assignment.get(a.vreg);
      const locB = assignment.get(b.vreg);
      if (locA?.kind === 'reg' && locB?.kind === 'reg' && locA.reg === locB.reg) {
        problems.push(
          `vregs ${a.vreg} [${a.start},${a.end}] and ${b.vreg} [${b.start},${b.end}] both in ${locA.reg}`,
        );
      }
      if (locA?.kind === 'spill' && locB?.kind === 'spill' && locA.slot === locB.slot) {
        problems.push(`vregs ${a.vreg} and ${b.vreg} share spill slot ${locA.slot}`);
      }
    }
  }
  return problems;
}

export function formatAllocation(fn, allocation) {
  const lines = [`allocation for ${fn.name}:`];
  const ids = [...allocation.assignment.keys()].sort((a, b) => a - b);
  for (const id of ids) {
    const loc = allocation.assignment.get(id);
    const hint = fn.vregNames?.get(id);
    const where = loc.kind === 'reg' ? loc.reg : `spill[${loc.slot}]`;
    lines.push(`  %${id}${hint ? `(${hint})` : ''} -> ${where}`);
  }
  return lines.join('\n');
}
