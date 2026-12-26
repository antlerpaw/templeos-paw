export class RaceDetector {
  constructor(enabled = true) {
    this.enabled = enabled;
    this.epoch = 0;
    this.accesses = new Map();
    this.races = [];
    this.seenRaceKeys = new Set();
    this.syncEvents = 0;
    this.totalAccesses = 0;
  }
  reset() {
    this.epoch = 0;
    this.accesses.clear();
    this.races = [];
    this.seenRaceKeys.clear();
    this.syncEvents = 0;
    this.totalAccesses = 0;
  }
  synchronize(reason = "sync") {
    if (!this.enabled) return;
    this.epoch++;
    this.syncEvents++;
    this.lastSyncReason = reason;
  }
  record(location, goroutineId, kind, label = "") {
    if (!this.enabled) return null;
    if (goroutineId === null || goroutineId === undefined) return null;
    this.totalAccesses++;
    const prev = this.accesses.get(location);
    let race = null;
    if (prev && prev.goroutineId !== goroutineId && prev.epoch === this.epoch) {
      if (kind === "write" || prev.kind === "write") {
        const key = `${location}|${prev.goroutineId}|${goroutineId}|${this.epoch}`;
        if (!this.seenRaceKeys.has(key)) {
          this.seenRaceKeys.add(key);
          race = {
            location,
            label: label || location,
            firstGoroutine: prev.goroutineId,
            secondGoroutine: goroutineId,
            firstKind: prev.kind,
            secondKind: kind,
            epoch: this.epoch,
            message: `data race on ${label || location}: goroutine ${prev.goroutineId} ${prev.kind} vs goroutine ${goroutineId} ${kind}`,
          };
          this.races.push(race);
        }
      }
    }
    if (!prev || kind === "write" || prev.epoch !== this.epoch) {
      this.accesses.set(location, { goroutineId, kind, epoch: this.epoch, label });
    }
    return race;
  }
  read(location, goroutineId, label) {
    return this.record(location, goroutineId, "read", label);
  }
  write(location, goroutineId, label) {
    return this.record(location, goroutineId, "write", label);
  }
  hasRaces() {
    return this.races.length > 0;
  }
  report() {
    if (!this.races.length) return "no data races detected";
    return this.races.map((r) => r.message).join("\n");
  }
  summary() {
    return {
      enabled: this.enabled,
      races: this.races.length,
      accesses: this.totalAccesses,
      syncEvents: this.syncEvents,
      epoch: this.epoch,
    };
  }
}
export function cellLocation(cell) {
  return `cell:${cell.id}:${cell.name}`;
}
export function fieldLocation(obj, field) {
  return `field:${obj.id}:${field}`;
}
export function indexLocation(obj, index) {
  return `index:${obj.id}:${index}`;
}
export function mapLocation(obj, key) {
  return `map:${obj.id}:${String(key)}`;
}
