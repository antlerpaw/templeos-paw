import { createHash } from 'node:crypto';
import { DNSSEC_ALGORITHMS, DNSSEC_DIGEST_TYPES, DnsFormatError } from './constants.mjs';
import { canonicalNameBytes, compareCanonicalNames, labelCount, normalizeName } from './names.mjs';
import { ByteWriter, base64ToBytes, bytesToHex, hexToBytes } from './wire.mjs';
import { encodeRdata, normalizeRecord, timestampToSerial } from './records.mjs';
export function computeKeyTag(dnskeyRdata) {
  const writer = new ByteWriter();
  encodeRdata(writer, 'DNSKEY', dnskeyRdata);
  const bytes = writer.finish();
  let accumulator = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    accumulator += i % 2 === 0 ? bytes[i] << 8 : bytes[i];
  }
  accumulator += (accumulator >> 16) & 0xffff;
  return accumulator & 0xffff;
}
export function digestForDs(ownerName, dnskeyRdata, digestType = 2) {
  const writer = new ByteWriter();
  encodeRdata(writer, 'DNSKEY', dnskeyRdata);
  const keyBytes = writer.finish();
  const nameBytes = canonicalNameBytes(ownerName);
  const input = Buffer.concat([Buffer.from(nameBytes), Buffer.from(keyBytes)]);
  const algorithm = { 1: 'sha1', 2: 'sha256', 4: 'sha384' }[digestType];
  if (!algorithm) throw new DnsFormatError(`unsupported DS digest type ${digestType}`);
  return createHash(algorithm).update(input).digest('hex');
}
export function makeDsRecord(ownerName, dnskeyRecord, digestType = 2, ttl = 3600) {
  const rdata = dnskeyRecord.rdata ?? dnskeyRecord;
  return {
    name: normalizeName(ownerName),
    type: 'DS',
    class: 'IN',
    ttl,
    rdata: {
      keyTag: computeKeyTag(rdata),
      algorithm: rdata.algorithm,
      digestType,
      digest: digestForDs(ownerName, rdata, digestType),
    },
  };
}
export function verifyDsMatchesDnskey(dsRecord, dnskeyRecord) {
  const ds = dsRecord.rdata;
  const key = dnskeyRecord.rdata;
  if (ds.algorithm !== key.algorithm) return { ok: false, reason: 'algorithm mismatch' };
  if (ds.keyTag !== computeKeyTag(key)) return { ok: false, reason: 'key tag mismatch' };
  const expected = digestForDs(dsRecord.name, key, ds.digestType);
  if (expected.toLowerCase() !== String(ds.digest).toLowerCase()) {
    return { ok: false, reason: 'digest mismatch' };
  }
  return { ok: true, reason: 'DS digest matches DNSKEY' };
}
export function canonicalRrsetBytes(records) {
  const normalized = records.map((record) => normalizeRecord(record));
  const encoded = normalized.map((record) => {
    const writer = new ByteWriter();
    writer.bytes(canonicalNameBytes(record.name));
    encodeRdata(writer, record.type, canonicalizedRdata(record));
    return writer.finish();
  });
  encoded.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return Buffer.concat(encoded.map((bytes) => Buffer.from(bytes)));
}
function canonicalizedRdata(record) {
  const rdata = { ...record.rdata };
  for (const field of ['target', 'exchange', 'mname', 'rname', 'nextDomain', 'signer']) {
    if (typeof rdata[field] === 'string') rdata[field] = rdata[field].toLowerCase();
  }
  return rdata;
}
export function rrsigSignedData(rrsigRecord, rrset) {
  const rdata = rrsigRecord.rdata;
  const writer = new ByteWriter();
  const { signature, ...unsigned } = rdata;
  void signature;
  encodeRdata(writer, 'RRSIG', { ...unsigned, signature: '' });
  const head = writer.finish();
  const body = canonicalRrsetBytes(rrset);
  return Buffer.concat([Buffer.from(head), body]);
}
export function validateRrsigStructure(rrsigRecord, options = {}) {
  const problems = [];
  const record = normalizeRecord(rrsigRecord);
  if (record.type !== 'RRSIG') problems.push('record is not RRSIG');
  const rdata = record.rdata;
  if (!(rdata.algorithm in DNSSEC_ALGORITHMS)) problems.push(`unknown algorithm ${rdata.algorithm}`);
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const inception = timestampToSerial(rdata.inception);
  const expiration = timestampToSerial(rdata.expiration);
  if (serialTimeDifference(expiration, inception) <= 0) problems.push('expiration not after inception');
  if (serialTimeDifference(now, inception) < 0) problems.push('signature not yet valid');
  if (serialTimeDifference(expiration, now) < 0) problems.push('signature expired');
  if (options.rrset && options.rrset.length > 0) {
    const owner = options.rrset[0].name;
    const expectedLabels = labelCount(owner) - (owner.startsWith('*.') ? 1 : 0);
    if (rdata.labels !== expectedLabels) {
      problems.push(`labels ${rdata.labels} != owner label count ${expectedLabels}`);
    }
    if (rdata.typeCovered !== options.rrset[0].type) problems.push('typeCovered mismatch');
    if (rdata.originalTtl !== options.rrset[0].ttl && !options.allowTtlMismatch) {
      problems.push('originalTtl differs from rrset ttl');
    }
  }
  if (!rdata.signature || base64ToBytes(rdata.signature).length === 0) {
    problems.push('empty signature');
  }
  return { ok: problems.length === 0, problems };
}
export function serialTimeDifference(a, b) {
  const diff = ((a >>> 0) - (b >>> 0)) >>> 0;
  if (diff === 0) return 0;
  return diff < 0x80000000 ? diff : diff - 0x100000000;
}
export function verifyRrsetLite(rrset, rrsigRecord, dnskeyRecord, options = {}) {
  const structure = validateRrsigStructure(rrsigRecord, { ...options, rrset });
  if (!structure.ok) return { status: 'bogus', problems: structure.problems };
  if (computeKeyTag(dnskeyRecord.rdata) !== rrsigRecord.rdata.keyTag) {
    return { status: 'bogus', problems: ['key tag does not match DNSKEY'] };
  }
  if (dnskeyRecord.rdata.algorithm !== rrsigRecord.rdata.algorithm) {
    return { status: 'bogus', problems: ['algorithm does not match DNSKEY'] };
  }
  if (normalizeName(dnskeyRecord.name).toLowerCase()
    !== normalizeName(rrsigRecord.rdata.signer).toLowerCase()) {
    return { status: 'bogus', problems: ['signer does not match DNSKEY owner'] };
  }
  if (options.verifySignature) {
    const signedData = rrsigSignedData(rrsigRecord, rrset);
    const ok = options.verifySignature({
      signedData,
      signature: base64ToBytes(rrsigRecord.rdata.signature),
      publicKey: base64ToBytes(dnskeyRecord.rdata.publicKey),
      algorithm: rrsigRecord.rdata.algorithm,
    });
    if (!ok) return { status: 'bogus', problems: ['cryptographic verification failed'] };
    return { status: 'secure', problems: [] };
  }
  return {
    status: 'structure-ok',
    problems: [],
    note: 'lite mode: structure, key tag, signer and validity window checked; no crypto verify callback supplied',
  };
}
export function nsecCovers(nsecRecord, name) {
  const owner = nsecRecord.name;
  const next = nsecRecord.rdata.nextDomain;
  const target = normalizeName(name);
  const afterOwner = compareCanonicalNames(target, owner) > 0;
  const wrap = compareCanonicalNames(next, owner) <= 0;
  if (wrap) return afterOwner || compareCanonicalNames(target, next) < 0;
  return afterOwner && compareCanonicalNames(target, next) < 0;
}
export function proveNxDomain(name, nsecRecords) {
  const covering = nsecRecords.find((record) => nsecCovers(record, name));
  const exact = nsecRecords.find(
    (record) => record.name.toLowerCase() === normalizeName(name).toLowerCase(),
  );
  if (exact) return { proven: false, reason: 'name exists according to NSEC', nsec: exact };
  if (covering) return { proven: true, reason: 'covering NSEC found', nsec: covering };
  return { proven: false, reason: 'no covering NSEC', nsec: null };
}
export function proveNodata(name, type, nsecRecords) {
  const exact = nsecRecords.find(
    (record) => record.name.toLowerCase() === normalizeName(name).toLowerCase(),
  );
  if (!exact) return { proven: false, reason: 'no NSEC at owner name' };
  const types = exact.rdata.types.map((item) => item.toUpperCase());
  if (types.includes(String(type).toUpperCase())) {
    return { proven: false, reason: 'type present in NSEC bitmap', nsec: exact };
  }
  if (types.includes('CNAME') && String(type).toUpperCase() !== 'CNAME') {
    return { proven: false, reason: 'CNAME present, chase required', nsec: exact };
  }
  return { proven: true, reason: 'type absent from NSEC bitmap', nsec: exact };
}
export function proveNoDs(name, nsecRecords) {
  const result = proveNodata(name, 'DS', nsecRecords);
  if (!result.proven) return result;
  const types = result.nsec.rdata.types.map((item) => item.toUpperCase());
  if (!types.includes('NS')) return { proven: false, reason: 'not a delegation point' };
  return { proven: true, reason: 'delegation without DS: insecure', nsec: result.nsec };
}
export class TrustAnchorStore {
  constructor() {
    this.anchors = new Map();
  }
  addDs(record) {
    const normalized = normalizeRecord(record);
    const key = normalized.name.toLowerCase();
    if (!this.anchors.has(key)) this.anchors.set(key, []);
    this.anchors.get(key).push(normalized);
    return normalized;
  }
  addDnskey(name, dnskeyRdata, digestType = 2) {
    return this.addDs(makeDsRecord(name, { rdata: dnskeyRdata }, digestType));
  }
  forName(name) {
    let current = normalizeName(name);
    for (;;) {
      const found = this.anchors.get(current.toLowerCase());
      if (found) return { zone: current, records: found };
      if (current === '.') return null;
      const labels = current.split('.').filter(Boolean);
      current = labels.length <= 1 ? '.' : `${labels.slice(1).join('.')}.`;
    }
  }
  validateChain(links) {
    const results = [];
    for (const link of links) {
      const { ds, dnskey } = link;
      results.push({ zone: ds.name, ...verifyDsMatchesDnskey(ds, dnskey) });
    }
    return { ok: results.every((result) => result.ok), links: results };
  }
}
export function algorithmName(code) {
  return DNSSEC_ALGORITHMS[code] ?? `ALG${code}`;
}
export function digestTypeName(code) {
  return DNSSEC_DIGEST_TYPES[code] ?? `DIGEST${code}`;
}
export function hashOwnerForNsec3(name, saltHex = '', iterations = 0) {
  let digest = createHash('sha1')
    .update(Buffer.concat([Buffer.from(canonicalNameBytes(name)), Buffer.from(hexToBytes(saltHex))]))
    .digest();
  for (let i = 0; i < iterations; i += 1) {
    digest = createHash('sha1')
      .update(Buffer.concat([digest, Buffer.from(hexToBytes(saltHex))]))
      .digest();
  }
  return bytesToHex(digest);
}
export function describeDnskey(record) {
  const rdata = record.rdata;
  return {
    owner: record.name,
    keyTag: computeKeyTag(rdata),
    algorithm: algorithmName(rdata.algorithm),
    role: rdata.secureEntryPoint || (rdata.flags & 1) ? 'KSK' : 'ZSK',
    zoneKey: Boolean(rdata.flags & 0x0100),
    revoked: Boolean(rdata.flags & 0x0080),
  };
}
