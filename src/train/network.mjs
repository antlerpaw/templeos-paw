import { clamp, distance2d, PriorityQueue, sum } from "./util.mjs";
export const AMENITIES = ["andagi-stall", "cloud-deck", "stamp-desk", "deer-meadow", "tea", "book-nook", "garden", "onsen-footbath"];
export function createStation(spec) {
  if (!spec?.id) {
    throw new Error("station needs id");
  }
  if (!spec?.name) {
    throw new Error("station needs name");
  }
  const amenities = [...new Set(spec.amenities || [])];
  for (const amenity of amenities) {
    if (!AMENITIES.includes(amenity)) {
      throw new Error(`unknown amenity ${amenity}`);
    }
  }
  return {
    id: String(spec.id),
    name: String(spec.name),
    x: Number(spec.x ?? 0),
    y: Number(spec.y ?? 0),
    platforms: Math.max(1, Math.floor(spec.platforms ?? 2)),
    zone: Math.max(1, Math.floor(spec.zone ?? 1)),
    population: Math.max(0, spec.population ?? 1000),
    cuteness: clamp(spec.cuteness ?? 5, 0, 10),
    amenities,
    stampId: spec.stampId ?? `stamp-${spec.id}`,
    openMinute: spec.openMinute ?? 300,
    closeMinute: spec.closeMinute ?? 1439,
    closed: Boolean(spec.closed),
  };
}
export function createTrack(spec) {
  if (!spec?.a || !spec?.b) {
    throw new Error("track needs a and b");
  }
  if (spec.a === spec.b) {
    throw new Error("track cannot be a self loop");
  }
  const lengthKm = Math.max(0.1, spec.lengthKm ?? 2);
  return {
    id: spec.id ?? `track-${spec.a}-${spec.b}`,
    a: String(spec.a),
    b: String(spec.b),
    lengthKm,
    speedLimitKmh: clamp(spec.speedLimitKmh ?? 60, 10, 160),
    tracks: Math.max(1, Math.floor(spec.tracks ?? 1)),
    scenic: clamp(spec.scenic ?? 5, 0, 10),
    gradient: clamp(spec.gradient ?? 0, -6, 6),
    electrified: spec.electrified !== false,
    closed: Boolean(spec.closed),
    condition: clamp(spec.condition ?? 1, 0, 1),
  };
}
export class Network {
  constructor() {
    this.stations = new Map();
    this.tracks = new Map();
    this.adjacency = new Map();
  }
  addStation(spec) {
    const station = createStation(spec);
    if (this.stations.has(station.id)) {
      throw new Error(`duplicate station ${station.id}`);
    }
    this.stations.set(station.id, station);
    this.adjacency.set(station.id, []);
    return station;
  }
  addTrack(spec) {
    const track = createTrack(spec);
    if (!this.stations.has(track.a)) {
      throw new Error(`unknown station ${track.a}`);
    }
    if (!this.stations.has(track.b)) {
      throw new Error(`unknown station ${track.b}`);
    }
    if (this.tracks.has(track.id)) {
      throw new Error(`duplicate track ${track.id}`);
    }
    if (this.trackBetween(track.a, track.b)) {
      throw new Error(`parallel duplicate track ${track.a}-${track.b}`);
    }
    if (!spec.lengthKm) {
      const a = this.stations.get(track.a);
      const b = this.stations.get(track.b);
      track.lengthKm = Math.max(0.4, distance2d(a, b));
    }
    this.tracks.set(track.id, track);
    this.adjacency.get(track.a).push({ to: track.b, trackId: track.id });
    this.adjacency.get(track.b).push({ to: track.a, trackId: track.id });
    return track;
  }
  station(id) {
    const found = this.stations.get(id);
    if (!found) {
      throw new Error(`unknown station ${id}`);
    }
    return found;
  }
  trackBetween(a, b) {
    for (const edge of this.adjacency.get(a) || []) {
      if (edge.to === b) {
        return this.tracks.get(edge.trackId);
      }
    }
    return null;
  }
  neighbors(id) {
    return (this.adjacency.get(id) || []).map((edge) => ({
      station: this.stations.get(edge.to),
      track: this.tracks.get(edge.trackId),
    }));
  }
  degree(id) {
    return (this.adjacency.get(id) || []).length;
  }
  travelMinutes(track, trainSpeedKmh = 60) {
    const limit = Math.min(track.speedLimitKmh, trainSpeedKmh);
    const conditionFactor = 0.55 + 0.45 * track.condition;
    const gradientFactor = 1 - Math.abs(track.gradient) * 0.03;
    const effective = Math.max(8, limit * conditionFactor * gradientFactor);
    return (track.lengthKm / effective) * 60;
  }
  shortestPath(fromId, toId, options = {}) {
    if (!this.stations.has(fromId) || !this.stations.has(toId)) {
      return null;
    }
    if (fromId === toId) {
      return { stations: [fromId], tracks: [], minutes: 0, distanceKm: 0, scenic: 0 };
    }
    const dist = new Map([[fromId, 0]]);
    const prev = new Map();
    const queue = new PriorityQueue();
    queue.push(fromId, 0);
    const visited = new Set();
    while (queue.size > 0) {
      const current = queue.pop();
      if (visited.has(current)) {
        continue;
      }
      visited.add(current);
      if (current === toId) {
        break;
      }
      for (const edge of this.adjacency.get(current) || []) {
        const track = this.tracks.get(edge.trackId);
        if (track.closed && !options.allowClosed) {
          continue;
        }
        const station = this.stations.get(edge.to);
        if (station.closed && edge.to !== toId && !options.allowClosed) {
          continue;
        }
        let cost = this.travelMinutes(track, options.trainSpeedKmh ?? 60);
        if (options.preferScenic) {
          cost -= track.scenic * 0.35;
        }
        if (options.avoidCrowded && track.tracks === 1) {
          cost += 1.5;
        }
        const next = dist.get(current) + Math.max(0.5, cost);
        if (next < (dist.get(edge.to) ?? Infinity)) {
          dist.set(edge.to, next);
          prev.set(edge.to, { from: current, trackId: track.id });
          queue.push(edge.to, next);
        }
      }
    }
    if (!dist.has(toId)) {
      return null;
    }
    const stations = [toId];
    const tracks = [];
    let cursor = toId;
    while (cursor !== fromId) {
      const step = prev.get(cursor);
      if (!step) {
        return null;
      }
      tracks.unshift(step.trackId);
      stations.unshift(step.from);
      cursor = step.from;
    }
    const trackObjs = tracks.map((id) => this.tracks.get(id));
    return {
      stations,
      tracks,
      minutes: dist.get(toId),
      distanceKm: sum(trackObjs, (t) => t.lengthKm),
      scenic: trackObjs.length ? sum(trackObjs, (t) => t.scenic) / trackObjs.length : 0,
      zones: this.zoneSpan(stations),
    };
  }
  zoneSpan(stationIds) {
    let min = Infinity;
    let max = -Infinity;
    for (const id of stationIds) {
      const zone = this.stations.get(id).zone;
      min = Math.min(min, zone);
      max = Math.max(max, zone);
    }
    return Math.max(1, max - min + 1);
  }
  reachableFrom(id) {
    const seen = new Set([id]);
    const stack = [id];
    while (stack.length) {
      const current = stack.pop();
      for (const edge of this.adjacency.get(current) || []) {
        const track = this.tracks.get(edge.trackId);
        if (track.closed) {
          continue;
        }
        if (!seen.has(edge.to)) {
          seen.add(edge.to);
          stack.push(edge.to);
        }
      }
    }
    return seen;
  }
  validate() {
    const problems = [];
    if (this.stations.size < 2) {
      problems.push("network needs at least two stations");
    }
    for (const station of this.stations.values()) {
      if (this.degree(station.id) === 0) {
        problems.push(`station ${station.id} is isolated`);
      }
      if (station.closeMinute <= station.openMinute) {
        problems.push(`station ${station.id} has inverted hours`);
      }
    }
    for (const track of this.tracks.values()) {
      if (track.condition < 0.25) {
        problems.push(`track ${track.id} is in poor condition`);
      }
    }
    const first = this.stations.keys().next().value;
    if (first) {
      const reachable = this.reachableFrom(first);
      for (const id of this.stations.keys()) {
        if (!reachable.has(id)) {
          problems.push(`station ${id} is unreachable`);
        }
      }
    }
    return problems;
  }
  hubs(limit = 3) {
    return [...this.stations.values()]
      .map((station) => ({ station, degree: this.degree(station.id), score: this.degree(station.id) * 10 + station.population / 1000 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
  nearestStation(point, excludeClosed = true) {
    let best = null;
    let bestDist = Infinity;
    for (const station of this.stations.values()) {
      if (excludeClosed && station.closed) {
        continue;
      }
      const d = distance2d(point, station);
      if (d < bestDist) {
        bestDist = d;
        best = station;
      }
    }
    return best ? { station: best, distance: bestDist } : null;
  }
  demandWeight(stationId) {
    const station = this.station(stationId);
    let weight = Math.sqrt(station.population) / 40;
    weight += station.cuteness * 0.22;
    weight += station.amenities.length * 0.35;
    weight += this.degree(stationId) * 0.4;
    if (station.amenities.includes("andagi-stall")) {
      weight += 0.8;
    }
    if (station.amenities.includes("deer-meadow")) {
      weight += 0.6;
    }
    if (station.closed) {
      weight = 0;
    }
    return Math.max(0, weight);
  }
  totalLengthKm() {
    return sum([...this.tracks.values()], (t) => t.lengthKm);
  }
  bounds() {
    const stations = [...this.stations.values()];
    return {
      minX: Math.min(...stations.map((s) => s.x)),
      maxX: Math.max(...stations.map((s) => s.x)),
      minY: Math.min(...stations.map((s) => s.y)),
      maxY: Math.max(...stations.map((s) => s.y)),
    };
  }
  closeTrack(trackId, closed = true) {
    const track = this.tracks.get(trackId);
    if (!track) {
      throw new Error(`unknown track ${trackId}`);
    }
    track.closed = closed;
    return track;
  }
  repairTrack(trackId, amount = 0.2) {
    const track = this.tracks.get(trackId);
    if (!track) {
      throw new Error(`unknown track ${trackId}`);
    }
    track.condition = clamp(track.condition + amount, 0, 1);
    return track;
  }
  wearTracks(kmTravelled) {
    for (const track of this.tracks.values()) {
      track.condition = clamp(track.condition - kmTravelled * 0.000004, 0.05, 1);
    }
  }
  serialize() {
    return {
      stations: [...this.stations.values()].map((s) => ({ ...s, amenities: [...s.amenities] })),
      tracks: [...this.tracks.values()].map((t) => ({ ...t })),
    };
  }
  static deserialize(data) {
    const network = new Network();
    for (const station of data.stations) {
      network.addStation(station);
    }
    for (const track of data.tracks) {
      network.addTrack(track);
    }
    return network;
  }
}
export function buildCuteNetwork() {
  const network = new Network();
  const stations = [
    { id: "mofumofu", name: "Mofumofu Central", x: 0, y: 0, platforms: 4, zone: 1, population: 18000, cuteness: 9, amenities: ["andagi-stall", "stamp-desk", "tea"] },
    { id: "sata", name: "Sata Andagi Town", x: 4, y: 1, platforms: 2, zone: 1, population: 7000, cuteness: 10, amenities: ["andagi-stall", "garden"] },
    { id: "cloud", name: "Cloud Deck", x: 7, y: 4, platforms: 2, zone: 2, population: 3500, cuteness: 9, amenities: ["cloud-deck", "stamp-desk"] },
    { id: "deer", name: "Jelonek Meadow", x: -4, y: 3, platforms: 2, zone: 2, population: 2800, cuteness: 10, amenities: ["deer-meadow", "garden", "stamp-desk"] },
    { id: "onsen", name: "Paw Onsen", x: -6, y: -3, platforms: 2, zone: 3, population: 4200, cuteness: 8, amenities: ["onsen-footbath", "tea"] },
    { id: "library", name: "Book Nook", x: 3, y: -4, platforms: 2, zone: 2, population: 5600, cuteness: 7, amenities: ["book-nook", "tea"] },
    { id: "harbor", name: "Sleepy Harbor", x: 9, y: -2, platforms: 3, zone: 3, population: 9000, cuteness: 7, amenities: ["andagi-stall", "stamp-desk"] },
    { id: "hill", name: "Nap Hill", x: -1, y: 7, platforms: 1, zone: 3, population: 1500, cuteness: 8, amenities: ["cloud-deck", "garden"] },
  ];
  for (const station of stations) {
    network.addStation(station);
  }
  const tracks = [
    { a: "mofumofu", b: "sata", speedLimitKmh: 70, tracks: 2, scenic: 8 },
    { a: "sata", b: "cloud", speedLimitKmh: 55, scenic: 10, gradient: 2 },
    { a: "cloud", b: "hill", speedLimitKmh: 45, scenic: 10, gradient: 3 },
    { a: "hill", b: "deer", speedLimitKmh: 50, scenic: 9 },
    { a: "deer", b: "mofumofu", speedLimitKmh: 65, tracks: 2, scenic: 8 },
    { a: "mofumofu", b: "library", speedLimitKmh: 70, tracks: 2, scenic: 6 },
    { a: "library", b: "harbor", speedLimitKmh: 80, tracks: 2, scenic: 7 },
    { a: "sata", b: "harbor", speedLimitKmh: 60, scenic: 8 },
    { a: "mofumofu", b: "onsen", speedLimitKmh: 55, scenic: 7, gradient: -1 },
    { a: "onsen", b: "deer", speedLimitKmh: 45, scenic: 9, gradient: 2 },
    { a: "cloud", b: "harbor", speedLimitKmh: 65, scenic: 9, gradient: -2 },
  ];
  for (const track of tracks) {
    network.addTrack(track);
  }
  return network;
}
export const LINES = [
  { id: "andagi-loop", name: "Andagi Loop", color: "#f2a65a", stops: ["mofumofu", "sata", "cloud", "hill", "deer", "mofumofu"] },
  { id: "harbor-line", name: "Sleepy Harbor Line", color: "#7fb3d5", stops: ["onsen", "mofumofu", "library", "harbor"] },
  { id: "deer-line", name: "Jelonek Line", color: "#a9dfbf", stops: ["onsen", "deer", "mofumofu", "sata", "harbor"] },
];
export function expandLine(network, line, reverse = false) {
  const stops = reverse ? [...line.stops].reverse() : [...line.stops];
  const legs = [];
  for (let i = 0; i < stops.length - 1; i++) {
    const track = network.trackBetween(stops[i], stops[i + 1]);
    if (!track) {
      throw new Error(`line ${line.id} has no track ${stops[i]}-${stops[i + 1]}`);
    }
    legs.push({ from: stops[i], to: stops[i + 1], trackId: track.id, minutes: network.travelMinutes(track) });
  }
  return { lineId: line.id, stops, legs, totalMinutes: sum(legs, (l) => l.minutes) };
}
