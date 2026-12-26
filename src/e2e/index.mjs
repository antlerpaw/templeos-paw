export * from "./rng.mjs";
export * from "./assertx.mjs";
export * from "./snapshot.mjs";
export * from "./property.mjs";
export * from "./fuzz.mjs";
export * from "./bench.mjs";
export * from "./coverage.mjs";
export * from "./registry.mjs";
export * from "./loc.mjs";
export * from "./scenario.mjs";
import { auditRegistry, probeRun3Modules, RUN3_MODULES, formatRegistryReport } from "./registry.mjs";
import { auditLoc, formatLocReport, checkLocGate } from "./loc.mjs";
import { CoverageTracker, discoverAndLoadModules } from "./coverage.mjs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
export async function auditRun3(srcRoot, options = {}) {
  const registry = await auditRegistry(srcRoot, options);
  const loc = await auditLoc(srcRoot, options);
  const probes = await probeRun3Modules(srcRoot, options.modules ?? RUN3_MODULES);
  const gate = options.requiredLoc ? checkLocGate(loc, options.requiredLoc) : null;
  return { registry, loc, probes, gate, ok: registry.ok && (gate ? gate.ok : true) };
}
export function formatRun3Audit(audit) {
  const sections = [formatRegistryReport(audit.registry), "", formatLocReport(audit.loc)];
  sections.push("", `module probes: present=[${audit.probes.present.join(", ")}] missing=[${audit.probes.missing.join(", ")}]`);
  for (const probe of audit.probes.probes) {
    if (probe.loaded) sections.push(`  ${probe.module}: ${probe.exports.length} exports`);
    else if (probe.exists) sections.push(`  ${probe.module}: EXISTS but failed to load: ${probe.error}`);
    else sections.push(`  ${probe.module}: not present yet`);
  }
  if (audit.gate) {
    sections.push("", `LOC gate: ${audit.gate.actual}/${audit.gate.required} (${(audit.gate.ratio * 100).toFixed(1)}%) ${audit.gate.ok ? "OK" : `missing ${audit.gate.missing}`}`);
  }
  return sections.join("\n");
}
export async function loadRun3ModulesWithCoverage(srcRoot, moduleNames = RUN3_MODULES) {
  const tracker = new CoverageTracker();
  const candidates = moduleNames.map((name) => ({
    name,
    specifier: pathToFileURL(join(srcRoot, name, "index.mjs")).href,
  }));
  return discoverAndLoadModules(candidates, tracker);
}
export const E2E_MODULE_INFO = {
  name: "e2e",
  run: 3,
  parts: ["rng", "assertx", "snapshot", "property", "fuzz", "bench", "coverage", "registry", "loc", "scenario"],
};
