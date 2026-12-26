import { parseAsciiLevel, parseJsonLevel, Tile, TILE_SIZE, tileDef, validateLevel } from "./tiles.mjs";
import { loadBuiltinLevel, gradeForRun } from "./levels.mjs";
import { Player, normalizeInput } from "./player.mjs";
import { enemiesFromEntities, Enemy } from "./enemies.mjs";
import { CollectibleManager, ScoreKeeper, GameTimer, AchievementTracker } from "./collectibles.mjs";
import { Camera, buildParallax, parallaxDrawList, themeFor } from "./camera.mjs";
import { ParticleSystem } from "./particles.mjs";
import { MovingPlatform, platformFromEntity, carryRiders, overlappingHazards, bodiesOverlap } from "./physics.mjs";
import { ReplayRecorder, ReplayPlayer, SpeedrunTimer, serializeSave, deserializeSave, hashGameState } from "./replay.mjs";
import { clamp, rectsOverlap } from "./math.mjs";
export const FIXED_DT = 1 / 60;
export const GameState = Object.freeze({
  Playing: "playing",
  Won: "won",
  GameOver: "gameOver",
  Paused: "paused",
});
function coerceLevel(levelInput) {
  if (typeof levelInput === "number" || (typeof levelInput === "string" && !levelInput.includes("\n"))) {
    try {
      return loadBuiltinLevel(levelInput);
    } catch {
      if (typeof levelInput === "number") {
        throw new RangeError(`unknown builtin level index: ${levelInput}`);
      }
    }
  }
  if (typeof levelInput === "string") {
    return parseAsciiLevel(levelInput.split("\n"), { id: "custom-ascii" });
  }
  if (levelInput && levelInput.map && levelInput.entities) {
    return levelInput;
  }
  if (levelInput && Array.isArray(levelInput.rows)) {
    if (levelInput.level && levelInput.level.map) {
      return levelInput.level;
    }
    return parseJsonLevel(levelInput);
  }
  throw new TypeError("level input must be an index, id, ASCII text, rows object, or parsed level");
}
export class Game {
  constructor(levelInput = 0, options = {}) {
    this.level = coerceLevel(levelInput);
    this.levelInput = levelInput;
    this.options = options;
    this.fixedDt = options.fixedDt ?? FIXED_DT;
    this.accumulator = 0;
    this.frame = 0;
    this.state = GameState.Playing;
    this.lives = options.lives ?? 3;
    this.deaths = 0;
    this.events = [];
    this.spawnQueue = [];
    const spawn = this.level.spawn;
    this.player = new Player(spawn.x - 6, spawn.y - 7, options.playerConfig ?? {});
    this.player.setSpawn(spawn.x - 6, spawn.y - 7);
    this.enemies = enemiesFromEntities(this.level.entities);
    this.collectibles = new CollectibleManager(this.level.entities);
    this.score = new ScoreKeeper();
    this.score.totalCoins = this.collectibles.totalCoins;
    this.timer = new GameTimer(options.timeLimit ?? this.level.timeLimit ?? null);
    this.speedrun = new SpeedrunTimer(options.splitNames ?? ["checkpoint", "boss", "goal"]);
    this.speedrun.start(options.personalBest ?? null);
    this.camera = new Camera(options.camera ?? {});
    this.camera.setBounds(this.level.map.pixelWidth, this.level.map.pixelHeight);
    this.camera.snapTo(this.player.center.x, this.player.center.y);
    this.parallax = buildParallax(this.level.theme, options.seed ?? this.level.seed ?? 7, this.level.map.pixelWidth);
    this.particles = new ParticleSystem({ seed: options.seed ?? this.level.id });
    this.platforms = this.buildPlatforms();
    this.springs = this.level.entities.filter((entity) => entity.kind === "spring");
    this.signs = this.level.entities.filter((entity) => entity.kind === "sign");
    this.achievements = new AchievementTracker(options.unlockedAchievements ?? []);
    this.recorder = options.record ? new ReplayRecorder({ levelId: this.level.id, seed: options.seed ?? null }) : null;
    this.bossDefeated = !this.level.requireBoss;
    this.goalReached = false;
    this.winBonus = 0;
    this.grade = null;
    this.hazardCooldown = 0;
    this.validation = validateLevel(this.level);
    this.emit({ type: "levelStarted", levelId: this.level.id, name: this.level.name });
  }
  buildPlatforms() {
    const platforms = [];
    for (const entity of this.level.entities) {
      if (entity.kind === "movingH" || entity.kind === "movingV") {
        platforms.push(platformFromEntity(entity));
      }
    }
    for (const spec of this.level.movingPlatformSpecs ?? []) {
      platforms.push(new MovingPlatform(spec));
    }
    for (const spec of this.options.movingPlatforms ?? []) {
      platforms.push(spec instanceof MovingPlatform ? spec : new MovingPlatform(spec));
    }
    return platforms;
  }
  emit(event) {
    this.events.push({ frame: this.frame, ...event });
    return event;
  }
  drainEvents() {
    const drained = this.events;
    this.events = [];
    return drained;
  }
  pause() {
    if (this.state === GameState.Playing) {
      this.state = GameState.Paused;
      this.emit({ type: "paused" });
    }
  }
  resume() {
    if (this.state === GameState.Paused) {
      this.state = GameState.Playing;
      this.emit({ type: "resumed" });
    }
  }
  advance(frameDt, inputOrFn) {
    if (this.state === GameState.Paused) {
      return 0;
    }
    const capped = clamp(frameDt, 0, 0.25);
    this.accumulator += capped;
    let steps = 0;
    while (this.accumulator >= this.fixedDt) {
      const input = typeof inputOrFn === "function" ? inputOrFn(this.frame) : inputOrFn;
      this.step(input);
      this.accumulator -= this.fixedDt;
      steps += 1;
      if (steps > 15) {
        this.accumulator = 0;
        break;
      }
    }
    return steps;
  }
  step(rawInput = {}) {
    if (this.state !== GameState.Playing) {
      return this.state;
    }
    const input = normalizeInput(rawInput);
    if (this.recorder) {
      this.recorder.record(input, this.frame);
    }
    const stepEvents = [];
    this.frame += 1;
    this.hazardCooldown = Math.max(0, this.hazardCooldown - this.fixedDt);
    for (const platform of this.platforms) {
      platform.update(this.fixedDt);
    }
    const riders = [this.player.body, ...this.enemies.filter((enemy) => enemy.alive).map((enemy) => enemy.body)];
    carryRiders(this.platforms, riders);
    this.player.update(input, this.fixedDt, {
      map: this.level.map,
      platforms: this.platforms,
      events: stepEvents,
    });
    this.handleSprings(input, stepEvents);
    this.handleDoors(stepEvents);
    this.handleHazards(stepEvents);
    for (const enemy of this.enemies) {
      enemy.update(this.fixedDt, {
        map: this.level.map,
        platforms: this.platforms,
        player: this.player,
        events: stepEvents,
        spawnQueue: this.spawnQueue,
      });
    }
    this.flushSpawnQueue(stepEvents);
    this.handleEnemyContact(input, stepEvents);
    this.collectibles.update(this.fixedDt, this.player, {
      events: stepEvents,
      score: this.score,
      addLife: (amount) => {
        this.lives += amount;
        stepEvents.push({ type: "extraLife", lives: this.lives });
      },
    });
    this.score.update(this.fixedDt);
    if (this.timer.update(this.fixedDt)) {
      stepEvents.push({ type: "timeExpired" });
      this.player.kill("timeout", stepEvents);
    }
    this.speedrun.update(this.fixedDt);
    this.handleGoal(stepEvents);
    this.handleDeath(stepEvents);
    this.reactToEvents(stepEvents);
    for (const event of stepEvents) {
      this.emit(event);
    }
    this.camera.update(this.fixedDt, this.player.center, {
      x: this.player.body.vx,
      y: this.player.body.vy,
    });
    this.particles.update(this.fixedDt);
    this.checkAchievements(stepEvents);
    return this.state;
  }
  handleSprings(input, events) {
    const playerRect = { x: this.player.body.x, y: this.player.body.y, w: this.player.body.w, h: this.player.body.h };
    for (const spring of this.springs) {
      const springRect = { x: spring.x - 8, y: spring.y - 4, w: 16, h: 12 };
      if (rectsOverlap(playerRect, springRect) && this.player.body.vy >= -40) {
        const power = input.jump ? 560 : 472;
        this.player.bounce(power, events);
        this.particles.burst("springBurst", spring.x, spring.y, { angle: -Math.PI / 2, spread: 1.4 });
      }
    }
  }
  handleDoors(events) {
    if (this.player.keys <= 0) {
      return;
    }
    const expanded = {
      x: this.player.body.x - 3,
      y: this.player.body.y - 3,
      w: this.player.body.w + 6,
      h: this.player.body.h + 6,
    };
    for (const tile of this.level.map.tilesInRect(expanded)) {
      if (tile.code === Tile.Door && this.player.keys > 0) {
        this.level.map.set(tile.tx, tile.ty, Tile.Empty);
        this.player.keys -= 1;
        this.score.addFlat(150);
        events.push({ type: "doorOpened", tx: tile.tx, ty: tile.ty, keysLeft: this.player.keys });
        this.particles.burst("sparkle", tile.tx * TILE_SIZE + 8, tile.ty * TILE_SIZE + 8);
      }
    }
  }
  handleHazards(events) {
    if (this.hazardCooldown > 0 || this.player.dead) {
      return;
    }
    const hazards = overlappingHazards(this.player.body, this.level.map);
    if (hazards.length > 0) {
      this.hazardCooldown = 0.5;
      const hazard = hazards[0];
      const centerX = hazard.tx * TILE_SIZE + TILE_SIZE / 2;
      const hurt = this.player.hurt(1, centerX, events);
      if (hurt) {
        this.score.breakCombo();
        this.camera.addShake(5, 0.28);
        events.push({ type: "hazardHit", tx: hazard.tx, ty: hazard.ty, code: hazard.code });
      }
    }
    if (this.player.body.y > this.level.map.pixelHeight + 40) {
      this.player.kill("fell", events);
    }
  }
  flushSpawnQueue(events) {
    while (this.spawnQueue.length > 0) {
      const spec = this.spawnQueue.shift();
      const enemy = new Enemy(spec.kind, spec.x, spec.y, {
        id: `${spec.kind}-summon-${this.frame}-${this.enemies.length}`,
      });
      this.enemies.push(enemy);
      events.push({ type: "enemySpawned", id: enemy.id, kind: enemy.kind });
    }
  }
  handleEnemyContact(input, events) {
    if (this.player.dead) {
      return;
    }
    for (const enemy of this.enemies) {
      if (!enemy.alive) {
        continue;
      }
      if (!bodiesOverlap(this.player.body, enemy.body, 1)) {
        continue;
      }
      const playerFeet = this.player.body.y + this.player.body.h;
      const stompZone = enemy.body.y + enemy.body.h * 0.55;
      const falling = this.player.body.vy > 36;
      if (falling && playerFeet <= stompZone + 6 && enemy.def.stompable) {
        const damaged = enemy.takeDamage(1, "stomp", events);
        this.player.stompBounce(input.jump, events);
        if (damaged && !enemy.alive) {
          this.score.enemiesDefeated += 1;
          const awarded = this.score.add(enemy.def.score);
          events.push({ type: "enemyScore", id: enemy.id, awarded });
          if (enemy.kind === "boss") {
            this.bossDefeated = true;
            this.speedrun.split("boss");
          }
        } else if (enemy.kind === "boss" && damaged) {
          this.camera.addShake(4, 0.24);
        }
      } else if (this.player.isDashing && enemy.kind !== "boss") {
        const damaged = enemy.takeDamage(1, "dash", events);
        if (damaged && !enemy.alive) {
          this.score.enemiesDefeated += 1;
          this.score.add(enemy.def.score);
        }
      } else {
        const hurt = this.player.hurt(enemy.def.damage, enemy.center.x, events);
        if (hurt) {
          this.score.breakCombo();
          this.camera.addShake(4.5, 0.26);
        }
      }
    }
  }
  handleGoal(events) {
    if (!this.level.goal || this.goalReached || this.player.dead) {
      return;
    }
    const goalRect = { x: this.level.goal.x - 10, y: this.level.goal.y - 22, w: 20, h: 34 };
    const playerRect = { x: this.player.body.x, y: this.player.body.y, w: this.player.body.w, h: this.player.body.h };
    if (!rectsOverlap(playerRect, goalRect)) {
      return;
    }
    if (this.level.requireBoss && !this.bossDefeated) {
      if (this.frame % 90 === 0) {
        events.push({ type: "goalLocked", reason: "boss" });
      }
      return;
    }
    this.goalReached = true;
    this.state = GameState.Won;
    const timeBonus = Math.max(0, Math.round((this.level.parTime - this.timer.elapsed) * 25));
    const lifeBonus = this.lives * 200;
    const coinBonus = this.collectibles.collectedCoins === this.collectibles.totalCoins && this.collectibles.totalCoins > 0 ? 1000 : 0;
    this.winBonus = timeBonus + lifeBonus + coinBonus;
    this.score.addFlat(this.winBonus);
    this.grade = gradeForRun({
      timeSeconds: this.timer.elapsed,
      parTime: this.level.parTime,
      coins: this.collectibles.collectedCoins,
      totalCoins: this.collectibles.totalCoins,
      deaths: this.deaths,
    });
    this.speedrun.finish("goal");
    this.particles.burst("confetti", this.player.center.x, this.player.center.y - 12, { angle: -Math.PI / 2, spread: 1.9 });
    events.push({
      type: "levelWon",
      score: this.score.score,
      winBonus: this.winBonus,
      grade: this.grade,
      time: this.timer.elapsed,
      formattedTime: this.timer.format(),
    });
  }
  handleDeath(events) {
    if (!this.player.dead || this.state !== GameState.Playing) {
      return;
    }
    this.deaths += 1;
    this.lives -= 1;
    this.score.breakCombo();
    this.camera.addShake(7, 0.4);
    this.particles.burst("cloudPuff", this.player.center.x, this.player.center.y);
    if (this.lives < 0) {
      this.state = GameState.GameOver;
      events.push({ type: "gameOver", score: this.score.score, deaths: this.deaths });
      return;
    }
    events.push({ type: "respawn", lives: this.lives, deaths: this.deaths });
    this.player.respawn();
    this.collectibles.resetUncollectedPositions();
    this.camera.snapTo(this.player.center.x, this.player.center.y);
    if (this.timer.expired) {
      this.timer.restore({ elapsed: 0, timeLimit: this.timer.timeLimit, expired: false });
    }
  }
  reactToEvents(events) {
    for (const event of events) {
      if (event.type === "collect") {
        const preset = event.kind === "heart" ? "hearts" : event.kind === "sataCoin" || event.kind === "bigSata" ? "sataCrumbs" : "sparkle";
        this.particles.burst(preset, event.x, event.y);
      }
      if (event.type === "checkpoint") {
        this.particles.burst("checkpointGlow", event.x, event.y);
        this.speedrun.split("checkpoint");
      }
      if (event.type === "playerLanded") {
        this.particles.burst("landingDust", event.x, event.y, { angle: -Math.PI / 2, spread: 2.2, count: 7 });
      }
      if (event.type === "playerDash") {
        this.particles.burst("dashGhost", event.x, event.y, { direction: -event.direction, spread: 0.7 });
      }
      if (event.type === "playerJump" && event.kind === "double") {
        this.particles.burst("cloudPuff", event.x, event.y, { count: 8 });
      }
      if (event.type === "enemyDefeated" || event.type === "bossDefeated") {
        this.particles.burst(event.type === "bossDefeated" ? "confetti" : "cloudPuff", event.x, event.y);
        if (event.type === "bossDefeated") {
          this.camera.addShake(9, 0.55);
        }
      }
      if (event.type === "bossSlam") {
        this.camera.addShake(8, 0.42);
        this.particles.burst("bossSlam", event.x, event.y, { angle: -Math.PI / 2, spread: 2.4 });
      }
      if (event.type === "bounce") {
        this.player.bounce(event.power, []);
      }
    }
  }
  checkAchievements(events) {
    const stats = {
      coins: this.score.coins,
      doubleJumps: this.player.stats.doubleJumps,
      wallJumps: this.player.stats.wallJumps,
      dashes: this.player.stats.dashes,
      stomps: this.player.stats.stomps,
      bossesDefeated: this.bossDefeated && this.level.requireBoss ? 1 : 0,
      bestTime: this.state === GameState.Won ? this.timer.elapsed : null,
      bestCombo: this.score.bestCombo,
    };
    const achievementEvents = [];
    this.achievements.check(stats, achievementEvents);
    for (const event of achievementEvents) {
      this.emit(event);
      events.push(event);
    }
  }
  hud() {
    return {
      state: this.state,
      levelId: this.level.id,
      levelName: this.level.name,
      score: this.score.score,
      combo: this.score.combo,
      multiplier: this.score.multiplier,
      coins: this.collectibles.collectedCoins,
      totalCoins: this.collectibles.totalCoins,
      lives: this.lives,
      health: this.player.health,
      maxHealth: this.player.maxHealth,
      keys: this.player.keys,
      time: this.timer.elapsed,
      formattedTime: this.timer.format(),
      remaining: this.timer.remaining,
      formattedRemaining: this.timer.formatRemaining(),
      frame: this.frame,
      boss: this.bossHud(),
    };
  }
  bossHud() {
    const boss = this.enemies.find((enemy) => enemy.kind === "boss");
    if (!boss) {
      return null;
    }
    return {
      label: boss.def.label,
      hp: Math.max(0, boss.hp),
      maxHp: boss.maxHp,
      phase: boss.phase,
      state: boss.state,
      vulnerable: boss.vulnerable,
      alive: boss.alive,
    };
  }
  renderList() {
    const theme = themeFor(this.level.theme);
    const commands = [];
    commands.push({ type: "sky", theme: this.level.theme, top: theme.skyTop, bottom: theme.skyBottom });
    commands.push(...parallaxDrawList(this.parallax, this.camera, this.timer.elapsed));
    const view = this.camera.visibleRect(20);
    const startTx = Math.max(0, Math.floor(view.x / TILE_SIZE));
    const endTx = Math.min(this.level.map.width - 1, Math.ceil((view.x + view.w) / TILE_SIZE));
    const startTy = Math.max(0, Math.floor(view.y / TILE_SIZE));
    const endTy = Math.min(this.level.map.height - 1, Math.ceil((view.y + view.h) / TILE_SIZE));
    for (let ty = startTy; ty <= endTy; ty += 1) {
      for (let tx = startTx; tx <= endTx; tx += 1) {
        const code = this.level.map.get(tx, ty);
        if (code === Tile.Empty) {
          continue;
        }
        const screen = this.camera.worldToScreen(tx * TILE_SIZE, ty * TILE_SIZE);
        commands.push({
          type: "tile",
          code,
          name: tileDef(code).name,
          cute: tileDef(code).cute,
          tx,
          ty,
          x: screen.x,
          y: screen.y,
          w: TILE_SIZE,
          h: TILE_SIZE,
          mask: this.level.map.autotileMask(tx, ty),
          edges: this.level.map.exposedEdges(tx, ty),
          color: code === Tile.Spikes ? theme.accent : theme.ground,
          topColor: theme.groundTop,
        });
      }
    }
    for (const platform of this.platforms) {
      const screen = this.camera.worldToScreen(platform.x, platform.y);
      commands.push({
        type: "movingPlatform", kind: platform.kind,
        x: screen.x, y: screen.y, w: platform.w, h: platform.h, color: theme.nearCloud,
      });
    }
    for (const spring of this.springs) {
      const screen = this.camera.worldToScreen(spring.x, spring.y);
      commands.push({ type: "spring", x: screen.x, y: screen.y, color: "#8fe3a8" });
    }
    if (this.level.goal) {
      const screen = this.camera.worldToScreen(this.level.goal.x, this.level.goal.y);
      commands.push({
        type: "goal", x: screen.x, y: screen.y,
        locked: this.level.requireBoss && !this.bossDefeated, color: theme.sun,
      });
    }
    for (const item of this.collectibles.items) {
      if (item.collected) {
        continue;
      }
      const screen = this.camera.worldToScreen(item.x, item.displayY(this.timer.elapsed));
      commands.push({
        type: "collectible", kind: item.kind, label: item.def.label,
        x: screen.x, y: screen.y, radius: item.radius,
        color: item.def.color, activated: item.activated,
      });
    }
    for (const enemy of this.enemies) {
      if (!enemy.alive) {
        continue;
      }
      const screen = this.camera.worldToScreen(enemy.body.x, enemy.body.y);
      commands.push({
        type: "enemy", kind: enemy.kind, label: enemy.def.label, state: enemy.state,
        x: screen.x, y: screen.y, w: enemy.body.w, h: enemy.body.h,
        direction: enemy.direction, flash: enemy.flashTimer > 0,
        color: enemy.flashTimer > 0 ? "#ffffff" : enemy.def.color,
        hp: enemy.hp, maxHp: enemy.maxHp,
      });
    }
    const playerScreen = this.camera.worldToScreen(this.player.body.x, this.player.body.y);
    commands.push({
      type: "player",
      x: playerScreen.x,
      y: playerScreen.y,
      w: this.player.body.w,
      h: this.player.body.h,
      facing: this.player.facing,
      animState: this.player.animState,
      squash: this.player.squash,
      stretch: this.player.stretch,
      invulnerable: this.player.isInvulnerable,
      blink: this.player.isInvulnerable && Math.floor(this.frame / 4) % 2 === 0,
    });
    commands.push(...this.particles.drawList(this.camera));
    commands.push({ type: "hud", ...this.hud() });
    return commands;
  }
  snapshot() {
    return {
      levelId: this.level.id,
      state: this.state,
      frame: this.frame,
      lives: this.lives,
      deaths: this.deaths,
      bossDefeated: this.bossDefeated,
      goalReached: this.goalReached,
      player: this.player.snapshot(),
      enemies: this.enemies.map((enemy) => enemy.snapshot()),
      collectibles: this.collectibles.snapshot(),
      score: this.score.snapshot(),
      timer: this.timer.snapshot(),
      speedrun: this.speedrun.snapshot(),
      camera: this.camera.snapshot(),
      platforms: this.platforms.map((platform) => platform.serialize()),
      mapRows: this.level.map.toRows(),
      achievements: this.achievements.snapshot(),
    };
  }
  stateHash() {
    const snap = this.snapshot();
    delete snap.camera;
    delete snap.achievements;
    return hashGameState(snap);
  }
  save(meta = {}) {
    return serializeSave(this.snapshot(), { levelId: this.level.id, ...meta });
  }
  loadSave(data) {
    const parsed = deserializeSave(data);
    const snap = parsed.snapshot;
    this.state = snap.state ?? GameState.Playing;
    this.frame = snap.frame ?? 0;
    this.lives = snap.lives ?? 3;
    this.deaths = snap.deaths ?? 0;
    this.bossDefeated = Boolean(snap.bossDefeated);
    this.goalReached = Boolean(snap.goalReached);
    this.player.restore(snap.player);
    this.enemies = (snap.enemies ?? []).map((entry) => Enemy.restore(entry));
    this.collectibles.restore(snap.collectibles);
    this.score.restore(snap.score);
    this.timer.restore(snap.timer);
    this.speedrun.restore(snap.speedrun);
    this.camera.restore(snap.camera);
    this.platforms = (snap.platforms ?? []).map((entry) => MovingPlatform.deserialize(entry));
    if (Array.isArray(snap.mapRows)) {
      const restored = parseAsciiLevel(snap.mapRows, this.level);
      this.level.map.tiles.set(restored.map.tiles);
    }
    this.achievements = new AchievementTracker(snap.achievements ?? []);
    this.emit({ type: "saveLoaded", levelId: this.level.id, frame: this.frame });
    return this;
  }
  static fromSave(levelInput, data, options = {}) {
    const game = new Game(levelInput, options);
    game.loadSave(data);
    return game;
  }
  static replay(levelInput, replayData, options = {}) {
    const player = new ReplayPlayer(replayData);
    const game = new Game(levelInput, options);
    const hashes = [];
    while (!player.finished) {
      game.step(player.nextInput());
      if (game.frame % 60 === 0) {
        hashes.push({ frame: game.frame, hash: game.stateHash() });
      }
      if (game.state !== GameState.Playing) {
        break;
      }
    }
    return { game, hashes, finalHash: game.stateHash(), frames: game.frame };
  }
}
export function createGame(levelInput = 0, options = {}) {
  return new Game(levelInput, options);
}
