import { VirtualClock } from "./clock.mjs";
export class BusError extends Error {
  constructor(name, message) {
    super(message);
    this.name = name;
    this.code = name;
  }
}
export function isValidBusName(name) {
  if (typeof name !== "string" || name.length === 0 || name.length > 255) return false;
  if (name.startsWith(":")) return /^:\d+\.\d+$/.test(name);
  const parts = name.split(".");
  if (parts.length < 2) return false;
  return parts.every((part) => /^[A-Za-z_][A-Za-z0-9_-]*$/.test(part));
}
export function isValidObjectPath(path) {
  if (typeof path !== "string" || path.length === 0) return false;
  if (path === "/") return true;
  if (!path.startsWith("/") || path.endsWith("/")) return false;
  return path.slice(1).split("/").every((part) => /^[A-Za-z0-9_]+$/.test(part));
}
export function isValidInterface(name) {
  if (typeof name !== "string") return false;
  const parts = name.split(".");
  if (parts.length < 2) return false;
  return parts.every((part) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(part));
}
function cloneValue(value) {
  if (Array.isArray(value)) return value.map((item) => cloneValue(item));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = cloneValue(item);
    return out;
  }
  return value;
}
export class MessageBus {
  #clock;
  #connections = new Map();
  #names = new Map();
  #objects = new Map();
  #matchRules = new Map();
  #nextConnection = 1;
  #nextMatchId = 1;
  #serial = 0;
  #journal;
  #queue = [];
  constructor(clock, options = {}) {
    if (!(clock instanceof VirtualClock)) throw new BusError("org.paw.Bus.Error.InvalidArgs", "needs a VirtualClock");
    this.#clock = clock;
    this.#journal = options.journal ?? null;
    this.#registerDaemonObject();
  }
  #registerDaemonObject() {
    const daemon = this.connect({ label: "bus-daemon" });
    this.requestName(daemon, "org.freedesktop.DBus");
    this.exportObject(daemon, "/org/freedesktop/DBus", {
      "org.freedesktop.DBus": {
        methods: {
          ListNames: () => [this.listNames()],
          NameHasOwner: (name) => [this.nameHasOwner(name)],
          GetNameOwner: (name) => [this.getNameOwner(name)],
          Hello: () => [daemon],
        },
        signals: ["NameOwnerChanged", "NameAcquired", "NameLost"],
        properties: { Features: ["paw-bus"], Interfaces: ["org.freedesktop.DBus"] },
      },
    });
    this.daemonConnection = daemon;
  }
  connect(options = {}) {
    const id = `:1.${this.#nextConnection++}`;
    const connection = {
      id,
      label: options.label ?? id,
      pid: options.pid ?? null,
      uid: options.uid ?? null,
      names: new Set(),
      objects: new Set(),
      connectedAt: this.#clock.now(),
      signalHandlers: [],
    };
    this.#connections.set(id, connection);
    return id;
  }
  disconnect(connectionId) {
    const connection = this.#connection(connectionId);
    for (const name of [...connection.names]) this.releaseName(connectionId, name);
    for (const key of [...connection.objects]) this.#objects.delete(key);
    for (const [matchId, rule] of [...this.#matchRules.entries()]) {
      if (rule.connectionId === connectionId) this.#matchRules.delete(matchId);
    }
    this.#connections.delete(connectionId);
    return true;
  }
  #connection(connectionId) {
    const connection = this.#connections.get(connectionId);
    if (!connection) {
      throw new BusError("org.freedesktop.DBus.Error.Disconnected", `no such connection: ${connectionId}`);
    }
    return connection;
  }
  listConnections() {
    return [...this.#connections.values()].map((connection) => ({
      id: connection.id,
      label: connection.label,
      pid: connection.pid,
      uid: connection.uid,
      names: [...connection.names],
      objects: [...connection.objects],
      connectedAt: connection.connectedAt,
    }));
  }
  requestName(connectionId, name, options = {}) {
    const connection = this.#connection(connectionId);
    if (!isValidBusName(name) || name.startsWith(":")) {
      throw new BusError("org.freedesktop.DBus.Error.InvalidArgs", `bad bus name: ${name}`);
    }
    const existing = this.#names.get(name);
    if (existing && existing.owner !== connectionId) {
      if (options.replaceExisting && existing.allowReplacement) {
        const oldOwner = existing.owner;
        this.#connections.get(oldOwner)?.names.delete(name);
        existing.owner = connectionId;
        existing.queue = existing.queue.filter((id) => id !== connectionId);
        connection.names.add(name);
        this.#emitNameOwnerChanged(name, oldOwner, connectionId);
        return { name, owner: connectionId, replaced: oldOwner };
      }
      if (options.doNotQueue) {
        return { name, owner: existing.owner, queued: false };
      }
      if (!existing.queue.includes(connectionId)) existing.queue.push(connectionId);
      return { name, owner: existing.owner, queued: true, position: existing.queue.indexOf(connectionId) + 1 };
    }
    this.#names.set(name, {
      name,
      owner: connectionId,
      queue: [],
      allowReplacement: options.allowReplacement ?? false,
    });
    connection.names.add(name);
    this.#emitNameOwnerChanged(name, "", connectionId);
    return { name, owner: connectionId, queued: false };
  }
  releaseName(connectionId, name) {
    const connection = this.#connection(connectionId);
    const record = this.#names.get(name);
    if (!record) return false;
    if (record.owner !== connectionId) {
      record.queue = record.queue.filter((id) => id !== connectionId);
      return false;
    }
    connection.names.delete(name);
    const next = record.queue.shift() ?? null;
    if (next && this.#connections.has(next)) {
      record.owner = next;
      this.#connections.get(next).names.add(name);
      this.#emitNameOwnerChanged(name, connectionId, next);
    } else {
      this.#names.delete(name);
      this.#emitNameOwnerChanged(name, connectionId, "");
    }
    return true;
  }
  nameHasOwner(name) {
    return this.#names.has(name);
  }
  getNameOwner(name) {
    const record = this.#names.get(name);
    if (!record) {
      throw new BusError("org.freedesktop.DBus.Error.NameHasNoOwner", `name has no owner: ${name}`);
    }
    return record.owner;
  }
  listNames() {
    return [...this.#names.keys()].sort();
  }
  listQueuedOwners(name) {
    const record = this.#names.get(name);
    return record ? [...record.queue] : [];
  }
  #emitNameOwnerChanged(name, oldOwner, newOwner) {
    this.#dispatchSignal({
      sender: "org.freedesktop.DBus",
      path: "/org/freedesktop/DBus",
      interface: "org.freedesktop.DBus",
      member: "NameOwnerChanged",
      args: [name, oldOwner, newOwner],
    });
  }
  exportObject(connectionId, path, interfaces) {
    const connection = this.#connection(connectionId);
    if (!isValidObjectPath(path)) {
      throw new BusError("org.freedesktop.DBus.Error.InvalidArgs", `bad object path: ${path}`);
    }
    const normalized = {};
    for (const [interfaceName, spec] of Object.entries(interfaces ?? {})) {
      if (!isValidInterface(interfaceName)) {
        throw new BusError("org.freedesktop.DBus.Error.InvalidArgs", `bad interface: ${interfaceName}`);
      }
      normalized[interfaceName] = {
        methods: { ...(spec.methods ?? {}) },
        signals: [...(spec.signals ?? [])],
        properties: { ...(spec.properties ?? {}) },
      };
      for (const [method, handler] of Object.entries(normalized[interfaceName].methods)) {
        if (typeof handler !== "function") {
          throw new BusError("org.freedesktop.DBus.Error.InvalidArgs", `method ${method} is not a function`);
        }
      }
    }
    const key = `${connectionId}\n${path}`;
    this.#objects.set(key, { connectionId, path, interfaces: normalized });
    connection.objects.add(key);
    return path;
  }
  unexportObject(connectionId, path) {
    const connection = this.#connection(connectionId);
    const key = `${connectionId}\n${path}`;
    connection.objects.delete(key);
    return this.#objects.delete(key);
  }
  #findObject(destination, path) {
    let ownerId = destination;
    if (!destination.startsWith(":")) ownerId = this.getNameOwner(destination);
    const object = this.#objects.get(`${ownerId}\n${path}`);
    if (!object) {
      throw new BusError("org.freedesktop.DBus.Error.UnknownObject", `no object ${path} at ${destination}`);
    }
    return object;
  }
  call(connectionId, message = {}) {
    this.#connection(connectionId);
    const { destination, path, interface: iface, member, args = [] } = message;
    if (!destination || !path || !iface || !member) {
      throw new BusError("org.freedesktop.DBus.Error.InvalidArgs", "call needs destination, path, interface, member");
    }
    if (iface === "org.freedesktop.DBus.Properties") {
      return this.#propertiesCall(destination, path, member, args);
    }
    if (iface === "org.freedesktop.DBus.Introspectable" && member === "Introspect") {
      return [this.introspect(destination, path)];
    }
    if (iface === "org.freedesktop.DBus.Peer" && member === "Ping") return [];
    const object = this.#findObject(destination, path);
    const spec = object.interfaces[iface];
    if (!spec) {
      throw new BusError("org.freedesktop.DBus.Error.UnknownInterface", `no interface ${iface} on ${path}`);
    }
    const handler = spec.methods[member];
    if (!handler) {
      throw new BusError("org.freedesktop.DBus.Error.UnknownMethod", `no method ${member} on ${iface}`);
    }
    const serial = ++this.#serial;
    const context = {
      sender: connectionId,
      destination,
      path,
      interface: iface,
      member,
      serial,
      bus: this,
      clock: this.#clock,
    };
    let result;
    try {
      result = handler(...cloneValue(args), context);
    } catch (error) {
      if (error instanceof BusError) throw error;
      throw new BusError("org.freedesktop.DBus.Error.Failed", String(error?.message ?? error));
    }
    const reply = Array.isArray(result) ? result : result === undefined ? [] : [result];
    this.#queue.push({ serial, type: "method_return", sender: destination, destination: connectionId, args: cloneValue(reply) });
    return cloneValue(reply);
  }
  #propertiesCall(destination, path, member, args) {
    const object = this.#findObject(destination, path);
    if (member === "Get") {
      const [iface, property] = args;
      const spec = object.interfaces[iface];
      if (!spec || !(property in spec.properties)) {
        throw new BusError("org.freedesktop.DBus.Error.UnknownProperty", `no property ${property}`);
      }
      return [cloneValue(spec.properties[property])];
    }
    if (member === "GetAll") {
      const [iface] = args;
      const spec = object.interfaces[iface];
      if (!spec) throw new BusError("org.freedesktop.DBus.Error.UnknownInterface", `no interface ${iface}`);
      return [cloneValue(spec.properties)];
    }
    if (member === "Set") {
      const [iface, property, value] = args;
      const spec = object.interfaces[iface];
      if (!spec) throw new BusError("org.freedesktop.DBus.Error.UnknownInterface", `no interface ${iface}`);
      const oldValue = spec.properties[property];
      spec.properties[property] = cloneValue(value);
      this.emitSignal(object.connectionId, {
        path,
        interface: "org.freedesktop.DBus.Properties",
        member: "PropertiesChanged",
        args: [iface, { [property]: cloneValue(value) }, []],
      });
      return [oldValue];
    }
    throw new BusError("org.freedesktop.DBus.Error.UnknownMethod", `no method ${member}`);
  }
  introspect(destination, path) {
    const object = this.#findObject(destination, path);
    const lines = [`<node name="${path}">`];
    for (const [iface, spec] of Object.entries(object.interfaces)) {
      lines.push(`  <interface name="${iface}">`);
      for (const method of Object.keys(spec.methods).sort()) {
        lines.push(`    <method name="${method}"/>`);
      }
      for (const signal of [...spec.signals].sort()) {
        lines.push(`    <signal name="${signal}"/>`);
      }
      for (const property of Object.keys(spec.properties).sort()) {
        lines.push(`    <property name="${property}" access="readwrite"/>`);
      }
      lines.push("  </interface>");
    }
    const children = new Set();
    for (const candidate of this.#objects.values()) {
      if (candidate.connectionId !== object.connectionId) continue;
      if (candidate.path.startsWith(`${path}/`)) {
        children.add(candidate.path.slice(path.length + 1).split("/")[0]);
      }
    }
    for (const child of [...children].sort()) lines.push(`  <node name="${child}"/>`);
    lines.push("</node>");
    return lines.join("\n");
  }
  addMatch(connectionId, ruleText, handler) {
    this.#connection(connectionId);
    if (typeof handler !== "function") {
      throw new BusError("org.freedesktop.DBus.Error.InvalidArgs", "match handler must be a function");
    }
    const rule = parseMatchRule(ruleText);
    const id = this.#nextMatchId++;
    this.#matchRules.set(id, { id, connectionId, rule, handler, delivered: 0 });
    return id;
  }
  removeMatch(connectionId, matchId) {
    const rule = this.#matchRules.get(matchId);
    if (!rule || rule.connectionId !== connectionId) return false;
    return this.#matchRules.delete(matchId);
  }
  listMatchRules() {
    return [...this.#matchRules.values()].map((entry) => ({
      id: entry.id,
      connectionId: entry.connectionId,
      rule: { ...entry.rule },
      delivered: entry.delivered,
    }));
  }
  emitSignal(connectionId, signal = {}) {
    const connection = this.#connection(connectionId);
    const sender = signal.sender ?? [...connection.names][0] ?? connectionId;
    return this.#dispatchSignal({ ...signal, sender });
  }
  #dispatchSignal(signal) {
    const message = {
      serial: ++this.#serial,
      type: "signal",
      sender: signal.sender,
      path: signal.path,
      interface: signal.interface,
      member: signal.member,
      args: cloneValue(signal.args ?? []),
      time: this.#clock.now(),
    };
    let delivered = 0;
    for (const entry of this.#matchRules.values()) {
      if (!matchRuleMatches(entry.rule, message)) continue;
      entry.delivered += 1;
      delivered += 1;
      entry.handler(cloneValue(message));
    }
    this.#queue.push(message);
    if (this.#queue.length > 1000) this.#queue.shift();
    if (this.#journal) {
      this.#journal.debug(`signal ${message.interface}.${message.member}`, { UNIT: "dbus.service" });
    }
    return { serial: message.serial, delivered };
  }
  recentMessages(limit = 50) {
    return cloneValue(this.#queue.slice(Math.max(0, this.#queue.length - limit)));
  }
  stats() {
    return {
      connections: this.#connections.size,
      names: this.#names.size,
      objects: this.#objects.size,
      matchRules: this.#matchRules.size,
      serial: this.#serial,
      queuedMessages: this.#queue.length,
    };
  }
}
export function parseMatchRule(text) {
  if (typeof text !== "string" || text.trim() === "") return { type: "signal" };
  const rule = {};
  for (const part of text.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) throw new BusError("org.freedesktop.DBus.Error.MatchRuleInvalid", `bad match part: ${trimmed}`);
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
    if (key.startsWith("arg")) {
      const index = Number(key.slice(3));
      if (!Number.isInteger(index) || index < 0) {
        throw new BusError("org.freedesktop.DBus.Error.MatchRuleInvalid", `bad arg key: ${key}`);
      }
      rule.args = rule.args ?? {};
      rule.args[index] = value;
    } else if (["type", "sender", "interface", "member", "path", "path_namespace", "destination"].includes(key)) {
      rule[key] = value;
    } else {
      throw new BusError("org.freedesktop.DBus.Error.MatchRuleInvalid", `unknown match key: ${key}`);
    }
  }
  return rule;
}
export function matchRuleMatches(rule, message) {
  if (rule.type && rule.type !== message.type) return false;
  if (rule.sender && rule.sender !== message.sender) return false;
  if (rule.interface && rule.interface !== message.interface) return false;
  if (rule.member && rule.member !== message.member) return false;
  if (rule.path && rule.path !== message.path) return false;
  if (rule.path_namespace) {
    const ns = rule.path_namespace;
    if (message.path !== ns && !message.path.startsWith(`${ns}/`)) return false;
  }
  if (rule.destination && rule.destination !== message.destination) return false;
  if (rule.args) {
    for (const [index, expected] of Object.entries(rule.args)) {
      if (String(message.args[Number(index)]) !== expected) return false;
    }
  }
  return true;
}
export class BusProxy {
  #bus;
  #connectionId;
  #destination;
  #path;
  #interface;
  constructor(bus, connectionId, destination, path, iface) {
    this.#bus = bus;
    this.#connectionId = connectionId;
    this.#destination = destination;
    this.#path = path;
    this.#interface = iface;
  }
  call(member, ...args) {
    return this.#bus.call(this.#connectionId, {
      destination: this.#destination,
      path: this.#path,
      interface: this.#interface,
      member,
      args,
    });
  }
  getProperty(property) {
    return this.#bus.call(this.#connectionId, {
      destination: this.#destination,
      path: this.#path,
      interface: "org.freedesktop.DBus.Properties",
      member: "Get",
      args: [this.#interface, property],
    })[0];
  }
  setProperty(property, value) {
    return this.#bus.call(this.#connectionId, {
      destination: this.#destination,
      path: this.#path,
      interface: "org.freedesktop.DBus.Properties",
      member: "Set",
      args: [this.#interface, property, value],
    });
  }
  getAllProperties() {
    return this.#bus.call(this.#connectionId, {
      destination: this.#destination,
      path: this.#path,
      interface: "org.freedesktop.DBus.Properties",
      member: "GetAll",
      args: [this.#interface],
    })[0];
  }
  onSignal(member, handler) {
    const rule = `type='signal',sender='${this.#destination}',interface='${this.#interface}',member='${member}',path='${this.#path}'`;
    const id = this.#bus.addMatch(this.#connectionId, rule, handler);
    return () => this.#bus.removeMatch(this.#connectionId, id);
  }
  introspect() {
    return this.#bus.introspect(this.#destination, this.#path);
  }
}
