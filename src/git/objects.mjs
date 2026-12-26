import { assertOid, bufferToOid, hashObject, oidToBuffer, toBuffer } from './hash.mjs';

export const MODE_TREE = 0o040000;
export const MODE_BLOB = 0o100644;
export const MODE_EXECUTABLE = 0o100755;
export const MODE_SYMLINK = 0o120000;
export const MODE_GITLINK = 0o160000;
export const VALID_MODES = Object.freeze([MODE_TREE, MODE_BLOB, MODE_EXECUTABLE, MODE_SYMLINK, MODE_GITLINK]);

export function normalizeMode(mode) {
  const numeric = typeof mode === 'string' ? Number.parseInt(mode, 8) : mode;
  if (numeric === 0o040000 || numeric === 0o40000) return MODE_TREE;
  if (numeric === MODE_BLOB || numeric === 0o100664) return MODE_BLOB;
  if (numeric === MODE_EXECUTABLE) return MODE_EXECUTABLE;
  if (numeric === MODE_SYMLINK) return MODE_SYMLINK;
  if (numeric === MODE_GITLINK) return MODE_GITLINK;
  if (typeof numeric === 'number' && (numeric & 0o170000) === 0o100000) return (numeric & 0o111) !== 0 ? MODE_EXECUTABLE : MODE_BLOB;
  throw new TypeError(`invalid git file mode: ${mode}`);
}

export function modeToString(mode) {
  return normalizeMode(mode).toString(8);
}

export function modeKind(mode) {
  const normalized = normalizeMode(mode);
  if (normalized === MODE_TREE) return 'tree';
  if (normalized === MODE_GITLINK) return 'commit';
  return 'blob';
}

export function isExecutableMode(mode) {
  return normalizeMode(mode) === MODE_EXECUTABLE;
}

export function serializeBlob(content) {
  return toBuffer(content);
}

export function blobOid(content) {
  return hashObject('blob', toBuffer(content));
}

export function treeEntrySortKey(entry) {
  const isTree = normalizeMode(entry.mode) === MODE_TREE;
  return isTree ? `${entry.name}/` : entry.name;
}

export function compareTreeEntries(a, b) {
  const keyA = treeEntrySortKey(a);
  const keyB = treeEntrySortKey(b);
  if (keyA < keyB) return -1;
  if (keyA > keyB) return 1;
  return 0;
}

export function validateTreeEntryName(name) {
  if (typeof name !== 'string' || name.length === 0) throw new TypeError('tree entry name must be non-empty');
  if (name.includes('/') || name.includes('\0')) throw new TypeError(`invalid tree entry name: ${name}`);
  if (name === '.' || name === '..' || name === '.git') throw new TypeError(`invalid tree entry name: ${name}`);
  return name;
}

export function serializeTree(entries) {
  const normalized = entries.map((entry) => ({
    mode: normalizeMode(entry.mode),
    name: validateTreeEntryName(entry.name),
    oid: assertOid(entry.oid),
  }));
  const seen = new Set();
  for (const entry of normalized) {
    if (seen.has(entry.name)) throw new Error(`duplicate tree entry: ${entry.name}`);
    seen.add(entry.name);
  }
  normalized.sort(compareTreeEntries);
  const chunks = [];
  for (const entry of normalized) {
    chunks.push(Buffer.from(`${entry.mode.toString(8)} ${entry.name}\0`, 'utf8'));
    chunks.push(oidToBuffer(entry.oid));
  }
  return Buffer.concat(chunks);
}

export function parseTree(payload) {
  const bytes = toBuffer(payload);
  const entries = [];
  let offset = 0;
  while (offset < bytes.length) {
    const space = bytes.indexOf(0x20, offset);
    if (space < 0) throw new Error('corrupt tree: missing mode separator');
    const modeText = bytes.subarray(offset, space).toString('ascii');
    if (!/^[0-7]+$/.test(modeText)) throw new Error(`corrupt tree mode: ${modeText}`);
    const nul = bytes.indexOf(0, space + 1);
    if (nul < 0) throw new Error('corrupt tree: missing name terminator');
    const name = bytes.subarray(space + 1, nul).toString('utf8');
    validateTreeEntryName(name);
    const oidStart = nul + 1;
    const oidEnd = oidStart + 20;
    if (oidEnd > bytes.length) throw new Error('corrupt tree: truncated oid');
    const oid = bufferToOid(bytes.subarray(oidStart, oidEnd));
    entries.push({ mode: normalizeMode(Number.parseInt(modeText, 8)), name, oid });
    offset = oidEnd;
  }
  return entries;
}

export function treeOid(entries) {
  return hashObject('tree', serializeTree(entries));
}

export function formatTimezone(offsetMinutes) {
  const sign = offsetMinutes < 0 ? '-' : '+';
  const absolute = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absolute / 60)).padStart(2, '0');
  const minutes = String(absolute % 60).padStart(2, '0');
  return `${sign}${hours}${minutes}`;
}

export function parseTimezone(text) {
  const match = /^([+-])(\d{2})(\d{2})$/.exec(text);
  if (!match) throw new TypeError(`invalid timezone: ${text}`);
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '-' ? -minutes : minutes;
}

export function normalizeIdent(ident, fallbackDate = new Date()) {
  if (typeof ident === 'string') return parseIdent(ident);
  if (!ident || typeof ident !== 'object') throw new TypeError('ident must be an object or string');
  const name = String(ident.name ?? '').trim();
  const email = String(ident.email ?? '').trim();
  if (name.length === 0) throw new TypeError('ident name is required');
  if (email.length === 0 || /[<>\n]/.test(email)) throw new TypeError(`invalid ident email: ${email}`);
  if (/[<>\n]/.test(name)) throw new TypeError(`invalid ident name: ${name}`);
  let timestamp = ident.timestamp;
  if (timestamp === undefined && ident.date !== undefined) timestamp = Math.floor(new Date(ident.date).getTime() / 1000);
  if (timestamp === undefined) timestamp = Math.floor(fallbackDate.getTime() / 1000);
  if (!Number.isSafeInteger(timestamp)) throw new TypeError(`invalid ident timestamp: ${timestamp}`);
  let tz = ident.tz ?? ident.timezone ?? '+0000';
  if (typeof tz === 'number') tz = formatTimezone(tz);
  parseTimezone(tz);
  return { name, email, timestamp, tz };
}

export function formatIdent(ident) {
  const normalized = normalizeIdent(ident);
  return `${normalized.name} <${normalized.email}> ${normalized.timestamp} ${normalized.tz}`;
}

export function parseIdent(text) {
  const match = /^(.*) <([^<>]*)> (\d+) ([+-]\d{4})$/.exec(String(text).trim());
  if (!match) throw new TypeError(`invalid ident: ${text}`);
  return { name: match[1], email: match[2], timestamp: Number(match[3]), tz: match[4] };
}

export function identDate(ident) {
  return new Date(normalizeIdent(ident).timestamp * 1000);
}

function encodeHeaderValue(value) {
  return String(value).replaceAll('\n', '\n ');
}

function decodeHeaderContinuation(lines, startIndex) {
  let value = lines[startIndex].slice(lines[startIndex].indexOf(' ') + 1);
  let index = startIndex + 1;
  while (index < lines.length && lines[index].startsWith(' ')) {
    value += `\n${lines[index].slice(1)}`;
    index += 1;
  }
  return { value, nextIndex: index };
}

export function serializeCommit(commit) {
  if (!commit || typeof commit !== 'object') throw new TypeError('commit must be an object');
  const tree = assertOid(commit.tree, 'tree oid');
  const parents = commit.parents ?? (commit.parent ? [commit.parent] : []);
  const author = normalizeIdent(commit.author);
  const committer = normalizeIdent(commit.committer ?? commit.author);
  const lines = [`tree ${tree}`];
  for (const parent of parents) lines.push(`parent ${assertOid(parent, 'parent oid')}`);
  lines.push(`author ${formatIdent(author)}`);
  lines.push(`committer ${formatIdent(committer)}`);
  if (commit.encoding) lines.push(`encoding ${commit.encoding}`);
  if (commit.mergetag) lines.push(`mergetag ${encodeHeaderValue(commit.mergetag)}`);
  if (commit.gpgsig) lines.push(`gpgsig ${encodeHeaderValue(commit.gpgsig)}`);
  for (const [key, value] of Object.entries(commit.extraHeaders ?? {})) {
    if (!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(key)) throw new TypeError(`invalid commit header: ${key}`);
    lines.push(`${key} ${encodeHeaderValue(value)}`);
  }
  const message = commit.message ?? '';
  const body = `${lines.join('\n')}\n\n${message}`;
  return Buffer.from(body.endsWith('\n') || message === '' ? body : `${body}\n`, 'utf8');
}

export function parseCommit(payload) {
  const text = toBuffer(payload).toString('utf8');
  const separator = text.indexOf('\n\n');
  const headerText = separator < 0 ? text : text.slice(0, separator);
  const message = separator < 0 ? '' : text.slice(separator + 2);
  const lines = headerText.split('\n');
  const commit = { tree: null, parents: [], author: null, committer: null, message, extraHeaders: {} };
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line === '') {
      index += 1;
      continue;
    }
    const space = line.indexOf(' ');
    if (space < 0) throw new Error(`corrupt commit header: ${line}`);
    const key = line.slice(0, space);
    const { value, nextIndex } = decodeHeaderContinuation(lines, index);
    index = nextIndex;
    if (key === 'tree') commit.tree = assertOid(value.trim(), 'tree oid');
    else if (key === 'parent') commit.parents.push(assertOid(value.trim(), 'parent oid'));
    else if (key === 'author') commit.author = parseIdent(value);
    else if (key === 'committer') commit.committer = parseIdent(value);
    else if (key === 'encoding') commit.encoding = value;
    else if (key === 'gpgsig') commit.gpgsig = value;
    else if (key === 'mergetag') commit.mergetag = value;
    else commit.extraHeaders[key] = value;
  }
  if (!commit.tree) throw new Error('corrupt commit: missing tree');
  if (!commit.author) throw new Error('corrupt commit: missing author');
  if (!commit.committer) commit.committer = commit.author;
  commit.subject = message.split('\n')[0] ?? '';
  commit.body = message.split('\n').slice(1).join('\n').replace(/^\n/, '');
  return commit;
}

export function commitOid(commit) {
  return hashObject('commit', serializeCommit(commit));
}

export function serializeTag(tag) {
  if (!tag || typeof tag !== 'object') throw new TypeError('tag must be an object');
  const object = assertOid(tag.object, 'tagged object oid');
  const type = tag.type ?? 'commit';
  if (!['blob', 'tree', 'commit', 'tag'].includes(type)) throw new TypeError(`invalid tag target type: ${type}`);
  const name = String(tag.tag ?? tag.name ?? '');
  if (name.length === 0 || /[\s~^:?*[\\]/.test(name)) throw new TypeError(`invalid tag name: ${name}`);
  const lines = [`object ${object}`, `type ${type}`, `tag ${name}`];
  if (tag.tagger) lines.push(`tagger ${formatIdent(tag.tagger)}`);
  for (const [key, value] of Object.entries(tag.extraHeaders ?? {})) lines.push(`${key} ${encodeHeaderValue(value)}`);
  const message = tag.message ?? '';
  const body = `${lines.join('\n')}\n\n${message}`;
  return Buffer.from(body.endsWith('\n') || message === '' ? body : `${body}\n`, 'utf8');
}

export function parseTag(payload) {
  const text = toBuffer(payload).toString('utf8');
  const separator = text.indexOf('\n\n');
  const headerText = separator < 0 ? text : text.slice(0, separator);
  const message = separator < 0 ? '' : text.slice(separator + 2);
  const tag = { object: null, type: null, tag: null, tagger: null, message, extraHeaders: {} };
  const lines = headerText.split('\n');
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line === '') {
      index += 1;
      continue;
    }
    const space = line.indexOf(' ');
    if (space < 0) throw new Error(`corrupt tag header: ${line}`);
    const key = line.slice(0, space);
    const { value, nextIndex } = decodeHeaderContinuation(lines, index);
    index = nextIndex;
    if (key === 'object') tag.object = assertOid(value.trim());
    else if (key === 'type') tag.type = value.trim();
    else if (key === 'tag') tag.tag = value.trim();
    else if (key === 'tagger') tag.tagger = parseIdent(value);
    else tag.extraHeaders[key] = value;
  }
  if (!tag.object || !tag.type || !tag.tag) throw new Error('corrupt tag: missing object/type/tag');
  tag.name = tag.tag;
  tag.subject = message.split('\n')[0] ?? '';
  return tag;
}

export function tagOid(tag) {
  return hashObject('tag', serializeTag(tag));
}

export function serializeObject(type, value) {
  if (type === 'blob') return serializeBlob(value);
  if (type === 'tree') return Buffer.isBuffer(value) || value instanceof Uint8Array ? toBuffer(value) : serializeTree(value);
  if (type === 'commit') return Buffer.isBuffer(value) || value instanceof Uint8Array ? toBuffer(value) : serializeCommit(value);
  if (type === 'tag') return Buffer.isBuffer(value) || value instanceof Uint8Array ? toBuffer(value) : serializeTag(value);
  throw new TypeError(`invalid object type: ${type}`);
}

export function parseObject(type, payload) {
  const bytes = toBuffer(payload);
  if (type === 'blob') return bytes;
  if (type === 'tree') return parseTree(bytes);
  if (type === 'commit') return parseCommit(bytes);
  if (type === 'tag') return parseTag(bytes);
  throw new TypeError(`invalid object type: ${type}`);
}

export function referencedOids(type, payload) {
  if (type === 'tree') return parseTree(payload).map((entry) => entry.oid);
  if (type === 'commit') {
    const commit = parseCommit(payload);
    return [commit.tree, ...commit.parents];
  }
  if (type === 'tag') return [parseTag(payload).object];
  return [];
}

export function peelTagChain(readObject, oid) {
  let current = assertOid(oid);
  const seen = new Set();
  while (true) {
    if (seen.has(current)) throw new Error(`tag cycle at ${current}`);
    seen.add(current);
    const object = readObject(current);
    if (object.type !== 'tag') return { oid: current, type: object.type, payload: object.payload };
    current = parseTag(object.payload).object;
  }
}
