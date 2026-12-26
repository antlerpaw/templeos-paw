import { loadAllModules, RUN10_MODULES } from "./registry.mjs";
import { runScenarios, validateScenarios } from "./harness.mjs";
import { ALL_SCENARIOS } from "./scenarios.mjs";
import { buildReport, reportToMarkdown } from "./report.mjs";
export * from "./registry.mjs";
export * from "./harness.mjs";
export * from "./scenarios.mjs";
export * from "./report.mjs";
export const RUN10E2E_VERSION = "run10-1.0.0";
export async function runRun10E2E(options = {}) {
  const moduleNames = options.modules || RUN10_MODULES;
  const scenarios = validateScenarios(options.scenarios || ALL_SCENARIOS);
  const registry = await loadAllModules(moduleNames);
  const summary = await runScenarios(registry, scenarios);
  const report = buildReport(registry, summary, options);
  return { registry, summary, report, markdown: reportToMarkdown(report) };
}
export async function runRun10E2EOnce() {
  const result = await runRun10E2E();
  return result.report;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const { report, markdown } = await runRun10E2E();
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(markdown);
  }
  if (!report.totals.ok) process.exitCode = 1;
}
