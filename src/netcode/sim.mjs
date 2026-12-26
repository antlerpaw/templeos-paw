// Deterministic multiplayer snake simulation.
// Integer-only state, simultaneous movement resolution, seeded food spawns.
// Same seed + same per-frame inputs => identical state and checksum on
// every peer, which is the foundation lockstep / rollback / replay rely on.

import { createRngState, cloneRngState, rngNextInt, rngChance, FnvaHasher } from './rng.mjs';

export const DIR = Object.freeze({ UP: 0, RIGHT: 1, DOWN: 2, LEFT: 3 });
export const DIR_DX = Object.freeze([0, 1, 0, -1]);
export const DIR_DY = Object.freeze([-1, 0, 1, 0]);
export const INPUT_NONE = -1;
export const FOOD = Object.freeze({ NORMAL: 0, BONUS: 1, FEAST: 2 });

export const DEFAULT_CONFIG = Object.freeze({
  width: 32,
  height: 24,
  playerCount: 4,
  seed: 1,
  initialLength: 4,
  foodCount: 3,
  wrapWalls: false,
  bonusChanceNum: 1,
  bonusChanceDen: 8,
  bonusLifetime: 240,
  feastEvery: 600,
  growthPerFood: 1,
  growthPerBonus: 3,
  growthPerFeast: 5,
  scorePerFood: 10,
  scorePerBonus: 50,
  scorePerFeast: 100,
  killScore: 25,
  surviveScorePerFrame: 0,
  maxFrames: 0,
  respawnFrames: 0,
  shrinkEvery: 0,
});

export function normalizeConfig(config = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const intFields = [
    'width', 'height', 'playerCount', 'initialLength', 'foodCount',
    'bonusChanceNum', 'bonusChanceDen', 'bonusLifetime', 'feastEvery',
    'growthPerFood', 'growthPerBonus', 'growthPerFeast', 'scorePerFood',
    'scorePerBonus', 'scorePerFeast', 'killScore', 'surviveScorePerFrame',
    'maxFrames', 'respawnFrames', 'shrinkEvery',
  ];
  for (const f of intFields) {
    if (!Number.isInteger(cfg[f])) throw new TypeError(`config.${f} must be an integer, got ${cfg[f]}`);
  }
  if (cfg.width < 8 || cfg.width > 256) throw new RangeError('config.width must be in [8,256]');
  if (cfg.height < 8 || cfg.height > 256) throw new RangeError('config.height must be in [8,256]');
  if (cfg.playerCount < 1 || cfg.playerCount > 16) throw new RangeError('config.playerCount must be in [1,16]');
  if (cfg.initialLength < 2 || cfg.initialLength > Math.min(cfg.width, cfg.height)) {
    throw new RangeError('config.initialLength out of range');
  }
  if (cfg.foodCount < 0 || cfg.foodCount > 64) throw new RangeError('config.foodCount must be in [0,64]');
  if (cfg.bonusChanceDen <= 0 || cfg.bonusChanceNum < 0 || cfg.bonusChanceNum > cfg.bonusChanceDen) {
    throw new RangeError('config bonus chance must be a fraction in [0,1]');
  }
  cfg.seed = cfg.seed >>> 0;
  cfg.wrapWalls = Boolean(cfg.wrapWalls);
  return Object.freeze(cfg);
}

export function posIndex(cfg, x, y) {
  return y * cfg.width + x;
}
export function posX(cfg, pos) {
  return pos % cfg.width;
}
export function posY(cfg, pos) {
  return Math.floor(pos / cfg.width);
}
export function oppositeDir(dir) {
  return (dir + 2) & 3;
}
export function isValidInput(input) {
  return input === INPUT_NONE || (Number.isInteger(input) && input >= 0 && input <= 3);
}
export function normalizeInput(input) {
  return isValidInput(input) ? input : INPUT_NONE;
}

// Spawn slots spread around the arena, facing the centre. Deterministic for
// a given (width,height,playerCount); bodies trail behind the head.
function spawnSlot(cfg, playerId) {
  const { width: w, height: h, playerCount: n } = cfg;
  const marginX = Math.max(2, Math.floor(w / 6));
  const marginY = Math.max(2, Math.floor(h / 6));
  const slots = [
    { x: marginX, y: marginY, dir: DIR.RIGHT },
    { x: w - 1 - marginX, y: h - 1 - marginY, dir: DIR.LEFT },
    { x: w - 1 - marginX, y: marginY, dir: DIR.DOWN },
    { x: marginX, y: h - 1 - marginY, dir: DIR.UP },
    { x: Math.floor(w / 2), y: marginY, dir: DIR.DOWN },
    { x: Math.floor(w / 2), y: h - 1 - marginY, dir: DIR.UP },
    { x: marginX, y: Math.floor(h / 2), dir: DIR.RIGHT },
    { x: w - 1 - marginX, y: Math.floor(h / 2), dir: DIR.LEFT },
  ];
  if (playerId < slots.length) return slots[playerId];
  // Players 9..16: deterministic ring positions between the main slots.
  const extra = playerId - slots.length;
  const t = extra / Math.max(1, n - slots.length);
  const x = marginX + Math.floor(t * (w - 2 * marginX - 1));
  const top = extra % 2 === 0;
  return { x, y: top ? marginY + 2 : h - 3 - marginY, dir: top ? DIR.DOWN : DIR.UP };
}

function makeSnake(cfg, playerId) {
  const slot = spawnSlot(cfg, playerId);
  const body = [];
  for (let i = 0; i < cfg.initialLength; i++) {
    const x = slot.x - DIR_DX[slot.dir] * i;
    const y = slot.y - DIR_DY[slot.dir] * i;
    body.push(posIndex(cfg, clamp(x, 0, cfg.width - 1), clamp(y, 0, cfg.height - 1)));
  }
  return {
    id: playerId,
    alive: true,
    dir: slot.dir,
    body,
    growPending: 0,
    score: 0,
    kills: 0,
    deaths: 0,
    foodEaten: 0,
    bestLength: body.length,
    deathFrame: -1,
    respawnAt: -1,
    lastInputFrame: -1,
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function createSim(config = {}) {
  const cfg = normalizeConfig(config);
  const state = {
    config: cfg,
    frame: 0,
    rng: createRngState(cfg.seed),
    snakes: [],
    foods: [],
    finished: false,
    winner: -1,
    nextFoodId: 1,
    totalFoodEaten: 0,
  };
  for (let i = 0; i < cfg.playerCount; i++) state.snakes.push(makeSnake(cfg, i));
  for (let i = 0; i < cfg.foodCount; i++) spawnFood(state, FOOD.NORMAL);
  return state;
}

function occupiedSet(state, ignoreTailsOf = null) {
  const occ = new Set();
  for (const snake of state.snakes) {
    if (!snake.alive) continue;
    const limit = ignoreTailsOf && ignoreTailsOf.has(snake.id) && snake.growPending === 0
      ? snake.body.length - 1
      : snake.body.length;
    for (let i = 0; i < limit; i++) occ.add(snake.body[i]);
  }
  return occ;
}

export function freeCells(state) {
  const cfg = state.config;
  const occ = occupiedSet(state);
  for (const food of state.foods) occ.add(food.pos);
  const free = [];
  for (let p = 0; p < cfg.width * cfg.height; p++) if (!occ.has(p)) free.push(p);
  return free;
}

export function spawnFood(state, kind = FOOD.NORMAL) {
  const free = freeCells(state);
  if (!free.length) return null;
  const pos = free[rngNextInt(state.rng, free.length)];
  const food = {
    id: state.nextFoodId++,
    pos,
    kind,
    expiresAt: kind === FOOD.BONUS ? state.frame + state.config.bonusLifetime : -1,
    spawnedAt: state.frame,
  };
  state.foods.push(food);
  return food;
}

function maybeSpawnReplacement(state, eatenKind) {
  const cfg = state.config;
  if (eatenKind === FOOD.FEAST) return;
  const normalCount = state.foods.filter((f) => f.kind === FOOD.NORMAL).length;
  if (normalCount < cfg.foodCount) {
    const kind = cfg.bonusChanceNum > 0 && rngChance(state.rng, cfg.bonusChanceNum, cfg.bonusChanceDen)
      ? FOOD.BONUS
      : FOOD.NORMAL;
    spawnFood(state, kind);
  }
}

export function cloneState(state) {
  return {
    config: state.config,
    frame: state.frame,
    rng: cloneRngState(state.rng),
    snakes: state.snakes.map((s) => ({ ...s, body: s.body.slice() })),
    foods: state.foods.map((f) => ({ ...f })),
    finished: state.finished,
    winner: state.winner,
    nextFoodId: state.nextFoodId,
    totalFoodEaten: state.totalFoodEaten,
  };
}

export function restoreInto(target, snapshot) {
  const copy = cloneState(snapshot);
  target.config = copy.config;
  target.frame = copy.frame;
  target.rng = copy.rng;
  target.snakes = copy.snakes;
  target.foods = copy.foods;
  target.finished = copy.finished;
  target.winner = copy.winner;
  target.nextFoodId = copy.nextFoodId;
  target.totalFoodEaten = copy.totalFoodEaten;
  return target;
}

export function aliveCount(state) {
  let n = 0;
  for (const s of state.snakes) if (s.alive) n++;
  return n;
}

function applyInput(snake, input, frame) {
  if (!snake.alive || input === INPUT_NONE) return;
  snake.lastInputFrame = frame;
  // Reversing into your own neck is ignored (classic snake rule); a length-1
  // snake has no neck, but initialLength >= 2 so this only matters post-shrink.
  if (snake.body.length > 1 && input === oppositeDir(snake.dir)) return;
  snake.dir = input;
}

function nextHeadPos(state, snake) {
  const cfg = state.config;
  const head = snake.body[0];
  let x = posX(cfg, head) + DIR_DX[snake.dir];
  let y = posY(cfg, head) + DIR_DY[snake.dir];
  if (cfg.wrapWalls) {
    x = ((x % cfg.width) + cfg.width) % cfg.width;
    y = ((y % cfg.height) + cfg.height) % cfg.height;
    return { pos: posIndex(cfg, x, y), hitWall: false };
  }
  if (x < 0 || y < 0 || x >= cfg.width || y >= cfg.height) return { pos: -1, hitWall: true };
  return { pos: posIndex(cfg, x, y), hitWall: false };
}

function foodAt(state, pos) {
  for (let i = 0; i < state.foods.length; i++) if (state.foods[i].pos === pos) return i;
  return -1;
}

function killSnake(state, snake, cause, killerId, events) {
  snake.alive = false;
  snake.deaths++;
  snake.deathFrame = state.frame;
  snake.respawnAt = state.config.respawnFrames > 0 ? state.frame + state.config.respawnFrames : -1;
  if (killerId >= 0 && killerId !== snake.id) {
    const killer = state.snakes[killerId];
    killer.kills++;
    killer.score += state.config.killScore;
  }
  events.push({ type: 'death', player: snake.id, cause, killer: killerId, frame: state.frame });
  // Dead snakes drop food along their body every third segment, so a kill
  // feeds the arena. Positions are taken from the body before it is cleared.
  if (cause !== 'wall') {
    for (let i = 2; i < snake.body.length; i += 3) {
      if (foodAt(state, snake.body[i]) === -1) {
        state.foods.push({
          id: state.nextFoodId++, pos: snake.body[i], kind: FOOD.NORMAL,
          expiresAt: -1, spawnedAt: state.frame,
        });
      }
    }
  }
  snake.body = [];
  snake.growPending = 0;
}

function tryRespawn(state, snake, events) {
  const cfg = state.config;
  const fresh = makeSnake(cfg, snake.id);
  const occ = occupiedSet(state);
  for (const p of fresh.body) if (occ.has(p)) return false;
  snake.alive = true;
  snake.dir = fresh.dir;
  snake.body = fresh.body;
  snake.growPending = 0;
  snake.respawnAt = -1;
  events.push({ type: 'respawn', player: snake.id, frame: state.frame });
  return true;
}

// Advance exactly one frame. inputs[playerId] is a DIR or INPUT_NONE.
// Returns the list of events produced this frame (deaths, eats, spawns...).
export function stepSim(state, inputs) {
  const cfg = state.config;
  const events = [];
  if (state.finished) return events;
  if (!Array.isArray(inputs) || inputs.length !== cfg.playerCount) {
    throw new TypeError(`stepSim: expected ${cfg.playerCount} inputs`);
  }
  state.frame++;

  for (const snake of state.snakes) {
    if (!snake.alive && snake.respawnAt >= 0 && state.frame >= snake.respawnAt) {
      if (!tryRespawn(state, snake, events)) snake.respawnAt = state.frame + 10;
    }
  }
  for (const snake of state.snakes) applyInput(snake, normalizeInput(inputs[snake.id]), state.frame);

  // Expire timed bonus food before movement so it cannot be eaten late.
  for (let i = state.foods.length - 1; i >= 0; i--) {
    const f = state.foods[i];
    if (f.expiresAt >= 0 && state.frame >= f.expiresAt) {
      events.push({ type: 'foodExpired', foodId: f.id, kind: f.kind, frame: state.frame });
      state.foods.splice(i, 1);
      if (f.kind === FOOD.BONUS) maybeSpawnReplacement(state, FOOD.NORMAL);
    }
  }
  if (cfg.feastEvery > 0 && state.frame % cfg.feastEvery === 0) {
    const feast = spawnFood(state, FOOD.FEAST);
    if (feast) events.push({ type: 'foodSpawned', foodId: feast.id, kind: FOOD.FEAST, frame: state.frame });
  }

  const movers = state.snakes.filter((s) => s.alive);
  const heads = new Map();
  for (const snake of movers) heads.set(snake.id, nextHeadPos(state, snake));

  // Who is about to eat determines whose tail stays put this frame, which in
  // turn decides whether running into that tail cell is fatal.
  const eating = new Map();
  for (const snake of movers) {
    const { pos, hitWall } = heads.get(snake.id);
    if (!hitWall) {
      const fi = foodAt(state, pos);
      if (fi >= 0) eating.set(snake.id, fi);
    }
  }
  const tailsVacating = new Set();
  for (const snake of movers) {
    if (snake.growPending === 0 && !eating.has(snake.id)) tailsVacating.add(snake.id);
  }
  const bodyOwner = new Map();
  for (const snake of movers) {
    const limit = tailsVacating.has(snake.id) ? snake.body.length - 1 : snake.body.length;
    for (let i = 0; i < limit; i++) bodyOwner.set(snake.body[i], snake.id);
  }

  // Head-on: two or more heads entering one cell. The strictly longest
  // snake survives; ties kill everyone involved.
  const headGroups = new Map();
  for (const snake of movers) {
    const { pos, hitWall } = heads.get(snake.id);
    if (hitWall) continue;
    if (!headGroups.has(pos)) headGroups.set(pos, []);
    headGroups.get(pos).push(snake.id);
  }
  const deaths = new Map();
  for (const snake of movers) {
    const { pos, hitWall } = heads.get(snake.id);
    if (hitWall) {
      deaths.set(snake.id, { cause: 'wall', killer: -1 });
      continue;
    }
    const group = headGroups.get(pos);
    if (group.length > 1) {
      let longest = -1;
      let longestLen = -1;
      let tied = false;
      for (const id of group) {
        const len = state.snakes[id].body.length;
        if (len > longestLen) { longestLen = len; longest = id; tied = false; }
        else if (len === longestLen) tied = true;
      }
      if (tied || snake.id !== longest) {
        deaths.set(snake.id, { cause: 'headOn', killer: tied ? -1 : longest });
        continue;
      }
    }
    const owner = bodyOwner.get(pos);
    if (owner !== undefined) {
      // Running into your own body (excluding the neck cell we filtered by
      // ignoring reverse inputs) or another snake's body is fatal. Note the
      // head cell of another snake is in bodyOwner too: swapping heads is
      // therefore fatal for both, which matches head-on intent.
      deaths.set(snake.id, { cause: owner === snake.id ? 'self' : 'body', killer: owner });
    }
  }

  // Move survivors first so food drops from corpses cannot be eaten the
  // same frame they appear.
  const eatenFoodIdx = new Set();
  for (const snake of movers) {
    if (deaths.has(snake.id)) continue;
    const { pos } = heads.get(snake.id);
    snake.body.unshift(pos);
    const fi = eating.get(snake.id);
    if (fi !== undefined && !eatenFoodIdx.has(fi)) {
      eatenFoodIdx.add(fi);
      const food = state.foods[fi];
      const growth = food.kind === FOOD.BONUS ? cfg.growthPerBonus
        : food.kind === FOOD.FEAST ? cfg.growthPerFeast : cfg.growthPerFood;
      const score = food.kind === FOOD.BONUS ? cfg.scorePerBonus
        : food.kind === FOOD.FEAST ? cfg.scorePerFeast : cfg.scorePerFood;
      snake.growPending += growth;
      snake.score += score;
      snake.foodEaten++;
      state.totalFoodEaten++;
      events.push({
        type: 'eat', player: snake.id, foodId: food.id, kind: food.kind,
        score, frame: state.frame,
      });
    }
    if (snake.growPending > 0) snake.growPending--;
    else snake.body.pop();
    if (snake.body.length > snake.bestLength) snake.bestLength = snake.body.length;
    snake.score += cfg.surviveScorePerFrame;
  }
  if (eatenFoodIdx.size) {
    const eatenKinds = [...eatenFoodIdx].map((i) => state.foods[i].kind);
    state.foods = state.foods.filter((_, i) => !eatenFoodIdx.has(i));
    for (const kind of eatenKinds) maybeSpawnReplacement(state, kind);
  }
  for (const [id, death] of [...deaths.entries()].sort((a, b) => a[0] - b[0])) {
    killSnake(state, state.snakes[id], death.cause, death.killer, events);
  }

  if (cfg.shrinkEvery > 0 && state.frame % cfg.shrinkEvery === 0) {
    for (const snake of state.snakes) {
      if (snake.alive && snake.body.length > 3) snake.body.pop();
    }
  }

  const alive = aliveCount(state);
  const canRespawn = cfg.respawnFrames > 0;
  if (!canRespawn && cfg.playerCount > 1 && alive <= 1) {
    state.finished = true;
    const survivor = state.snakes.find((s) => s.alive);
    state.winner = survivor ? survivor.id : rankPlayers(state)[0].id;
    events.push({ type: 'gameOver', winner: state.winner, frame: state.frame });
  } else if (!canRespawn && cfg.playerCount === 1 && alive === 0) {
    state.finished = true;
    state.winner = 0;
    events.push({ type: 'gameOver', winner: 0, frame: state.frame });
  } else if (cfg.maxFrames > 0 && state.frame >= cfg.maxFrames) {
    state.finished = true;
    state.winner = rankPlayers(state)[0].id;
    events.push({ type: 'gameOver', winner: state.winner, frame: state.frame });
  }
  return events;
}

// Placement order: alive first, then score, length, kills, later death,
// finally lower id for a total deterministic order.
export function rankPlayers(state) {
  return state.snakes.slice().sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    const lenA = a.alive ? a.body.length : a.bestLength;
    const lenB = b.alive ? b.body.length : b.bestLength;
    if (lenB !== lenA) return lenB - lenA;
    if (b.kills !== a.kills) return b.kills - a.kills;
    if (b.deathFrame !== a.deathFrame) return b.deathFrame - a.deathFrame;
    return a.id - b.id;
  });
}

export function placements(state) {
  const ranked = rankPlayers(state);
  const out = new Array(state.snakes.length);
  ranked.forEach((snake, idx) => { out[snake.id] = idx + 1; });
  return out;
}

export function checksumState(state) {
  const h = new FnvaHasher();
  h.uint32(state.frame);
  h.uint32(state.config.width);
  h.uint32(state.config.height);
  h.uint32(state.config.seed);
  for (let i = 0; i < 4; i++) h.uint32(state.rng[i]);
  h.uint32(state.nextFoodId);
  h.uint32(state.totalFoodEaten);
  h.bool(state.finished);
  h.int32(state.winner);
  for (const s of state.snakes) {
    h.uint32(s.id);
    h.bool(s.alive);
    h.uint32(s.dir);
    h.uint32(s.growPending);
    h.int32(s.score);
    h.uint32(s.kills);
    h.uint32(s.deaths);
    h.uint32(s.foodEaten);
    h.uint32(s.bestLength);
    h.int32(s.deathFrame);
    h.int32(s.respawnAt);
    h.uint32(s.body.length);
    for (const p of s.body) h.uint32(p);
  }
  const foods = state.foods.slice().sort((a, b) => a.id - b.id);
  h.uint32(foods.length);
  for (const f of foods) {
    h.uint32(f.id);
    h.uint32(f.pos);
    h.uint32(f.kind);
    h.int32(f.expiresAt);
    h.uint32(f.spawnedAt);
  }
  return h.digest();
}

export function statesEqual(a, b) {
  return checksumState(a) === checksumState(b) && a.frame === b.frame;
}

// A compact human/debug view; also used by tests to diff states.
export function describeState(state) {
  const cfg = state.config;
  const grid = Array.from({ length: cfg.height }, () => new Array(cfg.width).fill('.'));
  for (const f of state.foods) grid[posY(cfg, f.pos)][posX(cfg, f.pos)] = f.kind === FOOD.NORMAL ? '*' : f.kind === FOOD.BONUS ? '$' : '@';
  for (const s of state.snakes) {
    if (!s.alive) continue;
    s.body.forEach((p, i) => {
      grid[posY(cfg, p)][posX(cfg, p)] = i === 0 ? String(s.id % 10) : String.fromCharCode(97 + (s.id % 26));
    });
  }
  return grid.map((row) => row.join('')).join('\n');
}

// Greedy deterministic bot: head for the nearest food, avoid immediate
// death. Used to generate interesting input streams in tests / demos and as
// the prediction fallback flavour. Pure function of state.
export function botInput(state, playerId) {
  const cfg = state.config;
  const snake = state.snakes[playerId];
  if (!snake || !snake.alive) return INPUT_NONE;
  const head = snake.body[0];
  const hx = posX(cfg, head);
  const hy = posY(cfg, head);
  const danger = occupiedSet(state, new Set(state.snakes.filter((s) => s.alive).map((s) => s.id)));
  let bestDir = snake.dir;
  let bestScore = -Infinity;
  for (let dir = 0; dir < 4; dir++) {
    if (snake.body.length > 1 && dir === oppositeDir(snake.dir)) continue;
    let x = hx + DIR_DX[dir];
    let y = hy + DIR_DY[dir];
    if (cfg.wrapWalls) {
      x = ((x % cfg.width) + cfg.width) % cfg.width;
      y = ((y % cfg.height) + cfg.height) % cfg.height;
    } else if (x < 0 || y < 0 || x >= cfg.width || y >= cfg.height) {
      continue;
    }
    const pos = posIndex(cfg, x, y);
    if (danger.has(pos)) continue;
    let nearest = Infinity;
    for (const f of state.foods) {
      const d = Math.abs(posX(cfg, f.pos) - x) + Math.abs(posY(cfg, f.pos) - y);
      if (d < nearest) nearest = d;
    }
    let score = nearest === Infinity ? 0 : -nearest * 10;
    if (dir === snake.dir) score += 3;
    // Small deterministic tie-break wobble so bots do not mirror forever.
    score += ((state.frame * 31 + playerId * 17 + dir * 7) % 5) * 0.01;
    if (score > bestScore) { bestScore = score; bestDir = dir; }
  }
  return bestDir;
}

export function runFrames(state, inputProvider, frames) {
  const allEvents = [];
  const checksums = [];
  for (let i = 0; i < frames; i++) {
    const inputs = [];
    for (let p = 0; p < state.config.playerCount; p++) inputs.push(inputProvider(state.frame + 1, p, state));
    allEvents.push(...stepSim(state, inputs));
    checksums.push(checksumState(state));
    if (state.finished) break;
  }
  return { events: allEvents, checksums };
}
