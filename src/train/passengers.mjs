import { cuteName } from "./rng.mjs";
import { average, clamp, sum } from "./util.mjs";
export const ARCHETYPES = {
  student: { patience: 14, fareClass: "discount", luggage: 0.3, cuteLove: 0.7, snackChance: 0.45, stampLove: 0.8 },
  grandma: { patience: 22, fareClass: "senior", luggage: 0.5, cuteLove: 0.9, snackChance: 0.6, stampLove: 0.5 },
  tourist: { patience: 18, fareClass: "full", luggage: 0.8, cuteLove: 0.85, snackChance: 0.7, stampLove: 0.95 },
  commuter: { patience: 9, fareClass: "pass", luggage: 0.2, cuteLove: 0.35, snackChance: 0.2, stampLove: 0.2 },
  cat: { patience: 30, fareClass: "free", luggage: 0, cuteLove: 1, snackChance: 0.3, stampLove: 0.4 },
  artist: { patience: 20, fareClass: "full", luggage: 0.6, cuteLove: 0.95, snackChance: 0.5, stampLove: 0.9 },
  child: { patience: 8, fareClass: "discount", luggage: 0.1, cuteLove: 1, snackChance: 0.85, stampLove: 1 },
  deerFriend: { patience: 26, fareClass: "full", luggage: 0.4, cuteLove: 1, snackChance: 0.55, stampLove: 0.85 },
};
let passengerCounter = 0;
export function resetPassengerCounter(value = 0) {
  passengerCounter = value;
}
export function createPassenger(rng, network, options = {}) {
  const stationIds = [...network.stations.values()].filter((s) => !s.closed).map((s) => s.id);
  if (stationIds.length < 2) {
    throw new Error("need two open stations for passengers");
  }
  const archetypeName = options.archetype || rng.weighted([
    { value: "student", weight: 22 },
    { value: "grandma", weight: 14 },
    { value: "tourist", weight: 18 },
    { value: "commuter", weight: 24 },
    { value: "cat", weight: 4 },
    { value: "artist", weight: 8 },
    { value: "child", weight: 6 },
    { value: "deerFriend", weight: 4 },
  ]);
  const archetype = ARCHETYPES[archetypeName];
  const originId = options.originId || weightedStation(rng, network, stationIds);
  let destinationId = options.destinationId || weightedStation(rng, network, stationIds);
  let guard = 0;
  while (destinationId === originId && guard < 20) {
    destinationId = weightedStation(rng, network, stationIds);
    guard += 1;
  }
  if (destinationId === originId) {
    destinationId = stationIds.find((id) => id !== originId);
  }
  passengerCounter += 1;
  const path = network.shortestPath(originId, destinationId, { preferScenic: archetype.cuteLove > 0.8 });
  return {
    id: options.id || `pax-${passengerCounter}`,
    name: options.name || cuteName(rng, rng.int(2, 3)),
    archetype: archetypeName,
    originId,
    destinationId,
    path: path ? path.stations : [originId, destinationId],
    distanceKm: path ? path.distanceKm : 1,
    zones: path ? path.zones : 1,
    fareClass: archetype.fareClass,
    patience: Math.max(6, rng.gaussian(archetype.patience * 1.9, 6)),
    luggage: clamp(rng.gaussian(archetype.luggage, 0.2), 0, 1),
    cuteLove: archetype.cuteLove,
    snackChance: archetype.snackChance,
    stampLove: archetype.stampLove,
    groupSize: options.groupSize || (rng.chance(0.18) ? rng.int(2, 4) : 1),
    arrivedMinute: options.minute ?? 0,
    boardedMinute: null,
    alightedMinute: null,
    state: "waiting",
    satisfaction: 70,
    stamps: [],
    snacksBought: 0,
    farePaid: 0,
    complaints: 0,
    compliments: 0,
  };
}
export function weightedStation(rng, network, stationIds) {
  const entries = stationIds.map((id) => ({ value: id, weight: network.demandWeight(id) + 0.1 }));
  return rng.weighted(entries);
}
export function demandFactor(minute, options = {}) {
  const hour = minute / 60;
  let factor = 0.25;
  factor += 0.9 * Math.exp(-((hour - 8) ** 2) / 2.5);
  factor += 0.85 * Math.exp(-((hour - 17.5) ** 2) / 3);
  factor += 0.45 * Math.exp(-((hour - 12.5) ** 2) / 4);
  if (hour < 5.5 || hour > 23) {
    factor *= 0.15;
  }
  if (options.weekend) {
    factor = factor * 0.75 + 0.3;
  }
  if (options.festival) {
    factor *= 1.8;
  }
  if (options.rain) {
    factor *= 0.82;
  }
  if (options.cloudyCute) {
    factor *= 1.12;
  }
  if (options.deerVisiting) {
    factor *= 1.35;
  }
  return clamp(factor, 0.02, 3.5);
}
export function spawnPassengers(rng, network, minute, options = {}) {
  const base = options.baseRate ?? 6;
  const factor = demandFactor(minute, options);
  const count = rng.poisson(base * factor * (options.scale ?? 1));
  const passengers = [];
  for (let i = 0; i < count; i++) {
    passengers.push(createPassenger(rng, network, { minute }));
  }
  return passengers;
}
export class PassengerQueue {
  constructor() {
    this.waiting = [];
    this.riding = [];
    this.done = [];
    this.leftAngry = [];
    this.doneBase = 0;
    this.leftBase = 0;
  }
  add(passengers) {
    for (const passenger of passengers) {
      passenger.state = "waiting";
      this.waiting.push(passenger);
    }
    return passengers.length;
  }
  waitingAt(stationId) {
    return this.waiting.filter((p) => p.originId === stationId);
  }
  boardAt(stationId, capacity, minute, nextStops = null) {
    const boarded = [];
    const remaining = [];
    let seats = capacity;
    for (const passenger of this.waiting) {
      const wantsHere = passenger.originId === stationId;
      const routeOk = !nextStops || nextStops.includes(passenger.destinationId) || nextStops.includes(passenger.path[1]);
      if (wantsHere && routeOk && seats >= passenger.groupSize) {
        passenger.state = "riding";
        passenger.boardedMinute = minute;
        passenger.waitMinutes = minute - passenger.arrivedMinute;
        seats -= passenger.groupSize;
        boarded.push(passenger);
        this.riding.push(passenger);
      } else {
        remaining.push(passenger);
      }
    }
    this.waiting = remaining;
    return boarded;
  }
  alightAt(stationId, minute, context = {}) {
    const alighted = [];
    const stillRiding = [];
    for (const passenger of this.riding) {
      if (passenger.destinationId === stationId) {
        passenger.state = "done";
        passenger.alightedMinute = minute;
        passenger.satisfaction = scoreSatisfaction(passenger, context);
        alighted.push(passenger);
        this.done.push(passenger);
      } else {
        stillRiding.push(passenger);
      }
    }
    this.riding = stillRiding;
    return alighted;
  }
  tickPatience(minute, context = {}) {
    const left = [];
    const staying = [];
    for (const passenger of this.waiting) {
      const waited = minute - passenger.arrivedMinute;
      const comfortBonus = context.cuteness ? context.cuteness * 0.7 : 0;
      const andagiBonus = context.andagiAvailable ? 4 : 0;
      if (waited > passenger.patience + comfortBonus + andagiBonus) {
        passenger.state = "left";
        passenger.satisfaction = clamp(35 - (waited - passenger.patience), 0, 100);
        passenger.complaints += 1;
        left.push(passenger);
        this.leftAngry.push(passenger);
      } else {
        staying.push(passenger);
      }
    }
    this.waiting = staying;
    return left;
  }
  onboardCount() {
    return sum(this.riding, (p) => p.groupSize);
  }
  waitingCount() {
    return sum(this.waiting, (p) => p.groupSize);
  }
  stats() {
    const finished = [...this.done, ...this.leftAngry];
    return {
      waiting: this.waiting.length,
      waitingPeople: this.waitingCount(),
      riding: this.riding.length,
      ridingPeople: this.onboardCount(),
      done: this.doneBase + this.done.length,
      leftAngry: this.leftBase + this.leftAngry.length,
      averageSatisfaction: finished.length ? average(finished, (p) => p.satisfaction) : 70,
      averageWait: this.done.length ? average(this.done, (p) => p.waitMinutes ?? 0) : 0,
      complaints: sum(finished, (p) => p.complaints),
      compliments: sum(finished, (p) => p.compliments),
    };
  }
  byArchetype() {
    const counts = {};
    for (const passenger of [...this.waiting, ...this.riding, ...this.done]) {
      counts[passenger.archetype] = (counts[passenger.archetype] || 0) + 1;
    }
    return counts;
  }
  serialize() {
    return {
      waiting: this.waiting.map((p) => ({ ...p })),
      riding: this.riding.map((p) => ({ ...p })),
      doneCount: this.doneBase + this.done.length,
      leftCount: this.leftBase + this.leftAngry.length,
    };
  }
  static deserialize(data) {
    const queue = new PassengerQueue();
    queue.waiting = (data.waiting || []).map((p) => ({ ...p }));
    queue.riding = (data.riding || []).map((p) => ({ ...p }));
    queue.doneBase = data.doneCount ?? 0;
    queue.leftBase = data.leftCount ?? 0;
    return queue;
  }
}
export function scoreSatisfaction(passenger, context = {}) {
  let score = 72;
  const waited = passenger.waitMinutes ?? 0;
  score -= Math.max(0, waited - 5) * 1.6;
  score -= (context.delayMinutes ?? 0) * 2.2;
  score -= clamp((context.crowding ?? 0) - 0.7, 0, 1) * 28;
  score += (context.cuteness ?? 5) * passenger.cuteLove * 1.4;
  score += (context.scenic ?? 5) * passenger.cuteLove * 0.7;
  if (context.andagiAvailable) {
    score += 5 * passenger.snackChance + 2;
  }
  if (context.deerSeen) {
    score += 9 * passenger.cuteLove;
  }
  if (context.stampCollected) {
    score += 6 * passenger.stampLove;
  }
  if (context.announcementCute) {
    score += 2;
  }
  if (passenger.luggage > 0.7 && context.crowding > 0.8) {
    score -= 6;
  }
  return clamp(Math.round(score), 0, 100);
}
export function collectStamp(passenger, station) {
  if (!passenger.stamps.includes(station.stampId)) {
    passenger.stamps.push(station.stampId);
    if (passenger.stampLove > 0.7) {
      passenger.compliments += 1;
    }
    return true;
  }
  return false;
}
export function stampProgress(passenger, totalStamps) {
  return {
    collected: passenger.stamps.length,
    total: totalStamps,
    share: totalStamps ? passenger.stamps.length / totalStamps : 0,
    complete: passenger.stamps.length >= totalStamps,
  };
}
export function maybeBuySnack(rng, passenger, price, freshness = 1) {
  const chance = passenger.snackChance * clamp(freshness, 0.2, 1) * (price > 6 ? 0.55 : 1);
  if (rng.chance(chance)) {
    passenger.snacksBought += passenger.groupSize;
    return passenger.groupSize;
  }
  return 0;
}
export function forecastDemand(network, minute, options = {}) {
  const factor = demandFactor(minute, options);
  const rows = [];
  for (const station of network.stations.values()) {
    const expected = network.demandWeight(station.id) * factor * 2.2;
    rows.push({ stationId: station.id, expected: Math.round(expected * 10) / 10, factor });
  }
  return rows.sort((a, b) => b.expected - a.expected);
}
