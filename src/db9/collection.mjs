import {
  MISSING, isPlainObject, clone, deepEqual, encodeKey, estimateSize,
  getPathValues, serializeValue, deserializeValue,
} from './values.mjs';
import { ObjectId } from './objectid.mjs';
import {
  matches, validateFilter, extractEqualityFields, sortDocuments,
  textScore, parseTextSearch,
} from './query.mjs';
import { applyProjection, positionalProjection } from './projection.mjs';
import { applyUpdate, buildUpsertDocument, diffDocuments, validateUpdate } from './update.mjs';
import { IndexManager, planQuery, executePlan } from './indexes.mjs';
import { runPipeline, evaluateExpression, applyPipelineUpdate } from './aggregation.mjs';
import { validateDocument, extractJsonSchema } from './schema.mjs';
import {
  Db9Error, DuplicateKeyError, QueryError, BulkWriteError,
} from './errors.mjs';

export class Cursor {
  constructor(producer) {
    this._producer = producer;
    this._sort = null;
    this._limit = 0;
    this._skip = 0;
    this._projection = null;
    this._materialized = null;
  }
  sort(spec) {
    this._sort = spec;
    this._materialized = null;
    return this;
  }
  limit(n) {
    if (!Number.isInteger(n) || n < 0) {
      throw new QueryError('limit must be a non-negative integer');
    }
    this._limit = n;
    this._materialized = null;
    return this;
  }
  skip(n) {
    if (!Number.isInteger(n) || n < 0) {
      throw new QueryError('skip must be a non-negative integer');
    }
    this._skip = n;
    this._materialized = null;
    return this;
  }
  project(spec) {
    this._projection = spec;
    this._materialized = null;
    return this;
  }
  _run() {
    if (this._materialized === null) {
      this._materialized = this._producer({
        sort: this._sort,
        limit: this._limit,
        skip: this._skip,
        projection: this._projection,
      });
    }
    return this._materialized;
  }
  toArray() {
    return this._run().map((doc) => clone(doc));
  }
  count() {
    return this._run().length;
  }
  hasNext() {
    return this._run().length > 0;
  }
  next() {
    const docs = this._run();
    return docs.length > 0 ? clone(docs[0]) : null;
  }
  forEach(fn) {
    for (const doc of this._run()) {
      fn(clone(doc));
    }
  }
  map(fn) {
    return this._run().map((doc, index) => fn(clone(doc), index));
  }
  [Symbol.iterator]() {
    const docs = this._run();
    let index = 0;
    return {
      next() {
        if (index < docs.length) {
          const value = clone(docs[index]);
          index += 1;
          return { value, done: false };
        }
        return { value: undefined, done: true };
      },
    };
  }
}
export class ChangeStream {
  constructor(unsubscribe) {
    this._unsubscribe = unsubscribe;
    this._closed = false;
    this._queue = [];
    this._waiters = [];
  }
  push(event) {
    if (this._closed) return;
    if (this._waiters.length > 0) {
      const waiter = this._waiters.shift();
      waiter(event);
    } else {
      this._queue.push(event);
    }
  }
  next() {
    if (this._queue.length > 0) {
      return Promise.resolve(this._queue.shift());
    }
    if (this._closed) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      this._waiters.push(resolve);
    });
  }
  tryNext() {
    return this._queue.length > 0 ? this._queue.shift() : null;
  }
  close() {
    this._closed = true;
    if (this._unsubscribe) this._unsubscribe();
    for (const waiter of this._waiters) {
      waiter(null);
    }
    this._waiters = [];
  }
  get closed() {
    return this._closed;
  }
}
export class Collection {
  constructor(name, options) {
    const opts = options || {};
    this.name = name;
    this.docs = new Map();
    this.indexes = new IndexManager();
    this.validator = extractJsonSchema(opts.validator || null);
    this.validationLevel = opts.validationLevel || 'strict';
    this.validationAction = opts.validationAction || 'error';
    this.capped = Boolean(opts.capped);
    this.cappedSize = opts.size || 0;
    this.cappedMax = opts.max || 0;
    this._hooks = opts.hooks || {};
    this._watchers = new Set();
    this._insertionOrder = [];
  }
  _emit(event) {
    const fullEvent = Object.assign(
      { ns: { coll: this.name }, wallTime: new Date() },
      event,
    );
    for (const watcher of [...this._watchers]) {
      try {
        watcher.callback(clone(fullEvent));
      } catch {
        void 0;
      }
    }
    if (typeof this._hooks.onChange === 'function') {
      this._hooks.onChange(this.name, fullEvent);
    }
  }
  _wal(op, data) {
    if (typeof this._hooks.onWal === 'function' && !this._hooks.suppressWal) {
      this._hooks.onWal(op, this.name, data);
    }
  }
  _validate(doc, options) {
    if (!this.validator) return;
    if (options && options.bypassDocumentValidation) return;
    const result = validateDocument(doc, this.validator, { throwOnError: false });
    if (!result.valid) {
      if (this.validationAction === 'warn') {
        this._emit({ operationType: 'validationWarning', fullDocument: clone(doc), errors: result.errors });
        return;
      }
      validateDocument(doc, this.validator, { throwOnError: true });
    }
  }
  _prepareInsert(doc) {
    if (!isPlainObject(doc)) {
      throw new Db9Error('Document must be a plain object', 'BAD_DOCUMENT');
    }
    const prepared = clone(doc);
    if (prepared._id === undefined) {
      prepared._id = new ObjectId();
    }
    return prepared;
  }
  _insertPrepared(prepared, options) {
    const idKey = encodeKey(prepared._id);
    if (this.docs.has(idKey)) {
      throw new DuplicateKeyError(
        'E11000 duplicate key error index: _id_ dup key: { _id: ' + String(prepared._id) + ' }',
        { _id: clone(prepared._id) },
        '_id_',
      );
    }
    this._validate(prepared, options);
    this.indexes.checkUniqueAll(prepared, prepared._id);
    this.docs.set(idKey, prepared);
    this._insertionOrder.push(idKey);
    this.indexes.addAll(prepared);
    this._enforceCapped();
    this._wal('insert', { doc: prepared });
    this._emit({
      operationType: 'insert',
      documentKey: { _id: clone(prepared._id) },
      fullDocument: clone(prepared),
    });
    return prepared;
  }
  _enforceCapped() {
    if (!this.capped) return;
    let totalSize = 0;
    for (const doc of this.docs.values()) totalSize += estimateSize(doc);
    while (
      (this.cappedMax > 0 && this.docs.size > this.cappedMax)
      || (this.cappedSize > 0 && totalSize > this.cappedSize && this.docs.size > 1)
    ) {
      const oldestKey = this._insertionOrder.find((key) => this.docs.has(key));
      if (!oldestKey) break;
      const oldest = this.docs.get(oldestKey);
      totalSize -= estimateSize(oldest);
      this._deleteStored(oldest, { silent: true });
    }
  }
  insertOne(doc, options) {
    const prepared = this._prepareInsert(doc);
    this._insertPrepared(prepared, options || {});
    return { acknowledged: true, insertedId: clone(prepared._id) };
  }
  insertMany(docs, options) {
    const opts = options || {};
    if (!Array.isArray(docs) || docs.length === 0) {
      throw new Db9Error('insertMany requires a non-empty array', 'BAD_DOCUMENT');
    }
    const insertedIds = {};
    const errors = [];
    let insertedCount = 0;
    for (let i = 0; i < docs.length; i++) {
      try {
        const prepared = this._prepareInsert(docs[i]);
        this._insertPrepared(prepared, opts);
        insertedIds[i] = clone(prepared._id);
        insertedCount += 1;
      } catch (err) {
        errors.push({ index: i, code: err.code || 'ERROR', message: err.message });
        if (opts.ordered !== false) {
          const result = { acknowledged: true, insertedCount, insertedIds };
          throw new BulkWriteError('insertMany failed at index ' + i, result, errors);
        }
      }
    }
    const result = { acknowledged: true, insertedCount, insertedIds };
    if (errors.length > 0) {
      result.writeErrors = errors;
    }
    return result;
  }
  _allDocs() {
    const docs = [];
    for (const key of this._insertionOrder) {
      const doc = this.docs.get(key);
      if (doc) docs.push(doc);
    }
    if (docs.length !== this.docs.size) {
      const seen = new Set(docs.map((d) => encodeKey(d._id)));
      for (const doc of this.docs.values()) {
        if (!seen.has(encodeKey(doc._id))) docs.push(doc);
      }
    }
    return docs;
  }
  _candidateDocs(filter) {
    if (isPlainObject(filter) && isPlainObject(filter.$text)) {
      const textIndex = this.indexes.textIndex();
      const search = filter.$text.$search;
      if (textIndex && typeof search === 'string') {
        const parsed = parseTextSearch(search);
        const hits = textIndex.searchText([...parsed.terms, ...parsed.phrases.flatMap((p) => p.split(/\s+/))]);
        const docs = [];
        for (const hit of hits) {
          const doc = this.docs.get(encodeKey(hit.id));
          if (doc) docs.push(doc);
        }
        return { docs, stage: 'TEXT', indexName: textIndex.name, keysExamined: hits.length };
      }
      return { docs: this._allDocs(), stage: 'COLLSCAN', indexName: null, keysExamined: 0 };
    }
    const equality = extractEqualityFields(filter || {});
    const plan = planQuery(this.indexes, filter || {}, equality);
    const executed = executePlan(plan, this.docs, this._allDocs());
    return {
      docs: executed.docs,
      stage: plan.stage,
      indexName: plan.indexName || null,
      keysExamined: executed.keysExamined,
      docsExamined: executed.docsExamined,
      plan,
    };
  }
  _findInternal(filter, options) {
    const opts = options || {};
    const cleanFilter = validateFilter(filter || {});
    const started = Date.now();
    const candidates = this._candidateDocs(cleanFilter);
    let matched = [];
    for (const doc of candidates.docs) {
      if (matches(doc, cleanFilter)) {
        const copy = clone(doc);
        if (isPlainObject(cleanFilter.$text)) {
          const textIndex = this.indexes.textIndex();
          const fields = textIndex ? textIndex.textFields() : null;
          copy.__textScore = textScore(doc, cleanFilter.$text.$search, fields && !fields.includes('$**') ? fields : null);
        }
        matched.push(copy);
      }
    }
    const sortSpec = opts.sort || null;
    if (sortSpec) {
      matched = sortDocuments(matched, sortSpec);
    }
    const totalMatched = matched.length;
    if (opts.skip) {
      matched = matched.slice(opts.skip);
    }
    if (opts.limit) {
      matched = matched.slice(0, opts.limit);
    }
    let projected;
    if (opts.projection && Object.keys(opts.projection).length > 0) {
      const hasPositional = Object.keys(opts.projection).some((k) => k.endsWith('.$'));
      projected = matched.map((doc) => {
        const result = hasPositional
          ? positionalProjection(doc, cleanFilter, opts.projection)
          : applyProjection(doc, opts.projection, {
            evaluateExpression: (d, expr) => evaluateExpression(d, expr),
            textScore: doc.__textScore,
          });
        return result;
      });
    } else {
      projected = matched.map((doc) => {
        const copy = clone(doc);
        delete copy.__textScore;
        return copy;
      });
    }
    return {
      docs: projected,
      totalMatched,
      stage: candidates.stage,
      indexName: candidates.indexName,
      keysExamined: candidates.keysExamined || 0,
      docsExamined: candidates.docsExamined !== undefined
        ? candidates.docsExamined
        : candidates.docs.length,
      executionTimeMs: Date.now() - started,
    };
  }
  find(filter, options) {
    const opts = options || {};
    return new Cursor((cursorOpts) => {
      const merged = {
        sort: cursorOpts.sort || opts.sort,
        limit: cursorOpts.limit || opts.limit || 0,
        skip: cursorOpts.skip || opts.skip || 0,
        projection: cursorOpts.projection || opts.projection,
      };
      return this._findInternal(filter || {}, merged).docs;
    });
  }
  findArray(filter, options) {
    return this._findInternal(filter || {}, options || {}).docs;
  }
  findOne(filter, options) {
    const opts = Object.assign({}, options || {}, { limit: 1 });
    const docs = this._findInternal(filter || {}, opts).docs;
    return docs.length > 0 ? docs[0] : null;
  }
  countDocuments(filter, options) {
    const opts = options || {};
    const cleanFilter = validateFilter(filter || {});
    const candidates = this._candidateDocs(cleanFilter);
    let count = 0;
    for (const doc of candidates.docs) {
      if (matches(doc, cleanFilter)) count += 1;
    }
    if (opts.skip) count = Math.max(0, count - opts.skip);
    if (opts.limit) count = Math.min(count, opts.limit);
    return count;
  }
  estimatedDocumentCount() {
    return this.docs.size;
  }
  distinct(field, filter) {
    const cleanFilter = validateFilter(filter || {});
    const seen = new Map();
    for (const doc of this._allDocs()) {
      if (!matches(doc, cleanFilter)) continue;
      const values = getPathValues(doc, field);
      for (const value of values) {
        const items = Array.isArray(value) ? value : [value];
        for (const item of items) {
          const encoded = encodeKey(item);
          if (!seen.has(encoded)) {
            seen.set(encoded, clone(item));
          }
        }
      }
    }
    return [...seen.values()];
  }
  _matchingDocs(filter, limitOne) {
    const cleanFilter = validateFilter(filter || {});
    const candidates = this._candidateDocs(cleanFilter);
    const matched = [];
    const ordered = this._allDocs();
    const candidateIds = new Set(candidates.docs.map((d) => encodeKey(d._id)));
    for (const doc of ordered) {
      if (!candidateIds.has(encodeKey(doc._id))) continue;
      if (matches(doc, cleanFilter)) {
        matched.push(doc);
        if (limitOne) break;
      }
    }
    return matched;
  }
  _applyPipelineUpdate(doc, pipeline) {
    return applyPipelineUpdate(doc, pipeline, this._aggregationContext());
  }
  _aggregationContext() {
    const hooks = this._hooks;
    return {
      resolveCollection: (name) => {
        if (typeof hooks.resolveCollection === 'function') {
          return hooks.resolveCollection(name);
        }
        throw new Db9Error('Collection not found for $lookup: ' + name, 'NO_COLLECTION');
      },
    };
  }
  _replaceStored(oldDoc, newDoc, options) {
    this._validate(newDoc, options);
    this.indexes.checkUniqueAll(newDoc, oldDoc._id);
    const idKey = encodeKey(oldDoc._id);
    this.indexes.updateAll(oldDoc, newDoc);
    this.docs.set(idKey, newDoc);
    const changed = !deepEqual(oldDoc, newDoc);
    this._wal('update', { id: oldDoc._id, doc: newDoc });
    this._emit({
      operationType: 'update',
      documentKey: { _id: clone(oldDoc._id) },
      fullDocument: clone(newDoc),
      updateDescription: diffDocuments(oldDoc, newDoc),
    });
    return changed;
  }
  _update(filter, update, options, multi) {
    const opts = options || {};
    validateUpdate(update);
    const matched = this._matchingDocs(filter, !multi);
    let modifiedCount = 0;
    let upsertedId = null;
    if (matched.length === 0 && opts.upsert) {
      const built = buildUpsertDocument(filter || {}, update, {
        arrayFilters: opts.arrayFilters,
        applyPipeline: (doc, pipeline) => this._applyPipelineUpdate(doc, pipeline),
      });
      const prepared = this._prepareInsert(built);
      this._insertPrepared(prepared, opts);
      upsertedId = clone(prepared._id);
      return {
        acknowledged: true,
        matchedCount: 0,
        modifiedCount: 0,
        upsertedCount: 1,
        upsertedId,
      };
    }
    for (const doc of matched) {
      const updated = applyUpdate(doc, update, {
        filter: filter || {},
        arrayFilters: opts.arrayFilters,
        applyPipeline: (d, pipeline) => this._applyPipelineUpdate(d, pipeline),
      });
      if (updated._id === undefined) {
        updated._id = clone(doc._id);
      }
      const changed = this._replaceStored(doc, updated, opts);
      if (changed) modifiedCount += 1;
    }
    return {
      acknowledged: true,
      matchedCount: matched.length,
      modifiedCount,
      upsertedCount: 0,
      upsertedId: null,
    };
  }
  updateOne(filter, update, options) {
    return this._update(filter, update, options, false);
  }
  updateMany(filter, update, options) {
    return this._update(filter, update, options, true);
  }
  replaceOne(filter, replacement, options) {
    const opts = options || {};
    if (!isPlainObject(replacement)) {
      throw new Db9Error('Replacement must be a plain object', 'BAD_DOCUMENT');
    }
    const keys = Object.keys(replacement);
    if (keys.some((k) => k.startsWith('$'))) {
      throw new Db9Error('Replacement cannot contain update operators', 'BAD_DOCUMENT');
    }
    const matched = this._matchingDocs(filter, true);
    if (matched.length === 0) {
      if (opts.upsert) {
        const built = buildUpsertDocument(filter || {}, replacement, {});
        const prepared = this._prepareInsert(built);
        this._insertPrepared(prepared, opts);
        return {
          acknowledged: true, matchedCount: 0, modifiedCount: 0,
          upsertedCount: 1, upsertedId: clone(prepared._id),
        };
      }
      return {
        acknowledged: true, matchedCount: 0, modifiedCount: 0,
        upsertedCount: 0, upsertedId: null,
      };
    }
    const doc = matched[0];
    const updated = clone(replacement);
    if (updated._id !== undefined && !deepEqual(updated._id, doc._id)) {
      throw new Db9Error('Replacement cannot change the _id field', 'BAD_DOCUMENT');
    }
    updated._id = clone(doc._id);
    const changed = this._replaceStored(doc, updated, opts);
    return {
      acknowledged: true,
      matchedCount: 1,
      modifiedCount: changed ? 1 : 0,
      upsertedCount: 0,
      upsertedId: null,
    };
  }
  _deleteStored(doc, options) {
    const opts = options || {};
    const idKey = encodeKey(doc._id);
    this.indexes.removeAll(doc);
    this.docs.delete(idKey);
    if (!opts.silent) {
      this._wal('delete', { id: doc._id });
      this._emit({
        operationType: 'delete',
        documentKey: { _id: clone(doc._id) },
      });
    }
    return true;
  }
  _delete(filter, multi) {
    const matched = this._matchingDocs(filter, !multi);
    let deletedCount = 0;
    for (const doc of [...matched]) {
      this._deleteStored(doc);
      deletedCount += 1;
    }
    return { acknowledged: true, deletedCount };
  }
  deleteOne(filter) {
    return this._delete(filter, false);
  }
  deleteMany(filter) {
    return this._delete(filter, true);
  }
  findOneAndUpdate(filter, update, options) {
    const opts = options || {};
    const before = this.findOne(filter);
    const result = this.updateOne(filter, update, opts);
    if (result.matchedCount === 0 && result.upsertedCount === 0) {
      return null;
    }
    if (opts.returnDocument === 'after' || opts.returnOriginal === false) {
      if (result.upsertedId) {
        return this.findOne({ _id: result.upsertedId });
      }
      return this.findOne({ _id: before._id });
    }
    return before;
  }
  findOneAndReplace(filter, replacement, options) {
    const opts = options || {};
    const before = this.findOne(filter);
    const result = this.replaceOne(filter, replacement, opts);
    if (result.matchedCount === 0 && result.upsertedCount === 0) {
      return null;
    }
    if (opts.returnDocument === 'after' || opts.returnOriginal === false) {
      if (result.upsertedId) return this.findOne({ _id: result.upsertedId });
      return this.findOne({ _id: before._id });
    }
    return before;
  }
  findOneAndDelete(filter, options) {
    const opts = options || {};
    const docs = this._findInternal(filter || {}, { sort: opts.sort, limit: 1 }).docs;
    if (docs.length === 0) return null;
    const stored = this.docs.get(encodeKey(docs[0]._id));
    const before = clone(stored);
    this._deleteStored(stored);
    if (opts.projection) {
      return applyProjection(before, opts.projection);
    }
    return before;
  }
  bulkWrite(operations, options) {
    const opts = options || {};
    if (!Array.isArray(operations) || operations.length === 0) {
      throw new Db9Error('bulkWrite requires a non-empty array', 'BAD_BULK');
    }
    const result = {
      acknowledged: true,
      insertedCount: 0,
      matchedCount: 0,
      modifiedCount: 0,
      deletedCount: 0,
      upsertedCount: 0,
      upsertedIds: {},
      insertedIds: {},
    };
    const errors = [];
    for (let i = 0; i < operations.length; i++) {
      const operation = operations[i];
      try {
        const kind = Object.keys(operation)[0];
        const spec = operation[kind];
        if (kind === 'insertOne') {
          const doc = spec.document || spec;
          const inserted = this.insertOne(doc, opts);
          result.insertedCount += 1;
          result.insertedIds[i] = inserted.insertedId;
        } else if (kind === 'updateOne' || kind === 'updateMany') {
          const updateResult = kind === 'updateOne'
            ? this.updateOne(spec.filter, spec.update, spec)
            : this.updateMany(spec.filter, spec.update, spec);
          result.matchedCount += updateResult.matchedCount;
          result.modifiedCount += updateResult.modifiedCount;
          result.upsertedCount += updateResult.upsertedCount;
          if (updateResult.upsertedId) result.upsertedIds[i] = updateResult.upsertedId;
        } else if (kind === 'replaceOne') {
          const replaceResult = this.replaceOne(spec.filter, spec.replacement, spec);
          result.matchedCount += replaceResult.matchedCount;
          result.modifiedCount += replaceResult.modifiedCount;
          result.upsertedCount += replaceResult.upsertedCount;
          if (replaceResult.upsertedId) result.upsertedIds[i] = replaceResult.upsertedId;
        } else if (kind === 'deleteOne' || kind === 'deleteMany') {
          const deleteResult = kind === 'deleteOne'
            ? this.deleteOne(spec.filter)
            : this.deleteMany(spec.filter);
          result.deletedCount += deleteResult.deletedCount;
        } else {
          throw new Db9Error('Unknown bulk operation: ' + kind, 'BAD_BULK');
        }
      } catch (err) {
        errors.push({ index: i, code: err.code || 'ERROR', message: err.message });
        if (opts.ordered !== false) {
          throw new BulkWriteError('bulkWrite failed at index ' + i, result, errors);
        }
      }
    }
    if (errors.length > 0) {
      result.writeErrors = errors;
    }
    return result;
  }
  createIndex(spec, options) {
    const name = this.indexes.createIndex(spec, options || {}, this._allDocs());
    this._wal('createIndex', { spec, options: options || {}, name });
    return name;
  }
  createIndexes(specs) {
    const names = [];
    for (const entry of specs) {
      names.push(this.createIndex(entry.key || entry.spec, entry));
    }
    return names;
  }
  dropIndex(name) {
    const dropped = this.indexes.dropIndex(name);
    this._wal('dropIndex', { name });
    return dropped;
  }
  dropIndexes() {
    const names = this.indexes.dropAll();
    this._wal('dropIndexes', { names });
    return names;
  }
  listIndexes() {
    return this.indexes.list();
  }
  getIndexes() {
    return this.listIndexes();
  }
  indexInformation() {
    const out = {};
    for (const description of this.listIndexes()) {
      out[description.name] = Object.keys(description.key).map(
        (field) => [field, description.key[field]],
      );
    }
    return out;
  }
  explain(filter, options) {
    const opts = options || {};
    const result = this._findInternal(filter || {}, opts);
    return {
      queryPlanner: {
        namespace: this.name,
        indexFilterSet: false,
        parsedQuery: clone(filter || {}),
        winningPlan: {
          stage: result.stage === 'IXSCAN' ? 'FETCH' : result.stage,
          inputStage: result.stage === 'IXSCAN'
            ? { stage: 'IXSCAN', indexName: result.indexName, direction: 'forward' }
            : undefined,
          indexName: result.indexName,
        },
        rejectedPlans: [],
      },
      executionStats: {
        executionSuccess: true,
        nReturned: result.docs.length,
        totalKeysExamined: result.keysExamined,
        totalDocsExamined: result.docsExamined,
        executionTimeMillis: result.executionTimeMs,
      },
      stage: result.stage,
      indexName: result.indexName,
      nReturned: result.docs.length,
      keysExamined: result.keysExamined,
      docsExamined: result.docsExamined,
    };
  }
  aggregate(pipeline, options) {
    const opts = options || {};
    if (!Array.isArray(pipeline)) {
      throw new Db9Error('aggregate pipeline must be an array', 'BAD_PIPELINE');
    }
    let stages = pipeline;
    let outTarget = null;
    let mergeTarget = null;
    if (pipeline.length > 0) {
      const last = pipeline[pipeline.length - 1];
      if (isPlainObject(last) && '$out' in last) {
        outTarget = typeof last.$out === 'string' ? last.$out : last.$out.coll;
        stages = pipeline.slice(0, -1);
      } else if (isPlainObject(last) && '$merge' in last) {
        mergeTarget = last.$merge;
        stages = pipeline.slice(0, -1);
      }
    }
    const docs = this._allDocs().map((doc) => clone(doc));
    const results = runPipeline(docs, stages, this._aggregationContext());
    if (outTarget) {
      if (typeof this._hooks.writeCollection !== 'function') {
        throw new Db9Error('$out requires a database context', 'NO_DATABASE');
      }
      this._hooks.writeCollection(outTarget, results, 'replace');
      return [];
    }
    if (mergeTarget) {
      if (typeof this._hooks.writeCollection !== 'function') {
        throw new Db9Error('$merge requires a database context', 'NO_DATABASE');
      }
      const targetName = typeof mergeTarget === 'string' ? mergeTarget : mergeTarget.into;
      this._hooks.writeCollection(targetName, results, 'merge', mergeTarget);
      return [];
    }
    void opts;
    return results;
  }
  watch(callback, options) {
    const opts = options || {};
    if (typeof callback === 'function') {
      const watcher = { callback, pipeline: opts.pipeline || null };
      const wrapped = {
        callback: (event) => {
          if (watcher.pipeline) {
            const filtered = runPipeline([event], watcher.pipeline, this._aggregationContext());
            for (const item of filtered) callback(item);
          } else {
            callback(event);
          }
        },
      };
      this._watchers.add(wrapped);
      return new ChangeStream(() => this._watchers.delete(wrapped));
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
  purgeExpired(now) {
    const when = now instanceof Date ? now : new Date(now || Date.now());
    let purged = 0;
    for (const index of this.indexes.ttlIndexes()) {
      const expiredIds = index.expiredIds(this.docs, when);
      for (const id of expiredIds) {
        const doc = this.docs.get(encodeKey(id));
        if (doc) {
          this._deleteStored(doc);
          purged += 1;
        }
      }
    }
    return purged;
  }
  setValidator(validator, options) {
    const opts = options || {};
    this.validator = extractJsonSchema(validator);
    if (opts.validationLevel) this.validationLevel = opts.validationLevel;
    if (opts.validationAction) this.validationAction = opts.validationAction;
    this._wal('setValidator', { validator: this.validator });
    return true;
  }
  stats() {
    let size = 0;
    for (const doc of this.docs.values()) size += estimateSize(doc);
    const indexStats = this.indexes.all().map((index) => index.stats());
    let indexSize = 0;
    for (const entry of indexStats) indexSize += entry.sizeBytes;
    return {
      ns: this.name,
      count: this.docs.size,
      size,
      avgObjSize: this.docs.size === 0 ? 0 : Math.round(size / this.docs.size),
      storageSize: size,
      nindexes: this.indexes.all().length,
      totalIndexSize: indexSize,
      indexSizes: Object.fromEntries(indexStats.map((s) => [s.name, s.sizeBytes])),
      capped: this.capped,
    };
  }
  rename(newName) {
    const oldName = this.name;
    this.name = newName;
    this._wal('renameCollection', { from: oldName, to: newName });
    return this;
  }
  drop() {
    const count = this.docs.size;
    this.docs.clear();
    this._insertionOrder = [];
    this.indexes.rebuildAll([]);
    this._wal('dropCollection', {});
    this._emit({ operationType: 'drop', documentKey: {} });
    return count;
  }
  serialize() {
    return {
      name: this.name,
      validator: clone(this.validator),
      validationLevel: this.validationLevel,
      validationAction: this.validationAction,
      capped: this.capped,
      cappedSize: this.cappedSize,
      cappedMax: this.cappedMax,
      indexes: this.listIndexes()
        .filter((description) => description.name !== '_id_')
        .map((description) => ({
          spec: description.key,
          name: description.name,
          unique: description.unique,
          sparse: description.sparse,
          expireAfterSeconds: description.expireAfterSeconds,
          partialFilterExpression: description.partialFilterExpression,
          weights: description.weights,
        })),
      docs: this._allDocs().map((doc) => serializeValue(doc)),
    };
  }
  restore(data) {
    this.docs.clear();
    this._insertionOrder = [];
    this.validator = extractJsonSchema(data.validator || null);
    this.validationLevel = data.validationLevel || 'strict';
    this.validationAction = data.validationAction || 'error';
    this.capped = Boolean(data.capped);
    this.cappedSize = data.cappedSize || 0;
    this.cappedMax = data.cappedMax || 0;
    for (const serialized of data.docs || []) {
      const doc = deserializeValue(clone(serialized));
      const prepared = this._prepareInsert(doc);
      this.docs.set(encodeKey(prepared._id), prepared);
      this._insertionOrder.push(encodeKey(prepared._id));
    }
    const docs = this._allDocs();
    this.indexes = new IndexManager();
    for (const indexSpec of data.indexes || []) {
      this.indexes.createIndex(indexSpec.spec, indexSpec, docs);
    }
    this.indexes.rebuildAll(docs);
    return this.docs.size;
  }
  _snapshotState() {
    return {
      docs: this._allDocs().map((doc) => clone(doc)),
      validator: clone(this.validator),
    };
  }
  _restoreState(state) {
    this.docs.clear();
    this._insertionOrder = [];
    for (const doc of state.docs) {
      const copy = clone(doc);
      this.docs.set(encodeKey(copy._id), copy);
      this._insertionOrder.push(encodeKey(copy._id));
    }
    this.validator = clone(state.validator);
    this.indexes.rebuildAll(this._allDocs());
  }
  get size() {
    return this.docs.size;
  }
  [Symbol.iterator]() {
    return this.find({})[Symbol.iterator]();
  }
}
export { MISSING };
