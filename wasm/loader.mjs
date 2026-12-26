// loader.mjs -- host-side loader for the TempleOS-paw Snake wasm module.
// Works in the browser and in Node (>= 18). No dependencies.
//
//   import { loadSnake } from "./loader.mjs";
//   const snake = await loadSnake("snake.wasm");   // URL / path string
//   // or: await loadSnake(bytes)  (Uint8Array / ArrayBuffer / Buffer)
//   snake.init(1234);
//   snake.setDir(0);            // 0 up, 1 right, 2 down, 3 left
//   const status = snake.step(); // 0 ok, 1 game over, 2 paused,
//                                // 3 ate apple, 4 ate sata andagi
//   const s = snake.state();     // parsed state buffer (see README.md)

export const DIR = Object.freeze({ UP: 0, RIGHT: 1, DOWN: 2, LEFT: 3 });
export const STATUS = Object.freeze({
  OK: 0,
  GAME_OVER: 1,
  PAUSED: 2,
  ATE_APPLE: 3,
  ATE_SATA: 4,
});

const STATE_MAGIC = 0x4b414e53; // "SNAK"
const HEADER_BYTES = 80;

async function toBytes(urlOrBytes) {
  if (urlOrBytes instanceof Uint8Array) return urlOrBytes;
  if (urlOrBytes instanceof ArrayBuffer) return new Uint8Array(urlOrBytes);
  if (typeof urlOrBytes === "string" || urlOrBytes instanceof URL) {
    // Browser: fetch the URL. Node: a plain filesystem path also works
    // when it is not an http(s) URL.
    const text = String(urlOrBytes);
    if (/^https?:\/\//.test(text) || typeof window !== "undefined") {
      const res = await fetch(urlOrBytes);
      if (!res.ok) throw new Error(`loadSnake: fetch ${text} -> ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    }
    const { readFile } = await import("node:fs/promises");
    return new Uint8Array(await readFile(text));
  }
  throw new TypeError(
    "loadSnake: expected a URL/path string, URL, Uint8Array or ArrayBuffer",
  );
}

export async function loadSnake(urlOrBytes) {
  const bytes = await toBytes(urlOrBytes);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const ex = instance.exports;
  if (!ex.memory || typeof ex.init !== "function" || typeof ex.step !== "function") {
    throw new Error("loadSnake: module is missing expected exports");
  }

  // Parse the state buffer documented in snake.c / README.md.
  function state() {
    const ptr = ex.get_state_ptr();
    // Fresh view each call: cheap, and safe if memory ever grows.
    const view = new Int32Array(ex.memory.buffer, ptr, HEADER_BYTES / 4);
    if ((view[0] >>> 0) !== STATE_MAGIC) {
      throw new Error(
        `loadSnake: bad state magic 0x${(view[0] >>> 0).toString(16)} (init() not called?)`,
      );
    }
    const length = view[5];
    const cellView = new Int32Array(
      ex.memory.buffer,
      ptr + HEADER_BYTES,
      length,
    );
    const cells = Array.from(cellView, (c) => ({
      x: c & 0xffff,
      y: (c >> 16) & 0xffff,
    }));
    const apple =
      view[10] >= 0 ? { x: view[10], y: view[11] } : null;
    const sata =
      view[12] >= 0 ? { x: view[12], y: view[13], ttl: view[14] } : null;
    return {
      version: view[1],
      width: view[2],
      height: view[3],
      score: view[4],
      length,
      dir: view[6],
      gameOver: view[7] !== 0,
      paused: view[8] !== 0,
      tick: view[9],
      apple,
      sata,
      applesEaten: view[15],
      won: view[16] !== 0,
      growthPending: view[17],
      sataEaten: view[18],
      head: cells[0] ?? null,
      cells,
    };
  }

  return {
    init: (seed = 1) => ex.init(seed >>> 0),
    step: () => ex.step(),
    setDir: (dir) => ex.set_dir(dir),
    setPaused: (p) => ex.set_paused(p ? 1 : 0),
    togglePause: () => ex.toggle_pause() !== 0,
    score: () => ex.get_score(),
    length: () => ex.get_length(),
    width: () => ex.get_width(),
    height: () => ex.get_height(),
    tick: () => ex.get_tick(),
    gameOver: () => ex.is_game_over() !== 0,
    paused: () => ex.is_paused() !== 0,
    state,
    // Escape hatches for hosts/tests that want the raw module.
    exports: ex,
    memory: ex.memory,
    instance,
  };
}

export default loadSnake;
