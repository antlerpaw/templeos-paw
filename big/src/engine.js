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
