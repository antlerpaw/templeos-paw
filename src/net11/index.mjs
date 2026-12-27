export * from "./constants.mjs";
export * from "./utf8.mjs";
export * from "./frame.mjs";
export * from "./security.mjs";
export * from "./deflate.mjs";
export * from "./handshake.mjs";
export * from "./connection.mjs";
export * from "./rooms.mjs";
export * from "./protocol.mjs";
export * from "./server-client.mjs";
import { verifyRfcExamples } from "./frame.mjs";
import { verifyHandshakeExample } from "./handshake.mjs";
import { runUtf8SelfCheck } from "./utf8.mjs";
import { connectPair } from "./server-client.mjs";
export const NET11_VERSION = "run18-websocket2-1.0.0";
export function net11SelfCheck() {
  const checks = [];
  const frame = verifyRfcExamples();
  checks.push({ name: "rfc6455-frame-examples", ok: frame.ok, detail: frame.failures });
  checks.push({ name: "rfc6455-accept-example", ok: verifyHandshakeExample(), detail: [] });
  const utf8 = runUtf8SelfCheck();
  checks.push({ name: "utf8-vectors", ok: utf8.ok, detail: utf8.failures });
  let echoOk = false;
  let echoDetail = "";
  try {
    const { server, client, serverConnection } = connectPair(
      { protocols: ["chat"] },
      { protocols: ["chat"] },
      { origin: "http://localhost" },
    );
    const received = [];
    serverConnection.on("message", (event) => received.push(event.text));
    client.sendText("sata andagi");
    echoOk = received.length === 1 && received[0] === "sata andagi";
    client.close(1000, "done");
    server.close();
  } catch (error) {
    echoDetail = error.message;
  }
  checks.push({ name: "in-memory-echo", ok: echoOk, detail: echoDetail ? [echoDetail] : [] });
  return {
    version: NET11_VERSION,
    ok: checks.every((check) => check.ok),
    checks,
  };
}
export function describeNet11() {
  return {
    version: NET11_VERSION,
    features: [
      "rfc6455-handshake",
      "frame-codec",
      "fragmentation",
      "masking",
      "ping-pong",
      "close-codes",
      "permessage-deflate-lite",
      "subprotocols",
      "in-memory-server-client",
      "rooms-broadcast-presence",
      "backpressure",
      "reconnect-backoff",
      "utf8-validation",
      "origin-policy",
      "rate-limiting",
      "topic-pubsub",
      "envelope-rpc",
    ],
  };
}
