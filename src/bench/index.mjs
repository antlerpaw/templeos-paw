export * from "./stats.mjs";
export * from "./framework.mjs";
export * from "./property.mjs";
export * from "./fuzz.mjs";
export * from "./workloads.mjs";
export * from "./e2e.mjs";

import { runWorkloadBenchmarks } from "./workloads.mjs";
import { renderTextTable, renderMarkdown, toBaseline, compareToBaseline, parseBaseline } from "./framework.mjs";
import { fuzzAllParsers, renderFuzzReport } from "./fuzz.mjs";
import { runE2eScenarios, renderE2eReport } from "./e2e.mjs";

export async function runBenchCli(argv = [], io = console) {
  const args = new Set(argv);
  const valueOf = (flag) => {
    const at = argv.indexOf(flag);
    return at >= 0 ? argv[at + 1] : undefined;
  };
  let exitCode = 0;

  if (args.has("--e2e") || args.has("--all")) {
    const report = await runE2eScenarios({});
    io.log(renderE2eReport(report));
    if (!report.ok) exitCode = 1;
  }

  if (args.has("--fuzz") || args.has("--all")) {
    const iterations = Number(valueOf("--fuzz-iterations") ?? 2000);
    const results = fuzzAllParsers({ iterations, seed: Number(valueOf("--seed") ?? 1) });
    io.log(renderFuzzReport(results));
    if (results.some((r) => !r.clean)) exitCode = 1;
  }

  if (!args.has("--e2e") && !args.has("--fuzz") || args.has("--bench") || args.has("--all")) {
    const scale = Number(valueOf("--scale") ?? 1);
    const report = await runWorkloadBenchmarks({
      scale,
      group: valueOf("--group"),
      pattern: valueOf("--pattern"),
      samples: valueOf("--samples") ? Number(valueOf("--samples")) : undefined,
      onResult: args.has("--quiet") ? undefined : (r) => {
        io.log(r.error ? `FAIL ${r.name}: ${r.error.message}` : `done ${r.name}`);
      },
    });
    let comparison = null;
    const baselinePath = valueOf("--baseline");
    if (baselinePath) {
      const fs = await import("node:fs");
      comparison = compareToBaseline(report, parseBaseline(fs.readFileSync(baselinePath, "utf8")), {
        thresholdPct: Number(valueOf("--threshold") ?? 10),
      });
      if (!comparison.ok) exitCode = 1;
    }
    io.log(args.has("--markdown") ? renderMarkdown(report, comparison) : renderTextTable(report, comparison));
    const saveBaseline = valueOf("--save-baseline");
    if (saveBaseline) {
      const fs = await import("node:fs");
      fs.writeFileSync(saveBaseline, JSON.stringify(toBaseline(report), null, 2));
      io.log(`baseline written to ${saveBaseline}`);
    }
    if (report.failures > 0) exitCode = 1;
  }

  return exitCode;
}

const invokedDirectly = typeof process !== "undefined"
  && Array.isArray(process.argv)
  && process.argv[1]
  && import.meta.url.endsWith(process.argv[1].split("/").pop())
  && process.argv[1].includes("bench");

if (invokedDirectly) {
  runBenchCli(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (err) => {
      console.error(err);
      process.exitCode = 1;
    },
  );
}
