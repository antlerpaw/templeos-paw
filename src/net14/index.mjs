export * from './address.mjs';
export * from './mime.mjs';
export * from './smtp.mjs';
export * from './auth.mjs';
export * from './queue.mjs';
export * from './imap.mjs';
export * from './pop3.mjs';
export const NET14_VERSION = '21.14.0';
export const NET14_SYSTEMS = [
  'rfc5322-address',
  'rfc2045-mime',
  'rfc5321-smtp',
  'esmtp-extensions',
  'spf-lite',
  'dkim-lite',
  'dmarc-lite',
  'mail-queue-retry',
  'imap-lite',
  'pop3-lite',
];
