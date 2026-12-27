const ATOM_SPECIALS = '()<>[]:;@\\,. "';
export function isAtomChar(ch) {
  if (typeof ch !== 'string' || ch.length !== 1) return false;
  const code = ch.codePointAt(0);
  if (code <= 32 || code === 127) return false;
  return !ATOM_SPECIALS.includes(ch);
}
export function isAtext(ch) {
  return isAtomChar(ch) || ch === '-' || ch === '_';
}
export function stripComments(input) {
  let out = '';
  let depth = 0;
  let inQuote = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (depth > 0) {
      if (ch === '\\') { i++; continue; }
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      continue;
    }
    if (inQuote) {
      out += ch;
      if (ch === '\\' && i + 1 < input.length) { out += input[++i]; continue; }
      if (ch === '"') inQuote = false;
      continue;
    }
    if (ch === '"') { inQuote = true; out += ch; continue; }
    if (ch === '(') { depth = 1; out += ' '; continue; }
    out += ch;
  }
  if (depth > 0) throw new SyntaxError('unterminated comment in address');
  if (inQuote) throw new SyntaxError('unterminated quoted string in address');
  return out;
}
export function splitTopLevel(input, separator = ',') {
  const parts = [];
  let current = '';
  let inQuote = false;
  let angle = 0;
  let bracket = 0;
  let paren = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuote) {
      current += ch;
      if (ch === '\\' && i + 1 < input.length) current += input[++i];
      else if (ch === '"') inQuote = false;
      continue;
    }
    if (ch === '"') { inQuote = true; current += ch; continue; }
    if (ch === '<') angle++;
    else if (ch === '>') angle = Math.max(0, angle - 1);
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === '(') paren++;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    if (ch === separator && angle === 0 && bracket === 0 && paren === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  if (inQuote) throw new SyntaxError('unterminated quoted string');
  parts.push(current);
  return parts;
}
export function unquoteString(value) {
  const trimmed = String(value).trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(.)/g, '$1');
  }
  return trimmed;
}
export function quoteString(value) {
  return '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}
export function needsQuoting(value) {
  if (value === '') return true;
  for (const ch of value) {
    if (!isAtomChar(ch) && ch !== '.') return true;
  }
  if (value.startsWith('.') || value.endsWith('.') || value.includes('..')) return true;
  return false;
}
export function isValidDomain(domain) {
  if (typeof domain !== 'string' || domain.length === 0 || domain.length > 253) return false;
  if (domain.startsWith('[') && domain.endsWith(']')) return isValidDomainLiteral(domain);
  if (domain.endsWith('.')) domain = domain.slice(0, -1);
  if (domain.length === 0) return false;
  const labels = domain.split('.');
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) return false;
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label)) return false;
  }
  return true;
}
export function isValidDomainLiteral(domain) {
  if (!domain.startsWith('[') || !domain.endsWith(']')) return false;
  const inner = domain.slice(1, -1);
  if (/^IPv6:/i.test(inner)) return isValidIpv6(inner.slice(5));
  return isValidIpv4(inner);
}
export function isValidIpv4(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return false;
    if (Number(part) > 255) return false;
  }
  return true;
}
export function isValidIpv6(ip) {
  let value = String(ip).trim();
  if (value === '') return false;
  if (value.includes('.')) {
    const idx = value.lastIndexOf(':');
    if (idx < 0) return false;
    const v4 = value.slice(idx + 1);
    if (!isValidIpv4(v4)) return false;
    value = value.slice(0, idx + 1) + '0:0';
  }
  const halves = value.split('::');
  if (halves.length > 2) return false;
  const countGroups = (text) => {
    if (text === '') return 0;
    const groups = text.split(':');
    for (const group of groups) {
      if (!/^[0-9A-Fa-f]{1,4}$/.test(group)) return -1;
    }
    return groups.length;
  };
  if (halves.length === 2) {
    const left = countGroups(halves[0]);
    const right = countGroups(halves[1]);
    if (left < 0 || right < 0) return false;
    return left + right < 8;
  }
  return countGroups(value) === 8;
}
export function isValidLocalPart(local) {
  if (typeof local !== 'string' || local.length === 0 || local.length > 64) return false;
  if (local.startsWith('"') && local.endsWith('"') && local.length >= 2) {
    const inner = local.slice(1, -1);
    for (let i = 0; i < inner.length; i++) {
      const code = inner.codePointAt(i);
      if (code < 32 || code === 127) return false;
      if (inner[i] === '"' && inner[i - 1] !== '\\') return false;
    }
    return true;
  }
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  for (const ch of local) {
    if (ch === '.') continue;
    if (!isAtomChar(ch)) return false;
  }
  return true;
}
export function splitMailbox(address) {
  const value = String(address).trim();
  let inQuote = false;
  let atIndex = -1;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (inQuote) {
      if (ch === '\\') i++;
      else if (ch === '"') inQuote = false;
      continue;
    }
    if (ch === '"') { inQuote = true; continue; }
    if (ch === '@') atIndex = i;
  }
  if (atIndex < 0) return null;
  const local = value.slice(0, atIndex);
  const domain = value.slice(atIndex + 1);
  if (local === '' || domain === '') return null;
  return { local, domain };
}
export function isValidMailbox(address) {
  if (typeof address !== 'string') return false;
  const value = address.trim();
  if (value.length === 0 || value.length > 254) return false;
  const split = splitMailbox(value);
  if (!split) return false;
  return isValidLocalPart(split.local) && isValidDomain(split.domain);
}
export function normalizeMailbox(address) {
  const split = splitMailbox(String(address).trim());
  if (!split) throw new SyntaxError('invalid mailbox: ' + address);
  const local = split.local.startsWith('"') ? split.local : split.local;
  let domain = split.domain;
  if (!domain.startsWith('[')) domain = domain.toLowerCase().replace(/\.$/, '');
  return local + '@' + domain;
}
export function domainOf(address) {
  const split = splitMailbox(String(address).trim());
  return split ? split.domain.toLowerCase().replace(/\.$/, '') : null;
}
export function localOf(address) {
  const split = splitMailbox(String(address).trim());
  return split ? unquoteString(split.local) : null;
}
export function parseMailbox(input) {
  if (input && typeof input === 'object') {
    const address = input.address || input.mailbox || '';
    return { name: input.name || '', address: normalizeMailbox(address), ...splitMailbox(normalizeMailbox(address)) };
  }
  const original = String(input).trim();
  if (original === '') throw new SyntaxError('empty address');
  const cleaned = stripComments(original).trim();
  const angleStart = findAngleStart(cleaned);
  if (angleStart >= 0) {
    const angleEnd = cleaned.indexOf('>', angleStart);
    if (angleEnd < 0) throw new SyntaxError('unterminated angle address: ' + original);
    const inside = cleaned.slice(angleStart + 1, angleEnd).trim();
    const trailing = cleaned.slice(angleEnd + 1).trim();
    if (trailing !== '') throw new SyntaxError('trailing text after angle address: ' + original);
    let name = cleaned.slice(0, angleStart).trim();
    name = decodeDisplayName(name);
    if (inside === '') return { name, address: '', local: '', domain: '', nullPath: true };
    const address = normalizeMailbox(inside);
    if (!isValidMailbox(address)) throw new SyntaxError('invalid mailbox: ' + inside);
    const split = splitMailbox(address);
    return { name, address, local: split.local, domain: split.domain.toLowerCase() };
  }
  const bare = cleaned.trim();
  if (!isValidMailbox(bare)) throw new SyntaxError('invalid mailbox: ' + original);
  const address = normalizeMailbox(bare);
  const split = splitMailbox(address);
  return { name: '', address, local: split.local, domain: split.domain.toLowerCase() };
}
function findAngleStart(text) {
  let inQuote = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuote) {
      if (ch === '\\') i++;
      else if (ch === '"') inQuote = false;
      continue;
    }
    if (ch === '"') inQuote = true;
    else if (ch === '<') return i;
  }
  return -1;
}
export function decodeDisplayName(name) {
  const trimmed = String(name).trim();
  if (trimmed === '') return '';
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) return unquoteString(trimmed);
  return trimmed.replace(/\s+/g, ' ');
}
export function encodeDisplayName(name) {
  const value = String(name || '').trim();
  if (value === '') return '';
  if (/[^\x20-\x7e]/.test(value)) return value;
  if (/[()<>[\]:;@\\,."]/.test(value)) return quoteString(value);
  return value;
}
export function formatMailbox(mailbox) {
  const parsed = typeof mailbox === 'string' ? parseMailbox(mailbox) : mailbox;
  const address = parsed.address || '';
  if (!parsed.name) return address;
  return encodeDisplayName(parsed.name) + ' <' + address + '>';
}
export function parseAddressList(input) {
  if (Array.isArray(input)) {
    const out = [];
    for (const item of input) {
      if (item && typeof item === 'object' && Array.isArray(item.members)) out.push(item);
      else if (item && typeof item === 'object' && item.address) out.push(parseMailbox(item));
      else out.push(...parseAddressList(item));
    }
    return out;
  }
  if (input && typeof input === 'object') {
    if (Array.isArray(input.members)) return [input];
    if (input.address) return [parseMailbox(input)];
  }
  const text = String(input || '').trim();
  if (text === '') return [];
  const result = [];
  let rest = text;
  while (rest.length > 0) {
    const group = matchGroup(rest);
    if (group) {
      result.push(group.entry);
      rest = group.rest.replace(/^\s*,\s*/, '').trim();
      continue;
    }
    const comma = findTopLevelComma(rest);
    const chunk = comma >= 0 ? rest.slice(0, comma) : rest;
    if (chunk.trim() !== '') result.push(parseMailbox(chunk));
    rest = comma >= 0 ? rest.slice(comma + 1).trim() : '';
  }
  return result;
}
function findTopLevelComma(text) {
  let inQuote = false;
  let angle = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuote) {
      if (ch === '\\') i++;
      else if (ch === '"') inQuote = false;
      continue;
    }
    if (ch === '"') inQuote = true;
    else if (ch === '<') angle++;
    else if (ch === '>') angle = Math.max(0, angle - 1);
    else if (ch === ',' && angle === 0) return i;
  }
  return -1;
}
function matchGroup(text) {
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuote) {
      if (ch === '\\') i++;
      else if (ch === '"') inQuote = false;
      continue;
    }
    if (ch === '"') { inQuote = true; continue; }
    if (ch === '<' || ch === '@' || ch === ',') break;
    if (ch === ':') { colon = i; break; }
  }
  if (colon < 0) return null;
  const name = decodeDisplayName(text.slice(0, colon).trim());
  let depth = 0;
  let inQ = false;
  for (let i = colon + 1; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '\\') i++;
      else if (ch === '"') inQ = false;
      continue;
    }
    if (ch === '"') inQ = true;
    else if (ch === '<') depth++;
    else if (ch === '>') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) {
      const membersText = text.slice(colon + 1, i).trim();
      const members = membersText === '' ? [] : parseAddressList(membersText);
      return { entry: { group: name, name, members, address: '' }, rest: text.slice(i + 1) };
    }
  }
  throw new SyntaxError('unterminated group address');
}
export function flattenAddresses(list) {
  const out = [];
  for (const entry of list) {
    if (entry && Array.isArray(entry.members)) out.push(...flattenAddresses(entry.members));
    else if (entry && entry.address) out.push(entry);
  }
  return out;
}
export function formatAddressList(list) {
  return list.map((entry) => {
    if (entry && Array.isArray(entry.members)) {
      const inner = entry.members.map(formatMailbox).join(', ');
      return encodeDisplayName(entry.group || entry.name || 'group') + ': ' + inner + ';';
    }
    return formatMailbox(entry);
  }).join(', ');
}
export function parsePath(input) {
  const text = String(input || '').trim();
  if (text === '<>') return { nullPath: true, address: '', route: [], local: '', domain: '' };
  if (!text.startsWith('<') || !text.endsWith('>')) throw new SyntaxError('path must be in angle brackets: ' + input);
  const inside = text.slice(1, -1).trim();
  if (inside === '') return { nullPath: true, address: '', route: [], local: '', domain: '' };
  let route = [];
  let mailboxText = inside;
  if (inside.startsWith('@')) {
    const colon = inside.indexOf(':');
    if (colon < 0) throw new SyntaxError('source route missing colon');
    route = inside.slice(0, colon).split(',').map((hop) => {
      const domain = hop.trim().replace(/^@/, '');
      if (!isValidDomain(domain)) throw new SyntaxError('invalid route domain: ' + hop);
      return domain.toLowerCase();
    });
    mailboxText = inside.slice(colon + 1).trim();
  }
  if (mailboxText.toLowerCase() === 'postmaster') {
    return { nullPath: false, address: 'postmaster', route, local: 'postmaster', domain: '' };
  }
  const mailbox = parseMailbox(mailboxText);
  return { nullPath: false, address: mailbox.address, route, local: mailbox.local, domain: mailbox.domain };
}
export function formatPath(path) {
  if (!path || path.nullPath || !path.address) return '<>';
  const route = path.route && path.route.length ? path.route.map((d) => '@' + d).join(',') + ':' : '';
  return '<' + route + path.address + '>';
}
export function isPostmaster(address) {
  const local = localOf(address);
  return local !== null && local.toLowerCase() === 'postmaster';
}
export function sameMailbox(a, b) {
  try {
    const left = parseMailbox(a);
    const right = parseMailbox(b);
    return left.local.toLowerCase() === right.local.toLowerCase() && left.domain === right.domain;
  } catch {
    return false;
  }
}
export function dedupeAddresses(list) {
  const seen = new Set();
  const out = [];
  for (const entry of flattenAddresses(list)) {
    const key = entry.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}
export function extractMailboxesFromText(text) {
  const found = [];
  const pattern = /[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~.]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  for (const match of String(text).matchAll(pattern)) {
    const candidate = match[0].replace(/\.+$/, '');
    if (isValidMailbox(candidate)) found.push(normalizeMailbox(candidate));
  }
  return [...new Set(found)];
}
export function parseReceivedPath(headerValue) {
  const text = String(headerValue || '');
  const fromMatch = /\bfrom\s+([^\s(]+)/i.exec(text);
  const byMatch = /\bby\s+([^\s(]+)/i.exec(text);
  const withMatch = /\bwith\s+([^\s;]+)/i.exec(text);
  const idMatch = /\bid\s+([^\s;]+)/i.exec(text);
  const forMatch = /\bfor\s+(<[^>]*>|[^\s;]+)/i.exec(text);
  const semi = text.lastIndexOf(';');
  return {
    from: fromMatch ? fromMatch[1] : null,
    by: byMatch ? byMatch[1] : null,
    with: withMatch ? withMatch[1] : null,
    id: idMatch ? idMatch[1] : null,
    for: forMatch ? forMatch[1] : null,
    date: semi >= 0 ? text.slice(semi + 1).trim() : null,
  };
}
export function formatReceivedHeader({ from, by, with: protocol = 'ESMTP', id, for: forAddr, date = new Date() }) {
  let line = 'from ' + from + ' by ' + by + ' with ' + protocol;
  if (id) line += ' id ' + id;
  if (forAddr) line += ' for <' + forAddr + '>';
  const when = date instanceof Date ? date : new Date(date);
  line += '; ' + formatRfc5322Date(when);
  return line;
}
export function formatRfc5322Date(date) {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n) => String(n).padStart(2, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  const zone = sign + pad(Math.floor(abs / 60)) + pad(abs % 60);
  return days[date.getDay()] + ', ' + pad(date.getDate()) + ' ' + months[date.getMonth()] + ' ' + date.getFullYear()
    + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds()) + ' ' + zone;
}
export function parseRfc5322Date(text) {
  if (!text) return null;
  const cleaned = stripComments(String(text)).replace(/\s+/g, ' ').trim();
  const zones = { UT: '+0000', GMT: '+0000', Z: '+0000', EST: '-0500', EDT: '-0400', CST: '-0600', CDT: '-0500', MST: '-0700', MDT: '-0600', PST: '-0800', PDT: '-0700' };
  const replaced = cleaned.replace(/\b(UT|GMT|EST|EDT|CST|CDT|MST|MDT|PST|PDT)\b/, (m) => zones[m] || m);
  const parsed = new Date(replaced);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
