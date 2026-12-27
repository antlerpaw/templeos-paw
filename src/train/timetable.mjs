import { average, clamp, formatClock, percentile, sortBy, sum } from "./util.mjs";
import { expandLine } from "./network.mjs";
export function createTrip(spec) {
  if (!spec?.lineId || !Array.isArray(spec.stops) || spec.stops.length < 2) {
    throw new Error("trip needs lineId and at least two stops");
  }
  return {
    id: spec.id,
    lineId: spec.lineId,
    trainId: spec.trainId ?? null,
    direction: spec.direction ?? "outbound",
    stops: spec.stops.map((stop) => ({ ...stop })),
    cancelled: Boolean(spec.cancelled),
    delayMinutes: spec.delayMinutes ?? 0,
    extra: Boolean(spec.extra),
  };
}
export function buildTripFromLine(network, line, options = {}) {
  const expanded = expandLine(network, line, options.reverse);
  const dwell = options.dwellMinutes ?? 1;
  let cursor = options.departMinute ?? 360;
  const stops = [];
  for (let i = 0; i < expanded.stops.length; i++) {
    const isFirst = i === 0;
    const isLast = i === expanded.stops.length - 1;
    const arrival = isFirst ? cursor : cursor;
    const departure = isLast ? arrival : arrival + (isFirst ? 0 : dwell);
    stops.push({
      stationId: expanded.stops[i],
      arrival,
      departure,
      platform: 1 + (i % 2),
    });
    if (!isLast) {
      cursor = departure + expanded.legs[i].minutes + (options.bufferMinutes ?? 0.5);
    }
  }
  return createTrip({
    id: options.id ?? `${line.id}-${options.departMinute ?? 360}-${options.reverse ? "r" : "o"}`,
    lineId: line.id,
    trainId: options.trainId ?? null,
    direction: options.reverse ? "inbound" : "outbound",
    stops,
    extra: options.extra,
  });
}
export class Timetable {
  constructor(network, lines) {
    this.network = network;
    this.lines = new Map(lines.map((line) => [line.id, line]));
    this.trips = new Map();
    this.counter = 0;
  }
  addTrip(trip) {
    if (this.trips.has(trip.id)) {
      throw new Error(`duplicate trip ${trip.id}`);
    }
    this.trips.set(trip.id, trip);
    return trip;
  }
  generateDay(options = {}) {
    const start = options.startMinute ?? 360;
    const end = options.endMinute ?? 1320;
    const headway = options.headwayMinutes ?? 30;
    const generated = [];
    for (const line of this.lines.values()) {
      const lineHeadway = options.headways?.[line.id] ?? headway;
      let offset = options.offsets?.[line.id] ?? 0;
      for (let depart = start + offset; depart <= end; depart += lineHeadway) {
        for (const reverse of [false, true]) {
          this.counter += 1;
          const trip = buildTripFromLine(this.network, line, {
            id: `trip-${this.counter}`,
            departMinute: depart + (reverse ? Math.floor(lineHeadway / 2) : 0),
            reverse,
            dwellMinutes: options.dwellMinutes ?? 1,
            bufferMinutes: options.bufferMinutes ?? 0.5,
          });
          this.addTrip(trip);
          generated.push(trip);
        }
      }
    }
    return generated;
  }
  addExtraService(lineId, departMinute, reverse = false) {
    const line = this.lines.get(lineId);
    if (!line) {
      throw new Error(`unknown line ${lineId}`);
    }
    this.counter += 1;
    const trip = buildTripFromLine(this.network, line, {
      id: `trip-extra-${this.counter}`,
      departMinute,
      reverse,
      extra: true,
    });
    return this.addTrip(trip);
  }
  cancelTrip(tripId, reason = "operational") {
    const trip = this.trips.get(tripId);
    if (!trip) {
      throw new Error(`unknown trip ${tripId}`);
    }
    trip.cancelled = true;
    trip.cancelReason = reason;
    return trip;
  }
  applyDelay(tripId, minutes) {
    const trip = this.trips.get(tripId);
    if (!trip) {
      throw new Error(`unknown trip ${tripId}`);
    }
    trip.delayMinutes = Math.max(0, trip.delayMinutes + minutes);
    return trip;
  }
  recoverDelay(tripId, minutes) {
    const trip = this.trips.get(tripId);
    if (!trip) {
      throw new Error(`unknown trip ${tripId}`);
    }
    trip.delayMinutes = Math.max(0, trip.delayMinutes - Math.abs(minutes));
    return trip;
  }
  departuresFrom(stationId, fromMinute, limit = 10) {
    const rows = [];
    for (const trip of this.trips.values()) {
      if (trip.cancelled) {
        continue;
      }
      for (let i = 0; i < trip.stops.length - 1; i++) {
        const stop = trip.stops[i];
        if (stop.stationId !== stationId) {
          continue;
        }
        const effective = stop.departure + trip.delayMinutes;
        if (effective >= fromMinute) {
          rows.push({
            tripId: trip.id,
            lineId: trip.lineId,
            stationId,
            departure: effective,
            scheduled: stop.departure,
            delayMinutes: trip.delayMinutes,
            destination: trip.stops[trip.stops.length - 1].stationId,
            platform: stop.platform,
            clock: formatClock(effective),
          });
        }
      }
    }
    return sortBy(rows, (r) => r.departure).slice(0, limit);
  }
  arrivalsAt(stationId, fromMinute, limit = 10) {
    const rows = [];
    for (const trip of this.trips.values()) {
      if (trip.cancelled) {
        continue;
      }
      for (const stop of trip.stops) {
        if (stop.stationId !== stationId) {
          continue;
        }
        const effective = stop.arrival + trip.delayMinutes;
        if (effective >= fromMinute) {
          rows.push({ tripId: trip.id, lineId: trip.lineId, arrival: effective, origin: trip.stops[0].stationId, delayMinutes: trip.delayMinutes });
        }
      }
    }
    return sortBy(rows, (r) => r.arrival).slice(0, limit);
  }
  findJourney(fromId, toId, departAfter, maxTransfers = 1) {
    const direct = this.findDirect(fromId, toId, departAfter);
    if (direct) {
      return { legs: [direct], transfers: 0, arrive: direct.arrive, depart: direct.depart, waitMinutes: direct.depart - departAfter };
    }
    if (maxTransfers < 1) {
      return null;
    }
    let best = null;
    for (const stationId of this.network.stations.keys()) {
      if (stationId === fromId || stationId === toId) {
        continue;
      }
      const first = this.findDirect(fromId, stationId, departAfter);
      if (!first) {
        continue;
      }
      const second = this.findDirect(stationId, toId, first.arrive + 3);
      if (!second) {
        continue;
      }
      const candidate = {
        legs: [first, second],
        transfers: 1,
        depart: first.depart,
        arrive: second.arrive,
        waitMinutes: first.depart - departAfter + (second.depart - first.arrive),
        transferStation: stationId,
      };
      if (!best || candidate.arrive < best.arrive) {
        best = candidate;
      }
    }
    return best;
  }
  findDirect(fromId, toId, departAfter) {
    let best = null;
    for (const trip of this.trips.values()) {
      if (trip.cancelled) {
        continue;
      }
      const fromIndex = trip.stops.findIndex((s) => s.stationId === fromId);
      if (fromIndex < 0) {
        continue;
      }
      const toIndex = trip.stops.findIndex((s, i) => i > fromIndex && s.stationId === toId);
      if (toIndex < 0) {
        continue;
      }
      const depart = trip.stops[fromIndex].departure + trip.delayMinutes;
      if (depart < departAfter) {
        continue;
      }
      const arrive = trip.stops[toIndex].arrival + trip.delayMinutes;
      if (!best || arrive < best.arrive) {
        best = { tripId: trip.id, lineId: trip.lineId, fromId, toId, depart, arrive, stops: toIndex - fromIndex };
      }
    }
    return best;
  }
  platformConflicts() {
    const conflicts = [];
    const occupancy = new Map();
    for (const trip of this.trips.values()) {
      if (trip.cancelled) {
        continue;
      }
      for (const stop of trip.stops) {
        const key = `${stop.stationId}:${stop.platform}`;
        const start = stop.arrival + trip.delayMinutes - 1;
        const end = stop.departure + trip.delayMinutes + 1;
        const list = occupancy.get(key) || [];
        for (const other of list) {
          if (start < other.end && other.start < end && other.tripId !== trip.id) {
            conflicts.push({ stationId: stop.stationId, platform: stop.platform, tripA: other.tripId, tripB: trip.id, minute: Math.max(start, other.start) });
          }
        }
        list.push({ tripId: trip.id, start, end });
        occupancy.set(key, list);
      }
    }
    return conflicts;
  }
  resolvePlatformConflicts() {
    let fixed = 0;
    for (const conflict of this.platformConflicts()) {
      const trip = this.trips.get(conflict.tripB);
      const station = this.network.stations.get(conflict.stationId);
      for (const stop of trip.stops) {
        if (stop.stationId === conflict.stationId) {
          stop.platform = (stop.platform % station.platforms) + 1;
          fixed += 1;
        }
      }
    }
    return fixed;
  }
  punctuality() {
    const active = [...this.trips.values()].filter((t) => !t.cancelled);
    const delays = active.map((t) => t.delayMinutes);
    return {
      trips: active.length,
      cancelled: [...this.trips.values()].filter((t) => t.cancelled).length,
      onTimeShare: active.length ? delays.filter((d) => d <= 3).length / active.length : 1,
      averageDelay: average(delays),
      p90Delay: percentile(delays, 90),
      worstDelay: delays.length ? Math.max(...delays) : 0,
    };
  }
  headwayRegularity(stationId, lineId) {
    const departures = this.departuresFrom(stationId, 0, 10000)
      .filter((row) => !lineId || row.lineId === lineId)
      .map((row) => row.departure);
    if (departures.length < 3) {
      return { gaps: [], averageGap: 0, irregularity: 0 };
    }
    const gaps = [];
    for (let i = 1; i < departures.length; i++) {
      gaps.push(departures[i] - departures[i - 1]);
    }
    const avg = average(gaps);
    const variance = average(gaps.map((g) => (g - avg) ** 2));
    return { gaps, averageGap: avg, irregularity: avg ? Math.sqrt(variance) / avg : 0 };
  }
  serviceSpan() {
    let first = Infinity;
    let last = -Infinity;
    for (const trip of this.trips.values()) {
      if (trip.cancelled) {
        continue;
      }
      first = Math.min(first, trip.stops[0].departure);
      last = Math.max(last, trip.stops[trip.stops.length - 1].arrival);
    }
    if (!Number.isFinite(first)) {
      return { first: null, last: null, spanMinutes: 0 };
    }
    return { first, last, spanMinutes: last - first, firstClock: formatClock(first), lastClock: formatClock(last) };
  }
  tripsServing(stationId) {
    return [...this.trips.values()].filter((trip) => trip.stops.some((s) => s.stationId === stationId));
  }
  validate() {
    const problems = [];
    for (const trip of this.trips.values()) {
      for (let i = 1; i < trip.stops.length; i++) {
        if (trip.stops[i].arrival < trip.stops[i - 1].departure) {
          problems.push(`trip ${trip.id} travels backwards in time`);
        }
      }
      for (const stop of trip.stops) {
        if (!this.network.stations.has(stop.stationId)) {
          problems.push(`trip ${trip.id} visits unknown ${stop.stationId}`);
        }
      }
    }
    return problems;
  }
  scaleForFestival(factor) {
    const extras = [];
    if (factor <= 1) {
      return extras;
    }
    const count = Math.round((factor - 1) * 6);
    for (const line of this.lines.values()) {
      for (let i = 0; i < count; i++) {
        extras.push(this.addExtraService(line.id, 600 + i * 45, i % 2 === 1));
      }
    }
    return extras;
  }
  serialize() {
    return { counter: this.counter, trips: [...this.trips.values()].map((t) => ({ ...t, stops: t.stops.map((s) => ({ ...s })) })) };
  }
  static deserialize(network, lines, data) {
    const timetable = new Timetable(network, lines);
    timetable.counter = data.counter ?? 0;
    for (const trip of data.trips) {
      timetable.addTrip(createTrip(trip));
    }
    return timetable;
  }
}
export function estimateWait(headwayMinutes, reliability = 1) {
  const base = headwayMinutes / 2;
  const penalty = (1 - clamp(reliability, 0, 1)) * headwayMinutes * 0.6;
  return base + penalty;
}
export function tripDuration(trip) {
  return trip.stops[trip.stops.length - 1].arrival - trip.stops[0].departure;
}
export function totalScheduledKm(timetable, network) {
  let km = 0;
  for (const trip of timetable.trips.values()) {
    if (trip.cancelled) {
      continue;
    }
    for (let i = 0; i < trip.stops.length - 1; i++) {
      const track = network.trackBetween(trip.stops[i].stationId, trip.stops[i + 1].stationId);
      if (track) {
        km += track.lengthKm;
      }
    }
  }
  return km;
}
