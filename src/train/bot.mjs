import { clamp } from "./util.mjs";
import { brakingDistanceKm, safeSpeedForDistance } from "./train.mjs";
export const BOT_MODES = ["eco", "punctual", "cute-slow", "recovery"];
export class DriverBot {
  constructor(options = {}) {
    this.mode = BOT_MODES.includes(options.mode) ? options.mode : "punctual";
    this.skill = clamp(options.skill ?? 0.85, 0, 1);
    this.decisions = 0;
    this.energySaved = 0;
    this.hardBrakes = 0;
    this.lastTarget = 0;
  }
  setMode(mode) {
    if (!BOT_MODES.includes(mode)) {
      throw new Error(`unknown bot mode ${mode}`);
    }
    this.mode = mode;
    return this.mode;
  }
  modeFactor() {
    if (this.mode === "eco") {
      return 0.78;
    }
    if (this.mode === "cute-slow") {
      return 0.62;
    }
    if (this.mode === "recovery") {
      return 1;
    }
    return 0.92;
  }
  decide(train, context = {}) {
    this.decisions += 1;
    if (train.state === "dwelling") {
      return this.decideDwell(train, context);
    }
    if (train.state === "depot" || train.state === "arrived" || train.state === "maintenance") {
      return { targetSpeedKmh: 0, throttle: 0, brake: 1, depart: false, reason: "not in service" };
    }
    if (context.obstacleAhead) {
      this.hardBrakes += 1;
      return { targetSpeedKmh: 0, throttle: 0, brake: 1, emergency: true, depart: false, reason: "obstacle" };
    }
    if (context.signal === "red") {
      const stopDistance = context.signalDistanceKm ?? 0.4;
      const target = safeSpeedForDistance(Math.max(0.02, stopDistance - 0.03), train.brakeKmhPerMin, train.maxSpeedKmh);
      return { targetSpeedKmh: target, throttle: 0, brake: 1, depart: false, reason: "red signal" };
    }
    const limit = Math.min(train.maxSpeedKmh, context.speedLimitKmh ?? train.currentSpeedLimit ?? train.maxSpeedKmh);
    let target = limit * this.modeFactor();
    if (context.signal === "yellow") {
      target = Math.min(target, limit * 0.45);
    }
    if (context.weather === "gentle-rain") {
      target *= 0.85;
    }
    if (context.deerNearTrack) {
      target = Math.min(target, 18);
    }
    if (context.scenic && this.mode === "cute-slow") {
      target = Math.min(target, 32);
    }
    const remaining = train.remainingLegKm();
    const approachTarget = safeSpeedForDistance(Math.max(0.01, remaining), train.brakeKmhPerMin, train.maxSpeedKmh);
    if (remaining < 1.2) {
      target = Math.min(target, Math.max(6, approachTarget));
    }
    if (remaining < 0.08) {
      target = Math.min(target, 10);
    }
    const delay = context.delayMinutes ?? train.delayMinutes ?? 0;
    if (delay > 5 && this.mode !== "cute-slow") {
      target = Math.min(limit, target * 1.12);
    }
    if (context.deerNearTrack) {
      target = Math.min(target, 18);
    }
    if (context.signal === "yellow") {
      target = Math.min(target, limit * 0.45);
    }
    if (this.mode === "eco" && delay <= 2) {
      this.energySaved += Math.max(0, (limit - target) * 0.01);
    }
    const skillWobble = 1 + (1 - this.skill) * 0.04;
    target = clamp(target * skillWobble, 0, train.maxSpeedKmh);
    if (context.deerNearTrack) {
      target = Math.min(target, 18);
    }
    const accelerating = target > train.speedKmh + 1;
    const braking = target < train.speedKmh - 3;
    if (braking && train.speedKmh - target > 30) {
      this.hardBrakes += 1;
    }
    this.lastTarget = target;
    return {
      targetSpeedKmh: Math.round(target * 10) / 10,
      throttle: accelerating ? (this.mode === "eco" ? 0.65 : 1) : 0.25,
      brake: braking ? 1 : 0.4,
      depart: false,
      reason: this.reasonFor(context, remaining, delay),
      brakingDistanceKm: brakingDistanceKm(train.speedKmh, train.brakeKmhPerMin),
    };
  }
  decideDwell(train, context) {
    const waiting = context.waitingHere ?? 0;
    const crowding = train.crowding();
    if (train.dwellRemaining > 0) {
      return { targetSpeedKmh: 0, throttle: 0, brake: 1, depart: false, reason: "doors open" };
    }
    if (context.trackClosedAhead) {
      return { targetSpeedKmh: 0, throttle: 0, brake: 1, depart: false, reason: "track closed ahead" };
    }
    if (waiting > 0 && crowding < 0.95 && context.holdForPassengers) {
      return { targetSpeedKmh: 0, throttle: 0, brake: 1, depart: false, reason: "waiting for passengers" };
    }
    if (context.deerOnPlatform && this.mode === "cute-slow") {
      return { targetSpeedKmh: 0, throttle: 0, brake: 1, depart: false, reason: "jelonek is boarding slowly" };
    }
    return { targetSpeedKmh: 0, throttle: 0, brake: 0, depart: true, reason: "ready to depart" };
  }
  reasonFor(context, remaining, delay) {
    if (context.deerNearTrack) {
      return "jelonek near the track, gently now";
    }
    if (remaining < 0.3) {
      return "approaching station";
    }
    if (delay > 5) {
      return "recovering delay";
    }
    if (this.mode === "eco") {
      return "coasting to save energy";
    }
    if (this.mode === "cute-slow") {
      return "slow for the clouds";
    }
    return "cruising";
  }
  chooseMode(context = {}) {
    if ((context.delayMinutes ?? 0) > 8) {
      return this.setMode("recovery");
    }
    if (context.festival || context.deerPresent) {
      return this.setMode("cute-slow");
    }
    if (context.energyBudgetTight) {
      return this.setMode("eco");
    }
    return this.setMode("punctual");
  }
  score(context = {}) {
    let score = 70;
    score += this.skill * 15;
    score -= this.hardBrakes * 1.5;
    score += Math.min(8, this.energySaved);
    score -= clamp(context.delayMinutes ?? 0, 0, 30) * 0.8;
    score += context.passengerSatisfaction ? (context.passengerSatisfaction - 70) * 0.2 : 0;
    return clamp(Math.round(score), 0, 100);
  }
  serialize() {
    return { mode: this.mode, skill: this.skill, decisions: this.decisions, energySaved: this.energySaved, hardBrakes: this.hardBrakes };
  }
  static deserialize(data) {
    const bot = new DriverBot(data);
    bot.decisions = data.decisions ?? 0;
    bot.energySaved = data.energySaved ?? 0;
    bot.hardBrakes = data.hardBrakes ?? 0;
    return bot;
  }
}
export function signalFor(train, otherTrains) {
  for (const other of otherTrains) {
    if (other.id === train.id) {
      continue;
    }
    if (other.legFrom === train.legFrom && other.legTo === train.legTo && other.legProgressKm > train.legProgressKm) {
      const gap = other.legProgressKm - train.legProgressKm;
      if (gap < 0.5) {
        return { signal: "red", distanceKm: gap };
      }
      if (gap < 1.2) {
        return { signal: "yellow", distanceKm: gap };
      }
    }
    if (other.stationId === train.nextStationId && other.state === "dwelling") {
      return { signal: "yellow", distanceKm: train.remainingLegKm() };
    }
  }
  return { signal: "green", distanceKm: Infinity };
}
