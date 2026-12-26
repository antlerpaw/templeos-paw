import { DnsError } from './errors.mjs';

export const DNS_TYPE = Object.freeze({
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
  SIG: 24,
  KEY: 25,
  AAAA: 28,
  LOC: 29,
  SRV: 33,
  NAPTR: 35,
  KX: 36,
  CERT: 37,
  DNAME: 39,
  OPT: 41,
  APL: 42,
  DS: 43,
  SSHFP: 44,
  IPSECKEY: 45,
  RRSIG: 46,
  NSEC: 47,
  DNSKEY: 48,
  NSEC3: 50,
  NSEC3PARAM: 51,
  TLSA: 52,
  SMIMEA: 53,
  HIP: 55,
  CDS: 59,
  CDNSKEY: 60,
  OPENPGPKEY: 61,
  CSYNC: 62,
  ZONEMD: 63,
  SVCB: 64,
  HTTPS: 65,
  SPF: 99,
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
  TA: 32768,
  DLV: 32769,
});

export const DNS_TYPE_NAME = Object.freeze(
  Object.fromEntries(Object.entries(DNS_TYPE).map(([name, value]) => [value, name])),
);

export const DNS_CLASS = Object.freeze({
  IN: 1,
  CS: 2,
  CH: 3,
  HS: 4,
  NONE: 254,
  ANY: 255,
});

export const DNS_CLASS_NAME = Object.freeze(
  Object.fromEntries(Object.entries(DNS_CLASS).map(([name, value]) => [value, name])),
);

export const DNS_OPCODE = Object.freeze({
  QUERY: 0,
  IQUERY: 1,
  STATUS: 2,
  NOTIFY: 4,
  UPDATE: 5,
});

export const DNS_OPCODE_NAME = Object.freeze(
  Object.fromEntries(Object.entries(DNS_OPCODE).map(([name, value]) => [value, name])),
);

export const DNS_RCODE = Object.freeze({
  NOERROR: 0,
  FORMERR: 1,
  SERVFAIL: 2,
  NXDOMAIN: 3,
  NOTIMP: 4,
  REFUSED: 5,
  YXDOMAIN: 6,
  YXRRSET: 7,
  NXRRSET: 8,
  NOTAUTH: 9,
  NOTZONE: 10,
  BADVERS: 16,
  BADSIG: 16,
  BADKEY: 17,
  BADTIME: 18,
  BADMODE: 19,
  BADNAME: 20,
  BADALG: 21,
  BADTRUNC: 22,
  BADCOOKIE: 23,
});

export const DNS_RCODE_NAME = Object.freeze({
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
  16: 'BADVERS',
  17: 'BADKEY',
  18: 'BADTIME',
  19: 'BADMODE',
  20: 'BADNAME',
  21: 'BADALG',
  22: 'BADTRUNC',
  23: 'BADCOOKIE',
});

export const DNS_FLAG = Object.freeze({
  QR: 0x8000,
  AA: 0x0400,
  TC: 0x0200,
  RD: 0x0100,
  RA: 0x0080,
  Z: 0x0040,
  AD: 0x0020,
  CD: 0x0010,
});

export const DNS_HEADER_SIZE = 12;
export const DNS_MAX_LABEL = 63;
export const DNS_MAX_NAME = 255;
export const DNS_MAX_UDP_PAYLOAD = 512;
export const DNS_POINTER_MASK = 0xc000;
export const DNS_MAX_POINTER_OFFSET = 0x3fff;
export const DNS_DEFAULT_TTL = 3600;
export const DNS_MAX_TTL = 0x7fffffff;

export function typeToNumber(type) {
  if (typeof type === 'number') {
    if (!Number.isInteger(type) || type < 0 || type > 0xffff) {
      throw new DnsError(`invalid DNS type number: ${type}`);
    }
    return type;
  }
  if (typeof type === 'string') {
    const upper = type.toUpperCase();
    if (Object.hasOwn(DNS_TYPE, upper)) {
      return DNS_TYPE[upper];
    }
    const generic = /^TYPE(\d+)$/.exec(upper);
    if (generic) {
      return typeToNumber(Number(generic[1]));
    }
  }
  throw new DnsError(`unknown DNS record type: ${type}`);
}

export function typeToName(type) {
  const number = typeToNumber(type);
  return DNS_TYPE_NAME[number] ?? `TYPE${number}`;
}

export function classToNumber(cls) {
  if (cls === undefined || cls === null) {
    return DNS_CLASS.IN;
  }
  if (typeof cls === 'number') {
    if (!Number.isInteger(cls) || cls < 0 || cls > 0xffff) {
      throw new DnsError(`invalid DNS class number: ${cls}`);
    }
    return cls;
  }
  if (typeof cls === 'string') {
    const upper = cls.toUpperCase();
    if (Object.hasOwn(DNS_CLASS, upper)) {
      return DNS_CLASS[upper];
    }
    const generic = /^CLASS(\d+)$/.exec(upper);
    if (generic) {
      return classToNumber(Number(generic[1]));
    }
  }
  throw new DnsError(`unknown DNS class: ${cls}`);
}

export function classToName(cls) {
  const number = classToNumber(cls);
  return DNS_CLASS_NAME[number] ?? `CLASS${number}`;
}

export function opcodeToNumber(opcode) {
  if (opcode === undefined || opcode === null) {
    return DNS_OPCODE.QUERY;
  }
  if (typeof opcode === 'number') {
    if (!Number.isInteger(opcode) || opcode < 0 || opcode > 15) {
      throw new DnsError(`invalid DNS opcode: ${opcode}`);
    }
    return opcode;
  }
  const upper = String(opcode).toUpperCase();
  if (Object.hasOwn(DNS_OPCODE, upper)) {
    return DNS_OPCODE[upper];
  }
  throw new DnsError(`unknown DNS opcode: ${opcode}`);
}

export function rcodeToNumber(rcode) {
  if (rcode === undefined || rcode === null) {
    return DNS_RCODE.NOERROR;
  }
  if (typeof rcode === 'number') {
    if (!Number.isInteger(rcode) || rcode < 0 || rcode > 0xfff) {
      throw new DnsError(`invalid DNS rcode: ${rcode}`);
    }
    return rcode;
  }
  const upper = String(rcode).toUpperCase();
  if (Object.hasOwn(DNS_RCODE, upper)) {
    return DNS_RCODE[upper];
  }
  throw new DnsError(`unknown DNS rcode: ${rcode}`);
}

export function rcodeToName(rcode) {
  const number = rcodeToNumber(rcode);
  return DNS_RCODE_NAME[number] ?? `RCODE${number}`;
}

export function isKnownType(type) {
  try {
    return Object.hasOwn(DNS_TYPE_NAME, typeToNumber(type));
  } catch {
    return false;
  }
}
