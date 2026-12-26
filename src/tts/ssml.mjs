// SSML-lite parser: speak, voice, prosody, emphasis, break,
// say-as, phoneme, sub, p and s elements. Lenient by design:
// unknown tags are ignored but their text content is kept.
import { digitsToWords } from './numbers.mjs';
import { spellOut, normalizeLang } from './g2p.mjs';
import { parsePhonemeString } from './g2p.mjs';

export const SSML_TAGS = Object.freeze([
  'speak', 'voice', 'prosody', 'emphasis', 'break',
  'say-as', 'phoneme', 'sub', 'p', 's', 'lang', 'audio',
]);

const VOID_TAGS = new Set(['break', 'audio']);

export function isSsml(text) {
  return /<\s*(speak|voice|prosody|emphasis|break|say-as|phoneme|sub)\b/i
    .test(String(text));
}

export function decodeEntities(text) {
  return String(text)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

export function encodeEntities(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseAttributes(attrText) {
  const attrs = {};
  const re = /([a-zA-Z][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = re.exec(attrText)) !== null) {
    attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

// Tokenize into {type:'open'|'close'|'selfclose'|'text', name?, attrs?, value?}
export function tokenizeSsml(input) {
  const text = String(input);
  const tokens = [];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![^>]*>|<\/?[a-zA-Z][^>]*?>|[^<]+/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    const raw = match[0];
    if (raw.startsWith('<!--') || raw.startsWith('<?') || raw.startsWith('<!')) {
      continue;
    }
    if (raw.startsWith('</')) {
      const name = raw.slice(2, -1).trim().toLowerCase();
      tokens.push({ type: 'close', name });
    } else if (raw.startsWith('<')) {
      const selfClosing = raw.endsWith('/>');
      const inner = raw.slice(1, selfClosing ? -2 : -1).trim();
      const spaceAt = inner.search(/\s/);
      const name = (spaceAt === -1 ? inner : inner.slice(0, spaceAt)).toLowerCase();
      const attrs = spaceAt === -1 ? {} : parseAttributes(inner.slice(spaceAt + 1));
      tokens.push({
        type: selfClosing || VOID_TAGS.has(name) ? 'selfclose' : 'open',
        name,
        attrs,
      });
    } else {
      const value = decodeEntities(raw);
      if (value.trim() !== '' || value.includes(' ')) {
        tokens.push({ type: 'text', value });
      }
    }
  }
  return tokens;
}

// Build a simple element tree; mismatched close tags are tolerated.
export function parseSsmlTree(input) {
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  for (const token of tokenizeSsml(input)) {
    const parent = stack[stack.length - 1];
    if (token.type === 'text') {
      parent.children.push({ name: '#text', value: token.value, children: [] });
    } else if (token.type === 'open') {
      const node = { name: token.name, attrs: token.attrs, children: [] };
      parent.children.push(node);
      stack.push(node);
    } else if (token.type === 'selfclose') {
      parent.children.push({ name: token.name, attrs: token.attrs, children: [] });
    } else if (token.type === 'close') {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].name === token.name) {
          stack.length = i;
          break;
        }
      }
    }
  }
  return root;
}

export function parseBreakTime(attrs = {}) {
  if (attrs.time) {
    const match = String(attrs.time).trim().match(/^([\d.]+)\s*(ms|s)?$/i);
    if (match) {
      const value = parseFloat(match[1]);
      return (match[2] || 'ms').toLowerCase() === 's' ? value * 1000 : value;
    }
  }
  const strengths = {
    none: 0, 'x-weak': 100, weak: 250, medium: 500,
    strong: 800, 'x-strong': 1200,
  };
  if (attrs.strength && strengths[attrs.strength] !== undefined) {
    return strengths[attrs.strength];
  }
  return 500;
}

export function parseProsodyRate(value, current = 1) {
  if (value === undefined) return current;
  const text = String(value).trim().toLowerCase();
  const named = {
    'x-slow': 0.55, slow: 0.75, medium: 1, fast: 1.35, 'x-fast': 1.7,
  };
  if (named[text] !== undefined) return named[text];
  if (text.endsWith('%')) return current * (parseFloat(text) / 100 || 1);
  const numeric = parseFloat(text);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : current;
}

// Returns pitch offset in normalized units (-1..1) relative to current.
export function parseProsodyPitch(value, current = 0) {
  if (value === undefined) return current;
  const text = String(value).trim().toLowerCase();
  const named = {
    'x-low': -0.8, low: -0.4, medium: 0, high: 0.4, 'x-high': 0.8,
  };
  if (named[text] !== undefined) return named[text];
  if (text.endsWith('st')) return current + parseFloat(text) / 6;
  if (text.endsWith('%')) return current + (parseFloat(text) - 100) / 60;
  if (text.endsWith('hz')) return current;
  const numeric = parseFloat(text);
  return Number.isFinite(numeric) ? numeric : current;
}

export function parseProsodyVolume(value, currentDb = 0) {
  if (value === undefined) return currentDb;
  const text = String(value).trim().toLowerCase();
  const named = {
    silent: -60, 'x-soft': -12, soft: -6, medium: 0, loud: 4, 'x-loud': 8,
  };
  if (named[text] !== undefined) return named[text];
  if (text.endsWith('db')) return currentDb + parseFloat(text);
  const numeric = parseFloat(text);
  return Number.isFinite(numeric) ? numeric : currentDb;
}

const DEFAULT_CONTEXT = {
  lang: 'pl',
  voice: null,
  rate: 1,
  pitchOffset: 0,
  volumeDb: 0,
  emphasis: 0,
};

function nodeText(node) {
  if (node.name === '#text') return node.value;
  return node.children.map(nodeText).join('');
}

// Flatten an SSML document into synthesis events:
// {type:'text', text, context} | {type:'break', durationMs, context}
// | {type:'phonemes', phonemes, context}
export function ssmlToEvents(input, defaults = {}) {
  const tree = parseSsmlTree(input);
  const events = [];
  const baseContext = { ...DEFAULT_CONTEXT, ...defaults };

  function walk(node, context) {
    if (node.name === '#text') {
      const text = node.value.replace(/\s+/g, ' ');
      if (text.trim() !== '') {
        events.push({ type: 'text', text: text.trim(), context: { ...context } });
      }
      return;
    }
    const next = { ...context };
    switch (node.name) {
      case 'speak': {
        const lang = node.attrs['xml:lang'] || node.attrs.lang;
        if (lang) next.lang = normalizeLang(lang);
        break;
      }
      case 'lang': {
        const lang = node.attrs['xml:lang'] || node.attrs.lang;
        if (lang) next.lang = normalizeLang(lang);
        break;
      }
      case 'voice': {
        if (node.attrs.name) next.voice = node.attrs.name.toLowerCase();
        if (node.attrs['xml:lang'] || node.attrs.lang) {
          next.lang = normalizeLang(node.attrs['xml:lang'] || node.attrs.lang);
        }
        break;
      }
      case 'prosody': {
        next.rate = parseProsodyRate(node.attrs.rate, context.rate);
        next.pitchOffset = parseProsodyPitch(node.attrs.pitch, context.pitchOffset);
        next.volumeDb = parseProsodyVolume(node.attrs.volume, context.volumeDb);
        break;
      }
      case 'emphasis': {
        const level = (node.attrs.level || 'moderate').toLowerCase();
        next.emphasis = { reduced: -1, none: 0, moderate: 1, strong: 2 }[level] ?? 1;
        break;
      }
      case 'break': {
        events.push({
          type: 'break',
          durationMs: parseBreakTime(node.attrs),
          context: { ...next },
        });
        return;
      }
      case 'phoneme': {
        const ph = node.attrs.ph || '';
        const phonemes = parsePhonemeString(ph);
        if (phonemes.length > 0) {
          events.push({ type: 'phonemes', phonemes, context: { ...next } });
        } else {
          const fallback = nodeText(node).trim();
          if (fallback) events.push({ type: 'text', text: fallback, context: { ...next } });
        }
        return;
      }
      case 'sub': {
        const alias = node.attrs.alias || nodeText(node);
        if (alias.trim()) {
          events.push({ type: 'text', text: alias.trim(), context: { ...next } });
        }
        return;
      }
      case 'say-as': {
        const interpret = (node.attrs['interpret-as'] || '').toLowerCase();
        const raw = nodeText(node).trim();
        let spoken = raw;
        if (interpret === 'characters' || interpret === 'spell-out') {
          spoken = spellOut(raw.replace(/\s+/g, ''), next.lang);
        } else if (interpret === 'digits') {
          spoken = digitsToWords(raw, next.lang);
        } else if (interpret === 'cardinal' || interpret === 'number') {
          spoken = raw;
        }
        if (spoken) events.push({ type: 'text', text: spoken, context: { ...next } });
        return;
      }
      case 'p':
      case 's': {
        for (const child of node.children) walk(child, next);
        events.push({
          type: 'break',
          durationMs: node.name === 'p' ? 650 : 350,
          context: { ...next },
        });
        return;
      }
      default:
        break;
    }
    for (const child of node.children) walk(child, next);
  }

  walk(tree, baseContext);
  // Merge adjacent text events with identical context.
  const merged = [];
  for (const event of events) {
    const last = merged[merged.length - 1];
    if (event.type === 'text' && last?.type === 'text'
      && JSON.stringify(last.context) === JSON.stringify(event.context)) {
      last.text = `${last.text} ${event.text}`;
    } else {
      merged.push(event);
    }
  }
  return merged;
}

export function stripSsml(input) {
  return ssmlToEvents(input)
    .filter((e) => e.type === 'text')
    .map((e) => e.text)
    .join(' ');
}

export function validateSsml(input) {
  const problems = [];
  const tokens = tokenizeSsml(input);
  const stack = [];
  for (const token of tokens) {
    if (token.type === 'open') {
      if (!SSML_TAGS.includes(token.name)) {
        problems.push(`unknown tag <${token.name}>`);
      }
      stack.push(token.name);
    } else if (token.type === 'close') {
      const at = stack.lastIndexOf(token.name);
      if (at === -1) problems.push(`unmatched </${token.name}>`);
      else stack.length = at;
    } else if (token.type === 'selfclose') {
      if (!SSML_TAGS.includes(token.name)) {
        problems.push(`unknown tag <${token.name}/>`);
      }
      if (token.name === 'break' && token.attrs.time
        && !/^[\d.]+\s*(ms|s)?$/i.test(token.attrs.time)) {
        problems.push(`bad break time ${JSON.stringify(token.attrs.time)}`);
      }
    }
  }
  for (const name of stack) problems.push(`unclosed <${name}>`);
  return { ok: problems.length === 0, problems };
}
