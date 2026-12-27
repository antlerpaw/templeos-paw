export class DataLoader {
  constructor(batchLoadFn, options = {}) {
    if (typeof batchLoadFn !== "function") {
      throw new TypeError("DataLoader requires a batch load function.");
    }
    this._batchLoadFn = batchLoadFn;
    this._maxBatchSize = options.maxBatchSize ?? Infinity;
    this._cacheEnabled = options.cache !== false;
    this._cacheKeyFn = options.cacheKeyFn ?? ((key) => key);
    this._cacheMap = options.cacheMap ?? new Map();
    this._batchScheduleFn =
      options.batchScheduleFn ??
      ((callback) => {
        queueMicrotask(callback);
      });
    this._queue = [];
    this._scheduled = false;
    this._name = options.name ?? null;
  }
  load(key) {
    const cacheKey = this._cacheKeyFn(key);
    if (this._cacheEnabled && this._cacheMap.has(cacheKey)) {
      return this._cacheMap.get(cacheKey);
    }
    const promise = new Promise((resolve, reject) => {
      this._queue.push({ key, cacheKey, resolve, reject });
    });
    if (this._cacheEnabled) {
      this._cacheMap.set(cacheKey, promise);
      promise.catch(() => {
        if (this._cacheMap.get(cacheKey) === promise) {
          this._cacheMap.delete(cacheKey);
        }
      });
    }
    this._scheduleDispatch();
    return promise;
  }
  loadMany(keys) {
    if (!Array.isArray(keys)) {
      return Promise.reject(
        new TypeError("DataLoader.loadMany requires an array of keys."),
      );
    }
    const promises = keys.map((key) => {
      return this.load(key).catch((error) => error);
    });
    return Promise.all(promises);
  }
  clear(key) {
    const cacheKey = this._cacheKeyFn(key);
    this._cacheMap.delete(cacheKey);
    return this;
  }
  clearAll() {
    this._cacheMap.clear();
    return this;
  }
  prime(key, value) {
    const cacheKey = this._cacheKeyFn(key);
    if (this._cacheEnabled && !this._cacheMap.has(cacheKey)) {
      let promise;
      if (value instanceof Error) {
        promise = Promise.reject(value);
        promise.catch(() => {});
      } else {
        promise = Promise.resolve(value);
      }
      this._cacheMap.set(cacheKey, promise);
    }
    return this;
  }
  get cacheSize() {
    return this._cacheMap.size;
  }
  get pendingCount() {
    return this._queue.length;
  }
  _scheduleDispatch() {
    if (this._scheduled) {
      return;
    }
    this._scheduled = true;
    this._batchScheduleFn(() => {
      this._scheduled = false;
      this._dispatch();
    });
  }
  _dispatch() {
    const queue = this._queue;
    this._queue = [];
    if (queue.length === 0) {
      return;
    }
    if (queue.length > this._maxBatchSize) {
      let offset = 0;
      while (offset < queue.length) {
        const chunk = queue.slice(offset, offset + this._maxBatchSize);
        this._dispatchBatch(chunk);
        offset += this._maxBatchSize;
      }
      return;
    }
    this._dispatchBatch(queue);
  }
  async _dispatchBatch(batch) {
    const keys = batch.map((entry) => entry.key);
    let values;
    try {
      values = await this._batchLoadFn(keys);
    } catch (error) {
      for (const entry of batch) {
        entry.reject(error);
      }
      return;
    }
    if (!Array.isArray(values)) {
      const error = new TypeError(
        "DataLoader batch function must return an array of values.",
      );
      for (const entry of batch) {
        entry.reject(error);
      }
      return;
    }
    if (values.length !== keys.length) {
      const error = new TypeError(
        "DataLoader batch function returned " +
          values.length +
          " values for " +
          keys.length +
          " keys.",
      );
      for (const entry of batch) {
        entry.reject(error);
      }
      return;
    }
    for (let i = 0; i < batch.length; i++) {
      const value = values[i];
      if (value instanceof Error) {
        batch[i].reject(value);
      } else {
        batch[i].resolve(value);
      }
    }
  }
}
export function createLoaderRegistry(definitions) {
  const loaders = {};
  for (const [name, definition] of Object.entries(definitions)) {
    if (typeof definition === "function") {
      loaders[name] = new DataLoader(definition);
    } else {
      loaders[name] = new DataLoader(
        definition.batchLoadFn,
        definition.options,
      );
    }
  }
  return {
    loaders,
    get(name) {
      const loader = loaders[name];
      if (!loader) {
        throw new Error('Unknown DataLoader "' + name + '".');
      }
      return loader;
    },
    clearAll() {
      for (const loader of Object.values(loaders)) {
        loader.clearAll();
      }
    },
    primeAll(entries) {
      for (const [name, key, value] of entries) {
        this.get(name).prime(key, value);
      }
    },
  };
}
export function batchByKey(rows, keys, keyOf) {
  const grouped = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!grouped.has(key)) {
      grouped.set(key, []);
    }
    grouped.get(key).push(row);
  }
  return keys.map((key) => grouped.get(key) ?? []);
}
export function batchById(rows, keys, idOf = (row) => row.id) {
  const byId = new Map();
  for (const row of rows) {
    byId.set(idOf(row), row);
  }
  return keys.map((key) => {
    if (byId.has(key)) {
      return byId.get(key);
    }
    return null;
  });
}
export function memoizeLoader(loader) {
  const seen = new Map();
  return {
    load(key) {
      if (!seen.has(key)) {
        seen.set(key, loader.load(key));
      }
      return seen.get(key);
    },
    clear(key) {
      seen.delete(key);
      loader.clear(key);
    },
  };
}
