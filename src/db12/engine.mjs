import { BackpressureError, ValidationError } from "./errors.mjs";
import { clone, getPath, stableStringify } from "./util.mjs";
import { BoundedOutOfOrdernessWatermark, MAX_TIMESTAMP, createWatermarkGenerator, extractTimestamp } from "./time.mjs";
import { TimeWindow, createWindowAssigner } from "./windows.mjs";
import { CompositeAggregator, createAggregator } from "./aggregations.mjs";
import { TriggerResult, createTrigger, shouldFire, shouldPurge } from "./triggers.mjs";
import { BoundedQueue, OverflowStrategy } from "./backpressure.mjs";
import { CheckpointCoordinator, WriteAheadLog } from "./wal.mjs";
import { Changelog, StateStoreRegistry } from "./state.mjs";
import { CompiledQuery } from "./sql.mjs";
import { parseDuration } from "./util.mjs";

export class DedupStore {
  constructor(options = {}) {
    this.enabled = options.enabled ?? true;
    this.idExtractor = options.idExtractor ?? options.keyExtractor ?? null;
    this.retentionMs = options.retentionMs === undefined ? Infinity : parseDuration(options.retentionMs);
    this.seen = new Map();
    this.stats = { checked: 0, duplicates: 0, admitted: 0, purged: 0, missingId: 0 };
  }
  extractId(event) {
    if (typeof this.idExtractor === "function") return this.idExtractor(event);
    if (typeof this.idExtractor === "string") return getPath(event, this.idExtractor);
    if (event === null || typeof event !== "object") return undefined;
    return event.eventId ?? event.id ?? event._id ?? event.uuid;
  }
  checkAndMark(event, timestamp = 0) {
    if (!this.enabled) return true;
    this.stats.checked++;
    const id = this.extractId(event);
    if (id === undefined || id === null) {
      this.stats.missingId++;
      this.stats.admitted++;
      return true;
    }
    const key = stableStringify(id);
    if (this.seen.has(key)) {
      this.stats.duplicates++;
      return false;
    }
    this.seen.set(key, timestamp);
    this.stats.admitted++;
    return true;
  }
  has(event) {
    const id = this.extractId(event);
    if (id === undefined || id === null) return false;
    return this.seen.has(stableStringify(id));
  }
  purge(watermark) {
    if (!Number.isFinite(this.retentionMs)) return 0;
    let removed = 0;
    for (const [key, ts] of this.seen) {
      if (ts < watermark - this.retentionMs) {
        this.seen.delete(key);
        removed++;
      }
    }
    this.stats.purged += removed;
    return removed;
  }
  get size() { return this.seen.size; }
  clear() { this.seen.clear(); }
  snapshot() {
    return { enabled: this.enabled, entries: [...this.seen.entries()], stats: { ...this.stats } };
  }
  restore(snap) {
    this.seen = new Map(snap.entries ?? []);
    this.stats = { ...this.stats, ...snap.stats };
    return this;
  }
}
export class IdempotentSink {
  constructor(handler, keyExtractor) {
    this.handler = handler;
    this.keyExtractor = keyExtractor ?? ((record) => stableStringify({ k: record.key, w: record.window, v: record.value, p: record.pane?.firingIndex }));
    this.seen = new Set();
    this.stats = { received: 0, emitted: 0, suppressed: 0 };
  }
  emit(record) {
    this.stats.received++;
    const key = typeof this.keyExtractor === "function" ? this.keyExtractor(record) : stableStringify(getPath(record, this.keyExtractor));
    if (this.seen.has(key)) {
      this.stats.suppressed++;
      return false;
    }
    this.seen.add(key);
    this.stats.emitted++;
    if (this.handler) this.handler(clone(record));
    return true;
  }
  snapshot() { return { seen: [...this.seen], stats: { ...this.stats } }; }
  restore(snap) {
    this.seen = new Set(snap.seen ?? []);
    this.stats = { ...this.stats, ...snap.stats };
    return this;
  }
}
export class TransactionalSink {
  constructor(handler) {
    this.handler = handler;
    this.buffer = [];
    this.epoch = 0;
    this.stats = { buffered: 0, committed: 0, aborted: 0, epochs: 0 };
  }
  emit(record) {
    this.buffer.push(clone(record));
    this.stats.buffered++;
    return true;
  }
  commit() {
    const records = this.buffer;
    this.buffer = [];
    for (const record of records) if (this.handler) this.handler(record);
    this.stats.committed += records.length;
    this.stats.epochs++;
    this.epoch++;
    return records.length;
  }
  abort() {
    const n = this.buffer.length;
    this.buffer = [];
    this.stats.aborted += n;
    return n;
  }
  get pending() { return this.buffer.length; }
}
export class CollectSink {
  constructor(limit = Infinity) {
    this.records = [];
    this.limit = limit;
  }
  emit(record) {
    this.records.push(clone(record));
    if (this.records.length > this.limit) this.records.shift();
    return true;
  }
  drain() {
    const out = this.records;
    this.records = [];
    return out;
  }
  get size() { return this.records.length; }
}
class Pipeline {
  constructor(engine, name) {
    this.engine = engine;
    this.name = name;
    this.stages = [];
    this.keyExtractor = null;
    this.windowAssigner = null;
    this.aggregator = null;
    this.trigger = createTrigger(null);
    this.allowedLateness = null;
    this.sinks = [];
    this.windowStates = new Map();
    this.stats = { received: 0, emitted: 0, filtered: 0, late: 0, fired: 0 };
  }
  filter(predicate) {
    this.stages.push({ type: "filter", fn: predicate });
    return this;
  }
  map(fn) {
    this.stages.push({ type: "map", fn });
    return this;
  }
  flatMap(fn) {
    this.stages.push({ type: "flatMap", fn });
    return this;
  }
  select(fields) {
    this.stages.push({
      type: "map",
      fn: (event) => {
        const out = {};
        for (const field of fields) out[field] = clone(getPath(event, field));
        return out;
      },
    });
    return this;
  }
  keyBy(extractor) {
    this.keyExtractor = extractor;
    return this;
  }
  window(assigner) {
    this.windowAssigner = createWindowAssigner(assigner);
    return this;
  }
  aggregate(spec) {
    if (spec && typeof spec === "object" && !spec.kind && !spec.type && typeof spec.create !== "function") {
      this.aggregator = new CompositeAggregator(spec);
    } else {
      this.aggregator = createAggregator(spec);
    }
    return this;
  }
  triggerWith(trigger) {
    this.trigger = createTrigger(trigger);
    return this;
  }
  withAllowedLateness(duration) {
    this.allowedLateness = parseDuration(duration);
    return this;
  }
  sink(handler) {
    if (typeof handler === "function") this.sinks.push({ emit: handler });
    else if (handler && typeof handler.emit === "function") this.sinks.push(handler);
    else throw new ValidationError("sink must be a function or have emit()");
    return this;
  }
  to(handler) { return this.sink(handler); }
  collect() {
    const sink = new CollectSink();
    this.sinks.push(sink);
    return sink;
  }
  _keyOf(event) {
    if (this.keyExtractor === null) return null;
    if (typeof this.keyExtractor === "function") return this.keyExtractor(event);
    return getPath(event, this.keyExtractor);
  }
  _lateness() {
    return this.allowedLateness ?? this.engine.allowedLateness;
  }
  _applyStages(event) {
    let current = [event];
    for (const stage of this.stages) {
      const next = [];
      for (const item of current) {
        if (stage.type === "filter") {
          if (stage.fn(item)) next.push(item);
          else this.stats.filtered++;
        } else if (stage.type === "map") {
          const mapped = stage.fn(item);
          if (mapped !== null && mapped !== undefined) next.push(mapped);
        } else if (stage.type === "flatMap") {
          const produced = stage.fn(item);
          if (Array.isArray(produced)) next.push(...produced);
          else if (produced !== null && produced !== undefined) next.push(produced);
        }
      }
      current = next;
      if (current.length === 0) break;
    }
    return current;
  }
  _emit(record, outputs) {
    this.stats.emitted++;
    outputs.push(record);
    for (const sink of this.sinks) sink.emit(clone(record));
    this.engine._onOutput(record);
  }
  _fireState(state, outputs, paneKind) {
    state.fired = true;
    state.dirty = false;
    state.fireCount++;
    this.stats.fired++;
    const value = this.aggregator ? this.aggregator.result(state.acc) : clone(state.events ?? []);
    const record = {
      pipeline: this.name,
      key: clone(state.key),
      window: { start: state.window.start, end: state.window.end },
      value: clone(value),
      timestamp: state.window.end,
      eventCount: state.eventCount,
      pane: { kind: paneKind, firingIndex: state.fireCount - 1, isEarly: paneKind === "early", isLate: paneKind === "late" },
    };
    this._emit(record, outputs);
    return record;
  }
  _composite(key, window) {
    return `${stableStringify(key)}|${window.start}:${window.end}`;
  }
  _stateFor(key, window) {
    const composite = this._composite(key, window);
    let state = this.windowStates.get(composite);
    if (!state) {
      state = {
        key: clone(key),
        window,
        acc: this.aggregator ? this.aggregator.create() : null,
        events: this.aggregator ? null : [],
        eventCount: 0,
        fired: false,
        dirty: false,
        fireCount: 0,
      };
      this.windowStates.set(composite, state);
    }
    return state;
  }
  _mergeSessionStates(key, window) {
    const overlapping = [];
    for (const [composite, state] of this.windowStates) {
      if (stableStringify(state.key) !== stableStringify(key)) continue;
      if (window.intersects(state.window) || window.start === state.window.end || state.window.start === window.end) {
        overlapping.push([composite, state]);
      }
    }
    if (overlapping.length === 0) return this._stateFor(key, window);
    let mergedWindow = window;
    for (const [, state] of overlapping) mergedWindow = mergedWindow.merge(state.window);
    const merged = {
      key: clone(key),
      window: mergedWindow,
      acc: this.aggregator ? this.aggregator.create() : null,
      events: this.aggregator ? null : [],
      eventCount: 0,
      fired: overlapping.some(([, s]) => s.fired),
      dirty: overlapping.some(([, s]) => s.dirty),
      fireCount: Math.max(...overlapping.map(([, s]) => s.fireCount)),
    };
    for (const [composite, state] of overlapping) {
      if (this.aggregator) merged.acc = this.aggregator.merge(merged.acc, state.acc);
      else merged.events.push(...state.events);
      merged.eventCount += state.eventCount;
      this.windowStates.delete(composite);
      this.trigger.clear?.(state.window, { key });
    }
    this.windowStates.set(this._composite(key, mergedWindow), merged);
    return merged;
  }
  process(event, timestamp, watermark, outputs) {
    this.stats.received++;
    const transformed = this._applyStages(clone(event));
    for (const item of transformed) {
      const ts = this.stages.length > 0 ? extractTimestampSafe(item, timestamp, this.engine.timestampExtractor) : timestamp;
      if (!this.windowAssigner && !this.aggregator) {
        this._emit({ pipeline: this.name, key: clone(this._keyOf(item)), value: clone(item), timestamp: ts }, outputs);
        continue;
      }
      const assigner = this.windowAssigner ?? createWindowAssigner({ kind: "global" });
      const key = this._keyOf(item);
      const windows = assigner.assignWindows(ts, item, key);
      for (const window of windows) {
        const expired = watermark >= window.end + this._lateness();
        const isLate = ts <= watermark;
        if (expired) {
          this.stats.late++;
          this.engine._onLate({ pipeline: this.name, key: clone(key), window: { start: window.start, end: window.end }, event: clone(item), timestamp: ts, watermark });
          continue;
        }
        const state = assigner.isMerging ? this._mergeSessionStates(key, window) : this._stateFor(key, window);
        state.eventCount++;
        state.dirty = true;
        if (this.aggregator) state.acc = this.aggregator.add(state.acc, item, ts);
        else state.events.push(clone(item));
        const result = this.trigger.onElement(item, ts, state.window, { key, watermark, processingTime: Date.now() });
        if (shouldFire(result)) {
          this._fireState(state, outputs, isLate ? "late" : watermark >= state.window.end ? "onTime" : "early");
        } else if (isLate && state.fired) {
          this._fireState(state, outputs, "late");
        }
        if (shouldPurge(result)) {
          this.windowStates.delete(this._composite(key, state.window));
          this.trigger.clear?.(state.window, { key });
        }
      }
    }
  }
  advanceWatermark(watermark, outputs) {
    const states = [...this.windowStates.values()].sort((a, b) => a.window.end - b.window.end || a.window.start - b.window.start);
    for (const state of states) {
      const composite = this._composite(state.key, state.window);
      if (!this.windowStates.has(composite)) continue;
      const result = this.trigger.onEventTime(watermark, state.window, { key: state.key, watermark });
      const due = watermark >= state.window.end;
      if (due && (!state.fired || shouldFire(result))) {
        this._fireState(state, outputs, "onTime");
      }
      if (shouldPurge(result) || watermark >= state.window.end + this._lateness()) {
        this.windowStates.delete(composite);
        this.trigger.clear?.(state.window, { key: state.key });
      }
    }
  }
  flush(outputs) {
    const states = [...this.windowStates.values()].sort((a, b) => a.window.start - b.window.start);
    for (const state of states) {
      if (!state.fired || state.dirty) this._fireState(state, outputs, "flush");
    }
    this.windowStates.clear();
  }
  snapshot() {
    const states = [];
    for (const state of this.windowStates.values()) {
      states.push({
        key: clone(state.key),
        window: { start: state.window.start, end: state.window.end },
        acc: this.aggregator ? this.aggregator.serialize(state.acc) : null,
        events: state.events ? clone(state.events) : null,
        eventCount: state.eventCount,
        fired: state.fired,
        dirty: state.dirty,
        fireCount: state.fireCount,
      });
    }
    return { name: this.name, states, stats: { ...this.stats } };
  }
  restore(snap) {
    this.windowStates.clear();
    for (const row of snap.states ?? []) {
      const window = new TimeWindow(row.window.start, row.window.end);
      const state = {
        key: clone(row.key),
        window,
        acc: this.aggregator ? this.aggregator.deserialize(row.acc ?? {}) : null,
        events: row.events ? clone(row.events) : this.aggregator ? null : [],
        eventCount: row.eventCount,
        fired: row.fired,
        dirty: row.dirty ?? false,
        fireCount: row.fireCount,
      };
      this.windowStates.set(this._composite(state.key, window), state);
    }
    this.stats = { ...this.stats, ...snap.stats };
    return this;
  }
}
function extractTimestampSafe(event, fallback, extractor) {
  try {
    return extractTimestamp(event, extractor);
  } catch {
    return fallback;
  }
}
export class StreamEngine {
  constructor(options = {}) {
    this.name = options.name ?? "stream-engine";
    this.timestampExtractor = options.timestampExtractor;
    this.watermarkGenerator = createWatermarkGenerator(options.watermark ?? { maxOutOfOrderness: options.maxOutOfOrderness ?? 0 });
    this.allowedLateness = parseDuration(options.allowedLateness ?? 0);
    this.latePolicy = options.latePolicy ?? "side-output";
    if (!["side-output", "drop", "fail"].includes(this.latePolicy)) {
      throw new ValidationError(`invalid latePolicy ${this.latePolicy}`);
    }
    this.dedup = new DedupStore(options.dedup ?? { enabled: options.exactlyOnce ?? false });
    this.pipelines = new Map();
    this.sqlPipelines = [];
    this.outputs = [];
    this.sideOutputs = [];
    this.outputLimit = options.outputLimit ?? 100000;
    this.collectOutputs = options.collectOutputs ?? true;
    this.outputListeners = new Set();
    this.sideOutputListeners = new Set();
    this.changelog = new Changelog();
    this.stateRegistry = new StateStoreRegistry({ changelog: this.changelog });
    this.wal = options.wal ?? new WriteAheadLog();
    this.checkpoints = new CheckpointCoordinator({ wal: this.wal, keep: options.snapshotKeep ?? 3 });
    this.queue = new BoundedQueue(options.queueCapacity ?? 1024, { strategy: options.overflowStrategy ?? OverflowStrategy.FAIL });
    this.metrics = { ingested: 0, admitted: 0, duplicates: 0, late: 0, outputs: 0, watermarkAdvances: 0, checkpoints: 0 };
    this.closed = false;
    this._processingLoop = null;
  }
  get watermark() {
    return this.watermarkGenerator.watermark ?? this.watermarkGenerator.currentWatermark ?? -Infinity;
  }
  pipeline(name = `pipeline-${this.pipelines.size + 1}`) {
    if (this.pipelines.has(name)) throw new ValidationError(`pipeline already exists: ${name}`);
    const pipeline = new Pipeline(this, name);
    this.pipelines.set(name, pipeline);
    return pipeline;
  }
  getPipeline(name) { return this.pipelines.get(name); }
  onOutput(listener) {
    this.outputListeners.add(listener);
    return () => this.outputListeners.delete(listener);
  }
  onSideOutput(listener) {
    this.sideOutputListeners.add(listener);
    return () => this.sideOutputListeners.delete(listener);
  }
  _onOutput(record) {
    this.metrics.outputs++;
    if (this.collectOutputs) {
      this.outputs.push(clone(record));
      if (this.outputs.length > this.outputLimit) this.outputs.shift();
    }
    for (const listener of this.outputListeners) listener(clone(record));
  }
  _onLate(record) {
    this.metrics.late++;
    if (this.latePolicy === "fail") {
      throw new ValidationError("late event beyond allowed lateness", record);
    }
    if (this.latePolicy === "side-output") {
      this.sideOutputs.push(clone(record));
      for (const listener of this.sideOutputListeners) listener(clone(record));
    }
  }
  registerQuery(sql, sink) {
    const query = new CompiledQuery(sql);
    const entry = { query, buffer: [], sink: typeof sink === "function" ? { emit: sink } : sink, emitted: 0 };
    this.sqlPipelines.push(entry);
    return query;
  }
  _processSql(event, timestamp, outputs) {
    for (const entry of this.sqlPipelines) {
      if (entry.query.isAggregating) {
        if (entry.query.matches(event)) entry.buffer.push(clone(event));
      } else if (entry.query.matches(event)) {
        const row = entry.query.project(event);
        const record = { pipeline: `sql:${entry.query.from}`, key: null, value: row, timestamp };
        entry.emitted++;
        outputs.push(record);
        if (entry.sink) entry.sink.emit(clone(record));
        this._onOutput(record);
      }
    }
  }
  flushQueries(outputs = []) {
    for (const entry of this.sqlPipelines) {
      if (!entry.query.isAggregating) continue;
      const rows = entry.query.execute(entry.buffer, { timestampExtractor: this.timestampExtractor });
      for (const row of rows) {
        const record = { pipeline: `sql:${entry.query.from}`, key: null, value: row, timestamp: row.window_end ?? this.watermark };
        entry.emitted++;
        outputs.push(record);
        if (entry.sink) entry.sink.emit(clone(record));
        this._onOutput(record);
      }
      entry.buffer = [];
    }
    return outputs;
  }
  ingest(event) {
    if (this.closed) throw new ValidationError("engine is closed");
    const timestamp = extractTimestamp(event, this.timestampExtractor);
    this.metrics.ingested++;
    if (!this.dedup.checkAndMark(event, timestamp)) {
      this.metrics.duplicates++;
      return [];
    }
    this.metrics.admitted++;
    this.wal.append("event", { event: clone(event), timestamp });
    const watermarkBefore = this.watermark;
    const outputs = [];
    for (const pipeline of this.pipelines.values()) {
      pipeline.process(event, timestamp, watermarkBefore, outputs);
    }
    this._processSql(event, timestamp, outputs);
    const newWatermark = this.watermarkGenerator.onEvent(event);
    if (newWatermark > watermarkBefore) this._advanceWatermarkInternal(newWatermark, outputs);
    return outputs;
  }
  ingestAll(events) {
    const outputs = [];
    for (const event of events) outputs.push(...this.ingest(event));
    return outputs;
  }
  _advanceWatermarkInternal(watermark, outputs) {
    this.metrics.watermarkAdvances++;
    for (const pipeline of this.pipelines.values()) pipeline.advanceWatermark(watermark, outputs);
    this.dedup.purge(watermark);
  }
  advanceWatermark(watermark) {
    const outputs = [];
    if (this.watermarkGenerator instanceof BoundedOutOfOrdernessWatermark) {
      if (watermark > this.watermarkGenerator.currentWatermark) {
        this.watermarkGenerator.currentWatermark = watermark;
        this.watermarkGenerator.currentMaxTimestamp = Math.max(this.watermarkGenerator.currentMaxTimestamp, watermark);
      }
    } else if ("currentWatermark" in this.watermarkGenerator) {
      this.watermarkGenerator.currentWatermark = Math.max(this.watermarkGenerator.currentWatermark, watermark);
    }
    this._advanceWatermarkInternal(watermark, outputs);
    return outputs;
  }
  flush() {
    const outputs = [];
    outputs.push(...this.advanceWatermark(MAX_TIMESTAMP - 1));
    for (const pipeline of this.pipelines.values()) pipeline.flush(outputs);
    this.flushQueries(outputs);
    return outputs;
  }
  offer(event) {
    try {
      return this.queue.tryEnqueue(event);
    } catch (error) {
      if (error instanceof BackpressureError) return false;
      throw error;
    }
  }
  async ingestAsync(event) {
    await this.queue.enqueue(event);
    return this.drainQueue();
  }
  drainQueue(limit = Infinity) {
    const outputs = [];
    let processed = 0;
    while (processed < limit) {
      const event = this.queue.tryDequeue();
      if (event === undefined) break;
      outputs.push(...this.ingest(event));
      processed++;
    }
    return outputs;
  }
  snapshotState() {
    const pipelines = {};
    for (const [name, pipeline] of this.pipelines) pipelines[name] = pipeline.snapshot();
    return {
      version: 1,
      name: this.name,
      watermark: this.watermark,
      watermarkGenerator: typeof this.watermarkGenerator.snapshot === "function" ? this.watermarkGenerator.snapshot() : null,
      dedup: this.dedup.snapshot(),
      pipelines,
      stateStores: this.stateRegistry.snapshot(),
      metrics: { ...this.metrics },
      sideOutputs: clone(this.sideOutputs),
    };
  }
  restoreState(state) {
    if (state.watermarkGenerator && typeof this.watermarkGenerator.restore === "function") {
      this.watermarkGenerator.restore(state.watermarkGenerator);
    }
    this.dedup.restore(state.dedup ?? {});
    for (const [name, snap] of Object.entries(state.pipelines ?? {})) {
      const pipeline = this.pipelines.get(name);
      if (pipeline) pipeline.restore(snap);
    }
    if (state.stateStores) this.stateRegistry.restore(state.stateStores);
    this.metrics = { ...this.metrics, ...state.metrics };
    this.sideOutputs = clone(state.sideOutputs ?? []);
    return this;
  }
  checkpoint() {
    const snapshot = this.checkpoints.checkpoint(this.snapshotState(), { engine: this.name });
    this.metrics.checkpoints++;
    this.wal.append("checkpoint", { snapshotId: snapshot.id });
    return snapshot;
  }
  restoreFromCheckpoint(snapshotId) {
    const state = this.checkpoints.snapshots.restore(snapshotId);
    return this.restoreState(state);
  }
  recover() {
    const recovery = this.checkpoints.recover();
    if (recovery.state) this.restoreState(recovery.state);
    return recovery;
  }
  stats() {
    const pipelines = {};
    for (const [name, pipeline] of this.pipelines) {
      pipelines[name] = { ...pipeline.stats, windowStates: pipeline.windowStates.size };
    }
    return {
      name: this.name,
      watermark: this.watermark,
      metrics: { ...this.metrics },
      dedup: { size: this.dedup.size, ...this.dedup.stats },
      pipelines,
      queue: this.queue.snapshotStats(),
      wal: this.wal.snapshotMeta(),
      sideOutputs: this.sideOutputs.length,
      outputs: this.outputs.length,
    };
  }
  close() {
    this.closed = true;
    this.queue.close();
  }
}
export function createStreamEngine(options) {
  return new StreamEngine(options);
}
export function processEvents(events, configure, options = {}) {
  const engine = new StreamEngine(options);
  const pipeline = engine.pipeline(options.pipelineName ?? "main");
  if (configure) configure(pipeline, engine);
  const outputs = engine.ingestAll(events);
  outputs.push(...engine.flush());
  return { outputs, engine, sideOutputs: engine.sideOutputs, stats: engine.stats() };
}
export { Pipeline };
