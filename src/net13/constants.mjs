export const TYPE_CODES = Object.freeze({
  A: 1,
  NS: 2,
  MD: 3,
  MF: 4,
  CNAME: 5,
  SOA: 6,
  MB: 7,
  MG: 8,
  MR: 9,
  NULL: 10,
  WKS: 11,
  PTR: 12,
  HINFO: 13,
  MINFO: 14,
  MX: 15,
  TXT: 16,
  RP: 17,
  AFSDB: 18,
  X25: 19,
  ISDN: 20,
  RT: 21,
  NSAP: 22,
  NSAP_PTR: 23,
  SIG: 24,
  KEY: 25,
  PX: 26,
  GPOS: 27,
  AAAA: 28,
  LOC: 29,
  NXT: 30,
  EID: 31,
  NIMLOC: 32,
  SRV: 33,
  ATMA: 34,
  NAPTR: 35,
  KX: 36,
  CERT: 37,
  A6: 38,
  DNAME: 39,
  SINK: 40,
  OPT: 41,
  APL: 42,
  DS: 43,
  SSHFP: 44,
  IPSECKEY: 45,
  RRSIG: 46,
  NSEC: 47,
  DNSKEY: 48,
  DHCID: 49,
  NSEC3: 50,
  NSEC3PARAM: 51,
  TLSA: 52,
  SMIMEA: 53,
  HIP: 55,
  NINFO: 56,
  RKEY: 57,
  TALINK: 58,
  CDS: 59,
  CSYNC: 62,
  OPENPGPKEY: 61,
  ZONEMD: 63,
  SVCB: 64,
  HTTPS: 65,
  DSYNC: 66,
  SPF: 99,
  UINFO: 100,
  UID: 101,
  GID: 102,
  UNSPEC: 103,
  NID: 104,
  L32: 105,
  L64: 106,
  LP: 107,
  EUI48: 108,
  EUI64: 109,
  TKEY: 249,
  TSIG: 250,
  IXFR: 251,
  AXFR: 252,
  MAILB: 253,
  MAILA: 254,
  ANY: 255,
  URI: 256,
  CAA: 257,
  AVC: 258,
  DOA: 259,
  AMTRELAY: 260,
  RESINFO: 261,
  WALLET: 262,
  CLA: 263,
  IPN: 264,
  TA: 32768,
  DLV: 32769,
});
export const CODE_TYPES = Object.freeze(Object.fromEntries(
  Object.entries(TYPE_CODES).map(([name, code]) => [code, name]),
));
export const CLASS_CODES = Object.freeze({
  IN: 1,
  CS: 2,
  CH: 3,
  HS: 4,
  NONE: 254,
  ANY: 255,
});
export const CODE_CLASSES = Object.freeze(Object.fromEntries(
  Object.entries(CLASS_CODES).map(([name, code]) => [code, name]),
));
export const RCODE_NAMES = Object.freeze({
  0: 'NOERROR',
  1: 'FORMERR',
  2: 'SERVFAIL',
  3: 'NXDOMAIN',
  4: 'NOTIMP',
  5: 'REFUSED',
  6: 'YXDOMAIN',
  7: 'YXRRSET',
  8: 'NXRRSET',
  9: 'NOTAUTH',
  10: 'NOTZONE',
  11: 'DSOTYPENI',
  16: 'BADVERS',
  17: 'BADKEY',
  18: 'BADTIME',
  19: 'BADMODE',
  20: 'BADNAME',
  21: 'BADALG',
  22: 'BADTRUNC',
  23: 'BADCOOKIE',
});
export const RCODE_CODES = Object.freeze(Object.fromEntries(
  Object.entries(RCODE_NAMES).map(([code, name]) => [name, Number(code)]),
));
export const OPCODE_NAMES = Object.freeze({
  0: 'QUERY',
  1: 'IQUERY',
  2: 'STATUS',
  4: 'NOTIFY',
  5: 'UPDATE',
  6: 'DNS_STATEFUL_OPERATIONS',
});
export const OPCODE_CODES = Object.freeze(Object.fromEntries(
  Object.entries(OPCODE_NAMES).map(([code, name]) => [name, Number(code)]),
));
export const EDNS_OPTION_CODES = Object.freeze({
  LLQ: 1,
  UL: 2,
  NSID: 3,
  DAU: 5,
  DHU: 6,
  N3U: 7,
  ECS: 8,
  EXPIRE: 9,
  COOKIE: 10,
  TCP_KEEPALIVE: 11,
  PADDING: 12,
  CHAIN: 13,
  KEY_TAG: 14,
  EXTENDED_ERROR: 15,
  CLIENT_TAG: 16,
  SERVER_TAG: 17,
  UMBRELLA: 20292,
  DEVICEID: 26946,
});
export const EDNS_CODE_OPTIONS = Object.freeze(Object.fromEntries(
  Object.entries(EDNS_OPTION_CODES).map(([name, code]) => [code, name]),
));
export const DNSSEC_ALGORITHMS = Object.freeze({
  1: 'RSAMD5',
  2: 'DH',
  3: 'DSA',
  5: 'RSASHA1',
  6: 'DSANSEC3SHA1',
  7: 'RSASHA1NSEC3SHA1',
  8: 'RSASHA256',
  10: 'RSASHA512',
  12: 'ECCGOST',
  13: 'ECDSAP256SHA256',
  14: 'ECDSAP384SHA384',
  15: 'ED25519',
  16: 'ED448',
  23: 'ECCGOST12',
  252: 'INDIRECT',
  253: 'PRIVATEDNS',
  254: 'PRIVATEOID',
});
export const DNSSEC_DIGEST_TYPES = Object.freeze({
  1: 'SHA1',
  2: 'SHA256',
  3: 'GOSTR3411',
  4: 'SHA384',
});
export const SVC_PARAM_KEYS = Object.freeze({
  mandatory: 0,
  alpn: 1,
  'no-default-alpn': 2,
  port: 3,
  ipv4hint: 4,
  ech: 5,
  ipv6hint: 6,
  dohpath: 7,
  ohttp: 8,
  'tls-supported-groups': 9,
});
export const SVC_KEY_NAMES = Object.freeze(Object.fromEntries(
  Object.entries(SVC_PARAM_KEYS).map(([name, code]) => [code, name]),
));
export const CAA_TAGS = Object.freeze([
  'issue',
  'issuewild',
  'iodef',
  'contactemail',
  'contactphone',
  'issuemail',
  'issuevmc',
  'validationmethods',
  'accounturi',
  'authmethod',
  'persist-until',
]);
export const ROOT_HINTS = Object.freeze([
  Object.freeze({ name: 'a.root-servers.net.', ipv4: '198.41.0.4', ipv6: '2001:503:ba3e::2:30' }),
  Object.freeze({ name: 'b.root-servers.net.', ipv4: '170.247.170.2', ipv6: '2801:1b8:10::b' }),
  Object.freeze({ name: 'c.root-servers.net.', ipv4: '192.33.4.12', ipv6: '2001:500:2::c' }),
  Object.freeze({ name: 'd.root-servers.net.', ipv4: '199.7.91.13', ipv6: '2001:500:2d::d' }),
  Object.freeze({ name: 'e.root-servers.net.', ipv4: '192.203.230.10', ipv6: '2001:500:a8::e' }),
  Object.freeze({ name: 'f.root-servers.net.', ipv4: '192.5.5.241', ipv6: '2001:500:2f::f' }),
  Object.freeze({ name: 'g.root-servers.net.', ipv4: '192.112.36.4', ipv6: '2001:500:12::d0d' }),
  Object.freeze({ name: 'h.root-servers.net.', ipv4: '198.97.190.53', ipv6: '2001:500:1::53' }),
  Object.freeze({ name: 'i.root-servers.net.', ipv4: '192.36.148.17', ipv6: '2001:7fe::53' }),
  Object.freeze({ name: 'j.root-servers.net.', ipv4: '192.58.128.30', ipv6: '2001:503:c27::2:30' }),
  Object.freeze({ name: 'k.root-servers.net.', ipv4: '193.0.14.129', ipv6: '2001:7fd::1' }),
  Object.freeze({ name: 'l.root-servers.net.', ipv4: '199.7.83.42', ipv6: '2001:500:9f::42' }),
  Object.freeze({ name: 'm.root-servers.net.', ipv4: '202.12.27.33', ipv6: '2001:dc3::35' }),
]);
export const DEFAULT_TTL = 3600;
export const DEFAULT_UDP_SIZE = 1232;
export const MAX_UDP_SIZE = 65535;
export const MIN_UDP_SIZE = 512;
export const MAX_NAME_WIRE = 255;
export const MAX_LABEL = 63;
export const MAX_MESSAGE = 65535;
export const HEADER_SIZE = 12;
export function typeCode(type) {
  if (typeof type === 'number') {
    if (!Number.isInteger(type) || type < 0 || type > 65535) {
      throw new RangeError(`invalid type code ${type}`);
    }
    return type;
  }
  const upper = String(type).toUpperCase();
  if (upper in TYPE_CODES) return TYPE_CODES[upper];
  const generic = /^TYPE(\d+)$/.exec(upper);
  if (generic) return typeCode(Number(generic[1]));
  throw new RangeError(`unknown record type ${type}`);
}
export function typeName(code) {
  if (typeof code === 'string') return code.toUpperCase();
  return CODE_TYPES[code] ?? `TYPE${code}`;
}
export function classCode(cls) {
  if (cls === undefined || cls === null) return CLASS_CODES.IN;
  if (typeof cls === 'number') {
    if (!Number.isInteger(cls) || cls < 0 || cls > 65535) {
      throw new RangeError(`invalid class code ${cls}`);
    }
    return cls;
  }
  const upper = String(cls).toUpperCase();
  if (upper in CLASS_CODES) return CLASS_CODES[upper];
  const generic = /^CLASS(\d+)$/.exec(upper);
  if (generic) return classCode(Number(generic[1]));
  throw new RangeError(`unknown class ${cls}`);
}
export function className(code) {
  if (typeof code === 'string') return code.toUpperCase();
  return CODE_CLASSES[code] ?? `CLASS${code}`;
}
export function rcodeName(code) {
  return RCODE_NAMES[code] ?? `RCODE${code}`;
}
export function rcodeCode(name) {
  if (typeof name === 'number') return name;
  const upper = String(name).toUpperCase();
  if (upper in RCODE_CODES) return RCODE_CODES[upper];
  throw new RangeError(`unknown rcode ${name}`);
}
export function opcodeName(code) {
  return OPCODE_NAMES[code] ?? `OPCODE${code}`;
}
export function opcodeCode(name) {
  if (name === undefined || name === null) return 0;
  if (typeof name === 'number') return name;
  const upper = String(name).toUpperCase();
  if (upper in OPCODE_CODES) return OPCODE_CODES[upper];
  throw new RangeError(`unknown opcode ${name}`);
}
export function isMetaType(type) {
  const code = typeCode(type);
  return code === TYPE_CODES.OPT || code === TYPE_CODES.TSIG || code === TYPE_CODES.TKEY;
}
export function isQType(type) {
  const code = typeCode(type);
  return code >= 249 && code <= 255;
}
export class DnsError extends Error {
  constructor(message, code = 'DNS_ERROR', details = undefined) {
    super(message);
    this.name = 'DnsError';
    this.code = code;
    this.details = details;
  }
}
export class DnsFormatError extends DnsError {
  constructor(message, details = undefined) {
    super(message, 'FORMERR', details);
    this.name = 'DnsFormatError';
  }
}
export class DnsServFailError extends DnsError {
  constructor(message, details = undefined) {
    super(message, 'SERVFAIL', details);
    this.name = 'DnsServFailError';
  }
}
export class DnsNxDomainError extends DnsError {
  constructor(message, details = undefined) {
    super(message, 'NXDOMAIN', details);
    this.name = 'DnsNxDomainError';
  }
}
export function assertUint(value, bits, field) {
  const max = 2 ** bits - 1;
  if (!Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${field} must be an integer in 0..${max}, got ${value}`);
  }
  return value;
}
export function clampUdpSize(size) {
  const n = Number(size ?? DEFAULT_UDP_SIZE);
  if (!Number.isFinite(n)) return DEFAULT_UDP_SIZE;
  return Math.max(MIN_UDP_SIZE, Math.min(MAX_UDP_SIZE, Math.floor(n)));
}
