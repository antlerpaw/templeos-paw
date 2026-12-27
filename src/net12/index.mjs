export * from "./codes.mjs";
export * from "./errors.mjs";
export * from "./paths.mjs";
export * from "./text.mjs";
export * from "./glob.mjs";
export * from "./logger.mjs";
export * from "./rate.mjs";
export * from "./transport.mjs";
export * from "./vfs.mjs";
export * from "./parser.mjs";
export * from "./serializer.mjs";
export * from "./sync.mjs";
export * from "./server.mjs";
export * from "./client.mjs";
import { MemoryNetwork } from "./transport.mjs";
import { MemoryVfs } from "./vfs.mjs";
import { FtpServer } from "./server.mjs";
import { FtpClient } from "./client.mjs";
export async function createFtpPair(options = {}) {
  const network = options.network ?? new MemoryNetwork(options.networkOptions ?? {});
  const vfs = options.vfs ?? new MemoryVfs({ seed: options.seed, quotaBytes: options.quotaBytes });
  const server = new FtpServer({
    vfs,
    network,
    users: options.users,
    allowAnonymous: options.allowAnonymous,
    anonymousReadOnly: options.anonymousReadOnly,
    banner: options.banner,
    logLevel: options.logLevel,
    chunkSize: options.chunkSize,
    rateLimit: options.serverRateLimit,
  });
  server.attach(network, options.port ?? 21);
  const client = new FtpClient({
    network,
    port: options.port ?? 21,
    passive: options.passive,
    extendedPassive: options.extendedPassive,
    logLevel: options.logLevel,
    chunkSize: options.chunkSize,
    rateLimit: options.clientRateLimit,
    timeoutMs: options.timeoutMs,
  });
  await client.connect(network, options.port ?? 21);
  if (options.login !== false) {
    await client.login(options.user ?? "anonymous", options.password ?? "anonymous@");
  }
  return { network, vfs, server, client };
}
export const NET12_VERSION = "1.0.0";
export const NET12_RFC = "RFC959";
