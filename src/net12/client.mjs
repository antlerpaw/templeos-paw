import { LineBuffer, collectEndpointData } from "./transport.mjs";
import { ReplyParser, serializeCommand, parsePasvReply, parseEpsvReply, formatPortArgument, formatEprtArgument, parseFeatReply, hasFeature, parseList, parseMlsd, parseMlsdLine, parsePwdReply, parseSizeReply, parseMdtmReply } from "./parser.mjs";
import { normalizePath, basename, dirname, joinPath } from "./paths.mjs";
import { toUint8Array, decodeText, convertForType, iterateChunks, concatBytes } from "./text.mjs";
import { FtpReplyError, FtpClosedError, FtpTimeoutError, FtpAuthError, assertSuccess } from "./errors.mjs";
import { FtpLogger, TransferStats } from "./logger.mjs";
import { RateLimiter } from "./rate.mjs";
import { matchGlob } from "./glob.mjs";
import { planSync, summarizePlan, localMapEntries } from "./sync.mjs";
export class FtpClient {
  constructor(options = {}) {
    this.network = options.network ?? null;
    this.host = options.host ?? "127.0.0.1";
    this.port = options.port ?? 21;
    this.timeoutMs = options.timeoutMs ?? 10000;
    this.chunkSize = options.chunkSize ?? 16384;
    this.passive = options.passive ?? true;
    this.extendedPassive = options.extendedPassive ?? false;
    this.logger = options.logger ?? new FtpLogger({ component: "ftp-client", level: options.logLevel ?? "info" });
    this.rateLimiter = options.rateLimiter ?? new RateLimiter(options.rateLimit ?? {});
    this.endpoint = null;
    this.buffer = new LineBuffer();
    this.replyParser = new ReplyParser();
    this.replyWaiters = [];
    this.queuedReplies = [];
    this.commandQueue = Promise.resolve();
    this.connected = false;
    this.user = null;
    this.currentDirectory = "/";
    this.transferType = "I";
    this.features = [];
    this.banner = null;
    this.stats = new TransferStats();
    this.onProgress = options.onProgress ?? null;
  }
  get workingDirectory() {
    return this.currentDirectory;
  }
  get transferTypeValue() {
    return this.transferType;
  }
  async connect(network = this.network, port = this.port) {
    if (network) {
      this.network = network;
    }
    if (!this.network) {
      throw new FtpClosedError("FtpClient.connect requires a MemoryNetwork");
    }
    const endpoint = this.network.connect(port, this.host);
    return this.attach(endpoint);
  }
  async attach(endpoint) {
    this.endpoint = endpoint;
    this.connected = true;
    endpoint.onData((chunk) => {
      const lines = this.buffer.push(chunk);
      for (const line of lines) {
        let reply = null;
        try {
          reply = this.replyParser.pushLine(line);
        } catch (error) {
          this.rejectWaiters(error);
          continue;
        }
        if (reply) {
          this.logger.reply(reply.code, reply.text, "recv");
          this.deliverReply(reply);
        }
      }
    });
    endpoint.onClose(() => {
      this.connected = false;
      this.rejectWaiters(new FtpClosedError("Control connection closed"));
    });
    const greeting = await this.waitReply();
    this.banner = greeting;
    if (greeting.code !== 220) {
      throw new FtpReplyError(greeting, "CONNECT");
    }
    return greeting;
  }
  deliverReply(reply) {
    const waiter = this.replyWaiters.shift();
    if (waiter) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.resolve(reply);
    } else {
      this.queuedReplies.push(reply);
    }
  }
  rejectWaiters(error) {
    const waiters = this.replyWaiters.splice(0, this.replyWaiters.length);
    for (const waiter of waiters) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }
  waitReply(timeoutMs = this.timeoutMs) {
    if (this.queuedReplies.length > 0) {
      return Promise.resolve(this.queuedReplies.shift());
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject };
      this.replyWaiters.push(waiter);
      if (timeoutMs > 0) {
        waiter.timer = setTimeout(() => {
          const index = this.replyWaiters.indexOf(waiter);
          if (index !== -1) {
            this.replyWaiters.splice(index, 1);
            reject(new FtpTimeoutError("Timed out waiting for FTP reply", { timeoutMs }));
          }
        }, timeoutMs);
      }
    });
  }
  enqueue(task) {
    const run = this.commandQueue.then(task, task);
    this.commandQueue = run.then(() => undefined, () => undefined);
    return run;
  }
  async execute(verb, arg = "", options = {}) {
    return this.enqueue(() => this.executeNow(verb, arg, options));
  }
  async executeNow(verb, arg = "", options = {}) {
    if (!this.endpoint || !this.connected) {
      throw new FtpClosedError("FTP client is not connected");
    }
    const line = serializeCommand(verb, arg).trimEnd();
    this.logger.command(line, "send");
    this.stats.recordCommand();
    this.endpoint.send(serializeCommand(verb, arg));
    let reply = await this.waitReply(options.timeoutMs ?? this.timeoutMs);
    const preliminary = [];
    while (reply.isPreliminary) {
      preliminary.push(reply);
      if (options.onPreliminary) {
        await options.onPreliminary(reply);
      }
      reply = await this.waitReply(options.timeoutMs ?? this.timeoutMs);
    }
    reply.preliminary = preliminary;
    if (options.expect) {
      const codes = Array.isArray(options.expect) ? options.expect : [options.expect];
      if (!codes.includes(reply.code)) {
        this.stats.recordError();
        throw new FtpReplyError(reply, verb);
      }
    } else if (options.allowError !== true && reply.isError) {
      this.stats.recordError();
      throw new FtpReplyError(reply, verb);
    }
    return reply;
  }
  async raw(verb, arg = "") {
    return this.execute(verb, arg, { allowError: true });
  }
  async login(user = "anonymous", password = "anonymous@") {
    let reply = await this.execute("USER", user, { allowError: true });
    if (reply.code === 230) {
      this.user = user;
      await this.refreshFeatures();
      return reply;
    }
    if (reply.code === 331) {
      reply = await this.execute("PASS", password, { allowError: true });
      if (reply.code !== 230) {
        throw new FtpAuthError(reply, "PASS");
      }
      this.user = user;
      await this.refreshFeatures();
      return reply;
    }
    throw new FtpAuthError(reply, "USER");
  }
  async refreshFeatures() {
    try {
      const reply = await this.execute("FEAT", "", { allowError: true });
      if (reply.code === 211) {
        this.features = parseFeatReply(reply);
      }
    } catch {
      this.features = [];
    }
    return this.features;
  }
  hasFeature(name) {
    return hasFeature(this.features, name);
  }
  async feat() {
    const reply = await this.execute("FEAT");
    this.features = parseFeatReply(reply);
    return this.features;
  }
  async opts(option, value = "") {
    return this.execute("OPTS", value ? `${option} ${value}` : option);
  }
  async authTls() {
    const reply = await this.execute("AUTH", "TLS", { allowError: true });
    if (reply.code !== 234) {
      throw new FtpReplyError(reply, "AUTH");
    }
    return reply;
  }
  async noop() {
    return this.execute("NOOP");
  }
  async syst() {
    const reply = await this.execute("SYST");
    return reply.text;
  }
  async help(command = "") {
    const reply = await this.execute("HELP", command);
    return reply.text;
  }
  async stat(path = "") {
    const reply = await this.execute("STAT", path);
    return reply.text;
  }
  async pwd() {
    const reply = await this.execute("PWD");
    this.currentDirectory = parsePwdReply(reply);
    return this.currentDirectory;
  }
  async cwd(path) {
    const reply = await this.execute("CWD", path);
    await this.pwdInternal();
    return reply;
  }
  async pwdInternal() {
    try {
      const reply = await this.executeNow("PWD", "");
      this.currentDirectory = parsePwdReply(reply);
    } catch {
      this.currentDirectory = this.currentDirectory;
    }
    return this.currentDirectory;
  }
  async cdup() {
    const reply = await this.execute("CDUP");
    this.currentDirectory = dirname(this.currentDirectory);
    return reply;
  }
  async type(type, format = null) {
    const arg = format ? `${type} ${format}` : type;
    const reply = await this.execute("TYPE", arg);
    this.transferType = type.toUpperCase();
    return reply;
  }
  async binary() {
    return this.type("I");
  }
  async ascii() {
    return this.type("A");
  }
  async mode(mode) {
    return this.execute("MODE", mode);
  }
  async stru(stru) {
    return this.execute("STRU", stru);
  }
  async mkdir(path) {
    return this.execute("MKD", path);
  }
  async rmdir(path) {
    return this.execute("RMD", path);
  }
  async delete(path) {
    return this.execute("DELE", path);
  }
  async remove(path) {
    return this.delete(path);
  }
  async rename(from, to) {
    await this.execute("RNFR", from, { expect: 350 });
    return this.execute("RNTO", to);
  }
  async size(path) {
    const reply = await this.execute("SIZE", path);
    return parseSizeReply(reply);
  }
  async mdtm(path) {
    const reply = await this.execute("MDTM", path);
    return parseMdtmReply(reply);
  }
  async rest(offset) {
    return this.execute("REST", String(offset), { expect: 350 });
  }
  async abort() {
    return this.execute("ABOR", "", { allowError: true });
  }
  async site(command) {
    return this.execute("SITE", command);
  }
  async chmod(mode, path) {
    const modeText = typeof mode === "number" ? mode.toString(8) : String(mode);
    return this.site(`CHMOD ${modeText} ${path}`);
  }
  async quit() {
    if (!this.endpoint || !this.connected) {
      return null;
    }
    try {
      const reply = await this.execute("QUIT", "", { allowError: true, timeoutMs: 2000 });
      this.connected = false;
      this.endpoint.close();
      return reply;
    } catch {
      this.connected = false;
      if (this.endpoint) {
        this.endpoint.close();
      }
      return null;
    }
  }
  close() {
    this.connected = false;
    if (this.endpoint) {
      this.endpoint.close();
    }
  }
  setRateLimit(bytesPerSecond) {
    this.rateLimiter.setRate(bytesPerSecond);
  }
  setDownloadRate(bytesPerSecond) {
    this.rateLimiter.setDownloadRate(bytesPerSecond);
  }
  setUploadRate(bytesPerSecond) {
    this.rateLimiter.setUploadRate(bytesPerSecond);
  }
  async setupPassive() {
    if (this.extendedPassive) {
      const reply = await this.execute("EPSV");
      const target = parseEpsvReply(reply.text);
      const endpoint = this.network.connect(target.port, this.host);
      return endpoint;
    }
    const reply = await this.execute("PASV");
    const target = parsePasvReply(reply.text);
    const endpoint = this.network.connect(target.port, target.host);
    return endpoint;
  }
  async setupActive() {
    let resolveEndpoint;
    const endpointPromise = new Promise((resolve) => {
      resolveEndpoint = resolve;
    });
    const listener = this.network.listen(0, (endpoint) => {
      resolveEndpoint(endpoint);
    });
    if (this.extendedPassive) {
      await this.execute("EPRT", formatEprtArgument(this.host, listener.port, 1));
    } else {
      await this.execute("PORT", formatPortArgument(this.host, listener.port));
    }
    return { listener, endpointPromise };
  }
  async transferDownload(verb, arg, options = {}) {
    return this.enqueue(async () => {
      const started = Date.now();
      let dataPromise;
      let active = null;
      if (this.passive) {
        const endpoint = await this.setupPassiveInternal();
        dataPromise = collectEndpointData(endpoint, {
          timeoutMs: options.timeoutMs ?? this.timeoutMs,
          onChunk: options.onChunk,
        });
      } else {
        active = await this.setupActiveInternal();
        dataPromise = active.endpointPromise.then((endpoint) => collectEndpointData(endpoint, {
          timeoutMs: options.timeoutMs ?? this.timeoutMs,
          onChunk: options.onChunk,
        }));
      }
      if (options.restOffset) {
        await this.executeNow("REST", String(options.restOffset), { expect: 350 });
      }
      let reply;
      try {
        reply = await this.executeNow(verb, arg, { timeoutMs: options.timeoutMs ?? this.timeoutMs });
      } catch (error) {
        if (active) active.listener.close();
        throw error;
      }
      const bytes = await dataPromise;
      if (active) active.listener.close();
      const converted = convertForType(bytes, this.transferType, "receive");
      const result = this.transferType === "A" && verb !== "LIST" && verb !== "NLST" && verb !== "MLSD"
        ? converted
        : bytes;
      this.stats.recordDownload(result.length);
      this.logger.transfer(verb, arg, result.length, Date.now() - started);
      if (this.onProgress) {
        this.onProgress({ kind: "download", path: arg, bytes: result.length, total: result.length });
      }
      return { data: result, reply, bytes: result.length };
    });
  }
  async setupPassiveInternal() {
    if (this.extendedPassive) {
      const reply = await this.executeNow("EPSV", "");
      const target = parseEpsvReply(reply.text);
      return this.network.connect(target.port, this.host);
    }
    const reply = await this.executeNow("PASV", "");
    const target = parsePasvReply(reply.text);
    return this.network.connect(target.port, target.host);
  }
  async setupActiveInternal() {
    let resolveEndpoint;
    const endpointPromise = new Promise((resolve) => {
      resolveEndpoint = resolve;
    });
    const listener = this.network.listen(0, (endpoint) => {
      resolveEndpoint(endpoint);
    });
    if (this.extendedPassive) {
      await this.executeNow("EPRT", formatEprtArgument(this.host, listener.port, 1));
    } else {
      await this.executeNow("PORT", formatPortArgument(this.host, listener.port));
    }
    return { listener, endpointPromise };
  }
  async list(path = "") {
    const { data } = await this.transferDownload("LIST", path);
    return parseList(decodeText(data));
  }
  async nlst(path = "") {
    const { data } = await this.transferDownload("NLST", path);
    return decodeText(data).split(/\r?\n/).filter(Boolean);
  }
  async mlsd(path = "") {
    const { data } = await this.transferDownload("MLSD", path);
    const entries = parseMlsd(decodeText(data));
    return entries.filter((entry) => entry.name !== "." && entry.name !== "..");
  }
  async mlsdRaw(path = "") {
    const { data } = await this.transferDownload("MLSD", path);
    return parseMlsd(decodeText(data));
  }
  async mlst(path = "") {
    const reply = await this.execute("MLST", path);
    const lines = reply.lines.map((line) => line.trim()).filter((line) => line.includes("type="));
    if (lines.length === 0) {
      throw new FtpReplyError(reply, "MLST");
    }
    return parseMlsdLine(lines[0]);
  }
  async download(path, options = {}) {
    const { data } = await this.transferDownload("RETR", path, options);
    return data;
  }
  async downloadText(path, options = {}) {
    const data = await this.download(path, options);
    return decodeText(data);
  }
  async downloadResume(path, existing, options = {}) {
    const prefix = toUint8Array(existing);
    const rest = await this.transferDownload("RETR", path, { ...options, restOffset: prefix.length });
    return concatBytes([prefix, rest.data]);
  }
  async transferUpload(verb, path, data, options = {}) {
    return this.enqueue(async () => {
      const started = Date.now();
      const bytes = toUint8Array(data);
      const wire = convertForType(bytes, this.transferType, "send");
      let endpoint = null;
      let active = null;
      if (this.passive) {
        endpoint = await this.setupPassiveInternal();
      } else {
        active = await this.setupActiveInternal();
      }
      if (options.restOffset) {
        await this.executeNow("REST", String(options.restOffset), { expect: 350 });
      }
      const sendData = async () => {
        const target = endpoint ?? (await active.endpointPromise);
        let sent = 0;
        for (const chunk of iterateChunks(wire, options.chunkSize ?? this.chunkSize)) {
          await this.rateLimiter.acquireUpload(chunk.length);
          if (chunk.length > 0) {
            target.send(chunk);
          }
          sent += chunk.length;
          if (options.onProgress) {
            options.onProgress({ kind: "upload", path, bytes: sent, total: wire.length });
          }
          if (this.onProgress) {
            this.onProgress({ kind: "upload", path, bytes: sent, total: wire.length });
          }
        }
        target.close();
        return sent;
      };
      let sentBytes = 0;
      const reply = await this.executeNow(verb, path, {
        timeoutMs: options.timeoutMs ?? this.timeoutMs,
        onPreliminary: async () => {
          sentBytes = await sendData();
        },
      });
      if (active) active.listener.close();
      this.stats.recordUpload(bytes.length);
      this.logger.transfer(verb, path, bytes.length, Date.now() - started);
      return { reply, bytes: bytes.length, sentBytes };
    });
  }
  async upload(path, data, options = {}) {
    return this.transferUpload("STOR", path, data, options);
  }
  async append(path, data, options = {}) {
    return this.transferUpload("APPE", path, data, options);
  }
  async uploadUnique(path, data, options = {}) {
    return this.transferUpload("STOU", path, data, options);
  }
  async uploadResume(path, data, options = {}) {
    const bytes = toUint8Array(data);
    let existingSize = 0;
    try {
      existingSize = await this.size(path);
    } catch {
      existingSize = 0;
    }
    if (existingSize >= bytes.length) {
      return { reply: null, bytes: 0, resumedFrom: existingSize, alreadyComplete: true };
    }
    const remainder = bytes.slice(existingSize);
    const result = await this.transferUpload("STOR", path, remainder, {
      ...options,
      restOffset: existingSize > 0 ? existingSize : undefined,
    });
    return { ...result, resumedFrom: existingSize };
  }
  async exists(path) {
    try {
      await this.size(path);
      return true;
    } catch {
      try {
        const entries = await this.mlsd(dirname(normalizePath(path, this.currentDirectory)));
        return entries.some((entry) => entry.name === basename(path));
      } catch {
        return false;
      }
    }
  }
  async walk(path = "/", options = {}) {
    const results = [];
    const visit = async (directory, depth) => {
      if (options.maxDepth !== undefined && depth > options.maxDepth) {
        return;
      }
      const entries = await this.mlsd(directory);
      for (const entry of entries) {
        const fullPath = joinPath(directory, entry.name);
        const record = { ...entry, path: fullPath };
        results.push(record);
        if (entry.isDirectory) {
          await visit(fullPath, depth + 1);
        }
      }
    };
    await visit(normalizePath(path, this.currentDirectory), 0);
    return results;
  }
  async glob(pattern, options = {}) {
    const base = options.base ?? "/";
    const entries = await this.walk(base, options);
    return entries.filter((entry) => matchGlob(pattern, entry.path) || matchGlob(pattern, entry.name));
  }
  async downloadGlob(pattern, options = {}) {
    const matches = await this.glob(pattern, options);
    const files = matches.filter((entry) => entry.isFile);
    const results = new Map();
    for (const entry of files) {
      const data = await this.download(entry.path);
      results.set(entry.path, data);
    }
    return results;
  }
  async ensureDirectory(path) {
    const normalized = normalizePath(path, this.currentDirectory);
    const parts = normalized.split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current += `/${part}`;
      try {
        await this.mkdir(current);
      } catch (error) {
        if (error.code !== 550) {
          throw error;
        }
      }
    }
    return normalized;
  }
  async uploadTree(localMap, remoteBase = "/") {
    const entries = localMapEntries(localMap, remoteBase);
    let uploaded = 0;
    for (const entry of entries) {
      if (entry.isDirectory) {
        await this.ensureDirectory(entry.path);
      }
    }
    for (const [path, data] of localMap.entries()) {
      await this.ensureDirectory(dirname(normalizePath(path)));
      await this.upload(path, data);
      uploaded += 1;
    }
    return { uploaded, entries };
  }
  async downloadTree(remoteBase = "/") {
    const entries = await this.walk(remoteBase);
    const result = new Map();
    for (const entry of entries) {
      if (entry.isFile) {
        result.set(entry.path, await this.download(entry.path));
      }
    }
    return result;
  }
  async syncDown(localMap, remoteBase = "/", options = {}) {
    const remoteEntries = await this.walk(remoteBase);
    const localEntries = localMapEntries(localMap, remoteBase);
    const plan = planSync(remoteEntries, localEntries, { ...options, ignoreTime: true });
    const applied = [];
    if (!options.dryRun) {
      for (const action of plan) {
        if (action.action === "copy") {
          const data = await this.download(action.path);
          localMap.set(action.path, data);
          applied.push(action);
        } else if (action.action === "delete" || action.action === "rmdir") {
          localMap.delete(action.path);
          applied.push(action);
        }
      }
    }
    return { plan, summary: summarizePlan(plan), applied, localMap };
  }
  async syncUp(localMap, remoteBase = "/", options = {}) {
    const remoteEntries = await this.walk(remoteBase).catch(() => []);
    const localEntries = localMapEntries(localMap, remoteBase);
    const plan = planSync(localEntries, remoteEntries, { ...options, ignoreTime: true });
    const applied = [];
    if (!options.dryRun) {
      for (const action of plan) {
        if (action.action === "mkdir") {
          await this.ensureDirectory(action.path);
          applied.push(action);
        } else if (action.action === "copy") {
          await this.ensureDirectory(dirname(action.path));
          await this.upload(action.path, localMap.get(action.path));
          applied.push(action);
        } else if (action.action === "delete") {
          await this.delete(action.path).catch(() => null);
          applied.push(action);
        } else if (action.action === "rmdir") {
          await this.rmdir(action.path).catch(() => null);
          applied.push(action);
        }
      }
    }
    return { plan, summary: summarizePlan(plan), applied };
  }
  snapshot() {
    return {
      connected: this.connected,
      user: this.user,
      cwd: this.currentDirectory,
      type: this.transferType,
      passive: this.passive,
      features: this.features.map((feature) => feature.name),
      stats: this.stats.snapshot(),
      rateLimit: this.rateLimiter.snapshot(),
    };
  }
}
export function createFtpClient(options = {}) {
  return new FtpClient(options);
}
export async function connectClient(options = {}) {
  const client = new FtpClient(options);
  await client.connect(options.network, options.port ?? 21);
  if (options.user !== null) {
    await client.login(options.user ?? "anonymous", options.password ?? "anonymous@");
  }
  return client;
}
