import { createHash, randomBytes } from 'node:crypto';
export function parsePop3Command(line) {
  const raw = String(line).replace(/\r\n$/, '').replace(/\n$/, '');
  const trimmed = raw.trim();
  const space = trimmed.indexOf(' ');
  const verb = (space >= 0 ? trimmed.slice(0, space) : trimmed).toUpperCase();
  const arg = space >= 0 ? trimmed.slice(space + 1).trim() : '';
  const args = arg === '' ? [] : arg.split(/\s+/);
  return { verb, arg, args, raw };
}
export function parsePop3Response(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const first = lines[0] || '';
  let ok = null;
  let message = '';
  if (first.startsWith('+OK')) {
    ok = true;
    message = first.slice(3).trim();
  } else if (first.startsWith('-ERR')) {
    ok = false;
    message = first.slice(4).trim();
  } else {
    throw new SyntaxError('malformed POP3 response: ' + first);
  }
  const bodyLines = [];
  let multiline = false;
  for (const line of lines.slice(1)) {
    if (line === '.') { multiline = true; break; }
    bodyLines.push(line.startsWith('..') ? line.slice(1) : line);
  }
  return { ok, message, lines: bodyLines, multiline };
}
export function dotStuffPop3(text) {
  return String(text).replace(/\r\n/g, '\n').split('\n')
    .map((line) => (line.startsWith('.') ? '.' + line : line)).join('\r\n');
}
export function apopDigest(timestamp, password) {
  return createHash('md5').update(String(timestamp) + String(password)).digest('hex');
}
export class Pop3Mailbox {
  constructor(messages = []) {
    this.messages = messages.map((message, index) => this.normalize(message, index));
  }
  normalize(message, index) {
    if (typeof message === 'string') {
      return { raw: message, uidl: 'msg-' + (index + 1) + '-' + createHash('md5').update(message).digest('hex').slice(0, 12), deleted: false };
    }
    return {
      raw: message.raw,
      uidl: message.uidl || 'msg-' + (index + 1) + '-' + randomBytes(6).toString('hex'),
      deleted: false,
    };
  }
  add(raw, uidl) {
    const message = this.normalize(uidl ? { raw, uidl } : raw, this.messages.length);
    this.messages.push(message);
    return message;
  }
  get active() {
    return this.messages.filter((m) => !m.deleted);
  }
  totalSize() {
    return this.active.reduce((sum, m) => sum + Buffer.byteLength(m.raw, 'utf8'), 0);
  }
  get(number) {
    return this.messages[number - 1] || null;
  }
  purgeDeleted() {
    const before = this.messages.length;
    this.messages = this.messages.filter((m) => !m.deleted);
    return before - this.messages.length;
  }
}
export class Pop3Server {
  constructor(options = {}) {
    this.hostname = options.hostname || 'pop3.example.com';
    this.users = options.users || {};
    this.mailboxes = options.mailboxes || {};
    this.defaultMailbox = options.mailbox || new Pop3Mailbox(options.messages || []);
    this.state = 'authorization';
    this.user = null;
    this.mailbox = null;
    this.timestamp = '<' + randomBytes(6).toString('hex') + '.' + Date.now() + '@' + this.hostname + '>';
    this.buffer = '';
    this.closed = false;
  }
  greeting() {
    return '+OK ' + this.hostname + ' POP3 ready ' + this.timestamp + '\r\n';
  }
  capabilities() {
    return ['TOP', 'USER', 'UIDL', 'RESP-CODES', 'PIPELINING', 'EXPIRE NEVER', 'IMPLEMENTATION TempleOS-paw-net14'];
  }
  feed(chunk) {
    this.buffer += String(chunk);
    const replies = [];
    while (true) {
      const newline = this.buffer.indexOf('\n');
      if (newline < 0) break;
      const line = this.buffer.slice(0, newline + 1);
      this.buffer = this.buffer.slice(newline + 1);
      const reply = this.handleLine(line);
      if (reply) replies.push(reply);
      if (this.closed) break;
    }
    return replies.join('');
  }
  ok(message = '') {
    return '+OK' + (message ? ' ' + message : '') + '\r\n';
  }
  err(message = 'error') {
    return '-ERR ' + message + '\r\n';
  }
  handleLine(rawLine) {
    const { verb, args, arg } = parsePop3Command(rawLine);
    if (verb === '') return this.err('empty command');
    if (verb === 'CAPA') {
      return this.ok('capability list follows') + this.capabilities().join('\r\n') + '\r\n.\r\n';
    }
    if (verb === 'QUIT') return this.handleQuit();
    if (verb === 'NOOP') {
      if (this.state !== 'transaction') return this.err('not authenticated');
      return this.ok();
    }
    if (this.state === 'authorization') {
      switch (verb) {
        case 'USER': return this.handleUser(args[0]);
        case 'PASS': return this.handlePass(arg);
        case 'APOP': return this.handleApop(args[0], args[1]);
        case 'AUTH': return this.handleAuth(args[0]);
        default: return this.err('command not valid in authorization state');
      }
    }
    if (this.state === 'transaction') {
      switch (verb) {
        case 'STAT': return this.handleStat();
        case 'LIST': return this.handleList(args[0]);
        case 'RETR': return this.handleRetr(args[0]);
        case 'DELE': return this.handleDele(args[0]);
        case 'RSET': return this.handleRset();
        case 'TOP': return this.handleTop(args[0], args[1]);
        case 'UIDL': return this.handleUidl(args[0]);
        default: return this.err('unknown command');
      }
    }
    return this.err('session closed');
  }
  handleUser(username) {
    if (!username) return this.err('USER requires a name');
    this.pendingUser = username;
    return this.ok('user accepted, send PASS');
  }
  handlePass(password) {
    if (!this.pendingUser) return this.err('send USER first');
    const username = this.pendingUser;
    if (this.users[username] !== undefined && this.users[username] === password) {
      return this.enterTransaction(username);
    }
    if (Object.keys(this.users).length === 0) return this.enterTransaction(username);
    this.pendingUser = null;
    return this.err('authentication failed');
  }
  handleApop(username, digest) {
    if (!username || !digest) return this.err('APOP requires user and digest');
    const password = this.users[username];
    if (password === undefined) return this.err('authentication failed');
    if (apopDigest(this.timestamp, password) !== digest.toLowerCase()) {
      return this.err('authentication failed');
    }
    return this.enterTransaction(username);
  }
  handleAuth(mechanism) {
    if (!mechanism) return this.ok('mechanism list follows') + 'PLAIN\r\n.\r\n';
    return this.err('unsupported mechanism');
  }
  enterTransaction(username) {
    this.user = username;
    this.mailbox = this.mailboxes[username] || this.defaultMailbox;
    this.state = 'transaction';
    const count = this.mailbox.active.length;
    const size = this.mailbox.totalSize();
    return this.ok(username + ' has ' + count + ' messages (' + size + ' octets)');
  }
  resolveMessage(numberText) {
    const number = Number(numberText);
    if (!Number.isInteger(number) || number < 1) return { error: 'invalid message number' };
    const message = this.mailbox.get(number);
    if (!message) return { error: 'no such message' };
    if (message.deleted) return { error: 'message ' + number + ' already deleted' };
    return { message, number };
  }
  handleStat() {
    return this.ok(this.mailbox.active.length + ' ' + this.mailbox.totalSize());
  }
  handleList(numberText) {
    if (numberText !== undefined) {
      const resolved = this.resolveMessage(numberText);
      if (resolved.error) return this.err(resolved.error);
      return this.ok(resolved.number + ' ' + Buffer.byteLength(resolved.message.raw, 'utf8'));
    }
    let out = this.ok(this.mailbox.active.length + ' messages (' + this.mailbox.totalSize() + ' octets)');
    this.mailbox.messages.forEach((message, index) => {
      if (!message.deleted) out += (index + 1) + ' ' + Buffer.byteLength(message.raw, 'utf8') + '\r\n';
    });
    return out + '.\r\n';
  }
  handleRetr(numberText) {
    const resolved = this.resolveMessage(numberText);
    if (resolved.error) return this.err(resolved.error);
    const raw = resolved.message.raw.replace(/\r\n/g, '\n').replace(/\n$/, '');
    return this.ok(Buffer.byteLength(resolved.message.raw, 'utf8') + ' octets')
      + dotStuffPop3(raw) + '\r\n.\r\n';
  }
  handleDele(numberText) {
    const resolved = this.resolveMessage(numberText);
    if (resolved.error) return this.err(resolved.error);
    resolved.message.deleted = true;
    return this.ok('message ' + resolved.number + ' deleted');
  }
  handleRset() {
    for (const message of this.mailbox.messages) message.deleted = false;
    return this.ok('mailbox has ' + this.mailbox.active.length + ' messages');
  }
  handleTop(numberText, linesText) {
    const resolved = this.resolveMessage(numberText);
    if (resolved.error) return this.err(resolved.error);
    const lineCount = Number(linesText || 0);
    if (!Number.isInteger(lineCount) || lineCount < 0) return this.err('invalid line count');
    const normalized = resolved.message.raw.replace(/\r\n/g, '\n');
    const splitAt = normalized.indexOf('\n\n');
    const header = splitAt >= 0 ? normalized.slice(0, splitAt) : normalized;
    const body = splitAt >= 0 ? normalized.slice(splitAt + 2) : '';
    const bodyLines = body.split('\n').slice(0, lineCount);
    const content = header + '\n\n' + bodyLines.join('\n');
    return this.ok('top of message follows') + dotStuffPop3(content.replace(/\n$/, '')) + '\r\n.\r\n';
  }
  handleUidl(numberText) {
    if (numberText !== undefined) {
      const resolved = this.resolveMessage(numberText);
      if (resolved.error) return this.err(resolved.error);
      return this.ok(resolved.number + ' ' + resolved.message.uidl);
    }
    let out = this.ok('unique-id listing follows');
    this.mailbox.messages.forEach((message, index) => {
      if (!message.deleted) out += (index + 1) + ' ' + message.uidl + '\r\n';
    });
    return out + '.\r\n';
  }
  handleQuit() {
    if (this.state === 'transaction' && this.mailbox) {
      const purged = this.mailbox.purgeDeleted();
      this.state = 'update';
      this.closed = true;
      return this.ok('signing off, ' + purged + ' messages removed');
    }
    this.state = 'update';
    this.closed = true;
    return this.ok('signing off');
  }
}
export class Pop3Error extends Error {
  constructor(message, response) {
    super(message);
    this.name = 'Pop3Error';
    this.response = response;
  }
}
export class Pop3Client {
  constructor(options = {}) {
    this.server = options.server || null;
    this.transcript = [];
    this.timestamp = null;
  }
  attach(server) {
    this.server = server;
    return this;
  }
  readGreeting() {
    const text = this.server.greeting();
    this.transcript.push({ direction: 'S', line: text.trim() });
    const response = parsePop3Response(text);
    const match = /(<[^>]+>)\s*$/.exec(response.message);
    this.timestamp = match ? match[1] : null;
    return response;
  }
  command(line, multiline = false) {
    if (!this.server) throw new Error('POP3 client has no server');
    this.transcript.push({ direction: 'C', line });
    const text = this.server.feed(line + '\r\n');
    this.transcript.push({ direction: 'S', line: text.trim() });
    const response = parsePop3Response(text);
    if (!response.ok) throw new Pop3Error(response.message || 'POP3 error', response);
    if (multiline && !response.multiline && response.lines.length === 0) {
      return response;
    }
    return response;
  }
  user(username) { return this.command('USER ' + username); }
  pass(password) { return this.command('PASS ' + password); }
  login(username, password) {
    this.user(username);
    return this.pass(password);
  }
  apop(username, password) {
    if (!this.timestamp) throw new Error('no APOP timestamp in greeting');
    return this.command('APOP ' + username + ' ' + apopDigest(this.timestamp, password));
  }
  capa() {
    const response = this.command('CAPA', true);
    return response.lines;
  }
  stat() {
    const response = this.command('STAT');
    const [count, size] = response.message.split(/\s+/).map(Number);
    return { count, size };
  }
  list(number) {
    if (number !== undefined) {
      const response = this.command('LIST ' + number);
      const [n, size] = response.message.split(/\s+/).map(Number);
      return { number: n, size };
    }
    const response = this.command('LIST', true);
    return response.lines.map((line) => {
      const [n, size] = line.split(/\s+/).map(Number);
      return { number: n, size };
    });
  }
  retr(number) {
    const response = this.command('RETR ' + number, true);
    return response.lines.join('\r\n') + '\r\n';
  }
  dele(number) { return this.command('DELE ' + number); }
  rset() { return this.command('RSET'); }
  noop() { return this.command('NOOP'); }
  top(number, lines = 0) {
    const response = this.command('TOP ' + number + ' ' + lines, true);
    return response.lines.join('\r\n');
  }
  uidl(number) {
    if (number !== undefined) {
      const response = this.command('UIDL ' + number);
      const [n, uidl] = response.message.split(/\s+/);
      return { number: Number(n), uidl };
    }
    const response = this.command('UIDL', true);
    return response.lines.map((line) => {
      const [n, uidl] = line.split(/\s+/);
      return { number: Number(n), uidl };
    });
  }
  quit() { return this.command('QUIT'); }
  downloadAll({ deleteAfter = false } = {}) {
    const listing = this.list();
    const uidls = this.uidl();
    const uidlByNumber = new Map(uidls.map((entry) => [entry.number, entry.uidl]));
    const messages = [];
    for (const entry of listing) {
      messages.push({ number: entry.number, size: entry.size, uidl: uidlByNumber.get(entry.number), raw: this.retr(entry.number) });
      if (deleteAfter) this.dele(entry.number);
    }
    return messages;
  }
}
export function syncPop3ToStore({ client, store, mailbox = 'INBOX', seenUidls = new Set(), deleteAfter = false }) {
  const uidls = client.uidl();
  const imported = [];
  for (const entry of uidls) {
    if (seenUidls.has(entry.uidl)) continue;
    const raw = client.retr(entry.number);
    const stored = store.append(mailbox, raw, [], new Date());
    seenUidls.add(entry.uidl);
    imported.push({ uidl: entry.uidl, uid: stored.uid });
    if (deleteAfter) client.dele(entry.number);
  }
  return { imported, seenUidls };
}
