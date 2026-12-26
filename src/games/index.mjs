export * from "./core.mjs";
export * from "./particles-fx.mjs";
export * from "./raycaster-game.mjs";
export * from "./rpg.mjs";
export * from "./snake-mp.mjs";

import { Framebuffer } from "../graphics/framebuffer.mjs";
import { BitmapFont } from "../graphics/font.mjs";
import { fillRect, drawRoundedRect } from "../graphics/primitives.mjs";
import { FixedLoop, InputMap, MemoryVfs, HighScores, SaveSlots, SfxBank, drawCloud, drawSataAndagi, drawPaw, drawStamp } from "./core.mjs";
import { FxSystem, drawSkyWithClouds, drawGroundBand } from "./particles-fx.mjs";
import { RaycasterGame } from "./raycaster-game.mjs";
import { RpgGame } from "./rpg.mjs";
import { SnakeLobby } from "./snake-mp.mjs";

export const GAME_CATALOG = Object.freeze([
  { id: "raycaster", title: "SATA TEMPLE 3D", blurb: "raycast corridors, grumpy clouds, golden paw keys", players: "1", color: 13 },
  { id: "rpg", title: "ANDAGI VILLAGE RPG", blurb: "quests, dialogs, turn battles and warm milk", players: "1 + Mochi", color: 10 },
  { id: "snake", title: "SATA SNAKE ARENA", blurb: "rollback multiplayer snakes chasing sata", players: "2-8", color: 14 },
]);

export class GamesSuite {
  constructor({ seed = 20261226, vfs = null } = {}) {
    this.seed = seed >>> 0 || 1;
    this.vfs = vfs || new MemoryVfs();
    this.highScores = new HighScores(this.vfs);
    this.saves = new SaveSlots(this.vfs);
    this.sfx = new SfxBank();
    this.fx = new FxSystem({ seed: this.seed ^ 0xcafe });
    this.input = new InputMap();
    this.loop = new FixedLoop({ tickHz: 60, maxSteps: 5 });
    this.font = new BitmapFont();
    this.selected = 0;
    this.screen = "menu";
    this.raycaster = null;
    this.rpg = null;
    this.lobby = null;
    this.snake = null;
    this.time = 0;
  }
  catalog() {
    return GAME_CATALOG.map((game, index) => ({
      ...game,
      selected: index === this.selected,
      best: this.highScores.best(game.id),
    }));
  }
  select(index) {
    this.selected = ((index % GAME_CATALOG.length) + GAME_CATALOG.length) % GAME_CATALOG.length;
    this.sfx.schedule("select");
    return GAME_CATALOG[this.selected];
  }
  moveSelection(delta) {
    return this.select(this.selected + delta);
  }
  startSelected(options = {}) {
    return this.start(GAME_CATALOG[this.selected].id, options);
  }
  start(gameId, options = {}) {
    if (gameId === "raycaster") {
      this.raycaster = new RaycasterGame({ seed: options.seed ?? this.seed, levelIndex: options.levelIndex ?? 0, fx: this.fx, sfx: this.sfx });
      this.screen = "raycaster";
      return this.raycaster;
    }
    if (gameId === "rpg") {
      this.rpg = new RpgGame({ seed: options.seed ?? this.seed, fx: this.fx, sfx: this.sfx });
      this.screen = "rpg";
      return this.rpg;
    }
    if (gameId === "snake") {
      this.lobby = new SnakeLobby({ hostName: options.hostName || "Osaka", maxPlayers: options.maxPlayers || 4, seed: options.seed ?? this.seed });
      if (options.settings) this.lobby.configure(options.settings);
      if (options.fillBots !== false) this.lobby.fillBots(options.players || 4);
      this.screen = "lobby";
      return this.lobby;
    }
    throw new RangeError(`unknown game: ${gameId}`);
  }
  startSnakeMatch() {
    if (!this.lobby) this.start("snake");
    if (this.lobby.state === "open") {
      const result = this.lobby.startCountdown(0.01);
      if (!result.ok) return result;
    }
    this.lobby.update(1);
    this.snake = this.lobby.createMatch({ fx: this.fx, sfx: this.sfx });
    this.screen = "snake";
    return { ok: true, match: this.snake };
  }
  backToMenu() {
    this.screen = "menu";
    this.sfx.schedule("select");
    return this.screen;
  }
  recordScore(gameId, name, score, detail = "") {
    return this.highScores.add(gameId, { name, score, detail, at: Math.floor(this.time) });
  }
  finishRaycaster(name = "OSAKA") {
    if (!this.raycaster) return null;
    const summary = this.raycaster.summary();
    return this.recordScore("raycaster", name, summary.score, summary.levelName);
  }
  saveGame(gameId, slot = "1") {
    if (gameId === "raycaster" && this.raycaster) {
      return this.saves.save(gameId, slot, this.raycaster.serialize(), { label: this.raycaster.definition.name, savedAt: Math.floor(this.time) });
    }
    if (gameId === "rpg" && this.rpg) {
      return this.saves.save(gameId, slot, this.rpg.serialize(), { label: this.rpg.area.name, savedAt: Math.floor(this.time) });
    }
    return null;
  }
  loadGame(gameId, slot = "1") {
    const record = this.saves.load(gameId, slot);
    if (!record) return null;
    if (gameId === "raycaster") {
      this.raycaster = RaycasterGame.deserialize(record.state, { fx: this.fx, sfx: this.sfx });
      this.screen = "raycaster";
      return this.raycaster;
    }
    if (gameId === "rpg") {
      this.rpg = RpgGame.deserialize(record.state, { fx: this.fx, sfx: this.sfx });
      this.screen = "rpg";
      return this.rpg;
    }
    return null;
  }
  update(dt, input = {}) {
    this.time += dt;
    const result = this.loop.advance(dt * 1000, (step) => this.step(step, input));
    return { screen: this.screen, ...result };
  }
  step(dt, input = {}) {
    if (this.screen === "menu") {
      this.fx.update(dt);
      if (input.up) this.moveSelection(-1);
      if (input.down) this.moveSelection(1);
      if (input.confirm) this.startSelected();
    } else if (this.screen === "raycaster" && this.raycaster) {
      this.raycaster.update(dt, input);
    } else if (this.screen === "rpg" && this.rpg) {
      this.rpg.update(dt);
    } else if (this.screen === "lobby" && this.lobby) {
      const lobbyResult = this.lobby.update(dt);
      if (lobbyResult.started) this.startSnakeMatch();
      this.fx.update(dt);
    } else if (this.screen === "snake" && this.snake) {
      this.snakeAdvanceTimer = (this.snakeAdvanceTimer || 0) + dt;
      const frameSeconds = 1 / this.snake.tickRate;
      while (this.snakeAdvanceTimer >= frameSeconds && !this.snake.finished) {
        this.snakeAdvanceTimer -= frameSeconds;
        this.snake.advance(input.direction ?? null);
      }
    }
    this.sfx.update(dt);
    return this.screen;
  }
  render(fb = new Framebuffer(640, 480)) {
    if (this.screen === "raycaster" && this.raycaster) this.raycaster.render(fb);
    else if (this.screen === "rpg" && this.rpg) this.rpg.render(fb);
    else if (this.screen === "lobby" && this.lobby && this.snake) this.snake.renderLobby(fb, this.lobby);
    else if (this.screen === "lobby" && this.lobby) this.renderLobbyOnly(fb);
    else if (this.screen === "snake" && this.snake) this.snake.render(fb);
    else this.renderMenu(fb);
    return fb;
  }
  renderLobbyOnly(fb) {
    let drawn = drawSkyWithClouds(fb, this.time);
    drawn += fillRect(fb, 70, 54, fb.width - 140, fb.height - 108, 0);
    drawn += drawRoundedRect(fb, 70, 54, fb.width - 140, fb.height - 108, 12, 13, null);
    drawn += this.font.drawText(fb, "CLOUD LOBBY", fb.width / 2, 80, { color: 14, scale: 3, align: "center" });
    this.lobby.players.forEach((player, i) => {
      const y = 140 + i * 42;
      drawn += drawPaw(fb, 130, y + 10, 0.9, player.color);
      drawn += this.font.drawText(fb, `${player.name}${player.bot ? " (bot)" : ""}`, 160, y, { color: 15, scale: 2 });
      drawn += this.font.drawText(fb, player.ready ? "READY!" : "waiting...", fb.width - 130, y + 2, { color: player.ready ? 10 : 12, align: "right" });
    });
    return drawn;
  }
  renderMenu(fb) {
    let drawn = drawSkyWithClouds(fb, this.time, { cloudCount: 8 });
    drawn += drawGroundBand(fb, fb.height - 76, 76, 2, 10, 123);
    drawn += this.font.drawText(fb, "TEMPLEOS-PAW", fb.width / 2, 42, { color: 15, scale: 4, align: "center" });
    drawn += this.font.drawText(fb, "GAMES SUITE", fb.width / 2, 82, { color: 14, scale: 3, align: "center" });
    drawn += drawSataAndagi(fb, fb.width / 2 - 190, 62, 17);
    drawn += drawSataAndagi(fb, fb.width / 2 + 190, 62, 17);
    drawn += drawCloud(fb, 44, 118, 1, 15, 11);
    drawn += drawCloud(fb, fb.width - 120, 128, 0.85, 15, 11);
    this.catalog().forEach((game, i) => {
      const y = 150 + i * 78;
      const x = 110;
      const width = fb.width - 220;
      drawn += fillRect(fb, x, y, width, 62, 0);
      drawn += drawRoundedRect(fb, x, y, width, 62, 10, game.selected ? 14 : game.color, null);
      if (game.selected) drawn += drawPaw(fb, x + 30, y + 31, 1.15, 14);
      drawn += this.font.drawText(fb, game.title, x + 62, y + 10, { color: game.selected ? 14 : 15, scale: 2 });
      drawn += this.font.drawText(fb, game.blurb, x + 62, y + 32, { color: 11 });
      drawn += this.font.drawText(fb, game.players, x + width - 18, y + 12, { color: 13, align: "right" });
      if (game.best) drawn += this.font.drawText(fb, `BEST ${game.best.score}`, x + width - 18, y + 34, { color: 14, align: "right" });
    });
    drawn += this.font.drawText(fb, "UP/DOWN SELECT   ENTER PLAY", fb.width / 2, fb.height - 42, { color: 15, align: "center" });
    drawn += this.fx.render(fb);
    return drawn;
  }
  renderHighScores(fb, gameId) {
    let drawn = drawSkyWithClouds(fb, this.time);
    drawn += fillRect(fb, 90, 50, fb.width - 180, fb.height - 100, 0);
    drawn += drawRoundedRect(fb, 90, 50, fb.width - 180, fb.height - 100, 12, 14, null);
    const game = GAME_CATALOG.find((entry) => entry.id === gameId);
    drawn += this.font.drawText(fb, `${game ? game.title : gameId} SCORES`, fb.width / 2, 70, { color: 14, scale: 2, align: "center" });
    const entries = this.highScores.top(gameId, 10);
    if (!entries.length) {
      drawn += this.font.drawText(fb, "no scores yet... the sata waits", fb.width / 2, 150, { color: 11, align: "center" });
    }
    entries.forEach((entry, i) => {
      const y = 112 + i * 30;
      drawn += this.font.drawText(fb, `${entry.rank}. ${entry.name}`, 140, y, { color: 15, scale: 2 });
      drawn += this.font.drawText(fb, `${entry.score}`, fb.width - 220, y, { color: 14, scale: 2, align: "right" });
      drawn += this.font.drawText(fb, entry.stamp, fb.width - 140, y + 2, { color: 13, align: "right" });
    });
    const best = this.highScores.best(gameId);
    if (best) drawn += drawStamp(fb, fb.width / 2, fb.height - 92, best.stamp, { color: 14, scale: 2 }).drawn;
    return drawn;
  }
  summary() {
    return {
      screen: this.screen,
      selected: GAME_CATALOG[this.selected].id,
      time: this.time,
      catalog: this.catalog(),
      raycaster: this.raycaster ? this.raycaster.summary() : null,
      rpg: this.rpg ? this.rpg.summary() : null,
      lobby: this.lobby ? this.lobby.summary() : null,
      snake: this.snake ? this.snake.summary() : null,
      loop: this.loop.stats(),
    };
  }
}
export function createGamesSuite(options = {}) {
  return new GamesSuite(options);
}
