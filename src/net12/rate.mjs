export class TokenBucket {
  constructor(options = {}) {
    this.bytesPerSecond = options.bytesPerSecond ?? 0;
    this.capacity = options.capacity ?? Math.max(1024, this.bytesPerSecond);
    this.tokens = this.capacity;
    this.lastRefill = Date.now();
    this.waiters = [];
    this.totalWaitedMs = 0;
    this.totalBytes = 0;
  }
  get unlimited() {
    return !this.bytesPerSecond || this.bytesPerSecond <= 0;
  }
  setRate(bytesPerSecond) {
    this.bytesPerSecond = bytesPerSecond ?? 0;
    if (this.bytesPerSecond > 0 && this.capacity < this.bytesPerSecond) {
      this.capacity = this.bytesPerSecond;
    }
    this.refill();
  }
  refill(now = Date.now()) {
    if (this.unlimited) {
      this.tokens = this.capacity;
      this.lastRefill = now;
      return;
    }
    const elapsed = Math.max(0, now - this.lastRefill);
    const added = (elapsed / 1000) * this.bytesPerSecond;
    this.tokens = Math.min(this.capacity, this.tokens + added);
    this.lastRefill = now;
  }
  available() {
    this.refill();
    return Math.floor(this.tokens);
  }
  tryAcquire(bytes) {
    if (this.unlimited) {
      this.totalBytes += bytes;
      return true;
    }
    this.refill();
    if (this.tokens >= bytes || (bytes > this.capacity && this.tokens >= this.capacity)) {
      this.tokens = Math.max(0, this.tokens - bytes);
      this.totalBytes += bytes;
      return true;
    }
    return false;
  }
  waitTimeMs(bytes) {
    if (this.unlimited) {
      return 0;
    }
    this.refill();
    const needed = Math.min(bytes, this.capacity);
    if (this.tokens >= needed) {
      return 0;
    }
    const deficit = needed - this.tokens;
    return Math.ceil((deficit / this.bytesPerSecond) * 1000);
  }
  async acquire(bytes) {
    const amount = Math.max(0, Math.floor(bytes) || 0);
    if (amount === 0 || this.unlimited) {
      this.totalBytes += amount;
      return 0;
    }
    let waited = 0;
    while (!this.tryAcquire(amount)) {
      const delay = Math.max(1, Math.min(100, this.waitTimeMs(amount)));
      const start = Date.now();
      await sleep(delay);
      waited += Date.now() - start;
    }
    this.totalWaitedMs += waited;
    return waited;
  }
  reset() {
    this.tokens = this.capacity;
    this.lastRefill = Date.now();
    this.totalWaitedMs = 0;
    this.totalBytes = 0;
  }
  snapshot() {
    return {
      bytesPerSecond: this.bytesPerSecond,
      capacity: this.capacity,
      available: this.available(),
      totalBytes: this.totalBytes,
      totalWaitedMs: this.totalWaitedMs,
      unlimited: this.unlimited,
    };
  }
}
export function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, Math.max(0, ms));
  });
}
export class RateLimiter {
  constructor(options = {}) {
    this.download = new TokenBucket({
      bytesPerSecond: options.downloadBytesPerSecond ?? options.bytesPerSecond ?? 0,
    });
    this.upload = new TokenBucket({
      bytesPerSecond: options.uploadBytesPerSecond ?? options.bytesPerSecond ?? 0,
    });
  }
  setDownloadRate(rate) {
    this.download.setRate(rate);
  }
  setUploadRate(rate) {
    this.upload.setRate(rate);
  }
  setRate(rate) {
    this.download.setRate(rate);
    this.upload.setRate(rate);
  }
  async acquireDownload(bytes) {
    return this.download.acquire(bytes);
  }
  async acquireUpload(bytes) {
    return this.upload.acquire(bytes);
  }
  snapshot() {
    return {
      download: this.download.snapshot(),
      upload: this.upload.snapshot(),
    };
  }
  reset() {
    this.download.reset();
    this.upload.reset();
  }
}
export function createRateLimiter(options = {}) {
  return new RateLimiter(options);
}
export async function throttleChunks(chunks, bucket, onChunk) {
  let total = 0;
  for (const chunk of chunks) {
    if (bucket) {
      await bucket.acquire(chunk.length);
    }
    total += chunk.length;
    if (onChunk) {
      await onChunk(chunk, total);
    }
  }
  return total;
}
