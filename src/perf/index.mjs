// Perf module: VM + raycaster optimization with honest before/after
// benchmarks. Self-contained: no imports from other src/* modules.

export {
  OP,
  OP_NAMES,
  OP_OPERANDS,
  OP_STACK_EFFECT,
  OP_CATEGORY,
  BASE_OP_COUNT,
  SUPER_OP_START,
  VMError,
  isSuperOp,
  isKnownOpName,
  opName,
  opCategory,
  isJumpOp,
  isTerminatorOp,
  isComparisonOp,
  stackEffect,
  typeNameOf,
  truthy,
  valuesEqual,
} from './opcodes.mjs';

export {
  ProgramBuilder,
  FunctionBuilder,
  validateProgram,
  unreachableInstructions,
  jumpTargets,
  disassemble,
  disassembleInstruction,
  programStats,
  cloneProgram,
  programToJSON,
  programFromJSON,
} from './assembler.mjs';

export { BaselineVM, runBaseline } from './baseline-vm.mjs';

export {
  OptimizedVM,
  ShapedObject,
  ShapeRegistry,
  compileProgram,
  resetInlineCaches,
  runOptimized,
  HANDLERS,
} from './optimized-vm.mjs';

export {
  Profiler,
  PhaseTimer,
  compareProfiles,
  formatProfileComparison,
  profileRun,
} from './profiler.mjs';

export {
  TEXTURE_SIZE,
  SHADE_LEVELS,
  TEXTURE_NAMES,
  packColor,
  unpackColor,
  shadeColor,
  shadeLevelForDistance,
  createProceduralTextures,
  mapFromStrings,
  generateMaze,
  mulberry32,
  createScene,
  cameraFromAngle,
  cameraFromAngleLUT,
  isWall,
  castRay,
  renderBaseline,
  renderOptimized,
  RaycasterCache,
  hashFramebuffer,
  diffFramebuffers,
  framebufferStats,
  framebufferToPPM,
  renderSequence,
  orbitCameras,
} from './raycaster.mjs';

export {
  percentile,
  summarize,
  timeFunction,
  geometricMean,
  buildFibProgram,
  buildLoopSumProgram,
  buildPropertyProgram,
  buildCallProgram,
  buildArrayProgram,
  buildFloatProgram,
  buildGlobalProgram,
  workloadDefinitions,
  verifyWorkload,
  benchmarkWorkload,
  profileWorkload,
  benchmarkRaycaster,
  runBenchmarks,
  formatBenchmarkReport,
  benchmarkReportToJSON,
} from './benchmark.mjs';

import { workloadDefinitions, verifyWorkload, benchmarkRaycaster } from './benchmark.mjs';

export const PERF_VERSION = '1.0.0';

export function selfTest() {
  const checks = [];
  for (const workload of workloadDefinitions(0.001)) {
    const verification = verifyWorkload({
      ...workload,
      args: workload.name === 'fib' ? [15] : workload.args,
    });
    checks.push({
      name: `vm:${workload.name}`,
      ok: verification.equal,
      value: verification.baselineValue,
    });
  }
  const ray = benchmarkRaycaster({
    sizes: [{ width: 160, height: 120 }],
    warmup: 1,
    iterations: 3,
  });
  checks.push({
    name: 'raycaster:identical-framebuffer',
    ok: ray.results[0].identical,
    value: ray.results[0].hash,
  });
  return {
    version: PERF_VERSION,
    ok: checks.every((check) => check.ok),
    checks,
  };
}
