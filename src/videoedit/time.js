export const FPS_PRESETS = Object.freeze({
  film: 23.976,
  cinema: 24,
  pal: 25,
  ntsc: 29.97,
  broadcast: 30,
  palHigh: 50,
  ntscHigh: 59.94,
  high: 60,
  gaming: 120,
});
export function clamp(value, min, max) {
  if (!Number.isFinite(value)) throw new TypeError('value must be finite');
  if (min > max) throw new RangeError('min must not exceed max');
  return Math.min(max, Math.max(min, value));
}
export function clamp01(value) {
  return clamp(value, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function inverseLerp(a, b, value) {
  if (a === b) return 0;
  return (value - a) / (b - a);
}
export function remap(value, inMin, inMax, outMin, outMax) {
  return lerp(outMin, outMax, inverseLerp(inMin, inMax, value));
}
export function roundTo(value, decimals = 3) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
export function nearlyEqual(a, b, epsilon = 1e-9) {
  return Math.abs(a - b) <= epsilon;
}
export function assertFps(fps) {
  if (!Number.isFinite(fps) || fps <= 0) throw new RangeError('fps must be positive');
  return fps;
}
export function secondsToFrames(seconds, fps) {
  assertFps(fps);
  return Math.round(seconds * fps);
}
export function framesToSeconds(frames, fps) {
  assertFps(fps);
  return frames / fps;
}
export function frameDuration(fps) {
  assertFps(fps);
  return 1 / fps;
}
export function snapToFrame(seconds, fps) {
  return framesToSeconds(secondsToFrames(seconds, fps), fps);
}
export function floorToFrame(seconds, fps) {
  assertFps(fps);
  return Math.floor(seconds * fps) / fps;
}
export function ceilToFrame(seconds, fps) {
  assertFps(fps);
  return Math.ceil(seconds * fps) / fps;
}
export function snapToGrid(seconds, gridSeconds) {
  if (!(gridSeconds > 0)) throw new RangeError('grid must be positive');
  return Math.round(seconds / gridSeconds) * gridSeconds;
}
export function formatTimecode(seconds, fps = 25, options = {}) {
  assertFps(fps);
  const separator = options.separator ?? ':';
  const sign = seconds < 0 ? '-' : '';
  const totalFrames = Math.round(Math.abs(seconds) * fps);
  const nominalFps = Math.max(1, Math.round(fps));
  const frames = totalFrames % nominalFps;
  const totalSeconds = Math.floor(totalFrames / nominalFps);
  const secs = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const mins = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  const pad = (n) => String(n).padStart(2, '0');
  if (options.omitHours && hours === 0) {
    return `${sign}${pad(mins)}${separator}${pad(secs)}${separator}${pad(frames)}`;
  }
  return `${sign}${pad(hours)}${separator}${pad(mins)}${separator}${pad(secs)}${separator}${pad(frames)}`;
}
export function parseTimecode(text, fps = 25) {
  assertFps(fps);
  if (typeof text !== 'string') throw new TypeError('timecode must be a string');
  const trimmed = text.trim();
  const match = /^(-)?(?:(\d+):)?(\d{1,2}):(\d{1,2})[:;.](\d{1,3})$/.exec(trimmed);
  if (!match) throw new SyntaxError(`invalid timecode: ${text}`);
  const sign = match[1] ? -1 : 1;
  const hours = Number(match[2] ?? 0);
  const minutes = Number(match[3]);
  const seconds = Number(match[4]);
  const frames = Number(match[5]);
  if (minutes >= 60 || seconds >= 60) throw new RangeError('minutes/seconds out of range');
  const nominalFps = Math.max(1, Math.round(fps));
  if (frames >= nominalFps) throw new RangeError('frame component out of range');
  const whole = hours * 3600 + minutes * 60 + seconds;
  return sign * (whole + frames / fps);
}
export function formatClock(seconds, options = {}) {
  const sign = seconds < 0 ? '-' : '';
  const abs = Math.abs(seconds);
  const millis = options.millis ?? 3;
  const totalWhole = Math.floor(abs);
  const fraction = abs - totalWhole;
  const secs = totalWhole % 60;
  const mins = Math.floor(totalWhole / 60) % 60;
  const hours = Math.floor(totalWhole / 3600);
  const pad = (n) => String(n).padStart(2, '0');
  let out = `${sign}${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  if (millis > 0) {
    const fracText = fraction.toFixed(millis).slice(2);
    out += `${options.comma ? ',' : '.'}${fracText}`;
  }
  return out;
}
export function parseClock(text) {
  if (typeof text !== 'string') throw new TypeError('clock must be a string');
  const match = /^(-)?(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,6}))?$/.exec(text.trim());
  if (!match) throw new SyntaxError(`invalid clock time: ${text}`);
  const sign = match[1] ? -1 : 1;
  const hours = Number(match[2] ?? 0);
  const minutes = Number(match[3]);
  const seconds = Number(match[4]);
  const fraction = match[5] ? Number(`0.${match[5]}`) : 0;
  if (minutes >= 60 || seconds >= 60) throw new RangeError('minutes/seconds out of range');
  return sign * (hours * 3600 + minutes * 60 + seconds + fraction);
}
export function parseDuration(input) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new TypeError('duration must be finite');
    return input;
  }
  if (typeof input !== 'string') throw new TypeError('duration must be number or string');
  const text = input.trim().toLowerCase();
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  if (text.includes(':')) return parseClock(text);
  const pattern = /(-?\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|second|seconds|ms|millisecond|milliseconds|f|frame|frames)/g;
  let total = 0;
  let matched = false;
  let consumed = '';
  for (const match of text.matchAll(pattern)) {
    matched = true;
    consumed += match[0];
    const value = Number(match[1]);
    const unit = match[2];
    if (unit.startsWith('h')) total += value * 3600;
    else if (unit === 'ms' || unit.startsWith('milli')) total += value / 1000;
    else if (unit.startsWith('m')) total += value * 60;
    else if (unit.startsWith('f')) throw new SyntaxError('frame durations need an fps; use framesToSeconds');
    else total += value;
  }
  if (!matched) throw new SyntaxError(`invalid duration: ${input}`);
  const leftover = text.replace(/[\s,]/g, '').replace(consumed.replace(/[\s,]/g, ''), '');
  if (leftover.length > 0) throw new SyntaxError(`invalid duration: ${input}`);
  return total;
}
export function formatDuration(seconds, options = {}) {
  const sign = seconds < 0 ? '-' : '';
  let rest = Math.abs(seconds);
  const hours = Math.floor(rest / 3600);
  rest -= hours * 3600;
  const minutes = Math.floor(rest / 60);
  rest -= minutes * 60;
  const secs = roundTo(rest, options.decimals ?? 2);
  const parts = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);
  return sign + parts.join(' ');
}
export function createRange(start, duration) {
  if (!Number.isFinite(start) || !Number.isFinite(duration)) throw new TypeError('range values must be finite');
  if (duration < 0) throw new RangeError('range duration must not be negative');
  return { start, duration, end: start + duration };
}
export function rangeFromEnds(start, end) {
  return createRange(start, end - start);
}
export function rangeEnd(range) {
  return range.end ?? range.start + range.duration;
}
export function rangeDuration(range) {
  return range.duration ?? rangeEnd(range) - range.start;
}
export function rangeContains(range, time, inclusiveEnd = false) {
  if (time < range.start) return false;
  if (inclusiveEnd) return time <= rangeEnd(range);
  return time < rangeEnd(range);
}
export function rangesOverlap(a, b, epsilon = 1e-9) {
  return a.start < rangeEnd(b) - epsilon && b.start < rangeEnd(a) - epsilon;
}
export function rangeIntersection(a, b) {
  const start = Math.max(a.start, b.start);
  const end = Math.min(rangeEnd(a), rangeEnd(b));
  if (end <= start) return null;
  return rangeFromEnds(start, end);
}
export function rangeUnion(a, b) {
  const start = Math.min(a.start, b.start);
  const end = Math.max(rangeEnd(a), rangeEnd(b));
  return rangeFromEnds(start, end);
}
export function gapBetween(a, b) {
  if (rangesOverlap(a, b)) return 0;
  if (rangeEnd(a) <= b.start) return b.start - rangeEnd(a);
  return a.start - rangeEnd(b);
}
export function shiftRange(range, delta) {
  return createRange(range.start + delta, rangeDuration(range));
}
export function scaleRange(range, factor, anchor = 0) {
  if (!(factor > 0)) throw new RangeError('scale factor must be positive');
  const start = anchor + (range.start - anchor) * factor;
  return createRange(start, rangeDuration(range) * factor);
}
export function splitRangeAt(range, time) {
  if (!rangeContains(range, time)) throw new RangeError('split point outside range');
  const left = rangeFromEnds(range.start, time);
  const right = rangeFromEnds(time, rangeEnd(range));
  return [left, right];
}
export function trimRange(range, edge, amount) {
  if (edge === 'start') {
    const duration = rangeDuration(range) - amount;
    if (duration <= 0) throw new RangeError('trim would empty the range');
    return createRange(range.start + amount, duration);
  }
  if (edge === 'end') {
    const duration = rangeDuration(range) - amount;
    if (duration <= 0) throw new RangeError('trim would empty the range');
    return createRange(range.start, duration);
  }
  throw new RangeError(`unknown edge: ${edge}`);
}
export function sortRanges(ranges) {
  return [...ranges].sort((a, b) => a.start - b.start || rangeEnd(a) - rangeEnd(b));
}
export function mergeRanges(ranges, tolerance = 0) {
  const sorted = sortRanges(ranges);
  const merged = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= rangeEnd(last) + tolerance) {
      const end = Math.max(rangeEnd(last), rangeEnd(range));
      merged[merged.length - 1] = rangeFromEnds(last.start, end);
    } else {
      merged.push(createRange(range.start, rangeDuration(range)));
    }
  }
  return merged;
}
export function invertRanges(ranges, within) {
  const merged = mergeRanges(ranges);
  const gaps = [];
  let cursor = within.start;
  for (const range of merged) {
    const clipped = rangeIntersection(range, within);
    if (!clipped) continue;
    if (clipped.start > cursor) gaps.push(rangeFromEnds(cursor, clipped.start));
    cursor = Math.max(cursor, rangeEnd(clipped));
  }
  if (cursor < rangeEnd(within)) gaps.push(rangeFromEnds(cursor, rangeEnd(within)));
  return gaps;
}
export function totalCoveredDuration(ranges) {
  return mergeRanges(ranges).reduce((sum, range) => sum + rangeDuration(range), 0);
}
export function bpmToBeatDuration(bpm) {
  if (!(bpm > 0)) throw new RangeError('bpm must be positive');
  return 60 / bpm;
}
export function beatTimes(bpm, duration, offset = 0, subdivision = 1) {
  const step = bpmToBeatDuration(bpm) / subdivision;
  const times = [];
  for (let t = offset; t <= duration + 1e-9; t += step) {
    if (t >= 0) times.push(roundTo(t, 6));
  }
  return times;
}
export function nearestBeat(time, bpm, offset = 0, subdivision = 1) {
  const step = bpmToBeatDuration(bpm) / subdivision;
  return offset + Math.round((time - offset) / step) * step;
}
export function quantizeToBeat(time, bpm, offset = 0, subdivision = 1, strength = 1) {
  const target = nearestBeat(time, bpm, offset, subdivision);
  return lerp(time, target, clamp01(strength));
}
export function barDuration(bpm, beatsPerBar = 4) {
  return bpmToBeatDuration(bpm) * beatsPerBar;
}
export function timeToBarBeat(time, bpm, beatsPerBar = 4, offset = 0) {
  const beat = bpmToBeatDuration(bpm);
  const elapsedBeats = Math.max(0, (time - offset) / beat);
  const bar = Math.floor(elapsedBeats / beatsPerBar);
  const beatInBar = Math.floor(elapsedBeats % beatsPerBar);
  const fraction = elapsedBeats - Math.floor(elapsedBeats);
  return { bar: bar + 1, beat: beatInBar + 1, fraction };
}
export function sampleTimes(start, duration, fps) {
  assertFps(fps);
  const count = Math.max(0, Math.floor(duration * fps));
  const times = [];
  for (let i = 0; i < count; i += 1) times.push(start + i / fps);
  return times;
}
export function retimeDuration(sourceDuration, speed) {
  if (!(speed > 0)) throw new RangeError('speed must be positive');
  return sourceDuration / speed;
}
export function speedForDuration(sourceDuration, targetDuration) {
  if (!(targetDuration > 0)) throw new RangeError('target duration must be positive');
  return sourceDuration / targetDuration;
}
export function rampedDuration(sourceDuration, fromSpeed, toSpeed, steps = 100) {
  if (!(fromSpeed > 0) || !(toSpeed > 0)) throw new RangeError('speeds must be positive');
  let timeline = 0;
  const slice = sourceDuration / steps;
  for (let i = 0; i < steps; i += 1) {
    const t = (i + 0.5) / steps;
    timeline += slice / lerp(fromSpeed, toSpeed, t);
  }
  return timeline;
}
export function nearestSnap(time, candidates, threshold) {
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const distance = Math.abs(candidate - time);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  if (best === null || bestDistance > threshold) return { time, snapped: false, target: null };
  return { time: best, snapped: true, target: best };
}
