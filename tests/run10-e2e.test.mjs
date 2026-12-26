import test from "node:test";
import assert from "node:assert/strict";
import {
  ALL_SCENARIOS,
  RUN10_MODULES,
  canonicalStringify,
  coverageByModule,
  digestOf,
  loadAllModules,
  passRate,
  reportToMarkdown,
  runRun10E2E,
  runScenario,
  scenarioById,
  scenariosRequiring,
  validateScenarios,
} from "../src/run10e2e/index.mjs";
let cached = null;
async function e2e() {
  if (!cached) cached = await runRun10E2E();
  return cached;
}
test("registry lists all eight run10 modules", () => {
  assert.deepEqual([...RUN10_MODULES], [
    "daw2", "browser2", "physics3", "ml2", "db3", "net3", "platformer", "security2",
  ]);
});
test("scenarios are valid and uniquely identified", () => {
  validateScenarios(ALL_SCENARIOS);
  assert.ok(ALL_SCENARIOS.length >= 10);
  assert.equal(new Set(ALL_SCENARIOS.map((s) => s.id)).size, ALL_SCENARIOS.length);
});
test("every module is required by at least one scenario", () => {
  for (const name of RUN10_MODULES) {
    assert.ok(scenariosRequiring(name).length >= 1, name);
  }
});
test("dynamic loading never crashes on a missing module", async () => {
  const registry = await loadAllModules();
  assert.equal(registry.entries.length, 8);
  for (const entry of registry.entries) {
    if (entry.ok) assert.ok(entry.exportCount > 0, entry.name);
    else assert.ok(typeof entry.error === "string" && entry.error.length > 0, entry.name);
  }
});
test("at least seven of eight modules are available", async () => {
  const { registry } = await e2e();
  assert.ok(registry.available.length >= 7, registry.available.join(","));
});
test("e2e run has zero failures", async () => {
  const { report } = await e2e();
  assert.equal(report.totals.failed, 0, JSON.stringify(report.scenarios.filter((s) => s.status === "failed")));
  assert.equal(report.totals.ok, true);
});
test("at least ten scenarios pass", async () => {
  const { report } = await e2e();
  assert.ok(report.totals.passed >= 10, `passed=${report.totals.passed}`);
});
test("skipped scenarios always carry a reason", async () => {
  const { report } = await e2e();
  for (const result of report.scenarios.filter((s) => s.status === "skipped")) {
    assert.ok(result.reason && result.reason.length > 0, result.id);
  }
});
test("passed scenarios carry digests and metrics", async () => {
  const { report } = await e2e();
  for (const result of report.scenarios.filter((s) => s.status === "passed")) {
    assert.match(result.digest, /^[0-9a-f]{64}$/, result.id);
    assert.ok(Object.keys(result.metrics).length > 0, result.id);
  }
});
test("daw-midi-hash-db-net scenario passes when its modules exist", async () => {
  const { registry, report } = await e2e();
  const result = report.scenarios.find((s) => s.id === "daw-midi-hash-db-net");
  if (["daw2", "security2", "db3", "net3"].every((n) => registry.available.includes(n))) {
    assert.equal(result.status, "passed");
    assert.ok(result.metrics.midiBytes > 14);
  } else {
    assert.equal(result.status, "skipped");
  }
});
test("browser2 scenario is skipped with report or passes, never crashes", async () => {
  const { registry } = await e2e();
  const result = await runScenario(registry, scenarioById("browser2-script-bridge"));
  assert.ok(["passed", "skipped"].includes(result.status), result.status);
  if (!registry.available.includes("browser2")) {
    assert.equal(result.status, "skipped");
    assert.deepEqual(result.missing, ["browser2"]);
  }
});
test("canonical stringify is key-order independent", () => {
  assert.equal(canonicalStringify({ b: 1, a: [2, 3] }), canonicalStringify({ a: [2, 3], b: 1 }));
});
test("digestOf is deterministic without security module", () => {
  assert.equal(digestOf({ x: 1 }), digestOf({ x: 1 }));
  assert.notEqual(digestOf({ x: 1 }), digestOf({ x: 2 }));
});
test("markdown report mentions totals and every scenario", async () => {
  const { report } = await e2e();
  const markdown = reportToMarkdown(report);
  assert.match(markdown, /## Totals/);
  for (const result of report.scenarios) assert.ok(markdown.includes(result.id), result.id);
});
test("coverage and pass rate are consistent", async () => {
  const { report } = await e2e();
  const coverage = coverageByModule(report);
  assert.deepEqual(Object.keys(coverage).sort(), [...RUN10_MODULES].sort());
  assert.equal(passRate(report), 1);
});
test("full pipeline digest scenario passes or skips cleanly", async () => {
  const { report } = await e2e();
  const result = report.scenarios.find((s) => s.id === "full-pipeline-digest");
  assert.ok(["passed", "skipped"].includes(result.status));
  if (result.status === "passed") assert.equal(result.metrics.netSelfCheck, true);
});
