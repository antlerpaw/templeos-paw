import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BaselineVM,
  OptimizedVM,
  ProgramBuilder,
  Profiler,
  RaycasterCache,
  ShapeRegistry,
  benchmarkRaycaster,
  buildCallProgram,
  buildFibProgram,
  buildLoopSumProgram,
  buildPropertyProgram,
  cameraFromAngle,
  cameraFromAngleLUT,
  compileProgram,
  createScene,
  diffFramebuffers,
  disassemble,
  formatBenchmarkReport,
  framebufferStats,
  framebufferToPPM,
  generateMaze,
  hashFramebuffer,
  profileWorkload,
  programFromJSON,
  programStats,
  programToJSON,
  renderBaseline,
  renderOptimized,
  runBenchmarks,
  selfTest,
  summarize,
  validateProgram,
  workloadDefinitions,
} from '../src/perf/index.mjs';

function runAllEngines(program, args = [], globals = {}) {
  const baseline = new BaselineVM(program, { globals }).run(null, args);
  const optimized = new OptimizedVM(program, { globals }).run(null, args);
  const typed = new OptimizedVM(program, { globals }).runTyped(null, args);
  assert.equal(optimized, baseline);
  assert.equal(typed, baseline);
  return baseline;
}

test('fib: baseline, threaded and typed engines agree', () => {
  assert.equal(runAllEngines(buildFibProgram(), [20]), 6765);
  assert.equal(runAllEngines(buildFibProgram(), [0]), 0);
  assert.equal(runAllEngines(buildFibProgram(), [1]), 1);
});

test('loop sum, property, call workloads agree across engines', () => {
  assert.equal(runAllEngines(buildLoopSumProgram(), [1000]), 499500);
  const property = runAllEngines(buildPropertyProgram(), [100]);
  assert.ok(Math.abs(property - 1204.95) < 0.01, `property=${property}`);
  assert.equal(runAllEngines(buildCallProgram(), [100]), 10100);
});

test('all workload definitions verify with identical results', () => {
  for (const workload of workloadDefinitions(0.001)) {
    const args = workload.name === 'fib' ? [16] : workload.args;
    runAllEngines(workload.program, args, workload.globals);
  }
});

test('assembler rejects unknown labels, bad locals and arity mismatch', () => {
  const builder = new ProgramBuilder('bad-label');
  const main = builder.func('main', 0, 1);
  main.jump('nowhere');
  main.pushConst(0);
  main.ret();
  assert.throws(() => builder.build('main'), /unknown label/);

  const builder2 = new ProgramBuilder('bad-local');
  const main2 = builder2.func('main', 0, 1);
  assert.throws(() => main2.loadLocal(5), /out of range/);

  const builder3 = new ProgramBuilder('bad-arity');
  const callee = builder3.func('callee', 2, 2);
  callee.loadLocal(0);
  callee.ret();
  const main3 = builder3.func('main', 0, 1);
  main3.pushConst(1);
  main3.call('callee', 1);
  main3.ret();
  assert.throws(() => builder3.build('main'), /takes 2 args/);
});

test('validator rejects stack underflow and bad jump targets', () => {
  const underflow = {
    name: 'underflow',
    constants: [],
    entry: 0,
    functions: [{
      name: 'main',
      arity: 0,
      localCount: 0,
      code: [
        { op: 'ADD', a: 0, b: 0 },
        { op: 'RETURN', a: 0, b: 0 },
      ],
    }],
  };
  assert.throws(() => validateProgram(underflow), /stack underflow/);

  const badJump = {
    name: 'bad-jump',
    constants: [],
    entry: 0,
    functions: [{
      name: 'main',
      arity: 0,
      localCount: 0,
      code: [{ op: 'JUMP', a: 99, b: 0 }],
    }],
  };
  assert.throws(() => validateProgram(badJump), /jump target/);
});

test('disassembler and program stats describe the program', () => {
  const program = buildFibProgram();
  const text = disassemble(program);
  assert.match(text, /program fib/);
  assert.match(text, /CALL/);
  const stats = programStats(program);
  assert.equal(stats.functions, 2);
  assert.ok(stats.instructions > 10);
  assert.ok(stats.calls >= 3);
});

test('program JSON round-trips and still runs', () => {
  const program = buildLoopSumProgram();
  const restored = programFromJSON(programToJSON(program));
  assert.equal(runAllEngines(restored, [100]), 4950);
});

test('compiler fuses superinstructions and pools constants', () => {
  const compiled = compileProgram(buildLoopSumProgram());
  assert.ok(compiled.stats.superinstructions > 0);
  assert.ok(compiled.stats.compiledInstructions < compiled.stats.originalInstructions);
  assert.ok(compiled.stats.numericImmediates > 0);

  const builder = new ProgramBuilder('dup-consts');
  const main = builder.func('main', 0, 1);
  main.pushConst('hello');
  main.pop();
  main.pushConst('hello');
  main.ret();
  const dupCompiled = compileProgram(builder.build('main'));
  assert.equal(dupCompiled.stats.constantsAfter, 1);
});

test('inline cache: shape transitions when properties are added later', () => {
  const builder = new ProgramBuilder('shapes');
  const main = builder.func('main', 0, 2);
  main.newObj();
  main.storeLocal(0);
  main.loadLocal(0);
  main.pushConst(10);
  main.storeProp('a');
  main.loadLocal(0);
  main.pushConst(20);
  main.storeProp('b');
  main.loadLocal(0);
  main.loadProp('a');
  main.loadLocal(0);
  main.loadProp('b');
  main.add();
  main.ret();
  const program = builder.build('main');
  assert.equal(runAllEngines(program), 30);
});

test('inline cache: polymorphic site with two object shapes', () => {
  const builder = new ProgramBuilder('poly');
  const getX = builder.func('getX', 1, 1);
  getX.loadLocal(0);
  getX.loadProp('x');
  getX.ret();
  const main = builder.func('main', 0, 3);
  // obj1 = {x: 1}, obj2 = {y: 9, x: 2} (different shape, x in other slot)
  main.newObj();
  main.storeLocal(0);
  main.loadLocal(0);
  main.pushConst(1);
  main.storeProp('x');
  main.newObj();
  main.storeLocal(1);
  main.loadLocal(1);
  main.pushConst(9);
  main.storeProp('y');
  main.loadLocal(1);
  main.pushConst(2);
  main.storeProp('x');
  main.loadLocal(0);
  main.call('getX', 1);
  main.loadLocal(1);
  main.call('getX', 1);
  main.add();
  main.loadLocal(0);
  main.call('getX', 1);
  main.add();
  main.ret();
  const program = builder.build('main');
  assert.equal(runAllEngines(program), 4);

  const vm = new OptimizedVM(program);
  assert.equal(vm.run(), 4);
  const ic = vm.icStats();
  assert.ok(ic.hits + ic.misses > 0);
  assert.ok(ic.polymorphic >= 1 || ic.monomorphic >= 1);
});

test('objects returned from optimized VM are plain objects', () => {
  const builder = new ProgramBuilder('make-obj');
  const main = builder.func('main', 0, 1);
  main.newObj();
  main.storeLocal(0);
  main.loadLocal(0);
  main.pushConst('paw');
  main.storeProp('name');
  main.loadLocal(0);
  main.pushConst(4);
  main.storeProp('legs');
  main.loadLocal(0);
  main.ret();
  const program = builder.build('main');
  const optimized = new OptimizedVM(program).run();
  assert.deepEqual(optimized, { name: 'paw', legs: 4 });
  const baseline = new BaselineVM(program).run();
  assert.deepEqual(baseline, optimized);
});

test('globals: versioned inline cache sees new and deleted globals', () => {
  const builder = new ProgramBuilder('globals');
  const main = builder.func('main', 0, 1);
  main.loadGlobal('factor');
  main.pushConst(6);
  main.mul();
  main.ret();
  const program = builder.build('main');
  const vm = new OptimizedVM(program, { globals: { factor: 7 } });
  assert.equal(vm.run(), 42);
  vm.setGlobal('factor', 2);
  assert.equal(vm.run(), 12);
  const versionBefore = vm.globalsVersion;
  vm.setGlobal('brandNew', 1);
  assert.ok(vm.globalsVersion > versionBefore);
  assert.equal(vm.run(), 12);
  vm.deleteGlobal('factor');
  assert.throws(() => vm.run(), /undefined global factor/);
});

test('native calls work in all engines', () => {
  const builder = new ProgramBuilder('native');
  const main = builder.func('main', 0, 1);
  main.pushConst(9);
  main.callNative('sqrt', 1);
  main.pushConst(1);
  main.add();
  main.ret();
  const program = builder.build('main');
  assert.equal(runAllEngines(program, [], { sqrt: Math.sqrt }), 4);
});

test('arrays, indexing, len, typeof, bitwise ops agree', () => {
  const builder = new ProgramBuilder('misc');
  const main = builder.func('main', 0, 2);
  main.pushConst(10);
  main.pushConst(20);
  main.pushConst(30);
  main.newArray(3);
  main.storeLocal(0);
  main.loadLocal(0);
  main.len();
  main.loadLocal(0);
  main.pushConst(1);
  main.loadIndex();
  main.add();
  main.pushConst(6);
  main.pushConst(3);
  main.bitAnd();
  main.add();
  main.pushConst(1);
  main.pushConst(4);
  main.shl();
  main.add();
  main.ret();
  assert.equal(runAllEngines(builder.build('main')), 3 + 20 + 2 + 16);
});

test('step limit stops infinite loops in both VMs', () => {
  const builder = new ProgramBuilder('forever');
  const main = builder.func('main', 0, 1);
  main.label('loop');
  main.jump('loop');
  const program = builder.build('main');
  assert.throws(
    () => new BaselineVM(program, { maxSteps: 1000 }).run(),
    /step limit/,
  );
  assert.throws(
    () => new OptimizedVM(program, { maxSteps: 1000 }).run(),
    /step limit/,
  );
  assert.throws(
    () => new OptimizedVM(program, { maxSteps: 1000 }).runTyped(),
    /step limit/,
  );
});

test('shape registry transitions are shared and stable', () => {
  const registry = new ShapeRegistry();
  const a = registry.transition(0, 'x');
  const b = registry.transition(0, 'x');
  assert.equal(a, b);
  const ab = registry.transition(a, 'y');
  assert.deepEqual(registry.keysOf(ab), ['x', 'y']);
  assert.equal(registry.slotOf(ab, 'y'), 1);
  assert.equal(registry.slotOf(ab, 'missing'), -1);
  assert.ok(registry.stats().shapes >= 3);
});

test('profiler counts opcodes and finds hot spots', () => {
  const workload = workloadDefinitions(0.01)
    .find((w) => w.name === 'loop-sum');
  const result = profileWorkload(workload);
  assert.equal(result.correct, true);
  assert.ok(result.baseline.totalInstructions > result.optimized.totalInstructions);
  assert.ok(result.comparison.instructionsSaved > 0);
  assert.ok(result.baseline.opcodes.length > 0);
  assert.ok(result.baseline.hotSpots.length > 0);
  const profiler = new Profiler({ sampleEvery: 1 });
  profiler.record('ADD', 'main', 3);
  profiler.record('ADD', 'main', 3);
  profiler.record('JUMP', 'main', 4);
  assert.equal(profiler.total, 3);
  assert.equal(profiler.opcodeReport()[0].op, 'ADD');
  assert.match(profiler.format(), /hot spots/);
});

test('summarize computes median, p95 and ops/sec', () => {
  const stats = summarize([10, 20, 30, 40, 100], 1000);
  assert.equal(stats.medianMs, 30);
  assert.ok(stats.p95Ms > 40);
  assert.ok(Math.abs(stats.opsPerSecond - 1000 / 0.03) < 1);
});

test('raycaster: baseline and optimized framebuffers are identical', () => {
  const scene = createScene();
  const cache = new RaycasterCache(scene);
  for (const [width, height, angle] of [
    [160, 120, 0.6],
    [320, 240, 0.6],
    [320, 240, 2.4],
    [213, 159, -1.1],
  ]) {
    const camera = cameraFromAngle(10.5, 10.5, angle);
    const baseline = renderBaseline(scene, camera, width, height);
    const optimized = renderOptimized(scene, camera, width, height, cache);
    const diff = diffFramebuffers(baseline.framebuffer, optimized.framebuffer);
    assert.equal(diff.identical, true, `${width}x${height} angle=${angle} diff=${diff.differentPixels}`);
    assert.equal(
      hashFramebuffer(baseline.framebuffer),
      hashFramebuffer(optimized.framebuffer),
    );
    assert.deepEqual([...optimized.zbuffer], [...baseline.zbuffer]);
  }
});

test('raycaster: generated maze scene also renders identically', () => {
  const scene = createScene({ generated: true, width: 24, height: 24, seed: 42 });
  const camera = cameraFromAngle(2.5, 2.5, 0.3);
  const baseline = renderBaseline(scene, camera, 200, 150);
  const optimized = renderOptimized(scene, camera, 200, 150);
  assert.equal(diffFramebuffers(baseline.framebuffer, optimized.framebuffer).identical, true);
  const mazeA = generateMaze(16, 16, 7);
  const mazeB = generateMaze(16, 16, 7);
  assert.deepEqual([...mazeA.map], [...mazeB.map]);
});

test('raycaster: framebuffer stats, PPM export, LUT camera', () => {
  const scene = createScene();
  const camera = cameraFromAngleLUT(10.5, 10.5, Math.PI / 3);
  const frame = renderOptimized(scene, camera, 128, 96);
  const stats = framebufferStats(frame.framebuffer);
  assert.equal(stats.pixels, 128 * 96);
  assert.ok(stats.uniqueColors > 10);
  const ppm = framebufferToPPM(frame.framebuffer, 128, 96);
  const header = new TextDecoder().decode(ppm.slice(0, 14));
  assert.match(header, /^P6\n128 96\n255\n/);
  assert.equal(ppm.length, 14 + 128 * 96 * 3);
});

test('raycaster benchmark report contains measured numbers', () => {
  const report = benchmarkRaycaster({
    sizes: [{ width: 320, height: 240 }],
    warmup: 1,
    iterations: 3,
  });
  assert.equal(report.results.length, 1);
  const result = report.results[0];
  assert.equal(result.identical, true);
  assert.ok(result.baseline.medianMs > 0);
  assert.ok(result.optimized.medianMs > 0);
  // Not a fragile timing assertion: optimized must not be an order of
  // magnitude slower than baseline, and 320 columns should be fast.
  assert.ok(result.optimized.medianMs < result.baseline.medianMs * 10);
  assert.ok(result.optimized.medianMs < 16, `optimized ${result.optimized.medianMs}ms`);
  assert.ok(report.cacheBuildMs >= 0);
  assert.ok(report.cacheMemoryBytes > 0);
});

test('full benchmark report (quick) is correct and formatted', () => {
  const report = runBenchmarks({ quick: true, warmup: 1, iterations: 3 });
  assert.equal(report.allCorrect, true);
  assert.ok(report.vm.length >= 7);
  for (const result of report.vm) {
    assert.equal(result.correct, true, result.name);
    assert.ok(result.baseline.medianMs > 0);
    assert.ok(result.optimized.medianMs > 0);
    assert.ok(result.optimized.opsPerSecond > 0);
    assert.ok(result.speedup > 0.1, `${result.name} speedup ${result.speedup}`);
  }
  assert.ok(report.geomeanSpeedup > 0);
  const text = formatBenchmarkReport(report);
  assert.match(text, /baseline vs optimized/);
  assert.match(text, /Raycaster DDA/);
  assert.match(text, /geomean speedup/);
  const json = JSON.parse(JSON.stringify(report));
  assert.equal(json.allCorrect, true);
});

test('selfTest passes', () => {
  const result = selfTest();
  assert.equal(result.ok, true);
  assert.ok(result.checks.length >= 8);
});
