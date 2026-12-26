import { clamp, clamp01, snapToFrame } from './time.js';
import { clipEnd, sourceTimeAt } from './timeline.js';
import { evaluateEffectStack, evaluateTransition, transitionProgress } from './effects.js';
import { AudioMixer, fadeGain } from './audio.js';
export function clipLocalTime(clip, timelineTime) {
  return timelineTime - clip.start;
}
export function clipProgress(clip, timelineTime) {
  return clamp01(clipLocalTime(clip, timelineTime) / clip.duration);
}
export function evaluateClipAt(clip, track, timelineTime) {
  const localTime = clipLocalTime(clip, timelineTime);
  const stack = evaluateEffectStack(clip.effects, localTime);
  let opacity = clip.opacity * stack.opacity;
  let transition = null;
  if (clip.transitionIn && localTime < clip.transitionIn.duration) {
    const progress = clamp01(localTime / clip.transitionIn.duration);
    transition = { edge: 'in', ...evaluateTransition(clip.transitionIn, progress) };
    opacity *= transition.incoming.opacity;
  }
  const remaining = clip.duration - localTime;
  if (clip.transitionOut && remaining < clip.transitionOut.duration) {
    const progress = clamp01(1 - remaining / clip.transitionOut.duration);
    transition = { edge: 'out', ...evaluateTransition(clip.transitionOut, progress) };
    opacity *= transition.outgoing.opacity;
  }
  const fade = fadeGain(localTime, clip.duration, clip.fadeIn, clip.fadeOut);
  return {
    clipId: clip.id,
    trackId: track.id,
    kind: track.kind,
    name: clip.name,
    sourceId: clip.sourceId,
    localTime,
    sourceTime: sourceTimeAt(clip, timelineTime),
    progress: clipProgress(clip, timelineTime),
    opacity: opacity * fade,
    transform: stack.transform,
    crop: stack.crop,
    cssFilter: stack.cssFilter,
    cssTransform: stack.cssTransform,
    grade: stack.grade,
    effects: stack.effects,
    transition,
    text: clip.text,
    speed: clip.speed,
    reversed: clip.reversed,
  };
}
export function evaluateTimelineAt(timeline, time, options = {}) {
  const mixer = options.mixer ?? new AudioMixer().syncFromTimeline(timeline);
  const video = [];
  const audio = [];
  const subtitles = [];
  const overlays = [];
  for (const track of timeline.tracks) {
    if (track.hidden && track.kind !== 'audio') continue;
    for (const clip of track.clips) {
      if (!clip.enabled) continue;
      if (time < clip.start || time >= clipEnd(clip)) continue;
      const evaluated = evaluateClipAt(clip, track, time);
      if (track.kind === 'video' || track.kind === 'adjustment') video.push(evaluated);
      else if (track.kind === 'subtitle') subtitles.push(evaluated);
      else if (track.kind === 'title') overlays.push(evaluated);
      if (track.kind === 'audio' || track.kind === 'video') {
        const localTime = clipLocalTime(clip, time);
        const fade = fadeGain(localTime, clip.duration, clip.fadeIn, clip.fadeOut);
        const mix = mixer.effectiveGain(track.id, clip.volumeDb, clip.pan);
        audio.push({
          clipId: clip.id,
          trackId: track.id,
          name: clip.name,
          sourceTime: evaluated.sourceTime,
          gain: mix.gain * fade,
          gainDb: mix.gainDb,
          left: mix.left * fade,
          right: mix.right * fade,
          pan: mix.pan,
          audible: mix.audible,
          fade,
        });
      }
    }
  }
  let subtitleCues = [];
  if (options.subtitleTrack) subtitleCues = options.subtitleTrack.cuesAt(time);
  return {
    time,
    frame: Math.round(time * timeline.fps),
    duration: timeline.duration(),
    video,
    audio,
    subtitles,
    subtitleCues,
    overlays,
    topVideo: video.length ? video[video.length - 1] : null,
    isGap: video.length === 0,
  };
}
export function activeTransitionAt(timeline, time) {
  const results = [];
  for (const track of timeline.tracks) {
    const sorted = [...track.clips].sort((a, b) => a.start - b.start);
    for (let i = 0; i < sorted.length - 1; i += 1) {
      const outgoing = sorted[i];
      const incoming = sorted[i + 1];
      const transition = outgoing.transitionOut ?? incoming.transitionIn;
      if (!transition || transition.duration <= 0) continue;
      const cut = clipEnd(outgoing);
      const progress = transitionProgress(cut, transition, time);
      const windowStart = cut - transition.duration / 2;
      const windowEnd = cut + transition.duration / 2;
      if (time >= windowStart && time <= windowEnd) {
        results.push({
          trackId: track.id,
          outgoingId: outgoing.id,
          incomingId: incoming.id,
          cut,
          ...evaluateTransition(transition, progress),
        });
      }
    }
  }
  return results;
}
export class PlaybackEngine {
  constructor(timeline, options = {}) {
    this.timeline = timeline;
    this.time = options.startTime ?? 0;
    this.playing = false;
    this.rate = 1;
    this.loop = options.loop ?? false;
    this.loopRange = options.loopRange ?? null;
    this.onFrame = options.onFrame ?? null;
    this.onEnded = options.onEnded ?? null;
    this.mixer = options.mixer ?? new AudioMixer().syncFromTimeline(timeline);
    this.subtitleTrack = options.subtitleTrack ?? null;
  }
  duration() {
    return this.timeline.duration();
  }
  seek(time, options = {}) {
    let target = clamp(time, 0, Math.max(0, this.duration()));
    if (options.snapToFrame) target = snapToFrame(target, this.timeline.fps);
    this.time = target;
    this.timeline.playhead = target;
    return this.frame();
  }
  play(rate = 1) {
    this.rate = rate;
    this.playing = true;
    return this;
  }
  pause() {
    this.playing = false;
    return this;
  }
  toggle() {
    this.playing = !this.playing;
    return this.playing;
  }
  shuttle(direction) {
    const steps = [0, 0.25, 0.5, 1, 2, 4, 8];
    const current = Math.abs(this.rate);
    let index = steps.findIndex((step) => step >= current);
    if (index < 0) index = steps.length - 1;
    if (Math.sign(this.rate) === direction || this.rate === 0) index = Math.min(steps.length - 1, index + 1);
    else index = 2;
    this.rate = direction * steps[index];
    this.playing = this.rate !== 0;
    return this.rate;
  }
  stopShuttle() {
    this.rate = 1;
    this.playing = false;
  }
  stepFrames(frames) {
    return this.seek(this.time + frames / this.timeline.fps, { snapToFrame: true });
  }
  nextEdit() {
    const point = this.timeline.nextEditPoint(this.time);
    if (point !== null) this.seek(point);
    return point;
  }
  prevEdit() {
    const point = this.timeline.prevEditPoint(this.time);
    if (point !== null) this.seek(point);
    return point;
  }
  setLoopRange(start, end) {
    if (!(end > start)) throw new RangeError('loop end must be after start');
    this.loopRange = { start, end };
    this.loop = true;
    return this.loopRange;
  }
  clearLoop() {
    this.loop = false;
    this.loopRange = null;
  }
  advance(dt) {
    if (!this.playing) return this.frame();
    if (!(dt >= 0)) throw new RangeError('dt must not be negative');
    let next = this.time + dt * this.rate;
    const range = this.loopRange ?? { start: 0, end: this.duration() };
    if (this.loop && this.rate > 0 && next >= range.end) {
      const span = range.end - range.start;
      next = span > 0 ? range.start + ((next - range.start) % span) : range.start;
    } else if (this.loop && this.rate < 0 && next <= range.start) {
      const span = range.end - range.start;
      next = span > 0 ? range.end - ((range.end - next) % span) : range.end;
    } else if (next >= this.duration() && this.rate > 0) {
      next = this.duration();
      this.playing = false;
      if (this.onEnded) this.onEnded(this.frame());
    } else if (next <= 0 && this.rate < 0) {
      next = 0;
      this.playing = false;
    }
    this.time = clamp(next, 0, Math.max(0, this.duration()));
    this.timeline.playhead = this.time;
    const frame = this.frame();
    if (this.onFrame) this.onFrame(frame);
    return frame;
  }
  frame() {
    return evaluateTimelineAt(this.timeline, this.time, {
      mixer: this.mixer,
      subtitleTrack: this.subtitleTrack,
    });
  }
  timecode() {
    const fps = this.timeline.fps;
    const totalFrames = Math.round(this.time * fps);
    const nominal = Math.round(fps);
    const pad = (n) => String(n).padStart(2, '0');
    const frames = totalFrames % nominal;
    const seconds = Math.floor(totalFrames / nominal);
    return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}:${pad(frames)}`;
  }
}
export function renderOrder(timeline) {
  const order = [];
  for (const track of timeline.tracks) {
    if (track.kind === 'audio') continue;
    for (const clip of track.clips) order.push({ trackId: track.id, clipId: clip.id, kind: track.kind });
  }
  return order;
}
export function sampleTimeline(timeline, fps = null, options = {}) {
  const rate = fps ?? timeline.fps;
  const duration = timeline.duration();
  const frames = [];
  const count = Math.ceil(duration * rate);
  for (let i = 0; i < count; i += 1) {
    frames.push(evaluateTimelineAt(timeline, i / rate, options));
  }
  return frames;
}
export function findGapsInVideo(timeline) {
  const videoTracks = timeline.tracksOfKind('video');
  const points = timeline.editPoints();
  const gaps = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const mid = (points[i] + points[i + 1]) / 2;
    const covered = videoTracks.some((track) => track.clips.some(
      (clip) => mid >= clip.start && mid < clipEnd(clip),
    ));
    if (!covered && points[i + 1] > points[i]) {
      gaps.push({ start: points[i], end: points[i + 1], duration: points[i + 1] - points[i] });
    }
  }
  return gaps;
}
export function thumbnailTimes(timeline, count = 8) {
  const duration = timeline.duration();
  if (duration <= 0 || count < 1) return [];
  const times = [];
  for (let i = 0; i < count; i += 1) {
    times.push(((i + 0.5) / count) * duration);
  }
  return times;
}
export function posterFrameTime(timeline) {
  const markers = timeline.markers.filter((marker) => marker.label.toLowerCase().includes('poster'));
  if (markers.length) return markers[0].time;
  const video = timeline.clipsInRange(0, Infinity, 'video');
  if (!video.length) return 0;
  const longest = video.reduce((best, item) => (
    item.clip.duration > best.clip.duration ? item : best
  ), video[0]);
  return longest.clip.start + longest.clip.duration / 2;
}
