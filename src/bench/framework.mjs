import {
  summarize, regressionCheck, formatMs, formatOpsPerSecond,
  formatDeltaPct, checksumValue, bootstrapMedianCI,
} from "./stats.mjs";

const now = () => performance.now();

export class BenchError extends Error {
  constructor(message, benchName, cause) {
    super(message);
    this.name = "BenchError";
    this.benchName = benchName;
    if (cause !== undefined) this.cause = cause;
  }
}

function validateBenchDef(def) {
  if (!def || typeof def !== "object") throw new TypeError("benchmark definition must be an object");
  if (typeof def.name !== "string" || def.name.length === 0) {
    throw new TypeError("benchmark needs a non-empty name");
  }
  if (typeof def.fn !== "function") throw new TypeError(`benchmark ${def.name} needs an fn`);
  if (def.setup !== undefined && typeof def.setup !== "function") {
    throw new TypeError(`benchmark ${def.name}: setup must be a function`);
  }
  if (def.teardown !== undefined && typeof def.teardown !== "function") {
    throw new TypeError(`benchmark ${def.name}: teardown must be a function`);
  }
  return def;
}

export async function measure(def, options = {}) {
  validateBenchDef(def);
  const warmupIterations = options.warmupIterations ?? def.warmupIterations ?? 3;
  const warmupMs = options.warmupMs ?? def.warmupMs ?? 50;
  const sampleCount = options.samples ?? def.samples ?? 15;
  const minBatchMs = options.minBatchMs ?? def.minBatchMs ?? 20;
  const maxBatch = options.maxBatch ?? def.maxBatch ?? 1 << 20;
  const fixedIterations = options.iterations ?? def.iterations ?? null;
  let sink = 0;
  let calls = 0;

  const runOnce = async (ctx) => {
    const value = await def.fn(ctx);
    calls++;
    sink = checksumValue(value, sink);
    return value;
  };

  const ctx = def.setup ? await def.setup() : undefined;
  try {
    const warmupStart = now();
    let warmed = 0;
    while (warmed < warmupIterations || now() - warmupStart < warmupMs) {
      await runOnce(ctx);
      warmed++;
      if (warmed >= 10000) break;
    }

    let batch = fixedIterations ?? 1;
    if (fixedIterations === null) {
      for (;;) {
        const start = now();
        for (let i = 0; i < batch; i++) await runOnce(ctx);
        const elapsed = now() - start;
        if (elapsed >= minBatchMs || batch >= maxBatch) break;
        const scale = elapsed > 0 ? Math.ceil(minBatchMs / elapsed) : 10;
        batch = Math.min(maxBatch, batch * Math.max(2, Math.min(scale, 100)));
      }
    }

    const samples = [];
    const checksums = [];
    for (let s = 0; s < sampleCount; s++) {
      let sampleSink = 0;
      const start = now();
      for (let i = 0; i < batch; i++) {
        const value = await runOnce(ctx);
        sampleSink = checksumValue(value, sampleSink);
      }
      const elapsed = now() - start;
      samples.push(elapsed / batch);
      checksums.push(sampleSink >>> 0);
    }

    const summary = summarize(samples);
    const deterministic = checksums.every((c) => c === checksums[0]);
    return {
      name: def.name,
      group: def.group ?? "default",
      description: def.description ?? "",
      samples,
      batchSize: batch,
      calls,
      sink: sink >>> 0,
      deterministic,
      summary,
      medianMs: summary.median,
      opsPerSecond: summary.median > 0 ? 1000 / summary.median : Infinity,
      ci: options.confidenceInterval === false
        ? null
        : bootstrapMedianCI(samples, { seed: options.seed ?? 1234 }),
      error: null,
    };
  } finally {
    if (def.teardown) await def.teardown(ctx);
  }
}

export class BenchSuite {
  constructor(name = "templeos-paw benchmarks") {
    this.name = name;
    this.benchmarks = [];
    this._groupStack = [];
  }

  add(name, fn, options = {}) {
    const def = validateBenchDef({
      name,
      fn,
      group: options.group ?? this._groupStack[this._groupStack.length - 1] ?? "default",
      description: options.description,
      setup: options.setup,
      teardown: options.teardown,
      iterations: options.iterations,
      samples: options.samples,
      warmupIterations: options.warmupIterations,
      warmupMs: options.warmupMs,
      minBatchMs: options.minBatchMs,
    });
    if (this.benchmarks.some((b) => b.name === name)) {
      throw new BenchError(`duplicate benchmark name: ${name}`, name);
    }
    this.benchmarks.push(def);
    return this;
  }

  addDef(def) {
    validateBenchDef(def);
    return this.add(def.name, def.fn, def);
  }

  group(name, register) {
    this._groupStack.push(name);
    try {
      register(this);
    } finally {
      this._groupStack.pop();
    }
    return this;
  }

  select(options = {}) {
    let defs = this.benchmarks;
    if (options.group) defs = defs.filter((d) => d.group === options.group);
    if (options.groups) defs = defs.filter((d) => options.groups.includes(d.group));
    if (options.pattern) {
      const re = options.pattern instanceof RegExp ? options.pattern : new RegExp(options.pattern);
      defs = defs.filter((d) => re.test(d.name));
    }
    if (options.only) defs = defs.filter((d) => options.only.includes(d.name));
    if (options.exclude) defs = defs.filter((d) => !options.exclude.includes(d.name));
    return defs;
  }

  async run(options = {}) {
    const defs = this.select(options);
    const results = [];
    const startedAt = new Date().toISOString();
    const suiteStart = now();
    for (const def of defs) {
      if (options.onStart) options.onStart(def);
      try {
        const result = await measure(def, options);
        results.push(result);
        if (options.onResult) options.onResult(result);
      } catch (err) {
        const failed = {
          name: def.name,
          group: def.group ?? "default",
          description: def.description ?? "",
          samples: [],
          batchSize: 0,
          calls: 0,
          sink: 0,
          deterministic: false,
          summary: null,
          medianMs: null,
          opsPerSecond: null,
          ci: null,
          error: { name: err?.name ?? "Error", message: String(err?.message ?? err) },
        };
        results.push(failed);
        if (options.onResult) options.onResult(failed);
        if (options.bail) break;
      }
    }
    return {
      suite: this.name,
      startedAt,
      durationMs: now() - suiteStart,
      environment: environmentInfo(),
      results,
      failures: results.filter((r) => r.error).length,
    };
  }
}

export function environmentInfo() {
  const info = { runtime: "unknown", platform: "unknown", arch: "unknown" };
  if (typeof process !== "undefined") {
    info.runtime = `node ${process.version}`;
    info.platform = process.platform;
    info.arch = process.arch;
    if (typeof process.cpuUsage === "function") info.pid = process.pid;
  }
  if (typeof navigator !== "undefined" && navigator.userAgent) {
    info.userAgent = navigator.userAgent;
  }
  return info;
}

export function toBaseline(report) {
  const entries = {};
  for (const r of report.results) {
    if (r.error || !r.summary) continue;
    entries[r.name] = {
      group: r.group,
      medianMs: r.summary.median,
      p95Ms: r.summary.p95,
      meanMs: r.summary.mean,
      minMs: r.summary.min,
      samples: r.summary.count,
      batchSize: r.batchSize,
    };
  }
  return {
    kind: "templeos-paw-bench-baseline",
    version: 1,
    suite: report.suite,
    createdAt: new Date().toISOString(),
    environment: report.environment,
    entries,
  };
}

export function parseBaseline(json) {
  const data = typeof json === "string" ? JSON.parse(json) : json;
  if (!data || data.kind !== "templeos-paw-bench-baseline") {
    throw new BenchError("not a templeos-paw bench baseline", null);
  }
  if (!data.entries || typeof data.entries !== "object") {
    throw new BenchError("baseline has no entries object", null);
  }
  return data;
}

export function compareToBaseline(report, baseline, options = {}) {
  const thresholdPct = options.thresholdPct ?? 10;
  const rows = [];
  const seen = new Set();
  for (const r of report.results) {
    seen.add(r.name);
    const base = baseline.entries[r.name];
    if (r.error) {
      rows.push({ name: r.name, status: "error", error: r.error, medianDeltaPct: null, p95DeltaPct: null });
      continue;
    }
    if (!base) {
      rows.push({
        name: r.name, status: "new", medianMs: r.summary.median,
        medianDeltaPct: null, p95DeltaPct: null,
      });
      continue;
    }
    const check = regressionCheck(
      r.summary,
      { median: base.medianMs, p95: base.p95Ms },
      { thresholdPct, p95ThresholdPct: options.p95ThresholdPct },
    );
    rows.push({
      name: r.name,
      status: check.status,
      medianMs: r.summary.median,
      baselineMedianMs: base.medianMs,
      medianDeltaPct: check.medianDeltaPct,
      p95DeltaPct: check.p95DeltaPct,
    });
  }
  for (const name of Object.keys(baseline.entries)) {
    if (!seen.has(name)) rows.push({ name, status: "missing", medianDeltaPct: null, p95DeltaPct: null });
  }
  const regressions = rows.filter((r) => r.status === "regression");
  return {
    thresholdPct,
    rows,
    regressions,
    improvements: rows.filter((r) => r.status === "improvement"),
    ok: regressions.length === 0 && rows.every((r) => r.status !== "error"),
  };
}

export function renderTextTable(report, comparison = null) {
  const deltaByName = new Map();
  if (comparison) {
    for (const row of comparison.rows) deltaByName.set(row.name, row);
  }
  const lines = [];
  lines.push(`# ${report.suite}`);
  lines.push(`started ${report.startedAt}  duration ${formatMs(report.durationMs)}  ${report.environment.runtime} ${report.environment.platform}/${report.environment.arch}`);
  lines.push("");
  const header = ["benchmark", "median", "p95", "min", "ops/s", "batch"];
  if (comparison) header.push("vs base", "status");
  const rows = report.results.map((r) => {
    if (r.error) {
      const row = [r.name, "ERROR", r.error.message.slice(0, 44), "", "", ""];
      if (comparison) row.push("", "error");
      return row;
    }
    const row = [
      r.name,
      formatMs(r.summary.median),
      formatMs(r.summary.p95),
      formatMs(r.summary.min),
      formatOpsPerSecond(r.summary.median),
      String(r.batchSize),
    ];
    if (comparison) {
      const cmp = deltaByName.get(r.name);
      row.push(cmp && cmp.medianDeltaPct !== null ? formatDeltaPct(cmp.medianDeltaPct) : "-");
      row.push(cmp ? cmp.status : "-");
    }
    return row;
  });
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const renderRow = (cells) => cells.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join("  ");
  lines.push(renderRow(header));
  lines.push(widths.map((w) => "-".repeat(w)).join("  "));
  let lastGroup = null;
  report.results.forEach((r, i) => {
    if (r.group !== lastGroup) {
      lines.push(`[${r.group}]`);
      lastGroup = r.group;
    }
    lines.push(renderRow(rows[i]));
  });
  if (report.failures > 0) lines.push("", `${report.failures} benchmark(s) failed`);
  if (comparison) {
    lines.push("");
    lines.push(comparison.ok
      ? `no regressions beyond ${comparison.thresholdPct}% threshold (median; p95 at 2x)`
      : `${comparison.regressions.length} regression(s) beyond ${comparison.thresholdPct}% threshold (median; p95 at 2x)`);
  }
  return lines.join("\n");
}

export function renderMarkdown(report, comparison = null) {
  const deltaByName = new Map();
  if (comparison) {
    for (const row of comparison.rows) deltaByName.set(row.name, row);
  }
  const lines = [];
  lines.push(`## ${report.suite}`);
  lines.push("");
  lines.push(`- started: ${report.startedAt}`);
  lines.push(`- duration: ${formatMs(report.durationMs)}`);
  lines.push(`- environment: ${report.environment.runtime}, ${report.environment.platform}/${report.environment.arch}`);
  lines.push("");
  const cols = ["benchmark", "group", "median", "p95", "min", "max", "ops/s", "samples x batch"];
  if (comparison) cols.push("vs baseline", "status");
  lines.push(`| ${cols.join(" | ")} |`);
  lines.push(`| ${cols.map(() => "---").join(" | ")} |`);
  for (const r of report.results) {
    if (r.error) {
      const cells = [r.name, r.group, `ERROR: ${r.error.message}`, "", "", "", "", ""];
      if (comparison) cells.push("", "error");
      lines.push(`| ${cells.join(" | ")} |`);
      continue;
    }
    const cells = [
      r.name,
      r.group,
      formatMs(r.summary.median),
      formatMs(r.summary.p95),
      formatMs(r.summary.min),
      formatMs(r.summary.max),
      formatOpsPerSecond(r.summary.median),
      `${r.summary.count} x ${r.batchSize}`,
    ];
    if (comparison) {
      const cmp = deltaByName.get(r.name);
      cells.push(cmp && cmp.medianDeltaPct !== null ? formatDeltaPct(cmp.medianDeltaPct) : "-");
      cells.push(cmp ? cmp.status : "-");
    }
    lines.push(`| ${cells.join(" | ")} |`);
  }
  if (comparison) {
    lines.push("");
    lines.push(comparison.ok
      ? `No regressions beyond the ${comparison.thresholdPct}% threshold (median; p95 at 2x).`
      : `**${comparison.regressions.length} regression(s)** beyond the ${comparison.thresholdPct}% threshold (median; p95 at 2x): ${comparison.regressions.map((r) => r.name).join(", ")}`);
  }
  return lines.join("\n");
}

export function toJsonReport(report, comparison = null) {
  return JSON.stringify({
    kind: "templeos-paw-bench-report",
    version: 1,
    suite: report.suite,
    startedAt: report.startedAt,
    durationMs: report.durationMs,
    environment: report.environment,
    failures: report.failures,
    results: report.results.map((r) => ({
      name: r.name,
      group: r.group,
      description: r.description,
      error: r.error,
      batchSize: r.batchSize,
      calls: r.calls,
      sink: r.sink,
      deterministic: r.deterministic,
      samplesMs: r.samples,
      summary: r.summary,
      medianCI: r.ci,
    })),
    comparison: comparison
      ? { thresholdPct: comparison.thresholdPct, ok: comparison.ok, rows: comparison.rows }
      : null,
  }, null, 2);
}

export function fastestByGroup(report) {
  const best = new Map();
  for (const r of report.results) {
    if (r.error) continue;
    const prev = best.get(r.group);
    if (!prev || r.summary.median < prev.summary.median) best.set(r.group, r);
  }
  return [...best.values()];
}

export function slowest(report, count = 5) {
  return report.results
    .filter((r) => !r.error)
    .slice()
    .sort((a, b) => b.summary.median - a.summary.median)
    .slice(0, count);
}
