const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;
export function graphemes(str) {
  const s = String(str);
  if (segmenter) return [...segmenter.segment(s)].map((part) => part.segment);
  const out = [];
  let current = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    const isMark = /\p{M}/u.test(ch);
    const isZWJ = cp === 0x200d;
    const prevZWJ = current.endsWith('\u200d');
    const isRegional = cp >= 0x1f1e6 && cp <= 0x1f1ff;
    const currentRegional = [...current].filter((c) => {
      const p = c.codePointAt(0);
      return p >= 0x1f1e6 && p <= 0x1f1ff;
    }).length;
    const isModifier = cp >= 0x1f3fb && cp <= 0x1f3ff;
    const isVariation = cp >= 0xfe00 && cp <= 0xfe0f;
    if (current && !isMark && !isZWJ && !prevZWJ && !isModifier && !isVariation && !(isRegional && currentRegional % 2 === 1)) {
      out.push(current);
      current = ch;
    } else {
      current += ch;
    }
  }
  if (current) out.push(current);
  return out;
}
export function graphemeLength(str) { return graphemes(str).length; }
export function codePoints(str) { return [...String(str)].map((ch) => ch.codePointAt(0)); }
export function reverseGraphemes(str) { return graphemes(str).reverse().join(''); }
export function sliceGraphemes(str, start = 0, end = undefined) {
  return graphemes(str).slice(start, end).join('');
}
export function truncateGraphemes(str, max, ellipsis = '…') {
  const parts = graphemes(str);
  if (parts.length <= max) return String(str);
  if (max <= 0) return '';
  const ell = graphemes(ellipsis);
  if (max <= ell.length) return ell.slice(0, max).join('');
  return parts.slice(0, max - ell.length).join('') + ellipsis;
}
export function charWidth(ch) {
  const cp = String(ch).codePointAt(0);
  if (cp === undefined) return 0;
  if (cp === 0) return 0;
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (/\p{M}/u.test(ch) || cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) || (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  ) return 2;
  return 1;
}
export function stringWidth(str) {
  let width = 0;
  for (const g of graphemes(str)) {
    const chars = [...g];
    width += Math.max(0, ...chars.map(charWidth));
  }
  return width;
}
export function padWidth(str, width, fill = ' ', align = 'left') {
  const s = String(str);
  const missing = width - stringWidth(s);
  if (missing <= 0) return s;
  const fillWidth = Math.max(1, stringWidth(fill));
  const pad = fill.repeat(Math.ceil(missing / fillWidth)).slice(0, missing);
  if (align === 'right') return pad + s;
  if (align === 'center') {
    const left = Math.floor(missing / 2);
    return ' '.repeat(left) + s + ' '.repeat(missing - left);
  }
  return s + pad;
}
export function stripAnsi(str) {
  return String(str).replace(/\u001b\[[0-9;]*m/g, '').replace(/\u001b\][^\u0007]*\u0007/g, '');
}
export function slugify(str, { separator = '-', keepUnicode = false } = {}) {
  let s = String(str).normalize('NFKD').replace(/\p{M}/gu, '');
  const polish = { ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ø: 'o', Ø: 'O', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ß: 'ss', þ: 'th', ð: 'd' };
  s = [...s].map((ch) => polish[ch] ?? ch).join('');
  s = s.toLowerCase();
  s = keepUnicode ? s.replace(/[^\p{L}\p{N}]+/gu, separator) : s.replace(/[^a-z0-9]+/g, separator);
  const esc = separator.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return s.replace(new RegExp(`^${esc}+|${esc}+$`, 'g'), '');
}
export function splitWords(str) {
  return String(str)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}
export function camelCase(str) {
  const words = splitWords(str);
  return words.map((w, i) => (i === 0 ? w.toLowerCase() : capitalize(w.toLowerCase()))).join('');
}
export function pascalCase(str) {
  return splitWords(str).map((w) => capitalize(w.toLowerCase())).join('');
}
export function snakeCase(str) { return splitWords(str).map((w) => w.toLowerCase()).join('_'); }
export function kebabCase(str) { return splitWords(str).map((w) => w.toLowerCase()).join('-'); }
export function constantCase(str) { return splitWords(str).map((w) => w.toUpperCase()).join('_'); }
export function capitalize(str) {
  const s = String(str);
  const parts = graphemes(s);
  if (!parts.length) return s;
  return parts[0].toUpperCase() + parts.slice(1).join('');
}
export function titleCase(str) {
  return String(str).toLowerCase().replace(/(^|[\s\-_/])(\p{L})/gu, (_, p, ch) => p + ch.toUpperCase());
}
export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
export function unescapeHtml(str) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
  return String(str).replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body) => {
    if (body.startsWith('#x')) return String.fromCodePoint(parseInt(body.slice(2), 16));
    if (body.startsWith('#')) return String.fromCodePoint(parseInt(body.slice(1), 10));
    return named[body] ?? whole;
  });
}
export function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
export function levenshtein(a, b, { insert = 1, remove = 1, substitute = 1 } = {}) {
  const A = graphemes(a);
  const B = graphemes(b);
  let prev = Array.from({ length: B.length + 1 }, (_, j) => j * insert);
  for (let i = 1; i <= A.length; i++) {
    const cur = [i * remove];
    for (let j = 1; j <= B.length; j++) {
      const cost = A[i - 1] === B[j - 1] ? 0 : substitute;
      cur[j] = Math.min(prev[j] + remove, cur[j - 1] + insert, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[B.length];
}
export function damerauLevenshtein(a, b) {
  const A = graphemes(a);
  const B = graphemes(b);
  const la = A.length;
  const lb = B.length;
  const inf = la + lb;
  const d = Array.from({ length: la + 2 }, () => new Array(lb + 2).fill(0));
  d[0][0] = inf;
  for (let i = 0; i <= la; i++) { d[i + 1][0] = inf; d[i + 1][1] = i; }
  for (let j = 0; j <= lb; j++) { d[0][j + 1] = inf; d[1][j + 1] = j; }
  const lastRow = new Map();
  for (let i = 1; i <= la; i++) {
    let lastCol = 0;
    for (let j = 1; j <= lb; j++) {
      const i1 = lastRow.get(B[j - 1]) ?? 0;
      const j1 = lastCol;
      const cost = A[i - 1] === B[j - 1] ? 0 : 1;
      if (cost === 0) lastCol = j;
      d[i + 1][j + 1] = Math.min(
        d[i][j] + cost,
        d[i + 1][j] + 1,
        d[i][j + 1] + 1,
        d[i1][j1] + (i - i1 - 1) + 1 + (j - j1 - 1),
      );
    }
    lastRow.set(A[i - 1], i);
  }
  return d[la + 1][lb + 1];
}
export function hammingDistance(a, b) {
  const A = graphemes(a);
  const B = graphemes(b);
  if (A.length !== B.length) throw new RangeError('hammingDistance requires equal lengths');
  return A.reduce((n, ch, i) => n + (ch === B[i] ? 0 : 1), 0);
}
export function jaro(a, b) {
  const A = graphemes(a);
  const B = graphemes(b);
  if (!A.length && !B.length) return 1;
  if (!A.length || !B.length) return 0;
  const matchDistance = Math.max(0, Math.floor(Math.max(A.length, B.length) / 2) - 1);
  const aMatched = new Array(A.length).fill(false);
  const bMatched = new Array(B.length).fill(false);
  let matches = 0;
  for (let i = 0; i < A.length; i++) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(B.length, i + matchDistance + 1);
    for (let j = start; j < end; j++) {
      if (!bMatched[j] && A[i] === B[j]) {
        aMatched[i] = bMatched[j] = true;
        matches++;
        break;
      }
    }
  }
  if (!matches) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < A.length; i++) {
    if (!aMatched[i]) continue;
    while (!bMatched[k]) k++;
    if (A[i] !== B[k]) transpositions++;
    k++;
  }
  transpositions /= 2;
  return (matches / A.length + matches / B.length + (matches - transpositions) / matches) / 3;
}
export function jaroWinkler(a, b, prefixWeight = 0.1) {
  const j = jaro(a, b);
  const A = graphemes(a);
  const B = graphemes(b);
  let prefix = 0;
  while (prefix < Math.min(4, A.length, B.length) && A[prefix] === B[prefix]) prefix++;
  return j + prefix * prefixWeight * (1 - j);
}
export function similarity(a, b) {
  const maxLen = Math.max(graphemeLength(a), graphemeLength(b));
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}
export function longestCommonSubsequence(a, b) {
  const A = graphemes(a);
  const B = graphemes(b);
  const dp = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--) {
    for (let j = B.length - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  let out = '';
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) { out += A[i]; i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return out;
}
export function longestCommonSubstring(a, b) {
  const A = graphemes(a);
  const B = graphemes(b);
  let best = '';
  let prev = new Array(B.length + 1).fill(0);
  for (let i = 1; i <= A.length; i++) {
    const cur = new Array(B.length + 1).fill(0);
    for (let j = 1; j <= B.length; j++) {
      if (A[i - 1] === B[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > graphemeLength(best)) best = A.slice(i - cur[j], i).join('');
      }
    }
    prev = cur;
  }
  return best;
}
export function diffLines(a, b) {
  const A = String(a).split('\n');
  const B = String(b).split('\n');
  const dp = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--) {
    for (let j = B.length - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) { ops.push({ type: 'equal', line: A[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ type: 'delete', line: A[i] }); i++; }
    else { ops.push({ type: 'insert', line: B[j] }); j++; }
  }
  while (i < A.length) ops.push({ type: 'delete', line: A[i++] });
  while (j < B.length) ops.push({ type: 'insert', line: B[j++] });
  return ops;
}
export function kmpSearch(text, pattern) {
  const T = [...String(text)];
  const P = [...String(pattern)];
  if (!P.length) return [0];
  const lps = new Array(P.length).fill(0);
  for (let i = 1, len = 0; i < P.length;) {
    if (P[i] === P[len]) lps[i++] = ++len;
    else if (len) len = lps[len - 1];
    else lps[i++] = 0;
  }
  const out = [];
  const offsets = [];
  let offset = 0;
  for (const ch of T) { offsets.push(offset); offset += ch.length; }
  for (let i = 0, j = 0; i < T.length;) {
    if (T[i] === P[j]) { i++; j++; }
    if (j === P.length) {
      out.push(offsets[i - j]);
      j = lps[j - 1];
    } else if (i < T.length && T[i] !== P[j]) {
      if (j) j = lps[j - 1]; else i++;
    }
  }
  return out;
}
export function zAlgorithm(str) {
  const s = [...String(str)];
  const z = new Array(s.length).fill(0);
  let l = 0;
  let r = 0;
  for (let i = 1; i < s.length; i++) {
    if (i <= r) z[i] = Math.min(r - i + 1, z[i - l]);
    while (i + z[i] < s.length && s[z[i]] === s[i + z[i]]) z[i]++;
    if (i + z[i] - 1 > r) { l = i; r = i + z[i] - 1; }
  }
  if (s.length) z[0] = s.length;
  return z;
}
export function rabinKarpSearch(text, pattern) {
  const T = String(text);
  const P = String(pattern);
  if (!P.length) return [0];
  if (P.length > T.length) return [];
  const base = 257;
  const mod = 1000000007;
  let patternHash = 0;
  let windowHash = 0;
  let power = 1;
  for (let i = 0; i < P.length; i++) {
    patternHash = (patternHash * base + P.charCodeAt(i)) % mod;
    windowHash = (windowHash * base + T.charCodeAt(i)) % mod;
    if (i < P.length - 1) power = (power * base) % mod;
  }
  const out = [];
  for (let i = 0; i <= T.length - P.length; i++) {
    if (windowHash === patternHash && T.slice(i, i + P.length) === P) out.push(i);
    if (i < T.length - P.length) {
      windowHash = ((windowHash - T.charCodeAt(i) * power) % mod + mod) % mod;
      windowHash = (windowHash * base + T.charCodeAt(i + P.length)) % mod;
    }
  }
  return out;
}
export function wrapText(str, width, { breakLongWords = true } = {}) {
  if (!Number.isInteger(width) || width < 1) throw new RangeError('width must be a positive integer');
  const lines = [];
  for (const paragraph of String(str).split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = '';
    const pushWord = (word) => {
      if (stringWidth(word) > width && breakLongWords) {
        if (line) { lines.push(line); line = ''; }
        let rest = graphemes(word);
        while (rest.length) {
          let take = 0;
          let w = 0;
          while (take < rest.length && w + stringWidth(rest[take]) <= width) {
            w += stringWidth(rest[take]);
            take++;
          }
          if (take === 0) take = 1;
          const piece = rest.slice(0, take).join('');
          rest = rest.slice(take);
          if (rest.length) lines.push(piece); else line = piece;
        }
        return;
      }
      if (!line) line = word;
      else if (stringWidth(line) + 1 + stringWidth(word) <= width) line += ` ${word}`;
      else { lines.push(line); line = word; }
    };
    for (const word of words) pushWord(word);
    if (line) lines.push(line);
  }
  return lines;
}
export function indent(str, prefix = '  ') {
  return String(str).split('\n').map((line) => (line ? prefix + line : line)).join('\n');
}
export function dedent(str) {
  const lines = String(str).replace(/^\n/, '').replace(/\s+$/, '').split('\n');
  const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length);
  const min = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(min)).join('\n');
}
export function template(str, values, { missing = 'keep' } = {}) {
  return String(str).replace(/\{\{\s*([\w.]+)\s*\}\}|\$\{\s*([\w.]+)\s*\}/g, (whole, a, b) => {
    const path = (a ?? b).split('.');
    let cur = values;
    for (const key of path) {
      if (cur == null || !(key in Object(cur))) {
        if (missing === 'throw') throw new ReferenceError(`missing template value: ${path.join('.')}`);
        return missing === 'empty' ? '' : whole;
      }
      cur = cur[key];
    }
    return String(cur);
  });
}
export function pluralize(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}
export function oxfordJoin(items, conjunction = 'and') {
  const arr = [...items].map(String);
  if (arr.length <= 1) return arr.join('');
  if (arr.length === 2) return `${arr[0]} ${conjunction} ${arr[1]}`;
  return `${arr.slice(0, -1).join(', ')}, ${conjunction} ${arr.at(-1)}`;
}
export function soundex(word) {
  const codes = { b: 1, f: 1, p: 1, v: 1, c: 2, g: 2, j: 2, k: 2, q: 2, s: 2, x: 2, z: 2, d: 3, t: 3, l: 4, m: 5, n: 5, r: 6 };
  const letters = String(word).toLowerCase().replace(/[^a-z]/g, '');
  if (!letters) return '';
  let prev = codes[letters[0]] ?? 0;
  let out = letters[0].toUpperCase();
  for (const ch of letters.slice(1)) {
    const code = codes[ch] ?? 0;
    if (code && code !== prev) out += code;
    if (ch !== 'h' && ch !== 'w') prev = code;
    if (out.length === 4) break;
  }
  return out.padEnd(4, '0');
}
export function rot13(str) {
  return String(str).replace(/[a-zA-Z]/g, (ch) => {
    const base = ch <= 'Z' ? 65 : 97;
    return String.fromCharCode(((ch.charCodeAt(0) - base + 13) % 26) + base);
  });
}
export function caesar(str, shift) {
  const n = ((shift % 26) + 26) % 26;
  return String(str).replace(/[a-zA-Z]/g, (ch) => {
    const base = ch <= 'Z' ? 65 : 97;
    return String.fromCharCode(((ch.charCodeAt(0) - base + n) % 26) + base);
  });
}
export function wordFrequency(str, { lowercase = true } = {}) {
  const words = String(str).match(/[\p{L}\p{N}']+/gu) ?? [];
  const map = new Map();
  for (const raw of words) {
    const word = lowercase ? raw.toLowerCase() : raw;
    map.set(word, (map.get(word) ?? 0) + 1);
  }
  return map;
}
export function readingTimeMinutes(str, wordsPerMinute = 200) {
  const words = (String(str).match(/\S+/g) ?? []).length;
  return words / wordsPerMinute;
}
export function isPalindrome(str, { ignoreCase = true, alphanumericOnly = true } = {}) {
  let s = String(str).normalize('NFC');
  if (alphanumericOnly) s = s.replace(/[^\p{L}\p{N}]/gu, '');
  if (ignoreCase) s = s.toLowerCase();
  const parts = graphemes(s);
  return parts.every((g, i) => g === parts[parts.length - 1 - i]);
}
export function commonPrefix(strings) {
  const arr = [...strings].map(String);
  if (!arr.length) return '';
  let prefix = graphemes(arr[0]);
  for (const s of arr.slice(1)) {
    const parts = graphemes(s);
    let i = 0;
    while (i < prefix.length && i < parts.length && prefix[i] === parts[i]) i++;
    prefix = prefix.slice(0, i);
    if (!prefix.length) break;
  }
  return prefix.join('');
}
export function commonSuffix(strings) {
  const arr = [...strings].map(String);
  if (!arr.length) return '';
  let suffix = graphemes(arr[0]);
  for (const s of arr.slice(1)) {
    const parts = graphemes(s);
    let i = 0;
    while (
      i < suffix.length && i < parts.length &&
      suffix[suffix.length - 1 - i] === parts[parts.length - 1 - i]
    ) i++;
    suffix = suffix.slice(suffix.length - i);
    if (!suffix.length) break;
  }
  return suffix.join('');
}
export function parseKeyValueLines(str, { separator = '=', comment = '#' } = {}) {
  const out = {};
  for (const rawLine of String(str).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || (comment && line.startsWith(comment))) continue;
    const idx = line.indexOf(separator);
    if (idx === -1) { out[line] = true; continue; }
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + separator.length).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}
export function formatBytes(bytes, { decimals = 2, binary = false } = {}) {
  if (!Number.isFinite(bytes) || bytes < 0) throw new RangeError('bytes must be non-negative');
  const base = binary ? 1024 : 1000;
  const units = binary ? ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'] : ['B', 'kB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes;
  let unit = 0;
  while (value >= base && unit < units.length - 1) { value /= base; unit++; }
  return `${value.toFixed(unit === 0 ? 0 : decimals)} ${units[unit]}`;
}
export function formatDurationMs(ms) {
  if (!Number.isFinite(ms) || ms < 0) throw new RangeError('ms must be non-negative');
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  if (seconds || !parts.length) parts.push(`${seconds}s`);
  return parts.join(' ');
}
