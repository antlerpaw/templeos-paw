export * from './util.mjs';
export * from './events.mjs';
export * from './state.mjs';
export * from './server.mjs';
export * from './e2ee.mjs';
export * from './federation.mjs';
export * from './client.mjs';
import { Homeserver } from './server.mjs';
import { FederationNetwork } from './federation.mjs';
import { MatrixClientLite } from './client.mjs';
import { VirtualClock } from './util.mjs';
export const NET16_VERSION = 'net16-1.0.0';
export const NET16_EDUCATIONAL = true;
export function createWorld({ serverNames = ['a.local', 'b.local'], seed = 1234 } = {}) {
  const clock = new VirtualClock();
  const network = new FederationNetwork({ clock, seed });
  const servers = {};
  for (const [i, name] of serverNames.entries()) {
    const server = new Homeserver({ serverName: name, clock, seed: seed + i * 1000 });
    network.addServer(server);
    servers[name] = server;
  }
  const makeClient = (serverName) => new MatrixClientLite({
    server: servers[serverName], network, clock, seed: seed + Object.keys(servers).length,
  });
  return { clock, network, servers, makeClient, version: NET16_VERSION };
}
export function demoScenario() {
  const world = createWorld({ serverNames: ['sakura.local', 'umi.local'] });
  const alice = world.makeClient('sakura.local');
  const bob = world.makeClient('umi.local');
  alice.register('alice', 'alice-pass');
  bob.register('bob', 'bob-pass');
  const { roomId } = alice.createRoom({ name: 'sata andagi club', preset: 'public_chat' });
  bob.joinRoom(roomId);
  alice.sendText(roomId, 'hello from sakura');
  bob.syncOnce();
  bob.sendText(roomId, 'hello from umi');
  alice.syncOnce();
  return { world, alice, bob, roomId,
    aliceView: alice.renderRoom(roomId), bobView: bob.renderRoom(roomId) };
}
