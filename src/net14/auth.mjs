import { createHash, createSign, createVerify } from 'node:crypto';
import { splitHeaderBody, parseHeaders, HeaderMap, foldHeader } from './mime.mjs';
import { isValidIpv4, isValidIpv6, domainOf } from './address.mjs';
export function ipv4ToInt(ip) {
  const parts = String(ip).split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) throw new SyntaxError('invalid IPv4: ' + ip);
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}
export function ipv6ToBigInt(ip) {
  let value = String(ip).trim().toLowerCase();
  if (value.includes('.')) {
    const idx = value.lastIndexOf(':');
    const v4 = value.slice(idx + 1);
    const n = ipv4ToInt(v4);
    const hi = ((n >>> 16) & 0xffff).toString(16);
    const lo = (n & 0xffff).toString(16);
    value = value.slice(0, idx + 1) + hi + ':' + lo;
  }
  const halves = value.split('::');
  let groups;
  if (halves.length === 2) {
    const left = halves[0] === '' ? [] : halves[0].split(':');
    const right = halves[1] === '' ? [] : halves[1].split(':');
    const missing = 8 - left.length - right.length;
    if (missing < 1) throw new SyntaxError('invalid IPv6: ' + ip);
    groups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    groups = value.split(':');
  }
  if (groups.length !== 8) throw new SyntaxError('invalid IPv6: ' + ip);
  let result = 0n;
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) throw new SyntaxError('invalid IPv6 group: ' + group);
    result = (result << 16n) + BigInt(parseInt(group, 16));
  }
  return result;
}
export function ipInCidr(ip, cidr) {
  const [network, prefixText] = String(cidr).split('/');
  const isV6 = String(ip).includes(':');
  const networkIsV6 = String(network).includes(':');
  if (isV6 !== networkIsV6) return false;
  if (!isV6) {
    const prefix = prefixText === undefined ? 32 : Number(prefixText);
    if (prefix < 0 || prefix > 32) throw new SyntaxError('invalid IPv4 prefix');
    if (prefix === 0) return true;
    const mask = (0xffffffff << (32 - prefix)) >>> 0;
    return (ipv4ToInt(ip) & mask) === (ipv4ToInt(network) & mask);
  }
  const prefix = prefixText === undefined ? 128 : Number(prefixText);
  if (prefix < 0 || prefix > 128) throw new SyntaxError('invalid IPv6 prefix');
  if (prefix === 0) return true;
  const shift = BigInt(128 - prefix);
  return (ipv6ToBigInt(ip) >> shift) === (ipv6ToBigInt(network) >> shift);
}
export function parseSpfRecord(record) {
  const text = String(record || '').trim();
  if (!/^v=spf1(\s|$)/i.test(text)) throw new SyntaxError('not an SPF record');
  const terms = text.slice(6).trim().split(/\s+/).filter(Boolean);
  const mechanisms = [];
  const modifiers = {};
  for (const term of terms) {
    const modifierMatch = /^([a-z][a-z0-9_-]*)=(.*)$/i.exec(term);
    if (modifierMatch && !/^[+\-~?]/.test(term)) {
      modifiers[modifierMatch[1].toLowerCase()] = modifierMatch[2];
      continue;
    }
    let qualifier = '+';
    let rest = term;
    if (/^[+\-~?]/.test(rest)) {
      qualifier = rest[0];
      rest = rest.slice(1);
    }
    const colon = rest.indexOf(':');
    const slash = rest.indexOf('/');
    let name;
    let value = null;
    let cidr = null;
    let cidr6 = null;
    if (colon >= 0) {
      name = rest.slice(0, colon).toLowerCase();
      const after = rest.slice(colon + 1);
      const parts = after.split('/');
      value = parts[0];
      if (parts[1] !== undefined) cidr = Number(parts[1]);
      if (parts[2] !== undefined) cidr6 = Number(parts[2]);
    } else if (slash >= 0) {
      name = rest.slice(0, slash).toLowerCase();
      const parts = rest.slice(slash + 1).split('/');
      cidr = Number(parts[0]);
      if (parts[1] !== undefined) cidr6 = Number(parts[1]);
    } else {
      name = rest.toLowerCase();
    }
    mechanisms.push({ qualifier, name, value, cidr, cidr6, raw: term });
  }
  return { version: 'spf1', mechanisms, modifiers, raw: text };
}
const QUALIFIER_RESULTS = { '+': 'pass', '-': 'fail', '~': 'softfail', '?': 'neutral' };
export function expandSpfMacros(text, context) {
  return String(text).replace(/%\{([slodiphv])([0-9]*)(r?)([.\-+,/_=]*)\}/gi, (whole, letter, digits, reverse, delimiters) => {
    const sender = context.sender || '';
    const local = sender.includes('@') ? sender.split('@')[0] : sender;
    const senderDomain = sender.includes('@') ? sender.split('@').pop() : context.domain || '';
    const values = {
      s: sender, l: local, o: senderDomain, d: context.domain || senderDomain,
      i: context.ip || '', p: context.ptrDomain || 'unknown', h: context.helo || '', v: String(context.ip || '').includes(':') ? 'ip6' : 'in-addr',
    };
    let value = values[letter.toLowerCase()] || '';
    const delims = delimiters || '.';
    let parts = value.split(new RegExp('[' + delims.replace(/[.\-]/g, '\\$&') + ']'));
    if (reverse) parts = parts.reverse();
    const count = digits ? Number(digits) : 0;
    if (count > 0 && parts.length > count) parts = parts.slice(parts.length - count);
    return parts.join('.');
  }).replace(/%%/g, '%').replace(/%_/g, ' ').replace(/%-/g, '%20');
}
export function evaluateSpf(options) {
  const { ip, domain, sender, helo, dns = {}, depth = 0 } = options;
  let record = options.record;
  if (record === undefined && dns.txt) {
    const records = dns.txt(domain) || [];
    record = records.find((r) => /^v=spf1(\s|$)/i.test(r));
  }
  if (!record) return { result: 'none', domain, explanation: 'no SPF record for ' + domain };
  if (depth > 10) return { result: 'permerror', domain, explanation: 'too many SPF lookups' };
  let parsed;
  try {
    parsed = typeof record === 'string' ? parseSpfRecord(record) : record;
  } catch (error) {
    return { result: 'permerror', domain, explanation: error.message };
  }
  const context = { ip, domain, sender: sender || 'postmaster@' + domain, helo };
  let lookups = 0;
  for (const mech of parsed.mechanisms) {
    let matched = false;
    try {
      switch (mech.name) {
        case 'all':
          matched = true;
          break;
        case 'ip4': {
          if (!isValidIpv4(mech.value)) return { result: 'permerror', domain, explanation: 'bad ip4 mechanism' };
          const cidr = mech.value + '/' + (mech.cidr ?? 32);
          matched = !String(ip).includes(':') && ipInCidr(ip, cidr);
          break;
        }
        case 'ip6': {
          if (!isValidIpv6(mech.value)) return { result: 'permerror', domain, explanation: 'bad ip6 mechanism' };
          const cidr = mech.value + '/' + (mech.cidr ?? 128);
          matched = String(ip).includes(':') && ipInCidr(ip, cidr);
          break;
        }
        case 'a': {
          lookups++;
          const target = expandSpfMacros(mech.value || domain, context);
          const addresses = dns.a ? dns.a(target) || [] : [];
          matched = addresses.some((addr) => {
            const prefix = String(addr).includes(':') ? (mech.cidr6 ?? mech.cidr ?? 128) : (mech.cidr ?? 32);
            return ipInCidr(ip, addr + '/' + prefix);
          });
          break;
        }
        case 'mx': {
          lookups++;
          const target = expandSpfMacros(mech.value || domain, context);
          const hosts = dns.mx ? dns.mx(target) || [] : [];
          matched = hosts.some((host) => {
            const hostname = typeof host === 'string' ? host : host.exchange;
            const addresses = dns.a ? dns.a(hostname) || [] : [];
            return addresses.some((addr) => {
              const prefix = String(addr).includes(':') ? (mech.cidr6 ?? mech.cidr ?? 128) : (mech.cidr ?? 32);
              return ipInCidr(ip, addr + '/' + prefix);
            });
          });
          break;
        }
        case 'include': {
          lookups++;
          const target = expandSpfMacros(mech.value || '', context);
          const inner = evaluateSpf({ ip, domain: target, sender, helo, dns, depth: depth + 1 });
          if (inner.result === 'pass') matched = true;
          else if (inner.result === 'none' || inner.result === 'permerror') {
            return { result: 'permerror', domain, explanation: 'include ' + target + ' gave ' + inner.result };
          } else if (inner.result === 'temperror') {
            return { result: 'temperror', domain, explanation: 'include ' + target + ' temperror' };
          }
          break;
        }
        case 'exists': {
          lookups++;
          const target = expandSpfMacros(mech.value || '', context);
          const addresses = dns.a ? dns.a(target) || [] : [];
          matched = addresses.length > 0;
          break;
        }
        case 'ptr': {
          lookups++;
          const names = dns.ptr ? dns.ptr(ip) || [] : [];
          const target = (mech.value || domain).toLowerCase();
          matched = names.some((name) => {
            const lower = String(name).toLowerCase().replace(/\.$/, '');
            return lower === target || lower.endsWith('.' + target);
          });
          break;
        }
        default:
          return { result: 'permerror', domain, explanation: 'unknown mechanism ' + mech.name };
      }
    } catch (error) {
      return { result: 'permerror', domain, explanation: error.message };
    }
    if (lookups > 10) return { result: 'permerror', domain, explanation: 'SPF lookup limit exceeded' };
    if (matched) {
      return {
        result: QUALIFIER_RESULTS[mech.qualifier],
        domain,
        matchedMechanism: mech.raw,
        explanation: 'matched ' + mech.raw,
      };
    }
  }
  if (parsed.modifiers.redirect) {
    const target = expandSpfMacros(parsed.modifiers.redirect, context);
    const inner = evaluateSpf({ ip, domain: target, sender, helo, dns, depth: depth + 1 });
    return { ...inner, redirectedFrom: domain };
  }
  return { result: 'neutral', domain, explanation: 'no mechanism matched' };
}
export function parseTagList(text) {
  const tags = {};
  const order = [];
  for (const segment of String(text || '').split(';')) {
    const trimmed = segment.trim();
    if (trimmed === '') continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim().toLowerCase();
    const value = trimmed.slice(eq + 1).trim().replace(/\s+/g, ' ');
    tags[key] = value;
    order.push(key);
  }
  return { tags, order };
}
export function formatTagList(tags, order) {
  const keys = order || Object.keys(tags);
  return keys.filter((k) => tags[k] !== undefined).map((k) => k + '=' + tags[k]).join('; ');
}
export function canonicalizeHeaderSimple(name, value) {
  return name + ':' + value;
}
export function canonicalizeHeaderRelaxed(name, value) {
  const cleanValue = String(value).replace(/\r\n[ \t]+/g, ' ').replace(/[ \t]+/g, ' ').trim();
  return name.toLowerCase().trim() + ':' + cleanValue;
}
export function canonicalizeBodySimple(body) {
  let text = String(body).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  text = text.replace(/\n+$/, '\n');
  if (text === '') text = '\n';
  if (!text.endsWith('\n')) text += '\n';
  return text.replace(/\n/g, '\r\n');
}
export function canonicalizeBodyRelaxed(body) {
  const lines = String(body).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const cleaned = lines.map((line) => line.replace(/[ \t]+/g, ' ').replace(/[ \t]+$/, ''));
  while (cleaned.length && cleaned[cleaned.length - 1] === '') cleaned.pop();
  return cleaned.join('\r\n') + '\r\n';
}
export function canonicalizeBody(body, mode) {
  return mode === 'relaxed' ? canonicalizeBodyRelaxed(body) : canonicalizeBodySimple(body);
}
export function canonicalizeHeader(name, value, mode) {
  return mode === 'relaxed' ? canonicalizeHeaderRelaxed(name, value) : canonicalizeHeaderSimple(name, value);
}
export function dkimBodyHash(body, mode = 'relaxed', algorithm = 'rsa-sha256') {
  const hashName = algorithm.endsWith('sha1') ? 'sha1' : 'sha256';
  return createHash(hashName).update(canonicalizeBody(body, mode), 'utf8').digest('base64');
}
export function parseDkimSignature(value) {
  const { tags } = parseTagList(value);
  const canon = (tags.c || 'simple/simple').split('/');
  return {
    version: tags.v || '1',
    algorithm: (tags.a || 'rsa-sha256').toLowerCase(),
    domain: (tags.d || '').toLowerCase(),
    selector: tags.s || '',
    headers: (tags.h || '').split(':').map((h) => h.trim().toLowerCase()).filter(Boolean),
    bodyHash: (tags.bh || '').replace(/\s+/g, ''),
    signature: (tags.b || '').replace(/\s+/g, ''),
    canonicalization: { header: canon[0] || 'simple', body: canon[1] || 'simple' },
    identity: tags.i || null,
    timestamp: tags.t ? Number(tags.t) : null,
    expires: tags.x ? Number(tags.x) : null,
    bodyLength: tags.l !== undefined ? Number(tags.l) : null,
    queryMethod: tags.q || 'dns/txt',
    tags,
  };
}
function selectHeadersForSigning(headers, names) {
  const used = new Set();
  const selected = [];
  for (const name of names) {
    for (let i = headers.length - 1; i >= 0; i--) {
      if (used.has(i)) continue;
      if (headers[i].name.toLowerCase() === name.toLowerCase()) {
        used.add(i);
        selected.push(headers[i]);
        break;
      }
    }
  }
  return selected;
}
export function buildDkimSigningInput(rawMessage, signatureHeaderValue, signedHeaderNames, headerMode) {
  const { headerText } = splitHeaderBody(rawMessage);
  const headers = parseHeaders(headerText).filter((h) => h.name.toLowerCase() !== 'dkim-signature');
  const selected = selectHeadersForSigning(headers, signedHeaderNames);
  let input = '';
  for (const header of selected) {
    input += canonicalizeHeader(header.name, header.value, headerMode) + '\r\n';
  }
  const sigValue = signatureHeaderValue.replace(/b=[^;]*/, 'b=');
  input += canonicalizeHeader('DKIM-Signature', sigValue, headerMode);
  return input;
}
export function signDkim(rawMessage, options) {
  const {
    domain, selector, privateKey,
    headers: signedHeaders = ['From', 'To', 'Subject', 'Date', 'Message-ID', 'MIME-Version', 'Content-Type'],
    algorithm = 'rsa-sha256',
    canonicalization = 'relaxed/relaxed',
    identity, timestamp = Math.floor(Date.now() / 1000),
  } = options;
  const [headerMode, bodyMode] = canonicalization.split('/');
  const { body } = splitHeaderBody(rawMessage);
  const bh = dkimBodyHash(body, bodyMode, algorithm);
  const tags = {
    v: '1', a: algorithm, c: canonicalization, d: domain, s: selector,
    t: String(timestamp), h: signedHeaders.join(':'),
    bh, b: '',
  };
  if (identity) tags.i = identity;
  const order = ['v', 'a', 'c', 'd', 's', 't', 'i', 'h', 'bh', 'b'];
  const sigValue = formatTagList(tags, order);
  const signingInput = buildDkimSigningInput(rawMessage, sigValue, signedHeaders, headerMode);
  let signature;
  if (algorithm.startsWith('ed25519')) {
    const signer = createSign('sha256');
    signer.update(signingInput, 'utf8');
    signature = signer.sign(privateKey, 'base64');
  } else {
    const hashName = algorithm.endsWith('sha1') ? 'RSA-SHA1' : 'RSA-SHA256';
    const signer = createSign(hashName);
    signer.update(signingInput, 'utf8');
    signature = signer.sign(privateKey, 'base64');
  }
  tags.b = signature;
  const finalValue = formatTagList(tags, order);
  const headerLine = foldHeader('DKIM-Signature', finalValue);
  return headerLine + '\r\n' + rawMessage;
}
export function parseDkimKeyRecord(record) {
  const { tags } = parseTagList(record);
  return {
    version: tags.v || 'DKIM1',
    keyType: (tags.k || 'rsa').toLowerCase(),
    publicKey: (tags.p || '').replace(/\s+/g, ''),
    flags: tags.t ? tags.t.split(':') : [],
    service: tags.s || '*',
    hashAlgorithms: tags.h ? tags.h.split(':') : null,
    tags,
  };
}
export function publicKeyFromDkimRecord(record, keyType = 'rsa') {
  const parsed = typeof record === 'string' ? parseDkimKeyRecord(record) : record;
  if (!parsed.publicKey) return null;
  const label = keyType === 'ed25519' || parsed.keyType === 'ed25519' ? 'PUBLIC KEY' : 'PUBLIC KEY';
  const wrapped = parsed.publicKey.match(/.{1,64}/g).join('\n');
  return '-----BEGIN ' + label + '-----\n' + wrapped + '\n-----END ' + label + '-----\n';
}
export function verifyDkim(rawMessage, options = {}) {
  const { headerText, body } = splitHeaderBody(rawMessage);
  const headers = parseHeaders(headerText);
  const map = new HeaderMap(headers);
  const signatures = map.getAll('DKIM-Signature');
  if (signatures.length === 0) return { result: 'none', valid: false, explanation: 'no DKIM signature' };
  const results = [];
  for (const sigText of signatures) {
    const sig = parseDkimSignature(sigText);
    const entry = { domain: sig.domain, selector: sig.selector, algorithm: sig.algorithm, valid: false, result: 'fail' };
    if (!sig.headers.includes('from')) {
      entry.explanation = 'From header not signed';
      results.push(entry);
      continue;
    }
    if (sig.expires && Math.floor(Date.now() / 1000) > sig.expires) {
      entry.explanation = 'signature expired';
      results.push(entry);
      continue;
    }
    let bodyForHash = body;
    if (sig.bodyLength !== null) {
      bodyForHash = canonicalizeBody(body, sig.canonicalization.body).slice(0, sig.bodyLength);
      const hashName = sig.algorithm.endsWith('sha1') ? 'sha1' : 'sha256';
      entry.bodyHashOk = createHash(hashName).update(bodyForHash, 'utf8').digest('base64') === sig.bodyHash;
    } else {
      entry.bodyHashOk = dkimBodyHash(body, sig.canonicalization.body, sig.algorithm) === sig.bodyHash;
    }
    if (!entry.bodyHashOk) {
      entry.explanation = 'body hash mismatch';
      results.push(entry);
      continue;
    }
    let publicKey = options.publicKey || null;
    if (!publicKey && options.dns) {
      const name = sig.selector + '._domainkey.' + sig.domain;
      const records = options.dns.txt ? options.dns.txt(name) || [] : [];
      const record = records.find((r) => /p=/.test(r));
      if (record) publicKey = publicKeyFromDkimRecord(record);
    }
    if (!publicKey) {
      entry.result = 'temperror';
      entry.explanation = 'no public key available';
      results.push(entry);
      continue;
    }
    const signingInput = buildDkimSigningInput(rawMessage, sigText.replace(/\s+/g, ' '), sig.headers, sig.canonicalization.header);
    try {
      let ok;
      if (sig.algorithm.startsWith('ed25519')) {
        const verifier = createVerify('sha256');
        verifier.update(signingInput, 'utf8');
        ok = verifier.verify(publicKey, sig.signature, 'base64');
      } else {
        const hashName = sig.algorithm.endsWith('sha1') ? 'RSA-SHA1' : 'RSA-SHA256';
        const verifier = createVerify(hashName);
        verifier.update(signingInput, 'utf8');
        ok = verifier.verify(publicKey, sig.signature, 'base64');
      }
      entry.valid = ok;
      entry.result = ok ? 'pass' : 'fail';
      entry.explanation = ok ? 'signature verified' : 'signature verification failed';
    } catch (error) {
      entry.explanation = error.message;
    }
    results.push(entry);
  }
  const passing = results.find((r) => r.valid);
  return {
    result: passing ? 'pass' : results[0].result,
    valid: Boolean(passing),
    domain: passing ? passing.domain : results[0].domain,
    signatures: results,
    explanation: passing ? 'DKIM pass for ' + passing.domain : results[0].explanation,
  };
}
export function organizationalDomain(domain) {
  const labels = String(domain || '').toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const twoLevelSuffixes = ['co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'co.nz', 'co.jp', 'com.br', 'co.za', 'com.pl'];
  const lastTwo = labels.slice(-2).join('.');
  if (twoLevelSuffixes.includes(lastTwo)) return labels.slice(-3).join('.');
  return lastTwo;
}
export function domainsAligned(authDomain, fromDomain, mode = 'relaxed') {
  if (!authDomain || !fromDomain) return false;
  const a = authDomain.toLowerCase();
  const f = fromDomain.toLowerCase();
  if (mode === 'strict') return a === f;
  return organizationalDomain(a) === organizationalDomain(f);
}
export function parseDmarcRecord(record) {
  const text = String(record || '').trim();
  if (!/^v=DMARC1(\s|;|$)/i.test(text)) throw new SyntaxError('not a DMARC record');
  const { tags } = parseTagList(text);
  return {
    version: 'DMARC1',
    policy: (tags.p || 'none').toLowerCase(),
    subdomainPolicy: tags.sp ? tags.sp.toLowerCase() : null,
    percentage: tags.pct !== undefined ? Number(tags.pct) : 100,
    dkimAlignment: (tags.adkim || 'r').toLowerCase() === 's' ? 'strict' : 'relaxed',
    spfAlignment: (tags.aspf || 'r').toLowerCase() === 's' ? 'strict' : 'relaxed',
    rua: tags.rua ? tags.rua.split(',').map((s) => s.trim()) : [],
    ruf: tags.ruf ? tags.ruf.split(',').map((s) => s.trim()) : [],
    failureOptions: tags.fo || '0',
    reportFormat: tags.rf || 'afrf',
    reportInterval: tags.ri ? Number(tags.ri) : 86400,
    tags,
  };
}
export function evaluateDmarc(options) {
  const { fromDomain, spf, dkim, dns } = options;
  let record = options.record;
  let policyDomain = fromDomain;
  if (record === undefined && dns && dns.txt) {
    let candidate = fromDomain;
    while (candidate && candidate.includes('.')) {
      const records = dns.txt('_dmarc.' + candidate) || [];
      const found = records.find((r) => /^v=DMARC1/i.test(r));
      if (found) { record = found; policyDomain = candidate; break; }
      const org = organizationalDomain(candidate);
      if (candidate === org) break;
      candidate = org;
    }
  }
  if (!record) return { result: 'none', disposition: 'none', fromDomain, explanation: 'no DMARC record' };
  const parsed = typeof record === 'string' ? parseDmarcRecord(record) : record;
  const spfAligned = spf && spf.result === 'pass' && domainsAligned(spf.domain, fromDomain, parsed.spfAlignment);
  const dkimList = Array.isArray(dkim) ? dkim : dkim ? [dkim] : [];
  const dkimAligned = dkimList.some((entry) => {
    if (entry.signatures) return entry.signatures.some((s) => s.valid && domainsAligned(s.domain, fromDomain, parsed.dkimAlignment));
    return (entry.valid || entry.result === 'pass') && domainsAligned(entry.domain, fromDomain, parsed.dkimAlignment);
  });
  const pass = Boolean(spfAligned || dkimAligned);
  const isSubdomain = policyDomain !== fromDomain;
  const policy = isSubdomain && parsed.subdomainPolicy ? parsed.subdomainPolicy : parsed.policy;
  let disposition = 'none';
  if (!pass) {
    const roll = options.random !== undefined ? options.random : Math.random() * 100;
    disposition = roll < parsed.percentage ? policy : 'none';
  }
  return {
    result: pass ? 'pass' : 'fail',
    disposition,
    policy,
    policyDomain,
    fromDomain,
    spfAligned: Boolean(spfAligned),
    dkimAligned: Boolean(dkimAligned),
    percentage: parsed.percentage,
    explanation: pass
      ? 'aligned via ' + (spfAligned ? 'SPF' : 'DKIM')
      : 'neither SPF nor DKIM aligned; policy=' + policy,
  };
}
export function formatAuthResults({ authservId, spf, dkim, dmarc }) {
  const parts = [authservId];
  if (spf) parts.push('spf=' + spf.result + (spf.domain ? ' smtp.mailfrom=' + spf.domain : ''));
  const dkimList = Array.isArray(dkim) ? dkim : dkim ? [dkim] : [];
  for (const entry of dkimList) {
    parts.push('dkim=' + entry.result + (entry.domain ? ' header.d=' + entry.domain : ''));
  }
  if (dmarc) parts.push('dmarc=' + dmarc.result + (dmarc.fromDomain ? ' header.from=' + dmarc.fromDomain : ''));
  return parts.join('; ');
}
export function parseAuthResults(value) {
  const segments = String(value || '').split(';').map((s) => s.trim()).filter(Boolean);
  const result = { authservId: segments.shift() || null, methods: [] };
  for (const segment of segments) {
    const match = /^([a-z]+)=([a-z]+)\s*(.*)$/i.exec(segment);
    if (!match) continue;
    const props = {};
    for (const prop of match[3].split(/\s+/).filter(Boolean)) {
      const eq = prop.indexOf('=');
      if (eq > 0) props[prop.slice(0, eq)] = prop.slice(eq + 1);
    }
    result.methods.push({ method: match[1].toLowerCase(), result: match[2].toLowerCase(), props });
  }
  return result;
}
export function authenticateMessage({ raw, ip, mailFrom, helo, dns, dkimPublicKey }) {
  const { headerText } = splitHeaderBody(raw);
  const map = new HeaderMap(parseHeaders(headerText));
  const fromHeader = map.get('From') || '';
  const fromMatch = /@([A-Za-z0-9.-]+)/.exec(fromHeader);
  const fromDomain = fromMatch ? fromMatch[1].toLowerCase() : null;
  const spfDomain = mailFrom ? domainOf(mailFrom) : helo;
  const spf = evaluateSpf({ ip, domain: spfDomain, sender: mailFrom || 'postmaster@' + helo, helo, dns });
  const dkim = verifyDkim(raw, { dns, publicKey: dkimPublicKey });
  const dmarc = fromDomain ? evaluateDmarc({ fromDomain, spf, dkim, dns }) : { result: 'none', disposition: 'none' };
  return { spf, dkim, dmarc, fromDomain };
}
