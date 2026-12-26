import { MODULE_DESCRIPTIONS, registrySummary } from "./registry.mjs";
import { roundTo } from "./harness.mjs";
export function buildReport(registry, summary, options = {}) {
  return {
    run: "templeos-paw run10 e2e",
    generatedAt: options.generatedAt || new Date().toISOString(),
    modules: registrySummary(registry),
    availableModules: [...registry.available],
    missingModules: [...registry.missing],
    totalExports: registry.totalExports,
    scenarios: summary.results,
    totals: {
      total: summary.total,
      passed: summary.passed,
      skipped: summary.skipped,
      failed: summary.failed,
      ok: summary.ok,
      totalDurationMs: summary.totalDurationMs,
    },
  };
}
export function reportToMarkdown(report) {
  const lines = [];
  lines.push("# TempleOS-paw run10 e2e report");
  lines.push("");
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push("");
  lines.push("## Modules");
  lines.push("");
  lines.push("| module | status | exports | description |");
  lines.push("| --- | --- | ---: | --- |");
  for (const entry of report.modules) {
    const status = entry.ok ? "available" : "missing";
    const description = MODULE_DESCRIPTIONS[entry.name] || entry.description || "";
    lines.push(`| ${entry.name} | ${status} | ${entry.exportCount} | ${description} |`);
  }
  lines.push("");
  if (report.missingModules.length > 0) {
    lines.push("## Missing modules (skipped, not fatal)");
    lines.push("");
    for (const entry of report.modules.filter((item) => !item.ok)) {
      lines.push(`- ${entry.name}: ${entry.error || "unavailable"}`);
    }
    lines.push("");
  }
  lines.push("## Scenarios");
  lines.push("");
  lines.push("| scenario | status | requires | ms | digest |");
  lines.push("| --- | --- | --- | ---: | --- |");
  for (const result of report.scenarios) {
    const digest = result.digest ? result.digest.slice(0, 12) : "-";
    lines.push(
      `| ${result.id} | ${result.status} | ${result.requires.join(", ")} | ${result.durationMs} | ${digest} |`,
    );
  }
  lines.push("");
  const skipped = report.scenarios.filter((result) => result.status === "skipped");
  if (skipped.length > 0) {
    lines.push("## Skipped scenarios");
    lines.push("");
    for (const result of skipped) {
      lines.push(`- ${result.id}: ${result.reason || "skipped"}`);
    }
    lines.push("");
  }
  const failed = report.scenarios.filter((result) => result.status === "failed");
  if (failed.length > 0) {
    lines.push("## Failed scenarios");
    lines.push("");
    for (const result of failed) {
      lines.push(`- ${result.id}: ${result.reason || "failed"}`);
    }
    lines.push("");
  }
  lines.push("## Totals");
  lines.push("");
  lines.push(`- scenarios: ${report.totals.total}`);
  lines.push(`- passed: ${report.totals.passed}`);
  lines.push(`- skipped: ${report.totals.skipped}`);
  lines.push(`- failed: ${report.totals.failed}`);
  lines.push(`- total exports across available modules: ${report.totalExports}`);
  lines.push(`- total scenario time: ${report.totals.totalDurationMs} ms`);
  lines.push("");
  return lines.join("\n");
}
export function reportToJson(report) {
  return JSON.stringify(report, null, 2);
}
export function coverageByModule(report) {
  const coverage = {};
  for (const entry of report.modules) {
    coverage[entry.name] = {
      available: entry.ok,
      exportCount: entry.exportCount,
      scenariosRequiring: 0,
      scenariosPassed: 0,
      scenariosSkipped: 0,
    };
  }
  for (const result of report.scenarios) {
    for (const name of result.requires) {
      if (!coverage[name]) continue;
      coverage[name].scenariosRequiring += 1;
      if (result.status === "passed") coverage[name].scenariosPassed += 1;
      if (result.status === "skipped") coverage[name].scenariosSkipped += 1;
    }
  }
  return coverage;
}
export function passRate(report) {
  const runnable = report.totals.passed + report.totals.failed;
  if (runnable === 0) return 0;
  return roundTo(report.totals.passed / runnable, 4);
}
export function slowestScenarios(report, limit = 3) {
  return [...report.scenarios]
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, limit)
    .map((result) => ({ id: result.id, durationMs: result.durationMs, status: result.status }));
}
