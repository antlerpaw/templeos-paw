// Profiler for the mini-VM: exact per-opcode counters plus periodic
// sampling of (function, pc) to find hot spots without recording every step
// into a map keyed by pc. Also a small phase timer for the raycaster.

import { opCategory } from './opcodes.mjs';

export class Profiler {
  constructor(options = {}) {
    this.sampleEvery = options.sampleEvery || 64;
    this.reset();
  }

  reset() {
    this.total = 0;
    this.opcodeCounts = new Map();
    this.functionCounts = new Map();
    this.samples = new Map();
    this.sampleCount = 0;
    this.sinceSample = 0;
    return this;
  }

  record(op, functionName, pc) {
    this.total++;
    this.opcodeCounts.set(op, (this.opcodeCounts.get(op) || 0) + 1);
    if (functionName) {
      this.functionCounts.set(
        functionName,
        (this.functionCounts.get(functionName) || 0) + 1,
      );
    }
    this.sinceSample++;
    if (this.sinceSample >= this.sampleEvery) {
      this.sinceSample = 0;
      this.sampleCount++;
      const key = `${functionName || '?'}:${pc}`;
      const existing = this.samples.get(key);
      if (existing) {
        existing.samples++;
        existing.op = op;
      } else {
        this.samples.set(key, {
          functionName: functionName || '?',
          pc,
          op,
          samples: 1,
        });
      }
    }
  }

  opcodeReport(limit = 20) {
    const rows = [];
    for (const [op, count] of this.opcodeCounts) {
      rows.push({
        op,
        category: opCategory(op),
        count,
        percent: this.total ? (count / this.total) * 100 : 0,
      });
    }
    rows.sort((a, b) => b.count - a.count);
    return limit > 0 ? rows.slice(0, limit) : rows;
  }

  categoryReport() {
    const byCategory = new Map();
    for (const [op, count] of this.opcodeCounts) {
      const category = opCategory(op);
      byCategory.set(category, (byCategory.get(category) || 0) + count);
    }
    const rows = [];
    for (const [category, count] of byCategory) {
      rows.push({
        category,
        count,
        percent: this.total ? (count / this.total) * 100 : 0,
      });
    }
    rows.sort((a, b) => b.count - a.count);
    return rows;
  }

  functionReport() {
    const rows = [];
    for (const [name, count] of this.functionCounts) {
      rows.push({
        name,
        count,
        percent: this.total ? (count / this.total) * 100 : 0,
      });
    }
    rows.sort((a, b) => b.count - a.count);
    return rows;
  }

  hotSpots(limit = 10) {
    const rows = [...this.samples.values()].map((sample) => ({
      functionName: sample.functionName,
      pc: sample.pc,
      op: sample.op,
      samples: sample.samples,
      percent: this.sampleCount ? (sample.samples / this.sampleCount) * 100 : 0,
      estimatedExecutions: sample.samples * this.sampleEvery,
    }));
    rows.sort((a, b) => b.samples - a.samples);
    return limit > 0 ? rows.slice(0, limit) : rows;
  }

  merge(other) {
    this.total += other.total;
    for (const [op, count] of other.opcodeCounts) {
      this.opcodeCounts.set(op, (this.opcodeCounts.get(op) || 0) + count);
    }
    for (const [name, count] of other.functionCounts) {
      this.functionCounts.set(name, (this.functionCounts.get(name) || 0) + count);
    }
    for (const [key, sample] of other.samples) {
      const existing = this.samples.get(key);
      if (existing) {
        existing.samples += sample.samples;
      } else {
        this.samples.set(key, { ...sample });
      }
    }
    this.sampleCount += other.sampleCount;
    return this;
  }

  clone() {
    const copy = new Profiler({ sampleEvery: this.sampleEvery });
    copy.merge(this);
    return copy;
  }

  report(limit = 15) {
    return {
      totalInstructions: this.total,
      sampleEvery: this.sampleEvery,
      samples: this.sampleCount,
      opcodes: this.opcodeReport(limit),
      categories: this.categoryReport(),
      functions: this.functionReport(),
      hotSpots: this.hotSpots(10),
    };
  }

  format(limit = 15) {
    const lines = [];
    lines.push(
      `profile: ${this.total} instructions, ${this.sampleCount} samples ` +
      `(every ${this.sampleEvery})`,
    );
    lines.push('opcodes:');
    for (const row of this.opcodeReport(limit)) {
      lines.push(
        `  ${row.op.padEnd(28)} ${String(row.count).padStart(10)} ` +
        `${row.percent.toFixed(2).padStart(6)}%  ${row.category}`,
      );
    }
    lines.push('categories:');
    for (const row of this.categoryReport()) {
      lines.push(
        `  ${row.category.padEnd(28)} ${String(row.count).padStart(10)} ` +
        `${row.percent.toFixed(2).padStart(6)}%`,
      );
    }
    lines.push('functions:');
    for (const row of this.functionReport()) {
      lines.push(
        `  ${row.name.padEnd(28)} ${String(row.count).padStart(10)} ` +
        `${row.percent.toFixed(2).padStart(6)}%`,
      );
    }
    lines.push('hot spots (sampled):');
    for (const row of this.hotSpots(10)) {
      lines.push(
        `  ${row.functionName}:${row.pc} ${row.op} ` +
        `${row.samples} samples (${row.percent.toFixed(2)}%)`,
      );
    }
    return lines.join('\n');
  }

  toJSON() {
    return this.report(0);
  }
}

export function compareProfiles(before, after) {
  const beforeOps = new Map(before.opcodeReport(0).map((row) => [row.op, row.count]));
  const afterOps = new Map(after.opcodeReport(0).map((row) => [row.op, row.count]));
  const names = new Set([...beforeOps.keys(), ...afterOps.keys()]);
  const rows = [];
  for (const op of names) {
    const b = beforeOps.get(op) || 0;
    const a = afterOps.get(op) || 0;
    rows.push({
      op,
      before: b,
      after: a,
      delta: a - b,
      ratio: b ? a / b : (a ? Infinity : 1),
    });
  }
  rows.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  return {
    totalBefore: before.total,
    totalAfter: after.total,
    instructionRatio: before.total ? after.total / before.total : 1,
    instructionsSaved: before.total - after.total,
    perOpcode: rows,
  };
}

export function formatProfileComparison(comparison) {
  const lines = [];
  lines.push(
    `instructions: ${comparison.totalBefore} -> ${comparison.totalAfter} ` +
    `(${comparison.instructionsSaved} saved, ratio ${comparison.instructionRatio.toFixed(3)})`,
  );
  for (const row of comparison.perOpcode.slice(0, 20)) {
    const sign = row.delta > 0 ? '+' : '';
    lines.push(
      `  ${row.op.padEnd(28)} ${String(row.before).padStart(10)} -> ` +
      `${String(row.after).padStart(10)}  (${sign}${row.delta})`,
    );
  }
  return lines.join('\n');
}

// Accumulates wall time per named phase (raycaster walls/floor/sprites,
// VM compile/run, ...). Uses performance.now when available.
export class PhaseTimer {
  constructor(nowFn = null) {
    this.now = nowFn || (() => performance.now());
    this.phases = new Map();
    this.current = null;
    this.startedAt = 0;
  }

  begin(phase) {
    if (this.current !== null) {
      this.end();
    }
    this.current = phase;
    this.startedAt = this.now();
    return this;
  }

  end() {
    if (this.current === null) {
      return this;
    }
    const elapsed = this.now() - this.startedAt;
    const entry = this.phases.get(this.current) || { totalMs: 0, calls: 0, maxMs: 0 };
    entry.totalMs += elapsed;
    entry.calls++;
    entry.maxMs = Math.max(entry.maxMs, elapsed);
    this.phases.set(this.current, entry);
    this.current = null;
    return this;
  }

  measure(phase, fn) {
    this.begin(phase);
    try {
      return fn();
    } finally {
      this.end();
    }
  }

  reset() {
    this.phases.clear();
    this.current = null;
    return this;
  }

  totalMs() {
    let total = 0;
    for (const entry of this.phases.values()) {
      total += entry.totalMs;
    }
    return total;
  }

  report() {
    const total = this.totalMs();
    const rows = [];
    for (const [phase, entry] of this.phases) {
      rows.push({
        phase,
        totalMs: entry.totalMs,
        calls: entry.calls,
        meanMs: entry.calls ? entry.totalMs / entry.calls : 0,
        maxMs: entry.maxMs,
        percent: total ? (entry.totalMs / total) * 100 : 0,
      });
    }
    rows.sort((a, b) => b.totalMs - a.totalMs);
    return { totalMs: total, phases: rows };
  }

  format() {
    const report = this.report();
    const lines = [`phases total ${report.totalMs.toFixed(3)} ms`];
    for (const row of report.phases) {
      lines.push(
        `  ${row.phase.padEnd(20)} ${row.totalMs.toFixed(3).padStart(10)} ms ` +
        `${row.percent.toFixed(1).padStart(5)}%  calls=${row.calls} ` +
        `mean=${row.meanMs.toFixed(3)} max=${row.maxMs.toFixed(3)}`,
      );
    }
    return lines.join('\n');
  }
}

export function profileRun(makeVM, runFn, options = {}) {
  const profiler = new Profiler(options);
  const vm = makeVM(profiler);
  const started = performance.now();
  const value = runFn(vm);
  const elapsedMs = performance.now() - started;
  return {
    value,
    vm,
    profiler,
    elapsedMs,
    report: profiler.report(),
    instructionsPerSecond: elapsedMs > 0 ? profiler.total / (elapsedMs / 1000) : Infinity,
  };
}
