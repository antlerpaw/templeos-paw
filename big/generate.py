#!/usr/bin/env python3
import json
import math
import os
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
GEN = SRC / "generated"

WORDS_A = ["cloud", "sata", "paw", "temple", "sleepy", "picnic", "deer", "moon", "school", "afternoon", "cotton", "paper", "star", "tea", "bell", "meadow", "stair", "blanket", "oracle", "stamp"]
WORDS_B = ["clock", "garden", "road", "window", "festival", "drifting", "quiet", "round", "soft", "slow", "bright", "little", "hidden", "warm", "gentle", "sleeping", "waiting", "smiling", "floating", "golden"]
MOODS = ["calm", "sleepy", "holy", "funny", "gentle", "brave", "curious", "patient"]
WAVES = ["square", "triangle", "sine", "sawtooth"]


def v(seed, salt, mod):
    return (seed * 1103515245 + salt * 12345 + 67890) % mod


def name_for(i):
    return f"{WORDS_A[i % len(WORDS_A)]}-{WORDS_B[(i // len(WORDS_A)) % len(WORDS_B)]}-{i:04d}"


def hexcolor(seed, salt):
    r = 32 + v(seed, salt, 224)
    g = 32 + v(seed, salt + 101, 224)
    b = 32 + v(seed, salt + 202, 224)
    return f"#{r:02x}{g:02x}{b:02x}"


def write(path, lines):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return len(lines)


def mode_lines(i):
    n = name_for(i)
    lines = [f"export const mode{i:04d} = {{"]
    lines.append(f'  id: {i},')
    lines.append(f'  slug: "{n}",')
    lines.append(f'  title: "{n.replace("-", " ")} temple snake",')
    lines.append(f'  family: "{WORDS_A[i % len(WORDS_A)]}",')
    lines.append(f'  mood: "{MOODS[i % len(MOODS)]}",')
    scalars = [
        ("gridWidth", 20 + v(i, 1, 28)), ("gridHeight", 14 + v(i, 2, 22)),
        ("stepMs", 90 + v(i, 3, 420)), ("startLength", 3 + v(i, 4, 9)),
        ("appleScore", 5 + v(i, 5, 45)), ("sataScore", 25 + v(i, 6, 125)),
        ("cloudPeriodMs", 6000 + v(i, 7, 36000)), ("cloudRadiusX", 3 + v(i, 8, 9)),
        ("cloudRadiusY", 2 + v(i, 9, 7)), ("swayTurn", 3 + v(i, 10, 18)),
        ("swayDoubleTurn", 8 + v(i, 11, 28)), ("swayAfterApple", 5 + v(i, 12, 22)),
        ("swayBasket", 12 + v(i, 13, 30)), ("calmPerSecond", 2 + v(i, 14, 14)),
        ("shadeCalmPerSecond", 4 + v(i, 15, 20)), ("sunFillMs", 1800 + v(i, 16, 5200)),
        ("shadeDrainMs", 900 + v(i, 17, 3600)), ("spawnEveryMs", 700 + v(i, 18, 2600)),
        ("maxApples", 1 + v(i, 19, 7)), ("targetApples", 4 + v(i, 20, 36)),
        ("sataCarried", 1 + v(i, 21, 5)), ("beepAppleHz", 520 + v(i, 22, 760)),
        ("beepCloudHz", 180 + v(i, 23, 360)), ("beepSataLowHz", 440 + v(i, 24, 440)),
        ("beepSataHighHz", 760 + v(i, 25, 640)), ("seed", 100000 + i * 7919),
        ("difficulty", 1 + v(i, 26, 10)), ("touchTargetPx", 40 + v(i, 27, 32)),
        ("swipeThresholdPx", 12 + v(i, 28, 36)), ("turnBuffer", 1 + v(i, 29, 5)),
        ("blanketWidth", 3 + v(i, 30, 6)), ("blanketHeight", 2 + v(i, 31, 5)),
        ("basketX", 8 + v(i, 32, 24)), ("basketY", 6 + v(i, 33, 18)),
        ("startX", 3 + v(i, 34, 16)), ("startY", 3 + v(i, 35, 14)),
        ("scoreNoSpeedBonus", 1), ("wrapEdges", v(i, 36, 2)),
        ("reverseAllowed", 0), ("pauseAllowed", 1),
    ]
    for key, val in scalars:
        lines.append(f"  {key}: {val},")
    lines.append("  palette: [")
    for c in range(16):
        lines.append(f'    "{hexcolor(i, c * 17)}",')
    lines.append("  ],")
    for label, count, salt in [("spawnPoints", 30, 1000), ("waypoints", 30, 2000), ("hazards", 20, 3000), ("bonuses", 20, 4000)]:
        lines.append(f"  {label}: [")
        for j in range(count):
            x = v(i + j, salt + j, 48)
            y = v(i + j, salt + 500 + j, 36)
            w = 1 + v(i + j, salt + 900 + j, 99)
            lines.append(f"    [{x}, {y}, {w}, {i * 100 + j}],")
        lines.append("  ],")
    lines.append("  rules: [")
    for j in range(20):
        a = WORDS_A[(i + j) % len(WORDS_A)]
        b = WORDS_B[(i + j * 3) % len(WORDS_B)]
        lines.append(f'    "rule {i}-{j}: follow the {a} {b}, wait {2 + v(i, j, 40)} beats, keep sata safe",')
    lines.append("  ],")
    lines.append("  tick(state) {")
    lines.append(f"    const drift = (state.tick + {i}) % {3 + v(i, 77, 17)};")
    lines.append(f"    const sway = Math.max(0, state.sway - this.calmPerSecond + drift);")
    lines.append(f"    return {{ tick: state.tick + 1, score: state.score + drift, sway, modeId: {i} }};")
    lines.append("  },")
    lines.append("  describe() {")
    lines.append(f'    return "{n}: collect apples in cloud shade, carry sata andagi, reach the blanket";')
    lines.append("  },")
    lines.append("};")
    lines.append(f"export default mode{i:04d};")
    return lines


def level_lines(i):
    lines = [f"export const level{i:04d} = {{"]
    lines.append(f"  id: {i},")
    lines.append(f'  slug: "level-{name_for(i)}",')
    lines.append(f"  width: 64,")
    lines.append(f"  height: 40,")
    lines.append(f"  seed: {500000 + i * 104729},")
    lines.append(f"  start: [{v(i, 1, 60)}, {v(i, 2, 36)}],")
    lines.append(f"  goal: [{v(i, 3, 60)}, {v(i, 4, 36)}],")
    lines.append("  tiles: [")
    chars = ".#~*o=+-"
    for y in range(40):
        row = "".join(chars[(x * x + y * 7 + i * 13 + x * y) % len(chars)] for x in range(64))
        lines.append(f'    "{row}",')
    lines.append("  ],")
    lines.append("  entities: [")
    for j in range(40):
        lines.append(f'    {{ kind: "{WORDS_A[(i + j) % 20]}", x: {v(i + j, j, 64)}, y: {v(i + j, j + 50, 40)}, hp: {1 + v(i, j, 20)}, id: {i * 100 + j} }},')
    lines.append("  ],")
    lines.append("  triggers: [")
    for j in range(30):
        lines.append(f'    {{ at: [{v(i + j, j + 90, 64)}, {v(i + j, j + 91, 40)}], action: "{WORDS_B[(i + j) % 20]}-{j}", delayMs: {100 + v(i, j, 4000)}, id: {i * 100 + j} }},')
    lines.append("  ],")
    lines.append("  tileAt(x, y) {")
    lines.append("    return this.tiles[y % this.height][x % this.width];")
    lines.append("  },")
    lines.append("};")
    lines.append(f"export default level{i:04d};")
    return lines


def sprite_lines(i):
    lines = [f"export const sprite{i:04d} = {{"]
    lines.append(f"  id: {i},")
    lines.append(f'  slug: "sprite-{name_for(i)}",')
    lines.append("  width: 48,")
    lines.append("  height: 32,")
    lines.append("  palette: [")
    for c in range(16):
        lines.append(f'    "{hexcolor(i + 9000, c * 29)}",')
    lines.append("  ],")
    lines.append("  frames: [")
    chars = "0123456789abcdef"
    for f in range(3):
        lines.append("    [")
        for y in range(32):
            row = "".join(chars[(x // 3 + y // 2 + f * 5 + i + (x * y) // 17) % 16] for x in range(48))
            lines.append(f'      "{row}",')
        lines.append("    ],")
    lines.append("  ],")
    lines.append("  pixel(frame, x, y) {")
    lines.append("    return this.palette[parseInt(this.frames[frame % 3][y % 32][x % 48], 16)];")
    lines.append("  },")
    lines.append("};")
    lines.append(f"export default sprite{i:04d};")
    return lines


def song_lines(i):
    scale = [262, 294, 330, 349, 392, 440, 494, 523, 587, 659, 698, 784]
    lines = [f"export const song{i:04d} = {{"]
    lines.append(f"  id: {i},")
    lines.append(f'  slug: "song-{name_for(i)}",')
    lines.append(f"  bpm: {52 + v(i, 1, 110)},")
    lines.append(f'  wave: "{WAVES[i % 4]}",')
    lines.append("  notes: [")
    for j in range(120):
        freq = scale[(i + j * 3 + (j // 8)) % len(scale)] * (1 + ((i + j) % 3 == 0))
        dur = 90 + v(i + j, j, 520)
        gap = v(i + j, j + 40, 180)
        lines.append(f"    [{freq}, {dur}, {gap}, {j % 4}, {i * 1000 + j}],")
    lines.append("  ],")
    lines.append("  totalMs() {")
    lines.append("    return this.notes.reduce((sum, n) => sum + n[1] + n[2], 0);")
    lines.append("  },")
    lines.append("};")
    lines.append(f"export default song{i:04d};")
    return lines


def doc_lines(i):
    lines = [f"export const doc{i:04d} = {{"]
    lines.append(f"  id: {i},")
    lines.append(f'  slug: "doldoc-{name_for(i)}",')
    lines.append("  sections: [")
    for j in range(80):
        a = WORDS_A[(i + j) % 20]
        b = WORDS_B[(i + j * 7) % 20]
        lines.append(f'    {{ heading: "{a} {b} {i}-{j}", body: "the {a} waits by the {b} temple, page {j} of doc {i}, stamp poczekac", color: {j % 16}, link: "doc-{(i + j) % 40:04d}" }},')
    lines.append("  ],")
    lines.append("  render() {")
    lines.append('    return this.sections.map((s) => `{h2}${s.heading}{/h2}${s.body}`).join("\\n");')
    lines.append("  },")
    lines.append("};")
    lines.append(f"export default doc{i:04d};")
    return lines


def oracle_lines(i):
    lines = [f"export const oracle{i:04d} = {{"]
    lines.append(f"  id: {i},")
    lines.append(f'  slug: "oracle-{name_for(i)}",')
    lines.append("  entries: [")
    for j in range(100):
        a = WORDS_A[(i * 3 + j) % 20]
        b = WORDS_B[(i + j * 11) % 20]
        lines.append(f'    {{ id: {i * 1000 + j}, text: "poczekaj powoli, {a} {b} number {i}-{j}, sata andagi safe", mood: "{MOODS[(i + j) % 8]}", color: {j % 16} }},')
    lines.append("  ],")
    lines.append("  pick(seed) {")
    lines.append("    return this.entries[Math.abs(seed) % this.entries.length];")
    lines.append("  },")
    lines.append("};")
    lines.append(f"export default oracle{i:04d};")
    return lines


def paw_lines(i):
    lines = [f"module temple_{i:04d}"]
    for j in range(200):
        a = 1 + v(i + j, j, 997)
        b = 1 + v(i + j, j + 31, 89)
        lines.append(f"fn paw_{i:04d}_{j:03d}(x) {{ return (x * {a} + {b}) % {1000 + j}; }}")
    lines.append(f"fn temple_{i:04d}_total(x) {{ return paw_{i:04d}_000(x) + paw_{i:04d}_199(x); }}")
    return lines


ENGINE = r'''
export function xorshift32(seed) {
  let x = (seed >>> 0) || 0x9e3779b9;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return x >>> 0;
}
export function seededPick(items, seed) {
  return items[xorshift32(seed) % items.length];
}
export class Beeper {
  constructor() { this.muted = false; this.log = []; }
  beep(freq, ms) { if (!this.muted) this.log.push([freq, ms]); return [freq, ms]; }
  toggleMute() { this.muted = !this.muted; return this.muted; }
}
export class SnakeGame {
  constructor(mode) {
    this.mode = mode;
    this.body = [[mode.startX, mode.startY]];
    this.dir = [1, 0];
    this.score = 0;
    this.sway = 0;
    this.tickCount = 0;
    this.apples = mode.spawnPoints.slice(0, mode.maxApples);
  }
  turn(dx, dy) {
    if (dx === -this.dir[0] && dy === -this.dir[1]) return false;
    this.dir = [dx, dy];
    this.sway += this.mode.swayTurn;
    return true;
  }
  step() {
    const head = [this.body[0][0] + this.dir[0], this.body[0][1] + this.dir[1]];
    this.body.unshift(head);
    const ate = this.apples.some((a) => a[0] === head[0] && a[1] === head[1]);
    if (ate) this.score += this.mode.appleScore; else this.body.pop();
    this.tickCount += 1;
    this.sway = Math.max(0, this.sway - this.mode.calmPerSecond);
    return { head, score: this.score, sway: this.sway, tick: this.tickCount };
  }
}
export function renderDolDoc(doc) {
  return doc.sections.map((s) => `[${s.color}] ${s.heading}: ${s.body}`).join("\n");
}
export function createEngine(registry) {
  return {
    registry,
    beeper: new Beeper(),
    modeCount: registry.modes.length,
    levelCount: registry.levels.length,
    spriteCount: registry.sprites.length,
    songCount: registry.songs.length,
    docCount: registry.docs.length,
    oracleCount: registry.oracles.length,
    startSnake(index) { return new SnakeGame(registry.modes[index % registry.modes.length]); },
    oracle(seed) { return seededPick(registry.oracles, seed).pick(seed); },
    songMs(index) { return registry.songs[index % registry.songs.length].totalMs(); },
  };
}
'''.strip().splitlines()


def main():
    if GEN.exists():
        shutil.rmtree(GEN)
    paw_dir = ROOT / "pawlang"
    if paw_dir.exists():
        shutil.rmtree(paw_dir)
    groups = []
    specs = [
        ("modes", 350, mode_lines), ("levels", 120, level_lines),
        ("sprites", 80, sprite_lines), ("songs", 60, song_lines),
        ("docs", 40, doc_lines), ("oracles", 20, oracle_lines),
    ]
    singular = {"modes": "mode", "levels": "level", "sprites": "sprite", "songs": "song", "docs": "doc", "oracles": "oracle"}
    for group, count, fn in specs:
        names = []
        for i in range(count):
            name = f"{singular[group]}{i:04d}"
            write(GEN / group / f"{name}.js", fn(i))
            names.append(name)
        groups.append((group, names))
    paw_names = []
    for i in range(25):
        write(paw_dir / f"temple_{i:04d}.paw", paw_lines(i))
        paw_names.append(f"pawlang/temple_{i:04d}.paw")
    write(SRC / "engine.js", ENGINE)
    reg = []
    for group, names in groups:
        for name in names:
            reg.append(f'import {{ {name} }} from "./generated/{group}/{name}.js";')
    reg.append("export const registry = {")
    for group, names in groups:
        reg.append(f"  {group}: [")
        for name in names:
            reg.append(f"    {name},")
        reg.append("  ],")
    reg.append("  pawFiles: [")
    for p in paw_names:
        reg.append(f'    "{p}",')
    reg.append("  ],")
    reg.append("};")
    reg.append("export default registry;")
    write(SRC / "registry.js", reg)
    write(ROOT / "index.js", [
        'import { createEngine } from "./src/engine.js";',
        'import { registry } from "./src/registry.js";',
        "export const engine = createEngine(registry);",
        "export { registry };",
        "export default engine;",
    ])
    tests = [
        'import assert from "node:assert/strict";',
        'import { engine, registry } from "../index.js";',
        "assert.equal(registry.modes.length, 350);",
        "assert.equal(registry.levels.length, 120);",
        "assert.equal(registry.sprites.length, 80);",
        "assert.equal(registry.songs.length, 60);",
        "assert.equal(registry.docs.length, 40);",
        "assert.equal(registry.oracles.length, 20);",
        "assert.equal(registry.pawFiles.length, 25);",
    ]
    for group, names in groups:
        for idx, name in enumerate(names):
            tests.append(f"assert.equal(registry.{group}[{idx}].id, {idx});")
            tests.append(f'assert.ok(registry.{group}[{idx}].slug.includes("-"));')
    tests.append("const game = engine.startSnake(0);")
    tests.append("assert.ok(game.step().tick === 1);")
    tests.append("assert.ok(engine.oracle(42).text.includes('sata'));")
    tests.append("assert.ok(engine.songMs(0) > 0);")
    tests.append('console.log("templeos-100k tests ok", engine.modeCount, engine.levelCount);')
    write(ROOT / "tests" / "generated.test.js", tests)
    (ROOT / "package.json").write_text(json.dumps({"name": "templeos-100k", "type": "module", "private": True}, indent=2) + "\n")
    print("generated", sum(len(n) for _, n in groups), "js modules +", len(paw_names), "paw files")


if __name__ == "__main__":
    main()
