import { clamp, nearestSnap, rangesOverlap, snapToFrame } from './time.js';
import { createTransition } from './effects.js';
export const TRACK_KINDS = Object.freeze(['video', 'audio', 'subtitle', 'adjustment', 'title']);
const EPS = 1e-9;
export function clipEnd(clip) {
  return clip.start + clip.duration;
}
export function clipSourceEnd(clip) {
  return clip.inPoint + clip.duration * clip.speed;
}
export function sourceTimeAt(clip, timelineTime) {
  const local = timelineTime - clip.start;
  if (clip.reversed) return clipSourceEnd(clip) - local * clip.speed;
  return clip.inPoint + local * clip.speed;
}
export class Timeline {
  constructor(options = {}) {
    this.fps = options.fps ?? 25;
    this.width = options.width ?? 1920;
    this.height = options.height ?? 1080;
    this.sampleRate = options.sampleRate ?? 48000;
    this.tracks = [];
    this.markers = [];
    this.selection = new Set();
    this.playhead = 0;
    this.counter = 0;
    this.name = options.name ?? 'Sequence';
  }
  nextId(prefix) {
    this.counter += 1;
    return `${prefix}-${this.counter}`;
  }
  addTrack(kind = 'video', name = null, options = {}) {
    if (!TRACK_KINDS.includes(kind)) throw new RangeError(`unknown track kind: ${kind}`);
    const count = this.tracks.filter((track) => track.kind === kind).length + 1;
    const track = {
      id: options.id ?? this.nextId('track'),
      kind,
      name: name ?? `${kind[0].toUpperCase()}${count}`,
      muted: options.muted ?? false,
      solo: options.solo ?? false,
      locked: options.locked ?? false,
      hidden: options.hidden ?? false,
      volumeDb: options.volumeDb ?? 0,
      pan: options.pan ?? 0,
      height: options.height ?? 64,
      color: options.color ?? null,
      clips: [],
    };
    const index = options.index ?? this.tracks.length;
    this.tracks.splice(clamp(index, 0, this.tracks.length), 0, track);
    return track;
  }
  getTrack(trackId) {
    const track = this.tracks.find((item) => item.id === trackId);
    if (!track) throw new RangeError(`unknown track: ${trackId}`);
    return track;
  }
  findTrack(trackId) {
    return this.tracks.find((item) => item.id === trackId) ?? null;
  }
  removeTrack(trackId) {
    const index = this.tracks.findIndex((track) => track.id === trackId);
    if (index < 0) return false;
    const [removed] = this.tracks.splice(index, 1);
    for (const clip of removed.clips) this.selection.delete(clip.id);
    return true;
  }
  moveTrack(trackId, newIndex) {
    const index = this.tracks.findIndex((track) => track.id === trackId);
    if (index < 0) throw new RangeError(`unknown track: ${trackId}`);
    const [track] = this.tracks.splice(index, 1);
    this.tracks.splice(clamp(newIndex, 0, this.tracks.length), 0, track);
    return track;
  }
  setTrackProps(trackId, props) {
    const track = this.getTrack(trackId);
    const allowed = ['name', 'muted', 'solo', 'locked', 'hidden', 'volumeDb', 'pan', 'height', 'color'];
    for (const key of allowed) {
      if (key in props) track[key] = props[key];
    }
    if ('pan' in props) track.pan = clamp(track.pan, -1, 1);
    return track;
  }
  tracksOfKind(kind) {
    return this.tracks.filter((track) => track.kind === kind);
  }
  assertUnlocked(track) {
    if (track.locked) throw new Error(`track ${track.name} is locked`);
  }
  normalizeClip(track, input) {
    const speed = input.speed ?? 1;
    if (!(speed > 0)) throw new RangeError('clip speed must be positive');
    const inPoint = input.inPoint ?? 0;
    let duration = input.duration;
    if (duration === undefined && input.outPoint !== undefined) {
      duration = (input.outPoint - inPoint) / speed;
    }
    if (duration === undefined && input.sourceDuration !== undefined) {
      duration = (input.sourceDuration - inPoint) / speed;
    }
    if (!(duration > 0)) throw new RangeError('clip duration must be positive');
    const start = input.start ?? this.trackEnd(track.id);
    if (start < 0) throw new RangeError('clip start must not be negative');
    return {
      id: input.id ?? this.nextId('clip'),
      trackId: track.id,
      sourceId: input.sourceId ?? null,
      name: input.name ?? 'Clip',
      start,
      duration,
      inPoint,
      speed,
      sourceDuration: input.sourceDuration ?? null,
      volumeDb: input.volumeDb ?? 0,
      pan: clamp(input.pan ?? 0, -1, 1),
      opacity: clamp(input.opacity ?? 1, 0, 1),
      fadeIn: Math.max(0, input.fadeIn ?? 0),
      fadeOut: Math.max(0, input.fadeOut ?? 0),
      effects: structuredClone(input.effects ?? []),
      transitionIn: input.transitionIn ? structuredClone(input.transitionIn) : null,
      transitionOut: input.transitionOut ? structuredClone(input.transitionOut) : null,
      groupId: input.groupId ?? null,
      label: input.label ?? null,
      color: input.color ?? null,
      enabled: input.enabled ?? true,
      reversed: input.reversed ?? false,
      text: input.text ?? null,
      metadata: structuredClone(input.metadata ?? {}),
    };
  }
  overlapsOnTrack(track, candidate, ignoreId = null) {
    return track.clips.filter((clip) => {
      if (clip.id === ignoreId) return false;
      return rangesOverlap(
        { start: candidate.start, duration: candidate.duration },
        { start: clip.start, duration: clip.duration },
      );
    });
  }
  addClip(trackId, input, options = {}) {
    const track = this.getTrack(trackId);
    this.assertUnlocked(track);
    const clip = this.normalizeClip(track, input);
    if (!options.allowOverlap) {
      const conflicts = this.overlapsOnTrack(track, clip);
      if (conflicts.length) {
        throw new Error(`clip overlaps ${conflicts.map((c) => c.id).join(', ')} on ${track.name}`);
      }
    }
    track.clips.push(clip);
    track.clips.sort((a, b) => a.start - b.start);
    return clip;
  }
  appendClip(trackId, input) {
    const track = this.getTrack(trackId);
    return this.addClip(trackId, { ...input, start: this.trackEnd(track.id) });
  }
  getClip(clipId) {
    for (const track of this.tracks) {
      const clip = track.clips.find((item) => item.id === clipId);
      if (clip) return clip;
    }
    throw new RangeError(`unknown clip: ${clipId}`);
  }
  findClip(clipId) {
    for (const track of this.tracks) {
      const clip = track.clips.find((item) => item.id === clipId);
      if (clip) return clip;
    }
    return null;
  }
  trackOfClip(clipId) {
    for (const track of this.tracks) {
      if (track.clips.some((clip) => clip.id === clipId)) return track;
    }
    return null;
  }
  allClips() {
    return this.tracks.flatMap((track) => track.clips);
  }
  removeClip(clipId, options = {}) {
    const track = this.trackOfClip(clipId);
    if (!track) return null;
    this.assertUnlocked(track);
    const index = track.clips.findIndex((clip) => clip.id === clipId);
    const [removed] = track.clips.splice(index, 1);
    this.selection.delete(clipId);
    if (options.ripple) this.shiftClips(track.id, clipEnd(removed), -removed.duration);
    if (options.rippleAllTracks) {
      for (const other of this.tracks) this.shiftClips(other.id, clipEnd(removed), -removed.duration);
    }
    return removed;
  }
  rippleDelete(clipId) {
    return this.removeClip(clipId, { ripple: true });
  }
  shiftClips(trackId, fromTime, delta, ignoreId = null) {
    const track = this.getTrack(trackId);
    for (const clip of track.clips) {
      if (clip.id === ignoreId) continue;
      if (clip.start >= fromTime - EPS) clip.start = Math.max(0, clip.start + delta);
    }
    track.clips.sort((a, b) => a.start - b.start);
  }
  insertClipRipple(trackId, input, atTime) {
    const track = this.getTrack(trackId);
    this.assertUnlocked(track);
    const probe = this.normalizeClip(track, { ...input, start: atTime });
    this.shiftClips(trackId, atTime, probe.duration);
    const clip = this.addClip(trackId, { ...input, id: probe.id, start: atTime });
    return clip;
  }
  clipAt(trackId, time) {
    const track = this.getTrack(trackId);
    return track.clips.find((clip) => time >= clip.start && time < clipEnd(clip)) ?? null;
  }
  clipsAt(time, kind = null) {
    const out = [];
    for (const track of this.tracks) {
      if (kind && track.kind !== kind) continue;
      if (track.hidden && track.kind === 'video') continue;
      for (const clip of track.clips) {
        if (clip.enabled && time >= clip.start && time < clipEnd(clip)) out.push({ track, clip });
      }
    }
    return out;
  }
  clipsInRange(start, end, kind = null) {
    const out = [];
    for (const track of this.tracks) {
      if (kind && track.kind !== kind) continue;
      for (const clip of track.clips) {
        if (clip.start < end && clipEnd(clip) > start) out.push({ track, clip });
      }
    }
    return out.sort((a, b) => a.clip.start - b.clip.start);
  }
  trackEnd(trackId) {
    const track = this.getTrack(trackId);
    return track.clips.reduce((max, clip) => Math.max(max, clipEnd(clip)), 0);
  }
  duration() {
    return this.tracks.reduce((max, track) => Math.max(max, this.trackEnd(track.id)), 0);
  }
  gaps(trackId, withinEnd = null) {
    const track = this.getTrack(trackId);
    const sorted = [...track.clips].sort((a, b) => a.start - b.start);
    const gaps = [];
    let cursor = 0;
    for (const clip of sorted) {
      if (clip.start > cursor + EPS) gaps.push({ start: cursor, duration: clip.start - cursor, end: clip.start });
      cursor = Math.max(cursor, clipEnd(clip));
    }
    const end = withinEnd ?? this.duration();
    if (end > cursor + EPS) gaps.push({ start: cursor, duration: end - cursor, end });
    return gaps;
  }
  closeGap(trackId, gapStart) {
    const track = this.getTrack(trackId);
    this.assertUnlocked(track);
    const gap = this.gaps(trackId).find((item) => Math.abs(item.start - gapStart) < 1e-6);
    if (!gap) return false;
    this.shiftClips(trackId, gap.end, -gap.duration);
    return true;
  }
  compactTrack(trackId) {
    const track = this.getTrack(trackId);
    this.assertUnlocked(track);
    let cursor = 0;
    for (const clip of [...track.clips].sort((a, b) => a.start - b.start)) {
      clip.start = cursor;
      cursor += clip.duration;
    }
    track.clips.sort((a, b) => a.start - b.start);
    return track;
  }
  moveClip(clipId, newStart, options = {}) {
    const clip = this.getClip(clipId);
    const track = this.trackOfClip(clipId);
    this.assertUnlocked(track);
    let target = Math.max(0, newStart);
    if (options.snapToFrame) target = snapToFrame(target, this.fps);
    if (options.snapThreshold) {
      const snapped = this.snapTime(target, options.snapThreshold, clipId);
      target = snapped.time;
    }
    const delta = target - clip.start;
    const group = clip.groupId && !options.ungrouped ? this.groupClips(clip.groupId) : [clip];
    if (!options.allowOverlap) {
      for (const member of group) {
        const memberTrack = this.trackOfClip(member.id);
        const candidate = { start: member.start + delta, duration: member.duration };
        const conflicts = this.overlapsOnTrack(memberTrack, candidate, member.id)
          .filter((other) => !group.includes(other));
        if (conflicts.length) throw new Error(`move would overlap ${conflicts[0].id}`);
      }
    }
    for (const member of group) member.start = Math.max(0, member.start + delta);
    for (const item of this.tracks) item.clips.sort((a, b) => a.start - b.start);
    return clip;
  }
  moveClipToTrack(clipId, targetTrackId, newStart = null) {
    const clip = this.getClip(clipId);
    const from = this.trackOfClip(clipId);
    const to = this.getTrack(targetTrackId);
    this.assertUnlocked(from);
    this.assertUnlocked(to);
    const candidate = { start: newStart ?? clip.start, duration: clip.duration };
    const conflicts = this.overlapsOnTrack(to, candidate, clipId);
    if (conflicts.length) throw new Error(`move would overlap ${conflicts[0].id}`);
    from.clips = from.clips.filter((item) => item.id !== clipId);
    clip.trackId = to.id;
    clip.start = candidate.start;
    to.clips.push(clip);
    to.clips.sort((a, b) => a.start - b.start);
    return clip;
  }
  trimClip(clipId, edge, newTime, options = {}) {
    const clip = this.getClip(clipId);
    const track = this.trackOfClip(clipId);
    this.assertUnlocked(track);
    const minDuration = options.minDuration ?? 1 / this.fps;
    const originalStart = clip.start;
    const originalEnd = clipEnd(clip);
    if (edge === 'start') {
      const delta = newTime - originalStart;
      const newDuration = clip.duration - delta;
      if (newDuration < minDuration) throw new RangeError('trim would make clip too short');
      const newInPoint = clip.inPoint + delta * clip.speed;
      if (newInPoint < -EPS && !options.allowNegativeSource) throw new RangeError('trim exceeds source start');
      if (!options.allowOverlap) {
        const candidate = { start: newTime, duration: newDuration };
        const conflicts = this.overlapsOnTrack(track, candidate, clipId);
        if (conflicts.length) throw new Error(`trim would overlap ${conflicts[0].id}`);
      }
      clip.start = newTime;
      clip.duration = newDuration;
      clip.inPoint = Math.max(0, newInPoint);
      if (options.ripple) {
        clip.start = originalStart;
        this.shiftClips(track.id, originalEnd, -delta, clipId);
      }
      return clip;
    }
    if (edge === 'end') {
      const newDuration = newTime - originalStart;
      if (newDuration < minDuration) throw new RangeError('trim would make clip too short');
      const sourceEnd = clip.inPoint + newDuration * clip.speed;
      if (clip.sourceDuration !== null && sourceEnd > clip.sourceDuration + EPS && !options.allowBeyondSource) {
        throw new RangeError('trim exceeds source end');
      }
      if (!options.allowOverlap && !options.ripple) {
        const candidate = { start: originalStart, duration: newDuration };
        const conflicts = this.overlapsOnTrack(track, candidate, clipId);
        if (conflicts.length) throw new Error(`trim would overlap ${conflicts[0].id}`);
      }
      const delta = newDuration - clip.duration;
      clip.duration = newDuration;
      if (options.ripple) this.shiftClips(track.id, originalEnd, delta, clipId);
      return clip;
    }
    throw new RangeError(`unknown trim edge: ${edge}`);
  }
  rollEdit(clipId, delta) {
    const clip = this.getClip(clipId);
    const track = this.trackOfClip(clipId);
    const sorted = [...track.clips].sort((a, b) => a.start - b.start);
    const index = sorted.indexOf(clip);
    const next = sorted[index + 1];
    if (!next || Math.abs(clipEnd(clip) - next.start) > 1e-6) {
      throw new Error('roll edit needs an adjacent next clip');
    }
    const cut = clipEnd(clip) + delta;
    this.trimClip(clipId, 'end', cut, { allowOverlap: true });
    this.trimClip(next.id, 'start', cut, { allowOverlap: true });
    return { left: clip, right: next, cut };
  }
  slipClip(clipId, deltaSource) {
    const clip = this.getClip(clipId);
    const newIn = clip.inPoint + deltaSource;
    if (newIn < 0) throw new RangeError('slip exceeds source start');
    if (clip.sourceDuration !== null && newIn + clip.duration * clip.speed > clip.sourceDuration + EPS) {
      throw new RangeError('slip exceeds source end');
    }
    clip.inPoint = newIn;
    return clip;
  }
  slideClip(clipId, delta) {
    const clip = this.getClip(clipId);
    const track = this.trackOfClip(clipId);
    const sorted = [...track.clips].sort((a, b) => a.start - b.start);
    const index = sorted.indexOf(clip);
    const prev = sorted[index - 1];
    const next = sorted[index + 1];
    if (prev) this.trimClip(prev.id, 'end', clip.start + delta, { allowOverlap: true });
    if (next) this.trimClip(next.id, 'start', clipEnd(clip) + delta, { allowOverlap: true });
    clip.start += delta;
    track.clips.sort((a, b) => a.start - b.start);
    return clip;
  }
  splitClip(clipId, atTime, options = {}) {
    const clip = this.getClip(clipId);
    const track = this.trackOfClip(clipId);
    this.assertUnlocked(track);
    if (atTime <= clip.start + EPS || atTime >= clipEnd(clip) - EPS) {
      throw new RangeError('split point must be inside the clip');
    }
    const leftDuration = atTime - clip.start;
    const rightDuration = clip.duration - leftDuration;
    const right = structuredClone(clip);
    right.id = options.rightId ?? this.nextId('clip');
    right.start = atTime;
    right.duration = rightDuration;
    right.inPoint = clip.inPoint + leftDuration * clip.speed;
    right.transitionIn = null;
    right.fadeIn = 0;
    clip.duration = leftDuration;
    clip.transitionOut = null;
    clip.fadeOut = 0;
    for (const effect of right.effects) {
      for (const param of Object.keys(effect.keyframes ?? {})) {
        effect.keyframes[param] = effect.keyframes[param]
          .filter((key) => key.time >= leftDuration)
          .map((key) => ({ ...key, time: key.time - leftDuration }));
      }
    }
    for (const effect of clip.effects) {
      for (const param of Object.keys(effect.keyframes ?? {})) {
        effect.keyframes[param] = effect.keyframes[param].filter((key) => key.time <= leftDuration);
      }
    }
    track.clips.push(right);
    track.clips.sort((a, b) => a.start - b.start);
    return [clip, right];
  }
  splitAllAt(time, kind = null) {
    const results = [];
    for (const { track, clip } of this.clipsAt(time, kind)) {
      if (time > clip.start + EPS && time < clipEnd(clip) - EPS) {
        results.push({ trackId: track.id, parts: this.splitClip(clip.id, time) });
      }
    }
    return results;
  }
  duplicateClip(clipId, atTime = null, targetTrackId = null) {
    const clip = this.getClip(clipId);
    const copy = structuredClone(clip);
    copy.id = this.nextId('clip');
    copy.start = atTime ?? clipEnd(clip);
    copy.groupId = null;
    return this.addClip(targetTrackId ?? clip.trackId, copy);
  }
  setClipSpeed(clipId, speed, options = {}) {
    const clip = this.getClip(clipId);
    if (!(speed > 0)) throw new RangeError('speed must be positive');
    const sourceSpan = clip.duration * clip.speed;
    const newDuration = options.preserveDuration ? clip.duration : sourceSpan / speed;
    if (!options.preserveDuration) {
      const track = this.trackOfClip(clipId);
      const candidate = { start: clip.start, duration: newDuration };
      const conflicts = this.overlapsOnTrack(track, candidate, clipId);
      if (conflicts.length && !options.allowOverlap) throw new Error(`speed change would overlap ${conflicts[0].id}`);
      if (options.ripple) this.shiftClips(track.id, clipEnd(clip), newDuration - clip.duration, clipId);
      clip.duration = newDuration;
    }
    clip.speed = speed;
    return clip;
  }
  setClipProps(clipId, props) {
    const clip = this.getClip(clipId);
    const allowed = [
      'name', 'volumeDb', 'pan', 'opacity', 'fadeIn', 'fadeOut', 'label', 'color',
      'enabled', 'reversed', 'text', 'metadata',
    ];
    for (const key of allowed) {
      if (key in props) clip[key] = props[key];
    }
    clip.pan = clamp(clip.pan, -1, 1);
    clip.opacity = clamp(clip.opacity, 0, 1);
    clip.fadeIn = Math.min(Math.max(0, clip.fadeIn), clip.duration);
    clip.fadeOut = Math.min(Math.max(0, clip.fadeOut), clip.duration);
    return clip;
  }
  addTransition(clipId, edge, type, duration, options = {}) {
    const clip = this.getClip(clipId);
    const transition = createTransition(type, duration, options);
    const maxDuration = clip.duration;
    transition.duration = Math.min(transition.duration, maxDuration);
    if (edge === 'in') clip.transitionIn = transition;
    else if (edge === 'out') clip.transitionOut = transition;
    else throw new RangeError(`unknown transition edge: ${edge}`);
    return transition;
  }
  removeTransition(clipId, edge) {
    const clip = this.getClip(clipId);
    if (edge === 'in') clip.transitionIn = null;
    else if (edge === 'out') clip.transitionOut = null;
    else throw new RangeError(`unknown transition edge: ${edge}`);
  }
  addEffect(clipId, effect) {
    const clip = this.getClip(clipId);
    clip.effects.push(structuredClone(effect));
    return clip.effects[clip.effects.length - 1];
  }
  removeEffect(clipId, effectId) {
    const clip = this.getClip(clipId);
    const before = clip.effects.length;
    clip.effects = clip.effects.filter((effect) => effect.id !== effectId);
    return clip.effects.length !== before;
  }
  linkClips(clipIds) {
    if (clipIds.length < 2) throw new RangeError('linking needs at least two clips');
    const groupId = this.nextId('group');
    for (const id of clipIds) this.getClip(id).groupId = groupId;
    return groupId;
  }
  unlinkClips(clipIds) {
    for (const id of clipIds) this.getClip(id).groupId = null;
  }
  groupClips(groupId) {
    return this.allClips().filter((clip) => clip.groupId === groupId);
  }
  addMarker(time, label = '', options = {}) {
    if (time < 0) throw new RangeError('marker time must not be negative');
    const marker = {
      id: options.id ?? this.nextId('marker'),
      time,
      label,
      color: options.color ?? 'yellow',
      duration: options.duration ?? 0,
      comment: options.comment ?? '',
    };
    this.markers.push(marker);
    this.markers.sort((a, b) => a.time - b.time);
    return marker;
  }
  removeMarker(markerId) {
    const before = this.markers.length;
    this.markers = this.markers.filter((marker) => marker.id !== markerId);
    return this.markers.length !== before;
  }
  markersInRange(start, end) {
    return this.markers.filter((marker) => marker.time >= start && marker.time <= end);
  }
  nearestMarker(time) {
    let best = null;
    for (const marker of this.markers) {
      if (!best || Math.abs(marker.time - time) < Math.abs(best.time - time)) best = marker;
    }
    return best;
  }
  editPoints() {
    const points = new Set([0]);
    for (const clip of this.allClips()) {
      points.add(clip.start);
      points.add(clipEnd(clip));
    }
    for (const marker of this.markers) points.add(marker.time);
    return [...points].sort((a, b) => a - b);
  }
  nextEditPoint(time) {
    return this.editPoints().find((point) => point > time + EPS) ?? null;
  }
  prevEditPoint(time) {
    const points = this.editPoints().filter((point) => point < time - EPS);
    return points.length ? points[points.length - 1] : null;
  }
  snapCandidates(excludeClipId = null) {
    const candidates = [0, this.playhead];
    for (const clip of this.allClips()) {
      if (clip.id === excludeClipId) continue;
      candidates.push(clip.start, clipEnd(clip));
    }
    for (const marker of this.markers) candidates.push(marker.time);
    return candidates;
  }
  snapTime(time, threshold = 0.25, excludeClipId = null) {
    return nearestSnap(time, this.snapCandidates(excludeClipId), threshold);
  }
  select(clipIds, additive = false) {
    if (!additive) this.selection.clear();
    for (const id of clipIds) {
      if (this.findClip(id)) this.selection.add(id);
    }
    return [...this.selection];
  }
  selectInRange(start, end, kind = null) {
    const ids = this.clipsInRange(start, end, kind).map(({ clip }) => clip.id);
    return this.select(ids);
  }
  clearSelection() {
    this.selection.clear();
  }
  selectedClips() {
    return [...this.selection].map((id) => this.findClip(id)).filter(Boolean);
  }
  deleteSelection(options = {}) {
    const removed = [];
    const sorted = this.selectedClips().sort((a, b) => b.start - a.start);
    for (const clip of sorted) removed.push(this.removeClip(clip.id, options));
    this.selection.clear();
    return removed;
  }
  shiftAll(delta, fromTime = 0) {
    for (const track of this.tracks) this.shiftClips(track.id, fromTime, delta);
    for (const marker of this.markers) {
      if (marker.time >= fromTime) marker.time = Math.max(0, marker.time + delta);
    }
  }
  scaleTiming(factor, anchor = 0) {
    if (!(factor > 0)) throw new RangeError('scale factor must be positive');
    for (const clip of this.allClips()) {
      clip.start = anchor + (clip.start - anchor) * factor;
      clip.duration *= factor;
      clip.speed /= factor;
    }
    for (const marker of this.markers) marker.time = anchor + (marker.time - anchor) * factor;
    for (const track of this.tracks) track.clips.sort((a, b) => a.start - b.start);
  }
  validate() {
    const issues = [];
    for (const track of this.tracks) {
      const sorted = [...track.clips].sort((a, b) => a.start - b.start);
      for (let i = 0; i < sorted.length; i += 1) {
        const clip = sorted[i];
        if (clip.start < 0) issues.push({ clipId: clip.id, problem: 'negative start' });
        if (clip.duration <= 0) issues.push({ clipId: clip.id, problem: 'non-positive duration' });
        if (clip.inPoint < 0) issues.push({ clipId: clip.id, problem: 'negative in-point' });
        if (clip.sourceDuration !== null && clipSourceEnd(clip) > clip.sourceDuration + 1e-6) {
          issues.push({ clipId: clip.id, problem: 'extends beyond source' });
        }
        if (clip.fadeIn + clip.fadeOut > clip.duration + EPS) {
          issues.push({ clipId: clip.id, problem: 'fades longer than clip' });
        }
        const next = sorted[i + 1];
        if (next && rangesOverlap(
          { start: clip.start, duration: clip.duration },
          { start: next.start, duration: next.duration },
        )) {
          issues.push({ clipId: clip.id, problem: `overlaps ${next.id}` });
        }
      }
    }
    return issues;
  }
  stats() {
    const clips = this.allClips();
    return {
      tracks: this.tracks.length,
      clips: clips.length,
      duration: this.duration(),
      markers: this.markers.length,
      videoClips: this.clipsInRange(0, Infinity, 'video').length,
      audioClips: this.clipsInRange(0, Infinity, 'audio').length,
      effects: clips.reduce((sum, clip) => sum + clip.effects.length, 0),
      transitions: clips.filter((clip) => clip.transitionIn || clip.transitionOut).length,
    };
  }
  clone() {
    return Timeline.fromJSON(this.toJSON());
  }
  toJSON() {
    return {
      name: this.name,
      fps: this.fps,
      width: this.width,
      height: this.height,
      sampleRate: this.sampleRate,
      counter: this.counter,
      playhead: this.playhead,
      tracks: structuredClone(this.tracks),
      markers: structuredClone(this.markers),
      selection: [...this.selection],
    };
  }
  static fromJSON(json) {
    const timeline = new Timeline(json);
    timeline.counter = json.counter ?? 0;
    timeline.playhead = json.playhead ?? 0;
    timeline.tracks = structuredClone(json.tracks ?? []);
    timeline.markers = structuredClone(json.markers ?? []);
    timeline.selection = new Set(json.selection ?? []);
    return timeline;
  }
}
export function createTimeline(options = {}) {
  const timeline = new Timeline(options);
  if (options.withDefaultTracks !== false) {
    timeline.addTrack('video', 'V1');
    timeline.addTrack('audio', 'A1');
  }
  return timeline;
}
