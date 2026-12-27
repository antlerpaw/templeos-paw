import { randomBytes } from 'node:crypto';
import { classifyReplyCode } from './smtp.mjs';
import { domainOf, formatRfc5322Date } from './address.mjs';
import { buildMessage } from './mime.mjs';
export function computeBackoff(attempt, options = {}) {
  const base = options.baseMs ?? 60 * 1000;
  const cap = options.capMs ?? 6 * 60 * 60 * 1000;
  const factor = options.factor ?? 2;
  const jitterRatio = options.jitter ?? 0.2;
  const random = options.random ?? Math.random;
  const exponential = base * Math.pow(factor, Math.max(0, attempt - 1));
  const capped = Math.min(exponential, cap);
  const jitter = capped * jitterRatio * (random() * 2 - 1);
  return Math.max(0, Math.round(capped + jitter));
}
export function classifySmtpResult(result) {
  if (!result) return 'transient';
  if (typeof result === 'number') return classifyReplyCode(result);
  if (result.code !== undefined) return classifyReplyCode(result.code);
  if (result.reply && result.reply.code !== undefined) return classifyReplyCode(result.reply.code);
  if (result.error) return classifySmtpResult(result.error);
  if (result.ok || result.accepted) return 'success';
  return 'transient';
}
export class QueueEntry {
  constructor({ from, to, data, priority = 0, id, createdAt = Date.now() }) {
    this.id = id || 'q' + randomBytes(6).toString('hex');
    this.from = from;
    this.data = data;
    this.priority = priority;
    this.createdAt = createdAt;
    this.attempts = 0;
    this.nextAttemptAt = createdAt;
    this.state = 'queued';
    this.history = [];
    this.recipients = (Array.isArray(to) ? to : [to]).map((address) => ({
      address,
      domain: domainOf(address),
      state: 'pending',
      attempts: 0,
      lastError: null,
      lastCode: null,
      deliveredAt: null,
    }));
  }
  get pendingRecipients() {
    return this.recipients.filter((r) => r.state === 'pending' || r.state === 'deferred');
  }
  get isComplete() {
    return this.recipients.every((r) => r.state === 'delivered' || r.state === 'failed');
  }
  get hasFailures() {
    return this.recipients.some((r) => r.state === 'failed');
  }
  domains() {
    return [...new Set(this.pendingRecipients.map((r) => r.domain))];
  }
  toJSON() {
    return {
      id: this.id, from: this.from, data: this.data, priority: this.priority,
      createdAt: this.createdAt, attempts: this.attempts, nextAttemptAt: this.nextAttemptAt,
      state: this.state, history: this.history, recipients: this.recipients,
    };
  }
  static fromJSON(json) {
    const entry = new QueueEntry({ from: json.from, to: json.recipients.map((r) => r.address), data: json.data, priority: json.priority, id: json.id, createdAt: json.createdAt });
    entry.attempts = json.attempts;
    entry.nextAttemptAt = json.nextAttemptAt;
    entry.state = json.state;
    entry.history = json.history || [];
    entry.recipients = json.recipients;
    return entry;
  }
}
export class MailQueue {
  constructor(options = {}) {
    this.entries = new Map();
    this.deadLetters = [];
    this.maxAttempts = options.maxAttempts ?? 8;
    this.backoff = options.backoff || {};
    this.pausedDomains = new Set();
    this.domainConcurrency = options.domainConcurrency ?? 5;
    this.now = options.now || (() => Date.now());
    this.onBounce = options.onBounce || null;
    this.statsData = { enqueued: 0, delivered: 0, deferred: 0, failed: 0, bounced: 0 };
  }
  enqueue(message) {
    const entry = message instanceof QueueEntry ? message : new QueueEntry({ ...message, createdAt: this.now() });
    entry.nextAttemptAt = this.now();
    this.entries.set(entry.id, entry);
    this.statsData.enqueued++;
    return entry;
  }
  get(id) {
    return this.entries.get(id) || null;
  }
  cancel(id) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    entry.state = 'cancelled';
    this.entries.delete(id);
    return true;
  }
  pauseDomain(domain) {
    this.pausedDomains.add(domain.toLowerCase());
  }
  resumeDomain(domain) {
    this.pausedDomains.delete(domain.toLowerCase());
  }
  isDomainPaused(domain) {
    return this.pausedDomains.has(String(domain).toLowerCase());
  }
  dueEntries(limit = Infinity) {
    const now = this.now();
    const due = [...this.entries.values()]
      .filter((entry) => entry.state === 'queued' && entry.nextAttemptAt <= now)
      .filter((entry) => entry.domains().some((domain) => !this.isDomainPaused(domain)))
      .sort((a, b) => b.priority - a.priority || a.nextAttemptAt - b.nextAttemptAt || a.createdAt - b.createdAt);
    return due.slice(0, limit);
  }
  peek() {
    return this.dueEntries(1)[0] || null;
  }
  groupByDomain() {
    const groups = new Map();
    for (const entry of this.dueEntries()) {
      for (const domain of entry.domains()) {
        if (!groups.has(domain)) groups.set(domain, []);
        groups.get(domain).push(entry);
      }
    }
    return groups;
  }
  async processOne(deliver) {
    const entry = this.peek();
    if (!entry) return null;
    return this.processEntry(entry, deliver);
  }
  async processAll(deliver, options = {}) {
    const results = [];
    const maxRounds = options.maxRounds ?? 1000;
    for (let round = 0; round < maxRounds; round++) {
      const entry = this.peek();
      if (!entry) break;
      results.push(await this.processEntry(entry, deliver));
    }
    return results;
  }
  async processEntry(entry, deliver) {
    entry.state = 'sending';
    entry.attempts++;
    const pending = entry.pendingRecipients.filter((r) => !this.isDomainPaused(r.domain));
    const byDomain = new Map();
    for (const recipient of pending) {
      if (!byDomain.has(recipient.domain)) byDomain.set(recipient.domain, []);
      byDomain.get(recipient.domain).push(recipient);
    }
    const outcomes = [];
    for (const [domain, recipients] of byDomain) {
      let result;
      try {
        result = await deliver({
          entry,
          from: entry.from,
          to: recipients.map((r) => r.address),
          domain,
          data: entry.data,
          attempt: entry.attempts,
        });
      } catch (error) {
        result = { error };
      }
      const perRecipient = this.normalizeDeliverResult(result, recipients);
      for (const recipient of recipients) {
        recipient.attempts++;
        const outcome = perRecipient.get(recipient.address) || { classification: 'transient', message: 'no result' };
        outcomes.push({ recipient: recipient.address, ...outcome });
        this.applyOutcome(entry, recipient, outcome);
      }
    }
    entry.history.push({ at: this.now(), attempt: entry.attempts, outcomes });
    if (entry.isComplete) {
      entry.state = entry.hasFailures ? 'failed' : 'delivered';
      this.entries.delete(entry.id);
      if (entry.hasFailures) {
        this.statsData.failed++;
        this.deadLetters.push(entry);
        if (entry.from) {
          this.statsData.bounced++;
          if (this.onBounce) this.onBounce(entry, generateDsn({ entry }));
        }
      } else {
        this.statsData.delivered++;
      }
    } else if (entry.attempts >= this.maxAttempts) {
      for (const recipient of entry.pendingRecipients) {
        recipient.state = 'failed';
        recipient.lastError = recipient.lastError || 'delivery time expired';
      }
      entry.state = 'expired';
      this.entries.delete(entry.id);
      this.deadLetters.push(entry);
      this.statsData.failed++;
      if (entry.from) {
        this.statsData.bounced++;
        if (this.onBounce) this.onBounce(entry, generateDsn({ entry, reason: 'Delivery time expired', status: '4.4.7' }));
      }
    } else {
      entry.state = 'queued';
      entry.nextAttemptAt = this.now() + computeBackoff(entry.attempts, this.backoff);
      this.statsData.deferred++;
    }
    return { entry, outcomes, state: entry.state };
  }
  normalizeDeliverResult(result, recipients) {
    const map = new Map();
    if (result && Array.isArray(result.rejected) && Array.isArray(result.accepted)) {
      for (const address of result.accepted) map.set(address, { classification: 'success', code: 250, message: 'accepted' });
      for (const rejected of result.rejected) {
        const error = rejected.error || rejected;
        map.set(rejected.recipient, {
          classification: classifySmtpResult(error),
          code: error.code || null,
          message: error.message || 'rejected',
        });
      }
      return map;
    }
    if (result && result.perRecipient) {
      for (const [address, outcome] of Object.entries(result.perRecipient)) {
        map.set(address, {
          classification: outcome.classification || classifySmtpResult(outcome),
          code: outcome.code || null,
          message: outcome.message || '',
        });
      }
      return map;
    }
    const classification = result && result.error
      ? classifySmtpResult(result.error)
      : classifySmtpResult(result);
    const code = result && result.error ? result.error.code : result && result.code;
    const message = result && result.error ? result.error.message : result && result.message;
    for (const recipient of recipients) {
      map.set(recipient.address, { classification, code: code || null, message: message || classification });
    }
    return map;
  }
  applyOutcome(entry, recipient, outcome) {
    recipient.lastCode = outcome.code || null;
    if (outcome.classification === 'success') {
      recipient.state = 'delivered';
      recipient.deliveredAt = this.now();
      recipient.lastError = null;
    } else if (outcome.classification === 'permanent') {
      recipient.state = 'failed';
      recipient.lastError = outcome.message || 'permanent failure';
    } else {
      recipient.state = 'deferred';
      recipient.lastError = outcome.message || 'transient failure';
    }
    void entry;
  }
  retryNow(id) {
    const entry = this.entries.get(id);
    if (!entry) return false;
    entry.nextAttemptAt = this.now();
    entry.state = 'queued';
    return true;
  }
  flushDomain(domain) {
    let count = 0;
    for (const entry of this.entries.values()) {
      if (entry.domains().includes(domain.toLowerCase())) {
        entry.nextAttemptAt = this.now();
        count++;
      }
    }
    return count;
  }
  purgeOlderThan(maxAgeMs) {
    const cutoff = this.now() - maxAgeMs;
    let removed = 0;
    for (const [id, entry] of this.entries) {
      if (entry.createdAt < cutoff) {
        entry.state = 'expired';
        this.deadLetters.push(entry);
        this.entries.delete(id);
        removed++;
      }
    }
    return removed;
  }
  stats() {
    const byState = {};
    let pendingRecipients = 0;
    let nextDue = null;
    for (const entry of this.entries.values()) {
      byState[entry.state] = (byState[entry.state] || 0) + 1;
      pendingRecipients += entry.pendingRecipients.length;
      if (nextDue === null || entry.nextAttemptAt < nextDue) nextDue = entry.nextAttemptAt;
    }
    return {
      queued: this.entries.size,
      deadLetters: this.deadLetters.length,
      pendingRecipients,
      byState,
      nextDueAt: nextDue,
      pausedDomains: [...this.pausedDomains],
      ...this.statsData,
    };
  }
  serialize() {
    return JSON.stringify({
      entries: [...this.entries.values()].map((e) => e.toJSON()),
      deadLetters: this.deadLetters.map((e) => e.toJSON()),
      stats: this.statsData,
    });
  }
  static deserialize(json, options) {
    const data = typeof json === 'string' ? JSON.parse(json) : json;
    const queue = new MailQueue(options);
    for (const entryJson of data.entries || []) {
      const entry = QueueEntry.fromJSON(entryJson);
      queue.entries.set(entry.id, entry);
    }
    queue.deadLetters = (data.deadLetters || []).map((e) => QueueEntry.fromJSON(e));
    queue.statsData = data.stats || queue.statsData;
    return queue;
  }
}
export function generateDsn({ entry, original, reason, status = '5.0.0', reportingMta = 'mail.example.com', from = 'MAILER-DAEMON@mail.example.com' }) {
  const failed = entry ? entry.recipients.filter((r) => r.state === 'failed') : [];
  const originalData = entry ? entry.data : original || '';
  const lines = [];
  lines.push('This is a delivery status notification.');
  lines.push('');
  for (const recipient of failed) {
    lines.push('Delivery to ' + recipient.address + ' failed: ' + (recipient.lastError || reason || 'unknown error'));
  }
  if (reason && failed.length === 0) lines.push(reason);
  const report = [
    'Reporting-MTA: dns; ' + reportingMta,
    'Arrival-Date: ' + formatRfc5322Date(new Date()),
    '',
    ...failed.flatMap((recipient) => [
      'Final-Recipient: rfc822; ' + recipient.address,
      'Action: failed',
      'Status: ' + status,
      'Diagnostic-Code: smtp; ' + (recipient.lastCode || 550) + ' ' + (recipient.lastError || reason || ''),
      '',
    ]),
  ].join('\r\n');
  return buildMessage({
    from,
    to: entry && entry.from ? [entry.from] : [],
    subject: 'Delivery Status Notification (Failure)',
    text: lines.join('\n'),
    headers: [{ name: 'Auto-Submitted', value: 'auto-replied' }],
    attachments: [
      { filename: 'details.txt', mime: 'message/delivery-status', content: report },
      { filename: 'original.eml', mime: 'message/rfc822', content: originalData },
    ],
  });
}
export function generateDelayDsn({ entry, reportingMta = 'mail.example.com' }) {
  const pending = entry.pendingRecipients.map((r) => r.address).join(', ');
  return buildMessage({
    from: 'MAILER-DAEMON@' + reportingMta,
    to: entry.from ? [entry.from] : [],
    subject: 'Delivery Status Notification (Delay)',
    text: 'Delivery to ' + pending + ' is delayed and will be retried.\nAttempts so far: ' + entry.attempts,
    headers: [{ name: 'Auto-Submitted', value: 'auto-replied' }],
  });
}
export class RateLimiter {
  constructor({ limit, windowMs, now = () => Date.now() }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
    this.buckets = new Map();
  }
  tryAcquire(key) {
    const now = this.now();
    const bucket = (this.buckets.get(key) || []).filter((t) => now - t < this.windowMs);
    if (bucket.length >= this.limit) {
      this.buckets.set(key, bucket);
      return { allowed: false, retryAfterMs: this.windowMs - (now - bucket[0]), remaining: 0 };
    }
    bucket.push(now);
    this.buckets.set(key, bucket);
    return { allowed: true, retryAfterMs: 0, remaining: this.limit - bucket.length };
  }
  count(key) {
    const now = this.now();
    return (this.buckets.get(key) || []).filter((t) => now - t < this.windowMs).length;
  }
  reset(key) {
    if (key) this.buckets.delete(key);
    else this.buckets.clear();
  }
}
