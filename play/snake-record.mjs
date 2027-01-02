const KEY = 'templeos-paw.snake-record';

// Storage can be unavailable (for example in a private browsing context).
export function createSnakeRecord(getStorage = () => window.localStorage) {
  let best = 0;
  try {
    const value = getStorage()?.getItem(KEY);
    if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value)) {
      const parsed = Number(value);
      if (Number.isSafeInteger(parsed)) best = parsed;
    }
  } catch { /* Keep the record in memory. */ }

  return {
    get value() { return best; },
    update(score) {
      if (!Number.isSafeInteger(score) || score <= best) return best;
      best = score;
      try { getStorage()?.setItem(KEY, String(best)); } catch { /* In-memory record remains usable. */ }
      return best;
    },
  };
}
