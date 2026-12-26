import { Color } from '../gui/framebuffer.mjs';
import { EventType, Key } from '../gui/events.mjs';
import { Rect, clamp } from '../gui/geometry.mjs';
import {
  DesktopApp, SeededRandom, drawButton, drawStatusBar,
} from './app.mjs';

export const SNAKE_DIRS = Object.freeze({
  up: Object.freeze({ x: 0, y: -1 }),
  down: Object.freeze({ x: 0, y: 1 }),
  left: Object.freeze({ x: -1, y: 0 }),
  right: Object.freeze({ x: 1, y: 0 }),
});
const OPPOSITE = Object.freeze({ up: 'down', down: 'up', left: 'right', right: 'left' });
export const SNAKE_LEVELS = Object.freeze([
  Object.freeze({ name: 'cloud', stepMs: 190, bonusEvery: 6 }),
  Object.freeze({ name: 'paw', stepMs: 150, bonusEvery: 5 }),
  Object.freeze({ name: 'temple', stepMs: 115, bonusEvery: 5 }),
  Object.freeze({ name: 'andagi', stepMs: 88, bonusEvery: 4 }),
  Object.freeze({ name: 'godword', stepMs: 64, bonusEvery: 4 }),
]);

export class SnakeGame {
  constructor(options = {}) {
    this.cols = clamp(Math.floor(options.cols ?? 24), 8, 64);
    this.rows = clamp(Math.floor(options.rows ?? 18), 8, 48);
    this.rng = new SeededRandom(options.seed ?? 0x5a7a);
    this.wrapWalls = !!options.wrapWalls;
    this.level = clamp(Math.floor(options.level ?? 0), 0, SNAKE_LEVELS.length - 1);
    this.highScore = Math.max(0, Math.floor(options.highScore ?? 0));
    this.reset(options.seed);
  }
  reset(seed) {
    if (seed !== undefined) this.rng.reseed(seed);
    const cx = Math.floor(this.cols / 2);
    const cy = Math.floor(this.rows / 2);
    this.snake = [
      { x: cx, y: cy },
      { x: cx - 1, y: cy },
      { x: cx - 2, y: cy },
      { x: cx - 3, y: cy },
    ];
    this.direction = 'right';
    this.pendingDirections = [];
    this.score = 0;
    this.eaten = 0;
    this.bonusEaten = 0;
    this.steps = 0;
    this.alive = true;
    this.won = false;
    this.paused = false;
    this.started = false;
    this.food = null;
    this.bonus = null;
    this.bonusStepsLeft = 0;
    this.placeFood();
    return this.state();
  }
  get head() {
    return this.snake[0];
  }
  get length() {
    return this.snake.length;
  }
  get levelInfo() {
    return SNAKE_LEVELS[this.level];
  }
  get stepMs() {
    return this.levelInfo.stepMs;
  }
  occupied(x, y, ignoreTail = false) {
    const limit = ignoreTail ? this.snake.length - 1 : this.snake.length;
    for (let i = 0; i < limit; i++) {
      if (this.snake[i].x === x && this.snake[i].y === y) return true;
    }
    return false;
  }
  freeCells() {
    const cells = [];
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        if (this.occupied(x, y)) continue;
        if (this.food && this.food.x === x && this.food.y === y) continue;
        if (this.bonus && this.bonus.x === x && this.bonus.y === y) continue;
        cells.push({ x, y });
      }
    }
    return cells;
  }
  placeFood() {
    const free = this.freeCells();
    if (!free.length) {
      this.food = null;
      this.won = true;
      this.alive = false;
      return null;
    }
    this.food = free[this.rng.int(0, free.length - 1)];
    return this.food;
  }
  placeBonus() {
    const free = this.freeCells();
    if (!free.length) return null;
    this.bonus = free[this.rng.int(0, free.length - 1)];
    this.bonusStepsLeft = 42;
    return this.bonus;
  }
  setDirection(direction) {
    if (!SNAKE_DIRS[direction] || !this.alive) return false;
    const last = this.pendingDirections[this.pendingDirections.length - 1] ?? this.direction;
    if (direction === last || direction === OPPOSITE[last]) return false;
    if (this.pendingDirections.length >= 3) this.pendingDirections.shift();
    this.pendingDirections.push(direction);
    this.started = true;
    return true;
  }
  turnLeft() {
    const order = ['up', 'left', 'down', 'right'];
    const current = this.pendingDirections[this.pendingDirections.length - 1] ?? this.direction;
    return this.setDirection(order[(order.indexOf(current) + 1) % 4]);
  }
  turnRight() {
    const order = ['up', 'right', 'down', 'left'];
    const current = this.pendingDirections[this.pendingDirections.length - 1] ?? this.direction;
    return this.setDirection(order[(order.indexOf(current) + 1) % 4]);
  }
  nextHead() {
    const dir = SNAKE_DIRS[this.direction];
    let x = this.head.x + dir.x;
    let y = this.head.y + dir.y;
    if (this.wrapWalls) {
      x = ((x % this.cols) + this.cols) % this.cols;
      y = ((y % this.rows) + this.rows) % this.rows;
    }
    return { x, y };
  }
  step() {
    if (!this.alive || this.paused) return this.state();
    this.started = true;
    if (this.pendingDirections.length) this.direction = this.pendingDirections.shift();
    const next = this.nextHead();
    this.steps++;
    if (!this.wrapWalls && (next.x < 0 || next.y < 0 || next.x >= this.cols || next.y >= this.rows)) {
      return this.die('wall');
    }
    const eatsFood = this.food && next.x === this.food.x && next.y === this.food.y;
    const eatsBonus = this.bonus && next.x === this.bonus.x && next.y === this.bonus.y;
    if (this.occupied(next.x, next.y, !eatsFood && !eatsBonus)) {
      return this.die('self');
    }
    this.snake.unshift(next);
    if (eatsFood) {
      this.eaten++;
      this.score += 10 + this.level * 2;
      this.food = null;
      this.placeFood();
      if (this.eaten % this.levelInfo.bonusEvery === 0 && !this.bonus) this.placeBonus();
      if (this.eaten > 0 && this.eaten % 8 === 0 && this.level < SNAKE_LEVELS.length - 1) this.level++;
    } else if (eatsBonus) {
      this.bonusEaten++;
      this.score += 50;
      this.bonus = null;
      this.bonusStepsLeft = 0;
    } else {
      this.snake.pop();
    }
    if (this.bonus) {
      this.bonusStepsLeft--;
      if (this.bonusStepsLeft <= 0) this.bonus = null;
    }
    if (this.score > this.highScore) this.highScore = this.score;
    return this.state();
  }
  die(cause) {
    this.alive = false;
    this.deathCause = cause;
    if (this.score > this.highScore) this.highScore = this.score;
    return this.state();
  }
  togglePause() {
    if (!this.alive) return false;
    this.paused = !this.paused;
    return this.paused;
  }
  setLevel(level) {
    this.level = clamp(Math.floor(level), 0, SNAKE_LEVELS.length - 1);
    return this.level;
  }
  autopilotDirection() {
    if (!this.alive) return null;
    const target = this.bonus ?? this.food;
    if (!target) return null;
    const options = Object.keys(SNAKE_DIRS)
      .filter((dir) => dir !== OPPOSITE[this.direction])
      .map((dir) => {
        const delta = SNAKE_DIRS[dir];
        const x = this.head.x + delta.x;
        const y = this.head.y + delta.y;
        const inside = x >= 0 && y >= 0 && x < this.cols && y < this.rows;
        const blocked = !inside || this.occupied(x, y, true);
        const distance = Math.abs(target.x - x) + Math.abs(target.y - y);
        return { dir, x, y, blocked, distance };
      })
      .sort((a, b) => Number(a.blocked) - Number(b.blocked) || a.distance - b.distance);
    return options[0]?.dir ?? null;
  }
  state() {
    return {
      snake: this.snake.map((cell) => ({ ...cell })),
      head: { ...this.head },
      direction: this.direction,
      food: this.food ? { ...this.food } : null,
      bonus: this.bonus ? { ...this.bonus } : null,
      score: this.score,
      highScore: this.highScore,
      eaten: this.eaten,
      bonusEaten: this.bonusEaten,
      steps: this.steps,
      alive: this.alive,
      won: this.won,
      paused: this.paused,
      level: this.level,
      levelName: this.levelInfo.name,
      deathCause: this.deathCause ?? null,
    };
  }
  serialize() {
    return {
      cols: this.cols, rows: this.rows, snake: this.snake, direction: this.direction,
      pendingDirections: this.pendingDirections, food: this.food, bonus: this.bonus,
      bonusStepsLeft: this.bonusStepsLeft, score: this.score, highScore: this.highScore,
      eaten: this.eaten, bonusEaten: this.bonusEaten, steps: this.steps,
      alive: this.alive, won: this.won, paused: this.paused, level: this.level,
      wrapWalls: this.wrapWalls, rng: this.rng.serialize(), deathCause: this.deathCause ?? null,
    };
  }
  restore(data) {
    if (!data) return this;
    this.cols = clamp(Math.floor(data.cols ?? this.cols), 8, 64);
    this.rows = clamp(Math.floor(data.rows ?? this.rows), 8, 48);
    if (Array.isArray(data.snake) && data.snake.length) {
      this.snake = data.snake.map((cell) => ({ x: Math.floor(cell.x), y: Math.floor(cell.y) }));
    }
    this.direction = SNAKE_DIRS[data.direction] ? data.direction : 'right';
    this.pendingDirections = Array.isArray(data.pendingDirections)
      ? data.pendingDirections.filter((dir) => SNAKE_DIRS[dir]) : [];
    this.food = data.food ? { x: Math.floor(data.food.x), y: Math.floor(data.food.y) } : null;
    this.bonus = data.bonus ? { x: Math.floor(data.bonus.x), y: Math.floor(data.bonus.y) } : null;
    this.bonusStepsLeft = Math.max(0, Math.floor(data.bonusStepsLeft ?? 0));
    this.score = Math.max(0, Math.floor(data.score ?? 0));
    this.highScore = Math.max(this.highScore, Math.floor(data.highScore ?? 0));
    this.eaten = Math.max(0, Math.floor(data.eaten ?? 0));
    this.bonusEaten = Math.max(0, Math.floor(data.bonusEaten ?? 0));
    this.steps = Math.max(0, Math.floor(data.steps ?? 0));
    this.alive = data.alive !== false;
    this.won = !!data.won;
    this.paused = !!data.paused;
    this.level = clamp(Math.floor(data.level ?? 0), 0, SNAKE_LEVELS.length - 1);
    this.wrapWalls = !!data.wrapWalls;
    this.deathCause = data.deathCause ?? null;
    this.rng.restore(data.rng);
    if (!this.food && this.alive) this.placeFood();
    return this;
  }
}

export class SnakeApp extends DesktopApp {
  constructor(options = {}) {
    super('snake', 'Snake', {
      width: 420, height: 360, minWidth: 320, minHeight: 280,
      iconLabel: 'Snake', iconColor: Color.green,
    });
    this.game = new SnakeGame(options);
    this.accumulatorMs = 0;
    this.autopilot = !!options.autopilot;
    this.savedHighScore = false;
    this.setStatus('arrows or WASD - space pauses');
  }
  onAttach(ctx) {
    const path = '/home/osaka/.snake-highscore';
    try {
      if (ctx?.vfs?.exists(path)) {
        const value = Number.parseInt(ctx.vfs.readText(path), 10);
        if (Number.isFinite(value)) this.game.highScore = Math.max(this.game.highScore, value);
      }
    } catch {
      this.setStatus('high score file unreadable, playing anyway');
    }
  }
  restart(seed) {
    this.game.reset(seed);
    this.accumulatorMs = 0;
    this.savedHighScore = false;
    this.setStatus('new snake, same sky');
    return this.game.state();
  }
  saveHighScore() {
    if (!this.ctx?.vfs) return false;
    try {
      this.ctx.vfs.mkdirp('/home/osaka');
      this.ctx.vfs.writeFile('/home/osaka/.snake-highscore', `${this.game.highScore}\n`);
      this.savedHighScore = true;
      return true;
    } catch {
      return false;
    }
  }
  stepOnce() {
    if (this.autopilot) {
      const dir = this.game.autopilotDirection();
      if (dir) this.game.setDirection(dir);
    }
    const before = this.game.alive;
    const state = this.game.step();
    if (before && !state.alive) {
      this.setStatus(state.won ? 'the whole board is snake now' : `game over (${state.deathCause}) - R restarts`);
      this.saveHighScore();
      this.ctx?.notify?.('snake', `game over, score ${state.score}`);
    } else if (state.alive) {
      this.setStatus(`score ${state.score} - ${state.levelName} - length ${this.game.length}`);
    }
    return state;
  }
  layout(rect) {
    const board = new Rect(rect.x + 8, rect.y + 26, rect.width - 16, rect.height - 72);
    const cell = Math.max(4, Math.floor(Math.min(board.width / this.game.cols, board.height / this.game.rows)));
    const boardWidth = cell * this.game.cols;
    const boardHeight = cell * this.game.rows;
    const boardRect = new Rect(
      rect.x + Math.floor((rect.width - boardWidth) / 2),
      rect.y + 26 + Math.floor(Math.max(0, board.height - boardHeight) / 2),
      boardWidth, boardHeight,
    );
    return {
      board: boardRect,
      cell,
      pauseButton: new Rect(rect.x + 8, rect.bottom - 42, 72, 22),
      restartButton: new Rect(rect.x + 86, rect.bottom - 42, 82, 22),
      autoButton: new Rect(rect.right - 104, rect.bottom - 42, 96, 22),
    };
  }
  handleKey(event) {
    if (event.type !== EventType.KeyDown) return false;
    const key = event.key;
    const lower = key.toLowerCase();
    const directions = {
      ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
      w: 'up', s: 'down', a: 'left', d: 'right',
    };
    if (directions[key] || directions[lower]) {
      if (!this.game.alive) this.restart();
      this.game.paused = false;
      return this.game.setDirection(directions[key] ?? directions[lower]) || true;
    }
    if (key === ' ' || lower === 'p') {
      if (!this.game.alive) this.restart();
      else this.game.togglePause();
      this.setStatus(this.game.paused ? 'paused, snake is dreaming' : 'running');
      return true;
    }
    if (lower === 'r') {
      this.restart();
      return true;
    }
    if (lower === 'g') {
      this.autopilot = !this.autopilot;
      this.setStatus(this.autopilot ? 'autopilot on' : 'autopilot off');
      return true;
    }
    if (key >= '1' && key <= '5') {
      this.game.setLevel(Number(key) - 1);
      this.setStatus(`level ${this.game.levelInfo.name}`);
      return true;
    }
    return false;
  }
  handleMouse(event, local, rect) {
    if (event.type !== EventType.MouseDown) return false;
    const layout = this.layout(rect);
    const point = { x: rect.x + local.x, y: rect.y + local.y };
    if (layout.pauseButton.contains(point.x, point.y)) {
      this.game.togglePause();
      return true;
    }
    if (layout.restartButton.contains(point.x, point.y)) {
      this.restart();
      return true;
    }
    if (layout.autoButton.contains(point.x, point.y)) {
      this.autopilot = !this.autopilot;
      return true;
    }
    if (layout.board.contains(point.x, point.y)) {
      const cellX = Math.floor((point.x - layout.board.x) / layout.cell);
      const cellY = Math.floor((point.y - layout.board.y) / layout.cell);
      const dx = cellX - this.game.head.x;
      const dy = cellY - this.game.head.y;
      if (Math.abs(dx) > Math.abs(dy)) this.game.setDirection(dx > 0 ? 'right' : 'left');
      else if (dy !== 0) this.game.setDirection(dy > 0 ? 'down' : 'up');
      this.game.paused = false;
      return true;
    }
    return false;
  }
  tick(dtMs) {
    if (!this.game.alive || this.game.paused) return false;
    this.accumulatorMs += dtMs;
    let moved = false;
    while (this.accumulatorMs >= this.game.stepMs && this.game.alive) {
      this.accumulatorMs -= this.game.stepMs;
      this.stepOnce();
      moved = true;
    }
    return moved;
  }
  drawCell(fb, layout, cell, color, inset = 1) {
    const x = layout.board.x + cell.x * layout.cell;
    const y = layout.board.y + cell.y * layout.cell;
    fb.fillRect(x + inset, y + inset, Math.max(1, layout.cell - inset * 2),
      Math.max(1, layout.cell - inset * 2), color);
  }
  draw(fb, rect, colors, active) {
    this.beginDraw();
    const layout = this.layout(rect);
    fb.fillRect(rect.x, rect.y, rect.width, rect.height, colors.windowBg);
    fb.drawText(rect.x + 8, rect.y + 8,
      `SCORE ${this.game.score}  BEST ${this.game.highScore}  ${this.game.levelInfo.name.toUpperCase()}`,
      colors.windowText);
    fb.fillRect(layout.board.x - 2, layout.board.y - 2, layout.board.width + 4,
      layout.board.height + 4, colors.border);
    fb.fillRect(layout.board.x, layout.board.y, layout.board.width, layout.board.height, Color.black);
    for (let y = 0; y < this.game.rows; y++) {
      for (let x = 0; x < this.game.cols; x++) {
        if ((x + y) % 2 === 0) {
          fb.setPixel(layout.board.x + x * layout.cell, layout.board.y + y * layout.cell, Color.blue);
        }
      }
    }
    if (this.game.food) {
      this.drawCell(fb, layout, this.game.food, Color.brightRed, 2);
      const fx = layout.board.x + this.game.food.x * layout.cell + Math.floor(layout.cell / 2);
      const fy = layout.board.y + this.game.food.y * layout.cell;
      fb.setPixel(fx, fy + 1, Color.brightGreen);
    }
    if (this.game.bonus) {
      const blink = Math.floor(this.tickCount / 160) % 2 === 0;
      this.drawCell(fb, layout, this.game.bonus, blink ? Color.yellow : Color.brown, 1);
      const bx = layout.board.x + this.game.bonus.x * layout.cell + Math.floor(layout.cell / 2);
      const by = layout.board.y + this.game.bonus.y * layout.cell + Math.floor(layout.cell / 2);
      fb.setPixel(bx, by, Color.white);
    }
    for (let i = this.game.snake.length - 1; i >= 0; i--) {
      const segment = this.game.snake[i];
      const color = i === 0 ? Color.brightGreen : (i % 2 ? Color.green : Color.cyan);
      this.drawCell(fb, layout, segment, this.game.alive ? color : Color.darkGray, i === 0 ? 0 : 1);
    }
    const head = this.game.head;
    const hx = layout.board.x + head.x * layout.cell;
    const hy = layout.board.y + head.y * layout.cell;
    const eye = Math.max(1, Math.floor(layout.cell / 4));
    fb.fillRect(hx + eye, hy + eye, 2, 2, Color.black);
    fb.fillRect(hx + layout.cell - eye - 2, hy + eye, 2, 2, Color.black);
    if (this.game.paused || !this.game.alive) {
      const label = this.game.won ? 'YOU WIN' : this.game.alive ? 'PAUSED' : 'GAME OVER';
      const boxWidth = label.length * 6 + 24;
      const boxX = rect.x + Math.floor((rect.width - boxWidth) / 2);
      const boxY = layout.board.y + Math.floor(layout.board.height / 2) - 14;
      fb.fillRect(boxX, boxY, boxWidth, 28, colors.windowBg);
      fb.bevel(boxX, boxY, boxWidth, 28, colors.borderLight, colors.borderDark, true);
      fb.drawText(boxX + 12, boxY + 11, label, colors.windowText);
    }
    drawButton(fb, layout.pauseButton.x, layout.pauseButton.y, layout.pauseButton.width,
      layout.pauseButton.height, this.game.paused ? 'Resume' : 'Pause', colors);
    drawButton(fb, layout.restartButton.x, layout.restartButton.y, layout.restartButton.width,
      layout.restartButton.height, 'Restart', colors);
    drawButton(fb, layout.autoButton.x, layout.autoButton.y, layout.autoButton.width,
      layout.autoButton.height, this.autopilot ? 'Auto: on' : 'Auto: off', colors,
      { pressed: this.autopilot });
    this.addRegion('board', layout.board);
    drawStatusBar(fb, rect, this.statusText(), colors, active ? 'focused' : '');
  }
  serialize() {
    return { game: this.game.serialize(), autopilot: this.autopilot };
  }
  restore(data) {
    if (!data) return this;
    this.game.restore(data.game);
    this.autopilot = !!data.autopilot;
    return this;
  }
}
