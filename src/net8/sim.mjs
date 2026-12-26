import { Broker } from "./broker.mjs";
import { MqttClient } from "./client.mjs";
import { SnGateway } from "./sn.mjs";
import { VirtualClock, createLoopbackPair, seededRandom } from "./transport.mjs";
import { payloadToText } from "./topic.mjs";
export function createSimulation(options = {}) {
  const clock = options.clock ?? new VirtualClock();
  const broker = new Broker({ clock, ...(options.broker ?? {}) });
  const clients = new Map();
  const transcript = [];
  const random = seededRandom(options.seed ?? 42);
  function transportFactoryFor(name, linkOptions = {}) {
    return () => {
      const faults = linkOptions.faults ? { ...linkOptions.faults, random } : null;
      const [clientEnd, serverEnd] = createLoopbackPair({ clock, latency: linkOptions.latency ?? options.latency ?? 0, faults, aName: name, bName: "broker" });
      broker.attach(serverEnd);
      transcript.push({ at: clock.now(), event: "transport-open", client: name });
      return clientEnd;
    };
  }
  function addClient(name, clientOptions = {}) {
    const { link, ...rest } = clientOptions;
    const received = [];
    const client = new MqttClient({
      clock,
      clientId: rest.clientId ?? name,
      transportFactory: transportFactoryFor(name, link ?? {}),
      onMessage: (message) => {
        received.push(message);
        transcript.push({ at: clock.now(), event: "message", client: name, topic: message.topic, text: payloadToText(message.payload), qos: message.qos, retain: message.retain });
        if (rest.onMessage) rest.onMessage(message);
      },
      ...rest,
    });
    client.received = received;
    clients.set(name, client);
    return client;
  }
  function addSnClient(name) {
    const gateway = new SnGateway({ broker, gatewayId: options.gatewayId ?? 1 });
    const [clientEnd, gatewayEnd] = createLoopbackPair({ clock, aName: name, bName: "sn-gateway" });
    gateway.attach(gatewayEnd);
    return { gateway, endpoint: clientEnd };
  }
  async function runScenario(steps) {
    const results = [];
    for (const step of steps) {
      if (step.advance !== undefined) {
        clock.advance(step.advance);
        broker.tick();
        results.push({ step: "advance", ms: step.advance, now: clock.now() });
      } else if (step.connect) {
        const client = clients.get(step.connect) ?? addClient(step.connect, step.options ?? {});
        results.push({ step: "connect", client: step.connect, info: await client.connect() });
      } else if (step.subscribe) {
        const client = clients.get(step.subscribe.client);
        results.push({ step: "subscribe", result: await client.subscribe(step.subscribe.filter, step.subscribe.options ?? {}) });
      } else if (step.publish) {
        const client = clients.get(step.publish.client);
        results.push({ step: "publish", result: await client.publish(step.publish.topic, step.publish.payload, step.publish.options ?? {}) });
      } else if (step.disconnect) {
        await clients.get(step.disconnect).disconnect(step.options ?? {});
        results.push({ step: "disconnect", client: step.disconnect });
      } else if (step.kill) {
        const client = clients.get(step.kill);
        if (client.endpoint && !client.endpoint.closed) client.endpoint.close("killed");
        results.push({ step: "kill", client: step.kill });
      } else if (step.tick) {
        results.push({ step: "tick", actions: broker.tick() });
      } else if (step.assert) {
        const value = step.assert({ broker, clients, clock, transcript });
        results.push({ step: "assert", ok: !!value });
        if (!value) throw new Error(`scenario assertion failed: ${step.name ?? "unnamed"}`);
      } else {
        throw new Error(`unknown scenario step: ${JSON.stringify(step)}`);
      }
      await flushMicrotasks();
    }
    return results;
  }
  return { clock, broker, clients, transcript, addClient, addSnClient, runScenario, transportFactoryFor };
}
export function flushMicrotasks(rounds = 5) {
  let chain = Promise.resolve();
  for (let i = 0; i < rounds; i++) chain = chain.then(() => undefined);
  return chain;
}
export async function advanceAndFlush(clock, broker, ms) {
  clock.advance(ms);
  if (broker) broker.tick();
  await flushMicrotasks();
}
export class ChaosLink {
  constructor(options = {}) {
    this.random = seededRandom(options.seed ?? 7);
    this.dropRate = options.dropRate ?? 0;
    this.duplicateRate = options.duplicateRate ?? 0;
    this.latency = options.latency ?? 0;
    this.fragmentSize = options.fragmentSize ?? 0;
  }
  faults() {
    return { dropRate: this.dropRate, duplicateNext: 0, fragmentSize: this.fragmentSize, random: this.random };
  }
}
export function summarizeTranscript(transcript) {
  const counts = {};
  for (const entry of transcript) counts[entry.event] = (counts[entry.event] ?? 0) + 1;
  return counts;
}
export async function benchmarkRoundTrip(options = {}) {
  const sim = createSimulation(options);
  const publisher = sim.addClient("bench-pub");
  const subscriber = sim.addClient("bench-sub");
  await subscriber.connect();
  await publisher.connect();
  await subscriber.subscribe("bench/topic", { qos: options.qos ?? 1 });
  const count = options.count ?? 100;
  for (let i = 0; i < count; i++) {
    await publisher.publish("bench/topic", `message-${i}`, { qos: options.qos ?? 1 });
  }
  await flushMicrotasks();
  return { sent: count, received: subscriber.received.length, broker: sim.broker.stats(), clockNow: sim.clock.now() };
}
