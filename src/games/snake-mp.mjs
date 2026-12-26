import { createSim, stepSim, checksumState, rankPlayers, placements, botInput, DIR, DIR_DX, DIR_DY, INPUT_NONE, FOOD, posX, posY, normalizeConfig } from "../netcode/sim.mjs";
import { RollbackSession } from "../netcode/rollback.mjs";
import { LockstepSession } from "../netcode/lockstep.mjs";
import { ReplayRecorder, ReplayPlayer, decodeReplay, verifyReplayBytes } from "../netcode/replay.mjs";
import { Leaderboard, tierForRating } from "../netcode/elo.mjs";
import { PACKET, encodePacket, decodePacket, encodeInputPayload, decodeInputPayload, encodeChatPayload, decodeChatPayload } from "../netcode/packet.mjs";
import { BitmapFont } from "../graphics/font.mjs";
import { fillCircle, fillRect, drawRoundedRect, drawStar } from "../graphics/primitives.mjs";
import { GameRng, clamp, drawBar, drawSataAndagi, drawPaw, drawStamp, SfxBank } from "./core.mjs";
import { FxSystem, drawSkyWithClouds } from "./particles-fx.mjs";

export const SNAKE_COLORS = Object.freeze([13, 11, 10, 14, 12, 9, 5, 15]);
export const BOT_NAMES = Object.freeze(["Mochi", "Pudding", "Kumo", "Sora", "Piko", "Yuki", "Rin", "Hana"]);
export const DIRECTION_FOR_ACTION = Object.freeze({ up: DIR.UP, right: DIR.RIGHT, down: DIR.DOWN, left: DIR.LEFT });
export function directionFromVector(x, y) {
  if (x === 0 && y === 0) return INPUT_NONE;
  if (Math.abs(x) >= Math.abs(y)) return x > 0 ? DIR.RIGHT : DIR.LEFT;
  return y > 0 ? DIR.DOWN : DIR.UP;
}
export function directionName(dir) {
  return ["up", "right", "down", "left"][dir] || "none";
}

export class SnakeLobby {
  constructor({ hostName = "Osaka", maxPlayers = 4, seed = 2026 } = {}) {
    this.hostName = hostName;
    this.maxPlayers = clamp(maxPlayers, 2, 8);
    this.seed = seed >>> 0 || 1;
    this.players = [];
    this.chat = [];
    this.state = "open";
    this.countdown = 0;
    this.settings = {
      width: 32,
      height: 24,
      foodCount: 3,
      inputDelay: 2,
      latencyFrames: 4,
      tickRate: 12,
      maxFrames: 3600,
      wrapWalls: false,
      respawnFrames: 0,
      fillWithBots: true,
    };
    this.join(hostName, { host: true });
  }
  join(name, { host = false, bot = false } = {}) {
    const clean = String(name || "player").slice(0, 16);
    if (this.state !== "open") return { ok: false, reason: this.state };
    if (this.players.length >= this.maxPlayers) return { ok: false, reason: "full" };
    if (this.players.some((player) => player.name === clean)) return { ok: false, reason: "name taken" };
    const player = {
      id: this.players.length,
      name: clean,
      host,
      bot,
      ready: bot || host,
      color: SNAKE_COLORS[this.players.length % SNAKE_COLORS.length],
      pingMs: bot ? 0 : 24 + this.players.length * 9,
    };
    this.players.push(player);
    this.say("system", `${clean} joined the cloud lobby`);
    return { ok: true, player };
  }
  leave(name) {
    const index = this.players.findIndex((player) => player.name === name);
    if (index < 0) return false;
    const [removed] = this.players.splice(index, 1);
    this.players.forEach((player, i) => {
      player.id = i;
      player.color = SNAKE_COLORS[i % SNAKE_COLORS.length];
    });
    if (removed.host && this.players.length) {
      this.players[0].host = true;
      this.hostName = this.players[0].name;
    }
    this.say("system", `${name} floated away`);
    return true;
  }
  setReady(name, ready = true) {
    const player = this.players.find((entry) => entry.name === name);
    if (!player) return false;
    player.ready = Boolean(ready);
    return true;
  }
  addBot(name = null) {
    const botName = name || BOT_NAMES.find((candidate) => !this.players.some((p) => p.name === candidate)) || `Bot${this.players.length}`;
    return this.join(botName, { bot: true });
  }
  fillBots(target = this.maxPlayers) {
    let added = 0;
    while (this.players.length < Math.min(target, this.maxPlayers)) {
      if (!this.addBot().ok) break;
      added++;
    }
    return added;
  }
  configure(settings) {
    const allowed = ["width", "height", "foodCount", "inputDelay", "latencyFrames", "tickRate", "maxFrames", "wrapWalls", "respawnFrames", "fillWithBots"];
    for (const key of allowed) {
      if (key in settings) this.settings[key] = settings[key];
    }
    this.settings.width = clamp(Math.floor(this.settings.width), 12, 64);
    this.settings.height = clamp(Math.floor(this.settings.height), 10, 48);
    this.settings.inputDelay = clamp(Math.floor(this.settings.inputDelay), 0, 12);
    this.settings.latencyFrames = clamp(Math.floor(this.settings.latencyFrames), 0, 60);
    this.settings.tickRate = clamp(Math.floor(this.settings.tickRate), 4, 30);
    return { ...this.settings };
  }
  say(from, text) {
    const entry = { from: String(from), text: String(text).slice(0, 120), at: this.chat.length };
    this.chat.push(entry);
    if (this.chat.length > 40) this.chat.shift();
    return entry;
  }
  chatPacket(from, text) {
    const payload = encodeChatPayload(`${from}: ${text}`);
    return encodePacket({ type: PACKET.CHAT, seq: this.chat.length, senderId: 0, frame: 0, payload });
  }
  receiveChatPacket(bytes) {
    const packet = decodePacket(bytes);
    if (packet.type !== PACKET.CHAT) return null;
    const text = decodeChatPayload(packet.payload).text;
    const separator = text.indexOf(": ");
    const from = separator > 0 ? text.slice(0, separator) : "peer";
    const body = separator > 0 ? text.slice(separator + 2) : text;
    return this.say(from, body);
  }
  get allReady() {
    return this.players.length >= 2 && this.players.every((player) => player.ready);
  }
  startCountdown(seconds = 3) {
    if (this.settings.fillWithBots && this.players.length < 2) this.fillBots(2);
    if (!this.allReady) return { ok: false, reason: "not ready", players: this.players.length };
    this.state = "countdown";
    this.countdown = seconds;
    this.say("system", "match starting... sata on the field!");
    return { ok: true, countdown: seconds };
  }
  update(dt) {
    if (this.state !== "countdown") return { state: this.state };
    this.countdown -= dt;
    if (this.countdown <= 0) {
      this.state = "inMatch";
      return { state: this.state, started: true };
    }
    return { state: this.state, countdown: this.countdown };
  }
  matchConfig() {
    return normalizeConfig({
      width: this.settings.width,
      height: this.settings.height,
      playerCount: this.players.length,
      seed: this.seed,
      foodCount: this.settings.foodCount,
      wrapWalls: this.settings.wrapWalls,
      maxFrames: this.settings.maxFrames,
      respawnFrames: this.settings.respawnFrames,
    });
  }
  createMatch(options = {}) {
    if (this.state === "open") {
      const started = this.startCountdown(0);
      if (!started.ok) throw new Error(`cannot start match: ${started.reason}`);
      this.update(0.001);
    }
    return new SnakeMatch({
      config: this.matchConfig(),
      players: this.players.map((player) => ({ ...player })),
      inputDelay: this.settings.inputDelay,
      latencyFrames: this.settings.latencyFrames,
      tickRate: this.settings.tickRate,
      ...options,
    });
  }
  summary() {
    return {
      state: this.state,
      host: this.hostName,
      players: this.players.map((player) => ({ ...player })),
      settings: { ...this.settings },
      allReady: this.allReady,
      chat: [...this.chat],
    };
  }
}

export class SnakeMatch {
  constructor({ config = {}, players = null, localPlayerId = 0, inputDelay = 2, latencyFrames = 4, tickRate = 12, fx = null, sfx = null, leaderboard = null } = {}) {
    this.config = normalizeConfig({ playerCount: players ? players.length : 4, ...config });
    this.players = players || Array.from({ length: this.config.playerCount }, (_, i) => ({
      id: i,
      name: i === localPlayerId ? "Osaka" : BOT_NAMES[i - 1] || `Bot${i}`,
      bot: i !== localPlayerId,
      color: SNAKE_COLORS[i % SNAKE_COLORS.length],
      ready: true,
    }));
    this.localPlayerId = localPlayerId;
    this.inputDelay = inputDelay;
    this.latencyFrames = latencyFrames;
    this.tickRate = tickRate;
    this.session = new RollbackSession(this.config, { localPlayerId, inputDelay });
    this.pendingRemote = [];
    this.intendedInputs = new Map();
    this.events = [];
    this.fx = fx || new FxSystem({ seed: this.config.seed ^ 0x5eed });
    this.sfx = sfx || new SfxBank();
    this.font = new BitmapFont();
    this.leaderboard = leaderboard || new Leaderboard();
    this.finishedResult = null;
    this.packetSeq = 0;
    this.queuedDirection = INPUT_NONE;
  }
  get state() {
    return this.session.state;
  }
  get frame() {
    return this.session.frame;
  }
  get finished() {
    return this.session.finished;
  }
  queueDirection(dir) {
    if (dir === INPUT_NONE || (Number.isInteger(dir) && dir >= 0 && dir <= 3)) {
      this.queuedDirection = dir;
      return true;
    }
    return false;
  }
  queueAction(action) {
    return this.queueDirection(DIRECTION_FOR_ACTION[action] ?? INPUT_NONE);
  }
  generateRemoteInputs(frame) {
    const row = new Array(this.config.playerCount).fill(INPUT_NONE);
    for (const player of this.players) {
      if (player.id === this.localPlayerId) continue;
      const input = player.bot ? botInput(this.session.state, player.id) : INPUT_NONE;
      row[player.id] = input;
      this.pendingRemote.push({ playerId: player.id, frame, input, deliverAt: frame + this.latencyFrames });
    }
    this.intendedInputs.set(frame, row);
    return row;
  }
  deliverDue() {
    let delivered = 0;
    let rollbacks = 0;
    const due = this.pendingRemote.filter((entry) => entry.deliverAt <= this.frame);
    this.pendingRemote = this.pendingRemote.filter((entry) => entry.deliverAt > this.frame);
    due.sort((a, b) => a.frame - b.frame || a.playerId - b.playerId);
    for (const entry of due) {
      const result = this.session.receiveRemoteInput(entry.playerId, entry.frame, entry.input);
      if (result.accepted) delivered++;
      if (result.rolledBack) rollbacks++;
    }
    return { delivered, rollbacks };
  }
  flushRemote() {
    let delivered = 0;
    let rollbacks = 0;
    const pending = [...this.pendingRemote].sort((a, b) => a.frame - b.frame || a.playerId - b.playerId);
    this.pendingRemote = [];
    for (const entry of pending) {
      if (entry.frame > this.frame && !this.finished) continue;
      const result = this.session.receiveRemoteInput(entry.playerId, entry.frame, entry.input);
      if (result.accepted) delivered++;
      if (result.rolledBack) rollbacks++;
    }
    return { delivered, rollbacks };
  }
  receiveRemoteInput(playerId, frame, input, latency = this.latencyFrames) {
    if (latency <= 0) return this.session.receiveRemoteInput(playerId, frame, input);
    this.pendingRemote.push({ playerId, frame, input, deliverAt: this.frame + latency });
    return { accepted: true, queued: true };
  }
  advance(localInput = null) {
    if (this.finished) {
      if (!this.finishedResult) this.finish();
      return null;
    }
    const input = localInput === null ? this.queuedDirection : localInput;
    this.queuedDirection = INPUT_NONE;
    const nextFrame = this.frame + 1;
    this.generateRemoteInputs(nextFrame);
    const result = this.session.advanceWithLocalInput(input);
    const delivery = this.deliverDue();
    const events = result ? result.events : [];
    for (const event of events) this.handleEvent(event);
    this.events.push(...events);
    this.fx.update(1 / this.tickRate);
    this.sfx.update(1 / this.tickRate);
    if (this.finished && !this.finishedResult) this.finish();
    return {
      frame: this.frame,
      events,
      checksum: this.session.currentChecksum(),
      confirmedFrame: this.session.confirmedFrame,
      predictedFrames: this.session.predictedFrameCount(),
      delivery,
      finished: this.finished,
    };
  }
  runFrames(count, inputProvider = null) {
    const results = [];
    for (let i = 0; i < count && !this.finished; i++) {
      const input = inputProvider ? inputProvider(this.frame + 1, this.state) : botInput(this.state, this.localPlayerId);
      results.push(this.advance(input));
    }
    return results;
  }
  handleEvent(event) {
    const cell = 16;
    if (event.type === "eat") {
      const snake = this.state.snakes[event.player];
      if (snake && snake.body.length) {
        const head = snake.body[0];
        const x = posX(this.config, head) * cell + cell / 2;
        const y = posY(this.config, head) * cell + cell / 2;
        if (event.kind === FOOD.FEAST) this.fx.sataConfetti(x, y, 70);
        else this.fx.sparkle(x, y, 22, [14, 15, 13]);
      }
      if (event.player === this.localPlayerId) this.sfx.schedule(event.kind === FOOD.NORMAL ? "pickup" : "sata");
    } else if (event.type === "death") {
      const snake = this.state.snakes[event.player];
      this.fx.cloudPuff(320, 220, 28, 1);
      if (event.player === this.localPlayerId) this.sfx.schedule("hurt");
      else if (snake) this.sfx.schedule("hit");
    } else if (event.type === "gameOver") {
      this.sfx.schedule(event.winner === this.localPlayerId ? "win" : "gameover");
      this.fx.sataConfetti(320, 200, 110);
    }
    return event;
  }
  scoreboard() {
    const ranked = rankPlayers(this.state);
    const place = placements(this.state);
    return ranked.map((snake, index) => {
      const player = this.players[snake.id] || { name: `player-${snake.id}`, color: SNAKE_COLORS[snake.id % 8] };
      return {
        rank: index + 1,
        placement: place[snake.id],
        id: snake.id,
        name: player.name,
        color: player.color,
        bot: Boolean(player.bot),
        alive: snake.alive,
        score: snake.score,
        length: snake.alive ? snake.body.length : snake.bestLength,
        kills: snake.kills,
        deaths: snake.deaths,
        foodEaten: snake.foodEaten,
        winner: this.state.finished && this.state.winner === snake.id,
      };
    });
  }
  confirmedInputMatrix() {
    const rows = [];
    for (let frame = 1; frame <= this.frame; frame++) {
      const known = this.session.knownInputs.get(frame);
      const row = [];
      for (let player = 0; player < this.config.playerCount; player++) {
        row.push(known && known[player] !== null ? known[player] : INPUT_NONE);
      }
      rows.push(row);
    }
    return rows;
  }
  buildReplay() {
    this.flushRemote();
    const recorder = new ReplayRecorder(this.config, {
      playerNames: this.players.map((player) => player.name),
      keyframeInterval: 120,
    });
    for (const row of this.confirmedInputMatrix()) recorder.recordFrame(row);
    const bytes = recorder.encode();
    const player = new ReplayPlayer(bytes);
    const verification = player.verify();
    return {
      bytes,
      frames: recorder.frames.length,
      finalChecksum: verification.finalChecksum,
      chainChecksum: verification.chainChecksum,
      ok: verification.ok,
      winner: verification.winner,
      mismatches: verification.mismatches,
    };
  }
  verifyReplay(bytes) {
    const result = verifyReplayBytes(bytes);
    const decoded = decodeReplay(bytes);
    return { ...result, playerNames: decoded.playerNames, frameCount: decoded.frameCount };
  }
  localInputPacketBytes(redundancy = 8) {
    const packet = this.session.localInputPacket(redundancy);
    const payload = encodeInputPayload(packet.frame, packet.inputs);
    this.packetSeq++;
    return encodePacket({
      type: PACKET.INPUT,
      seq: this.packetSeq,
      ack: this.session.confirmedFrame,
      senderId: this.localPlayerId,
      frame: packet.frame,
      payload,
    });
  }
  receiveInputPacketBytes(bytes, latency = 0) {
    const packet = decodePacket(bytes);
    if (packet.type !== PACKET.INPUT) return { accepted: 0, reason: "not input" };
    const decoded = decodeInputPayload(packet.payload);
    const entries = decoded.inputs.map((input, index) => ({ frame: decoded.frame - index, input }));
    if (latency > 0) {
      for (const entry of entries) this.receiveRemoteInput(packet.senderId, entry.frame, entry.input, latency);
      return { accepted: entries.length, queued: true };
    }
    return this.session.receiveRemoteInputs(packet.senderId, entries);
  }
  finish() {
    this.flushRemote();
    const board = this.scoreboard();
    let eloDeltas = [];
    if (board.length >= 2) {
      eloDeltas = this.leaderboard.recordMatch(
        board.map((entry) => ({ name: entry.name, placement: entry.placement })),
        this.frame,
      );
    }
    const replay = this.buildReplay();
    this.finishedResult = {
      winner: this.state.winner,
      winnerName: this.players[this.state.winner] ? this.players[this.state.winner].name : null,
      frames: this.frame,
      checksum: this.session.currentChecksum(),
      confirmedChecksum: this.session.confirmedChecksum(),
      scoreboard: board,
      eloDeltas,
      standings: this.leaderboard.standings(),
      replay,
      rollbackStats: { ...this.session.stats },
      predictionAccuracy: this.session.predictionAccuracy(),
    };
    return this.finishedResult;
  }
  summary() {
    return {
      frame: this.frame,
      finished: this.finished,
      winner: this.state.winner,
      checksum: this.session.currentChecksum(),
      confirmedFrame: this.session.confirmedFrame,
      predictedFrames: this.session.predictedFrameCount(),
      rollbackStats: { ...this.session.stats },
      predictionAccuracy: this.session.predictionAccuracy(),
      scoreboard: this.scoreboard(),
      pendingRemote: this.pendingRemote.length,
    };
  }
  render(fb) {
    let drawn = drawSkyWithClouds(fb, this.frame / this.tickRate, { cloudCount: 5 });
    const boardWidth = Math.min(fb.width - 190, fb.height - 90);
    const cell = Math.max(6, Math.floor(boardWidth / Math.max(this.config.width, this.config.height)));
    const arenaW = cell * this.config.width;
    const arenaH = cell * this.config.height;
    const ox = 18;
    const oy = 44;
    drawn += fillRect(fb, ox - 4, oy - 4, arenaW + 8, arenaH + 8, 0);
    for (let y = 0; y < this.config.height; y++) {
      for (let x = 0; x < this.config.width; x++) {
        const color = (x + y) % 2 === 0 ? 2 : 10;
        drawn += fb.fillRect(ox + x * cell, oy + y * cell, cell - 1, cell - 1, color);
      }
    }
    for (const food of this.state.foods) {
      const fx = ox + posX(this.config, food.pos) * cell + cell / 2;
      const fy = oy + posY(this.config, food.pos) * cell + cell / 2;
      if (food.kind === FOOD.NORMAL) drawn += drawSataAndagi(fb, fx, fy, Math.max(4, cell * 0.42));
      else if (food.kind === FOOD.BONUS) drawn += drawStar(fb, fx, fy, cell * 0.55, cell * 0.25, 5, 14, 15);
      else {
        drawn += drawSataAndagi(fb, fx, fy, cell * 0.62);
        drawn += drawStar(fb, fx, fy - cell * 0.5, 7, 3, 5, 14, 15);
      }
    }
    for (const snake of this.state.snakes) {
      if (!snake.alive) continue;
      const player = this.players[snake.id];
      const color = player ? player.color : SNAKE_COLORS[snake.id % 8];
      snake.body.forEach((pos, index) => {
        const cx = ox + posX(this.config, pos) * cell + cell / 2;
        const cy = oy + posY(this.config, pos) * cell + cell / 2;
        const radius = index === 0 ? cell * 0.48 : cell * Math.max(0.24, 0.42 - index * 0.008);
        drawn += fillCircle(fb, cx, cy, radius, index === 0 ? 15 : color);
        if (index === 0) {
          const eyeDx = DIR_DX[snake.dir] * cell * 0.18;
          const eyeDy = DIR_DY[snake.dir] * cell * 0.18;
          drawn += fillCircle(fb, cx + eyeDx - 3, cy + eyeDy - 2, 2, 0);
          drawn += fillCircle(fb, cx + eyeDx + 3, cy + eyeDy - 2, 2, 0);
          drawn += fillCircle(fb, cx - cell * 0.28, cy + cell * 0.18, 2, 13);
          drawn += fillCircle(fb, cx + cell * 0.28, cy + cell * 0.18, 2, 13);
        }
      });
    }
    drawn += this.font.drawText(fb, "SATA SNAKE ARENA", ox, 12, { color: 15, scale: 2 });
    drawn += this.font.drawText(fb, `FRAME ${this.frame}  CONFIRMED ${this.session.confirmedFrame}`, ox, 30, { color: 11 });
    drawn += this.renderScoreboard(fb, ox + arenaW + 18, 44, fb.width - arenaW - 54);
    drawn += this.fx.render(fb);
    if (this.finished) {
      const winnerName = this.players[this.state.winner] ? this.players[this.state.winner].name : "?";
      drawn += drawStamp(fb, fb.width / 2, fb.height / 2, `${winnerName} WINS!`, {
        color: 14,
        scale: 3,
        subtext: `FRAME ${this.frame}`,
      }).drawn;
    }
    return drawn;
  }
  renderScoreboard(fb, x, y, width) {
    let drawn = fillRect(fb, x, y, width, 230, 0);
    drawn += drawRoundedRect(fb, x, y, width, 230, 8, 13, null);
    drawn += this.font.drawText(fb, "SCOREBOARD", x + width / 2, y + 10, { color: 14, scale: 2, align: "center" });
    this.scoreboard().forEach((entry, i) => {
      const rowY = y + 42 + i * 42;
      drawn += fillCircle(fb, x + 18, rowY + 7, 8, entry.color);
      drawn += drawPaw(fb, x + 18, rowY + 7, 0.45, 15);
      drawn += this.font.drawText(fb, `${entry.rank}. ${entry.name}${entry.bot ? " (bot)" : ""}`, x + 34, rowY, { color: entry.alive ? 15 : 8 });
      drawn += this.font.drawText(fb, `${entry.score} pts  len ${entry.length}`, x + 34, rowY + 13, { color: 11 });
      drawn += drawBar(fb, x + 34, rowY + 26, Math.max(40, width - 52), 6, clamp(entry.score / 500, 0, 1), entry.color, 8, 15);
      if (entry.winner) drawn += drawStar(fb, x + width - 20, rowY + 10, 11, 5, 5, 14, 15);
    });
    const stats = this.session.stats;
    drawn += this.font.drawText(fb, `ROLLBACKS ${stats.rollbacks}`, x + 14, y + 196, { color: 11 });
    drawn += this.font.drawText(fb, `PREDICT ${Math.round(this.session.predictionAccuracy() * 100)}%`, x + 14, y + 210, { color: 11 });
    return drawn;
  }
  renderLobby(fb, lobby) {
    let drawn = drawSkyWithClouds(fb, 0);
    drawn += fillRect(fb, 70, 54, fb.width - 140, fb.height - 108, 0);
    drawn += drawRoundedRect(fb, 70, 54, fb.width - 140, fb.height - 108, 12, 13, null);
    drawn += this.font.drawText(fb, "CLOUD LOBBY", fb.width / 2, 76, { color: 14, scale: 3, align: "center" });
    drawn += this.font.drawText(fb, `${lobby.settings.width}x${lobby.settings.height}  DELAY ${lobby.settings.inputDelay}  LATENCY ${lobby.settings.latencyFrames}f`, fb.width / 2, 108, { color: 11, align: "center" });
    lobby.players.forEach((player, i) => {
      const y = 142 + i * 44;
      drawn += fillCircle(fb, 130, y + 10, 13, player.color);
      drawn += drawPaw(fb, 130, y + 10, 0.7, 15);
      drawn += this.font.drawText(fb, `${player.name}${player.host ? "  HOST" : ""}${player.bot ? "  BOT" : ""}`, 158, y, { color: 15, scale: 2 });
      drawn += this.font.drawText(fb, player.ready ? "READY!" : "waiting...", fb.width - 130, y + 2, { color: player.ready ? 10 : 12, align: "right" });
      drawn += this.font.drawText(fb, `ping ${player.pingMs}ms`, 158, y + 22, { color: 7 });
    });
    const chat = lobby.chat.slice(-4);
    chat.forEach((entry, i) => {
      drawn += this.font.drawText(fb, `${entry.from}: ${entry.text}`.slice(0, 64), 104, fb.height - 126 + i * 13, { color: 11 });
    });
    if (lobby.state === "countdown") {
      drawn += drawStamp(fb, fb.width / 2, fb.height / 2, `${Math.ceil(lobby.countdown)}`, { color: 14, scale: 4 }).drawn;
    }
    drawn += drawSataAndagi(fb, 104, 88, 13);
    drawn += drawSataAndagi(fb, fb.width - 104, 88, 13);
    return drawn;
  }
}

export function scriptedInputMatrix({ frames = 240, playerCount = 4, seed = 99, inputDelay = 2 } = {}) {
  const rng = new GameRng(seed);
  const patterns = [
    [DIR.RIGHT, DIR.RIGHT, DIR.DOWN, DIR.DOWN, DIR.LEFT, DIR.LEFT, DIR.UP, DIR.UP],
    [DIR.LEFT, DIR.LEFT, DIR.UP, DIR.UP, DIR.RIGHT, DIR.RIGHT, DIR.DOWN, DIR.DOWN],
    [DIR.DOWN, DIR.DOWN, DIR.LEFT, DIR.LEFT, DIR.UP, DIR.UP, DIR.RIGHT, DIR.RIGHT],
    [DIR.UP, DIR.UP, DIR.RIGHT, DIR.RIGHT, DIR.DOWN, DIR.DOWN, DIR.LEFT, DIR.LEFT],
  ];
  const matrix = [];
  for (let frame = 1; frame <= frames; frame++) {
    const row = [];
    for (let player = 0; player < playerCount; player++) {
      if (frame <= inputDelay) row.push(INPUT_NONE);
      else if (frame % 37 === 0 && rng.chance(1, 3)) row.push(INPUT_NONE);
      else row.push(patterns[player % patterns.length][Math.floor((frame + player * 3) / 9) % 8]);
    }
    matrix.push(row);
  }
  return matrix;
}
export function lockstepReference(config, inputMatrix) {
  const state = createSim(config);
  const checksums = [];
  const events = [];
  for (const row of inputMatrix) {
    events.push(...stepSim(state, row));
    checksums.push(checksumState(state));
    if (state.finished) break;
  }
  return { state, checksums, events, finalChecksum: checksumState(state), frames: state.frame };
}
export function lockstepSessionReference(config, inputMatrix, { localPlayerId = 0, inputDelay = 2 } = {}) {
  const session = new LockstepSession(config, { localPlayerId, inputDelay });
  const frames = inputMatrix.length;
  for (let frame = 1; frame <= frames; frame++) {
    const futureLocalFrame = frame + inputDelay;
    if (futureLocalFrame <= frames) session.submitLocalInput(inputMatrix[futureLocalFrame - 1][localPlayerId]);
    else session.submitLocalInput(INPUT_NONE);
    for (let player = 0; player < session.config.playerCount; player++) {
      if (player === localPlayerId) continue;
      session.receiveRemoteInput(player, frame, inputMatrix[frame - 1][player]);
    }
    session.advance();
    if (session.state.finished) break;
  }
  return {
    session,
    state: session.state,
    finalChecksum: checksumState(session.state),
    frames: session.state.frame,
    desyncs: session.desyncs,
  };
}
export function simulateNetworkMatch({ config = {}, inputMatrix, localPlayerId = 0, inputDelay = 2, latencyFrames = 5 } = {}) {
  if (!inputMatrix || !inputMatrix.length) throw new RangeError("inputMatrix must not be empty");
  const frames = inputMatrix.length;
  const fullConfig = normalizeConfig({ playerCount: inputMatrix[0].length, maxFrames: frames, ...config });
  const session = new RollbackSession(fullConfig, { localPlayerId, inputDelay });
  for (let frame = 1; frame <= frames; frame++) {
    const futureLocalFrame = frame + inputDelay;
    const localInput = futureLocalFrame <= frames ? inputMatrix[futureLocalFrame - 1][localPlayerId] : INPUT_NONE;
    session.advanceWithLocalInput(localInput);
    const deliverFrame = frame - latencyFrames;
    if (deliverFrame >= 1) {
      for (let player = 0; player < fullConfig.playerCount; player++) {
        if (player === localPlayerId) continue;
        session.receiveRemoteInput(player, deliverFrame, inputMatrix[deliverFrame - 1][player]);
      }
    }
    if (session.finished && session.frame < frames) break;
  }
  for (let frame = Math.max(1, frames - latencyFrames + 1); frame <= Math.min(frames, session.frame); frame++) {
    for (let player = 0; player < fullConfig.playerCount; player++) {
      if (player === localPlayerId) continue;
      session.receiveRemoteInput(player, frame, inputMatrix[frame - 1][player]);
    }
  }
  const reference = lockstepReference(fullConfig, inputMatrix.slice(0, session.frame));
  const recorder = new ReplayRecorder(fullConfig, { playerNames: inputMatrix[0].map((_, i) => `player-${i}`) });
  for (let frame = 0; frame < session.frame; frame++) recorder.recordFrame(inputMatrix[frame]);
  const replayBytes = recorder.encode();
  const replayCheck = new ReplayPlayer(replayBytes).verify();
  return {
    session,
    state: session.state,
    frames: session.frame,
    finalChecksum: session.currentChecksum(),
    confirmedFrame: session.confirmedFrame,
    confirmedChecksum: session.confirmedChecksum(),
    lockstepChecksum: reference.finalChecksum,
    equalToLockstep: session.currentChecksum() === reference.finalChecksum,
    rollbackStats: { ...session.stats },
    predictionAccuracy: session.predictionAccuracy(),
    replayBytes,
    replayOk: replayCheck.ok,
    replayChecksum: replayCheck.finalChecksum,
    winner: session.state.winner,
    scoreboard: rankPlayers(session.state).map((snake) => ({
      id: snake.id,
      score: snake.score,
      alive: snake.alive,
      length: snake.alive ? snake.body.length : snake.bestLength,
    })),
  };
}
export function ratingSummary(leaderboard, name) {
  const player = leaderboard.getPlayer(name);
  if (!player) return null;
  return {
    name: player.name,
    rating: Math.round(player.rating),
    tier: tierForRating(player.rating),
    rank: leaderboard.rankOf(name),
    percentile: leaderboard.percentileOf(name),
    wins: player.wins,
    games: player.games,
  };
}
export function createSnakeLobby(options = {}) {
  return new SnakeLobby(options);
}
export function createSnakeMatch(options = {}) {
  return new SnakeMatch(options);
}
