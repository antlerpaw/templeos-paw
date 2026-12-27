import { policyError } from "./constants.mjs";
import { SimpleEmitter } from "./connection.mjs";
export function normalizeRoomName(name) {
  const text = String(name ?? "").trim();
  if (text.length === 0) throw policyError("room name must not be empty");
  if (text.length > 128) throw policyError("room name exceeds 128 characters");
  if (/[\u0000-\u001f\u007f]/.test(text)) throw policyError("room name contains control characters");
  return text;
}
export function normalizeMemberId(id) {
  const text = String(id ?? "").trim();
  if (text.length === 0) throw policyError("member id must not be empty");
  if (text.length > 256) throw policyError("member id exceeds 256 characters");
  return text;
}
export class PresenceRegistry extends SimpleEmitter {
  constructor(options = {}) {
    super();
    this.ttlMs = options.ttlMs ?? 60000;
    this.now = options.now ?? (() => Date.now());
    this.entries = new Map();
  }
  set(memberId, data = {}) {
    const id = normalizeMemberId(memberId);
    const previous = this.entries.get(id) ?? null;
    const entry = {
      memberId: id,
      status: data.status ?? previous?.status ?? "online",
      displayName: data.displayName ?? previous?.displayName ?? id,
      metadata: { ...(previous?.metadata ?? {}), ...(data.metadata ?? {}) },
      rooms: previous ? new Set(previous.rooms) : new Set(),
      connectedAt: previous?.connectedAt ?? this.now(),
      lastSeenAt: this.now(),
      connectionId: data.connectionId ?? previous?.connectionId ?? null,
    };
    this.entries.set(id, entry);
    this.emit(previous ? "update" : "join", { memberId: id, entry: this.describe(id) });
    return this.describe(id);
  }
  get(memberId) {
    const entry = this.entries.get(String(memberId));
    return entry ? this.describe(entry.memberId) : null;
  }
  has(memberId) {
    return this.entries.has(String(memberId));
  }
  remove(memberId) {
    const id = String(memberId);
    const existed = this.entries.delete(id);
    if (existed) this.emit("leave", { memberId: id });
    return existed;
  }
  heartbeat(memberId, status = null) {
    const entry = this.entries.get(String(memberId));
    if (!entry) return false;
    entry.lastSeenAt = this.now();
    if (status) entry.status = status;
    return true;
  }
  setStatus(memberId, status) {
    const entry = this.entries.get(String(memberId));
    if (!entry) return false;
    const allowed = ["online", "away", "busy", "offline", "invisible"];
    if (!allowed.includes(status)) throw policyError(`invalid presence status: ${status}`);
    entry.status = status;
    entry.lastSeenAt = this.now();
    this.emit("status", { memberId: entry.memberId, status });
    return true;
  }
  trackRoom(memberId, roomName, joined) {
    const entry = this.entries.get(String(memberId));
    if (!entry) return false;
    if (joined) entry.rooms.add(roomName);
    else entry.rooms.delete(roomName);
    entry.lastSeenAt = this.now();
    return true;
  }
  isOnline(memberId) {
    const entry = this.entries.get(String(memberId));
    if (!entry) return false;
    if (entry.status === "offline") return false;
    return this.now() - entry.lastSeenAt <= this.ttlMs;
  }
  prune() {
    const cutoff = this.now() - this.ttlMs;
    const removed = [];
    for (const [id, entry] of this.entries) {
      if (entry.lastSeenAt < cutoff) {
        this.entries.delete(id);
        removed.push(id);
        this.emit("expire", { memberId: id });
      }
    }
    return removed;
  }
  list(options = {}) {
    const out = [];
    for (const entry of this.entries.values()) {
      if (options.onlineOnly && !this.isOnline(entry.memberId)) continue;
      if (options.status && entry.status !== options.status) continue;
      if (options.room && !entry.rooms.has(options.room)) continue;
      out.push(this.describe(entry.memberId));
    }
    out.sort((a, b) => a.memberId.localeCompare(b.memberId));
    return out;
  }
  count(options = {}) {
    return this.list(options).length;
  }
  describe(memberId) {
    const entry = this.entries.get(String(memberId));
    if (!entry) return null;
    return {
      memberId: entry.memberId,
      status: entry.status,
      displayName: entry.displayName,
      metadata: { ...entry.metadata },
      rooms: [...entry.rooms].sort(),
      connectedAt: entry.connectedAt,
      lastSeenAt: entry.lastSeenAt,
      connectionId: entry.connectionId,
      online: this.isOnline(entry.memberId),
    };
  }
  snapshot() {
    return { ttlMs: this.ttlMs, members: this.list(), total: this.entries.size };
  }
  clear() {
    this.entries.clear();
    return this;
  }
}
export class Room extends SimpleEmitter {
  constructor(name, options = {}) {
    super();
    this.name = normalizeRoomName(name);
    this.maxMembers = options.maxMembers ?? 10000;
    this.historyLimit = options.historyLimit ?? 100;
    this.members = new Map();
    this.history = [];
    this.createdAt = Date.now();
    this.messageCount = 0;
    this.metadata = { ...(options.metadata ?? {}) };
    this.password = options.password ?? null;
    this.topic = options.topic ?? "";
  }
  get size() {
    return this.members.size;
  }
  get isEmpty() {
    return this.members.size === 0;
  }
  get isFull() {
    return this.members.size >= this.maxMembers;
  }
  has(memberId) {
    return this.members.has(String(memberId));
  }
  memberIds() {
    return [...this.members.keys()];
  }
  join(memberId, connection = null, options = {}) {
    const id = normalizeMemberId(memberId);
    if (this.password && options.password !== this.password) {
      throw policyError(`wrong password for room ${this.name}`);
    }
    if (!this.members.has(id) && this.isFull) {
      throw policyError(`room ${this.name} is full`);
    }
    const already = this.members.has(id);
    this.members.set(id, {
      memberId: id,
      connection,
      joinedAt: already ? this.members.get(id).joinedAt : Date.now(),
      role: options.role ?? this.members.get(id)?.role ?? "member",
      muted: Boolean(options.muted ?? this.members.get(id)?.muted),
    });
    if (!already) this.emit("join", { room: this.name, memberId: id, size: this.size });
    return { joined: !already, size: this.size, memberId: id };
  }
  leave(memberId) {
    const id = String(memberId);
    const existed = this.members.delete(id);
    if (existed) this.emit("leave", { room: this.name, memberId: id, size: this.size });
    return existed;
  }
  setMuted(memberId, muted) {
    const member = this.members.get(String(memberId));
    if (!member) return false;
    member.muted = Boolean(muted);
    return true;
  }
  isMuted(memberId) {
    return Boolean(this.members.get(String(memberId))?.muted);
  }
  setRole(memberId, role) {
    const member = this.members.get(String(memberId));
    if (!member) return false;
    member.role = String(role);
    return true;
  }
  roleOf(memberId) {
    return this.members.get(String(memberId))?.role ?? null;
  }
  recordHistory(entry) {
    if (this.historyLimit <= 0) return null;
    const record = { ...entry, room: this.name, at: entry.at ?? Date.now(), sequence: this.messageCount };
    this.history.push(record);
    while (this.history.length > this.historyLimit) this.history.shift();
    return record;
  }
  recentHistory(limit = 20) {
    if (limit <= 0) return [];
    return this.history.slice(-limit).map((entry) => ({ ...entry }));
  }
  clearHistory() {
    const count = this.history.length;
    this.history = [];
    return count;
  }
  broadcast(data, options = {}) {
    const exclude = new Set((options.exclude ?? []).map(String));
    if (options.except) exclude.add(String(options.except));
    let delivered = 0;
    let skipped = 0;
    let failed = 0;
    const failures = [];
    for (const member of this.members.values()) {
      if (exclude.has(member.memberId)) {
        skipped += 1;
        continue;
      }
      if (!member.connection || typeof member.connection.send !== "function") {
        skipped += 1;
        continue;
      }
      if (member.connection.isOpen === false) {
        skipped += 1;
        continue;
      }
      try {
        if (options.json) member.connection.sendJson(data);
        else member.connection.send(data);
        delivered += 1;
      } catch (error) {
        failed += 1;
        failures.push({ memberId: member.memberId, error: error.message });
      }
    }
    this.messageCount += 1;
    if (options.recordHistory !== false) {
      this.recordHistory({
        from: options.from ?? null,
        data: typeof data === "string" ? data : undefined,
        json: options.json ? data : undefined,
        delivered,
      });
    }
    this.emit("broadcast", { room: this.name, delivered, skipped, failed });
    return { delivered, skipped, failed, failures, size: this.size };
  }
  broadcastJson(value, options = {}) {
    return this.broadcast(value, { ...options, json: true });
  }
  sendTo(memberId, data, options = {}) {
    const member = this.members.get(String(memberId));
    if (!member || !member.connection) return { delivered: 0, reason: "not-in-room" };
    try {
      if (options.json) member.connection.sendJson(data);
      else member.connection.send(data);
      return { delivered: 1, reason: "ok" };
    } catch (error) {
      return { delivered: 0, reason: error.message };
    }
  }
  snapshot() {
    return {
      name: this.name,
      size: this.size,
      maxMembers: this.maxMembers,
      topic: this.topic,
      members: this.memberIds(),
      messageCount: this.messageCount,
      historySize: this.history.length,
      createdAt: this.createdAt,
      metadata: { ...this.metadata },
    };
  }
}
export class RoomManager extends SimpleEmitter {
  constructor(options = {}) {
    super();
    this.rooms = new Map();
    this.presence = options.presence ?? new PresenceRegistry(options.presenceOptions ?? {});
    this.defaultHistoryLimit = options.historyLimit ?? 100;
    this.maxRooms = options.maxRooms ?? 10000;
    this.autoDeleteEmpty = options.autoDeleteEmpty !== false;
    this.memberRooms = new Map();
  }
  createRoom(name, options = {}) {
    const roomName = normalizeRoomName(name);
    if (this.rooms.has(roomName)) return this.rooms.get(roomName);
    if (this.rooms.size >= this.maxRooms) throw policyError("maximum number of rooms reached");
    const room = new Room(roomName, { historyLimit: this.defaultHistoryLimit, ...options });
    this.rooms.set(roomName, room);
    this.emit("room-created", { room: roomName });
    return room;
  }
  getRoom(name) {
    return this.rooms.get(normalizeRoomName(name)) ?? null;
  }
  hasRoom(name) {
    return this.rooms.has(normalizeRoomName(name));
  }
  deleteRoom(name) {
    const roomName = normalizeRoomName(name);
    const room = this.rooms.get(roomName);
    if (!room) return false;
    for (const memberId of room.memberIds()) {
      this.memberRooms.get(memberId)?.delete(roomName);
      this.presence.trackRoom(memberId, roomName, false);
    }
    this.rooms.delete(roomName);
    this.emit("room-deleted", { room: roomName });
    return true;
  }
  listRooms() {
    return [...this.rooms.values()].map((room) => room.snapshot()).sort((a, b) => a.name.localeCompare(b.name));
  }
  get roomCount() {
    return this.rooms.size;
  }
  join(roomName, memberId, connection = null, options = {}) {
    const room = options.create === false ? this.getRoom(roomName) : this.createRoom(roomName, options.roomOptions ?? {});
    if (!room) throw policyError(`room does not exist: ${roomName}`);
    const id = normalizeMemberId(memberId);
    if (!this.presence.has(id)) {
      this.presence.set(id, { connectionId: connection?.id ?? null, displayName: options.displayName });
    }
    const result = room.join(id, connection, options);
    if (!this.memberRooms.has(id)) this.memberRooms.set(id, new Set());
    this.memberRooms.get(id).add(room.name);
    this.presence.trackRoom(id, room.name, true);
    this.emit("join", { room: room.name, memberId: id, size: room.size });
    if (options.announce) {
      room.broadcastJson({ type: "presence", event: "join", room: room.name, memberId: id, size: room.size }, { except: id, recordHistory: false });
    }
    return { room, ...result };
  }
  leave(roomName, memberId, options = {}) {
    const room = this.getRoom(roomName);
    if (!room) return false;
    const id = String(memberId);
    const left = room.leave(id);
    if (left) {
      this.memberRooms.get(id)?.delete(room.name);
      this.presence.trackRoom(id, room.name, false);
      this.emit("leave", { room: room.name, memberId: id, size: room.size });
      if (options.announce && room.size > 0) {
        room.broadcastJson({ type: "presence", event: "leave", room: room.name, memberId: id, size: room.size }, { recordHistory: false });
      }
      if (this.autoDeleteEmpty && room.isEmpty) this.deleteRoom(room.name);
    }
    return left;
  }
  leaveAll(memberId, options = {}) {
    const id = String(memberId);
    const rooms = [...(this.memberRooms.get(id) ?? [])];
    for (const roomName of rooms) this.leave(roomName, id, options);
    this.memberRooms.delete(id);
    if (options.removePresence) this.presence.remove(id);
    return rooms;
  }
  roomsOf(memberId) {
    return [...(this.memberRooms.get(String(memberId)) ?? [])].sort();
  }
  membersOf(roomName) {
    const room = this.getRoom(roomName);
    return room ? room.memberIds() : [];
  }
  broadcast(roomName, data, options = {}) {
    const room = this.getRoom(roomName);
    if (!room) return { delivered: 0, skipped: 0, failed: 0, failures: [], size: 0, missing: true };
    if (options.from && room.isMuted(options.from)) {
      return { delivered: 0, skipped: room.size, failed: 0, failures: [], size: room.size, muted: true };
    }
    return room.broadcast(data, options);
  }
  broadcastJson(roomName, value, options = {}) {
    return this.broadcast(roomName, value, { ...options, json: true });
  }
  broadcastAll(data, options = {}) {
    let delivered = 0;
    let failed = 0;
    const perRoom = {};
    for (const room of this.rooms.values()) {
      const result = room.broadcast(data, options);
      perRoom[room.name] = result;
      delivered += result.delivered;
      failed += result.failed;
    }
    return { delivered, failed, rooms: perRoom };
  }
  directMessage(fromId, toId, data, options = {}) {
    for (const roomName of this.roomsOf(toId)) {
      const room = this.getRoom(roomName);
      if (room && room.has(toId)) {
        const result = room.sendTo(toId, options.json ? { type: "dm", from: fromId, data } : data, options);
        if (result.delivered > 0) return { ...result, viaRoom: roomName };
      }
    }
    return { delivered: 0, reason: "recipient-not-found" };
  }
  presenceInRoom(roomName) {
    return this.membersOf(roomName).map((id) => this.presence.get(id)).filter(Boolean);
  }
  prunePresence() {
    const expired = this.presence.prune();
    for (const memberId of expired) this.leaveAll(memberId);
    return expired;
  }
  snapshot() {
    return {
      roomCount: this.roomCount,
      rooms: this.listRooms(),
      presence: this.presence.snapshot(),
      memberRooms: Object.fromEntries([...this.memberRooms].map(([id, rooms]) => [id, [...rooms].sort()])),
    };
  }
  clear() {
    this.rooms.clear();
    this.memberRooms.clear();
    this.presence.clear();
    return this;
  }
}
export function createRoomManager(options = {}) {
  return new RoomManager(options);
}
