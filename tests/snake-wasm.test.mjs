// Tests for the TempleOS-paw Snake WebAssembly module.
// Run from the repo root:  node --test tests/snake-wasm.test.mjs
// (Build first: ./wasm/build.sh -- the committed snake.wasm is used as-is.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadSnake, DIR, STATUS } from "../wasm/loader.mjs";

const wasmPath = fileURLToPath(new URL("../wasm/snake.wasm", import.meta.url));
const bytes = await readFile(wasmPath);

async function fresh(seed = 42) {
  const snake = await loadSnake(bytes);
  snake.init(seed);
  return snake;
}

test("init: board, snake, score and apple placement", async () => {
  const s = await fresh(42);
  assert.equal(s.width(), 32);
  assert.equal(s.height(), 24);
  assert.equal(s.score(), 0);
  assert.equal(s.length(), 4);
  assert.equal(s.gameOver(), false);
  assert.equal(s.paused(), false);
  assert.equal(s.tick(), 0);

  const st = s.state();
  assert.equal(st.version, 1);
  assert.equal(st.dir, DIR.RIGHT);
  assert.deepEqual(st.head, { x: 16, y: 12 });
  assert.deepEqual(st.cells, [
    { x: 16, y: 12 },
    { x: 15, y: 12 },
    { x: 14, y: 12 },
    { x: 13, y: 12 },
  ]);
  assert.ok(st.apple, "apple placed");
  assert.ok(st.apple.x >= 0 && st.apple.x < 32);
  assert.ok(st.apple.y >= 0 && st.apple.y < 24);
  assert.ok(
    !st.cells.some((c) => c.x === st.apple.x && c.y === st.apple.y),
    "apple not on the snake",
  );
  assert.equal(st.sata, null);
});

test("init is deterministic for a seed (xorshift32 RNG)", async () => {
  const a = await fresh(1234);
  const b = await fresh(1234);
  assert.deepEqual(a.state().apple, b.state().apple);
  // Seed 0 is remapped, not stuck at zero.
  const z = await fresh(0);
  assert.ok(z.state().apple);
});

test("step moves the head and keeps length without food", async () => {
  const s = await fresh();
  s.exports.debug_set_apple(0, 0); // keep food out of the way
  assert.equal(s.step(), STATUS.OK);
  const st = s.state();
  assert.deepEqual(st.head, { x: 17, y: 12 });
  assert.equal(st.length, 4);
  assert.equal(st.tick, 1);
  assert.equal(st.score, 0);
});

test("set_dir turns, but reversing is refused", async () => {
  const s = await fresh();
  s.exports.debug_set_apple(0, 0);
  s.setDir(DIR.LEFT); // reverse of RIGHT: ignored
  s.step();
  assert.deepEqual(s.state().head, { x: 17, y: 12 });

  s.setDir(DIR.UP);
  s.step();
  assert.deepEqual(s.state().head, { x: 17, y: 11 });
  assert.equal(s.state().dir, DIR.UP);

  s.setDir(99); // out of range: ignored, no crash
  s.step();
  assert.deepEqual(s.state().head, { x: 17, y: 10 });
});

test("queued turns cannot combine into a reversal in one tick", async () => {
  const s = await fresh();
  s.exports.debug_set_apple(0, 0);
  // Heading right; queue up then left before stepping. The left turn
  // is legal relative to up, so it applies on the *next* tick rather
  // than reversing the snake into its neck.
  s.setDir(DIR.UP);
  s.setDir(DIR.LEFT);
  s.step();
  assert.deepEqual(s.state().head, { x: 16, y: 11 });
  s.step();
  assert.deepEqual(s.state().head, { x: 15, y: 11 });
  assert.equal(s.gameOver(), false);
});

test("eating an apple: +10 score, +1 length, new apple placed", async () => {
  const s = await fresh();
  assert.equal(s.exports.debug_set_apple(17, 12), 1); // right in front
  assert.equal(s.step(), STATUS.ATE_APPLE);
  assert.equal(s.score(), 10);
  assert.equal(s.length(), 5);
  const st = s.state();
  assert.equal(st.applesEaten, 1);
  assert.ok(st.apple, "replacement apple placed");
  assert.ok(!st.cells.some((c) => c.x === st.apple.x && c.y === st.apple.y));
});

test("debug_set_apple refuses snake cells and out-of-bounds", async () => {
  const s = await fresh();
  assert.equal(s.exports.debug_set_apple(16, 12), 0); // head
  assert.equal(s.exports.debug_set_apple(-1, 0), 0);
  assert.equal(s.exports.debug_set_apple(32, 0), 0);
});

test("sata andagi bonus: +50 score and growth", async () => {
  const s = await fresh();
  s.exports.debug_set_apple(0, 0);
  assert.equal(s.exports.debug_set_sata(17, 12, 60), 1);
  assert.deepEqual(s.state().sata, { x: 17, y: 12, ttl: 60 });
  assert.equal(s.step(), STATUS.ATE_SATA);
  assert.equal(s.score(), 50);
  assert.equal(s.state().sataEaten, 1);
  assert.equal(s.state().sata, null);
  // +2 growth: one segment lands on the eating tick, one is pending.
  assert.equal(s.length(), 5);
  assert.equal(s.state().growthPending, 1);
  s.step();
  assert.equal(s.length(), 6);
});

test("sata andagi appears periodically and expires", async () => {
  const s = await fresh();
  s.exports.debug_set_apple(0, 0);
  s.exports.debug_set_tick(119);
  s.step(); // tick 120: bonus spawns
  const st = s.state();
  assert.ok(st.sata, "sata spawned at tick 120");
  assert.ok(st.sata.ttl > 0 && st.sata.ttl <= 60);
  assert.ok(!st.cells.some((c) => c.x === st.sata.x && c.y === st.sata.y));

  // Expiry: a 1-tick-ttl bonus vanishes after the next step.
  const s2 = await fresh();
  s2.exports.debug_set_apple(0, 0);
  s2.exports.debug_set_sata(5, 5, 1);
  s2.step();
  assert.equal(s2.state().sata, null);
});

test("wall collision ends the game and freezes the snake", async () => {
  const s = await fresh();
  s.exports.debug_set_apple(0, 0);
  let status = STATUS.OK;
  for (let i = 0; i < 64 && status !== STATUS.GAME_OVER; i++) status = s.step();
  assert.equal(status, STATUS.GAME_OVER);
  assert.equal(s.gameOver(), true);
  assert.equal(s.state().head.x, 31); // stopped at the wall, not beyond
  const frozen = s.state();
  assert.equal(s.step(), STATUS.GAME_OVER);
  assert.deepEqual(s.state().cells, frozen.cells);
  assert.equal(s.tick(), frozen.tick);
});

test("self collision ends the game", async () => {
  const s = await fresh();
  // Grow to length 6 by eating two apples straight ahead.
  s.exports.debug_set_apple(17, 12);
  assert.equal(s.step(), STATUS.ATE_APPLE);
  s.exports.debug_set_apple(18, 12);
  assert.equal(s.step(), STATUS.ATE_APPLE);
  assert.equal(s.length(), 6);
  // Loop up, left, down into the body (not the vacating tail).
  s.exports.debug_set_apple(0, 0);
  s.setDir(DIR.UP);
  assert.equal(s.step(), STATUS.OK);
  s.setDir(DIR.LEFT);
  assert.equal(s.step(), STATUS.OK);
  s.setDir(DIR.DOWN);
  assert.equal(s.step(), STATUS.GAME_OVER);
  assert.equal(s.gameOver(), true);
});

test("pause freezes movement until resumed", async () => {
  const s = await fresh();
  s.exports.debug_set_apple(0, 0);
  s.setPaused(true);
  assert.equal(s.paused(), true);
  assert.equal(s.step(), STATUS.PAUSED);
  assert.deepEqual(s.state().head, { x: 16, y: 12 });
  assert.equal(s.tick(), 0);
  assert.equal(s.togglePause(), false);
  assert.equal(s.step(), STATUS.OK);
  assert.deepEqual(s.state().head, { x: 17, y: 12 });
});

test("raw state buffer matches the documented layout", async () => {
  const s = await fresh(7);
  const ptr = s.exports.get_state_ptr();
  const header = new Int32Array(s.memory.buffer, ptr, 20);
  assert.equal(header[0] >>> 0, 0x4b414e53); // magic "SNAK"
  assert.equal(header[1], 1); // version
  assert.equal(header[2], 32); // width
  assert.equal(header[3], 24); // height
  assert.equal(header[4], s.score());
  assert.equal(header[5], s.length());
  const firstCell = new Int32Array(s.memory.buffer, ptr + 80, 1)[0];
  assert.equal(firstCell & 0xffff, 16); // head x
  assert.equal((firstCell >> 16) & 0xffff, 12); // head y
});

test("loader accepts a filesystem path in Node", async () => {
  const s = await loadSnake(wasmPath);
  s.init(1);
  assert.equal(s.length(), 4);
  assert.equal(s.step() === STATUS.GAME_OVER, false);
});

test("re-init resets score, length and game over", async () => {
  const s = await fresh();
  s.exports.debug_set_apple(0, 0);
  for (let i = 0; i < 64 && !s.gameOver(); i++) s.step();
  assert.equal(s.gameOver(), true);
  s.init(99);
  assert.equal(s.gameOver(), false);
  assert.equal(s.score(), 0);
  assert.equal(s.length(), 4);
  assert.equal(s.tick(), 0);
});
