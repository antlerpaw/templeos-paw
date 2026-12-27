import { Collection, ChangeStream } from './collection.mjs';
import { WriteAheadLog, makeSnapshot, verifySnapshot } from './wal.mjs';
import {
  clone, isPlainObject, serializeValue, deserializeValue, estimateSize,
} from './values.mjs';
import { Db9Error, TransactionError } from './errors.mjs';

export class Session {
  constructor(database) {
    this.database = database;
    this.id = 'session-' + Math.random().toString(36).slice(2, 10);
    this._snapshot = null;
    this._inTransaction = false;
    this._ended = false;
  }
  startTransaction() {
    if (this._ended) {
      throw new TransactionError('Session has ended');
    }
    if (this._inTransaction) {
      throw new TransactionError('Transaction already in progress');
    }
    this._snapshot = this.database._takeSnapshot();
    this._inTransaction = true;
    return true;
  }
  commitTransaction() {
    if (!this._inTransaction) {
      throw new TransactionError('No transaction in progress');
    }
    this._snapshot = null;
    this._inTransaction = false;
    this.database._wal.append('commitTransaction', null, { session: this.id });
    return true;
  }
  abortTransaction() {
    if (!this._inTransaction) {
      throw new TransactionError('No transaction in progress');
    }
    this.database._restoreSnapshot(this._snapshot);
    this._snapshot = null;
    this._inTransaction = false;
    this.database._wal.append('abortTransaction', null, { session: this.id });
    return true;
  }
  inTransaction() {
    return this._inTransaction;
  }
  endSession() {
    if (this._inTransaction) {
      this.abortTransaction();
    }
    this._ended = true;
    this.database._sessions.delete(this);
    return true;
  }
  async withTransaction(fn) {
    this.startTransaction();
    try {
      const result = await fn(this);
      this.commitTransaction();
      return result;
    } catch (err) {
      if (this._inTransaction) {
        this.abortTransaction();
      }
      throw err;
    }
  }
}
export class Database {
  constructor(name, options) {
    const opts = options || {};
    this.name = name || 'db9';
    this._collections = new Map();
    this._wal = new WriteAheadLog();
    this._watchers = new Set();
    this._sessions = new Set();
    this._suppressWal = Boolean(opts.suppressWal);
    this._ttlTimer = null;
    if (opts.ttlMonitorMs) {
      this.startTtlMonitor(opts.ttlMonitorMs);
    }
  }
  _hooksFor(collectionName) {
    const database = this;
    return {
      get suppressWal() {
        return database._suppressWal;
      },
      onWal(op, collName, data) {
        database._wal.append(op, collName, data);
      },
      onChange(collName, event) {
        const fullEvent = Object.assign({}, event, {
          ns: { db: database.name, coll: collName },
        });
        for (const watcher of [...database._watchers]) {
          try {
            watcher.callback(clone(fullEvent));
          } catch {
            void 0;
          }
        }
      },
      resolveCollection(name) {
        const collection = database._collections.get(name);
        if (!collection) {
          return [];
        }
        return collection._allDocs().map((doc) => clone(doc));
      },
      writeCollection(name, docs, mode, mergeSpec) {
        const target = database.collection(name);
        if (mode === 'replace') {
          target.deleteMany({});
          if (docs.length > 0) {
            target.insertMany(docs, { ordered: false });
          }
          return docs.length;
        }
        const onFields = mergeSpec && mergeSpec.on
          ? (Array.isArray(mergeSpec.on) ? mergeSpec.on : [mergeSpec.on])
          : ['_id'];
        let written = 0;
        for (const doc of docs) {
          const filter = {};
          for (const field of onFields) {
            filter[field] = clone(doc[field]);
          }
          const existing = target.findOne(filter);
          if (existing) {
            const replacement = clone(doc);
            replacement._id = clone(existing._id);
            target.replaceOne({ _id: existing._id }, replacement);
          } else {
            target.insertOne(doc);
          }
          written += 1;
        }
        return written;
      },
    };
    void collectionName;
  }
  collection(name, options) {
    if (typeof name !== 'string' || name.length === 0) {
      throw new Db9Error('Collection name must be a non-empty string', 'BAD_NAME');
    }
    if (name.includes('\0') || name.startsWith('system.')) {
      throw new Db9Error('Invalid collection name: ' + name, 'BAD_NAME');
    }
    let collection = this._collections.get(name);
    if (!collection) {
      collection = new Collection(name, Object.assign({}, options || {}, {
        hooks: this._hooksFor(name),
      }));
      this._collections.set(name, collection);
    } else if (options && options.validator) {
      collection.setValidator(options.validator, options);
    }
    return collection;
  }
  createCollection(name, options) {
    if (this._collections.has(name)) {
      throw new Db9Error('Collection already exists: ' + name, 'COLLECTION_EXISTS');
    }
    const collection = this.collection(name, options);
    this._wal.append('createCollection', name, { options: serializeOptions(options) });
    return collection;
  }
  dropCollection(name) {
    const collection = this._collections.get(name);
    if (!collection) {
      return false;
    }
    collection.drop();
    this._collections.delete(name);
    this._wal.append('dropCollection', name, {});
    return true;
  }
  listCollections() {
    const out = [];
    for (const collection of this._collections.values()) {
      out.push({
        name: collection.name,
        type: 'collection',
        options: {
          capped: collection.capped,
          validator: clone(collection.validator),
        },
        info: { readOnly: false },
      });
    }
    out.sort((a, b) => (a.name < b.name ? -1 : 1));
    return out;
  }
  listCollectionNames() {
    return this.listCollections().map((entry) => entry.name);
  }
  hasCollection(name) {
    return this._collections.has(name);
  }
  renameCollection(oldName, newName) {
    const collection = this._collections.get(oldName);
    if (!collection) {
      throw new Db9Error('Collection not found: ' + oldName, 'NO_COLLECTION');
    }
    if (this._collections.has(newName)) {
      throw new Db9Error('Target collection already exists: ' + newName, 'COLLECTION_EXISTS');
    }
    this._collections.delete(oldName);
    collection.rename(newName);
    this._collections.set(newName, collection);
    return collection;
  }
  stats() {
    let objects = 0;
    let dataSize = 0;
    let indexSize = 0;
    let indexes = 0;
    for (const collection of this._collections.values()) {
      const stats = collection.stats();
      objects += stats.count;
      dataSize += stats.size;
      indexSize += stats.totalIndexSize;
      indexes += stats.nindexes;
    }
    return {
      db: this.name,
      collections: this._collections.size,
      objects,
      dataSize,
      storageSize: dataSize,
      indexes,
      indexSize,
      wal: this._wal.stats(),
      ok: 1,
    };
  }
  watch(callback) {
    if (typeof callback === 'function') {
      const watcher = { callback };
      this._watchers.add(watcher);
      return new ChangeStream(() => this._watchers.delete(watcher));
    }
    let stream;
    const watcher = {
      callback: (event) => {
        if (stream) stream.push(event);
      },
    };
    this._watchers.add(watcher);
    stream = new ChangeStream(() => this._watchers.delete(watcher));
    return stream;
  }
  startSession() {
    const session = new Session(this);
    this._sessions.add(session);
    return session;
  }
  async withTransaction(fn) {
    const session = this.startSession();
    try {
      return await session.withTransaction(fn);
    } finally {
      session.endSession();
    }
  }
  transaction(fn) {
    const snapshot = this._takeSnapshot();
    try {
      const result = fn(this);
      if (result && typeof result.then === 'function') {
        return result.then(
          (value) => value,
          (err) => {
            this._restoreSnapshot(snapshot);
            throw err;
          },
        );
      }
      return result;
    } catch (err) {
      this._restoreSnapshot(snapshot);
      throw err;
    }
  }
  _takeSnapshot() {
    const state = new Map();
    for (const [name, collection] of this._collections) {
      state.set(name, collection._snapshotState());
    }
    return { collections: state, walLength: this._wal.entries.length };
  }
  _restoreSnapshot(snapshot) {
    if (!snapshot) return;
    for (const name of [...this._collections.keys()]) {
      if (!snapshot.collections.has(name)) {
        this._collections.delete(name);
      }
    }
    for (const [name, state] of snapshot.collections) {
      let collection = this._collections.get(name);
      if (!collection) {
        collection = this.collection(name);
      }
      collection._restoreState(state);
    }
  }
  snapshot() {
    const collectionsData = {};
    for (const [name, collection] of this._collections) {
      collectionsData[name] = collection.serialize();
    }
    return makeSnapshot(this.name, collectionsData, this._wal);
  }
  snapshotJson() {
    return JSON.stringify(this.snapshot());
  }
  restore(snapshot) {
    const data = typeof snapshot === 'string' ? JSON.parse(snapshot) : snapshot;
    verifySnapshot(data);
    this._collections.clear();
    for (const name of Object.keys(data.collections)) {
      const collection = this.collection(name);
      const previousSuppress = this._suppressWal;
      this._suppressWal = true;
      try {
        collection.restore(data.collections[name]);
      } finally {
        this._suppressWal = previousSuppress;
      }
    }
    this._wal.append('restoreSnapshot', null, { walSeq: data.walSeq });
    return this.stats();
  }
  static fromSnapshot(snapshot, name) {
    const data = typeof snapshot === 'string' ? JSON.parse(snapshot) : snapshot;
    verifySnapshot(data);
    const database = new Database(name || data.database);
    database.restore(data);
    return database;
  }
  walEntries(sinceSeq) {
    return this._wal.since(sinceSeq || 0);
  }
  walStats() {
    return this._wal.stats();
  }
  verifyWal() {
    return this._wal.verifyAll();
  }
  compactWal() {
    const snapshot = this.snapshot();
    const removed = this._wal.clear();
    return { snapshot, removedEntries: removed };
  }
  replayWal(entries) {
    const wal = WriteAheadLog.fromJSON({
      baseSeq: 0,
      nextSeq: entries.length + 1,
      entries,
    });
    const previousSuppress = this._suppressWal;
    this._suppressWal = true;
    let applied = 0;
    try {
      applied = wal.replay((entry) => {
        this._applyWalEntry(entry);
      });
    } finally {
      this._suppressWal = previousSuppress;
    }
    return applied;
  }
  _applyWalEntry(entry) {
    const data = entry.data || {};
    switch (entry.op) {
      case 'insert': {
        const collection = this.collection(entry.collection);
        if (!collection.findOne({ _id: data.doc._id })) {
          collection.insertOne(data.doc);
        }
        break;
      }
      case 'update': {
        const collection = this.collection(entry.collection);
        const existing = collection.findOne({ _id: data.id });
        if (existing) {
          collection.replaceOne({ _id: data.id }, data.doc);
        } else {
          collection.insertOne(data.doc);
        }
        break;
      }
      case 'delete': {
        const collection = this.collection(entry.collection);
        collection.deleteOne({ _id: data.id });
        break;
      }
      case 'createIndex': {
        const collection = this.collection(entry.collection);
        collection.createIndex(data.spec, data.options);
        break;
      }
      case 'dropIndex': {
        const collection = this.collection(entry.collection);
        try {
          collection.dropIndex(data.name);
        } catch {
          void 0;
        }
        break;
      }
      case 'createCollection': {
        if (!this.hasCollection(entry.collection)) {
          this.collection(entry.collection);
        }
        break;
      }
      case 'dropCollection': {
        this.dropCollection(entry.collection);
        break;
      }
      case 'setValidator': {
        const collection = this.collection(entry.collection);
        collection.setValidator(data.validator);
        break;
      }
      default:
        break;
    }
  }
  purgeExpiredAll(now) {
    let total = 0;
    for (const collection of this._collections.values()) {
      total += collection.purgeExpired(now);
    }
    return total;
  }
  startTtlMonitor(intervalMs) {
    this.stopTtlMonitor();
    this._ttlTimer = setInterval(() => {
      this.purgeExpiredAll(new Date());
    }, intervalMs);
    if (typeof this._ttlTimer.unref === 'function') {
      this._ttlTimer.unref();
    }
    return this._ttlTimer;
  }
  stopTtlMonitor() {
    if (this._ttlTimer) {
      clearInterval(this._ttlTimer);
      this._ttlTimer = null;
    }
  }
  dropDatabase() {
    const names = this.listCollectionNames();
    for (const name of names) {
      this.dropCollection(name);
    }
    this._wal.append('dropDatabase', null, {});
    return { dropped: names };
  }
  command(command) {
    if (!isPlainObject(command)) {
      throw new Db9Error('Command must be an object', 'BAD_COMMAND');
    }
    const name = Object.keys(command)[0];
    switch (name) {
      case 'ping':
        return { ok: 1 };
      case 'dbStats':
        return this.stats();
      case 'listCollections':
        return { collections: this.listCollections(), ok: 1 };
      case 'count': {
        const collection = this.collection(command.count);
        const n = command.query
          ? collection.countDocuments(command.query)
          : collection.estimatedDocumentCount();
        return { n, ok: 1 };
      }
      case 'distinct': {
        const collection = this.collection(command.distinct);
        return {
          values: collection.distinct(command.key, command.query || {}),
          ok: 1,
        };
      }
      case 'collStats': {
        const collection = this.collection(command.collStats);
        return Object.assign(collection.stats(), { ok: 1 });
      }
      case 'drop': {
        const dropped = this.dropCollection(command.drop);
        return { ok: dropped ? 1 : 0 };
      }
      default:
        throw new Db9Error('Unknown command: ' + name, 'BAD_COMMAND');
    }
  }
  estimateSize() {
    let total = 0;
    for (const collection of this._collections.values()) {
      for (const doc of collection._allDocs()) {
        total += estimateSize(doc);
      }
    }
    return total;
  }
  close() {
    this.stopTtlMonitor();
    for (const session of [...this._sessions]) {
      session.endSession();
    }
    this._watchers.clear();
    return true;
  }
}
function serializeOptions(options) {
  if (!options) return null;
  return serializeValue(clone(options));
}
export function createDatabase(name, options) {
  return new Database(name, options);
}
export { deserializeValue };
