import { Rng } from "./rng.mjs";
export const GRID_ACTIONS = [
  { name: "up", dx: 0, dy: -1 },
  { name: "right", dx: 1, dy: 0 },
  { name: "down", dx: 0, dy: 1 },
  { name: "left", dx: -1, dy: 0 },
];
export class GridWorld {
  constructor(opts = {}) {
    this.width = opts.width ?? 5;
    this.height = opts.height ?? 5;
    this.start = opts.start ?? { x: 0, y: 0 };
    this.goal = opts.goal ?? { x: this.width - 1, y: this.height - 1 };
    this.walls = new Set((opts.walls ?? []).map((w) => `${w.x},${w.y}`));
    this.traps = new Map((opts.traps ?? []).map((t) => [`${t.x},${t.y}`, t.penalty ?? -10]));
    this.rewards = new Map((opts.rewards ?? []).map((t) => [`${t.x},${t.y}`, t.value]));
    this.stepPenalty = opts.stepPenalty ?? -0.04;
    this.goalReward = opts.goalReward ?? 1;
    this.slip = opts.slip ?? 0;
    this.maxSteps = opts.maxSteps ?? 200;
    this.wind = opts.wind ?? null;
    this.rng = new Rng(opts.seed ?? 1);
    this.actionCount = 4;
    this.stateCount = this.width * this.height;
    this.name = opts.name ?? "GridWorld";
    this.reset(opts.seed);
  }
  key(x, y) { return `${x},${y}`; }
  index(x, y) { return y * this.width + x; }
  coords(state) { return { x: state % this.width, y: Math.floor(state / this.width) }; }
  isWall(x, y) { return x < 0 || y < 0 || x >= this.width || y >= this.height || this.walls.has(this.key(x, y)); }
  isGoal(x, y) { return x === this.goal.x && y === this.goal.y; }
  reset(seed) {
    if (seed !== undefined) this.rng = new Rng(seed);
    this.x = this.start.x;
    this.y = this.start.y;
    this.steps = 0;
    this.done = false;
    this.totalReward = 0;
    return this.observe();
  }
  observe() { return this.index(this.x, this.y); }
  observationVector() {
    const v = new Array(this.stateCount).fill(0);
    v[this.observe()] = 1;
    return v;
  }
  coordObservation() {
    return [this.x / Math.max(1, this.width - 1), this.y / Math.max(1, this.height - 1)];
  }
  transitionFrom(x, y, action) {
    const a = GRID_ACTIONS[action];
    if (!a) throw new RangeError(`bad action ${action}`);
    let nx = x + a.dx;
    let ny = y + a.dy;
    if (this.wind) {
      const w = typeof this.wind === "function" ? this.wind(x, y) : this.wind[x] ?? 0;
      ny -= w;
    }
    if (this.isWall(nx, ny)) { nx = x; ny = y; }
    let reward = this.stepPenalty;
    let done = false;
    if (this.isGoal(nx, ny)) { reward = this.goalReward; done = true; }
    const trap = this.traps.get(this.key(nx, ny));
    if (trap !== undefined) { reward = trap; done = true; }
    const bonus = this.rewards.get(this.key(nx, ny));
    if (bonus !== undefined) reward += bonus;
    return { x: nx, y: ny, state: this.index(nx, ny), reward, done };
  }
  transitionProbabilities(state, action) {
    const { x, y } = this.coords(state);
    if (this.isGoal(x, y) || this.traps.has(this.key(x, y))) {
      return [{ prob: 1, nextState: state, reward: 0, done: true }];
    }
    const outcomes = new Map();
    const add = (act, prob) => {
      if (prob <= 0) return;
      const t = this.transitionFrom(x, y, act);
      const k = `${t.state}|${t.reward}|${t.done}`;
      const prev = outcomes.get(k);
      if (prev) prev.prob += prob;
      else outcomes.set(k, { prob, nextState: t.state, reward: t.reward, done: t.done });
    };
    add(action, 1 - this.slip);
    if (this.slip > 0) {
      const others = [0, 1, 2, 3].filter((a) => a !== action);
      for (const a of others) add(a, this.slip / others.length);
    }
    return [...outcomes.values()];
  }
  step(action) {
    if (this.done) throw new Error("step after done; call reset");
    let actual = action;
    if (this.slip > 0 && this.rng.bool(this.slip)) {
      actual = this.rng.choice([0, 1, 2, 3].filter((a) => a !== action));
    }
    const t = this.transitionFrom(this.x, this.y, actual);
    this.x = t.x; this.y = t.y; this.steps++;
    this.totalReward += t.reward;
    const truncated = this.steps >= this.maxSteps && !t.done;
    this.done = t.done || truncated;
    return {
      state: t.state, observation: t.state, reward: t.reward,
      done: this.done, terminated: t.done, truncated,
      info: { x: this.x, y: this.y, steps: this.steps, actualAction: actual, totalReward: this.totalReward },
    };
  }
  render() {
    const rows = [];
    for (let y = 0; y < this.height; y++) {
      let row = "";
      for (let x = 0; x < this.width; x++) {
        if (x === this.x && y === this.y) row += "A";
        else if (this.isGoal(x, y)) row += "G";
        else if (this.walls.has(this.key(x, y))) row += "#";
        else if (this.traps.has(this.key(x, y))) row += "X";
        else if (x === this.start.x && y === this.start.y) row += "S";
        else row += ".";
      }
      rows.push(row);
    }
    return rows.join("\n");
  }
  clone(seed) {
    return new GridWorld({
      width: this.width, height: this.height, start: this.start, goal: this.goal,
      walls: [...this.walls].map((k) => { const [x, y] = k.split(",").map(Number); return { x, y }; }),
      traps: [...this.traps].map(([k, penalty]) => { const [x, y] = k.split(",").map(Number); return { x, y, penalty }; }),
      rewards: [...this.rewards].map(([k, value]) => { const [x, y] = k.split(",").map(Number); return { x, y, value }; }),
      stepPenalty: this.stepPenalty, goalReward: this.goalReward, slip: this.slip,
      maxSteps: this.maxSteps, wind: this.wind, seed: seed ?? this.rng.seed, name: this.name,
    });
  }
  toMDP() {
    const transitions = [];
    for (let s = 0; s < this.stateCount; s++) {
      const perAction = [];
      for (let a = 0; a < this.actionCount; a++) perAction.push(this.transitionProbabilities(s, a));
      transitions.push(perAction);
    }
    return {
      stateCount: this.stateCount, actionCount: this.actionCount, transitions,
      terminal: Array.from({ length: this.stateCount }, (_, s) => {
        const { x, y } = this.coords(s);
        return this.isGoal(x, y) || this.traps.has(this.key(x, y)) || this.walls.has(this.key(x, y));
      }),
      startState: this.index(this.start.x, this.start.y),
    };
  }
}
export function parseGridMap(rows, opts = {}) {
  const height = rows.length;
  const width = Math.max(...rows.map((r) => r.length));
  let start = { x: 0, y: 0 };
  let goal = { x: width - 1, y: height - 1 };
  const walls = []; const traps = []; const rewards = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < rows[y].length; x++) {
      const ch = rows[y][x];
      if (ch === "S") start = { x, y };
      else if (ch === "G") goal = { x, y };
      else if (ch === "#") walls.push({ x, y });
      else if (ch === "X" || ch === "H") traps.push({ x, y, penalty: opts.trapPenalty ?? -1 });
      else if (ch === "*") rewards.push({ x, y, value: opts.bonus ?? 0.5 });
      else if (ch !== "." && ch !== "F" && ch !== " ") throw new Error(`unknown map char ${ch}`);
    }
  }
  return new GridWorld({ width, height, start, goal, walls, traps, rewards, ...opts });
}
export const GRID_MAPS = {
  open5: ["S....", ".....", ".....", ".....", "....G"],
  maze8: ["S...#...", ".##.#.#.", "...#...#", ".#.###.#", ".#.....#", ".#####.#", ".......#", "######.G"],
  corridor: ["S......G"],
  rooms: ["S..#...", "...#.*.", ".......", ".#.#.#.", ".#...#G"],
  frozen4: ["SFFF", "FHFH", "FFFH", "HFFG"],
  frozen8: ["SFFFFFFF", "FFFFFFFF", "FFFHFFFF", "FFFFFHFF", "FFFHFFFF", "FHHFFFHF", "FHFFHFHF", "FFFHFFFG"],
  cliff4x12: ["............", "............", "............", "SXXXXXXXXXXG"],
  donut: ["S....", ".###.", ".#G#.", ".###.", "....."],
  sata: ["S.*....", ".##.#..", "..#.#*.", ".#...#.", ".*.##.G"],
  zigzag: ["S.....", "#####.", "......", ".#####", ".....G"],
};
export function makeGridEnv(name = "open5", opts = {}) {
  const rows = GRID_MAPS[name];
  if (!rows) throw new RangeError(`unknown grid map ${name}`);
  const defaults = {};
  if (name.startsWith("frozen")) Object.assign(defaults, { slip: 0.2, stepPenalty: 0, goalReward: 1, trapPenalty: 0 });
  if (name.startsWith("cliff")) Object.assign(defaults, { stepPenalty: -1, goalReward: 0, trapPenalty: -100 });
  return parseGridMap(rows, { name, ...defaults, ...opts });
}
export function cliffWalking(opts = {}) { return makeGridEnv("cliff4x12", opts); }
export function frozenLake(opts = {}) { return makeGridEnv(opts.size === 8 ? "frozen8" : "frozen4", opts); }
export function windyGridWorld(opts = {}) {
  const wind = [0, 0, 0, 1, 1, 1, 2, 2, 1, 0];
  return new GridWorld({
    width: 10, height: 7, start: { x: 0, y: 3 }, goal: { x: 7, y: 3 },
    stepPenalty: -1, goalReward: 0, wind, maxSteps: 500, name: "WindyGridWorld", ...opts,
  });
}
export function randomGridWorld(seed = 1, opts = {}) {
  const rng = new Rng(seed);
  const width = opts.width ?? rng.intInclusive(4, 9);
  const height = opts.height ?? rng.intInclusive(4, 9);
  const wallProb = opts.wallProb ?? 0.18;
  for (let attempt = 0; attempt < 200; attempt++) {
    const walls = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const isStart = x === 0 && y === 0;
      const isGoal = x === width - 1 && y === height - 1;
      if (!isStart && !isGoal && rng.bool(wallProb)) walls.push({ x, y });
    }
    const env = new GridWorld({ width, height, walls, seed: rng.nextUint32(), ...opts });
    if (gridReachable(env)) return env;
  }
  return new GridWorld({ width, height, seed, ...opts });
}
export function gridReachable(env) {
  const seen = new Set([env.index(env.start.x, env.start.y)]);
  const queue = [{ ...env.start }];
  while (queue.length) {
    const cur = queue.shift();
    if (env.isGoal(cur.x, cur.y)) return true;
    for (const a of GRID_ACTIONS) {
      const nx = cur.x + a.dx; const ny = cur.y + a.dy;
      const idx = env.index(nx, ny);
      if (!env.isWall(nx, ny) && !seen.has(idx)) { seen.add(idx); queue.push({ x: nx, y: ny }); }
    }
  }
  return false;
}
export function shortestPathLength(env) {
  const dist = new Map([[env.index(env.start.x, env.start.y), 0]]);
  const queue = [{ ...env.start }];
  while (queue.length) {
    const cur = queue.shift();
    const d = dist.get(env.index(cur.x, cur.y));
    if (env.isGoal(cur.x, cur.y)) return d;
    for (const a of GRID_ACTIONS) {
      const nx = cur.x + a.dx; const ny = cur.y + a.dy;
      if (env.isWall(nx, ny)) continue;
      const idx = env.index(nx, ny);
      if (!dist.has(idx)) { dist.set(idx, d + 1); queue.push({ x: nx, y: ny }); }
    }
  }
  return Infinity;
}
export class TaxiEnv {
  constructor(opts = {}) {
    this.rng = new Rng(opts.seed ?? 1);
    this.maxSteps = opts.maxSteps ?? 200;
    this.locations = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 4 }, { x: 3, y: 4 }];
    this.wallsEast = new Set(["1,0", "1,1", "2,3", "2,4", "0,3", "0,4"]);
    this.actionCount = 6;
    this.stateCount = 500;
    this.name = "Taxi";
    this.reset(opts.seed);
  }
  encode(x, y, passenger, dest) { return ((x * 5 + y) * 5 + passenger) * 4 + dest; }
  decode(state) {
    const dest = state % 4;
    const passenger = Math.floor(state / 4) % 5;
    const y = Math.floor(state / 20) % 5;
    const x = Math.floor(state / 100);
    return { x, y, passenger, dest };
  }
  reset(seed) {
    if (seed !== undefined) this.rng = new Rng(seed);
    this.x = this.rng.int(5);
    this.y = this.rng.int(5);
    this.passenger = this.rng.int(4);
    do { this.dest = this.rng.int(4); } while (this.dest === this.passenger);
    this.steps = 0; this.done = false;
    return this.encode(this.x, this.y, this.passenger, this.dest);
  }
  step(action) {
    let reward = -1;
    let done = false;
    if (action === 0) this.y = Math.min(4, this.y + 1);
    else if (action === 1) this.y = Math.max(0, this.y - 1);
    else if (action === 2) { if (!this.wallsEast.has(`${this.x},${this.y}`)) this.x = Math.min(4, this.x + 1); }
    else if (action === 3) { if (!this.wallsEast.has(`${this.x - 1},${this.y}`)) this.x = Math.max(0, this.x - 1); }
    else if (action === 4) {
      if (this.passenger < 4 && this.x === this.locations[this.passenger].x && this.y === this.locations[this.passenger].y) this.passenger = 4;
      else reward = -10;
    } else if (action === 5) {
      const atDest = this.x === this.locations[this.dest].x && this.y === this.locations[this.dest].y;
      if (this.passenger === 4 && atDest) { reward = 20; done = true; }
      else if (this.passenger === 4 && this.locations.some((l) => l.x === this.x && l.y === this.y)) {
        this.passenger = this.locations.findIndex((l) => l.x === this.x && l.y === this.y);
      } else reward = -10;
    } else throw new RangeError(`bad action ${action}`);
    this.steps++;
    const truncated = this.steps >= this.maxSteps && !done;
    this.done = done || truncated;
    return { state: this.encode(this.x, this.y, this.passenger, this.dest), reward, done: this.done, terminated: done, truncated, info: { steps: this.steps } };
  }
}
export class BlackjackEnv {
  constructor(opts = {}) {
    this.rng = new Rng(opts.seed ?? 1);
    this.actionCount = 2;
    this.name = "Blackjack";
    this.reset(opts.seed);
  }
  drawCard() { return Math.min(this.rng.intInclusive(1, 13), 10); }
  handValue(hand) {
    let sum = hand.reduce((s, c) => s + c, 0);
    let usableAce = hand.includes(1) && sum + 10 <= 21;
    if (usableAce) sum += 10;
    return { sum, usableAce };
  }
  reset(seed) {
    if (seed !== undefined) this.rng = new Rng(seed);
    this.player = [this.drawCard(), this.drawCard()];
    this.dealer = [this.drawCard(), this.drawCard()];
    this.done = false;
    return this.observe();
  }
  observe() {
    const { sum, usableAce } = this.handValue(this.player);
    return [sum, this.dealer[0], usableAce ? 1 : 0];
  }
  step(action) {
    if (action === 1) {
      this.player.push(this.drawCard());
      const { sum } = this.handValue(this.player);
      if (sum > 21) { this.done = true; return { state: this.observe(), reward: -1, done: true, terminated: true, truncated: false, info: {} }; }
      return { state: this.observe(), reward: 0, done: false, terminated: false, truncated: false, info: {} };
    }
    while (this.handValue(this.dealer).sum < 17) this.dealer.push(this.drawCard());
    const p = this.handValue(this.player).sum;
    const d = this.handValue(this.dealer).sum;
    let reward = 0;
    if (d > 21 || p > d) reward = 1;
    else if (p < d) reward = -1;
    this.done = true;
    return { state: this.observe(), reward, done: true, terminated: true, truncated: false, info: { player: p, dealer: d } };
  }
}
