import { randomBytes } from 'node:crypto';
import { parseMessage, decodeEncodedWords } from './mime.mjs';
import { parseAddressList } from './address.mjs';
export const IMAP_FLAGS = ['\\Seen', '\\Answered', '\\Flagged', '\\Deleted', '\\Draft', '\\Recent'];
export function normalizeFlag(flag) {
  const value = String(flag).trim();
  const known = IMAP_FLAGS.find((f) => f.toLowerCase() === value.toLowerCase());
  if (known) return known;
  if (value.startsWith('\\')) return value;
  return value;
}
export function parseFlagList(text) {
  const inner = String(text || '').trim().replace(/^\(|\)$/g, '').trim();
  if (inner === '') return [];
  return inner.split(/\s+/).map(normalizeFlag);
}
export function formatFlagList(flags) {
  return '(' + flags.join(' ') + ')';
}
export function parseSequenceSet(text, max) {
  const result = new Set();
  for (const part of String(text).split(',')) {
    const trimmed = part.trim();
    if (trimmed.includes(':')) {
      const [a, b] = trimmed.split(':');
      const start = a === '*' ? max : Number(a);
      const end = b === '*' ? max : Number(b);
      if (!Number.isInteger(start) || !Number.isInteger(end)) throw new SyntaxError('bad sequence set: ' + text);
      const low = Math.min(start, end);
      const high = Math.max(start, end);
      for (let n = low; n <= high; n++) result.add(n);
    } else if (trimmed === '*') {
      result.add(max);
    } else {
      const n = Number(trimmed);
      if (!Number.isInteger(n) || n < 1) throw new SyntaxError('bad sequence number: ' + trimmed);
      result.add(n);
    }
  }
  return [...result].sort((a, b) => a - b);
}
export function formatSequenceSet(numbers) {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  if (sorted.length === 0) return '';
  const parts = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i <= sorted.length; i++) {
    if (i < sorted.length && sorted[i] === prev + 1) {
      prev = sorted[i];
      continue;
    }
    parts.push(start === prev ? String(start) : start + ':' + prev);
    if (i < sorted.length) { start = sorted[i]; prev = sorted[i]; }
  }
  return parts.join(',');
}
export function tokenizeImapArgs(text) {
  const tokens = [];
  let i = 0;
  const value = String(text || '');
  while (i < value.length) {
    while (i < value.length && value[i] === ' ') i++;
    if (i >= value.length) break;
    if (value[i] === '"') {
      let out = '';
      i++;
      while (i < value.length && value[i] !== '"') {
        if (value[i] === '\\' && i + 1 < value.length) i++;
        out += value[i];
        i++;
      }
      i++;
      tokens.push({ type: 'string', value: out });
      continue;
    }
    if (value[i] === '(') {
      let depth = 0;
      let out = '';
      let inQuote = false;
      while (i < value.length) {
        const ch = value[i];
        out += ch;
        if (inQuote) {
          if (ch === '\\') { out += value[++i] || ''; }
          else if (ch === '"') inQuote = false;
        } else if (ch === '"') inQuote = true;
        else if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth === 0) { i++; break; }
        }
        i++;
      }
      tokens.push({ type: 'list', value: out });
      continue;
    }
    if (value[i] === '{') {
      const end = value.indexOf('}', i);
      if (end > i) {
        const size = Number(value.slice(i + 1, end).replace('+', ''));
        tokens.push({ type: 'literal', value: size });
        i = end + 1;
        continue;
      }
    }
    let out = '';
    while (i < value.length && value[i] !== ' ') {
      if (value[i] === '[') {
        while (i < value.length && value[i] !== ']') out += value[i++];
        if (i < value.length) out += value[i++];
        if (value[i] === '<') {
          while (i < value.length && value[i] !== '>') out += value[i++];
          if (i < value.length) out += value[i++];
        }
        continue;
      }
      out += value[i++];
    }
    tokens.push({ type: 'atom', value: out });
  }
  return tokens;
}
export function parseImapCommand(line) {
  const raw = String(line).replace(/\r\n$/, '').replace(/\n$/, '');
  const firstSpace = raw.indexOf(' ');
  if (firstSpace < 0) return { tag: raw, verb: '', args: '', tokens: [], raw };
  const tag = raw.slice(0, firstSpace);
  const rest = raw.slice(firstSpace + 1).trim();
  const secondSpace = rest.indexOf(' ');
  const verb = (secondSpace >= 0 ? rest.slice(0, secondSpace) : rest).toUpperCase();
  const args = secondSpace >= 0 ? rest.slice(secondSpace + 1).trim() : '';
  return { tag, verb, args, tokens: tokenizeImapArgs(args), raw };
}
export function quoteImapString(value) {
  if (value === null || value === undefined) return 'NIL';
  const text = String(value);
  if (/[\r\n]/.test(text)) return '{' + Buffer.byteLength(text) + '}\r\n' + text;
  return '"' + text.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}
export function formatImapDate(date) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n) => String(n).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return pad(date.getDate()) + '-' + months[date.getMonth()] + '-' + date.getFullYear()
    + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
    + ' ' + sign + pad(Math.floor(abs / 60)) + pad(abs % 60);
}
export function parseImapDate(text) {
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{2}):(\d{2}):(\d{2})\s+([+-]\d{4}))?$/.exec(String(text).trim());
  if (!match) {
    const fallback = new Date(text);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }
  const months = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const month = months[match[2].toLowerCase()];
  if (month === undefined) return null;
  if (match[4] !== undefined) {
    const zone = match[7];
    const iso = match[3] + '-' + String(month + 1).padStart(2, '0') + '-' + match[1].padStart(2, '0')
      + 'T' + match[4] + ':' + match[5] + ':' + match[6] + zone.slice(0, 3) + ':' + zone.slice(3);
    return new Date(iso);
  }
  return new Date(Number(match[3]), month, Number(match[1]));
}
export class StoredMessage {
  constructor({ uid, raw, flags = [], internalDate = new Date() }) {
    this.uid = uid;
    this.raw = raw;
    this.flags = [...new Set(flags.map(normalizeFlag))];
    this.internalDate = internalDate instanceof Date ? internalDate : new Date(internalDate);
    this.parsedCache = null;
  }
  get parsed() {
    if (!this.parsedCache) this.parsedCache = parseMessage(this.raw);
    return this.parsedCache;
  }
  get size() {
    return Buffer.byteLength(this.raw, 'utf8');
  }
  hasFlag(flag) {
    return this.flags.some((f) => f.toLowerCase() === normalizeFlag(flag).toLowerCase());
  }
  addFlags(flags) {
    for (const flag of flags) {
      const normalized = normalizeFlag(flag);
      if (!this.hasFlag(normalized)) this.flags.push(normalized);
    }
  }
  removeFlags(flags) {
    const remove = flags.map((f) => normalizeFlag(f).toLowerCase());
    this.flags = this.flags.filter((f) => !remove.includes(f.toLowerCase()));
  }
  setFlags(flags) {
    this.flags = [...new Set(flags.map(normalizeFlag))];
  }
}
export class Mailbox {
  constructor(name) {
    this.name = name;
    this.messages = [];
    this.uidNext = 1;
    this.uidValidity = Math.floor(Date.now() / 1000);
    this.subscribed = true;
  }
  append(raw, flags = [], internalDate = new Date()) {
    const message = new StoredMessage({ uid: this.uidNext++, raw, flags, internalDate });
    this.messages.push(message);
    return message;
  }
  get exists() {
    return this.messages.length;
  }
  get recent() {
    return this.messages.filter((m) => m.hasFlag('\\Recent')).length;
  }
  get unseen() {
    return this.messages.filter((m) => !m.hasFlag('\\Seen')).length;
  }
  firstUnseenSeq() {
    const index = this.messages.findIndex((m) => !m.hasFlag('\\Seen'));
    return index >= 0 ? index + 1 : null;
  }
  bySeq(seq) {
    return this.messages[seq - 1] || null;
  }
  byUid(uid) {
    return this.messages.find((m) => m.uid === uid) || null;
  }
  seqOf(message) {
    return this.messages.indexOf(message) + 1;
  }
  expunge() {
    const removed = [];
    const kept = [];
    this.messages.forEach((message, index) => {
      if (message.hasFlag('\\Deleted')) removed.push({ seq: index + 1, uid: message.uid });
      else kept.push(message);
    });
    this.messages = kept;
    return removed;
  }
}
export class MailboxStore {
  constructor() {
    this.mailboxes = new Map();
    this.createMailbox('INBOX');
    this.createMailbox('Sent');
    this.createMailbox('Drafts');
    this.createMailbox('Trash');
    this.createMailbox('Junk');
  }
  normalizeName(name) {
    const value = String(name || '').trim();
    if (value.toUpperCase() === 'INBOX') return 'INBOX';
    return value;
  }
  createMailbox(name) {
    const normalized = this.normalizeName(name);
    if (this.mailboxes.has(normalized)) throw new Error('mailbox already exists: ' + normalized);
    const mailbox = new Mailbox(normalized);
    this.mailboxes.set(normalized, mailbox);
    return mailbox;
  }
  getMailbox(name) {
    return this.mailboxes.get(this.normalizeName(name)) || null;
  }
  deleteMailbox(name) {
    const normalized = this.normalizeName(name);
    if (normalized === 'INBOX') throw new Error('cannot delete INBOX');
    if (!this.mailboxes.has(normalized)) throw new Error('mailbox does not exist: ' + normalized);
    this.mailboxes.delete(normalized);
    return true;
  }
  renameMailbox(oldName, newName) {
    const mailbox = this.getMailbox(oldName);
    if (!mailbox) throw new Error('mailbox does not exist: ' + oldName);
    const target = this.normalizeName(newName);
    if (this.mailboxes.has(target)) throw new Error('mailbox already exists: ' + target);
    this.mailboxes.delete(mailbox.name);
    mailbox.name = target;
    this.mailboxes.set(target, mailbox);
    if (this.normalizeName(oldName) === 'INBOX') this.createMailbox('INBOX');
    return mailbox;
  }
  listMailboxes(pattern = '*', reference = '') {
    const fullPattern = reference + pattern;
    const regex = wildcardToRegex(fullPattern);
    return [...this.mailboxes.values()].filter((mailbox) => regex.test(mailbox.name));
  }
  append(name, raw, flags, internalDate) {
    const mailbox = this.getMailbox(name);
    if (!mailbox) throw new Error('mailbox does not exist: ' + name);
    return mailbox.append(raw, flags, internalDate);
  }
  deliver(raw, mailboxName = 'INBOX') {
    return this.append(mailboxName, raw, ['\\Recent'], new Date());
  }
}
export function wildcardToRegex(pattern) {
  let regex = '^';
  for (const ch of String(pattern)) {
    if (ch === '*') regex += '.*';
    else if (ch === '%') regex += '[^/]*';
    else regex += ch.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(regex + '$', 'i');
}
export function parseSearchCriteria(tokens) {
  const state = { tokens, index: 0 };
  const parseKey = () => {
    const token = state.tokens[state.index++];
    if (!token) throw new SyntaxError('unexpected end of search criteria');
    const upper = token.value.toUpperCase();
    if (upper === 'NOT') return { op: 'NOT', criteria: [parseKey()] };
    if (upper === 'OR') return { op: 'OR', criteria: [parseKey(), parseKey()] };
    if (token.type === 'list') {
      const inner = tokenizeImapArgs(token.value.slice(1, -1));
      return parseSearchCriteria(inner);
    }
    const stringArg = () => {
      const next = state.tokens[state.index++];
      if (!next) throw new SyntaxError('missing search argument for ' + upper);
      return next.value;
    };
    switch (upper) {
      case 'ALL': case 'ANSWERED': case 'DELETED': case 'DRAFT': case 'FLAGGED':
      case 'NEW': case 'OLD': case 'RECENT': case 'SEEN': case 'UNANSWERED':
      case 'UNDELETED': case 'UNDRAFT': case 'UNFLAGGED': case 'UNSEEN':
        return { op: upper };
      case 'FROM': case 'TO': case 'CC': case 'BCC': case 'SUBJECT': case 'BODY': case 'TEXT':
        return { op: upper, value: stringArg() };
      case 'HEADER': {
        const field = stringArg();
        const value = stringArg();
        return { op: 'HEADER', field, value };
      }
      case 'BEFORE': case 'ON': case 'SINCE': case 'SENTBEFORE': case 'SENTON': case 'SENTSINCE':
        return { op: upper, value: stringArg() };
      case 'LARGER': case 'SMALLER':
        return { op: upper, value: Number(stringArg()) };
      case 'UID':
        return { op: 'UID', value: stringArg() };
      case 'KEYWORD': case 'UNKEYWORD':
        return { op: upper, value: stringArg() };
      default:
        if (/^[0-9*:,]+$/.test(token.value)) return { op: 'SEQ', value: token.value };
        throw new SyntaxError('unknown search key: ' + token.value);
    }
  };
  const criteria = [];
  while (state.index < state.tokens.length) criteria.push(parseKey());
  if (criteria.length === 0) return { op: 'ALL' };
  if (criteria.length === 1) return criteria[0];
  return { op: 'AND', criteria };
}
export function evaluateSearch(criteria, message, seq, mailbox) {
  const parsed = message.parsed;
  const contains = (haystack, needle) => String(haystack || '').toLowerCase().includes(String(needle).toLowerCase());
  const addressText = (list) => list.map((a) => (a.name || '') + ' ' + a.address).join(' ');
  const dayStart = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  switch (criteria.op) {
    case 'ALL': return true;
    case 'AND': return criteria.criteria.every((c) => evaluateSearch(c, message, seq, mailbox));
    case 'OR': return criteria.criteria.some((c) => evaluateSearch(c, message, seq, mailbox));
    case 'NOT': return !evaluateSearch(criteria.criteria[0], message, seq, mailbox);
    case 'SEEN': return message.hasFlag('\\Seen');
    case 'UNSEEN': return !message.hasFlag('\\Seen');
    case 'ANSWERED': return message.hasFlag('\\Answered');
    case 'UNANSWERED': return !message.hasFlag('\\Answered');
    case 'FLAGGED': return message.hasFlag('\\Flagged');
    case 'UNFLAGGED': return !message.hasFlag('\\Flagged');
    case 'DELETED': return message.hasFlag('\\Deleted');
    case 'UNDELETED': return !message.hasFlag('\\Deleted');
    case 'DRAFT': return message.hasFlag('\\Draft');
    case 'UNDRAFT': return !message.hasFlag('\\Draft');
    case 'RECENT': return message.hasFlag('\\Recent');
    case 'NEW': return message.hasFlag('\\Recent') && !message.hasFlag('\\Seen');
    case 'OLD': return !message.hasFlag('\\Recent');
    case 'FROM': return contains(addressText(parsed.from), criteria.value);
    case 'TO': return contains(addressText(parsed.to), criteria.value);
    case 'CC': return contains(addressText(parsed.cc), criteria.value);
    case 'BCC': return contains(addressText(parsed.bcc), criteria.value);
    case 'SUBJECT': return contains(parsed.subject, criteria.value);
    case 'BODY': return contains(parsed.text, criteria.value) || contains(parsed.html, criteria.value);
    case 'TEXT': return contains(message.raw, criteria.value);
    case 'HEADER': {
      const value = parsed.headerMap.get(criteria.field);
      if (criteria.value === '') return value !== null;
      return contains(decodeEncodedWords(value || ''), criteria.value);
    }
    case 'BEFORE': return dayStart(message.internalDate) < dayStart(parseImapDate(criteria.value));
    case 'ON': return dayStart(message.internalDate).getTime() === dayStart(parseImapDate(criteria.value)).getTime();
    case 'SINCE': return dayStart(message.internalDate) >= dayStart(parseImapDate(criteria.value));
    case 'SENTBEFORE': return parsed.date && dayStart(parsed.date) < dayStart(parseImapDate(criteria.value));
    case 'SENTON': return parsed.date && dayStart(parsed.date).getTime() === dayStart(parseImapDate(criteria.value)).getTime();
    case 'SENTSINCE': return parsed.date && dayStart(parsed.date) >= dayStart(parseImapDate(criteria.value));
    case 'LARGER': return message.size > criteria.value;
    case 'SMALLER': return message.size < criteria.value;
    case 'UID': return parseSequenceSet(criteria.value, mailbox ? Math.max(...mailbox.messages.map((m) => m.uid), 0) : message.uid).includes(message.uid);
    case 'SEQ': return parseSequenceSet(criteria.value, mailbox ? mailbox.exists : seq).includes(seq);
    case 'KEYWORD': return message.hasFlag(criteria.value);
    case 'UNKEYWORD': return !message.hasFlag(criteria.value);
    default: return false;
  }
}
export function searchMailbox(mailbox, criteriaText, useUid = false) {
  const tokens = tokenizeImapArgs(criteriaText);
  let charset = null;
  if (tokens.length >= 2 && tokens[0].value.toUpperCase() === 'CHARSET') {
    charset = tokens[1].value;
    tokens.splice(0, 2);
  }
  void charset;
  const criteria = parseSearchCriteria(tokens);
  const results = [];
  mailbox.messages.forEach((message, index) => {
    if (evaluateSearch(criteria, message, index + 1, mailbox)) {
      results.push(useUid ? message.uid : index + 1);
    }
  });
  return results;
}
export function formatAddressListImap(list) {
  if (!list || list.length === 0) return 'NIL';
  const flat = [];
  for (const entry of list) {
    if (entry.members) flat.push(...entry.members);
    else flat.push(entry);
  }
  if (flat.length === 0) return 'NIL';
  const items = flat.map((entry) => {
    const at = entry.address.lastIndexOf('@');
    const local = at >= 0 ? entry.address.slice(0, at) : entry.address;
    const domain = at >= 0 ? entry.address.slice(at + 1) : '';
    return '(' + quoteImapString(entry.name || null) + ' NIL ' + quoteImapString(local) + ' ' + quoteImapString(domain || null) + ')';
  });
  return '(' + items.join(' ') + ')';
}
export function buildEnvelope(message) {
  const parsed = message.parsed;
  const date = parsed.date ? parsed.date.toUTCString() : null;
  const fields = [
    quoteImapString(date),
    quoteImapString(parsed.subject || null),
    formatAddressListImap(parsed.from),
    formatAddressListImap(parsed.from),
    formatAddressListImap(parsed.replyTo.length ? parsed.replyTo : parsed.from),
    formatAddressListImap(parsed.to),
    formatAddressListImap(parsed.cc),
    formatAddressListImap(parsed.bcc),
    quoteImapString(parsed.inReplyTo),
    quoteImapString(parsed.messageId),
  ];
  return '(' + fields.join(' ') + ')';
}
export function buildBodyStructure(part) {
  const ct = part.contentType;
  if (ct.type === 'multipart' && part.parts) {
    const children = part.parts.map(buildBodyStructure).join(' ');
    return '(' + children + ' ' + quoteImapString(ct.subtype.toUpperCase()) + ' (BOUNDARY ' + quoteImapString(ct.params.boundary) + ') NIL NIL)';
  }
  const params = [];
  for (const [key, value] of Object.entries(ct.params)) {
    params.push(quoteImapString(key.toUpperCase()) + ' ' + quoteImapString(value));
  }
  const paramList = params.length ? '(' + params.join(' ') + ')' : 'NIL';
  const size = part.content ? part.content.length : Buffer.byteLength(part.rawBody || '');
  const lines = part.text ? part.text.split('\n').length : 0;
  let out = '(' + quoteImapString(ct.type.toUpperCase()) + ' ' + quoteImapString(ct.subtype.toUpperCase())
    + ' ' + paramList + ' ' + quoteImapString(part.contentId) + ' NIL '
    + quoteImapString((part.encoding || '7bit').toUpperCase()) + ' ' + size;
  if (ct.type === 'text') out += ' ' + lines;
  if (ct.mime === 'message/rfc822') out += ' ' + lines;
  out += ')';
  return out;
}
export function fetchItemValue(message, seq, item) {
  const upper = item.toUpperCase();
  const parsed = message.parsed;
  if (upper === 'FLAGS') return 'FLAGS ' + formatFlagList(message.flags);
  if (upper === 'UID') return 'UID ' + message.uid;
  if (upper === 'INTERNALDATE') return 'INTERNALDATE ' + quoteImapString(formatImapDate(message.internalDate));
  if (upper === 'RFC822.SIZE') return 'RFC822.SIZE ' + message.size;
  if (upper === 'ENVELOPE') return 'ENVELOPE ' + buildEnvelope(message);
  if (upper === 'BODYSTRUCTURE' || upper === 'BODY') return upper + ' ' + buildBodyStructure(parsed.part);
  if (upper === 'RFC822' || upper === 'BODY[]' || upper === 'BODY.PEEK[]') {
    return upper.replace('.PEEK', '') + ' {' + Buffer.byteLength(message.raw) + '}\r\n' + message.raw;
  }
  if (upper === 'RFC822.HEADER' || upper === 'BODY[HEADER]' || upper === 'BODY.PEEK[HEADER]') {
    const headerText = message.raw.split(/\r\n\r\n|\n\n/)[0] + '\r\n\r\n';
    return 'BODY[HEADER] {' + Buffer.byteLength(headerText) + '}\r\n' + headerText;
  }
  if (upper === 'RFC822.TEXT' || upper === 'BODY[TEXT]' || upper === 'BODY.PEEK[TEXT]') {
    const bodyText = parsed.body;
    return 'BODY[TEXT] {' + Buffer.byteLength(bodyText) + '}\r\n' + bodyText;
  }
  const headerFields = /^BODY(?:\.PEEK)?\[HEADER\.FIELDS(?:\.NOT)? \(([^)]*)\)\]$/.exec(upper);
  if (headerFields) {
    const wanted = headerFields[1].split(/\s+/).map((s) => s.toLowerCase());
    const negate = upper.includes('FIELDS.NOT');
    const selected = parsed.headers.filter((h) => negate !== wanted.includes(h.name.toLowerCase()));
    const text = selected.map((h) => h.name + ': ' + h.value).join('\r\n') + '\r\n\r\n';
    return item.replace('.PEEK', '').replace('.peek', '') + ' {' + Buffer.byteLength(text) + '}\r\n' + text;
  }
  const partMatch = /^BODY(?:\.PEEK)?\[([0-9.]+)\]$/.exec(upper);
  if (partMatch) {
    const path = partMatch[1].split('.').map(Number);
    let node = parsed.part;
    for (const index of path) {
      if (!node.parts || !node.parts[index - 1]) { node = null; break; }
      node = node.parts[index - 1];
    }
    const text = node ? (node.text !== null && node.text !== undefined ? node.text : (node.content ? node.content.toString('base64') : '')) : '';
    return 'BODY[' + partMatch[1] + '] {' + Buffer.byteLength(text) + '}\r\n' + text;
  }
  void seq;
  return upper + ' NIL';
}
export function expandFetchMacro(items) {
  const macros = {
    ALL: ['FLAGS', 'INTERNALDATE', 'RFC822.SIZE', 'ENVELOPE'],
    FAST: ['FLAGS', 'INTERNALDATE', 'RFC822.SIZE'],
    FULL: ['FLAGS', 'INTERNALDATE', 'RFC822.SIZE', 'ENVELOPE', 'BODY'],
  };
  const out = [];
  for (const item of items) {
    const upper = item.toUpperCase();
    if (macros[upper]) out.push(...macros[upper]);
    else out.push(item);
  }
  return out;
}
export function parseFetchItems(text) {
  const trimmed = String(text || '').trim();
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    return tokenizeImapArgs(trimmed.slice(1, -1)).map((t) => t.value);
  }
  return tokenizeImapArgs(trimmed).map((t) => t.value);
}
export class ImapServer {
  constructor(options = {}) {
    this.store = options.store || new MailboxStore();
    this.users = options.users || {};
    this.requireAuth = options.requireAuth !== false;
    this.hostname = options.hostname || 'imap.example.com';
    this.state = 'not-authenticated';
    this.user = null;
    this.selected = null;
    this.readOnly = false;
    this.buffer = '';
    this.pendingLiteral = null;
    this.idleTag = null;
  }
  greeting() {
    return '* OK [CAPABILITY ' + this.capabilities().join(' ') + '] ' + this.hostname + ' IMAP ready\r\n';
  }
  capabilities() {
    const caps = ['IMAP4rev1', 'IMAP4rev2', 'UIDPLUS', 'MOVE', 'IDLE', 'NAMESPACE', 'LITERAL+', 'CHILDREN', 'SPECIAL-USE'];
    if (this.state === 'not-authenticated') caps.push('AUTH=PLAIN', 'LOGINDISABLED');
    else caps.push('AUTH=PLAIN');
    return caps;
  }
  feed(chunk) {
    this.buffer += String(chunk);
    const replies = [];
    while (true) {
      if (this.pendingLiteral) {
        const needed = this.pendingLiteral.size;
        if (Buffer.byteLength(this.buffer) < needed) break;
        const literal = this.buffer.slice(0, needed);
        this.buffer = this.buffer.slice(needed);
        const pending = this.pendingLiteral;
        this.pendingLiteral = null;
        replies.push(this.finishAppend(pending, literal));
        continue;
      }
      const newline = this.buffer.indexOf('\n');
      if (newline < 0) break;
      const line = this.buffer.slice(0, newline + 1);
      this.buffer = this.buffer.slice(newline + 1);
      const reply = this.handleLine(line);
      if (reply) replies.push(reply);
      if (this.state === 'logout') break;
    }
    return replies.join('');
  }
  ok(tag, text, code) {
    return tag + ' OK' + (code ? ' [' + code + ']' : '') + ' ' + text + '\r\n';
  }
  no(tag, text, code) {
    return tag + ' NO' + (code ? ' [' + code + ']' : '') + ' ' + text + '\r\n';
  }
  bad(tag, text) {
    return tag + ' BAD ' + text + '\r\n';
  }
  handleLine(rawLine) {
    const line = String(rawLine).replace(/\r\n$/, '').replace(/\n$/, '');
    if (this.idleTag) {
      if (line.trim().toUpperCase() === 'DONE') {
        const tag = this.idleTag;
        this.idleTag = null;
        return this.ok(tag, 'IDLE terminated');
      }
      return '';
    }
    if (line.trim() === '') return '';
    const command = parseImapCommand(line);
    const { tag, verb, args, tokens } = command;
    if (!tag || !verb) return this.bad(tag || '*', 'malformed command');
    const unauthenticatedAllowed = ['CAPABILITY', 'LOGIN', 'AUTHENTICATE', 'LOGOUT', 'NOOP', 'ID'];
    if (this.requireAuth && this.state === 'not-authenticated' && !unauthenticatedAllowed.includes(verb)) {
      return this.no(tag, 'not authenticated');
    }
    try {
      switch (verb) {
        case 'CAPABILITY':
          return '* CAPABILITY ' + this.capabilities().join(' ') + '\r\n' + this.ok(tag, 'capability completed');
        case 'NOOP':
          return this.untaggedUpdates() + this.ok(tag, 'noop completed');
        case 'LOGOUT':
          this.state = 'logout';
          return '* BYE logging out\r\n' + this.ok(tag, 'logout completed');
        case 'LOGIN': return this.handleLogin(tag, tokens);
        case 'AUTHENTICATE': return this.handleAuthenticate(tag, tokens);
        case 'ID':
          return '* ID ("name" "TempleOS-paw" "version" "net14")\r\n' + this.ok(tag, 'id completed');
        case 'NAMESPACE':
          return '* NAMESPACE (("" "/")) NIL NIL\r\n' + this.ok(tag, 'namespace completed');
        case 'LIST': return this.handleList(tag, tokens, false);
        case 'LSUB': return this.handleList(tag, tokens, true);
        case 'SUBSCRIBE': case 'UNSUBSCRIBE': return this.handleSubscribe(tag, tokens, verb === 'SUBSCRIBE');
        case 'CREATE': return this.handleCreate(tag, tokens);
        case 'DELETE': return this.handleDelete(tag, tokens);
        case 'RENAME': return this.handleRename(tag, tokens);
        case 'SELECT': return this.handleSelect(tag, tokens, false);
        case 'EXAMINE': return this.handleSelect(tag, tokens, true);
        case 'CLOSE': return this.handleClose(tag, true);
        case 'UNSELECT': return this.handleClose(tag, false);
        case 'EXPUNGE': return this.handleExpunge(tag);
        case 'CHECK':
          if (!this.selected) return this.no(tag, 'no mailbox selected');
          return this.ok(tag, 'check completed');
        case 'APPEND': return this.handleAppend(tag, tokens, args);
        case 'FETCH': return this.handleFetch(tag, tokens, false);
        case 'STORE': return this.handleStore(tag, tokens, false);
        case 'SEARCH': return this.handleSearch(tag, args, false);
        case 'COPY': return this.handleCopy(tag, tokens, false, false);
        case 'MOVE': return this.handleCopy(tag, tokens, false, true);
        case 'UID': return this.handleUid(tag, args);
        case 'IDLE':
          if (!this.selected) return this.no(tag, 'no mailbox selected');
          this.idleTag = tag;
          return '+ idling\r\n';
        case 'STATUS': return this.handleStatus(tag, tokens);
        default:
          return this.bad(tag, 'unknown command ' + verb);
      }
    } catch (error) {
      return this.no(tag, error.message);
    }
  }
  untaggedUpdates() {
    if (!this.selected) return '';
    return '* ' + this.selected.exists + ' EXISTS\r\n* ' + this.selected.recent + ' RECENT\r\n';
  }
  handleLogin(tag, tokens) {
    if (tokens.length < 2) return this.bad(tag, 'LOGIN requires user and password');
    const username = tokens[0].value;
    const password = tokens[1].value;
    if (this.users[username] !== undefined && this.users[username] === password) {
      this.user = username;
      this.state = 'authenticated';
      return this.ok(tag, 'login completed', 'CAPABILITY ' + this.capabilities().join(' '));
    }
    if (Object.keys(this.users).length === 0 && !this.requireAuth) {
      this.user = username;
      this.state = 'authenticated';
      return this.ok(tag, 'login completed');
    }
    return this.no(tag, 'login failed', 'AUTHENTICATIONFAILED');
  }
  handleAuthenticate(tag, tokens) {
    const mechanism = (tokens[0] ? tokens[0].value : '').toUpperCase();
    if (mechanism !== 'PLAIN') return this.no(tag, 'unsupported mechanism');
    if (tokens[1]) return this.finishAuthPlain(tag, tokens[1].value);
    this.pendingAuthTag = tag;
    return '+ \r\n';
  }
  finishAuthPlain(tag, payload) {
    const decoded = Buffer.from(payload, 'base64').toString('utf8');
    const parts = decoded.split('\0');
    if (parts.length !== 3) return this.no(tag, 'malformed PLAIN response');
    const [, username, password] = parts;
    if (this.users[username] === password) {
      this.user = username;
      this.state = 'authenticated';
      return this.ok(tag, 'authenticate completed');
    }
    return this.no(tag, 'authentication failed', 'AUTHENTICATIONFAILED');
  }
  handleList(tag, tokens, subscribedOnly) {
    const reference = tokens[0] ? tokens[0].value : '';
    const pattern = tokens[1] ? tokens[1].value : '*';
    if (pattern === '') {
      return '* ' + (subscribedOnly ? 'LSUB' : 'LIST') + ' (\\Noselect) "/" ""\r\n' + this.ok(tag, 'list completed');
    }
    const mailboxes = this.store.listMailboxes(pattern, reference)
      .filter((mailbox) => !subscribedOnly || mailbox.subscribed);
    const specialUse = { INBOX: '\\Inbox', Sent: '\\Sent', Drafts: '\\Drafts', Trash: '\\Trash', Junk: '\\Junk' };
    let out = '';
    for (const mailbox of mailboxes) {
      const attrs = ['\\HasNoChildren'];
      if (specialUse[mailbox.name]) attrs.push(specialUse[mailbox.name]);
      out += '* ' + (subscribedOnly ? 'LSUB' : 'LIST') + ' (' + attrs.join(' ') + ') "/" ' + quoteImapString(mailbox.name) + '\r\n';
    }
    return out + this.ok(tag, 'list completed');
  }
  handleSubscribe(tag, tokens, subscribe) {
    const mailbox = this.store.getMailbox(tokens[0] ? tokens[0].value : '');
    if (!mailbox) return this.no(tag, 'mailbox does not exist');
    mailbox.subscribed = subscribe;
    return this.ok(tag, (subscribe ? 'subscribe' : 'unsubscribe') + ' completed');
  }
  handleCreate(tag, tokens) {
    const name = tokens[0] ? tokens[0].value : '';
    if (!name) return this.bad(tag, 'CREATE requires a mailbox name');
    this.store.createMailbox(name);
    return this.ok(tag, 'create completed');
  }
  handleDelete(tag, tokens) {
    const name = tokens[0] ? tokens[0].value : '';
    this.store.deleteMailbox(name);
    if (this.selected && this.selected.name === this.store.normalizeName(name)) this.selected = null;
    return this.ok(tag, 'delete completed');
  }
  handleRename(tag, tokens) {
    if (tokens.length < 2) return this.bad(tag, 'RENAME requires two names');
    this.store.renameMailbox(tokens[0].value, tokens[1].value);
    return this.ok(tag, 'rename completed');
  }
  handleSelect(tag, tokens, readOnly) {
    const name = tokens[0] ? tokens[0].value : '';
    const mailbox = this.store.getMailbox(name);
    if (!mailbox) return this.no(tag, 'mailbox does not exist', 'NONEXISTENT');
    this.selected = mailbox;
    this.readOnly = readOnly;
    this.state = 'selected';
    let out = '';
    out += '* FLAGS ' + formatFlagList(IMAP_FLAGS) + '\r\n';
    out += '* OK [PERMANENTFLAGS (' + IMAP_FLAGS.join(' ') + ' \\*)] flags permitted\r\n';
    out += '* ' + mailbox.exists + ' EXISTS\r\n';
    out += '* ' + mailbox.recent + ' RECENT\r\n';
    const unseen = mailbox.firstUnseenSeq();
    if (unseen) out += '* OK [UNSEEN ' + unseen + '] first unseen\r\n';
    out += '* OK [UIDVALIDITY ' + mailbox.uidValidity + '] uids valid\r\n';
    out += '* OK [UIDNEXT ' + mailbox.uidNext + '] next uid\r\n';
    out += this.ok(tag, (readOnly ? 'examine' : 'select') + ' completed', readOnly ? 'READ-ONLY' : 'READ-WRITE');
    return out;
  }
  handleClose(tag, expunge) {
    if (!this.selected) return this.no(tag, 'no mailbox selected');
    if (expunge && !this.readOnly) this.selected.expunge();
    this.selected = null;
    this.state = 'authenticated';
    return this.ok(tag, 'close completed');
  }
  handleExpunge(tag) {
    if (!this.selected) return this.no(tag, 'no mailbox selected');
    if (this.readOnly) return this.no(tag, 'mailbox is read-only');
    const removed = this.selected.expunge();
    let out = '';
    const descending = [...removed].sort((a, b) => b.seq - a.seq);
    for (const item of descending) out += '* ' + item.seq + ' EXPUNGE\r\n';
    return out + this.ok(tag, 'expunge completed');
  }
  handleStatus(tag, tokens) {
    const mailbox = this.store.getMailbox(tokens[0] ? tokens[0].value : '');
    if (!mailbox) return this.no(tag, 'mailbox does not exist', 'NONEXISTENT');
    const items = tokens[1] ? tokens[1].value.slice(1, -1).split(/\s+/).filter(Boolean) : ['MESSAGES'];
    const values = items.map((item) => {
      switch (item.toUpperCase()) {
        case 'MESSAGES': return 'MESSAGES ' + mailbox.exists;
        case 'RECENT': return 'RECENT ' + mailbox.recent;
        case 'UNSEEN': return 'UNSEEN ' + mailbox.unseen;
        case 'UIDNEXT': return 'UIDNEXT ' + mailbox.uidNext;
        case 'UIDVALIDITY': return 'UIDVALIDITY ' + mailbox.uidValidity;
        default: return item.toUpperCase() + ' 0';
      }
    });
    return '* STATUS ' + quoteImapString(mailbox.name) + ' (' + values.join(' ') + ')\r\n' + this.ok(tag, 'status completed');
  }
  handleAppend(tag, tokens, args) {
    const name = tokens[0] ? tokens[0].value : '';
    const mailbox = this.store.getMailbox(name);
    if (!mailbox) return this.no(tag, 'mailbox does not exist', 'TRYCREATE');
    let flags = [];
    let internalDate = new Date();
    let literalSize = null;
    for (const token of tokens.slice(1)) {
      if (token.type === 'list') flags = parseFlagList(token.value);
      else if (token.type === 'literal') literalSize = token.value;
      else if (token.type === 'string') {
        const parsed = parseImapDate(token.value);
        if (parsed) internalDate = parsed;
      }
    }
    void args;
    if (literalSize === null) return this.bad(tag, 'APPEND requires a literal');
    this.pendingLiteral = { tag, mailbox, flags, internalDate, size: literalSize };
    return '+ ready for literal\r\n';
  }
  finishAppend(pending, literal) {
    const message = pending.mailbox.append(literal, pending.flags, pending.internalDate);
    return this.ok(pending.tag, 'append completed', 'APPENDUID ' + pending.mailbox.uidValidity + ' ' + message.uid);
  }
  resolveMessages(sequenceText, useUid) {
    if (!this.selected) throw new Error('no mailbox selected');
    if (useUid) {
      const maxUid = Math.max(...this.selected.messages.map((m) => m.uid), 0);
      const uids = parseSequenceSet(sequenceText, maxUid);
      return uids.map((uid) => {
        const message = this.selected.byUid(uid);
        return message ? { message, seq: this.selected.seqOf(message) } : null;
      }).filter(Boolean);
    }
    const seqs = parseSequenceSet(sequenceText, this.selected.exists);
    return seqs.map((seq) => {
      const message = this.selected.bySeq(seq);
      return message ? { message, seq } : null;
    }).filter(Boolean);
  }
  handleFetch(tag, tokens, useUid) {
    if (!this.selected) return this.no(tag, 'no mailbox selected');
    if (tokens.length < 2) return this.bad(tag, 'FETCH requires sequence and items');
    const sequenceText = tokens[0].value;
    const itemsText = tokens.slice(1).map((t) => t.value).join(' ');
    let items = expandFetchMacro(parseFetchItems(itemsText));
    if (useUid && !items.some((i) => i.toUpperCase() === 'UID')) items = ['UID', ...items];
    const targets = this.resolveMessages(sequenceText, useUid);
    let out = '';
    for (const { message, seq } of targets) {
      const values = items.map((item) => fetchItemValue(message, seq, item));
      const joined = values.join(' ');
      out += '* ' + seq + ' FETCH (' + joined + (joined.includes('\r\n') ? '' : '') + ')\r\n';
      if (items.some((i) => /BODY\[\]|RFC822$/.test(i.toUpperCase())) && !items.some((i) => i.toUpperCase().includes('PEEK'))) {
        message.addFlags(['\\Seen']);
      }
    }
    return out + this.ok(tag, 'fetch completed');
  }
  handleStore(tag, tokens, useUid) {
    if (!this.selected) return this.no(tag, 'no mailbox selected');
    if (this.readOnly) return this.no(tag, 'mailbox is read-only');
    if (tokens.length < 3) return this.bad(tag, 'STORE requires sequence, mode and flags');
    const sequenceText = tokens[0].value;
    const mode = tokens[1].value.toUpperCase();
    const silent = mode.endsWith('.SILENT');
    const flags = parseFlagList(tokens[2].value);
    const targets = this.resolveMessages(sequenceText, useUid);
    let out = '';
    for (const { message, seq } of targets) {
      if (mode.startsWith('+FLAGS')) message.addFlags(flags);
      else if (mode.startsWith('-FLAGS')) message.removeFlags(flags);
      else message.setFlags(flags);
      if (!silent) {
        const uidPart = useUid ? 'UID ' + message.uid + ' ' : '';
        out += '* ' + seq + ' FETCH (' + uidPart + 'FLAGS ' + formatFlagList(message.flags) + ')\r\n';
      }
    }
    return out + this.ok(tag, 'store completed');
  }
  handleSearch(tag, args, useUid) {
    if (!this.selected) return this.no(tag, 'no mailbox selected');
    const results = searchMailbox(this.selected, args, useUid);
    return '* SEARCH' + (results.length ? ' ' + results.join(' ') : '') + '\r\n' + this.ok(tag, 'search completed');
  }
  handleCopy(tag, tokens, useUid, move) {
    if (!this.selected) return this.no(tag, 'no mailbox selected');
    if (tokens.length < 2) return this.bad(tag, 'COPY requires sequence and mailbox');
    const destination = this.store.getMailbox(tokens[1].value);
    if (!destination) return this.no(tag, 'mailbox does not exist', 'TRYCREATE');
    const targets = this.resolveMessages(tokens[0].value, useUid);
    const newUids = [];
    for (const { message } of targets) {
      const copy = destination.append(message.raw, [...message.flags], message.internalDate);
      newUids.push(copy.uid);
    }
    let out = '';
    if (move) {
      const seqs = targets.map((t) => t.seq).sort((a, b) => b - a);
      for (const { message } of targets) message.addFlags(['\\Deleted']);
      this.selected.expunge();
      for (const seq of seqs) out += '* ' + seq + ' EXPUNGE\r\n';
    }
    const sourceUids = targets.map((t) => t.message.uid);
    const code = 'COPYUID ' + destination.uidValidity + ' ' + formatSequenceSet(sourceUids) + ' ' + formatSequenceSet(newUids);
    return out + this.ok(tag, (move ? 'move' : 'copy') + ' completed', code);
  }
  handleUid(tag, args) {
    const tokens = tokenizeImapArgs(args);
    if (tokens.length === 0) return this.bad(tag, 'UID requires a subcommand');
    const sub = tokens[0].value.toUpperCase();
    const rest = tokens.slice(1);
    const restArgs = args.slice(args.indexOf(tokens[0].value) + tokens[0].value.length).trim();
    switch (sub) {
      case 'FETCH': return this.handleFetch(tag, rest, true);
      case 'STORE': return this.handleStore(tag, rest, true);
      case 'SEARCH': return this.handleSearch(tag, restArgs, true);
      case 'COPY': return this.handleCopy(tag, rest, true, false);
      case 'MOVE': return this.handleCopy(tag, rest, true, true);
      case 'EXPUNGE': {
        if (!this.selected) return this.no(tag, 'no mailbox selected');
        const uids = parseSequenceSet(rest[0] ? rest[0].value : '', Math.max(...this.selected.messages.map((m) => m.uid), 0));
        for (const message of this.selected.messages) {
          if (!uids.includes(message.uid)) message.removeFlags(['\\Deleted']);
        }
        return this.handleExpunge(tag);
      }
      default:
        return this.bad(tag, 'unknown UID subcommand ' + sub);
    }
  }
}
export class ImapClient {
  constructor(options = {}) {
    this.server = options.server || null;
    this.tagCounter = 0;
    this.transcript = [];
    this.selected = null;
  }
  attach(server) {
    this.server = server;
    return this;
  }
  nextTag() {
    return 'a' + String(++this.tagCounter).padStart(3, '0');
  }
  command(text) {
    if (!this.server) throw new Error('IMAP client has no server');
    const tag = this.nextTag();
    const line = tag + ' ' + text;
    this.transcript.push({ direction: 'C', line });
    let response = this.server.feed(line + '\r\n');
    this.transcript.push({ direction: 'S', line: response.trim() });
    return { tag, response, ...parseImapResponse(response, tag) };
  }
  login(username, password) {
    return this.command('LOGIN ' + quoteImapString(username) + ' ' + quoteImapString(password));
  }
  capability() { return this.command('CAPABILITY'); }
  list(pattern = '*') { return this.command('LIST "" ' + quoteImapString(pattern)); }
  select(mailbox) {
    const result = this.command('SELECT ' + quoteImapString(mailbox));
    if (result.status === 'OK') this.selected = mailbox;
    return result;
  }
  examine(mailbox) { return this.command('EXAMINE ' + quoteImapString(mailbox)); }
  create(mailbox) { return this.command('CREATE ' + quoteImapString(mailbox)); }
  deleteMailbox(mailbox) { return this.command('DELETE ' + quoteImapString(mailbox)); }
  rename(from, to) { return this.command('RENAME ' + quoteImapString(from) + ' ' + quoteImapString(to)); }
  search(criteria = 'ALL') { return this.command('SEARCH ' + criteria); }
  uidSearch(criteria = 'ALL') { return this.command('UID SEARCH ' + criteria); }
  fetch(sequence, items = '(FLAGS UID ENVELOPE)') { return this.command('FETCH ' + sequence + ' ' + items); }
  uidFetch(sequence, items = '(FLAGS UID ENVELOPE)') { return this.command('UID FETCH ' + sequence + ' ' + items); }
  store(sequence, mode, flags) { return this.command('STORE ' + sequence + ' ' + mode + ' ' + formatFlagList(flags)); }
  expunge() { return this.command('EXPUNGE'); }
  copy(sequence, mailbox) { return this.command('COPY ' + sequence + ' ' + quoteImapString(mailbox)); }
  move(sequence, mailbox) { return this.command('MOVE ' + sequence + ' ' + quoteImapString(mailbox)); }
  append(mailbox, raw, flags = []) {
    const tag = this.nextTag();
    const flagText = flags.length ? ' ' + formatFlagList(flags) : '';
    const line = tag + ' APPEND ' + quoteImapString(mailbox) + flagText + ' {' + Buffer.byteLength(raw) + '}';
    this.transcript.push({ direction: 'C', line });
    const continuation = this.server.feed(line + '\r\n');
    if (!continuation.startsWith('+')) return { tag, response: continuation, ...parseImapResponse(continuation, tag) };
    const response = this.server.feed(raw);
    this.transcript.push({ direction: 'S', line: response.trim() });
    return { tag, response, ...parseImapResponse(response, tag) };
  }
  logout() { return this.command('LOGOUT'); }
  noop() { return this.command('NOOP'); }
  close() { return this.command('CLOSE'); }
}
export function parseImapResponse(response, tag) {
  const lines = String(response).split(/\r\n|\n/).filter((line) => line !== '');
  const untagged = [];
  let status = null;
  let statusText = '';
  for (const line of lines) {
    if (tag && line.startsWith(tag + ' ')) {
      const match = new RegExp('^' + tag + ' (OK|NO|BAD)(?: \\[([^\\]]+)\\])? ?(.*)$').exec(line);
      if (match) {
        status = match[1];
        statusText = match[3] || '';
      }
    } else if (line.startsWith('* ')) {
      untagged.push(line.slice(2));
    }
  }
  const searchLine = untagged.find((line) => line.startsWith('SEARCH'));
  const searchResults = searchLine ? searchLine.slice(6).trim().split(/\s+/).filter(Boolean).map(Number) : null;
  return { status, statusText, untagged, searchResults };
}
export function mailboxSummary(store) {
  return [...store.mailboxes.values()].map((mailbox) => ({
    name: mailbox.name,
    exists: mailbox.exists,
    unseen: mailbox.unseen,
    recent: mailbox.recent,
    uidNext: mailbox.uidNext,
    uidValidity: mailbox.uidValidity,
  }));
}
export function generateUidValidity() {
  return parseInt(randomBytes(4).toString('hex'), 16) % 2147483647;
}
export { parseAddressList };
