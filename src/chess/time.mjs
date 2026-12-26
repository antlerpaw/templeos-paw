// Time management: turn UCI-style limits (clock, increment, moves to go,
// fixed movetime, depth, nodes, infinite) into soft/hard budgets for
// iterative deepening.
//
//   soft limit: do not *start* a new iteration past this point
//   hard limit: abort the current iteration immediately
//
// The allocation aims to spend roughly remaining/movestogo plus most of
// the increment, never risks flagging (a reserve is kept back), and lets
// the hard limit stretch when a search is clearly in trouble — the caller
// (Searcher) may extend the soft limit if the best move keeps changing.

export const DEFAULT_MOVE_OVERHEAD_MS = 30;

export class TimeManager {
  constructor(options = {}) {
    this.moveOverhead = options.moveOverhead ?? DEFAULT_MOVE_OVERHEAD_MS;
    this.softMs = Infinity;
    this.hardMs = Infinity;
    this.maxDepth = options.depth ?? 64;
    this.maxNodes = options.nodes ?? Infinity;
    this.infinite = Boolean(options.infinite);
    this.startTime = 0;
    this.deadlineSoft = Infinity;
    this.deadlineHard = Infinity;
  }

  // options: {wtime, btime, winc, binc, movestogo, movetime, depth,
  //           nodes, infinite, moveOverhead} — times in milliseconds.
  static allocate(turn, options = {}) {
    const tm = new TimeManager(options);
    if (tm.infinite) return tm;
    if (options.movetime != null) {
      const budget = Math.max(1, options.movetime - tm.moveOverhead);
      tm.softMs = budget;
      tm.hardMs = budget;
      return tm;
    }
    const remaining = turn === 0 ? options.wtime : options.btime;
    if (remaining == null) {
      // No clock given: depth/nodes limits (or a sane default cap) rule.
      if (options.depth == null && options.nodes == null) {
        tm.softMs = 1000;
        tm.hardMs = 3000;
      }
      return tm;
    }
    const increment = (turn === 0 ? options.winc : options.binc) || 0;
    const usable = Math.max(1, remaining - tm.moveOverhead);
    const movesToGo = options.movestogo && options.movestogo > 0
      ? options.movestogo
      : 30;
    // Base slice of the clock plus most of the increment we will get back.
    let soft = usable / movesToGo + increment * 0.8;
    // In sudden-death with little time, be more frugal as the clock drops.
    if (!options.movestogo && remaining < 30000) {
      soft = Math.min(soft, usable / 20 + increment * 0.5);
    }
    // Never plan to spend more than 40% of the remaining clock on one move,
    // and keep a hard ceiling that still leaves a flag reserve.
    soft = Math.min(soft, usable * 0.4);
    soft = Math.max(soft, Math.min(50, usable));
    const hard = Math.min(usable * 0.6, Math.max(soft * 4, soft + increment));
    tm.softMs = Math.round(soft);
    tm.hardMs = Math.round(Math.max(hard, soft));
    return tm;
  }

  start(now = performance.now()) {
    this.startTime = now;
    this.deadlineSoft = this.softMs === Infinity ? Infinity : now + this.softMs;
    this.deadlineHard = this.hardMs === Infinity ? Infinity : now + this.hardMs;
    return this;
  }

  elapsed(now = performance.now()) {
    return now - this.startTime;
  }
  // Should a new iterative-deepening iteration be started?
  shouldStartIteration(depth, now = performance.now()) {
    if (depth > this.maxDepth) return false;
    if (depth <= 1) return true;
    return now < this.deadlineSoft;
  }
  // Must the running search abort right now?
  hardStop(now = performance.now()) {
    return now >= this.deadlineHard;
  }
  nodeLimitReached(nodes) {
    return nodes >= this.maxNodes;
  }
  // Extend/shrink the soft deadline by a factor (best-move instability).
  scaleSoft(factor, now = performance.now()) {
    if (this.deadlineSoft === Infinity) return;
    const remainingSoft = Math.max(0, this.deadlineSoft - now);
    this.deadlineSoft = Math.min(
      this.deadlineHard,
      now + remainingSoft * factor,
    );
  }
}
