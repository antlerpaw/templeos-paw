import { SeededRNG, clamp } from "./rng.mjs";

export const GRID_ACTIONS = Object.freeze([
  Object.freeze({ name: "up", dr: -1, dc: 0 }),
  Object.freeze({ name: "right", dr: 0, dc: 1 }),
  Object.freeze({ name: "down", dr: 1, dc: 0 }),
  Object.freeze({ name: "left", dr: 0, dc: -1 }),
]);

export const ACTION_UP = 0;
export const ACTION_RIGHT = 1;
export const ACTION_DOWN = 2;
export const ACTION_LEFT = 3;

function keyOf(row, col) {
  return `${row},${col}`;
}

function toCellSet(cells) {
  const set = new Set();
  for (const cell of cells ?? []) {
    if (Array.isArray(cell)) {
      set.add(keyOf(cell[0], cell[1]));
    } else if (cell && typeof cell === "object") {
      set.add(keyOf(cell.row, cell.col));
    } else if (typeof cell === "string") {
      set.add(cell);
    }
  }
  return set;
}

export class GridWorld {
  constructor(options = {}) {
    this.rows = options.rows ?? 5;
    this.cols = options.cols ?? 5;
    if (!Number.isInteger(this.rows) || this.rows <= 0) {
      throw new RangeError("rows must be a positive integer");
    }
    if (!Number.isInteger(this.cols) || this.cols <= 0) {
      throw new RangeError("cols must be a positive integer");
    }
    this.walls = toCellSet(options.walls);
    this.lava = toCellSet(options.lava);
    this.goals = toCellSet(options.goals ?? [[this.rows - 1, this.cols - 1]]);
    this.start = options.start ?? [0, 0];
    this.randomStarts = options.randomStarts ?? null;
    this.slip = options.slip ?? 0;
    if (this.slip < 0 || this.slip > 1) {
      throw new RangeError("slip must lie in [0, 1]");
    }
    this.stepReward = options.stepReward ?? -0.04;
    this.goalReward = options.goalReward ?? 1;
    this.lavaReward = options.lavaReward ?? -1;
    this.wallReward = options.wallReward ?? this.stepReward;
    this.gamma = options.gamma ?? 0.99;
    this.maxSteps = options.maxSteps ?? 200;
    this.lavaTerminal = options.lavaTerminal ?? true;
    this.goalTerminal = options.goalTerminal ?? true;
    this.rng = new SeededRNG(options.seed ?? 1);
    this.numStates = this.rows * this.cols;
    this.numActions = 4;
    this.state = this.indexOf(this.start[0], this.start[1]);
    this.steps = 0;
    this.episodeReturn = 0;
    this.validateLayout();
  }

  validateLayout() {
    for (const setName of ["walls", "lava", "goals"]) {
      for (const key of this[setName]) {
        const [row, col] = key.split(",").map(Number);
        if (!this.inBounds(row, col)) {
          throw new RangeError(`${setName} cell ${key} is out of bounds`);
        }
      }
    }
    for (const key of this.goals) {
      if (this.walls.has(key)) {
        throw new RangeError(`goal ${key} overlaps a wall`);
      }
      if (this.lava.has(key)) {
        throw new RangeError(`goal ${key} overlaps lava`);
      }
    }
    const startKey = keyOf(this.start[0], this.start[1]);
    if (this.walls.has(startKey)) {
      throw new RangeError("start cell overlaps a wall");
    }
  }

  inBounds(row, col) {
    return row >= 0 && row < this.rows && col >= 0 && col < this.cols;
  }

  indexOf(row, col) {
    return row * this.cols + col;
  }

  coordsOf(state) {
    return [Math.floor(state / this.cols), state % this.cols];
  }

  cellKind(row, col) {
    const key = keyOf(row, col);
    if (this.walls.has(key)) {
      return "wall";
    }
    if (this.lava.has(key)) {
      return "lava";
    }
    if (this.goals.has(key)) {
      return "goal";
    }
    return "empty";
  }

  isTerminalState(state) {
    const [row, col] = this.coordsOf(state);
    const kind = this.cellKind(row, col);
    if (kind === "goal") {
      return this.goalTerminal;
    }
    if (kind === "lava") {
      return this.lavaTerminal;
    }
    return false;
  }

  terminalStates() {
    const out = [];
    for (let state = 0; state < this.numStates; state += 1) {
      if (this.isTerminalState(state)) {
        out.push(state);
      }
    }
    return out;
  }

  freeCells() {
    const out = [];
    for (let row = 0; row < this.rows; row += 1) {
      for (let col = 0; col < this.cols; col += 1) {
        if (this.cellKind(row, col) === "empty") {
          out.push([row, col]);
        }
      }
    }
    return out;
  }

  reset(seed) {
    if (seed !== undefined) {
      this.rng = new SeededRNG(seed);
    }
    let start = this.start;
    if (this.randomStarts && this.randomStarts.length > 0) {
      start = this.rng.choice(this.randomStarts);
    }
    this.state = this.indexOf(start[0], start[1]);
    this.steps = 0;
    this.episodeReturn = 0;
    return this.state;
  }

  deterministicOutcome(state, action) {
    const [row, col] = this.coordsOf(state);
    const move = GRID_ACTIONS[action];
    if (!move) {
      throw new RangeError(`invalid action ${action}`);
    }
    const nextRow = row + move.dr;
    const nextCol = col + move.dc;
    if (!this.inBounds(nextRow, nextCol)) {
      return {
        state,
        reward: this.wallReward,
        done: false,
        hitWall: true,
        kind: this.cellKind(row, col),
      };
    }
    const kind = this.cellKind(nextRow, nextCol);
    if (kind === "wall") {
      return {
        state,
        reward: this.wallReward,
        done: false,
        hitWall: true,
        kind,
      };
    }
    const nextState = this.indexOf(nextRow, nextCol);
    let reward = this.stepReward;
    let done = false;
    if (kind === "goal") {
      reward = this.goalReward;
      done = this.goalTerminal;
    } else if (kind === "lava") {
      reward = this.lavaReward;
      done = this.lavaTerminal;
    }
    return { state: nextState, reward, done, hitWall: false, kind };
  }

  transitions(state, action) {
    if (this.isTerminalState(state)) {
      return [{ prob: 1, state, reward: 0, done: true }];
    }
    const outcomes = new Map();
    const addOutcome = (prob, actualAction) => {
      if (prob <= 0) {
        return;
      }
      const result = this.deterministicOutcome(state, actualAction);
      const key = `${result.state}|${result.reward}|${result.done}`;
      const existing = outcomes.get(key);
      if (existing) {
        existing.prob += prob;
      } else {
        outcomes.set(key, {
          prob,
          state: result.state,
          reward: result.reward,
          done: result.done,
        });
      }
    };
    addOutcome(1 - this.slip, action);
    if (this.slip > 0) {
      for (let other = 0; other < this.numActions; other += 1) {
        if (other !== action) {
          addOutcome(this.slip / (this.numActions - 1), other);
        }
      }
    }
    return Array.from(outcomes.values());
  }

  step(action) {
    if (!Number.isInteger(action) || action < 0 || action >= this.numActions) {
      throw new RangeError(`invalid action ${action}`);
    }
    let actualAction = action;
    let slipped = false;
    if (this.slip > 0 && this.rng.bernoulli(this.slip)) {
      const others = [0, 1, 2, 3].filter((a) => a !== action);
      actualAction = this.rng.choice(others);
      slipped = true;
    }
    const outcome = this.deterministicOutcome(this.state, actualAction);
    this.state = outcome.state;
    this.steps += 1;
    this.episodeReturn += outcome.reward;
    const truncated = !outcome.done && this.steps >= this.maxSteps;
    return {
      state: this.state,
      reward: outcome.reward,
      done: outcome.done || truncated,
      terminated: outcome.done,
      truncated,
      info: {
        slipped,
        actualAction,
        hitWall: outcome.hitWall,
        kind: outcome.kind,
        steps: this.steps,
        episodeReturn: this.episodeReturn,
        coords: this.coordsOf(this.state),
      },
    };
  }

  observation(state = this.state) {
    const [row, col] = this.coordsOf(state);
    return [row / Math.max(1, this.rows - 1), col / Math.max(1, this.cols - 1)];
  }

  oneHotObservation(state = this.state) {
    const out = new Array(this.numStates).fill(0);
    out[state] = 1;
    return out;
  }

  manhattanToGoal(state = this.state) {
    const [row, col] = this.coordsOf(state);
    let best = Infinity;
    for (const key of this.goals) {
      const [gr, gc] = key.split(",").map(Number);
      best = Math.min(best, Math.abs(row - gr) + Math.abs(col - gc));
    }
    return best;
  }

  shortestPathLength(fromState = this.indexOf(this.start[0], this.start[1])) {
    const distances = new Array(this.numStates).fill(-1);
    const queue = [fromState];
    distances[fromState] = 0;
    let head = 0;
    while (head < queue.length) {
      const state = queue[head];
      head += 1;
      const [row, col] = this.coordsOf(state);
      if (this.goals.has(keyOf(row, col))) {
        return distances[state];
      }
      for (let action = 0; action < this.numActions; action += 1) {
        const outcome = this.deterministicOutcome(state, action);
        if (outcome.state === state) {
          continue;
        }
        const [nr, nc] = this.coordsOf(outcome.state);
        if (this.lava.has(keyOf(nr, nc))) {
          continue;
        }
        if (distances[outcome.state] === -1) {
          distances[outcome.state] = distances[state] + 1;
          queue.push(outcome.state);
        }
      }
    }
    return Infinity;
  }

  render(policy = null, agentState = this.state) {
    const arrows = ["^", ">", "v", "<"];
    const lines = [];
    for (let row = 0; row < this.rows; row += 1) {
      let line = "";
      for (let col = 0; col < this.cols; col += 1) {
        const state = this.indexOf(row, col);
        const kind = this.cellKind(row, col);
        let ch = ".";
        if (kind === "wall") {
          ch = "#";
        } else if (kind === "lava") {
          ch = "~";
        } else if (kind === "goal") {
          ch = "G";
        }
        if (policy && kind === "empty") {
          ch = arrows[policy[state]] ?? ".";
        }
        if (state === agentState) {
          ch = "@";
        }
        line += ch;
      }
      lines.push(line);
    }
    return lines.join("\n");
  }

  spec() {
    return {
      rows: this.rows,
      cols: this.cols,
      walls: Array.from(this.walls),
      lava: Array.from(this.lava),
      goals: Array.from(this.goals),
      start: Array.from(this.start),
      slip: this.slip,
      stepReward: this.stepReward,
      goalReward: this.goalReward,
      lavaReward: this.lavaReward,
      gamma: this.gamma,
      maxSteps: this.maxSteps,
    };
  }

  clone(seed) {
    const copy = new GridWorld({ ...this.spec(), seed: seed ?? 1 });
    copy.state = this.state;
    copy.steps = this.steps;
    return copy;
  }

  toMDP() {
    return {
      numStates: this.numStates,
      numActions: this.numActions,
      gamma: this.gamma,
      terminals: new Set(this.terminalStates()),
      transitions: (state, action) => this.transitions(state, action),
    };
  }
}

export function makeEmptyRoom(rows = 5, cols = 5, options = {}) {
  return new GridWorld({ rows, cols, ...options });
}

export function makeCliffWorld(options = {}) {
  const cols = options.cols ?? 12;
  const lava = [];
  for (let col = 1; col < cols - 1; col += 1) {
    lava.push([3, col]);
  }
  return new GridWorld({
    rows: 4,
    cols,
    start: [3, 0],
    goals: [[3, cols - 1]],
    lava,
    stepReward: -1,
    goalReward: 0,
    lavaReward: -100,
    lavaTerminal: false,
    maxSteps: 500,
    ...options,
  });
}

export function makeLavaMaze(options = {}) {
  return new GridWorld({
    rows: 6,
    cols: 6,
    start: [0, 0],
    goals: [[5, 5]],
    walls: [[1, 1], [1, 2], [2, 2], [3, 4], [4, 4], [4, 1]],
    lava: [[2, 4], [3, 3], [5, 2], [0, 4]],
    stepReward: -0.05,
    goalReward: 10,
    lavaReward: -10,
    maxSteps: 200,
    ...options,
  });
}

export function makeCorridor(length = 10, options = {}) {
  return new GridWorld({
    rows: 1,
    cols: length,
    start: [0, 0],
    goals: [[0, length - 1]],
    stepReward: -0.1,
    goalReward: 1,
    maxSteps: length * 10,
    ...options,
  });
}

export function makeFrozenLake(options = {}) {
  return new GridWorld({
    rows: 4,
    cols: 4,
    start: [0, 0],
    goals: [[3, 3]],
    lava: [[1, 1], [1, 3], [2, 3], [3, 0]],
    slip: options.slip ?? 0.2,
    stepReward: 0,
    goalReward: 1,
    lavaReward: 0,
    maxSteps: 100,
    ...options,
  });
}

export function parseGridMap(text, options = {}) {
  const lines = text.trim().split(/\r?\n/);
  const rows = lines.length;
  const cols = Math.max(...lines.map((line) => line.length));
  const walls = [];
  const lava = [];
  const goals = [];
  let start = [0, 0];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < lines[row].length; col += 1) {
      const ch = lines[row][col];
      if (ch === "#") {
        walls.push([row, col]);
      } else if (ch === "~" || ch === "L") {
        lava.push([row, col]);
      } else if (ch === "G") {
        goals.push([row, col]);
      } else if (ch === "S" || ch === "@") {
        start = [row, col];
      }
    }
  }
  return new GridWorld({ rows, cols, walls, lava, goals, start, ...options });
}

export function gridDistance(a, b, cols) {
  const ar = Math.floor(a / cols);
  const ac = a % cols;
  const br = Math.floor(b / cols);
  const bc = b % cols;
  return Math.abs(ar - br) + Math.abs(ac - bc);
}

export function clampGridAction(action) {
  return clamp(Math.floor(action), 0, 3);
}
