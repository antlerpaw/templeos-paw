// Benchmark harness: warmup + repeated timed samples, median / p95 /
// ops-per-second statistics, baseline-vs-optimized comparison for the VM
// workloads and the raycaster. Timings are measured, never synthesized.

import { ProgramBuilder } from './assembler.mjs';
import { BaselineVM } from './baseline-vm.mjs';
import { OptimizedVM, compileProgram } from './optimized-vm.mjs';
import { Profiler, compareProfiles } from './profiler.mjs';
import {
  RaycasterCache,
  cameraFromAngle,
  createScene,
  diffFramebuffers,
  hashFramebuffer,
  renderBaseline,
  renderOptimized,
} from './raycaster.mjs';

export function percentile(sorted, q) {
  if (sorted.length === 0) {
    return NaN;
  }
  if (sorted.length === 1) {
    return sorted[0];
  }
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (base + 1 >= sorted.length) {
    return sorted[base];
  }
  return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
}

export function summarize(samplesMs, operationsPerRun = 1) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = n ? sorted.reduce((acc, v) => acc + v, 0) / n : NaN;
  let variance = 0;
  for (const value of sorted) {
    variance += (value - mean) ** 2;
  }
  variance = n > 1 ? variance / (n - 1) : 0;
  const median = percentile(sorted, 0.5);
  return {
    samples: n,
    minMs: n ? sorted[0] : NaN,
    maxMs: n ? sorted[n - 1] : NaN,
    meanMs: mean,
    medianMs: median,
    p95Ms: percentile(sorted, 0.95),
    p99Ms: percentile(sorted, 0.99),
    stddevMs: Math.sqrt(variance),
    operationsPerRun,
    opsPerSecond: median > 0 ? operationsPerRun / (median / 1000) : Infinity,
    runsPerSecond: median > 0 ? 1000 / median : Infinity,
  };
}

export function timeFunction(fn, options = {}) {
  const warmup = options.warmup === undefined ? 2 : options.warmup;
  const iterations = options.iterations || 7;
  const operationsPerRun = options.operationsPerRun || 1;
  let lastResult;
  for (let i = 0; i < warmup; i++) {
    lastResult = fn();
  }
  const samples = [];
  for (let i = 0; i < iterations; i++) {
    const started = performance.now();
    lastResult = fn();
    samples.push(performance.now() - started);
  }
  return { ...summarize(samples, operationsPerRun), samplesMs: samples, result: lastResult };
}

export function geometricMean(values) {
  const usable = values.filter((v) => Number.isFinite(v) && v > 0);
  if (usable.length === 0) {
    return NaN;
  }
  let sum = 0;
  for (const value of usable) {
    sum += Math.log(value);
  }
  return Math.exp(sum / usable.length);
}

// ---- Workload programs -------------------------------------------------

export function buildFibProgram() {
  const builder = new ProgramBuilder('fib');
  const fib = builder.func('fib', 1, 1);
  fib.loadLocal(0);
  fib.pushConst(2);
  fib.lt();
  fib.jumpIfFalse('recurse');
  fib.loadLocal(0);
  fib.ret();
  fib.label('recurse');
  fib.loadLocal(0);
  fib.pushConst(1);
  fib.sub();
  fib.call('fib', 1);
  fib.loadLocal(0);
  fib.pushConst(2);
  fib.sub();
  fib.call('fib', 1);
  fib.add();
  fib.ret();
  const main = builder.func('main', 1, 1);
  main.loadLocal(0);
  main.call('fib', 1);
  main.ret();
  return builder.build('main');
}

export function buildLoopSumProgram() {
  const builder = new ProgramBuilder('loop-sum');
  const main = builder.func('main', 1, 3);
  // locals: 0=n, 1=i, 2=sum
  main.pushConst(0);
  main.storeLocal(1);
  main.pushConst(0);
  main.storeLocal(2);
  main.label('loop');
  main.loadLocal(1);
  main.loadLocal(0);
  main.lt();
  main.jumpIfFalse('done');
  main.addLocalToLocal(2, 1);
  main.incrementLocal(1, 1);
  main.jump('loop');
  main.label('done');
  main.loadLocal(2);
  main.ret();
  return builder.build('main');
}

export function buildPropertyProgram() {
  const builder = new ProgramBuilder('property-heavy');
  const main = builder.func('main', 1, 4);
  // locals: 0=n, 1=i, 2=sum, 3=obj
  main.newObj();
  main.storeLocal(3);
  const fields = [['x', 1.5], ['y', 2.5], ['z', 3.5], ['w', 4.5]];
  for (const [name, value] of fields) {
    main.loadLocal(3);
    main.pushConst(value);
    main.storeProp(name);
  }
  main.pushConst(0);
  main.storeLocal(1);
  main.pushConst(0);
  main.storeLocal(2);
  main.label('loop');
  main.loadLocal(1);
  main.loadLocal(0);
  main.lt();
  main.jumpIfFalse('done');
  // sum += obj.x + obj.y + obj.z + obj.w
  main.loadLocal(2);
  main.loadPropOfLocal(3, 'x');
  main.add();
  main.loadPropOfLocal(3, 'y');
  main.add();
  main.loadPropOfLocal(3, 'z');
  main.add();
  main.loadPropOfLocal(3, 'w');
  main.add();
  main.storeLocal(2);
  // obj.x += 0.001 (shape-stable mutation through the inline cache)
  main.loadLocal(3);
  main.loadPropOfLocal(3, 'x');
  main.pushConst(0.001);
  main.add();
  main.storeProp('x');
  main.incrementLocal(1, 1);
  main.jump('loop');
  main.label('done');
  main.loadLocal(2);
  main.ret();
  return builder.build('main');
}

export function buildCallProgram() {
  const builder = new ProgramBuilder('call-heavy');
  const helper = builder.func('helper', 2, 2);
  helper.loadLocal(0);
  helper.pushConst(2);
  helper.mul();
  helper.loadLocal(1);
  helper.add();
  helper.ret();
  const wrapper = builder.func('wrapper', 1, 1);
  wrapper.loadLocal(0);
  wrapper.pushConst(3);
  wrapper.call('helper', 2);
  wrapper.pushConst(1);
  wrapper.sub();
  wrapper.ret();
  const main = builder.func('main', 1, 3);
  // locals: 0=n, 1=i, 2=sum
  main.pushConst(0);
  main.storeLocal(1);
  main.pushConst(0);
  main.storeLocal(2);
  main.label('loop');
  main.loadLocal(1);
  main.loadLocal(0);
  main.lt();
  main.jumpIfFalse('done');
  main.loadLocal(2);
  main.loadLocal(1);
  main.pushConst(100);
  main.mod();
  main.call('wrapper', 1);
  main.add();
  main.storeLocal(2);
  main.incrementLocal(1, 1);
  main.jump('loop');
  main.label('done');
  main.loadLocal(2);
  main.ret();
  return builder.build('main');
}

export function buildArrayProgram() {
  const builder = new ProgramBuilder('array-heavy');
  const main = builder.func('main', 1, 4);
  // locals: 0=n, 1=i, 2=sum, 3=arr
  main.newArray(0);
  main.storeLocal(3);
  main.pushConst(0);
  main.storeLocal(1);
  main.label('fill');
  main.loadLocal(1);
  main.loadLocal(0);
  main.lt();
  main.jumpIfFalse('filled');
  main.loadLocal(3);
  main.loadLocal(1);
  main.loadLocal(1);
  main.pushConst(7);
  main.mul();
  main.storeIndex();
  main.incrementLocal(1, 1);
  main.jump('fill');
  main.label('filled');
  main.pushConst(0);
  main.storeLocal(1);
  main.pushConst(0);
  main.storeLocal(2);
  main.label('sum');
  main.loadLocal(1);
  main.loadLocal(0);
  main.lt();
  main.jumpIfFalse('done');
  main.loadLocal(2);
  main.loadLocal(3);
  main.loadLocal(1);
  main.loadIndex();
  main.add();
  main.storeLocal(2);
  main.incrementLocal(1, 1);
  main.jump('sum');
  main.label('done');
  main.loadLocal(2);
  main.ret();
  return builder.build('main');
}

export function buildFloatProgram() {
  const builder = new ProgramBuilder('float-kernel');
  const main = builder.func('main', 1, 6);
  // locals: 0=n, 1=i, 2=x, 3=y, 4=acc, 5=tmp
  main.pushConst(0.5);
  main.storeLocal(2);
  main.pushConst(0.25);
  main.storeLocal(3);
  main.pushConst(0);
  main.storeLocal(4);
  main.pushConst(0);
  main.storeLocal(1);
  main.label('loop');
  main.loadLocal(1);
  main.loadLocal(0);
  main.lt();
  main.jumpIfFalse('done');
  // tmp = x*x - y*y + 0.001
  main.loadLocal(2);
  main.loadLocal(2);
  main.mul();
  main.loadLocal(3);
  main.loadLocal(3);
  main.mul();
  main.sub();
  main.pushConst(0.001);
  main.add();
  main.storeLocal(5);
  // y = 2*x*y + 0.002, kept bounded by folding with mod 1
  main.pushConst(2);
  main.loadLocal(2);
  main.mul();
  main.loadLocal(3);
  main.mul();
  main.pushConst(0.002);
  main.add();
  main.pushConst(1);
  main.mod();
  main.storeLocal(3);
  // x = tmp mod 1
  main.loadLocal(5);
  main.pushConst(1);
  main.mod();
  main.storeLocal(2);
  main.addLocalToLocal(4, 2);
  main.incrementLocal(1, 1);
  main.jump('loop');
  main.label('done');
  main.loadLocal(4);
  main.ret();
  return builder.build('main');
}

export function buildGlobalProgram() {
  const builder = new ProgramBuilder('global-heavy');
  const main = builder.func('main', 1, 3);
  // locals: 0=n, 1=i, 2=sum ; globals: factor, offset
  main.pushConst(0);
  main.storeLocal(1);
  main.pushConst(0);
  main.storeLocal(2);
  main.label('loop');
  main.loadLocal(1);
  main.loadLocal(0);
  main.lt();
  main.jumpIfFalse('done');
  main.loadLocal(2);
  main.loadGlobal('factor');
  main.loadLocal(1);
  main.mul();
  main.add();
  main.loadGlobal('offset');
  main.add();
  main.storeLocal(2);
  main.incrementLocal(1, 1);
  main.jump('loop');
  main.label('done');
  main.loadLocal(2);
  main.ret();
  return builder.build('main');
}

export function workloadDefinitions(scale = 1) {
  const s = (value) => Math.max(1, Math.round(value * scale));
  return [
    {
      name: 'fib',
      description: 'recursive fibonacci, call + branch heavy',
      program: buildFibProgram(),
      args: [22],
      operations: 57313,
      globals: {},
    },
    {
      name: 'loop-sum',
      description: 'tight integer loop with locals',
      program: buildLoopSumProgram(),
      args: [s(2000000)],
      operations: s(2000000),
      globals: {},
    },
    {
      name: 'property-heavy',
      description: 'object property loads/stores through inline caches',
      program: buildPropertyProgram(),
      args: [s(500000)],
      operations: s(500000),
      globals: {},
    },
    {
      name: 'call-heavy',
      description: 'nested small function calls in a loop',
      program: buildCallProgram(),
      args: [s(300000)],
      operations: s(300000),
      globals: {},
    },
    {
      name: 'array-heavy',
      description: 'array fill + indexed sum',
      program: buildArrayProgram(),
      args: [s(200000)],
      operations: s(200000),
      globals: {},
    },
    {
      name: 'float-kernel',
      description: 'floating point iteration kernel',
      program: buildFloatProgram(),
      args: [s(300000)],
      operations: s(300000),
      globals: {},
    },
    {
      name: 'global-heavy',
      description: 'global variable loads in a loop',
      program: buildGlobalProgram(),
      args: [s(500000)],
      operations: s(500000),
      globals: { factor: 3, offset: 7 },
    },
  ];
}

export function verifyWorkload(workload) {
  const baseline = new BaselineVM(workload.program, { globals: workload.globals });
  const baselineValue = baseline.run(null, workload.args);
  const optimized = new OptimizedVM(workload.program, { globals: workload.globals });
  const optimizedValue = optimized.run(null, workload.args);
  const typed = new OptimizedVM(workload.program, { globals: workload.globals });
  const typedValue = typed.runTyped(null, workload.args);
  const equal = baselineValue === optimizedValue && baselineValue === typedValue;
  return {
    equal,
    baselineValue,
    optimizedValue,
    typedValue,
    baselineSteps: baseline.steps,
    optimizedSteps: optimized.steps,
    compileStats: optimized.compiled.stats,
    icStats: optimized.icStats(),
  };
}

export function benchmarkWorkload(workload, options = {}) {
  const verification = verifyWorkload(workload);
  const compiled = compileProgram(workload.program);
  const baselineTiming = timeFunction(
    () => new BaselineVM(workload.program, { globals: workload.globals })
      .run(null, workload.args),
    {
      warmup: options.warmup === undefined ? 2 : options.warmup,
      iterations: options.iterations || 7,
      operationsPerRun: workload.operations,
    },
  );
  const optimizedTiming = timeFunction(
    () => new OptimizedVM(workload.program, {
      globals: workload.globals,
      compiled,
    }).run(null, workload.args),
    {
      warmup: options.warmup === undefined ? 2 : options.warmup,
      iterations: options.iterations || 7,
      operationsPerRun: workload.operations,
    },
  );
  const typedTiming = timeFunction(
    () => new OptimizedVM(workload.program, {
      globals: workload.globals,
      compiled,
    }).runTyped(null, workload.args),
    {
      warmup: 1,
      iterations: options.typedIterations || 3,
      operationsPerRun: workload.operations,
    },
  );
  const strip = (timing) => {
    const { result, ...rest } = timing;
    return rest;
  };
  return {
    name: workload.name,
    description: workload.description,
    args: workload.args,
    operations: workload.operations,
    correct: verification.equal,
    value: verification.baselineValue,
    baselineSteps: verification.baselineSteps,
    optimizedSteps: verification.optimizedSteps,
    compileStats: verification.compileStats,
    icStats: verification.icStats,
    baseline: strip(baselineTiming),
    optimized: strip(optimizedTiming),
    typed: strip(typedTiming),
    speedup: baselineTiming.medianMs / optimizedTiming.medianMs,
    typedSpeedup: baselineTiming.medianMs / typedTiming.medianMs,
  };
}

export function profileWorkload(workload) {
  const baselineProfiler = new Profiler({ sampleEvery: 32 });
  const baseline = new BaselineVM(workload.program, {
    globals: workload.globals,
    profiler: baselineProfiler,
  });
  const baselineValue = baseline.run(null, workload.args);
  const optimizedProfiler = new Profiler({ sampleEvery: 32 });
  const optimized = new OptimizedVM(workload.program, {
    globals: workload.globals,
    profiler: optimizedProfiler,
  });
  const optimizedValue = optimized.run(null, workload.args);
  return {
    name: workload.name,
    correct: baselineValue === optimizedValue,
    baseline: baselineProfiler.report(10),
    optimized: optimizedProfiler.report(10),
    comparison: compareProfiles(baselineProfiler, optimizedProfiler),
  };
}

export function benchmarkRaycaster(options = {}) {
  const scene = options.scene || createScene();
  const camera = options.camera || cameraFromAngle(10.5, 10.5, 0.6);
  const sizes = options.sizes || [
    { width: 320, height: 240 },
    { width: 640, height: 480 },
  ];
  const cache = new RaycasterCache(scene);
  const results = [];
  for (const size of sizes) {
    const baselineFrame = renderBaseline(scene, camera, size.width, size.height);
    const optimizedFrame = renderOptimized(scene, camera, size.width, size.height, cache);
    const diff = diffFramebuffers(baselineFrame.framebuffer, optimizedFrame.framebuffer);
    const baselineTiming = timeFunction(
      () => renderBaseline(scene, camera, size.width, size.height),
      {
        warmup: options.warmup === undefined ? 2 : options.warmup,
        iterations: options.iterations || 7,
        operationsPerRun: size.width * size.height,
      },
    );
    let target = {
      framebuffer: optimizedFrame.framebuffer,
      zbuffer: optimizedFrame.zbuffer,
    };
    const optimizedTiming = timeFunction(
      () => {
        const frame = renderOptimized(scene, camera, size.width, size.height, cache, target);
        target = { framebuffer: frame.framebuffer, zbuffer: frame.zbuffer };
        return frame;
      },
      {
        warmup: options.warmup === undefined ? 2 : options.warmup,
        iterations: options.iterations || 7,
        operationsPerRun: size.width * size.height,
      },
    );
    const strip = (timing) => {
      const { result, ...rest } = timing;
      return rest;
    };
    results.push({
      width: size.width,
      height: size.height,
      columns: size.width,
      identical: diff.identical,
      differentPixels: diff.differentPixels,
      hash: hashFramebuffer(baselineFrame.framebuffer),
      baselineStats: baselineFrame.stats,
      optimizedStats: optimizedFrame.stats,
      baseline: strip(baselineTiming),
      optimized: strip(optimizedTiming),
      speedup: baselineTiming.medianMs / optimizedTiming.medianMs,
      optimizedFps: 1000 / optimizedTiming.medianMs,
      under16ms: optimizedTiming.medianMs < 16,
    });
  }
  return {
    cacheBuildMs: cache.buildMs,
    cacheMemoryBytes: cache.memoryBytes(),
    results,
  };
}

export function runBenchmarks(options = {}) {
  const scale = options.quick ? 0.05 : (options.scale || 1);
  const workloads = workloadDefinitions(scale);
  const selected = options.only
    ? workloads.filter((w) => options.only.includes(w.name))
    : workloads;
  const vmResults = selected.map((workload) => benchmarkWorkload(workload, options));
  const raycaster = options.skipRaycaster
    ? null
    : benchmarkRaycaster({
      iterations: options.iterations,
      warmup: options.warmup,
      sizes: options.quick
        ? [{ width: 320, height: 240 }]
        : undefined,
    });
  const speedups = vmResults.map((r) => r.speedup);
  if (raycaster) {
    for (const result of raycaster.results) {
      speedups.push(result.speedup);
    }
  }
  return {
    generatedAt: new Date().toISOString(),
    node: typeof process !== 'undefined' ? process.version : 'unknown',
    platform: typeof process !== 'undefined' ? `${process.platform}/${process.arch}` : 'unknown',
    scale,
    vm: vmResults,
    raycaster,
    geomeanSpeedup: geometricMean(speedups),
    allCorrect: vmResults.every((r) => r.correct) &&
      (raycaster ? raycaster.results.every((r) => r.identical) : true),
  };
}

export function formatBenchmarkReport(report) {
  const lines = [];
  lines.push(`# perf benchmark report (${report.generatedAt}, node ${report.node}, ${report.platform})`);
  lines.push('');
  lines.push('## VM: baseline vs optimized');
  lines.push('');
  lines.push('| workload | baseline median | optimized (threaded) median | typed-array median | speedup | ops/sec (opt) | correct |');
  lines.push('|---|---:|---:|---:|---:|---:|---|');
  for (const result of report.vm) {
    lines.push(
      `| ${result.name} | ${result.baseline.medianMs.toFixed(3)} ms | ` +
      `${result.optimized.medianMs.toFixed(3)} ms | ${result.typed.medianMs.toFixed(3)} ms | ` +
      `${result.speedup.toFixed(2)}x | ${Math.round(result.optimized.opsPerSecond).toLocaleString('en-US')} | ` +
      `${result.correct ? 'yes' : 'NO'} |`,
    );
  }
  lines.push('');
  for (const result of report.vm) {
    lines.push(
      `- ${result.name}: baseline p95 ${result.baseline.p95Ms.toFixed(3)} ms, ` +
      `optimized p95 ${result.optimized.p95Ms.toFixed(3)} ms, ` +
      `instructions ${result.baselineSteps} -> ${result.optimizedSteps}, ` +
      `superinstructions ${result.compileStats.superinstructions}, ` +
      `IC hit rate ${(result.icStats.hitRate * 100).toFixed(1)}%`,
    );
  }
  if (report.raycaster) {
    lines.push('');
    lines.push('## Raycaster DDA');
    lines.push('');
    lines.push(
      `LUT cache build ${report.raycaster.cacheBuildMs.toFixed(2)} ms, ` +
      `${(report.raycaster.cacheMemoryBytes / 1024 / 1024).toFixed(2)} MiB`,
    );
    lines.push('');
    lines.push('| size | baseline median | optimized median | speedup | fps (opt) | identical fb | <16ms |');
    lines.push('|---|---:|---:|---:|---:|---|---|');
    for (const result of report.raycaster.results) {
      lines.push(
        `| ${result.width}x${result.height} | ${result.baseline.medianMs.toFixed(3)} ms | ` +
        `${result.optimized.medianMs.toFixed(3)} ms | ${result.speedup.toFixed(2)}x | ` +
        `${result.optimizedFps.toFixed(1)} | ${result.identical ? 'yes' : 'NO'} | ` +
        `${result.under16ms ? 'yes' : 'no'} |`,
      );
    }
  }
  lines.push('');
  lines.push(`geomean speedup: ${report.geomeanSpeedup.toFixed(2)}x`);
  lines.push(`all correct: ${report.allCorrect ? 'yes' : 'NO'}`);
  return lines.join('\n');
}

export function benchmarkReportToJSON(report) {
  return JSON.stringify(report, null, 2);
}
