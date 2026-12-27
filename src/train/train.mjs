import { clamp, sum } from "./util.mjs";
export const TRAIN_STATES = ["depot", "dwelling", "departing", "running", "braking", "arrived", "emergency", "maintenance"];
export function createTrain(spec = {}) {
  const cars = Math.max(1, Math.floor(spec.cars ?? 3));
  return {
    id: spec.id ?? "train-1",
    name: spec.name ?? "Mofumofu Local",
    cars,
    capacityPerCar: spec.capacityPerCar ?? 42,
    maxSpeedKmh: spec.maxSpeedKmh ?? 75,
    accelKmhPerMin: spec.accelKmhPerMin ?? 28,
    brakeKmhPerMin: spec.brakeKmhPerMin ?? 38,
    state: "depot",
    speedKmh: 0,
    stationId: spec.stationId ?? "mofumofu",
    nextStationId: null,
    legFrom: null,
    legTo: null,
    legKm: 0,
    legProgressKm: 0,
    route: [],
    routeIndex: 0,
    dwellRemaining: 0,
    delayMinutes: 0,
    energyUsed: 0,
    kmTravelled: 0,
    wear: clamp(spec.wear ?? 0.05, 0, 1),
    cleanliness: clamp(spec.cleanliness ?? 0.9, 0, 1),
    onboard: 0,
    doorsOpen: false,
    tripId: null,
    lineId: null,
    incidents: 0,
  };
}
export function trainCapacity(train) {
  return train.cars * train.capacityPerCar;
}
export function crowding(train) {
  return clamp(train.onboard / trainCapacity(train), 0, 1.4);
}
export function brakingDistanceKm(speedKmh, brakeKmhPerMin) {
  if (speedKmh <= 0) {
    return 0;
  }
  const minutes = speedKmh / brakeKmhPerMin;
  return (speedKmh / 60) * minutes * 0.5;
}
export function safeSpeedForDistance(distanceKm, brakeKmhPerMin, maxSpeedKmh) {
  if (distanceKm <= 0) {
    return 0;
  }
  let lo = 0;
  let hi = maxSpeedKmh;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    if (brakingDistanceKm(mid, brakeKmhPerMin) <= distanceKm) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return lo;
}
export class TrainUnit {
  constructor(spec = {}) {
    Object.assign(this, createTrain(spec));
  }
  assignRoute(stops, lineId = null, tripId = null) {
    if (!Array.isArray(stops) || stops.length < 2) {
      throw new Error("route needs at least two stops");
    }
    this.route = [...stops];
    this.routeIndex = 0;
    this.stationId = stops[0];
    this.nextStationId = stops[1];
    this.lineId = lineId;
    this.tripId = tripId;
    this.state = "dwelling";
    this.dwellRemaining = 1;
    this.doorsOpen = true;
    return this;
  }
  capacity() {
    return trainCapacity(this);
  }
  crowding() {
    return crowding(this);
  }
  remainingLegKm() {
    return Math.max(0, this.legKm - this.legProgressKm);
  }
  position(network) {
    if (this.state === "dwelling" || this.state === "depot" || this.state === "arrived") {
      const station = network.stations.get(this.stationId);
      return station ? { x: station.x, y: station.y, stationId: this.stationId } : { x: 0, y: 0 };
    }
    const from = network.stations.get(this.legFrom);
    const to = network.stations.get(this.legTo);
    if (!from || !to || this.legKm <= 0) {
      return { x: from?.x ?? 0, y: from?.y ?? 0 };
    }
    const t = clamp(this.legProgressKm / this.legKm, 0, 1);
    return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, t };
  }
  depart(network) {
    if (this.state !== "dwelling") {
      return { departed: false, reason: `state ${this.state}` };
    }
    if (this.routeIndex >= this.route.length - 1) {
      this.state = "arrived";
      return { departed: false, reason: "terminus" };
    }
    const from = this.route[this.routeIndex];
    const to = this.route[this.routeIndex + 1];
    const track = network.trackBetween(from, to);
    if (!track) {
      throw new Error(`no track ${from}-${to}`);
    }
    if (track.closed) {
      this.delayMinutes += 1;
      return { departed: false, reason: "track closed" };
    }
    this.legFrom = from;
    this.legTo = to;
    this.nextStationId = to;
    this.legKm = track.lengthKm;
    this.legProgressKm = 0;
    this.doorsOpen = false;
    this.state = "departing";
    this.currentTrackId = track.id;
    this.currentSpeedLimit = track.speedLimitKmh;
    return { departed: true, from, to };
  }
  applyControl(control, dtMinutes) {
    const target = clamp(control.targetSpeedKmh ?? 0, 0, this.maxSpeedKmh);
    if (control.emergency) {
      this.state = "emergency";
      this.speedKmh = Math.max(0, this.speedKmh - this.brakeKmhPerMin * 1.6 * dtMinutes);
      this.incidents += 1;
      return this.speedKmh;
    }
    if (this.speedKmh < target) {
      const accel = this.accelKmhPerMin * (1 - this.wear * 0.25) * (control.throttle ?? 1);
      this.speedKmh = Math.min(target, this.speedKmh + accel * dtMinutes);
      if (this.state === "departing" && this.speedKmh > 5) {
        this.state = "running";
      }
    } else if (this.speedKmh > target) {
      const brake = this.brakeKmhPerMin * (control.brake ?? 1);
      this.speedKmh = Math.max(target, this.speedKmh - brake * dtMinutes);
      if (this.state === "running") {
        this.state = "braking";
      }
    }
    return this.speedKmh;
  }
  step(network, control, dtMinutes = 1) {
    const events = [];
    if (this.state === "dwelling") {
      this.speedKmh = 0;
      this.dwellRemaining -= dtMinutes;
      if (this.dwellRemaining <= 0 && control.depart) {
        const result = this.depart(network);
        if (result.departed) {
          events.push({ type: "departed", trainId: this.id, from: result.from, to: result.to });
        } else if (result.reason === "terminus") {
          events.push({ type: "terminus", trainId: this.id, stationId: this.stationId });
        }
      }
      return events;
    }
    if (this.state === "depot" || this.state === "arrived" || this.state === "maintenance") {
      this.speedKmh = 0;
      return events;
    }
    this.applyControl(control, dtMinutes);
    const travelled = (this.speedKmh / 60) * dtMinutes;
    const advance = Math.min(travelled, this.remainingLegKm());
    this.legProgressKm += advance;
    this.kmTravelled += advance;
    const loadFactor = 0.7 + this.crowding() * 0.5;
    this.energyUsed += advance * loadFactor * (0.4 + this.speedKmh / 120);
    this.wear = clamp(this.wear + advance * 0.00012, 0, 1);
    this.cleanliness = clamp(this.cleanliness - advance * 0.0006, 0.1, 1);
    if (this.remainingLegKm() <= 0.001 && this.speedKmh <= 12) {
      this.arrive(events);
    } else if (this.remainingLegKm() <= 0.001) {
      this.speedKmh = Math.max(0, this.speedKmh - this.brakeKmhPerMin * dtMinutes);
      if (this.speedKmh <= 12) {
        this.arrive(events);
      }
    }
    return events;
  }
  arrive(events = []) {
    this.stationId = this.legTo;
    this.routeIndex += 1;
    this.speedKmh = 0;
    this.legProgressKm = 0;
    this.legKm = 0;
    const isTerminus = this.routeIndex >= this.route.length - 1;
    this.state = isTerminus ? "arrived" : "dwelling";
    this.dwellRemaining = isTerminus ? 0 : 1;
    this.doorsOpen = true;
    this.nextStationId = isTerminus ? null : this.route[this.routeIndex + 1];
    events.push({ type: "arrived", trainId: this.id, stationId: this.stationId, terminus: isTerminus });
    return events;
  }
  board(count) {
    const room = Math.max(0, this.capacity() - this.onboard);
    const boarded = Math.min(room, count);
    this.onboard += boarded;
    return boarded;
  }
  alight(count) {
    const leaving = Math.min(this.onboard, count);
    this.onboard -= leaving;
    return leaving;
  }
  setOnboard(count) {
    this.onboard = clamp(count, 0, this.capacity());
  }
  maintain() {
    this.wear = clamp(this.wear - 0.35, 0, 1);
    this.cleanliness = 1;
    if (this.state === "maintenance") {
      this.state = "depot";
    }
    return { wear: this.wear, cleanliness: this.cleanliness };
  }
  needsMaintenance() {
    return this.wear > 0.75 || this.cleanliness < 0.35;
  }
  reverseRoute() {
    this.route = [...this.route].reverse();
    this.routeIndex = 0;
    this.stationId = this.route[0];
    this.nextStationId = this.route[1] ?? null;
    this.state = "dwelling";
    this.dwellRemaining = 2;
    this.doorsOpen = true;
    this.speedKmh = 0;
    return this.route;
  }
  etaMinutes(network) {
    if (this.state === "dwelling" || this.state === "arrived") {
      let total = this.dwellRemaining;
      for (let i = this.routeIndex; i < this.route.length - 1; i++) {
        const track = network.trackBetween(this.route[i], this.route[i + 1]);
        if (track) {
          total += network.travelMinutes(track, this.maxSpeedKmh) + 1;
        }
      }
      return total;
    }
    const speed = Math.max(10, this.speedKmh);
    return (this.remainingLegKm() / speed) * 60;
  }
  serialize() {
    return { ...this, route: [...this.route] };
  }
  static deserialize(data) {
    const train = new TrainUnit(data);
    Object.assign(train, data);
    train.route = [...(data.route || [])];
    return train;
  }
}
export function fleetStats(trains) {
  return {
    trains: trains.length,
    running: trains.filter((t) => t.state === "running" || t.state === "braking" || t.state === "departing").length,
    dwelling: trains.filter((t) => t.state === "dwelling").length,
    totalKm: sum(trains, (t) => t.kmTravelled),
    totalEnergy: sum(trains, (t) => t.energyUsed),
    averageWear: trains.length ? sum(trains, (t) => t.wear) / trains.length : 0,
    onboard: sum(trains, (t) => t.onboard),
  };
}
export function coupleCars(train, extraCars) {
  train.cars = clamp(train.cars + extraCars, 1, 8);
  return train.cars;
}
