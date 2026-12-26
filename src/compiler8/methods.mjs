import { PawBuiltin, PawError, PawStruct, PawSlice, goString } from "./values.mjs";
import {
  PawWaitGroup, PawMutex, PawRWMutex, PawOnce, PawCond, PawContext,
  PawTimer, PawTicker, PawStringBuilder, PawBuffer, PawAtomicInt,
  PawPool, PawMapSync,
} from "./sync.mjs";
import { PawPanic } from "./scheduler.mjs";
import { tuple } from "./stdlib.mjs";
function bound(name, fn) {
  return new PawBuiltin(name, fn);
}
export function isMethodReceiver(v) {
  const obj = v && v.tag === "ptr" ? v.value : v;
  return (
    obj instanceof PawWaitGroup || obj instanceof PawMutex ||
    obj instanceof PawRWMutex || obj instanceof PawOnce ||
    obj instanceof PawCond || obj instanceof PawContext ||
    obj instanceof PawTimer || obj instanceof PawTicker ||
    obj instanceof PawStringBuilder || obj instanceof PawBuffer ||
    obj instanceof PawAtomicInt || obj instanceof PawPool ||
    obj instanceof PawMapSync || obj instanceof PawError
  );
}
export function methodNamesFor(v) {
  const obj = v && v.tag === "ptr" ? v.value : v;
  if (obj instanceof PawWaitGroup) return ["Add", "Done", "Wait"];
  if (obj instanceof PawMutex) return ["Lock", "Unlock", "TryLock"];
  if (obj instanceof PawRWMutex) return ["Lock", "Unlock", "RLock", "RUnlock", "TryLock", "TryRLock", "RLocker"];
  if (obj instanceof PawOnce) return ["Do"];
  if (obj instanceof PawCond) return ["Wait", "Signal", "Broadcast"];
  if (obj instanceof PawContext) return ["Done", "Err", "Deadline", "Value"];
  if (obj instanceof PawTimer) return ["Stop", "Reset"];
  if (obj instanceof PawTicker) return ["Stop", "Reset"];
  if (obj instanceof PawStringBuilder) return ["WriteString", "Write", "WriteByte", "WriteRune", "String", "Len", "Cap", "Reset", "Grow"];
  if (obj instanceof PawBuffer) return ["WriteString", "Write", "String", "Len", "Reset", "Bytes", "ReadString"];
  if (obj instanceof PawAtomicInt) return ["Load", "Store", "Add", "Swap", "CompareAndSwap"];
  if (obj instanceof PawPool) return ["Get", "Put"];
  if (obj instanceof PawMapSync) return ["Load", "Store", "Delete", "LoadOrStore", "Range", "Clear"];
  if (obj instanceof PawError) return ["Error"];
  return [];
}
export function hasBoundMethod(v, name) {
  return methodNamesFor(v).includes(name);
}
export function fieldValue(v, name) {
  const obj = v && v.tag === "ptr" ? v.value : v;
  if (obj instanceof PawTimer && name === "C") return obj.chan;
  if (obj instanceof PawTicker && name === "C") return obj.chan;
  if (obj instanceof PawCond && name === "L") return obj.locker;
  if (obj instanceof PawPool && name === "New") return obj.newFunc;
  if (obj instanceof PawStruct) return obj.fields[name];
  return undefined;
}
export function hasField(v, name) {
  const obj = v && v.tag === "ptr" ? v.value : v;
  if ((obj instanceof PawTimer || obj instanceof PawTicker) && name === "C") return true;
  if (obj instanceof PawCond && name === "L") return true;
  if (obj instanceof PawPool && name === "New") return true;
  if (obj instanceof PawStruct) return Object.hasOwn(obj.fields, name);
  return false;
}
export function setFieldValue(v, name, value) {
  const obj = v && v.tag === "ptr" ? v.value : v;
  if (obj instanceof PawCond && name === "L") {
    obj.locker = value && value.tag === "ptr" ? value.value : value;
    return true;
  }
  if (obj instanceof PawPool && name === "New") {
    obj.newFunc = value;
    return true;
  }
  if (obj instanceof PawStruct) {
    obj.fields[name] = value;
    return true;
  }
  return false;
}
export function makeBoundMethod(receiver, name) {
  const obj = receiver && receiver.tag === "ptr" ? receiver.value : receiver;
  if (!hasBoundMethod(obj, name)) return null;
  if (obj instanceof PawWaitGroup) return waitGroupMethod(obj, name);
  if (obj instanceof PawMutex) return mutexMethod(obj, name);
  if (obj instanceof PawRWMutex) return rwMutexMethod(obj, name);
  if (obj instanceof PawOnce) return onceMethod(obj, name);
  if (obj instanceof PawCond) return condMethod(obj, name);
  if (obj instanceof PawContext) return contextMethod(obj, name);
  if (obj instanceof PawTimer) return timerMethod(obj, name);
  if (obj instanceof PawTicker) return tickerMethod(obj, name);
  if (obj instanceof PawStringBuilder) return builderMethod(obj, name);
  if (obj instanceof PawBuffer) return bufferMethod(obj, name);
  if (obj instanceof PawAtomicInt) return atomicMethod(obj, name);
  if (obj instanceof PawPool) return poolMethod(obj, name);
  if (obj instanceof PawMapSync) return syncMapMethod(obj, name);
  if (obj instanceof PawError) {
    return bound("error.Error", function* () {
      return obj.message;
    });
  }
  return null;
}
function waitGroupMethod(wg, name) {
  if (name === "Add") {
    return bound("WaitGroup.Add", function* (ctx, args) {
      const before = wg.counter;
      wg.add(Math.trunc(args[0] ?? 0));
      if (wg.counter === 0 && before > 0) {
        const waiters = wg.waiters.splice(0);
        for (const g of waiters) ctx.runtime.wake(g, true);
      }
      return null;
    });
  }
  if (name === "Done") {
    return bound("WaitGroup.Done", function* (ctx) {
      ctx.runtime.wgDone(wg);
      return null;
    });
  }
  return bound("WaitGroup.Wait", function* (ctx) {
    yield { type: "waitgroup", wg };
    ctx.runtime.synchronize("waitgroup wait");
    return null;
  });
}
function mutexMethod(mu, name) {
  if (name === "Lock") {
    return bound("Mutex.Lock", function* () {
      yield { type: "lock", mutex: mu, mode: "write" };
      return null;
    });
  }
  if (name === "Unlock") {
    return bound("Mutex.Unlock", function* (ctx) {
      ctx.runtime.unlockMutex(mu);
      return null;
    });
  }
  return bound("Mutex.TryLock", function* (ctx) {
    const ok = mu.tryLock(ctx.runtime.currentId());
    if (ok) ctx.runtime.synchronize("trylock");
    return ok;
  });
}
function rwMutexMethod(mu, name) {
  if (name === "Lock") {
    return bound("RWMutex.Lock", function* () {
      yield { type: "lock", mutex: mu, mode: "write" };
      return null;
    });
  }
  if (name === "RLock") {
    return bound("RWMutex.RLock", function* () {
      yield { type: "lock", mutex: mu, mode: "read" };
      return null;
    });
  }
  if (name === "Unlock") {
    return bound("RWMutex.Unlock", function* (ctx) {
      ctx.runtime.rwUnlock(mu, false);
      return null;
    });
  }
  if (name === "RUnlock") {
    return bound("RWMutex.RUnlock", function* (ctx) {
      ctx.runtime.rwUnlock(mu, true);
      return null;
    });
  }
  if (name === "TryLock") {
    return bound("RWMutex.TryLock", function* (ctx) {
      if (!mu.canWrite()) return false;
      mu.writer = true;
      mu.writerOwner = ctx.runtime.currentId();
      ctx.runtime.synchronize("trylock");
      return true;
    });
  }
  if (name === "TryRLock") {
    return bound("RWMutex.TryRLock", function* (ctx) {
      if (!mu.canRead()) return false;
      mu.readers++;
      ctx.runtime.synchronize("tryrlock");
      return true;
    });
  }
  return bound("RWMutex.RLocker", function* () {
    return mu;
  });
}
function onceMethod(once, name) {
  void name;
  return bound("Once.Do", function* (ctx, args) {
    if (once.done) return null;
    if (once.running) {
      yield { type: "onceWait", once };
      return null;
    }
    once.running = true;
    once.calls++;
    try {
      yield* ctx.callValue(args[0], []);
    } finally {
      once.running = false;
      once.done = true;
      ctx.runtime.synchronize("once done");
      ctx.runtime.wakeOnce(once);
    }
    return null;
  });
}
function condMethod(cond, name) {
  if (name === "Wait") {
    return bound("Cond.Wait", function* () {
      if (!cond.locker) throw new PawPanic("sync: Cond.Wait with nil Locker");
      yield { type: "condWait", cond };
      return null;
    });
  }
  if (name === "Signal") {
    return bound("Cond.Signal", function* (ctx) {
      ctx.runtime.condSignal(cond);
      return null;
    });
  }
  return bound("Cond.Broadcast", function* (ctx) {
    ctx.runtime.condBroadcast(cond);
    return null;
  });
}
function contextMethod(ctxObj, name) {
  if (name === "Done") {
    return bound("Context.Done", function* () {
      return ctxObj.doneChan;
    });
  }
  if (name === "Err") {
    return bound("Context.Err", function* () {
      if (ctxObj.err) return ctxObj.err;
      if (ctxObj.isCancelled()) return new PawError("context canceled");
      return null;
    });
  }
  if (name === "Deadline") {
    return bound("Context.Deadline", function* () {
      return tuple([ctxObj.deadline ?? 0, ctxObj.deadline !== null]);
    });
  }
  return bound("Context.Value", function* (ctx, args) {
    return ctxObj.lookupValue(String(args[0]));
  });
}
function timerMethod(timer, name) {
  if (name === "Stop") {
    return bound("Timer.Stop", function* (ctx) {
      const stopped = ctx.runtime.stopTimerEntry(timer.entry);
      timer.stopped = true;
      return stopped;
    });
  }
  return bound("Timer.Reset", function* (ctx, args) {
    ctx.runtime.stopTimerEntry(timer.entry);
    const ms = Math.max(0, Number(args[0] ?? 0));
    timer.deadline = ctx.runtime.virtualTime + ms;
    timer.stopped = false;
    timer.entry = ctx.runtime.afterTimer(timer.chan, ms);
    return true;
  });
}
function tickerMethod(ticker, name) {
  if (name === "Stop") {
    return bound("Ticker.Stop", function* (ctx) {
      ticker.stopped = true;
      ctx.runtime.stopTimerEntry(ticker.timerEntry);
      return null;
    });
  }
  return bound("Ticker.Reset", function* (ctx, args) {
    const period = Number(args[0] ?? 0);
    if (period <= 0) throw new PawPanic("non-positive interval for Ticker.Reset");
    ticker.period = period;
    ticker.stopped = false;
    ticker.next = ctx.runtime.virtualTime + period;
    ctx.runtime.stopTimerEntry(ticker.timerEntry);
    ctx.runtime.tickerTimer(ticker);
    return null;
  });
}
function builderMethod(builder, name) {
  switch (name) {
    case "WriteString":
      return bound("Builder.WriteString", function* (ctx, args) {
        return tuple([builder.write(String(args[0] ?? "")), null]);
      });
    case "Write":
      return bound("Builder.Write", function* (ctx, args) {
        const text = goString(args[0]);
        return tuple([builder.write(text), null]);
      });
    case "WriteByte":
      return bound("Builder.WriteByte", function* (ctx, args) {
        builder.write(String.fromCharCode(args[0] ?? 0));
        return null;
      });
    case "WriteRune":
      return bound("Builder.WriteRune", function* (ctx, args) {
        const text = String.fromCodePoint(args[0] ?? 0);
        return tuple([builder.write(text), null]);
      });
    case "String":
      return bound("Builder.String", function* () {
        return builder.string();
      });
    case "Len":
      return bound("Builder.Len", function* () {
        return builder.length;
      });
    case "Cap":
      return bound("Builder.Cap", function* () {
        return builder.length;
      });
    case "Reset":
      return bound("Builder.Reset", function* () {
        builder.reset();
        return null;
      });
    case "Grow":
      return bound("Builder.Grow", function* () {
        return null;
      });
    default:
      return null;
  }
}
function bufferMethod(buffer, name) {
  switch (name) {
    case "WriteString":
      return bound("Buffer.WriteString", function* (ctx, args) {
        return tuple([buffer.writeString(String(args[0] ?? "")), null]);
      });
    case "Write":
      return bound("Buffer.Write", function* (ctx, args) {
        return tuple([buffer.writeString(goString(args[0])), null]);
      });
    case "String":
      return bound("Buffer.String", function* () {
        return buffer.string();
      });
    case "Len":
      return bound("Buffer.Len", function* () {
        return buffer.length;
      });
    case "Reset":
      return bound("Buffer.Reset", function* () {
        buffer.reset();
        return null;
      });
    case "Bytes":
      return bound("Buffer.Bytes", function* () {
        return new PawSlice([...buffer.string()].map((c) => c.charCodeAt(0)));
      });
    case "ReadString":
      return bound("Buffer.ReadString", function* (ctx, args) {
        const delim = String.fromCharCode(args[0] ?? 10);
        const text = buffer.string();
        const idx = text.indexOf(delim);
        if (idx < 0) {
          buffer.reset();
          return tuple([text, new PawError("EOF")]);
        }
        const head = text.slice(0, idx + 1);
        buffer.parts = [text.slice(idx + 1)];
        return tuple([head, null]);
      });
    default:
      return null;
  }
}
function atomicMethod(atomic, name) {
  switch (name) {
    case "Load":
      return bound("atomic.Load", function* (ctx) {
        ctx.runtime.synchronize("atomic load");
        return atomic.load();
      });
    case "Store":
      return bound("atomic.Store", function* (ctx, args) {
        atomic.store(args[0] ?? 0);
        ctx.runtime.synchronize("atomic store");
        return null;
      });
    case "Add":
      return bound("atomic.Add", function* (ctx, args) {
        const result = atomic.add(args[0] ?? 0);
        ctx.runtime.synchronize("atomic add");
        return result;
      });
    case "Swap":
      return bound("atomic.Swap", function* (ctx, args) {
        const result = atomic.swap(args[0] ?? 0);
        ctx.runtime.synchronize("atomic swap");
        return result;
      });
    case "CompareAndSwap":
      return bound("atomic.CompareAndSwap", function* (ctx, args) {
        const result = atomic.compareAndSwap(args[0], args[1]);
        ctx.runtime.synchronize("atomic cas");
        return result;
      });
    default:
      return null;
  }
}
function poolMethod(pool, name) {
  if (name === "Put") {
    return bound("Pool.Put", function* (ctx, args) {
      pool.put(args[0]);
      ctx.runtime.synchronize("pool put");
      return null;
    });
  }
  return bound("Pool.Get", function* (ctx) {
    const item = pool.get();
    if (item !== null) return item;
    if (pool.newFunc) return yield* ctx.callValue(pool.newFunc, []);
    return null;
  });
}
function syncMapMethod(map, name) {
  switch (name) {
    case "Load":
      return bound("sync.Map.Load", function* (ctx, args) {
        ctx.runtime.synchronize("syncmap load");
        return tuple(map.load(args[0]));
      });
    case "Store":
      return bound("sync.Map.Store", function* (ctx, args) {
        map.store(args[0], args[1]);
        ctx.runtime.synchronize("syncmap store");
        return null;
      });
    case "Delete":
      return bound("sync.Map.Delete", function* (ctx, args) {
        map.delete(args[0]);
        return null;
      });
    case "LoadOrStore":
      return bound("sync.Map.LoadOrStore", function* (ctx, args) {
        return tuple(map.loadOrStore(args[0], args[1]));
      });
    case "Range":
      return bound("sync.Map.Range", function* (ctx, args) {
        for (const entry of [...map.entries.values()]) {
          const cont = yield* ctx.callValue(args[0], [entry.key, entry.value]);
          if (cont === false) break;
        }
        return null;
      });
    case "Clear":
      return bound("sync.Map.Clear", function* () {
        map.entries.clear();
        return null;
      });
    default:
      return null;
  }
}
