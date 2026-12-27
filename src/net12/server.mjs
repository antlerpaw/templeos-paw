import { MemoryVfs } from "./vfs.mjs";
import { LineBuffer, collectEndpointData } from "./transport.mjs";
import { parseCommandLine, serializeReply, formatPasvReply, formatEpsvReply, parsePortArgument, parseEprtArgument, parseTypeArgument, parseRestArgument } from "./parser.mjs";
import { formatList, formatNlst, formatMlsd, formatPwdReply, formatMkdReply, formatFeatReply, formatHelpReply, formatStatReply, commandHelpText, describeType } from "./serializer.mjs";
import { normalizePath, dirname, basename, quotePathForReply } from "./paths.mjs";
import { toUint8Array, convertForType, formatMdtm, parseMdtm, iterateChunks } from "./text.mjs";
import { FEATURES, COMMANDS } from "./codes.mjs";
import { FtpLogger, TransferStats } from "./logger.mjs";
import { RateLimiter } from "./rate.mjs";
import { errorToReplyCode } from "./errors.mjs";
export class FtpServer {
  constructor(options = {}) {
    this.vfs = options.vfs ?? new MemoryVfs({ seed: options.seed, quotaBytes: options.quotaBytes });
    this.users = normalizeUsers(options.users);
    this.allowAnonymous = options.allowAnonymous ?? true;
    this.anonymousReadOnly = options.anonymousReadOnly ?? false;
    this.banner = options.banner ?? "TempleOS-paw FTP service ready";
    this.system = options.system ?? "UNIX Type: L8";
    this.host = options.host ?? "127.0.0.1";
    this.network = options.network ?? null;
    this.logger = options.logger ?? new FtpLogger({ component: "ftp-server", level: options.logLevel ?? "info" });
    this.rateLimiter = options.rateLimiter ?? new RateLimiter(options.rateLimit ?? {});
    this.chunkSize = options.chunkSize ?? 16384;
    this.dataTimeoutMs = options.dataTimeoutMs ?? 10000;
    this.maxSessions = options.maxSessions ?? 64;
    this.sessions = new Set();
    this.stats = new TransferStats();
    this.listener = null;
    this.port = null;
    this.tlsEnabled = false;
    this.features = [...FEATURES];
  }
  attach(network, port = 21) {
    this.network = network;
    this.listener = network.listen(port, (endpoint) => {
      this.accept(endpoint);
    });
    this.port = this.listener.port;
    this.logger.info("FTP server listening", { port: this.port });
    return this.listener;
  }
  listen(network, port = 21) {
    return this.attach(network, port);
  }
  accept(endpoint) {
    if (this.sessions.size >= this.maxSessions) {
      endpoint.send(serializeReply(421, "Too many connections"));
      endpoint.close();
      return null;
    }
    const session = new FtpSession(this, endpoint);
    this.sessions.add(session);
    session.start();
    return session;
  }
  close() {
    for (const session of [...this.sessions]) {
      session.close();
    }
    if (this.listener) {
      this.listener.close();
      this.listener = null;
    }
  }
  addUser(name, password, options = {}) {
    this.users.set(name, {
      name,
      password,
      home: normalizePath(options.home ?? "/"),
      readOnly: options.readOnly ?? false,
      permissions: options.permissions ?? null,
    });
    return this;
  }
  removeUser(name) {
    return this.users.delete(name);
  }
  authenticate(name, password) {
    if (name === "anonymous" || name === "ftp") {
      if (!this.allowAnonymous) {
        return null;
      }
      return {
        name: "anonymous",
        home: "/",
        readOnly: this.anonymousReadOnly,
        permissions: null,
        anonymous: true,
      };
    }
    const user = this.users.get(name);
    if (!user) {
      return null;
    }
    if (user.password !== null && user.password !== undefined && user.password !== password) {
      return null;
    }
    return { ...user, anonymous: false };
  }
  userNeedsPassword(name) {
    if (name === "anonymous" || name === "ftp") {
      return this.allowAnonymous;
    }
    const user = this.users.get(name);
    if (!user) {
      return true;
    }
    return user.password !== null && user.password !== undefined && user.password !== "";
  }
  snapshot() {
    return {
      sessions: this.sessions.size,
      port: this.port,
      stats: this.stats.snapshot(),
      vfs: this.vfs.usage(),
      users: [...this.users.keys()],
      allowAnonymous: this.allowAnonymous,
    };
  }
}
function normalizeUsers(users) {
  const map = new Map();
  if (!users) {
    return map;
  }
  if (users instanceof Map) {
    for (const [name, value] of users.entries()) {
      map.set(name, normalizeUser(name, value));
    }
    return map;
  }
  for (const [name, value] of Object.entries(users)) {
    map.set(name, normalizeUser(name, value));
  }
  return map;
}
function normalizeUser(name, value) {
  if (typeof value === "string") {
    return { name, password: value, home: "/", readOnly: false, permissions: null };
  }
  return {
    name,
    password: value.password ?? "",
    home: normalizePath(value.home ?? "/"),
    readOnly: value.readOnly ?? false,
    permissions: value.permissions ?? null,
  };
}
export class FtpSession {
  constructor(server, endpoint) {
    this.server = server;
    this.endpoint = endpoint;
    this.buffer = new LineBuffer();
    this.user = null;
    this.pendingUser = null;
    this.cwd = "/";
    this.type = "I";
    this.typeFormat = null;
    this.mode = "S";
    this.stru = "F";
    this.restOffset = 0;
    this.renameFrom = null;
    this.dataMode = null;
    this.dataEndpoint = null;
    this.dataListener = null;
    this.dataWaiter = null;
    this.activeTarget = null;
    this.closed = false;
    this.queue = Promise.resolve();
    this.utf8 = true;
    this.clientName = null;
    this.hostName = null;
    this.language = "en";
    this.aborted = false;
    this.stats = new TransferStats();
    this.logger = server.logger.child("ftp-session");
  }
  start() {
    this.endpoint.onData((chunk) => {
      const lines = this.buffer.push(chunk);
      for (const line of lines) {
        this.enqueue(line);
      }
    });
    this.endpoint.onClose(() => {
      this.cleanup();
    });
    this.reply(220, this.server.banner);
  }
  enqueue(line) {
    this.queue = this.queue.then(() => this.handleLine(line)).catch((error) => {
      this.logger.error("session handler failed", { error: String(error && error.message ? error.message : error) });
    });
    return this.queue;
  }
  reply(code, text) {
    if (this.closed || !this.endpoint.isOpen) {
      return;
    }
    this.logger.reply(code, Array.isArray(text) ? text.join(" / ") : text, "send");
    if (Array.isArray(text)) {
      this.endpoint.send(serializeReply(code, text.join("\n")));
    } else {
      this.endpoint.send(serializeReply(code, text));
    }
  }
  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.cleanupData();
    try {
      this.endpoint.close();
    } catch {
      this.closed = true;
    }
    this.server.sessions.delete(this);
  }
  cleanup() {
    this.closed = true;
    this.cleanupData();
    this.server.sessions.delete(this);
  }
  cleanupData() {
    if (this.dataListener) {
      try {
        this.dataListener.close();
      } catch {
        this.dataListener = null;
      }
      this.dataListener = null;
    }
    if (this.dataEndpoint && this.dataEndpoint.isOpen) {
      try {
        this.dataEndpoint.close();
      } catch {
        this.dataEndpoint = null;
      }
    }
    this.dataEndpoint = null;
    this.dataWaiter = null;
  }
  get authenticated() {
    return this.user !== null;
  }
  get readOnly() {
    return Boolean(this.user && this.user.readOnly);
  }
  resolve(arg) {
    if (!arg) {
      return this.cwd;
    }
    return normalizePath(arg, this.cwd);
  }
  requireAuth() {
    if (!this.authenticated) {
      this.reply(530, "Please login with USER and PASS");
      return false;
    }
    return true;
  }
  requireWrite() {
    if (this.readOnly) {
      this.reply(550, "Permission denied: read-only account");
      return false;
    }
    return true;
  }
  async handleLine(line) {
    if (this.closed) {
      return;
    }
    this.stats.recordCommand();
    this.server.stats.recordCommand();
    this.logger.command(line, "recv");
    let command;
    try {
      command = parseCommandLine(line);
    } catch (error) {
      this.reply(500, error.message);
      return;
    }
    const { verb, arg } = command;
    if (!command.valid) {
      this.reply(500, `Syntax error, command unrecognized: ${verb}`);
      return;
    }
    try {
      await this.dispatch(verb, arg);
    } catch (error) {
      const code = errorToReplyCode(error);
      this.stats.recordError();
      this.server.stats.recordError();
      this.reply(code, error.message || "Local error in processing");
    }
  }
  async dispatch(verb, arg) {
    switch (verb) {
      case "USER": return this.cmdUser(arg);
      case "PASS": return this.cmdPass(arg);
      case "ACCT": return this.reply(230, "Account accepted");
      case "QUIT": return this.cmdQuit();
      case "NOOP": return this.reply(200, "NOOP ok");
      case "SYST": return this.reply(215, this.server.system);
      case "FEAT": return this.reply(211, formatFeatReply(this.server.features));
      case "OPTS": return this.cmdOpts(arg);
      case "AUTH": return this.cmdAuth(arg);
      case "PBSZ": return this.reply(503, "PBSZ requires AUTH TLS, which is not available");
      case "PROT": return this.reply(503, "PROT requires AUTH TLS, which is not available");
      case "CCC": return this.reply(534, "CCC not available without TLS");
      case "CLNT": this.clientName = arg; return this.reply(200, "Client noted");
      case "HOST": this.hostName = arg; return this.reply(200, "Host accepted");
      case "LANG": this.language = arg || "en"; return this.reply(200, `Language set to ${this.language}`);
      case "HELP": return this.cmdHelp(arg);
      case "REIN": return this.cmdRein();
      default: break;
    }
    if (!COMMANDS.includes(verb) && !["XPWD", "XMKD", "XRMD"].includes(verb)) {
      return this.reply(500, `Syntax error, command unrecognized: ${verb}`);
    }
    if (!this.requireAuth()) {
      return undefined;
    }
    switch (verb) {
      case "CWD": return this.cmdCwd(arg);
      case "CDUP": return this.cmdCdup();
      case "PWD": case "XPWD": return this.reply(257, formatPwdReply(this.cwd));
      case "MKD": case "XMKD": return this.cmdMkd(arg);
      case "RMD": case "XRMD": return this.cmdRmd(arg);
      case "DELE": return this.cmdDele(arg);
      case "RNFR": return this.cmdRnfr(arg);
      case "RNTO": return this.cmdRnto(arg);
      case "TYPE": return this.cmdType(arg);
      case "MODE": return this.cmdMode(arg);
      case "STRU": return this.cmdStru(arg);
      case "PASV": return this.cmdPasv(false);
      case "EPSV": return this.cmdPasv(true, arg);
      case "PORT": return this.cmdPort(arg, false);
      case "EPRT": return this.cmdPort(arg, true);
      case "LIST": return this.cmdList(arg, "list");
      case "NLST": return this.cmdList(arg, "nlst");
      case "MLSD": return this.cmdList(arg, "mlsd");
      case "MLST": return this.cmdMlst(arg);
      case "RETR": return this.cmdRetr(arg);
      case "STOR": return this.cmdStor(arg, "stor");
      case "STOU": return this.cmdStor(arg, "stou");
      case "APPE": return this.cmdStor(arg, "appe");
      case "REST": return this.cmdRest(arg);
      case "SIZE": return this.cmdSize(arg);
      case "MDTM": return this.cmdMdtm(arg);
      case "MFMT": return this.cmdMfmt(arg);
      case "STAT": return this.cmdStat(arg);
      case "ABOR": return this.cmdAbor();
      case "ALLO": return this.reply(202, "ALLO superfluous");
      case "SMNT": return this.reply(502, "SMNT not implemented");
      case "SITE": return this.cmdSite(arg);
      case "TVFS": return this.reply(200, "TVFS enabled");
      default:
        if (COMMANDS.includes(verb)) {
          return this.reply(502, `Command not implemented: ${verb}`);
        }
        return this.reply(500, `Syntax error, command unrecognized: ${verb}`);
    }
  }
  cmdUser(arg) {
    const name = arg.trim();
    if (!name) {
      return this.reply(501, "USER requires a username");
    }
    this.pendingUser = name;
    this.user = null;
    if (!this.server.userNeedsPassword(name)) {
      const user = this.server.authenticate(name, "");
      if (user) {
        this.loginAs(user);
        return this.reply(230, `User ${name} logged in`);
      }
    }
    if (name === "anonymous" && !this.server.allowAnonymous) {
      return this.reply(530, "Anonymous login disabled");
    }
    return this.reply(331, `Password required for ${name}`);
  }
  cmdPass(arg) {
    if (!this.pendingUser) {
      return this.reply(503, "Login with USER first");
    }
    const user = this.server.authenticate(this.pendingUser, arg);
    if (!user) {
      this.pendingUser = null;
      this.stats.recordError();
      return this.reply(530, "Login incorrect");
    }
    this.loginAs(user);
    this.pendingUser = null;
    return this.reply(230, `User ${user.name} logged in`);
  }
  loginAs(user) {
    this.user = user;
    this.cwd = this.server.vfs.isDirectory(user.home) ? user.home : "/";
    this.logger.info("user logged in", { user: user.name, cwd: this.cwd });
  }
  cmdQuit() {
    this.reply(221, "Goodbye");
    this.close();
  }
  cmdRein() {
    this.user = null;
    this.pendingUser = null;
    this.cwd = "/";
    this.type = "I";
    this.restOffset = 0;
    this.renameFrom = null;
    this.cleanupData();
    this.dataMode = null;
    return this.reply(220, "Service ready for new user");
  }
  cmdOpts(arg) {
    const parts = arg.trim().split(/\s+/);
    const option = (parts[0] ?? "").toUpperCase();
    if (option === "UTF8") {
      const value = (parts[1] ?? "ON").toUpperCase();
      this.utf8 = value === "ON";
      return this.reply(200, `UTF8 ${this.utf8 ? "ON" : "OFF"}`);
    }
    if (option === "MLST") {
      return this.reply(200, "MLST facts set");
    }
    return this.reply(501, `Unknown OPTS option: ${option || "(empty)"}`);
  }
  cmdAuth(arg) {
    const mechanism = arg.trim().toUpperCase();
    if (!mechanism) {
      return this.reply(501, "AUTH requires a mechanism");
    }
    return this.reply(504, `AUTH ${mechanism} not available: TLS is not configured on this in-memory server`);
  }
  cmdHelp(arg) {
    const verb = arg.trim().toUpperCase();
    if (!verb) {
      return this.reply(214, formatHelpReply(COMMANDS));
    }
    const text = commandHelpText(verb);
    if (!text) {
      return this.reply(502, `No help for ${verb}`);
    }
    return this.reply(214, text);
  }
  cmdCwd(arg) {
    const target = this.resolve(arg.trim() || "/");
    const node = this.server.vfs.tryNode(target);
    if (!node) {
      return this.reply(550, `Failed to change directory: ${target} not found`);
    }
    if (!node.isDirectory) {
      return this.reply(550, `Failed to change directory: ${target} is not a directory`);
    }
    this.cwd = target;
    return this.reply(250, `Directory successfully changed to ${target}`);
  }
  cmdCdup() {
    this.cwd = dirname(this.cwd);
    return this.reply(250, `Directory successfully changed to ${this.cwd}`);
  }
  cmdMkd(arg) {
    if (!this.requireWrite()) return undefined;
    const target = this.resolve(arg.trim());
    if (!arg.trim()) return this.reply(501, "MKD requires a path");
    this.server.vfs.mkdir(target);
    return this.reply(257, formatMkdReply(target));
  }
  cmdRmd(arg) {
    if (!this.requireWrite()) return undefined;
    const target = this.resolve(arg.trim());
    this.server.vfs.rmdir(target);
    if (this.cwd === target) {
      this.cwd = dirname(target);
    }
    return this.reply(250, `Directory removed: ${target}`);
  }
  cmdDele(arg) {
    if (!this.requireWrite()) return undefined;
    const target = this.resolve(arg.trim());
    this.server.vfs.deleteFile(target);
    return this.reply(250, `File deleted: ${target}`);
  }
  cmdRnfr(arg) {
    if (!this.requireWrite()) return undefined;
    const target = this.resolve(arg.trim());
    if (!this.server.vfs.exists(target)) {
      return this.reply(550, `Rename source not found: ${target}`);
    }
    this.renameFrom = target;
    return this.reply(350, `Ready for RNTO, renaming ${target}`);
  }
  cmdRnto(arg) {
    if (!this.requireWrite()) return undefined;
    if (!this.renameFrom) {
      return this.reply(503, "RNFR required before RNTO");
    }
    const target = this.resolve(arg.trim());
    const source = this.renameFrom;
    this.renameFrom = null;
    this.server.vfs.rename(source, target);
    if (this.cwd === source) {
      this.cwd = target;
    }
    return this.reply(250, `Renamed ${source} to ${target}`);
  }
  cmdType(arg) {
    let parsed;
    try {
      parsed = parseTypeArgument(arg);
    } catch (error) {
      return this.reply(501, error.message);
    }
    if (parsed.type === "E" || parsed.type === "L") {
      return this.reply(504, `TYPE ${parsed.type} not implemented; use I or A`);
    }
    if (parsed.type === "A" && parsed.format && parsed.format !== "N") {
      return this.reply(504, `TYPE A ${parsed.format} not implemented; use A N`);
    }
    this.type = parsed.type;
    this.typeFormat = parsed.format;
    return this.reply(200, describeType(parsed.type, parsed.format));
  }
  cmdMode(arg) {
    const mode = arg.trim().toUpperCase();
    if (mode === "S") {
      this.mode = "S";
      return this.reply(200, "Mode set to S");
    }
    return this.reply(504, `MODE ${mode || "(empty)"} not implemented; only S (stream)`);
  }
  cmdStru(arg) {
    const stru = arg.trim().toUpperCase();
    if (stru === "F") {
      this.stru = "F";
      return this.reply(200, "Structure set to F");
    }
    return this.reply(504, `STRU ${stru || "(empty)"} not implemented; only F (file)`);
  }
  cmdPasv(extended, arg = "") {
    if (extended && arg.trim() && arg.trim().toUpperCase() !== "ALL") {
      const proto = Number(arg.trim());
      if (proto !== 1 && proto !== 2) {
        return this.reply(522, "Network protocol not supported, use (1,2)");
      }
    }
    if (!this.server.network) {
      return this.reply(425, "No network available for passive data connection");
    }
    this.cleanupData();
    this.dataMode = extended ? "epsv" : "pasv";
    this.dataEndpoint = null;
    const waiter = {};
    waiter.promise = new Promise((resolve) => {
      waiter.resolve = resolve;
    });
    this.dataWaiter = waiter;
    this.dataListener = this.server.network.listen(0, (endpoint) => {
      this.dataEndpoint = endpoint;
      if (this.dataWaiter) {
        this.dataWaiter.resolve(endpoint);
      }
    });
    const port = this.dataListener.port;
    if (extended) {
      return this.reply(229, formatEpsvReply(port));
    }
    return this.reply(227, formatPasvReply(this.server.host, port));
  }
  cmdPort(arg, extended) {
    let target;
    try {
      target = extended ? parseEprtArgument(arg) : parsePortArgument(arg);
    } catch (error) {
      return this.reply(501, error.message);
    }
    this.cleanupData();
    this.dataMode = extended ? "eprt" : "port";
    this.activeTarget = target;
    return this.reply(200, `${extended ? "EPRT" : "PORT"} command successful`);
  }
  async openDataConnection() {
    if (this.dataMode === "pasv" || this.dataMode === "epsv") {
      if (this.dataEndpoint && this.dataEndpoint.isOpen) {
        return this.dataEndpoint;
      }
      if (!this.dataWaiter) {
        return null;
      }
      let timer = null;
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), this.server.dataTimeoutMs);
        if (timer.unref) timer.unref();
      });
      const endpoint = await Promise.race([this.dataWaiter.promise, timeout]);
      if (timer) clearTimeout(timer);
      return endpoint;
    }
    if (this.dataMode === "port" || this.dataMode === "eprt") {
      if (!this.server.network || !this.activeTarget) {
        return null;
      }
      try {
        const endpoint = this.server.network.connect(this.activeTarget.port, this.activeTarget.host);
        this.dataEndpoint = endpoint;
        return endpoint;
      } catch {
        return null;
      }
    }
    return null;
  }
  finishDataConnection() {
    if (this.dataListener) {
      try {
        this.dataListener.close();
      } catch {
        this.dataListener = null;
      }
      this.dataListener = null;
    }
    this.dataEndpoint = null;
    this.dataWaiter = null;
    this.activeTarget = null;
    this.dataMode = null;
  }
  parseListArgument(arg) {
    let text = arg.trim();
    const options = { all: false, long: false };
    while (text.startsWith("-")) {
      const space = text.indexOf(" ");
      const flag = space === -1 ? text : text.slice(0, space);
      if (flag.includes("a")) options.all = true;
      if (flag.includes("l")) options.long = true;
      text = space === -1 ? "" : text.slice(space + 1).trim();
    }
    return { path: text ? this.resolve(text) : this.cwd, options, rawPath: text };
  }
  async cmdList(arg, kind) {
    const { path } = this.parseListArgument(arg);
    const node = this.server.vfs.tryNode(path);
    if (!node) {
      return this.reply(550, `No such file or directory: ${path}`);
    }
    let entries;
    if (node.isFile) {
      entries = [node.stat()];
    } else {
      entries = this.server.vfs.list(path);
    }
    if (kind === "mlsd" && node.isDirectory) {
      const dot = { ...node.stat(), name: "." };
      const parentNode = this.server.vfs.tryNode(dirname(path));
      const dotdot = parentNode ? { ...parentNode.stat(), name: ".." } : { ...node.stat(), name: ".." };
      entries = [dot, dotdot, ...entries];
    }
    const data = await this.openDataConnection();
    if (!data) {
      this.finishDataConnection();
      return this.reply(425, "Use PORT or PASV first");
    }
    this.reply(150, `Opening data connection for ${kind.toUpperCase()} of ${path}`);
    let payload;
    if (kind === "list") {
      payload = formatList(entries.filter((entry) => entry.name !== "." && entry.name !== ".."));
    } else if (kind === "nlst") {
      payload = formatNlst(entries);
    } else {
      payload = formatMlsd(entries);
    }
    const bytes = toUint8Array(payload);
    await this.sendOnData(data, bytes, "download");
    data.close();
    this.finishDataConnection();
    this.stats.recordDownload(bytes.length);
    this.server.stats.recordDownload(bytes.length);
    return this.reply(226, "Directory send OK");
  }
  cmdMlst(arg) {
    const path = arg.trim() ? this.resolve(arg.trim()) : this.cwd;
    const node = this.server.vfs.tryNode(path);
    if (!node) {
      return this.reply(550, `No such file or directory: ${path}`);
    }
    const entry = { ...node.stat(), name: path === "/" ? "/" : basename(path) };
    const lines = [
      `Listing ${path}:`,
      ` ${mlstLine(entry)}`,
      "End",
    ];
    return this.reply(250, lines);
  }
  async sendOnData(endpoint, bytes, direction) {
    let total = 0;
    for (const chunk of iterateChunks(bytes, this.server.chunkSize)) {
      if (direction === "download") {
        await this.server.rateLimiter.acquireDownload(chunk.length);
      }
      if (chunk.length > 0) {
        endpoint.send(chunk);
      }
      total += chunk.length;
    }
    return total;
  }
  async cmdRetr(arg) {
    const path = this.resolve(arg.trim());
    if (!arg.trim()) return this.reply(501, "RETR requires a path");
    const node = this.server.vfs.tryNode(path);
    if (!node) return this.reply(550, `File not found: ${path}`);
    if (node.isDirectory) return this.reply(550, `Cannot RETR a directory: ${path}`);
    const offset = this.restOffset;
    this.restOffset = 0;
    if (offset > node.size) {
      return this.reply(554, `REST offset ${offset} beyond end of file (${node.size})`);
    }
    const data = await this.openDataConnection();
    if (!data) {
      this.finishDataConnection();
      return this.reply(425, "Use PORT or PASV first");
    }
    const started = Date.now();
    this.reply(150, `Opening ${this.type === "A" ? "ASCII" : "BINARY"} mode data connection for ${path} (${node.size - offset} bytes)`);
    const raw = this.server.vfs.readFile(path, { offset });
    const wire = convertForType(raw, this.type, "send");
    await this.sendOnData(data, wire, "download");
    data.close();
    this.finishDataConnection();
    this.stats.recordDownload(wire.length);
    this.server.stats.recordDownload(wire.length);
    this.logger.transfer("RETR", path, wire.length, Date.now() - started);
    return this.reply(226, `Transfer complete. ${wire.length} bytes sent`);
  }
  async cmdStor(arg, kind) {
    if (!this.requireWrite()) return undefined;
    let path = this.resolve(arg.trim() || "uploaded.bin");
    if (kind === "stou" && this.server.vfs.exists(path)) {
      let counter = 1;
      let candidate = `${path}.${counter}`;
      while (this.server.vfs.exists(candidate)) {
        counter += 1;
        candidate = `${path}.${counter}`;
      }
      path = candidate;
    }
    const existing = this.server.vfs.tryNode(path);
    if (existing && existing.isDirectory) {
      return this.reply(550, `Cannot store over directory: ${path}`);
    }
    const offset = kind === "stor" ? this.restOffset : 0;
    this.restOffset = 0;
    const data = await this.openDataConnection();
    if (!data) {
      this.finishDataConnection();
      return this.reply(425, "Use PORT or PASV first");
    }
    const started = Date.now();
    this.reply(150, `Opening ${this.type === "A" ? "ASCII" : "BINARY"} mode data connection for ${path}`);
    let received;
    try {
      received = await collectEndpointData(data, { timeoutMs: this.server.dataTimeoutMs });
    } catch (error) {
      this.finishDataConnection();
      return this.reply(426, `Transfer aborted: ${error.message}`);
    }
    this.finishDataConnection();
    const stored = convertForType(received, this.type, "receive");
    try {
      if (kind === "appe") {
        this.server.vfs.appendFile(path, stored, { owner: this.user.name });
      } else if (offset > 0) {
        this.server.vfs.writeFile(path, stored, { offset, owner: this.user.name });
      } else {
        this.server.vfs.writeFile(path, stored, { owner: this.user.name });
      }
    } catch (error) {
      return this.reply(errorToReplyCode(error), error.message);
    }
    this.stats.recordUpload(stored.length);
    this.server.stats.recordUpload(stored.length);
    this.logger.transfer(kind.toUpperCase(), path, stored.length, Date.now() - started);
    if (kind === "stou") {
      return this.reply(226, `Transfer complete. Stored as ${quotePathForReply(path)}`);
    }
    return this.reply(226, `Transfer complete. ${stored.length} bytes received`);
  }
  cmdRest(arg) {
    let offset;
    try {
      offset = parseRestArgument(arg);
    } catch (error) {
      return this.reply(501, error.message);
    }
    this.restOffset = offset;
    return this.reply(350, `Restarting at ${offset}. Send RETR or STOR to resume`);
  }
  cmdSize(arg) {
    const path = this.resolve(arg.trim());
    const node = this.server.vfs.tryNode(path);
    if (!node) return this.reply(550, `File not found: ${path}`);
    if (node.isDirectory) return this.reply(550, `SIZE not available for directory: ${path}`);
    if (this.type === "A") {
      const wire = convertForType(node.data, "A", "send");
      return this.reply(213, String(wire.length));
    }
    return this.reply(213, String(node.size));
  }
  cmdMdtm(arg) {
    const path = this.resolve(arg.trim());
    const node = this.server.vfs.tryNode(path);
    if (!node) return this.reply(550, `File not found: ${path}`);
    return this.reply(213, formatMdtm(node.mtime));
  }
  cmdMfmt(arg) {
    if (!this.requireWrite()) return undefined;
    const parts = arg.trim().split(/\s+/);
    if (parts.length < 2) return this.reply(501, "MFMT requires timestamp and path");
    const date = parseMdtm(parts[0]);
    if (!date) return this.reply(501, `Invalid MFMT timestamp: ${parts[0]}`);
    const path = this.resolve(parts.slice(1).join(" "));
    if (!this.server.vfs.exists(path)) return this.reply(550, `File not found: ${path}`);
    this.server.vfs.utimes(path, date);
    return this.reply(213, `Modify=${formatMdtm(date)}; ${path}`);
  }
  cmdStat(arg) {
    const text = arg.trim();
    if (!text) {
      return this.reply(211, formatStatReply({
        user: this.user ? this.user.name : null,
        type: this.type,
        stru: this.stru,
        mode: this.mode,
        cwd: this.cwd,
        dataMode: this.dataMode,
      }));
    }
    const path = this.resolve(text);
    const node = this.server.vfs.tryNode(path);
    if (!node) return this.reply(550, `No such file or directory: ${path}`);
    if (node.isFile) {
      return this.reply(213, formatList([node.stat()]).trimEnd());
    }
    const entries = this.server.vfs.list(path);
    const lines = [`Status of ${path}:`, ...formatList(entries).trimEnd().split("\r\n").filter(Boolean).map((line) => ` ${line}`), "End of status"];
    return this.reply(212, lines);
  }
  cmdAbor() {
    this.aborted = true;
    this.cleanupData();
    this.dataMode = null;
    this.restOffset = 0;
    return this.reply(226, "Abort successful");
  }
  cmdSite(arg) {
    const parts = arg.trim().split(/\s+/);
    const sub = (parts[0] ?? "").toUpperCase();
    if (sub === "HELP") {
      return this.reply(214, "SITE CHMOD <mode> <path>; SITE HELP");
    }
    if (sub === "CHMOD") {
      if (!this.requireWrite()) return undefined;
      if (parts.length < 3) return this.reply(501, "SITE CHMOD requires mode and path");
      const mode = parseInt(parts[1], 8);
      if (Number.isNaN(mode)) return this.reply(501, `Invalid mode: ${parts[1]}`);
      const path = this.resolve(parts.slice(2).join(" "));
      if (!this.server.vfs.exists(path)) return this.reply(550, `File not found: ${path}`);
      this.server.vfs.chmod(path, mode);
      return this.reply(200, `SITE CHMOD command successful: ${path} ${parts[1]}`);
    }
    return this.reply(502, `SITE ${sub || "(empty)"} not implemented`);
  }
}
function mlstLine(entry) {
  const facts = [];
  facts.push(`type=${entry.isDirectory ? "dir" : "file"}`);
  if (entry.isFile) facts.push(`size=${entry.size}`);
  if (entry.mtime) facts.push(`modify=${formatMdtm(entry.mtime)}`);
  facts.push(`perm=${entry.isDirectory ? "el" : "adfrw"}`);
  if (entry.unique) facts.push(`unique=${entry.unique}`);
  if (entry.mode !== undefined) facts.push(`unix.mode=${entry.mode.toString(8).padStart(4, "0")}`);
  return `${facts.join(";")}; ${entry.name}`;
}
export function createFtpServer(options = {}) {
  return new FtpServer(options);
}
