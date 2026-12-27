export const BUTTON = Object.freeze({
  A: 0x01,
  B: 0x02,
  SELECT: 0x04,
  START: 0x08,
  UP: 0x10,
  DOWN: 0x20,
  LEFT: 0x40,
  RIGHT: 0x80,
});
export const BUTTON_ORDER = Object.freeze([
  "A", "B", "SELECT", "START", "UP", "DOWN", "LEFT", "RIGHT",
]);
export const COIN_VALUE = Object.freeze({
  quarter: 1,
  token: 1,
  yen100: 1,
  euro50: 1,
});
export const DEFAULT_DIP_DEFINITIONS = Object.freeze([
  {
    id: "lives",
    name: "Lives",
    bits: [0, 1],
    options: [
      { value: 0, label: "3 lives" },
      { value: 1, label: "4 lives" },
      { value: 2, label: "5 lives" },
      { value: 3, label: "2 lives" },
    ],
    defaultValue: 0,
  },
  {
    id: "difficulty",
    name: "Difficulty",
    bits: [2, 3],
    options: [
      { value: 0, label: "Easy" },
      { value: 1, label: "Normal" },
      { value: 2, label: "Hard" },
      { value: 3, label: "Very Hard" },
    ],
    defaultValue: 1,
  },
  {
    id: "coinage",
    name: "Coinage",
    bits: [4, 5],
    options: [
      { value: 0, label: "1 coin / 1 credit" },
      { value: 1, label: "2 coins / 1 credit" },
      { value: 2, label: "1 coin / 2 credits" },
      { value: 3, label: "Free play" },
    ],
    defaultValue: 0,
  },
  {
    id: "bonus",
    name: "Bonus life at",
    bits: [6, 7],
    options: [
      { value: 0, label: "10000" },
      { value: 1, label: "20000" },
      { value: 2, label: "30000" },
      { value: 3, label: "None" },
    ],
    defaultValue: 0,
  },
  {
    id: "cabinet",
    name: "Cabinet",
    bits: [8],
    options: [
      { value: 0, label: "Upright" },
      { value: 1, label: "Cocktail" },
    ],
    defaultValue: 0,
  },
  {
    id: "demoSounds",
    name: "Demo sounds",
    bits: [9],
    options: [
      { value: 0, label: "Off" },
      { value: 1, label: "On" },
    ],
    defaultValue: 1,
  },
  {
    id: "continue",
    name: "Continue",
    bits: [10],
    options: [
      { value: 0, label: "No" },
      { value: 1, label: "Yes" },
    ],
    defaultValue: 1,
  },
  {
    id: "flipScreen",
    name: "Flip screen",
    bits: [11],
    options: [
      { value: 0, label: "Off" },
      { value: 1, label: "On" },
    ],
    defaultValue: 0,
  },
]);
export class DipSwitchBank {
  constructor(definitions = DEFAULT_DIP_DEFINITIONS) {
    this.definitions = definitions;
    this.value = 0;
    for (const def of definitions) {
      this.setOption(def.id, def.defaultValue ?? 0);
    }
  }
  definition(id) {
    const def = this.definitions.find((entry) => entry.id === id);
    if (!def) throw new RangeError(`unknown DIP switch: ${id}`);
    return def;
  }
  getOption(id) {
    const def = this.definition(id);
    let result = 0;
    def.bits.forEach((bit, index) => {
      if ((this.value >> bit) & 1) result |= 1 << index;
    });
    return result;
  }
  setOption(id, optionValue) {
    const def = this.definition(id);
    if (!def.options.some((option) => option.value === optionValue)) {
      throw new RangeError(`invalid value ${optionValue} for DIP ${id}`);
    }
    def.bits.forEach((bit, index) => {
      if ((optionValue >> index) & 1) this.value |= 1 << bit;
      else this.value &= ~(1 << bit);
    });
    return this.value;
  }
  label(id) {
    const def = this.definition(id);
    const current = this.getOption(id);
    return def.options.find((option) => option.value === current)?.label ?? String(current);
  }
  describe() {
    return this.definitions.map((def) => ({
      id: def.id,
      name: def.name,
      value: this.getOption(def.id),
      label: this.label(def.id),
    }));
  }
  readByte(index) {
    return (this.value >> (index * 8)) & 0xff;
  }
  writeByte(index, byte) {
    const shift = index * 8;
    this.value = (this.value & ~(0xff << shift)) | ((byte & 0xff) << shift);
    return this.value;
  }
  isFreePlay() {
    return this.getOption("coinage") === 3;
  }
  coinsPerCredit() {
    const coinage = this.getOption("coinage");
    if (coinage === 1) return 2;
    return 1;
  }
  creditsPerCoin() {
    const coinage = this.getOption("coinage");
    if (coinage === 2) return 2;
    return 1;
  }
  startingLives() {
    return [3, 4, 5, 2][this.getOption("lives")];
  }
  difficulty() {
    return this.getOption("difficulty");
  }
  snapshot() {
    return { value: this.value };
  }
  restore(state) {
    this.value = state.value | 0;
  }
}
export class CoinMechanism {
  constructor(dipBank) {
    this.dipBank = dipBank;
    this.credits = 0;
    this.coinsInserted = 0;
    this.partialCoins = 0;
    this.coinSlots = [0, 0];
    this.totalCreditsEarned = 0;
    this.serviceCredits = 0;
    this.coinCounter = 0;
    this.lockout = false;
    this.maxCredits = 99;
  }
  insertCoin(slot = 0, kind = "quarter") {
    if (this.lockout) return { accepted: false, credits: this.credits, reason: "lockout" };
    if (!(kind in COIN_VALUE)) return { accepted: false, credits: this.credits, reason: "bad-coin" };
    this.coinsInserted += 1;
    this.coinCounter += 1;
    this.coinSlots[slot & 1] += 1;
    if (this.dipBank.isFreePlay()) {
      return { accepted: true, credits: this.credits, freePlay: true };
    }
    this.partialCoins += COIN_VALUE[kind];
    let earned = 0;
    while (this.partialCoins >= this.dipBank.coinsPerCredit()) {
      this.partialCoins -= this.dipBank.coinsPerCredit();
      earned += this.dipBank.creditsPerCoin();
    }
    this.credits = Math.min(this.maxCredits, this.credits + earned);
    this.totalCreditsEarned += earned;
    return { accepted: true, credits: this.credits, earned };
  }
  serviceCredit() {
    this.serviceCredits += 1;
    this.credits = Math.min(this.maxCredits, this.credits + 1);
    return this.credits;
  }
  canStart(players = 1) {
    if (this.dipBank.isFreePlay()) return true;
    return this.credits >= players;
  }
  consumeCredits(players = 1) {
    if (this.dipBank.isFreePlay()) return true;
    if (this.credits < players) return false;
    this.credits -= players;
    return true;
  }
  refund(amount = 1) {
    this.credits = Math.min(this.maxCredits, this.credits + amount);
    return this.credits;
  }
  reset() {
    this.credits = 0;
    this.partialCoins = 0;
  }
  snapshot() {
    return {
      credits: this.credits,
      coinsInserted: this.coinsInserted,
      partialCoins: this.partialCoins,
      coinSlots: [...this.coinSlots],
      totalCreditsEarned: this.totalCreditsEarned,
      serviceCredits: this.serviceCredits,
      coinCounter: this.coinCounter,
      lockout: this.lockout,
    };
  }
  restore(state) {
    this.credits = state.credits | 0;
    this.coinsInserted = state.coinsInserted | 0;
    this.partialCoins = state.partialCoins | 0;
    this.coinSlots = [...state.coinSlots];
    this.totalCreditsEarned = state.totalCreditsEarned | 0;
    this.serviceCredits = state.serviceCredits | 0;
    this.coinCounter = state.coinCounter | 0;
    this.lockout = Boolean(state.lockout);
  }
}
export class GamepadState {
  constructor(player = 0) {
    this.player = player;
    this.buttons = 0;
    this.previous = 0;
    this.shiftRegister = 0;
    this.strobe = false;
    this.autofire = new Map();
    this.frame = 0;
  }
  press(button) {
    const mask = typeof button === "string" ? BUTTON[button.toUpperCase()] : button;
    if (!mask) throw new RangeError(`unknown button: ${button}`);
    this.buttons |= mask;
  }
  release(button) {
    const mask = typeof button === "string" ? BUTTON[button.toUpperCase()] : button;
    if (!mask) throw new RangeError(`unknown button: ${button}`);
    this.buttons &= ~mask;
  }
  setButtons(mask) {
    this.buttons = mask & 0xff;
  }
  isDown(button) {
    const mask = typeof button === "string" ? BUTTON[button.toUpperCase()] : button;
    return (this.buttons & mask) !== 0;
  }
  justPressed(button) {
    const mask = typeof button === "string" ? BUTTON[button.toUpperCase()] : button;
    return (this.buttons & mask) !== 0 && (this.previous & mask) === 0;
  }
  justReleased(button) {
    const mask = typeof button === "string" ? BUTTON[button.toUpperCase()] : button;
    return (this.buttons & mask) === 0 && (this.previous & mask) !== 0;
  }
  setAutofire(button, periodFrames) {
    const mask = typeof button === "string" ? BUTTON[button.toUpperCase()] : button;
    if (periodFrames <= 0) this.autofire.delete(mask);
    else this.autofire.set(mask, periodFrames);
  }
  effectiveButtons() {
    let result = this.buttons;
    for (const [mask, period] of this.autofire.entries()) {
      if ((this.buttons & mask) !== 0) {
        const phase = Math.floor(this.frame / Math.max(1, period)) % 2;
        if (phase === 1) result &= ~mask;
        else result |= mask;
      }
    }
    if ((result & BUTTON.UP) && (result & BUTTON.DOWN)) {
      result &= ~(BUTTON.UP | BUTTON.DOWN);
    }
    if ((result & BUTTON.LEFT) && (result & BUTTON.RIGHT)) {
      result &= ~(BUTTON.LEFT | BUTTON.RIGHT);
    }
    return result & 0xff;
  }
  latch() {
    this.shiftRegister = this.effectiveButtons();
  }
  readSerial() {
    if (this.strobe) {
      return this.effectiveButtons() & BUTTON.A ? 1 : 0;
    }
    const bit = this.shiftRegister & 1;
    this.shiftRegister = (this.shiftRegister >> 1) | 0x80;
    return bit;
  }
  writeStrobe(value) {
    const next = (value & 1) !== 0;
    if (this.strobe && !next) this.latch();
    this.strobe = next;
    if (this.strobe) this.latch();
  }
  endFrame() {
    this.previous = this.effectiveButtons();
    this.frame += 1;
  }
  directionVector() {
    let dx = 0;
    let dy = 0;
    if (this.isDown("LEFT")) dx -= 1;
    if (this.isDown("RIGHT")) dx += 1;
    if (this.isDown("UP")) dy -= 1;
    if (this.isDown("DOWN")) dy += 1;
    return { dx, dy };
  }
  snapshot() {
    return {
      buttons: this.buttons,
      previous: this.previous,
      shiftRegister: this.shiftRegister,
      strobe: this.strobe,
      frame: this.frame,
    };
  }
  restore(state) {
    this.buttons = state.buttons & 0xff;
    this.previous = state.previous & 0xff;
    this.shiftRegister = state.shiftRegister & 0xff;
    this.strobe = Boolean(state.strobe);
    this.frame = state.frame | 0;
  }
}
export const KEYBOARD_MAP_P1 = Object.freeze({
  ArrowUp: "UP",
  ArrowDown: "DOWN",
  ArrowLeft: "LEFT",
  ArrowRight: "RIGHT",
  KeyZ: "A",
  KeyX: "B",
  Enter: "START",
  ShiftRight: "SELECT",
});
export const KEYBOARD_MAP_P2 = Object.freeze({
  KeyW: "UP",
  KeyS: "DOWN",
  KeyA: "LEFT",
  KeyD: "RIGHT",
  KeyF: "A",
  KeyG: "B",
  Digit1: "START",
  Digit2: "SELECT",
});
export class InputSystem {
  constructor() {
    this.dipBank = new DipSwitchBank();
    this.coin = new CoinMechanism(this.dipBank);
    this.players = [new GamepadState(0), new GamepadState(1)];
    this.serviceButton = false;
    this.testButton = false;
    this.tilt = false;
    this.coinSwitches = [false, false];
    this.startButtons = [false, false];
    this.frame = 0;
    this.recording = null;
    this.playback = null;
    this.playbackIndex = 0;
  }
  press(player, button) {
    this.players[player & 1].press(button);
  }
  release(player, button) {
    this.players[player & 1].release(button);
  }
  insertCoin(slot = 0) {
    this.coinSwitches[slot & 1] = true;
    const result = this.coin.insertCoin(slot);
    this.coinSwitches[slot & 1] = false;
    return result;
  }
  pressStart(player = 0) {
    this.startButtons[player & 1] = true;
    this.players[player & 1].press("START");
  }
  releaseStart(player = 0) {
    this.startButtons[player & 1] = false;
    this.players[player & 1].release("START");
  }
  handleKey(code, down) {
    let handled = false;
    if (code in KEYBOARD_MAP_P1) {
      if (down) this.press(0, KEYBOARD_MAP_P1[code]);
      else this.release(0, KEYBOARD_MAP_P1[code]);
      handled = true;
    }
    if (code in KEYBOARD_MAP_P2) {
      if (down) this.press(1, KEYBOARD_MAP_P2[code]);
      else this.release(1, KEYBOARD_MAP_P2[code]);
      handled = true;
    }
    if (code === "Digit5" && down) {
      this.insertCoin(0);
      handled = true;
    }
    if (code === "Digit6" && down) {
      this.insertCoin(1);
      handled = true;
    }
    if (code === "F2" && down) {
      this.serviceButton = !this.serviceButton;
      handled = true;
    }
    return handled;
  }
  writeControllerPort(value) {
    this.players[0].writeStrobe(value);
    this.players[1].writeStrobe(value);
  }
  readController(player) {
    return this.players[player & 1].readSerial();
  }
  readCoinPort() {
    let value = 0;
    if (this.coinSwitches[0]) value |= 0x01;
    if (this.coinSwitches[1]) value |= 0x02;
    if (this.startButtons[0]) value |= 0x04;
    if (this.startButtons[1]) value |= 0x08;
    if (this.serviceButton) value |= 0x10;
    if (this.testButton) value |= 0x20;
    if (this.tilt) value |= 0x40;
    if (this.coin.canStart(1)) value |= 0x80;
    return value;
  }
  readDipPort(index = 0) {
    return this.dipBank.readByte(index);
  }
  startRecording() {
    this.recording = [];
    return this.recording;
  }
  stopRecording() {
    const log = this.recording;
    this.recording = null;
    return log ?? [];
  }
  startPlayback(log) {
    this.playback = log.map((entry) => ({ ...entry }));
    this.playbackIndex = 0;
  }
  stopPlayback() {
    this.playback = null;
    this.playbackIndex = 0;
  }
  endFrame() {
    if (this.playback && this.playbackIndex < this.playback.length) {
      const entry = this.playback[this.playbackIndex];
      this.playbackIndex += 1;
      this.players[0].setButtons(entry.p1 ?? 0);
      this.players[1].setButtons(entry.p2 ?? 0);
      if (entry.coin) this.insertCoin(entry.coin - 1);
    }
    if (this.recording) {
      this.recording.push({
        frame: this.frame,
        p1: this.players[0].effectiveButtons(),
        p2: this.players[1].effectiveButtons(),
      });
    }
    this.players[0].endFrame();
    this.players[1].endFrame();
    this.frame += 1;
  }
  snapshot() {
    return {
      dip: this.dipBank.snapshot(),
      coin: this.coin.snapshot(),
      players: this.players.map((player) => player.snapshot()),
      serviceButton: this.serviceButton,
      testButton: this.testButton,
      tilt: this.tilt,
      frame: this.frame,
    };
  }
  restore(state) {
    this.dipBank.restore(state.dip);
    this.coin.restore(state.coin);
    state.players.forEach((saved, i) => this.players[i].restore(saved));
    this.serviceButton = Boolean(state.serviceButton);
    this.testButton = Boolean(state.testButton);
    this.tilt = Boolean(state.tilt);
    this.frame = state.frame | 0;
  }
}
export function buttonsToString(mask) {
  return BUTTON_ORDER.filter((name) => (mask & BUTTON[name]) !== 0).join("+") || "-";
}
export function parseButtonString(text) {
  let mask = 0;
  for (const part of String(text).split(/[+, ]+/)) {
    const name = part.trim().toUpperCase();
    if (!name || name === "-") continue;
    if (!(name in BUTTON)) throw new RangeError(`unknown button in string: ${part}`);
    mask |= BUTTON[name];
  }
  return mask;
}
export function encodeInputLog(log) {
  const out = new Uint8Array(log.length * 2);
  log.forEach((entry, i) => {
    out[i * 2] = entry.p1 & 0xff;
    out[i * 2 + 1] = entry.p2 & 0xff;
  });
  return out;
}
export function decodeInputLog(bytes) {
  const log = [];
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    log.push({ frame: i / 2, p1: bytes[i], p2: bytes[i + 1] });
  }
  return log;
}
export function compressInputLog(log) {
  const runs = [];
  for (const entry of log) {
    const last = runs[runs.length - 1];
    if (last && last.p1 === entry.p1 && last.p2 === entry.p2 && last.count < 65535) {
      last.count += 1;
    } else {
      runs.push({ p1: entry.p1, p2: entry.p2, count: 1 });
    }
  }
  return runs;
}
export function decompressInputLog(runs) {
  const log = [];
  let frame = 0;
  for (const run of runs) {
    for (let i = 0; i < run.count; i += 1) {
      log.push({ frame, p1: run.p1, p2: run.p2 });
      frame += 1;
    }
  }
  return log;
}
