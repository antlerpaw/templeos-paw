export * from "./bytes.mjs";
export * from "./link.mjs";
export * from "./ip.mjs";
export * from "./icmp-udp.mjs";
export * from "./tcp.mjs";
export * from "./dns.mjs";
export * from "./http.mjs";
export * from "./websocket.mjs";
export * from "./host.mjs";

import { VirtualNetwork, createLan } from "./host.mjs";
import { HttpRouter } from "./http.mjs";
import { DnsServer } from "./dns.mjs";

export function createNetwork(options = {}) {
  return new VirtualNetwork(options);
}

export function pawHttpRouter() {
  return new HttpRouter();
}

export function pawDnsServer(options = {}) {
  return new DnsServer(options);
}

export { createLan };
