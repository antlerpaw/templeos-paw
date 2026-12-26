import { clamp, formatClock, parseClock } from './time.js';
let cueCounter = 0;
export function createCue(start, end, text, options = {}) {
  if (!(end > start)) throw new RangeError('cue end must be after start');
  cueCounter += 1;
  return {
    id: options.id ?? `cue-${cueCounter}`,
    start,
    end,
    duration: end - start,
    text,
    speaker: options.speaker ?? null,
    style: options.style ?? 'default',
    position: options.position ?? null,
    language: options.language ?? null,
  };
}
export function stripTags(text) {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}
export function wrapText(text, maxChars = 42) {
  const words = stripTags(text).split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const lines = [];
  let current = words[0];
  for (const word of words.slice(1)) {
    if ((current + ' ' + word).length <= maxChars) current += ' ' + word;
    else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);
  return lines.join('\n');
}
export function balanceLines(text, maxChars = 42) {
  const plain = stripTags(text).replace(/\n/g, ' ');
  if (plain.length <= maxChars) return plain;
  const words = plain.split(/\s+/);
  let best = null;
  let bestScore = Infinity;
  for (let i = 1; i < words.length; i += 1) {
    const first = words.slice(0, i).join(' ');
    const second = words.slice(i).join(' ');
    if (first.length > maxChars || second.length > maxChars) continue;
    const score = Math.abs(first.length - second.length);
    if (score < bestScore) {
      bestScore = score;
      best = `${first}\n${second}`;
    }
  }
  return best ?? wrapText(plain, maxChars);
}
export function parseSRT(text) {
  const blocks = text.replace(/\r\n/g, '\n').trim().split(/\n\s*\n/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n').filter((line) => line.trim() !== '');
    if (!lines.length) continue;
    let timeIndex = lines.findIndex((line) => line.includes('-->'));
    if (timeIndex < 0) continue;
    const [startText, endText] = lines[timeIndex].split('-->').map((part) => part.trim());
    const start = parseClock(startText);
    const end = parseClock(endText.split(/\s+/)[0]);
    const body = lines.slice(timeIndex + 1).join('\n');
    cues.push(createCue(start, end, body));
  }
  return cues.sort((a, b) => a.start - b.start);
}
export function serializeSRT(cues) {
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  return sorted.map((cue, index) => {
    const start = formatClock(cue.start, { comma: true });
    const end = formatClock(cue.end, { comma: true });
    return `${index + 1}\n${start} --> ${end}\n${cue.text}`;
  }).join('\n\n') + '\n';
}
export function parseVTT(text) {
  const normalized = text.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('WEBVTT')) throw new SyntaxError('missing WEBVTT header');
  const blocks = normalized.split(/\n\s*\n/).slice(1);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n').filter((line) => line.trim() !== '');
    if (!lines.length) continue;
    if (lines[0].startsWith('NOTE') || lines[0].startsWith('STYLE')) continue;
    const timeIndex = lines.findIndex((line) => line.includes('-->'));
    if (timeIndex < 0) continue;
    const [startText, rest] = lines[timeIndex].split('-->').map((part) => part.trim());
    const endText = rest.split(/\s+/)[0];
    const settings = rest.slice(endText.length).trim();
    const body = lines.slice(timeIndex + 1).join('\n');
    const cue = createCue(parseClock(startText), parseClock(endText), body);
    if (timeIndex > 0) cue.id = lines[0];
    if (settings) cue.position = settings;
    cues.push(cue);
  }
  return cues.sort((a, b) => a.start - b.start);
}
export function serializeVTT(cues, options = {}) {
  const header = options.title ? `WEBVTT - ${options.title}\n` : 'WEBVTT\n';
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  const body = sorted.map((cue) => {
    const start = formatClock(cue.start);
    const end = formatClock(cue.end);
    const settings = typeof cue.position === 'string' ? ` ${cue.position}` : '';
    return `${start} --> ${end}${settings}\n${cue.text}`;
  }).join('\n\n');
  return `${header}\n${body}\n`;
}
export function serializeASS(cues, options = {}) {
  const width = options.width ?? 1920;
  const height = options.height ?? 1080;
  const font = options.font ?? 'Arial';
  const size = options.fontSize ?? 54;
  const lines = [
    '[Script Info]',
    `Title: ${options.title ?? 'templeos-paw subtitles'}`,
    'ScriptType: v4.00+',
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Italic, Alignment, MarginL, MarginR, MarginV, Outline, Shadow',
    `Style: Default,${font},${size},&H00FFFFFF,&H00000000,&H64000000,0,0,2,40,40,48,2,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  const assTime = (seconds) => formatClock(seconds, { millis: 2 }).replace(/^0/, '');
  for (const cue of [...cues].sort((a, b) => a.start - b.start)) {
    const body = stripTags(cue.text).replace(/\n/g, '\\N');
    lines.push(`Dialogue: 0,${assTime(cue.start)},${assTime(cue.end)},Default,${cue.speaker ?? ''},0,0,0,,${body}`);
  }
  return lines.join('\n') + '\n';
}
export function detectSubtitleFormat(text) {
  const trimmed = text.trimStart();
  if (trimmed.startsWith('WEBVTT')) return 'vtt';
  if (trimmed.includes('[Script Info]')) return 'ass';
  if (/^\d+\s*\n\d{2}:\d{2}:\d{2},\d{3}\s*-->/.test(trimmed)) return 'srt';
  if (trimmed.includes('-->')) return 'srt';
  return 'unknown';
}
export function parseSubtitles(text) {
  const format = detectSubtitleFormat(text);
  if (format === 'vtt') return parseVTT(text);
  if (format === 'srt') return parseSRT(text);
  throw new SyntaxError(`unsupported subtitle format: ${format}`);
}
export const SUBTITLE_STYLES = Object.freeze({
  default: { fontFamily: 'Arial', fontSize: 48, color: '#ffffff', background: 'rgba(0,0,0,0.55)', outline: 2, align: 'center', bottom: 48 },
  cinematic: { fontFamily: 'Georgia', fontSize: 44, color: '#f5eeda', background: 'transparent', outline: 3, align: 'center', bottom: 64 },
  shorts: { fontFamily: 'Arial Black', fontSize: 72, color: '#ffffff', background: 'transparent', outline: 5, align: 'center', bottom: 220, uppercase: true, highlight: '#ffd23f' },
  karaoke: { fontFamily: 'Verdana', fontSize: 52, color: '#ffffff', background: 'rgba(0,0,0,0.4)', outline: 2, align: 'center', bottom: 56, highlight: '#4dd0e1' },
  minimal: { fontFamily: 'Helvetica', fontSize: 36, color: '#eeeeee', background: 'transparent', outline: 1, align: 'left', bottom: 32 },
});
export class SubtitleTrack {
  constructor(cues = [], options = {}) {
    this.language = options.language ?? 'en';
    this.styleName = options.style ?? 'default';
    this.cues = [];
    for (const cue of cues) this.addCue(cue);
  }
  addCue(input) {
    const cue = input.end !== undefined && input.text !== undefined && input.id
      ? { ...input, duration: input.end - input.start }
      : createCue(input.start, input.end ?? input.start + input.duration, input.text, input);
    this.cues.push(cue);
    this.cues.sort((a, b) => a.start - b.start);
    return cue;
  }
  removeCue(cueId) {
    const before = this.cues.length;
    this.cues = this.cues.filter((cue) => cue.id !== cueId);
    return this.cues.length !== before;
  }
  getCue(cueId) {
    return this.cues.find((cue) => cue.id === cueId) ?? null;
  }
  cuesAt(time) {
    return this.cues.filter((cue) => time >= cue.start && time < cue.end);
  }
  cuesInRange(start, end) {
    return this.cues.filter((cue) => cue.start < end && cue.end > start);
  }
  shiftAll(delta) {
    for (const cue of this.cues) {
      cue.start = Math.max(0, cue.start + delta);
      cue.end = Math.max(cue.start + 0.01, cue.end + delta);
      cue.duration = cue.end - cue.start;
    }
    this.cues.sort((a, b) => a.start - b.start);
    return this;
  }
  scaleTiming(factor, anchor = 0) {
    if (!(factor > 0)) throw new RangeError('scale factor must be positive');
    for (const cue of this.cues) {
      cue.start = anchor + (cue.start - anchor) * factor;
      cue.end = anchor + (cue.end - anchor) * factor;
      cue.duration = cue.end - cue.start;
    }
    return this;
  }
  splitCue(cueId, atTime) {
    const cue = this.getCue(cueId);
    if (!cue) throw new RangeError(`unknown cue: ${cueId}`);
    if (atTime <= cue.start || atTime >= cue.end) throw new RangeError('split point outside cue');
    const words = stripTags(cue.text).split(/\s+/).filter(Boolean);
    const fraction = (atTime - cue.start) / cue.duration;
    const splitIndex = clamp(Math.round(words.length * fraction), 1, Math.max(1, words.length - 1));
    const leftText = words.slice(0, splitIndex).join(' ') || cue.text;
    const rightText = words.slice(splitIndex).join(' ') || cue.text;
    const right = createCue(atTime, cue.end, rightText, { speaker: cue.speaker, style: cue.style });
    cue.end = atTime;
    cue.duration = cue.end - cue.start;
    cue.text = leftText;
    this.cues.push(right);
    this.cues.sort((a, b) => a.start - b.start);
    return [cue, right];
  }
  mergeCues(cueIds) {
    const selected = cueIds.map((id) => this.getCue(id)).filter(Boolean)
      .sort((a, b) => a.start - b.start);
    if (selected.length < 2) throw new RangeError('merging needs at least two cues');
    const merged = createCue(
      selected[0].start,
      selected[selected.length - 1].end,
      selected.map((cue) => stripTags(cue.text)).join(' '),
      { speaker: selected[0].speaker },
    );
    this.cues = this.cues.filter((cue) => !cueIds.includes(cue.id));
    this.cues.push(merged);
    this.cues.sort((a, b) => a.start - b.start);
    return merged;
  }
  fixOverlaps(minGap = 0.08, minDuration = 0.4) {
    const sorted = [...this.cues].sort((a, b) => a.start - b.start);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const current = sorted[i];
      if (current.start < prev.end + minGap) {
        prev.end = Math.max(prev.start + minDuration, current.start - minGap);
        prev.duration = prev.end - prev.start;
      }
    }
    this.cues = sorted;
    return this;
  }
  enforceMinDuration(minDuration = 0.8) {
    for (const cue of this.cues) {
      if (cue.duration < minDuration) {
        cue.end = cue.start + minDuration;
        cue.duration = minDuration;
      }
    }
    return this.fixOverlaps();
  }
  readingSpeed(cue) {
    const chars = stripTags(cue.text).replace(/\s/g, '').length;
    return chars / Math.max(0.01, cue.duration);
  }
  validate(options = {}) {
    const maxCps = options.maxCps ?? 21;
    const maxLine = options.maxLineLength ?? 42;
    const minDuration = options.minDuration ?? 0.4;
    const issues = [];
    const sorted = [...this.cues].sort((a, b) => a.start - b.start);
    for (let i = 0; i < sorted.length; i += 1) {
      const cue = sorted[i];
      if (cue.duration < minDuration) issues.push({ cueId: cue.id, problem: 'too short' });
      if (this.readingSpeed(cue) > maxCps) issues.push({ cueId: cue.id, problem: 'reading speed too high' });
      for (const line of cue.text.split('\n')) {
        if (stripTags(line).length > maxLine) issues.push({ cueId: cue.id, problem: 'line too long' });
      }
      const next = sorted[i + 1];
      if (next && next.start < cue.end) issues.push({ cueId: cue.id, problem: `overlaps ${next.id}` });
      if (!stripTags(cue.text).trim()) issues.push({ cueId: cue.id, problem: 'empty text' });
    }
    return issues;
  }
  stats() {
    const totalDuration = this.cues.reduce((sum, cue) => sum + cue.duration, 0);
    const words = this.cues.reduce(
      (sum, cue) => sum + stripTags(cue.text).split(/\s+/).filter(Boolean).length, 0,
    );
    return {
      cues: this.cues.length,
      totalDuration,
      words,
      averageCps: this.cues.length
        ? this.cues.reduce((sum, cue) => sum + this.readingSpeed(cue), 0) / this.cues.length
        : 0,
      firstStart: this.cues.length ? this.cues[0].start : null,
      lastEnd: this.cues.length ? Math.max(...this.cues.map((cue) => cue.end)) : null,
    };
  }
  search(query) {
    const needle = query.toLowerCase();
    return this.cues.filter((cue) => stripTags(cue.text).toLowerCase().includes(needle));
  }
  toSRT() {
    return serializeSRT(this.cues);
  }
  toVTT() {
    return serializeVTT(this.cues);
  }
  toASS(options) {
    return serializeASS(this.cues, options);
  }
  clone() {
    return new SubtitleTrack(structuredClone(this.cues), { language: this.language, style: this.styleName });
  }
  toJSON() {
    return { language: this.language, style: this.styleName, cues: structuredClone(this.cues) };
  }
  static fromJSON(json) {
    return new SubtitleTrack(json?.cues ?? [], { language: json?.language, style: json?.style });
  }
}
export function wordTimings(cue) {
  const words = stripTags(cue.text).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const weights = words.map((word) => Math.max(2, word.length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = cue.start;
  return words.map((word, index) => {
    const duration = cue.duration * (weights[index] / total);
    const timing = { word, start: cursor, end: cursor + duration, duration };
    cursor += duration;
    return timing;
  });
}
export function karaokeCues(cue) {
  return wordTimings(cue).map((timing, index, all) => {
    const before = all.slice(0, index).map((item) => item.word).join(' ');
    const after = all.slice(index + 1).map((item) => item.word).join(' ');
    const text = [before, `<b>${timing.word}</b>`, after].filter(Boolean).join(' ');
    return createCue(timing.start, timing.end, text, { speaker: cue.speaker });
  });
}
export function cuesFromTranscript(words, options = {}) {
  const maxChars = options.maxChars ?? 84;
  const maxDuration = options.maxDuration ?? 4;
  const pauseThreshold = options.pauseThreshold ?? 0.6;
  const cues = [];
  let current = [];
  const flush = () => {
    if (!current.length) return;
    const start = current[0].start;
    const end = current[current.length - 1].end;
    const text = balanceLines(current.map((word) => word.word).join(' '), maxChars / 2);
    cues.push(createCue(start, Math.max(end, start + 0.5), text));
    current = [];
  };
  for (const word of words) {
    const previous = current[current.length - 1];
    const textLength = current.reduce((sum, item) => sum + item.word.length + 1, 0);
    if (previous && (
      word.start - previous.end > pauseThreshold
      || textLength + word.word.length > maxChars
      || word.end - current[0].start > maxDuration
    )) flush();
    current.push(word);
  }
  flush();
  return cues;
}
export function retimeCuesForSpeed(cues, speed, anchor = 0) {
  if (!(speed > 0)) throw new RangeError('speed must be positive');
  return cues.map((cue) => createCue(
    anchor + (cue.start - anchor) / speed,
    anchor + (cue.end - anchor) / speed,
    cue.text,
    { speaker: cue.speaker, style: cue.style },
  ));
}
export function translateCuePlaceholders(cues, dictionary) {
  return cues.map((cue) => ({
    ...cue,
    text: dictionary[stripTags(cue.text)] ?? cue.text,
  }));
}
