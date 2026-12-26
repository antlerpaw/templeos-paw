import { SeededRng, VirtualClock, stableStringify, deepEqual } from "./rng.mjs";
import { AssertionError } from "./assertx.mjs";
export class Scenario {
  constructor(name, options = {}) {
    this.name = name;
    this.seed = options.seed ?? 1;
    this.steps = [];
    this.tags = options.tags ?? [];
  }
  given(description, fn) {
    this.steps.push({ phase: "given", description, fn });
    return this;
  }
  when(description, fn) {
    this.steps.push({ phase: "when", description, fn });
    return this;
  }
  then(description, fn) {
    this.steps.push({ phase: "then", description, fn });
    return this;
  }
  and(description, fn) {
    const phase = this.steps[this.steps.length - 1]?.phase ?? "given";
    this.steps.push({ phase, description, fn });
    return this;
  }
  wait(description, ms) {
    this.steps.push({
      phase: "when",
      description: description ?? `wait ${ms}ms`,
      fn: (world) => world.clock.advance(ms),
    });
    return this;
  }
  describe() {
    const lines = [`Scenario: ${this.name} (seed=${this.seed})`];
    for (const step of this.steps) lines.push(`  ${step.phase.toUpperCase()} ${step.description}`);
    return lines.join("\n");
  }
}
export function scenario(name, options) {
  return new Scenario(name, options);
}
export class World {
  constructor(options = {}) {
    this.rng = new SeededRng(options.seed ?? 1);
    this.clock = new VirtualClock(options.startMs ?? 0);
    this.state = { ...(options.initialState ?? {}) };
    this.events = [];
    this.recording = options.record !== false;
  }
  set(key, value) {
    this.state[key] = value;
    this.record("set", { key, value: stableStringify(value) });
    return value;
  }
  get(key, fallback = undefined) {
    return key in this.state ? this.state[key] : fallback;
  }
  emit(type, payload = {}) {
    const event = { type, payload, atMs: this.clock.now(), sequence: this.events.length };
    this.events.push(event);
    return event;
  }
  record(type, payload = {}) {
    if (!this.recording) return null;
    return this.emit(type, payload);
  }
  eventsOfType(type) {
    return this.events.filter((event) => event.type === type);
  }
  snapshotState() {
    return { state: stableStringify(this.state), clockMs: this.clock.now(), rng: this.rng.snapshot(), eventCount: this.events.length };
  }
}
export async function runScenario(scenarioObject, options = {}) {
  const world = options.world ?? new World({ seed: scenarioObject.seed, initialState: options.initialState, startMs: options.startMs });
  const stepResults = [];
  const startedAt = performance.now();
  let failedStep = null;
  for (const [index, step] of scenarioObject.steps.entries()) {
    const stepStart = performance.now();
    try {
      const outcome = await step.fn(world, { index, phase: step.phase });
      if (outcome === false) throw new AssertionError(`step returned false: ${step.description}`, { operator: "scenario.step" });
      stepResults.push({ index, phase: step.phase, description: step.description, status: "passed", durationMs: performance.now() - stepStart, clockMs: world.clock.now() });
    } catch (error) {
      stepResults.push({ index, phase: step.phase, description: step.description, status: "failed", durationMs: performance.now() - stepStart, clockMs: world.clock.now(), error: String(error.stack ?? error.message ?? error) });
      failedStep = step;
      break;
    }
  }
  return {
    name: scenarioObject.name,
    seed: scenarioObject.seed,
    tags: scenarioObject.tags,
    ok: failedStep === null,
    steps: stepResults,
    totalSteps: scenarioObject.steps.length,
    executedSteps: stepResults.length,
    events: world.events,
    finalState: world.state,
    finalClockMs: world.clock.now(),
    durationMs: performance.now() - startedAt,
    world,
  };
}
export async function runScenarios(scenarios, options = {}) {
  const results = [];
  for (const scenarioObject of scenarios) {
    if (options.tag && !scenarioObject.tags.includes(options.tag)) continue;
    results.push(await runScenario(scenarioObject, options));
    if (options.bail && !results[results.length - 1].ok) break;
  }
  return {
    total: results.length,
    passed: results.filter((result) => result.ok).length,
    failed: results.filter((result) => !result.ok).length,
    ok: results.every((result) => result.ok),
    results,
  };
}
export function formatScenarioReport(result) {
  const lines = [`${result.ok ? "PASS" : "FAIL"} scenario "${result.name}" seed=${result.seed} clock=${result.finalClockMs}ms events=${result.events.length}`];
  for (const step of result.steps) {
    lines.push(`  [${step.status === "passed" ? "ok" : "FAIL"}] ${step.phase.toUpperCase()} ${step.description} @${step.clockMs}ms`);
    if (step.error) lines.push(`       ${step.error.split("\n")[0]}`);
  }
  if (result.executedSteps < result.totalSteps) lines.push(`  (${result.totalSteps - result.executedSteps} steps not executed)`);
  return lines.join("\n");
}
export function recordScenario(result) {
  return {
    version: 1,
    name: result.name,
    seed: result.seed,
    steps: result.steps.map((step) => ({ phase: step.phase, description: step.description, status: step.status, clockMs: step.clockMs })),
    events: result.events.map((event) => ({ type: event.type, payload: event.payload, atMs: event.atMs, sequence: event.sequence })),
    finalState: stableStringify(result.finalState),
    finalClockMs: result.finalClockMs,
  };
}
export async function replayScenario(scenarioObject, recording, options = {}) {
  const rerun = await runScenario(scenarioObject, { ...options, initialState: options.initialState });
  const freshRecording = recordScenario(rerun);
  const differences = [];
  if (freshRecording.finalState !== recording.finalState) {
    differences.push({ kind: "finalState", expected: recording.finalState, actual: freshRecording.finalState });
  }
  if (freshRecording.finalClockMs !== recording.finalClockMs) {
    differences.push({ kind: "finalClockMs", expected: recording.finalClockMs, actual: freshRecording.finalClockMs });
  }
  const expectedEvents = recording.events.map((event) => `${event.type}@${event.atMs}:${stableStringify(event.payload)}`);
  const actualEvents = freshRecording.events.map((event) => `${event.type}@${event.atMs}:${stableStringify(event.payload)}`);
  if (!deepEqual(expectedEvents, actualEvents)) {
    differences.push({ kind: "events", expected: expectedEvents, actual: actualEvents });
  }
  return { ok: rerun.ok && differences.length === 0, differences, result: rerun, recording: freshRecording };
}
export class StepLibrary {
  constructor() {
    this.definitions = [];
  }
  define(pattern, fn) {
    const regex = pattern instanceof RegExp ? pattern : new RegExp(`^${pattern.replace(/\{(\w+)\}/g, "(?<$1>[^ ]+)")}$`);
    this.definitions.push({ pattern: String(pattern), regex, fn });
    return this;
  }
  match(text) {
    for (const definition of this.definitions) {
      const found = definition.regex.exec(text);
      if (found) return { fn: definition.fn, groups: found.groups ?? {}, pattern: definition.pattern };
    }
    return null;
  }
  buildScenario(name, lines, options = {}) {
    const built = new Scenario(name, options);
    for (const line of lines) {
      const phaseMatch = line.match(/^(given|when|then|and)\s+(.*)$/i);
      if (!phaseMatch) throw new Error(`scenario line missing phase: ${line}`);
      const phase = phaseMatch[1].toLowerCase();
      const body = phaseMatch[2];
      const matched = this.match(body);
      if (!matched) throw new Error(`no step definition matches: ${body}`);
      const stepFn = (world) => matched.fn(world, matched.groups);
      if (phase === "and") built.and(body, stepFn);
      else built[phase](body, stepFn);
    }
    return built;
  }
}
export function eventually(fn, options = {}) {
  const attempts = options.attempts ?? 100;
  const clock = options.clock ?? null;
  const stepMs = options.stepMs ?? 10;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (fn(attempt)) return attempt;
    if (clock) clock.advance(stepMs);
  }
  throw new AssertionError(`eventually: condition not met after ${attempts} attempts`, { operator: "eventually" });
}
export function deterministicShuffleScenario(items, seed) {
  const rng = new SeededRng(seed);
  return rng.shuffle(items);
}
