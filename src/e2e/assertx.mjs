import { deepEqual, stableStringify } from "./rng.mjs";
export class AssertionError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "AssertionError";
    this.actual = details.actual;
    this.expected = details.expected;
    this.operator = details.operator ?? "assert";
  }
}
function fail(message, actual, expected, operator) {
  throw new AssertionError(message, { actual, expected, operator });
}
function label(message, fallback) {
  return message ? `${message}: ${fallback}` : fallback;
}
export function assertTrue(value, message) {
  if (value !== true) fail(label(message, `expected true, got ${stableStringify(value)}`), value, true, "assertTrue");
  return true;
}
export function assertFalse(value, message) {
  if (value !== false) fail(label(message, `expected false, got ${stableStringify(value)}`), value, false, "assertFalse");
  return true;
}
export function assertTruthy(value, message) {
  if (!value) fail(label(message, `expected truthy, got ${stableStringify(value)}`), value, "truthy", "assertTruthy");
  return true;
}
export function assertFalsy(value, message) {
  if (value) fail(label(message, `expected falsy, got ${stableStringify(value)}`), value, "falsy", "assertFalsy");
  return true;
}
export function assertEqual(actual, expected, message) {
  if (!Object.is(actual, expected)) {
    fail(label(message, `expected ${stableStringify(expected)}, got ${stableStringify(actual)}`), actual, expected, "assertEqual");
  }
  return true;
}
export function assertNotEqual(actual, expected, message) {
  if (Object.is(actual, expected)) {
    fail(label(message, `expected value different from ${stableStringify(expected)}`), actual, expected, "assertNotEqual");
  }
  return true;
}
export function assertDeepEqual(actual, expected, message) {
  if (!deepEqual(actual, expected)) {
    const text = `deep equality failed\n  actual:   ${stableStringify(actual)}\n  expected: ${stableStringify(expected)}`;
    fail(label(message, text), actual, expected, "assertDeepEqual");
  }
  return true;
}
export function assertNotDeepEqual(actual, expected, message) {
  if (deepEqual(actual, expected)) {
    fail(label(message, `expected values to differ, both ${stableStringify(actual)}`), actual, expected, "assertNotDeepEqual");
  }
  return true;
}
export function assertApprox(actual, expected, epsilon = 1e-9, message) {
  if (typeof actual !== "number" || typeof expected !== "number") {
    fail(label(message, "assertApprox needs numbers"), actual, expected, "assertApprox");
  }
  const tolerance = Math.max(epsilon, Math.abs(expected) * epsilon);
  if (!(Math.abs(actual - expected) <= tolerance)) {
    fail(label(message, `expected ${actual} within ${tolerance} of ${expected}`), actual, expected, "assertApprox");
  }
  return true;
}
export function assertInRange(value, min, max, message) {
  if (!(value >= min && value <= max)) {
    fail(label(message, `expected ${value} in [${min}, ${max}]`), value, [min, max], "assertInRange");
  }
  return true;
}
export function assertGreater(actual, threshold, message) {
  if (!(actual > threshold)) fail(label(message, `expected ${actual} > ${threshold}`), actual, threshold, "assertGreater");
  return true;
}
export function assertLess(actual, threshold, message) {
  if (!(actual < threshold)) fail(label(message, `expected ${actual} < ${threshold}`), actual, threshold, "assertLess");
  return true;
}
export function assertType(value, typeName, message) {
  const actualType = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
  if (actualType !== typeName) fail(label(message, `expected type ${typeName}, got ${actualType}`), value, typeName, "assertType");
  return true;
}
export function assertInstanceOf(value, ctor, message) {
  if (!(value instanceof ctor)) {
    fail(label(message, `expected instance of ${ctor?.name ?? "constructor"}`), value, ctor?.name, "assertInstanceOf");
  }
  return true;
}
export function assertIncludes(container, item, message) {
  let found = false;
  if (typeof container === "string") found = container.includes(String(item));
  else if (Array.isArray(container)) found = container.some((entry) => deepEqual(entry, item));
  else if (container instanceof Set) found = container.has(item);
  else if (container instanceof Map) found = container.has(item);
  else fail(label(message, "assertIncludes container must be string/array/Set/Map"), container, item, "assertIncludes");
  if (!found) fail(label(message, `expected ${stableStringify(container)} to include ${stableStringify(item)}`), container, item, "assertIncludes");
  return true;
}
export function assertMatches(text, pattern, message) {
  const regex = pattern instanceof RegExp ? pattern : new RegExp(pattern);
  if (!regex.test(String(text))) {
    fail(label(message, `expected ${JSON.stringify(String(text))} to match ${regex}`), text, String(regex), "assertMatches");
  }
  return true;
}
export function assertLength(value, expectedLength, message) {
  const length = value?.length ?? value?.size;
  if (length !== expectedLength) {
    fail(label(message, `expected length ${expectedLength}, got ${length}`), length, expectedLength, "assertLength");
  }
  return true;
}
export function assertKeys(object, expectedKeys, message) {
  const actualKeys = Object.keys(object ?? {}).sort();
  const wanted = [...expectedKeys].sort();
  if (!deepEqual(actualKeys, wanted)) {
    fail(label(message, `expected keys ${wanted.join(",")}, got ${actualKeys.join(",")}`), actualKeys, wanted, "assertKeys");
  }
  return true;
}
export function assertSubset(actual, expectedSubset, message) {
  for (const [key, value] of Object.entries(expectedSubset)) {
    if (!deepEqual(actual?.[key], value)) {
      fail(label(message, `subset mismatch at ${key}: ${stableStringify(actual?.[key])} !== ${stableStringify(value)}`), actual, expectedSubset, "assertSubset");
    }
  }
  return true;
}
export function assertSorted(values, comparator = (a, b) => (a < b ? -1 : a > b ? 1 : 0), message) {
  for (let i = 1; i < values.length; i++) {
    if (comparator(values[i - 1], values[i]) > 0) {
      fail(label(message, `not sorted at index ${i}: ${stableStringify(values[i - 1])} > ${stableStringify(values[i])}`), values, "sorted", "assertSorted");
    }
  }
  return true;
}
export function assertUnique(values, message) {
  const seen = new Set();
  for (const value of values) {
    const key = stableStringify(value);
    if (seen.has(key)) fail(label(message, `duplicate value ${key}`), values, "unique", "assertUnique");
    seen.add(key);
  }
  return true;
}
export function assertThrows(fn, matcher, message) {
  let thrown = null;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  if (thrown === null) fail(label(message, "expected function to throw, it returned normally"), null, "throw", "assertThrows");
  if (matcher instanceof RegExp && !matcher.test(String(thrown.message ?? thrown))) {
    fail(label(message, `thrown message ${JSON.stringify(thrown.message)} does not match ${matcher}`), thrown, String(matcher), "assertThrows");
  }
  if (typeof matcher === "function" && !(thrown instanceof matcher)) {
    fail(label(message, `expected throw of ${matcher.name}, got ${thrown?.constructor?.name}`), thrown, matcher.name, "assertThrows");
  }
  if (typeof matcher === "string" && !String(thrown.message ?? thrown).includes(matcher)) {
    fail(label(message, `thrown message does not contain ${JSON.stringify(matcher)}`), thrown, matcher, "assertThrows");
  }
  return thrown;
}
export async function assertRejects(asyncFn, matcher, message) {
  let thrown = null;
  try {
    await asyncFn();
  } catch (error) {
    thrown = error;
  }
  if (thrown === null) fail(label(message, "expected async function to reject"), null, "reject", "assertRejects");
  if (matcher instanceof RegExp && !matcher.test(String(thrown.message ?? thrown))) {
    fail(label(message, `rejection ${JSON.stringify(thrown.message)} does not match ${matcher}`), thrown, String(matcher), "assertRejects");
  }
  if (typeof matcher === "function" && !(thrown instanceof matcher)) {
    fail(label(message, `expected rejection of ${matcher.name}`), thrown, matcher.name, "assertRejects");
  }
  return thrown;
}
export function assertEventually(predicate, options = {}) {
  const attempts = options.attempts ?? 50;
  const description = options.description ?? "condition";
  for (let i = 0; i < attempts; i++) {
    if (predicate(i)) return i;
  }
  fail(`expected eventually: ${description} (after ${attempts} attempts)`, false, true, "assertEventually");
  return -1;
}
export class SoftAssertions {
  constructor(name = "soft") {
    this.name = name;
    this.failures = [];
    this.passed = 0;
  }
  check(fn) {
    try {
      fn();
      this.passed += 1;
    } catch (error) {
      this.failures.push(error);
    }
    return this;
  }
  equal(actual, expected, message) {
    return this.check(() => assertEqual(actual, expected, message));
  }
  deepEqual(actual, expected, message) {
    return this.check(() => assertDeepEqual(actual, expected, message));
  }
  true(value, message) {
    return this.check(() => assertTrue(value, message));
  }
  get ok() {
    return this.failures.length === 0;
  }
  report() {
    const lines = [`${this.name}: ${this.passed} passed, ${this.failures.length} failed`];
    for (const failure of this.failures) lines.push(`  - ${failure.message}`);
    return lines.join("\n");
  }
  assertAll() {
    if (!this.ok) throw new AssertionError(this.report(), { operator: "SoftAssertions.assertAll" });
    return true;
  }
}
export function spy(original = () => undefined) {
  const calls = [];
  function wrapped(...args) {
    const record = { args, thisValue: this, result: undefined, error: null, index: calls.length };
    calls.push(record);
    try {
      record.result = original.apply(this, args);
      return record.result;
    } catch (error) {
      record.error = error;
      throw error;
    }
  }
  wrapped.calls = calls;
  wrapped.callCount = () => calls.length;
  wrapped.calledWith = (...expected) => calls.some((call) => deepEqual(call.args, expected));
  wrapped.lastCall = () => calls[calls.length - 1] ?? null;
  wrapped.reset = () => {
    calls.length = 0;
  };
  wrapped.assertCalled = (times) => {
    if (times !== undefined && calls.length !== times) {
      fail(`expected spy called ${times} times, got ${calls.length}`, calls.length, times, "spy.assertCalled");
    }
    if (times === undefined && calls.length === 0) fail("expected spy to be called at least once", 0, ">=1", "spy.assertCalled");
    return true;
  };
  return wrapped;
}
export function stubSequence(values, fallback = undefined) {
  let index = 0;
  const fn = spy(() => {
    if (index < values.length) return values[index++];
    index += 1;
    return fallback;
  });
  fn.remaining = () => Math.max(0, values.length - index);
  return fn;
}
export class TestContext {
  constructor(name) {
    this.name = name;
    this.assertions = 0;
    this.notes = [];
    this.cleanups = [];
  }
  note(text) {
    this.notes.push(String(text));
  }
  onCleanup(fn) {
    this.cleanups.push(fn);
  }
  async runCleanups() {
    const errors = [];
    for (const cleanup of [...this.cleanups].reverse()) {
      try {
        await cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    this.cleanups.length = 0;
    return errors;
  }
  countAssertion() {
    this.assertions += 1;
  }
}
export async function runCases(cases, options = {}) {
  const results = [];
  const startedAt = Date.now();
  for (const testCase of cases) {
    const context = new TestContext(testCase.name);
    const caseStart = performance.now();
    let status = "passed";
    let error = null;
    try {
      if (testCase.skip) status = "skipped";
      else await testCase.run(context);
    } catch (caught) {
      status = "failed";
      error = caught;
    }
    const cleanupErrors = await context.runCleanups();
    if (cleanupErrors.length > 0 && status === "passed") {
      status = "failed";
      error = cleanupErrors[0];
    }
    results.push({
      name: testCase.name,
      status,
      durationMs: performance.now() - caseStart,
      assertions: context.assertions,
      notes: context.notes,
      error: error ? String(error.stack ?? error.message ?? error) : null,
    });
    if (options.bail && status === "failed") break;
  }
  const summary = {
    total: results.length,
    passed: results.filter((r) => r.status === "passed").length,
    failed: results.filter((r) => r.status === "failed").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    durationMs: Date.now() - startedAt,
    results,
  };
  summary.ok = summary.failed === 0;
  return summary;
}
export function formatRunSummary(summary) {
  const lines = [`${summary.passed}/${summary.total} passed, ${summary.failed} failed, ${summary.skipped} skipped (${summary.durationMs}ms)`];
  for (const result of summary.results) {
    const mark = result.status === "passed" ? "ok" : result.status === "skipped" ? "skip" : "FAIL";
    lines.push(`  [${mark}] ${result.name} (${result.durationMs.toFixed(2)}ms)`);
    if (result.error) lines.push(`       ${result.error.split("\n")[0]}`);
  }
  return lines.join("\n");
}
export const expect = (actual) => ({
  toBe: (expected, message) => assertEqual(actual, expected, message),
  toEqual: (expected, message) => assertDeepEqual(actual, expected, message),
  toBeTruthy: (message) => assertTruthy(actual, message),
  toBeFalsy: (message) => assertFalsy(actual, message),
  toContain: (item, message) => assertIncludes(actual, item, message),
  toMatch: (pattern, message) => assertMatches(actual, pattern, message),
  toHaveLength: (length, message) => assertLength(actual, length, message),
  toBeCloseTo: (expected, epsilon, message) => assertApprox(actual, expected, epsilon, message),
  toBeGreaterThan: (threshold, message) => assertGreater(actual, threshold, message),
  toBeLessThan: (threshold, message) => assertLess(actual, threshold, message),
});
