export * from "./varint.mjs";
export * from "./bytes.mjs";
export * from "./frames.mjs";
export * from "./packets.mjs";
export * from "./streams.mjs";
export * from "./flow.mjs";
export * from "./loss.mjs";
export * from "./congestion.mjs";
export * from "./handshake.mjs";
export * from "./migration.mjs";
export * from "./sim.mjs";
export * from "./datagram.mjs";
export * from "./connection.mjs";
import { establishConnection } from "./connection.mjs";
import { DeterministicNetwork, LinkProfile } from "./sim.mjs";
export const NET3_MODULE = Object.freeze({
  name: "net3",
  protocol: "QUIC-like",
  version: "0.1.0",
  features: Object.freeze([
    "varint", "long-short-headers", "frames", "connection-ids", "handshake",
    "streams", "flow-control", "loss-detection", "congestion-control",
    "packet-number-spaces", "retransmission", "migration", "network-sim",
    "zero-rtt", "datagrams",
  ]),
});
export function net3SelfCheck() {
  const { client, server } = establishConnection({ now: 0 });
  const stream = client.openStream();
  client.writeStream(stream.id, new TextEncoder().encode("sata andagi"), true);
  const packets = client.flush(100);
  for (const packet of packets) server.receive(packet, { from: client.localAddress, now: 110 });
  const received = new TextDecoder().decode(server.readStream(stream.id));
  return {
    ok: client.isConnected && server.isConnected && received === "sata andagi",
    clientState: client.state,
    serverState: server.state,
    received,
    module: NET3_MODULE.name,
  };
}
export function createSimulatedLink(options = {}) {
  return new DeterministicNetwork({
    seed: options.seed === undefined ? 42 : options.seed,
    profile: options.profile || new LinkProfile(options),
  });
}
