import { createHash, randomBytes } from 'node:crypto';
import { parsePath, formatPath, isValidDomain, isValidMailbox } from './address.mjs';
import { toCrlf } from './mime.mjs';
export const SMTP_VERBS = ['HELO', 'EHLO', 'MAIL', 'RCPT', 'DATA', 'RSET', 'NOOP', 'QUIT', 'VRFY', 'EXPN', 'HELP', 'AUTH', 'STARTTLS', 'TURN', 'ETRN', 'BDAT'];
export const ENHANCED_CODES = {
  '2.0.0': 'Other or undefined success',
  '2.1.0': 'Other address status',
  '2.1.5': 'Destination address valid',
  '2.5.0': 'Other or undefined protocol status',
  '2.7.0': 'Other or undefined security status',
  '4.2.0': 'Other or undefined mailbox status',
  '4.2.2': 'Mailbox full',
  '4.4.7': 'Delivery time expired',
  '4.7.0': 'Other or undefined security status',
  '5.0.0': 'Other or undefined permanent failure',
  '5.1.0': 'Other address status',
  '5.1.1': 'Bad destination mailbox address',
  '5.1.2': 'Bad destination system address',
  '5.1.3': 'Bad destination mailbox address syntax',
  '5.2.2': 'Mailbox full',
  '5.3.4': 'Message too big for system',
  '5.4.4': 'Unable to route',
  '5.5.0': 'Other or undefined protocol status',
  '5.5.1': 'Invalid command',
  '5.5.2': 'Syntax error',
  '5.5.3': 'Too many recipients',
  '5.5.4': 'Invalid command arguments',
  '5.7.0': 'Other or undefined security status',
  '5.7.1': 'Delivery not authorized',
  '5.7.26': 'Multiple authentication checks failed',
};
export function describeEnhancedCode(code) {
  return ENHANCED_CODES[code] || 'Unknown enhanced status';
}
export function classifyReplyCode(code) {
  if (code >= 200 && code < 300) return 'success';
  if (code >= 300 && code < 400) return 'intermediate';
  if (code >= 400 && code < 500) return 'transient';
  if (code >= 500 && code < 600) return 'permanent';
  return 'unknown';
}
export function parseEsmtpParams(text) {
  const params = {};
  const order = [];
  const trimmed = String(text || '').trim();
  if (trimmed === '') return { params, order };
  for (const token of trimmed.split(/\s+/)) {
    const eq = token.indexOf('=');
    if (eq >= 0) {
      const key = token.slice(0, eq).toUpperCase();
      const value = token.slice(eq + 1);
      params[key] = value;
      order.push(key);
    } else {
      const key = token.toUpperCase();
      params[key] = true;
      order.push(key);
    }
  }
  return { params, order };
}
export function formatEsmtpParams(params) {
  const parts = [];
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (value === true) parts.push(key.toUpperCase());
    else parts.push(key.toUpperCase() + '=' + value);
  }
  return parts.join(' ');
}
export function parseMailFromArg(arg) {
  const match = /^FROM:\s*(<[^>]*>)\s*(.*)$/i.exec(String(arg || '').trim());
  if (!match) throw new SyntaxError('MAIL requires FROM:<path>');
  const path = parsePath(match[1]);
  const { params } = parseEsmtpParams(match[2]);
  const result = { path, address: path.address, params };
  if (params.SIZE !== undefined) {
    result.size = Number(params.SIZE);
    if (!Number.isInteger(result.size) || result.size < 0) throw new SyntaxError('invalid SIZE parameter');
  }
  if (params.BODY !== undefined) {
    const body = String(params.BODY).toUpperCase();
    if (!['7BIT', '8BITMIME', 'BINARYMIME'].includes(body)) throw new SyntaxError('invalid BODY parameter');
    result.body = body;
  }
  if (params.RET !== undefined) {
    const ret = String(params.RET).toUpperCase();
    if (!['FULL', 'HDRS'].includes(ret)) throw new SyntaxError('invalid RET parameter');
    result.ret = ret;
  }
  if (params.ENVID !== undefined) result.envid = decodeXtext(String(params.ENVID));
  result.smtputf8 = params.SMTPUTF8 !== undefined;
  return result;
}
export function parseRcptToArg(arg) {
  const match = /^TO:\s*(<[^>]*>)\s*(.*)$/i.exec(String(arg || '').trim());
  if (!match) throw new SyntaxError('RCPT requires TO:<path>');
  const path = parsePath(match[1]);
  const { params } = parseEsmtpParams(match[2]);
  const result = { path, address: path.address, params };
  if (params.NOTIFY !== undefined) {
    const notify = String(params.NOTIFY).toUpperCase().split(',');
    for (const value of notify) {
      if (!['NEVER', 'SUCCESS', 'FAILURE', 'DELAY'].includes(value)) throw new SyntaxError('invalid NOTIFY value');
    }
    if (notify.includes('NEVER') && notify.length > 1) throw new SyntaxError('NOTIFY=NEVER cannot combine');
    result.notify = notify;
  }
  if (params.ORCPT !== undefined) result.orcpt = decodeXtext(String(params.ORCPT));
  return result;
}
export function encodeXtext(text) {
  let out = '';
  for (const byte of Buffer.from(String(text), 'utf8')) {
    if (byte >= 33 && byte <= 126 && byte !== 43 && byte !== 61) out += String.fromCharCode(byte);
    else out += '+' + byte.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}
export function decodeXtext(text) {
  const bytes = [];
  const value = String(text);
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '+' && /^[0-9A-Fa-f]{2}$/.test(value.slice(i + 1, i + 3))) {
      bytes.push(parseInt(value.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(value.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}
export function parseSmtpCommand(line) {
  const raw = String(line).replace(/\r\n$/, '').replace(/\n$/, '');
  if (raw.length > 512) throw new SyntaxError('command line too long');
  const trimmed = raw.trim();
  if (trimmed === '') return { verb: '', arg: '', raw };
  const space = trimmed.indexOf(' ');
  const verb = (space >= 0 ? trimmed.slice(0, space) : trimmed).toUpperCase();
  const arg = space >= 0 ? trimmed.slice(space + 1).trim() : '';
  const command = { verb, arg, raw };
  if (verb === 'HELO' || verb === 'EHLO') command.domain = arg;
  if (verb === 'MAIL') command.mailFrom = parseMailFromArg(arg);
  if (verb === 'RCPT') command.rcptTo = parseRcptToArg(arg);
  if (verb === 'AUTH') {
    const parts = arg.split(/\s+/).filter(Boolean);
    command.mechanism = (parts[0] || '').toUpperCase();
    command.initialResponse = parts[1] || null;
  }
  if (verb === 'VRFY' || verb === 'EXPN') command.target = arg;
  if (verb === 'BDAT') {
    const parts = arg.split(/\s+/);
    command.chunkSize = Number(parts[0]);
    command.last = (parts[1] || '').toUpperCase() === 'LAST';
  }
  return command;
}
export function formatSmtpCommand(verb, arg) {
  const upper = String(verb).toUpperCase();
  return arg ? upper + ' ' + arg : upper;
}
export function formatMailFrom(address, params = {}) {
  const path = address ? '<' + address + '>' : '<>';
  const suffix = formatEsmtpParams(params);
  return 'MAIL FROM:' + path + (suffix ? ' ' + suffix : '');
}
export function formatRcptTo(address, params = {}) {
  const suffix = formatEsmtpParams(params);
  return 'RCPT TO:<' + address + '>' + (suffix ? ' ' + suffix : '');
}
export function formatSmtpReply(code, lines, enhanced) {
  const list = Array.isArray(lines) ? lines : [lines];
  const prefix = enhanced ? enhanced + ' ' : '';
  return list.map((line, index) => {
    const separator = index === list.length - 1 ? ' ' : '-';
    const text = index === 0 && enhanced ? prefix + line : line;
    return String(code) + separator + text;
  }).join('\r\n') + '\r\n';
}
export function parseSmtpReply(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n').filter((line) => line !== '');
  if (lines.length === 0) throw new SyntaxError('empty SMTP reply');
  let code = null;
  const texts = [];
  let complete = false;
  for (const line of lines) {
    const match = /^(\d{3})([ -])(.*)$/.exec(line) || /^(\d{3})$/.exec(line);
    if (!match) throw new SyntaxError('malformed SMTP reply line: ' + line);
    const lineCode = Number(match[1]);
    if (code === null) code = lineCode;
    if (lineCode !== code) throw new SyntaxError('multiline reply code mismatch');
    const separator = match[2] || ' ';
    texts.push(match[3] || '');
    complete = separator === ' ';
  }
  let enhanced = null;
  const first = texts[0] || '';
  const enhancedMatch = /^([245]\.\d{1,3}\.\d{1,3})\s+(.*)$/.exec(first);
  if (enhancedMatch) {
    enhanced = enhancedMatch[1];
    texts[0] = enhancedMatch[2];
  }
  return {
    code, lines: texts, text: texts.join('\n'), enhanced, complete,
    classification: classifyReplyCode(code),
  };
}
export function isCompleteReply(text) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n').filter(Boolean);
  if (lines.length === 0) return false;
  return /^\d{3}( |$)/.test(lines[lines.length - 1]);
}
export function dotStuff(data) {
  const text = toCrlf(String(data));
  return text.split('\r\n').map((line) => (line.startsWith('.') ? '.' + line : line)).join('\r\n');
}
export function dotUnstuff(data) {
  const text = toCrlf(String(data));
  return text.split('\r\n').map((line) => (line.startsWith('..') ? line.slice(1) : line)).join('\r\n');
}
export function parseEhloResponse(reply) {
  const parsed = typeof reply === 'string' ? parseSmtpReply(reply) : reply;
  const extensions = new Map();
  let greetingDomain = null;
  parsed.lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (index === 0) {
      greetingDomain = trimmed.split(/\s+/)[0] || null;
      const rest = trimmed.slice((greetingDomain || '').length).trim();
      if (rest === '') return;
    }
    const space = trimmed.indexOf(' ');
    const name = (space >= 0 ? trimmed.slice(0, space) : trimmed).toUpperCase();
    const value = space >= 0 ? trimmed.slice(space + 1).trim() : '';
    if (index === 0 && !SMTP_VERBS.includes(name) && value === '' && !/^[A-Z0-9-]+$/.test(name)) return;
    if (index === 0 && name === (greetingDomain || '').toUpperCase()) return;
    extensions.set(name, value);
  });
  return { domain: greetingDomain, extensions };
}
export function authPlainResponse(username, password, authzid = '') {
  return Buffer.from(authzid + '\0' + username + '\0' + password, 'utf8').toString('base64');
}
export function parseAuthPlain(payload) {
  const decoded = Buffer.from(String(payload), 'base64').toString('utf8');
  const parts = decoded.split('\0');
  if (parts.length !== 3) throw new SyntaxError('malformed AUTH PLAIN payload');
  return { authzid: parts[0], username: parts[1], password: parts[2] };
}
export function cramMd5Response(username, password, challengeBase64) {
  const challenge = Buffer.from(String(challengeBase64), 'base64');
  const digest = createHash('md5');
  const blockSize = 64;
  let key = Buffer.from(String(password), 'utf8');
  if (key.length > blockSize) key = createHash('md5').update(key).digest();
  const ipad = Buffer.alloc(blockSize, 0x36);
  const opad = Buffer.alloc(blockSize, 0x5c);
  for (let i = 0; i < key.length; i++) {
    ipad[i] ^= key[i];
    opad[i] ^= key[i];
  }
  const inner = createHash('md5').update(ipad).update(challenge).digest();
  const outer = createHash('md5').update(opad).update(inner).digest('hex');
  void digest;
  return Buffer.from(username + ' ' + outer, 'utf8').toString('base64');
}
export class SmtpError extends Error {
  constructor(message, reply) {
    super(message);
    this.name = 'SmtpError';
    this.reply = reply || null;
    this.code = reply ? reply.code : null;
    this.enhanced = reply ? reply.enhanced : null;
    this.classification = reply ? reply.classification : 'unknown';
  }
}
export class SmtpServer {
  constructor(options = {}) {
    this.hostname = options.hostname || 'mail.example.com';
    this.banner = options.banner || this.hostname + ' ESMTP TempleOS-paw ready';
    this.maxSize = options.maxSize || 20 * 1024 * 1024;
    this.maxRecipients = options.maxRecipients || 100;
    this.requireAuth = Boolean(options.requireAuth);
    this.requireTls = Boolean(options.requireTls);
    this.users = options.users || {};
    this.lists = options.lists || {};
    this.knownUsers = options.knownUsers || null;
    this.onMessage = options.onMessage || null;
    this.acceptDomains = options.acceptDomains || null;
    this.messages = [];
    this.resetSession();
  }
  resetSession() {
    this.greeted = false;
    this.heloDomain = null;
    this.extended = false;
    this.authenticatedUser = null;
    this.tlsActive = false;
    this.mailFrom = null;
    this.mailParams = {};
    this.recipients = [];
    this.dataMode = false;
    this.dataBuffer = [];
    this.authState = null;
    this.closed = false;
    this.buffer = '';
    this.chunkBuffer = null;
  }
  greeting() {
    return formatSmtpReply(220, this.banner, '2.0.0');
  }
  extensions() {
    const ext = [
      ['SIZE', String(this.maxSize)],
      ['8BITMIME', ''],
      ['SMTPUTF8', ''],
      ['PIPELINING', ''],
      ['ENHANCEDSTATUSCODES', ''],
      ['DSN', ''],
      ['CHUNKING', ''],
      ['HELP', ''],
      ['VRFY', ''],
    ];
    if (!this.tlsActive) ext.push(['STARTTLS', '']);
    const mechanisms = this.tlsActive || !this.requireTls ? 'PLAIN LOGIN CRAM-MD5' : 'CRAM-MD5';
    ext.push(['AUTH', mechanisms]);
    return ext;
  }
  resetTransaction() {
    this.mailFrom = null;
    this.mailParams = {};
    this.recipients = [];
    this.dataMode = false;
    this.dataBuffer = [];
    this.chunkBuffer = null;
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
  handleLine(rawLine) {
    const line = String(rawLine).replace(/\r\n$/, '').replace(/\n$/, '');
    if (this.dataMode) return this.handleDataLine(line);
    if (this.authState) return this.handleAuthLine(line);
    if (line.trim() === '') return formatSmtpReply(500, 'Empty command', '5.5.2');
    let command;
    try {
      command = parseSmtpCommand(line);
    } catch (error) {
      return formatSmtpReply(501, error.message, '5.5.4');
    }
    switch (command.verb) {
      case 'HELO': return this.handleHelo(command, false);
      case 'EHLO': return this.handleHelo(command, true);
      case 'MAIL': return this.handleMail(command);
      case 'RCPT': return this.handleRcpt(command);
      case 'DATA': return this.handleDataCommand();
      case 'BDAT': return this.handleBdat(command);
      case 'RSET':
        this.resetTransaction();
        return formatSmtpReply(250, 'Reset state', '2.0.0');
      case 'NOOP':
        return formatSmtpReply(250, 'OK', '2.0.0');
      case 'QUIT':
        this.closed = true;
        return formatSmtpReply(221, this.hostname + ' closing connection', '2.0.0');
      case 'VRFY': return this.handleVrfy(command);
      case 'EXPN': return this.handleExpn(command);
      case 'HELP': return this.handleHelp(command);
      case 'AUTH': return this.handleAuth(command);
      case 'STARTTLS': return this.handleStartTls();
      case 'ETRN':
        return formatSmtpReply(250, 'Queue run started for ' + (command.arg || ''), '2.0.0');
      case 'TURN':
        return formatSmtpReply(502, 'TURN not implemented', '5.5.1');
      default:
        return formatSmtpReply(500, 'Unrecognized command', '5.5.1');
    }
  }
  handleHelo(command, extended) {
    const domain = command.domain || '';
    if (domain === '' || (!isValidDomain(domain) && !domain.startsWith('['))) {
      return formatSmtpReply(501, 'HELO requires a valid domain', '5.5.4');
    }
    this.greeted = true;
    this.heloDomain = domain;
    this.extended = extended;
    this.resetTransaction();
    if (!extended) return formatSmtpReply(250, this.hostname + ' greets ' + domain, '2.0.0');
    const lines = [this.hostname + ' greets ' + domain];
    for (const [name, value] of this.extensions()) {
      lines.push(value ? name + ' ' + value : name);
    }
    return formatSmtpReply(250, lines, '2.0.0');
  }
  handleMail(command) {
    if (!this.greeted) return formatSmtpReply(503, 'Send HELO/EHLO first', '5.5.1');
    if (this.mailFrom !== null) return formatSmtpReply(503, 'Nested MAIL command', '5.5.1');
    if (this.requireTls && !this.tlsActive) return formatSmtpReply(530, 'Must issue STARTTLS first', '5.7.0');
    if (this.requireAuth && !this.authenticatedUser) return formatSmtpReply(530, 'Authentication required', '5.7.0');
    const mail = command.mailFrom;
    if (mail.size !== undefined && mail.size > this.maxSize) {
      return formatSmtpReply(552, 'Message size exceeds limit', '5.3.4');
    }
    if (mail.address !== '' && !isValidMailbox(mail.address)) {
      return formatSmtpReply(553, 'Invalid sender address', '5.1.3');
    }
    this.mailFrom = mail.address;
    this.mailParams = mail.params;
    this.recipients = [];
    return formatSmtpReply(250, 'Sender OK', '2.1.0');
  }
  handleRcpt(command) {
    if (this.mailFrom === null) return formatSmtpReply(503, 'MAIL FROM first', '5.5.1');
    if (this.recipients.length >= this.maxRecipients) {
      return formatSmtpReply(452, 'Too many recipients', '4.5.3');
    }
    const address = command.rcptTo.address;
    if (!isValidMailbox(address)) return formatSmtpReply(553, 'Invalid recipient address', '5.1.3');
    const domain = address.split('@').pop().toLowerCase();
    if (this.acceptDomains && !this.acceptDomains.map((d) => d.toLowerCase()).includes(domain)) {
      return formatSmtpReply(550, 'Relay access denied', '5.7.1');
    }
    if (this.knownUsers && !this.knownUsers.map((u) => u.toLowerCase()).includes(address.toLowerCase())) {
      return formatSmtpReply(550, 'User unknown', '5.1.1');
    }
    this.recipients.push({ address, params: command.rcptTo.params, notify: command.rcptTo.notify || null });
    return formatSmtpReply(250, 'Recipient OK', '2.1.5');
  }
  handleDataCommand() {
    if (this.mailFrom === null) return formatSmtpReply(503, 'MAIL FROM first', '5.5.1');
    if (this.recipients.length === 0) return formatSmtpReply(503, 'RCPT TO first', '5.5.1');
    this.dataMode = true;
    this.dataBuffer = [];
    return formatSmtpReply(354, 'End data with <CR><LF>.<CR><LF>');
  }
  handleDataLine(line) {
    if (line === '.') {
      this.dataMode = false;
      const data = dotUnstuff(this.dataBuffer.join('\r\n'));
      return this.acceptMessage(data);
    }
    const sizeSoFar = this.dataBuffer.join('\r\n').length + line.length;
    if (sizeSoFar > this.maxSize) {
      this.dataBuffer.push(line);
      return '';
    }
    this.dataBuffer.push(line);
    return '';
  }
  handleBdat(command) {
    if (this.mailFrom === null) return formatSmtpReply(503, 'MAIL FROM first', '5.5.1');
    if (!Number.isInteger(command.chunkSize) || command.chunkSize < 0) {
      return formatSmtpReply(501, 'Invalid BDAT chunk size', '5.5.4');
    }
    this.chunkBuffer = this.chunkBuffer || { remaining: 0, chunks: [], last: false };
    this.chunkBuffer.remaining = command.chunkSize;
    this.chunkBuffer.last = command.last;
    if (command.chunkSize === 0 && command.last) {
      const data = this.chunkBuffer.chunks.join('');
      this.chunkBuffer = null;
      return this.acceptMessage(data);
    }
    return formatSmtpReply(354, 'Send ' + command.chunkSize + ' octets');
  }
  feedChunk(data) {
    if (!this.chunkBuffer) throw new Error('BDAT chunk not expected');
    const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
    this.chunkBuffer.chunks.push(text.slice(0, this.chunkBuffer.remaining));
    this.chunkBuffer.remaining -= Math.min(text.length, this.chunkBuffer.remaining);
    if (this.chunkBuffer.remaining > 0) return '';
    if (this.chunkBuffer.last) {
      const full = this.chunkBuffer.chunks.join('');
      this.chunkBuffer = null;
      return this.acceptMessage(full);
    }
    const total = this.chunkBuffer.chunks.join('').length;
    this.chunkBuffer = { remaining: 0, chunks: this.chunkBuffer.chunks, last: false };
    return formatSmtpReply(250, total + ' octets received', '2.0.0');
  }
  acceptMessage(data) {
    if (Buffer.byteLength(data, 'utf8') > this.maxSize) {
      this.resetTransaction();
      return formatSmtpReply(552, 'Message too large', '5.3.4');
    }
    const message = {
      id: randomBytes(6).toString('hex'),
      mailFrom: this.mailFrom,
      recipients: this.recipients.map((r) => r.address),
      recipientDetails: [...this.recipients],
      data: toCrlf(data),
      heloDomain: this.heloDomain,
      authenticatedUser: this.authenticatedUser,
      tlsActive: this.tlsActive,
      receivedAt: new Date(),
      params: { ...this.mailParams },
    };
    if (this.onMessage) {
      const verdict = this.onMessage(message);
      if (verdict && verdict.reject) {
        this.resetTransaction();
        return formatSmtpReply(verdict.code || 550, verdict.message || 'Message rejected', verdict.enhanced || '5.7.1');
      }
    }
    this.messages.push(message);
    this.resetTransaction();
    return formatSmtpReply(250, 'Message accepted id=' + message.id, '2.0.0');
  }
  handleVrfy(command) {
    const target = (command.target || '').trim();
    if (target === '') return formatSmtpReply(501, 'VRFY requires an argument', '5.5.4');
    const bare = target.replace(/^<|>$/g, '');
    if (this.knownUsers && this.knownUsers.map((u) => u.toLowerCase()).includes(bare.toLowerCase())) {
      return formatSmtpReply(250, '<' + bare + '>', '2.1.5');
    }
    if (isValidMailbox(bare)) return formatSmtpReply(252, 'Cannot verify, will accept', '2.1.5');
    return formatSmtpReply(550, 'User unknown', '5.1.1');
  }
  handleExpn(command) {
    const name = (command.target || '').trim().toLowerCase();
    const members = this.lists[name];
    if (!members) return formatSmtpReply(550, 'List unknown', '5.1.1');
    return formatSmtpReply(250, members.map((member) => '<' + member + '>'), '2.1.5');
  }
  handleHelp(command) {
    const topic = (command.arg || '').trim().toUpperCase();
    const topics = {
      HELO: 'HELO domain - greet the server',
      EHLO: 'EHLO domain - extended greeting, lists extensions',
      MAIL: 'MAIL FROM:<path> [params] - start a transaction',
      RCPT: 'RCPT TO:<path> [params] - add a recipient',
      DATA: 'DATA - send message content ending with a lone dot',
      AUTH: 'AUTH mechanism - authenticate (PLAIN LOGIN CRAM-MD5)',
      STARTTLS: 'STARTTLS - upgrade the connection to TLS',
    };
    if (topic && topics[topic]) return formatSmtpReply(214, topics[topic], '2.0.0');
    return formatSmtpReply(214, 'Supported: ' + SMTP_VERBS.join(' '), '2.0.0');
  }
  handleStartTls() {
    if (this.tlsActive) return formatSmtpReply(503, 'TLS already active', '5.5.1');
    this.tlsActive = true;
    this.greeted = false;
    this.heloDomain = null;
    this.authenticatedUser = null;
    this.resetTransaction();
    return formatSmtpReply(220, 'Ready to start TLS', '2.0.0');
  }
  handleAuth(command) {
    if (!this.greeted) return formatSmtpReply(503, 'Send HELO/EHLO first', '5.5.1');
    if (this.authenticatedUser) return formatSmtpReply(503, 'Already authenticated', '5.5.1');
    const mechanism = command.mechanism;
    if (mechanism === 'PLAIN') {
      if (command.initialResponse) return this.finishAuthPlain(command.initialResponse);
      this.authState = { mechanism: 'PLAIN', step: 'response' };
      return formatSmtpReply(334, '');
    }
    if (mechanism === 'LOGIN') {
      if (command.initialResponse) {
        this.authState = { mechanism: 'LOGIN', step: 'password', username: Buffer.from(command.initialResponse, 'base64').toString('utf8') };
        return formatSmtpReply(334, Buffer.from('Password:').toString('base64'));
      }
      this.authState = { mechanism: 'LOGIN', step: 'username' };
      return formatSmtpReply(334, Buffer.from('Username:').toString('base64'));
    }
    if (mechanism === 'CRAM-MD5') {
      const challenge = '<' + randomBytes(8).toString('hex') + '.' + Date.now() + '@' + this.hostname + '>';
      this.authState = { mechanism: 'CRAM-MD5', step: 'response', challenge };
      return formatSmtpReply(334, Buffer.from(challenge).toString('base64'));
    }
    return formatSmtpReply(504, 'Unrecognized authentication type', '5.5.4');
  }
  handleAuthLine(line) {
    const state = this.authState;
    if (line.trim() === '*') {
      this.authState = null;
      return formatSmtpReply(501, 'Authentication cancelled', '5.5.4');
    }
    if (state.mechanism === 'PLAIN') {
      this.authState = null;
      return this.finishAuthPlain(line.trim());
    }
    if (state.mechanism === 'LOGIN' && state.step === 'username') {
      state.username = Buffer.from(line.trim(), 'base64').toString('utf8');
      state.step = 'password';
      return formatSmtpReply(334, Buffer.from('Password:').toString('base64'));
    }
    if (state.mechanism === 'LOGIN' && state.step === 'password') {
      const password = Buffer.from(line.trim(), 'base64').toString('utf8');
      this.authState = null;
      return this.checkCredentials(state.username, password);
    }
    if (state.mechanism === 'CRAM-MD5') {
      this.authState = null;
      const decoded = Buffer.from(line.trim(), 'base64').toString('utf8');
      const space = decoded.lastIndexOf(' ');
      if (space < 0) return formatSmtpReply(535, 'Authentication failed', '5.7.8');
      const username = decoded.slice(0, space);
      const digest = decoded.slice(space + 1).toLowerCase();
      const password = this.users[username];
      if (password === undefined) return formatSmtpReply(535, 'Authentication failed', '5.7.8');
      const expected = Buffer.from(cramMd5Response(username, password, Buffer.from(state.challenge).toString('base64')), 'base64').toString('utf8');
      const expectedDigest = expected.slice(expected.lastIndexOf(' ') + 1).toLowerCase();
      if (digest !== expectedDigest) return formatSmtpReply(535, 'Authentication failed', '5.7.8');
      this.authenticatedUser = username;
      return formatSmtpReply(235, 'Authentication successful', '2.7.0');
    }
    this.authState = null;
    return formatSmtpReply(501, 'Authentication error', '5.5.4');
  }
  finishAuthPlain(payload) {
    let parsed;
    try {
      parsed = parseAuthPlain(payload);
    } catch {
      return formatSmtpReply(501, 'Malformed AUTH PLAIN', '5.5.4');
    }
    return this.checkCredentials(parsed.username, parsed.password);
  }
  checkCredentials(username, password) {
    if (this.users[username] !== undefined && this.users[username] === password) {
      this.authenticatedUser = username;
      return formatSmtpReply(235, 'Authentication successful', '2.7.0');
    }
    return formatSmtpReply(535, 'Authentication failed', '5.7.8');
  }
}
export class SmtpClient {
  constructor(options = {}) {
    this.hostname = options.hostname || 'client.example.com';
    this.transport = options.transport || null;
    this.extensions = new Map();
    this.serverDomain = null;
    this.transcript = [];
    this.authenticatedUser = null;
    this.tlsActive = false;
  }
  attach(server) {
    this.server = server;
    this.transport = (line) => server.handleLine(line);
    return this;
  }
  sendRaw(line) {
    if (!this.transport) throw new Error('SMTP client has no transport');
    this.transcript.push({ direction: 'C', line });
    const response = this.transport(line);
    this.transcript.push({ direction: 'S', line: String(response).trim() });
    return response;
  }
  command(line, expectedCodes) {
    const response = this.sendRaw(line);
    if (!response) throw new SmtpError('empty response to ' + line, null);
    const reply = parseSmtpReply(response);
    if (expectedCodes && !expectedCodes.includes(reply.code)) {
      throw new SmtpError('unexpected reply to ' + line + ': ' + reply.code + ' ' + reply.text, reply);
    }
    return reply;
  }
  greeting() {
    if (this.server) {
      const text = this.server.greeting();
      this.transcript.push({ direction: 'S', line: text.trim() });
      return parseSmtpReply(text);
    }
    return null;
  }
  ehlo() {
    const reply = this.command('EHLO ' + this.hostname, [250]);
    const parsed = parseEhloResponse(reply);
    this.serverDomain = parsed.domain;
    this.extensions = parsed.extensions;
    return parsed;
  }
  helo() {
    return this.command('HELO ' + this.hostname, [250]);
  }
  supports(extension) {
    return this.extensions.has(String(extension).toUpperCase());
  }
  extensionValue(extension) {
    return this.extensions.get(String(extension).toUpperCase()) ?? null;
  }
  maxSize() {
    const value = this.extensionValue('SIZE');
    return value ? Number(value) : null;
  }
  startTls() {
    const reply = this.command('STARTTLS', [220]);
    this.tlsActive = true;
    this.extensions = new Map();
    return reply;
  }
  authPlain(username, password) {
    const reply = this.command('AUTH PLAIN ' + authPlainResponse(username, password), [235]);
    this.authenticatedUser = username;
    return reply;
  }
  authLogin(username, password) {
    this.command('AUTH LOGIN', [334]);
    this.command(Buffer.from(username).toString('base64'), [334]);
    const reply = this.command(Buffer.from(password).toString('base64'), [235]);
    this.authenticatedUser = username;
    return reply;
  }
  authCramMd5(username, password) {
    const challengeReply = this.command('AUTH CRAM-MD5', [334]);
    const challenge = challengeReply.lines[0].trim();
    const reply = this.command(cramMd5Response(username, password, challenge), [235]);
    this.authenticatedUser = username;
    return reply;
  }
  mailFrom(address, params = {}) {
    const merged = { ...params };
    if (this.supports('SMTPUTF8') && /[^\x00-\x7f]/.test(address || '')) merged.SMTPUTF8 = true;
    return this.command(formatMailFrom(address, merged), [250]);
  }
  rcptTo(address, params = {}) {
    return this.command(formatRcptTo(address, params), [250, 251]);
  }
  data(message) {
    this.command('DATA', [354]);
    const stuffed = dotStuff(message);
    const lines = stuffed.split('\r\n');
    let lastResponse = '';
    for (const line of lines) {
      lastResponse = this.sendRaw(line);
    }
    const final = this.sendRaw('.');
    const reply = parseSmtpReply(final || lastResponse);
    if (reply.code !== 250) throw new SmtpError('DATA rejected: ' + reply.text, reply);
    return reply;
  }
  rset() { return this.command('RSET', [250]); }
  noop() { return this.command('NOOP', [250]); }
  vrfy(target) { return this.command('VRFY ' + target, [250, 251, 252]); }
  expn(list) { return this.command('EXPN ' + list, [250]); }
  help(topic) { return this.command(topic ? 'HELP ' + topic : 'HELP', [214]); }
  quit() { return this.command('QUIT', [221]); }
  send({ from, to, data, mailParams = {}, rcptParams = {} }) {
    const recipients = Array.isArray(to) ? to : [to];
    const size = Buffer.byteLength(String(data), 'utf8');
    const params = { ...mailParams };
    if (this.supports('SIZE') && params.SIZE === undefined) params.SIZE = size;
    if (this.supports('8BITMIME') && /[^\x00-\x7f]/.test(String(data)) && params.BODY === undefined) params.BODY = '8BITMIME';
    this.mailFrom(from, params);
    const accepted = [];
    const rejected = [];
    for (const recipient of recipients) {
      try {
        this.rcptTo(recipient, rcptParams);
        accepted.push(recipient);
      } catch (error) {
        rejected.push({ recipient, error });
      }
    }
    if (accepted.length === 0) {
      this.rset();
      throw new SmtpError('all recipients rejected', rejected[0] ? rejected[0].error.reply : null);
    }
    const reply = this.data(data);
    return { accepted, rejected, reply, size };
  }
  pipeline(commands) {
    const replies = [];
    for (const line of commands) {
      const response = this.sendRaw(line);
      replies.push(response ? parseSmtpReply(response) : null);
    }
    return replies;
  }
}
export function deliverInMemory({ from, to, data, server, clientHostname, auth }) {
  const smtpServer = server || new SmtpServer();
  const client = new SmtpClient({ hostname: clientHostname || 'client.example.com' }).attach(smtpServer);
  client.greeting();
  client.ehlo();
  if (auth) client.authPlain(auth.username, auth.password);
  const result = client.send({ from, to, data });
  client.quit();
  return { ...result, server: smtpServer, client, message: smtpServer.messages[smtpServer.messages.length - 1] };
}
export function validateSmtpSession(lines) {
  const problems = [];
  let greeted = false;
  let inTransaction = false;
  let recipients = 0;
  let inData = false;
  lines.forEach((line, index) => {
    if (inData) {
      if (line.trim() === '.') { inData = false; inTransaction = false; recipients = 0; }
      return;
    }
    let command;
    try {
      command = parseSmtpCommand(line);
    } catch (error) {
      problems.push({ line: index + 1, problem: error.message });
      return;
    }
    if (command.verb === 'EHLO' || command.verb === 'HELO') greeted = true;
    if (command.verb === 'MAIL') {
      if (!greeted) problems.push({ line: index + 1, problem: 'MAIL before EHLO' });
      if (inTransaction) problems.push({ line: index + 1, problem: 'nested MAIL' });
      inTransaction = true;
      recipients = 0;
    }
    if (command.verb === 'RCPT') {
      if (!inTransaction) problems.push({ line: index + 1, problem: 'RCPT without MAIL' });
      recipients++;
    }
    if (command.verb === 'DATA') {
      if (!inTransaction || recipients === 0) problems.push({ line: index + 1, problem: 'DATA without recipients' });
      inData = true;
    }
    if (command.verb === 'RSET') { inTransaction = false; recipients = 0; }
  });
  if (inData) problems.push({ line: lines.length, problem: 'unterminated DATA' });
  return { valid: problems.length === 0, problems };
}
export { formatPath };
