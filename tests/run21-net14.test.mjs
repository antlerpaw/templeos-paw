import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  parseMailbox, parseAddressList, formatAddressList, isValidMailbox, parsePath, formatPath,
  flattenAddresses, dedupeAddresses, extractMailboxesFromText,
} from '../src/net14/address.mjs';
import {
  buildMessage, parseMessage, encodeEncodedWord, decodeEncodedWords, encodeQuotedPrintable,
  decodeQuotedPrintable, encodeBase64, decodeBase64, parseContentType, htmlToText, createReply,
} from '../src/net14/mime.mjs';
import {
  SmtpServer, SmtpClient, parseSmtpCommand, parseSmtpReply, formatSmtpReply, dotStuff, dotUnstuff,
  deliverInMemory, validateSmtpSession, parseEhloResponse,
} from '../src/net14/smtp.mjs';
import {
  evaluateSpf, parseSpfRecord, signDkim, verifyDkim, evaluateDmarc, parseDmarcRecord,
  ipInCidr, formatAuthResults, parseAuthResults, authenticateMessage,
} from '../src/net14/auth.mjs';
import { MailQueue, computeBackoff, generateDsn, RateLimiter } from '../src/net14/queue.mjs';
import {
  MailboxStore, ImapServer, ImapClient, parseSequenceSet, formatSequenceSet, searchMailbox,
} from '../src/net14/imap.mjs';
import { Pop3Server, Pop3Client, Pop3Mailbox, syncPop3ToStore } from '../src/net14/pop3.mjs';

test('address parsing: name, bare, group, quoted', () => {
  const a = parseMailbox('Osaka Kasuga <osaka@example.com>');
  assert.equal(a.name, 'Osaka Kasuga');
  assert.equal(a.address, 'osaka@example.com');
  assert.equal(parseMailbox('a@b.co').name, '');
  const list = parseAddressList('Team: a@x.com, "B, C" <b@x.com>; d@x.com');
  assert.equal(list[0].group, 'Team');
  assert.equal(flattenAddresses(list).length, 3);
  assert.equal(flattenAddresses(list)[1].name, 'B, C');
  assert.match(formatAddressList(flattenAddresses(list)), /a@x\.com/);
});

test('address validation and paths', () => {
  assert.equal(isValidMailbox('good+tag@sub.example.com'), true);
  assert.equal(isValidMailbox('bad..dots@example.com'), false);
  assert.equal(isValidMailbox('no-at-sign'), false);
  assert.equal(isValidMailbox('a@[127.0.0.1]'), true);
  assert.deepEqual(parsePath('<>'), { nullPath: true, address: '', route: [], local: '', domain: '' });
  const routed = parsePath('<@relay.example.com:user@example.com>');
  assert.deepEqual(routed.route, ['relay.example.com']);
  assert.equal(formatPath(routed), '<@relay.example.com:user@example.com>');
  assert.equal(dedupeAddresses(parseAddressList('a@x.com, A@x.com, b@x.com')).length, 2);
  assert.deepEqual(extractMailboxesFromText('write to a@x.com or b@y.org.'), ['a@x.com', 'b@y.org']);
});

test('mime build/parse roundtrip with attachment and html', () => {
  const raw = buildMessage({
    from: 'Osaka <osaka@example.com>',
    to: ['cwel@example.com'],
    subject: 'Sata andagi ☁',
    text: 'hello plain',
    html: '<p>hello <b>html</b></p>',
    attachments: [{ filename: 'note.txt', content: 'attachment-body' }],
  });
  const parsed = parseMessage(raw);
  assert.equal(parsed.subject, 'Sata andagi ☁');
  assert.equal(parsed.from[0].address, 'osaka@example.com');
  assert.match(parsed.text, /hello plain/);
  assert.match(parsed.html, /hello/);
  assert.equal(parsed.attachments.length, 1);
  assert.equal(parsed.attachments[0].filename, 'note.txt');
  assert.equal(parsed.attachments[0].content.toString(), 'attachment-body');
  assert.ok(parsed.messageId);
});

test('mime encodings', () => {
  assert.equal(decodeEncodedWords(encodeEncodedWord('zażółć gęślą')), 'zażółć gęślą');
  assert.equal(decodeEncodedWords(encodeEncodedWord('zażółć', 'Q')), 'zażółć');
  const qp = encodeQuotedPrintable('zażółć = test  \nline2');
  assert.equal(decodeQuotedPrintable(qp).toString('utf8'), 'zażółć = test  \r\nline2');
  assert.equal(decodeBase64(encodeBase64('hello world')).toString(), 'hello world');
  const ct = parseContentType('multipart/mixed; boundary="abc"; charset=utf-8');
  assert.equal(ct.mime, 'multipart/mixed');
  assert.equal(ct.params.boundary, 'abc');
  assert.equal(htmlToText('<p>a<br>b</p>'), 'a\nb');
});

test('mime reply threading', () => {
  const original = buildMessage({ from: 'a@x.com', to: ['b@x.com'], subject: 'hi', text: 'body' });
  const reply = createReply(original, { from: 'b@x.com', text: 'answer' });
  const parsed = parseMessage(reply);
  assert.equal(parsed.subject, 'Re: hi');
  assert.equal(parsed.to[0].address, 'a@x.com');
  assert.match(parsed.text, /> body/);
  assert.ok(parsed.inReplyTo);
});

test('smtp command and reply parsing', () => {
  const cmd = parseSmtpCommand('MAIL FROM:<a@x.com> SIZE=123 BODY=8BITMIME SMTPUTF8');
  assert.equal(cmd.mailFrom.address, 'a@x.com');
  assert.equal(cmd.mailFrom.size, 123);
  assert.equal(cmd.mailFrom.smtputf8, true);
  const rcpt = parseSmtpCommand('RCPT TO:<b@x.com> NOTIFY=SUCCESS,FAILURE');
  assert.deepEqual(rcpt.rcptTo.notify, ['SUCCESS', 'FAILURE']);
  const reply = parseSmtpReply(formatSmtpReply(250, ['mail.example.com greets x', 'SIZE 100', 'PIPELINING'], '2.0.0'));
  assert.equal(reply.code, 250);
  assert.equal(reply.enhanced, '2.0.0');
  const ehlo = parseEhloResponse(reply);
  assert.equal(ehlo.extensions.get('SIZE'), '100');
  assert.equal(ehlo.extensions.has('PIPELINING'), true);
  assert.equal(dotUnstuff(dotStuff('line\r\n.dot\r\n..dots')), 'line\r\n.dot\r\n..dots');
});

test('smtp server+client in-memory delivery', () => {
  const server = new SmtpServer({ hostname: 'mx.example.com' });
  const data = buildMessage({ from: 'a@x.com', to: ['b@y.com'], subject: 'hi', text: '.starts with dot' });
  const result = deliverInMemory({ from: 'a@x.com', to: ['b@y.com', 'c@y.com'], data, server });
  assert.deepEqual(result.accepted, ['b@y.com', 'c@y.com']);
  assert.equal(server.messages.length, 1);
  assert.match(server.messages[0].data, /\.starts with dot/);
  assert.equal(server.messages[0].mailFrom, 'a@x.com');
});

test('smtp sequencing errors and RSET', () => {
  const server = new SmtpServer();
  assert.match(server.handleLine('MAIL FROM:<a@x.com>'), /^503/);
  server.handleLine('EHLO client.example.com');
  assert.match(server.handleLine('RCPT TO:<b@y.com>'), /^503/);
  assert.match(server.handleLine('MAIL FROM:<a@x.com>'), /^250/);
  assert.match(server.handleLine('MAIL FROM:<a@x.com>'), /^503/);
  assert.match(server.handleLine('RSET'), /^250/);
  assert.match(server.handleLine('MAIL FROM:<>'), /^250/);
  assert.match(server.handleLine('NOOP'), /^250/);
  assert.match(server.handleLine('BOGUS'), /^500/);
  assert.match(server.handleLine('QUIT'), /^221/);
});

test('smtp AUTH PLAIN LOGIN CRAM-MD5 and STARTTLS', () => {
  const server = new SmtpServer({ users: { osaka: 'sata' }, requireAuth: true });
  const client = new SmtpClient({ hostname: 'c.example.com' }).attach(server);
  client.greeting();
  const ehlo = client.ehlo();
  assert.match(ehlo.extensions.get('AUTH'), /PLAIN/);
  assert.throws(() => client.mailFrom('a@x.com'));
  client.authPlain('osaka', 'sata');
  assert.equal(server.authenticatedUser, 'osaka');
  const server2 = new SmtpServer({ users: { osaka: 'sata' } });
  const client2 = new SmtpClient({}).attach(server2);
  client2.greeting();
  client2.ehlo();
  client2.authLogin('osaka', 'sata');
  assert.equal(server2.authenticatedUser, 'osaka');
  const server3 = new SmtpServer({ users: { osaka: 'sata' } });
  const client3 = new SmtpClient({}).attach(server3);
  client3.greeting();
  client3.ehlo();
  client3.authCramMd5('osaka', 'sata');
  assert.equal(server3.authenticatedUser, 'osaka');
  const server4 = new SmtpServer({ users: { osaka: 'wrong' } });
  const client4 = new SmtpClient({}).attach(server4);
  client4.greeting();
  client4.ehlo();
  assert.throws(() => client4.authPlain('osaka', 'sata'));
  assert.match(server.handleLine('STARTTLS'), /^220/);
  assert.equal(server.tlsActive, true);
  assert.equal(server.greeted, false);
});

test('smtp VRFY EXPN HELP and session validation', () => {
  const server = new SmtpServer({ knownUsers: ['a@x.com'], lists: { team: ['a@x.com', 'b@x.com'] } });
  server.handleLine('EHLO c.example.com');
  assert.match(server.handleLine('VRFY a@x.com'), /^250/);
  const expn = server.handleLine('EXPN team');
  assert.match(expn, /a@x\.com/);
  assert.match(expn, /b@x\.com/);
  assert.match(server.handleLine('HELP MAIL'), /^214/);
  const good = validateSmtpSession(['EHLO c.example.com', 'MAIL FROM:<a@x.com>', 'RCPT TO:<b@y.com>', 'DATA', 'hi', '.']);
  assert.equal(good.valid, true);
  const bad = validateSmtpSession(['MAIL FROM:<a@x.com>', 'DATA']);
  assert.equal(bad.valid, false);
});

test('spf evaluation', () => {
  const dns = {
    txt: (name) => (name === 'example.com' ? ['v=spf1 ip4:192.0.2.0/24 include:_spf.example.net -all'] : name === '_spf.example.net' ? ['v=spf1 ip4:198.51.100.7 -all'] : []),
    a: () => [],
    mx: () => [],
  };
  assert.equal(evaluateSpf({ ip: '192.0.2.55', domain: 'example.com', sender: 'a@example.com', dns }).result, 'pass');
  assert.equal(evaluateSpf({ ip: '198.51.100.7', domain: 'example.com', sender: 'a@example.com', dns }).result, 'pass');
  assert.equal(evaluateSpf({ ip: '203.0.113.9', domain: 'example.com', sender: 'a@example.com', dns }).result, 'fail');
  assert.equal(evaluateSpf({ ip: '203.0.113.9', domain: 'missing.example', dns }).result, 'none');
  assert.equal(parseSpfRecord('v=spf1 ~all').mechanisms[0].qualifier, '~');
  assert.equal(ipInCidr('2001:db8::1', '2001:db8::/32'), true);
  assert.equal(ipInCidr('2001:db9::1', '2001:db8::/32'), false);
  const mxDns = { a: (host) => (host === 'mx.example.com' ? ['192.0.2.10'] : []), mx: () => [{ exchange: 'mx.example.com' }] };
  assert.equal(evaluateSpf({ ip: '192.0.2.10', domain: 'example.com', record: 'v=spf1 mx -all', dns: mxDns }).result, 'pass');
});

test('dkim sign and verify, tamper detection', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const raw = buildMessage({ from: 'osaka@example.com', to: ['b@y.com'], subject: 'dkim test', text: 'signed body' });
  const signed = signDkim(raw, { domain: 'example.com', selector: 's1', privateKey });
  assert.match(signed, /^DKIM-Signature:/);
  const ok = verifyDkim(signed, { publicKey });
  assert.equal(ok.valid, true);
  assert.equal(ok.domain, 'example.com');
  const tampered = signed.replace('signed body', 'evil body!!');
  assert.equal(verifyDkim(tampered, { publicKey }).valid, false);
  assert.equal(verifyDkim(raw, { publicKey }).result, 'none');
});

test('dmarc alignment and policy', () => {
  const record = parseDmarcRecord('v=DMARC1; p=reject; sp=quarantine; pct=100; adkim=r; aspf=s');
  assert.equal(record.policy, 'reject');
  assert.equal(record.spfAlignment, 'strict');
  const pass = evaluateDmarc({
    fromDomain: 'example.com',
    record: 'v=DMARC1; p=reject',
    spf: { result: 'pass', domain: 'mail.example.com' },
    dkim: { result: 'fail', domain: 'example.com' },
  });
  assert.equal(pass.result, 'pass');
  assert.equal(pass.spfAligned, true);
  const fail = evaluateDmarc({
    fromDomain: 'example.com',
    record: 'v=DMARC1; p=reject; pct=100',
    spf: { result: 'pass', domain: 'other.net' },
    dkim: { result: 'fail', domain: 'other.net' },
    random: 0,
  });
  assert.equal(fail.result, 'fail');
  assert.equal(fail.disposition, 'reject');
  const header = formatAuthResults({ authservId: 'mx.example.com', spf: { result: 'pass', domain: 'example.com' }, dmarc: { result: 'pass', fromDomain: 'example.com' } });
  const parsed = parseAuthResults(header);
  assert.equal(parsed.methods[0].method, 'spf');
});

test('authenticateMessage combines spf dkim dmarc', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const raw = buildMessage({ from: 'osaka@example.com', to: ['b@y.com'], subject: 'auth', text: 'body' });
  const signed = signDkim(raw, { domain: 'example.com', selector: 's1', privateKey });
  const dns = {
    txt: (name) => {
      if (name === 'example.com') return ['v=spf1 ip4:192.0.2.1 -all'];
      if (name === '_dmarc.example.com') return ['v=DMARC1; p=reject'];
      return [];
    },
    a: () => [], mx: () => [],
  };
  const result = authenticateMessage({ raw: signed, ip: '192.0.2.1', mailFrom: 'osaka@example.com', helo: 'mail.example.com', dns, dkimPublicKey: publicKey });
  assert.equal(result.spf.result, 'pass');
  assert.equal(result.dkim.valid, true);
  assert.equal(result.dmarc.result, 'pass');
});

test('queue retry, backoff, partial delivery, bounce', async () => {
  let now = 1000000;
  const bounces = [];
  const queue = new MailQueue({ now: () => now, maxAttempts: 3, backoff: { baseMs: 1000, jitter: 0 }, onBounce: (entry, dsn) => bounces.push(dsn) });
  assert.equal(computeBackoff(1, { baseMs: 1000, jitter: 0 }), 1000);
  assert.equal(computeBackoff(3, { baseMs: 1000, jitter: 0 }), 4000);
  const entry = queue.enqueue({ from: 'a@x.com', to: ['ok@y.com', 'bad@z.com'], data: 'raw' });
  const first = await queue.processAll(async ({ to }) => ({
    accepted: to.filter((t) => t.startsWith('ok')),
    rejected: to.filter((t) => !t.startsWith('ok')).map((t) => ({ recipient: t, error: Object.assign(new Error('greylisted'), { code: 450 }) })),
  }));
  assert.equal(first[0].state, 'queued');
  assert.equal(entry.recipients[0].state, 'delivered');
  assert.equal(entry.recipients[1].state, 'deferred');
  now += 2000;
  await queue.processAll(async () => { throw Object.assign(new Error('user unknown'), { code: 550 }); });
  assert.equal(queue.stats().queued, 0);
  assert.equal(queue.deadLetters.length, 1);
  assert.equal(bounces.length, 1);
  assert.match(bounces[0], /Delivery Status Notification/);
  const restored = MailQueue.deserialize(queue.serialize());
  assert.equal(restored.deadLetters.length, 1);
});

test('queue expiry after max attempts and rate limiter', async () => {
  let now = 0;
  const queue = new MailQueue({ now: () => now, maxAttempts: 2, backoff: { baseMs: 10, jitter: 0 } });
  queue.enqueue({ from: 'a@x.com', to: ['b@y.com'], data: 'raw' });
  await queue.processAll(async () => ({ code: 450, message: 'later' }));
  now += 100;
  await queue.processAll(async () => ({ code: 450, message: 'later' }));
  assert.equal(queue.deadLetters.length, 1);
  assert.equal(queue.deadLetters[0].state, 'expired');
  const limiter = new RateLimiter({ limit: 2, windowMs: 1000, now: () => now });
  assert.equal(limiter.tryAcquire('x.com').allowed, true);
  assert.equal(limiter.tryAcquire('x.com').allowed, true);
  assert.equal(limiter.tryAcquire('x.com').allowed, false);
  const dsn = generateDsn({ entry: queue.deadLetters[0] });
  assert.match(dsn, /MAILER-DAEMON/);
});

test('imap store, select, fetch, search, store, expunge', () => {
  const store = new MailboxStore();
  store.deliver(buildMessage({ from: 'osaka@example.com', to: ['me@x.com'], subject: 'sata andagi', text: 'yummy donut' }));
  store.deliver(buildMessage({ from: 'cwel@example.com', to: ['me@x.com'], subject: 'snake game', text: 'cloud clock' }));
  const server = new ImapServer({ store, users: { me: 'pw' } });
  const client = new ImapClient({ server });
  assert.match(server.greeting(), /CAPABILITY/);
  assert.equal(client.login('me', 'pw').status, 'OK');
  const list = client.list();
  assert.match(list.response, /INBOX/);
  const select = client.select('INBOX');
  assert.equal(select.status, 'OK');
  assert.match(select.response, /2 EXISTS/);
  assert.deepEqual(client.search('SUBJECT sata').searchResults, [1]);
  assert.deepEqual(client.search('FROM cwel').searchResults, [2]);
  assert.deepEqual(client.search('UNSEEN').searchResults, [1, 2]);
  assert.deepEqual(client.search('OR SUBJECT sata SUBJECT snake').searchResults, [1, 2]);
  assert.deepEqual(client.search('NOT SEEN').searchResults, [1, 2]);
  const fetch = client.fetch('1', '(FLAGS UID ENVELOPE RFC822.SIZE)');
  assert.match(fetch.response, /ENVELOPE/);
  assert.match(fetch.response, /sata andagi/);
  const bodyFetch = client.fetch('1', '(BODY[TEXT])');
  assert.match(bodyFetch.response, /yummy donut/);
  client.store('1', '+FLAGS', ['\\Seen', '\\Flagged']);
  assert.deepEqual(client.search('FLAGGED').searchResults, [1]);
  assert.deepEqual(client.uidSearch('SEEN').searchResults, [1]);
  client.store('2', '+FLAGS', ['\\Deleted']);
  const expunge = client.expunge();
  assert.match(expunge.response, /EXPUNGE/);
  assert.equal(store.getMailbox('INBOX').exists, 1);
  assert.equal(client.logout().status, 'OK');
});

test('imap create append copy move rename delete', () => {
  const store = new MailboxStore();
  const server = new ImapServer({ store, users: { me: 'pw' } });
  const client = new ImapClient({ server });
  client.login('me', 'pw');
  assert.equal(client.create('Archive/2026').status, 'OK');
  const raw = buildMessage({ from: 'a@x.com', to: ['me@x.com'], subject: 'appended', text: 'via append' });
  const appended = client.append('INBOX', raw, ['\\Seen']);
  assert.equal(appended.status, 'OK');
  assert.match(appended.response, /APPENDUID/);
  client.select('INBOX');
  assert.equal(client.copy('1', 'Archive/2026').status, 'OK');
  assert.equal(store.getMailbox('Archive/2026').exists, 1);
  assert.equal(client.move('1', 'Trash').status, 'OK');
  assert.equal(store.getMailbox('INBOX').exists, 0);
  assert.equal(store.getMailbox('Trash').exists, 1);
  assert.equal(client.rename('Archive/2026', 'Archive/2027').status, 'OK');
  assert.ok(store.getMailbox('Archive/2027'));
  assert.equal(client.deleteMailbox('Archive/2027').status, 'OK');
  assert.deepEqual(parseSequenceSet('1:3,5,7:*', 9), [1, 2, 3, 5, 7, 8, 9]);
  assert.equal(formatSequenceSet([1, 2, 3, 5, 7, 8, 9]), '1:3,5,7:9');
  const mailbox = store.getMailbox('Trash');
  assert.deepEqual(searchMailbox(mailbox, 'TEXT appended'), [1]);
});

test('pop3 login stat list retr top uidl dele quit purge', () => {
  const mailbox = new Pop3Mailbox([
    buildMessage({ from: 'a@x.com', to: ['me@x.com'], subject: 'one', text: 'first body' }),
    buildMessage({ from: 'b@x.com', to: ['me@x.com'], subject: 'two', text: '.dot line' }),
  ]);
  const server = new Pop3Server({ users: { me: 'pw' }, mailbox });
  const client = new Pop3Client({ server });
  client.readGreeting();
  assert.ok(client.capa().includes('UIDL'));
  client.login('me', 'pw');
  assert.equal(client.stat().count, 2);
  assert.equal(client.list().length, 2);
  assert.match(client.retr(1), /first body/);
  assert.match(client.top(1, 0), /Subject: one/);
  assert.equal(client.uidl().length, 2);
  assert.ok(client.uidl(1).uidl);
  client.dele(1);
  assert.equal(client.stat().count, 1);
  client.rset();
  assert.equal(client.stat().count, 2);
  client.dele(2);
  client.quit();
  assert.equal(mailbox.messages.length, 1);
});

test('pop3 APOP and sync to imap store', () => {
  const mailbox = new Pop3Mailbox([buildMessage({ from: 'a@x.com', to: ['me@x.com'], subject: 'sync', text: 'sync body' })]);
  const server = new Pop3Server({ users: { me: 'pw' }, mailbox });
  const client = new Pop3Client({ server });
  client.readGreeting();
  client.apop('me', 'pw');
  const store = new MailboxStore();
  const seen = new Set();
  const first = syncPop3ToStore({ client, store, seenUidls: seen });
  assert.equal(first.imported.length, 1);
  const second = syncPop3ToStore({ client, store, seenUidls: seen });
  assert.equal(second.imported.length, 0);
  assert.equal(store.getMailbox('INBOX').exists, 1);
  client.quit();
  const badServer = new Pop3Server({ users: { me: 'pw' }, mailbox: new Pop3Mailbox([]) });
  const badClient = new Pop3Client({ server: badServer });
  badClient.readGreeting();
  assert.throws(() => badClient.login('me', 'wrong'));
});
