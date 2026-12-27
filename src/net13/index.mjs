export * from './constants.mjs';
export * from './names.mjs';
export * from './wire.mjs';
export * from './records.mjs';
export * from './message.mjs';
export * from './cache.mjs';
export * from './zone.mjs';
export * from './dnssec.mjs';
export * from './transport.mjs';
export * from './server.mjs';
export * from './resolver.mjs';
export * from './client.mjs';
export * from './presentation.mjs';
import { AuthoritativeServer } from './server.mjs';
import { RecursiveResolver } from './resolver.mjs';
import { Zone } from './zone.mjs';
export function makeExampleZone(origin = 'example.') {
  const zone = new Zone(origin, { defaultTtl: 3600 });
  zone.addMany([
    {
      name: origin, type: 'SOA', ttl: 3600,
      rdata: {
        mname: `ns1.${origin}`, rname: `hostmaster.${origin}`,
        serial: 2026122701, refresh: 7200, retry: 3600, expire: 1209600, minimum: 300,
      },
    },
    { name: origin, type: 'NS', rdata: { target: `ns1.${origin}` } },
    { name: origin, type: 'NS', rdata: { target: `ns2.${origin}` } },
    { name: origin, type: 'A', rdata: { address: '192.0.2.1' } },
    { name: origin, type: 'AAAA', rdata: { address: '2001:db8::1' } },
    { name: origin, type: 'MX', rdata: { preference: 10, exchange: `mail.${origin}` } },
    { name: origin, type: 'TXT', rdata: { strings: ['v=spf1 -all'] } },
    { name: `www.${origin}`, type: 'CNAME', rdata: { target: origin } },
    { name: `mail.${origin}`, type: 'A', rdata: { address: '192.0.2.25' } },
    { name: `ns1.${origin}`, type: 'A', rdata: { address: '192.0.2.53' } },
    { name: `ns2.${origin}`, type: 'A', rdata: { address: '192.0.2.54' } },
  ]);
  return zone;
}
export function makeSimulatedInternet() {
  const root = new Zone('.', { defaultTtl: 518400 });
  root.addMany([
    {
      name: '.', type: 'SOA',
      rdata: {
        mname: 'a.root-servers.net.', rname: 'nstld.verisign-grs.com.',
        serial: 2026122701, refresh: 1800, retry: 900, expire: 604800, minimum: 86400,
      },
    },
    { name: '.', type: 'NS', rdata: { target: 'a.root-servers.net.' } },
    { name: 'example.', type: 'NS', rdata: { target: 'ns1.example.' } },
    { name: 'ns1.example.', type: 'A', rdata: { address: '192.0.2.53' } },
  ]);
  const example = makeExampleZone('example.');
  const rootServer = new AuthoritativeServer();
  rootServer.addZone(root);
  const exampleServer = new AuthoritativeServer();
  exampleServer.addZone(example);
  const resolver = new RecursiveResolver();
  resolver.registerAuthoritative('.', rootServer);
  resolver.registerAuthoritative('example.', exampleServer);
  return { root, example, rootServer, exampleServer, resolver };
}
export const NET13_VERSION = 'dns2-1.0.0';
