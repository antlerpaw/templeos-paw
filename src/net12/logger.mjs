export const LOG_LEVELS = Object.freeze({
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
});
export function levelValue(level) {
  if (typeof level === "number") {
    return level;
  }
  const value = LOG_LEVELS[String(level).toLowerCase()];
  return value === undefined ? LOG_LEVELS.info : value;
}
export function redactCommand(line) {
  const text = String(line);
  if (/^PASS\s/i.test(text)) {
    return "PASS ****";
  }
  if (/^ACCT\s/i.test(text)) {
    return "ACCT ****";
  }
  return text;
}
export function redactObject(value) {
  if (!value || typeof value !== "object") {
    return value;
  }
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (/pass|secret|token|credential/i.test(key)) {
      result[key] = "****";
    } else {
      result[key] = entry;
    }
  }
  return result;
}
export class FtpLogger {
  constructor(options = {}) {
    this.level = levelValue(options.level ?? "info");
    this.sink = options.sink ?? null;
    this.capacity = options.capacity ?? 500;
    this.entries = [];
    this.component = options.component ?? "ftp";
    this.clock = options.clock ?? (() => new Date());
  }
  child(component) {
    const logger = new FtpLogger({
      level: this.level,
      sink: this.sink,
      capacity: this.capacity,
      component,
      clock: this.clock,
    });
    logger.entries = this.entries;
    return logger;
  }
  setLevel(level) {
    this.level = levelValue(level);
  }
  log(level, message, meta = {}) {
    const value = levelValue(level);
    if (value < this.level) {
      return null;
    }
    const entry = {
      time: this.clock().toISOString(),
      level: String(level).toLowerCase(),
      component: this.component,
      message: String(message),
      meta: redactObject(meta),
    };
    this.entries.push(entry);
    while (this.entries.length > this.capacity) {
      this.entries.shift();
    }
    if (this.sink) {
      this.sink(entry);
    }
    return entry;
  }
  debug(message, meta) {
    return this.log("debug", message, meta);
  }
  info(message, meta) {
    return this.log("info", message, meta);
  }
  warn(message, meta) {
    return this.log("warn", message, meta);
  }
  error(message, meta) {
    return this.log("error", message, meta);
  }
  command(line, direction = "send") {
    return this.debug(`${direction} command`, { line: redactCommand(line) });
  }
  reply(code, text, direction = "recv") {
    return this.debug(`${direction} reply`, { code, text });
  }
  transfer(kind, path, bytes, durationMs) {
    return this.info(`${kind} transfer complete`, {
      path,
      bytes,
      durationMs,
      bytesPerSecond: durationMs > 0 ? Math.round((bytes / durationMs) * 1000) : bytes,
    });
  }
  format(entry) {
    const meta = Object.keys(entry.meta).length > 0 ? ` ${JSON.stringify(entry.meta)}` : "";
    return `${entry.time} [${entry.level}] ${entry.component}: ${entry.message}${meta}`;
  }
  formatAll() {
    return this.entries.map((entry) => this.format(entry)).join("\n");
  }
  clear() {
    this.entries.length = 0;
  }
  filter(level) {
    const minimum = levelValue(level);
    return this.entries.filter((entry) => levelValue(entry.level) >= minimum);
  }
}
export function createLogger(options = {}) {
  return new FtpLogger(options);
}
export class TransferStats {
  constructor() {
    this.downloads = 0;
    this.uploads = 0;
    this.bytesDown = 0;
    this.bytesUp = 0;
    this.errors = 0;
    this.commands = 0;
    this.startedAt = Date.now();
    this.lastTransferAt = null;
  }
  recordDownload(bytes) {
    this.downloads += 1;
    this.bytesDown += bytes;
    this.lastTransferAt = Date.now();
  }
  recordUpload(bytes) {
    this.uploads += 1;
    this.bytesUp += bytes;
    this.lastTransferAt = Date.now();
  }
  recordError() {
    this.errors += 1;
  }
  recordCommand() {
    this.commands += 1;
  }
  snapshot() {
    return {
      downloads: this.downloads,
      uploads: this.uploads,
      bytesDown: this.bytesDown,
      bytesUp: this.bytesUp,
      totalBytes: this.bytesDown + this.bytesUp,
      errors: this.errors,
      commands: this.commands,
      uptimeMs: Date.now() - this.startedAt,
      lastTransferAt: this.lastTransferAt,
    };
  }
  reset() {
    this.downloads = 0;
    this.uploads = 0;
    this.bytesDown = 0;
    this.bytesUp = 0;
    this.errors = 0;
    this.commands = 0;
    this.startedAt = Date.now();
    this.lastTransferAt = null;
  }
}
