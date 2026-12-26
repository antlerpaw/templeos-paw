import { bytesEqual, SeededRandom } from "./bytes.mjs";
import { ConnectionIdPool } from "./packets.mjs";
export const PathState = Object.freeze({
  UNKNOWN: "unknown", VALIDATING: "validating", VALIDATED: "validated",
  FAILED: "failed", ABANDONED: "abandoned",
});
export class MigrationError extends Error {
  constructor(message, code = "MIGRATION_ERROR") {
    super(message);
    this.name = "MigrationError";
    this.code = code;
  }
}
export class NetworkPath {
  constructor(address, options = {}) {
    this.address = String(address);
    this.state = options.state || PathState.UNKNOWN;
    this.rtt = options.rtt || null;
    this.bytesSent = 0;
    this.bytesReceived = 0;
    this.packetsSent = 0;
    this.packetsReceived = 0;
    this.challengeData = null;
    this.challengeSentAt = null;
    this.validatedAt = null;
    this.failureCount = 0;
    this.isPreferred = Boolean(options.isPreferred);
    this.mtu = options.mtu || 1200;
    this.createdAt = options.now || 0;
    this.lastActivityAt = this.createdAt;
  }
  recordSent(bytes, now = 0) {
    this.bytesSent += bytes;
    this.packetsSent++;
    this.lastActivityAt = now;
  }
  recordReceived(bytes, now = 0) {
    this.bytesReceived += bytes;
    this.packetsReceived++;
    this.lastActivityAt = now;
  }
  snapshot() {
    return {
      address: this.address, state: this.state, rtt: this.rtt,
      bytesSent: this.bytesSent, bytesReceived: this.bytesReceived,
      packetsSent: this.packetsSent, packetsReceived: this.packetsReceived,
      failureCount: this.failureCount, isPreferred: this.isPreferred, mtu: this.mtu,
    };
  }
}
export class PathValidator {
  constructor(options = {}) {
    this.rng = options.rng || new SeededRandom(options.seed || 999);
    this.validationTimeout = options.validationTimeout || 3000;
    this.maxChallenges = options.maxChallenges || 3;
    this.pending = new Map();
  }
  startChallenge(path, now = 0) {
    const data = this.rng.nextBytes(8);
    path.challengeData = data;
    path.challengeSentAt = now;
    path.state = PathState.VALIDATING;
    const entry = { address: path.address, data, sentAt: now, attempts: 1 };
    this.pending.set(path.address, entry);
    return { kind: "PATH_CHALLENGE", data: data.slice(), address: path.address };
  }
  retryChallenge(path, now = 0) {
    const entry = this.pending.get(path.address);
    if (!entry) return this.startChallenge(path, now);
    if (entry.attempts >= this.maxChallenges) {
      path.state = PathState.FAILED;
      path.failureCount++;
      this.pending.delete(path.address);
      return null;
    }
    entry.attempts++;
    entry.sentAt = now;
    path.challengeSentAt = now;
    return { kind: "PATH_CHALLENGE", data: entry.data.slice(), address: path.address };
  }
  onResponse(path, data, now = 0) {
    const entry = this.pending.get(path.address);
    if (!entry) return false;
    if (!bytesEqual(entry.data, data)) return false;
    if (now - entry.sentAt > this.validationTimeout) {
      path.state = PathState.FAILED;
      path.failureCount++;
      this.pending.delete(path.address);
      return false;
    }
    path.state = PathState.VALIDATED;
    path.validatedAt = now;
    path.rtt = now - entry.sentAt;
    this.pending.delete(path.address);
    return true;
  }
  onChallenge(data) {
    if (!data || data.length !== 8) throw new MigrationError("challenge must be 8 bytes");
    return { kind: "PATH_RESPONSE", data: data.slice() };
  }
  checkTimeouts(paths, now) {
    const timedOut = [];
    for (const path of paths) {
      const entry = this.pending.get(path.address);
      if (entry && now - entry.sentAt > this.validationTimeout) {
        timedOut.push(path);
      }
    }
    return timedOut;
  }
  isPending(address) { return this.pending.has(address); }
  cancel(address) { return this.pending.delete(address); }
}
export class MigrationManager {
  constructor(options = {}) {
    this.localCidPool = options.localCidPool || new ConnectionIdPool({ seed: options.seed || 4242 });
    this.remoteCidPool = options.remoteCidPool || new ConnectionIdPool({ seed: (options.seed || 4242) + 1 });
    this.validator = options.validator || new PathValidator(options);
    this.paths = new Map();
    this.currentAddress = null;
    this.previousAddress = null;
    this.disableActiveMigration = Boolean(options.disableActiveMigration);
    this.migrationCount = 0;
    this.natRebindingCount = 0;
    if (options.initialAddress) this.addPath(options.initialAddress, { state: PathState.VALIDATED, now: options.now || 0 });
    if (this.localCidPool.list().length === 0) this.localCidPool.issue(4);
    if (this.remoteCidPool.list().length === 0) this.remoteCidPool.issue(4);
  }
  addPath(address, options = {}) {
    let path = this.paths.get(String(address));
    if (!path) {
      path = new NetworkPath(address, options);
      this.paths.set(path.address, path);
    }
    if (!this.currentAddress) this.currentAddress = path.address;
    return path;
  }
  currentPath() {
    return this.currentAddress ? this.paths.get(this.currentAddress) || null : null;
  }
  getPath(address) { return this.paths.get(String(address)) || null; }
  listPaths() { return [...this.paths.values()]; }
  startMigration(newAddress, now = 0) {
    if (this.disableActiveMigration) throw new MigrationError("active migration disabled", "MIGRATION_DISABLED");
    const path = this.addPath(newAddress, { now });
    const challenge = this.validator.startChallenge(path, now);
    const rotated = this.remoteCidPool.rotate();
    return { path, challenge, newConnectionId: rotated };
  }
  completeMigration(address, responseData, now = 0) {
    const path = this.getPath(address);
    if (!path) throw new MigrationError("unknown path " + address);
    const valid = this.validator.onResponse(path, responseData, now);
    if (!valid) return false;
    this.previousAddress = this.currentAddress;
    if (this.previousAddress && this.previousAddress !== path.address) {
      const previous = this.getPath(this.previousAddress);
      if (previous) previous.state = PathState.ABANDONED;
    }
    this.currentAddress = path.address;
    this.migrationCount++;
    return true;
  }
  onPacketFrom(address, bytes, now = 0) {
    const isNew = !this.paths.has(String(address));
    const path = this.addPath(address, { now });
    path.recordReceived(bytes, now);
    if (isNew && this.currentAddress !== path.address) {
      this.natRebindingCount++;
      const challenge = this.validator.startChallenge(path, now);
      return { path, isNewAddress: true, challenge };
    }
    return { path, isNewAddress: false, challenge: null };
  }
  onPathChallenge(data, fromAddress, now = 0) {
    const path = this.addPath(fromAddress, { now });
    path.recordReceived(8, now);
    return this.validator.onChallenge(data);
  }
  onPathResponse(data, fromAddress, now = 0) {
    const path = this.getPath(fromAddress);
    if (path && this.validator.isPending(path.address)) {
      return this.completeMigration(fromAddress, data, now);
    }
    for (const candidate of this.listPaths()) {
      if (!this.validator.isPending(candidate.address)) continue;
      if (candidate.challengeData && bytesEqual(candidate.challengeData, data)) {
        return this.completeMigration(candidate.address, data, now);
      }
    }
    if (path && path.address === this.currentAddress && path.state === PathState.VALIDATED) return true;
    return false;
  }
  issueNewConnectionIds(count = 2) {
    const issued = this.localCidPool.issue(count);
    return issued.map((entry) => ({
      kind: "NEW_CONNECTION_ID",
      sequence: entry.sequence,
      retirePriorTo: entry.retirePriorTo,
      connectionId: entry.connectionId,
      statelessResetToken: entry.statelessResetToken,
    }));
  }
  onNewConnectionId(frame) {
    this.remoteCidPool.acceptRemote({
      sequence: frame.sequence,
      connectionId: frame.connectionId,
      statelessResetToken: frame.statelessResetToken,
      retirePriorTo: frame.retirePriorTo,
    });
    return this.remoteCidPool.list().length;
  }
  onRetireConnectionId(sequence) {
    return this.localCidPool.retire(sequence);
  }
  retireRemoteCid(sequence) {
    const retired = this.remoteCidPool.retire(sequence);
    return retired ? { kind: "RETIRE_CONNECTION_ID", sequence } : null;
  }
  preferredPath() {
    const validated = this.listPaths().filter((p) => p.state === PathState.VALIDATED);
    if (validated.length === 0) return this.currentPath();
    return validated.sort((a, b) => (a.rtt || Infinity) - (b.rtt || Infinity))[0];
  }
  checkTimeouts(now) {
    const timedOut = this.validator.checkTimeouts(this.listPaths(), now);
    const retries = [];
    for (const path of timedOut) {
      const retry = this.validator.retryChallenge(path, now);
      if (retry) retries.push(retry);
    }
    return retries;
  }
  amplificationLimit(path) {
    if (!path || path.state === PathState.VALIDATED) return Infinity;
    return Math.max(1200, path.bytesReceived * 3);
  }
  canSendOnPath(path, bytes) {
    if (!path) return false;
    if (path.state === PathState.VALIDATED) return true;
    return path.bytesSent + bytes <= this.amplificationLimit(path);
  }
  snapshot() {
    return {
      currentAddress: this.currentAddress,
      previousAddress: this.previousAddress,
      migrationCount: this.migrationCount,
      natRebindingCount: this.natRebindingCount,
      paths: this.listPaths().map((p) => p.snapshot()),
      localCids: this.localCidPool.list().length,
      remoteCids: this.remoteCidPool.list().length,
    };
  }
}
export function parseAddress(address) {
  const text = String(address);
  const lastColon = text.lastIndexOf(":");
  if (lastColon <= 0) return { host: text, port: null };
  const port = Number(text.slice(lastColon + 1));
  if (!Number.isInteger(port) || port < 0 || port > 65535) return { host: text, port: null };
  return { host: text.slice(0, lastColon), port };
}
export function formatAddress(host, port) {
  return String(host) + ":" + String(port);
}
export function sameHost(a, b) {
  return parseAddress(a).host === parseAddress(b).host;
}
