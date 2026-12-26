import { IrcServer } from "./server.mjs";
import { IrcClient } from "./client.mjs";
import { casemap } from "./parser.mjs";
export class DeterministicClock {
  constructor(start = 1700000000000) {
    this.time = start;
    this.start = start;
  }
  now() {
    return this.time;
  }
  advance(ms) {
    this.time += ms;
    return this.time;
  }
  set(time) {
    this.time = time;
    return this.time;
  }
  elapsed() {
    return this.time - this.start;
  }
  iso() {
    return new Date(this.time).toISOString();
  }
}
export class SimulatedClient {
  constructor(network, client, connectionId) {
    this.network = network;
    this.client = client;
    this.connectionId = connectionId;
    this.inbox = [];
    this.rawInbox = [];
  }
  get nick() {
    return this.client.nick;
  }
  send(line) {
    return this.network.enqueueFromClient(this, line);
  }
  sendRaw(line) {
    return this.network.enqueueFromClient(this, line);
  }
  join(channel, key = null) {
    const before = this.client.outbox.length;
    this.client.join(channel, key);
    return this.network.flushClientOutbox(this, before);
  }
  part(channel, reason = "") {
    const before = this.client.outbox.length;
    this.client.part(channel, reason);
    return this.network.flushClientOutbox(this, before);
  }
  privmsg(target, text) {
    const before = this.client.outbox.length;
    this.client.privmsg(target, text);
    return this.network.flushClientOutbox(this, before);
  }
  notice(target, text) {
    const before = this.client.outbox.length;
    this.client.notice(target, text);
    return this.network.flushClientOutbox(this, before);
  }
  action(target, text) {
    const before = this.client.outbox.length;
    this.client.action(target, text);
    return this.network.flushClientOutbox(this, before);
  }
  topic(channel, topic = null) {
    const before = this.client.outbox.length;
    this.client.topic(channel, topic);
    return this.network.flushClientOutbox(this, before);
  }
  mode(target, modestring = null, args = []) {
    const before = this.client.outbox.length;
    this.client.mode(target, modestring, args);
    return this.network.flushClientOutbox(this, before);
  }
  kick(channel, nick, reason = "") {
    const before = this.client.outbox.length;
    this.client.kick(channel, nick, reason);
    return this.network.flushClientOutbox(this, before);
  }
  invite(nick, channel) {
    const before = this.client.outbox.length;
    this.client.invite(nick, channel);
    return this.network.flushClientOutbox(this, before);
  }
  whois(nick) {
    const before = this.client.outbox.length;
    this.client.whois(nick);
    return this.network.flushClientOutbox(this, before);
  }
  nickCommand(nick) {
    const before = this.client.outbox.length;
    this.client.nickCommand(nick);
    return this.network.flushClientOutbox(this, before);
  }
  away(message = null) {
    const before = this.client.outbox.length;
    this.client.away(message);
    return this.network.flushClientOutbox(this, before);
  }
  quit(reason = "bye") {
    const before = this.client.outbox.length;
    this.client.quit(reason);
    return this.network.flushClientOutbox(this, before);
  }
  command(line) {
    return this.network.enqueueFromClient(this, line);
  }
  linesContaining(text) {
    return this.rawInbox.filter((line) => line.includes(text));
  }
  hasLine(text) {
    return this.rawInbox.some((line) => line.includes(text));
  }
  clearInbox() {
    this.inbox.length = 0;
    this.rawInbox.length = 0;
  }
  snapshot() {
    return this.client.snapshot();
  }
}
export class IrcNetwork {
  constructor(options = {}) {
    this.clock = options.clock ?? new DeterministicClock(options.startTime);
    this.latencyTicks = options.latencyTicks ?? 0;
    this.tickMs = options.tickMs ?? 1000;
    this.server = new IrcServer({
      now: () => this.clock.now(),
      createdAt: this.clock.now(),
      ...(options.server ?? {}),
    });
    this.clients = new Map();
    this.byConnection = new Map();
    this.queue = [];
    this.tickCount = 0;
    this.sequence = 0;
    this.transcript = [];
    this.autoDeliver = options.autoDeliver ?? true;
  }
  createClient(nick, options = {}) {
    const client = new IrcClient({
      nick,
      username: options.username ?? nick.toLowerCase().replace(/[^a-z0-9]/g, ""),
      realname: options.realname ?? nick,
      password: options.password ?? null,
      now: () => this.clock.now(),
      autoCtcpReply: options.autoCtcpReply ?? true,
    });
    let simulated = null;
    const connection = this.server.connect((line) => {
      this.enqueueToClient(simulated, line);
    }, { host: options.host ?? `${nick.toLowerCase()}.local` });
    simulated = new SimulatedClient(this, client, connection.id);
    client.sendFn = null;
    this.clients.set(casemap(nick), simulated);
    this.byConnection.set(connection.id, simulated);
    if (options.caps) {
      simulated.command("CAP LS 302");
      simulated.command(`CAP REQ :${options.caps.join(" ")}`);
    }
    const before = client.outbox.length;
    client.register();
    this.flushClientOutbox(simulated, before);
    if (options.caps) {
      simulated.command("CAP END");
    }
    if (this.autoDeliver) {
      this.runUntilIdle();
    }
    if (options.channels) {
      for (const channel of options.channels) {
        simulated.join(channel);
      }
      if (this.autoDeliver) {
        this.runUntilIdle();
      }
    }
    return simulated;
  }
  getClient(nick) {
    return this.clients.get(casemap(nick)) ?? null;
  }
  flushClientOutbox(simulated, before) {
    const lines = simulated.client.outbox.slice(before);
    const queued = [];
    for (const line of lines) {
      queued.push(this.enqueueFromClient(simulated, line, true));
    }
    if (this.autoDeliver) {
      this.runUntilIdle();
    }
    return queued;
  }
  enqueueFromClient(simulated, line, alreadyInOutbox = false) {
    if (!alreadyInOutbox) {
      simulated.client.outbox.push(line);
    }
    const entry = {
      seq: this.sequence++,
      deliverAtTick: this.tickCount + this.latencyTicks,
      direction: "client-to-server",
      from: simulated.nick,
      connectionId: simulated.connectionId,
      line,
    };
    this.queue.push(entry);
    this.transcript.push({
      tick: this.tickCount,
      time: this.clock.now(),
      direction: entry.direction,
      from: entry.from,
      to: "server",
      line,
    });
    if (this.autoDeliver) {
      this.runUntilIdle();
    }
    return entry;
  }
  enqueueToClient(simulated, line) {
    if (!simulated) {
      return null;
    }
    const entry = {
      seq: this.sequence++,
      deliverAtTick: this.tickCount + this.latencyTicks,
      direction: "server-to-client",
      to: simulated.nick,
      connectionId: simulated.connectionId,
      line,
      simulated,
    };
    this.queue.push(entry);
    this.transcript.push({
      tick: this.tickCount,
      time: this.clock.now(),
      direction: entry.direction,
      from: "server",
      to: entry.to,
      line,
    });
    return entry;
  }
  deliverDue() {
    let delivered = 0;
    let progressed = true;
    while (progressed) {
      progressed = false;
      this.queue.sort((a, b) => a.deliverAtTick - b.deliverAtTick || a.seq - b.seq);
      const index = this.queue.findIndex((entry) => entry.deliverAtTick <= this.tickCount);
      if (index === -1) {
        break;
      }
      const [entry] = this.queue.splice(index, 1);
      delivered += 1;
      progressed = true;
      if (entry.direction === "client-to-server") {
        const connection = this.server.connections.get(entry.connectionId);
        if (connection) {
          const beforeOutbox = new Map();
          for (const sim of this.byConnection.values()) {
            beforeOutbox.set(sim.connectionId, sim.client.outbox.length);
          }
          this.server.receive(entry.connectionId, entry.line);
          for (const sim of this.byConnection.values()) {
            const before = beforeOutbox.get(sim.connectionId) ?? 0;
            const newLines = sim.client.outbox.slice(before);
            for (const line of newLines) {
              if (line.startsWith("PONG ") || line.startsWith("NOTICE ")) {
                this.enqueueFromClient(sim, line, true);
              }
            }
          }
        }
      } else {
        const simulated = entry.simulated ?? this.byConnection.get(entry.connectionId);
        if (simulated) {
          const before = simulated.client.outbox.length;
          simulated.rawInbox.push(entry.line);
          simulated.inbox.push(entry.line);
          simulated.client.receive(entry.line);
          const replies = simulated.client.outbox.slice(before);
          for (const reply of replies) {
            this.enqueueFromClient(simulated, reply, true);
          }
        }
      }
    }
    return delivered;
  }
  tick(count = 1) {
    let delivered = 0;
    for (let i = 0; i < count; i += 1) {
      this.tickCount += 1;
      this.clock.advance(this.tickMs);
      delivered += this.deliverDue();
    }
    return delivered;
  }
  runUntilIdle(maxTicks = 1000) {
    let delivered = this.deliverDue();
    let guard = 0;
    while (this.queue.length > 0 && guard < maxTicks) {
      delivered += this.tick(1);
      guard += 1;
    }
    return delivered;
  }
  advanceTime(ms) {
    this.clock.advance(ms);
    return this.clock.now();
  }
  disconnect(nick, reason = "disconnect") {
    const simulated = this.getClient(nick);
    if (!simulated) {
      return false;
    }
    const result = this.server.disconnect(simulated.connectionId, reason);
    if (this.autoDeliver) {
      this.runUntilIdle();
    }
    return result;
  }
  transcriptText() {
    return this.transcript
      .map((entry) => `[${entry.tick}] ${entry.from} -> ${entry.to}: ${entry.line}`)
      .join("\n");
  }
  transcriptFor(nick) {
    const key = casemap(nick);
    return this.transcript.filter(
      (entry) => casemap(entry.from) === key || casemap(entry.to) === key,
    );
  }
  snapshot() {
    return {
      tick: this.tickCount,
      time: this.clock.now(),
      queued: this.queue.length,
      server: this.server.snapshot(),
      clients: [...this.clients.values()]
        .map((simulated) => simulated.snapshot())
        .sort((a, b) => a.nick.localeCompare(b.nick)),
    };
  }
  deterministicFingerprint() {
    const snapshot = this.snapshot();
    delete snapshot.server.stats;
    return JSON.stringify(snapshot);
  }
}
export function createNetwork(options = {}) {
  return new IrcNetwork(options);
}
export function simulateScenario(steps, options = {}) {
  const network = new IrcNetwork(options);
  const actors = new Map();
  for (const step of steps) {
    if (step.action === "connect") {
      actors.set(step.nick, network.createClient(step.nick, step.options ?? {}));
    } else if (step.action === "tick") {
      network.tick(step.count ?? 1);
    } else if (step.action === "advance") {
      network.advanceTime(step.ms ?? 1000);
    } else {
      const actor = actors.get(step.nick);
      if (!actor) {
        throw new Error(`unknown actor in scenario: ${step.nick}`);
      }
      if (typeof actor[step.action] !== "function") {
        throw new Error(`unknown scenario action: ${step.action}`);
      }
      actor[step.action](...(step.args ?? []));
    }
    if (network.autoDeliver) {
      network.runUntilIdle();
    }
  }
  return { network, actors, snapshot: network.snapshot() };
}
