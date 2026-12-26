import { Timeline, createTimeline } from './timeline.js';
import { SubtitleTrack } from './subtitles.js';
export const PROJECT_VERSION = 3;
export class CommandStack {
  constructor(limit = 100) {
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
    this.transaction = null;
  }
  execute(label, doFn, undoFn) {
    const result = doFn();
    const entry = { label, doFn, undoFn, at: Date.now() };
    if (this.transaction) {
      this.transaction.entries.push(entry);
    } else {
      this.undoStack.push(entry);
      if (this.undoStack.length > this.limit) this.undoStack.shift();
    }
    this.redoStack = [];
    return result;
  }
  beginTransaction(label) {
    if (this.transaction) throw new Error('transaction already open');
    this.transaction = { label, entries: [] };
  }
  commitTransaction() {
    if (!this.transaction) throw new Error('no open transaction');
    const { label, entries } = this.transaction;
    this.transaction = null;
    if (!entries.length) return false;
    this.undoStack.push({
      label,
      doFn: () => entries.forEach((entry) => entry.doFn()),
      undoFn: () => [...entries].reverse().forEach((entry) => entry.undoFn()),
      at: Date.now(),
    });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    return true;
  }
  rollbackTransaction() {
    if (!this.transaction) return false;
    const { entries } = this.transaction;
    this.transaction = null;
    [...entries].reverse().forEach((entry) => entry.undoFn());
    return true;
  }
  canUndo() {
    return this.undoStack.length > 0;
  }
  canRedo() {
    return this.redoStack.length > 0;
  }
  undoLabel() {
    return this.canUndo() ? this.undoStack[this.undoStack.length - 1].label : null;
  }
  redoLabel() {
    return this.canRedo() ? this.redoStack[this.redoStack.length - 1].label : null;
  }
  undo() {
    if (!this.canUndo()) return null;
    const entry = this.undoStack.pop();
    entry.undoFn();
    this.redoStack.push(entry);
    return entry.label;
  }
  redo() {
    if (!this.canRedo()) return null;
    const entry = this.redoStack.pop();
    entry.doFn();
    this.undoStack.push(entry);
    return entry.label;
  }
  clear() {
    this.undoStack = [];
    this.redoStack = [];
    this.transaction = null;
  }
  history() {
    return {
      undo: this.undoStack.map((entry) => entry.label),
      redo: this.redoStack.map((entry) => entry.label),
    };
  }
}
export class SnapshotHistory {
  constructor(getState, setState, limit = 50) {
    this.getState = getState;
    this.setState = setState;
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
    this.currentLabel = 'initial';
  }
  commit(label) {
    this.undoStack.push({ label: this.currentLabel, state: structuredClone(this.getState()) });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.currentLabel = label;
    this.redoStack = [];
    return label;
  }
  checkpoint(label, mutator) {
    this.commit(label);
    return mutator();
  }
  canUndo() {
    return this.undoStack.length > 0;
  }
  canRedo() {
    return this.redoStack.length > 0;
  }
  undo() {
    if (!this.canUndo()) return null;
    this.redoStack.push({ label: this.currentLabel, state: structuredClone(this.getState()) });
    const entry = this.undoStack.pop();
    this.currentLabel = entry.label;
    this.setState(structuredClone(entry.state));
    return entry.label;
  }
  redo() {
    if (!this.canRedo()) return null;
    this.undoStack.push({ label: this.currentLabel, state: structuredClone(this.getState()) });
    const entry = this.redoStack.pop();
    this.currentLabel = entry.label;
    this.setState(structuredClone(entry.state));
    return entry.label;
  }
  labels() {
    return {
      undo: this.undoStack.map((entry) => entry.label),
      current: this.currentLabel,
      redo: this.redoStack.map((entry) => entry.label),
    };
  }
  clear() {
    this.undoStack = [];
    this.redoStack = [];
  }
}
export function fnv1aHash(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
export class Project {
  constructor(options = {}) {
    this.name = options.name ?? 'Untitled Project';
    this.createdAt = options.createdAt ?? new Date().toISOString();
    this.modifiedAt = options.modifiedAt ?? this.createdAt;
    this.timeline = options.timeline ?? createTimeline(options);
    this.subtitles = options.subtitles ?? new SubtitleTrack([], { language: options.language ?? 'en' });
    this.assets = new Map();
    this.settings = {
      autosaveMinutes: options.autosaveMinutes ?? 5,
      proxyEnabled: options.proxyEnabled ?? false,
      colorSpace: options.colorSpace ?? 'bt709',
      loudnessTargetDb: options.loudnessTargetDb ?? -14,
    };
    this.assetCounter = 0;
    for (const asset of options.assets ?? []) this.addAsset(asset);
  }
  touch() {
    this.modifiedAt = new Date().toISOString();
    return this.modifiedAt;
  }
  addAsset(input) {
    this.assetCounter += 1;
    const asset = {
      id: input.id ?? `asset-${this.assetCounter}`,
      name: input.name ?? 'Asset',
      path: input.path ?? '',
      kind: input.kind ?? 'video',
      duration: input.duration ?? null,
      width: input.width ?? null,
      height: input.height ?? null,
      fps: input.fps ?? null,
      sampleRate: input.sampleRate ?? null,
      channels: input.channels ?? null,
      sizeBytes: input.sizeBytes ?? null,
      proxyPath: input.proxyPath ?? null,
      offline: input.offline ?? false,
      metadata: structuredClone(input.metadata ?? {}),
    };
    if (this.assets.has(asset.id)) throw new Error(`duplicate asset id: ${asset.id}`);
    this.assets.set(asset.id, asset);
    this.touch();
    return asset;
  }
  getAsset(assetId) {
    return this.assets.get(assetId) ?? null;
  }
  removeAsset(assetId, options = {}) {
    const usage = this.assetUsage(assetId);
    if (usage.length && !options.force) {
      throw new Error(`asset ${assetId} is used by ${usage.length} clip(s)`);
    }
    const removed = this.assets.delete(assetId);
    if (removed) this.touch();
    return removed;
  }
  relinkAsset(assetId, newPath) {
    const asset = this.getAsset(assetId);
    if (!asset) throw new RangeError(`unknown asset: ${assetId}`);
    asset.path = newPath;
    asset.offline = false;
    this.touch();
    return asset;
  }
  assetUsage(assetId) {
    return this.timeline.allClips().filter((clip) => clip.sourceId === assetId);
  }
  usedAssetIds() {
    return new Set(this.timeline.allClips().map((clip) => clip.sourceId).filter(Boolean));
  }
  unusedAssets() {
    const used = this.usedAssetIds();
    return [...this.assets.values()].filter((asset) => !used.has(asset.id));
  }
  missingAssets() {
    const used = this.usedAssetIds();
    return [...used].filter((id) => !this.assets.has(id) || this.assets.get(id).offline);
  }
  addClipFromAsset(trackId, assetId, options = {}) {
    const asset = this.getAsset(assetId);
    if (!asset) throw new RangeError(`unknown asset: ${assetId}`);
    const clip = this.timeline.addClip(trackId, {
      sourceId: assetId,
      name: options.name ?? asset.name,
      start: options.start,
      duration: options.duration,
      inPoint: options.inPoint ?? 0,
      sourceDuration: asset.duration,
      speed: options.speed ?? 1,
      ...options,
    });
    this.touch();
    return clip;
  }
  stats() {
    const timelineStats = this.timeline.stats();
    return {
      name: this.name,
      assets: this.assets.size,
      unusedAssets: this.unusedAssets().length,
      missingAssets: this.missingAssets().length,
      subtitleCues: this.subtitles.cues.length,
      ...timelineStats,
    };
  }
  validate() {
    const issues = this.timeline.validate().map((issue) => ({ scope: 'timeline', ...issue }));
    for (const issue of this.subtitles.validate()) issues.push({ scope: 'subtitles', ...issue });
    for (const id of this.missingAssets()) issues.push({ scope: 'assets', problem: `missing asset ${id}` });
    for (const clip of this.timeline.allClips()) {
      if (clip.sourceId && !this.assets.has(clip.sourceId)) {
        issues.push({ scope: 'assets', clipId: clip.id, problem: `unknown source ${clip.sourceId}` });
      }
    }
    return issues;
  }
  historyForTimeline(limit = 50) {
    return new SnapshotHistory(
      () => this.timeline.toJSON(),
      (state) => {
        this.timeline = Timeline.fromJSON(state);
        this.touch();
      },
      limit,
    );
  }
  toJSON() {
    return {
      version: PROJECT_VERSION,
      name: this.name,
      createdAt: this.createdAt,
      modifiedAt: this.modifiedAt,
      settings: structuredClone(this.settings),
      assetCounter: this.assetCounter,
      assets: [...this.assets.values()].map((asset) => structuredClone(asset)),
      timeline: this.timeline.toJSON(),
      subtitles: this.subtitles.toJSON(),
    };
  }
  serialize() {
    const json = this.toJSON();
    json.checksum = fnv1aHash(JSON.stringify({ ...json, checksum: undefined }));
    return JSON.stringify(json, null, 2);
  }
  static fromJSON(json) {
    const migrated = migrateProject(json);
    const project = new Project({
      name: migrated.name,
      createdAt: migrated.createdAt,
      modifiedAt: migrated.modifiedAt,
      timeline: Timeline.fromJSON(migrated.timeline),
      subtitles: SubtitleTrack.fromJSON(migrated.subtitles),
      language: migrated.subtitles?.language,
      ...migrated.settings,
    });
    project.assetCounter = migrated.assetCounter ?? 0;
    for (const asset of migrated.assets ?? []) {
      project.assets.set(asset.id, structuredClone(asset));
    }
    return project;
  }
  static deserialize(text) {
    let json;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw new SyntaxError(`invalid project JSON: ${error.message}`);
    }
    if (json.checksum) {
      const expected = fnv1aHash(JSON.stringify({ ...json, checksum: undefined }));
      if (expected !== json.checksum) throw new Error('project checksum mismatch');
    }
    return Project.fromJSON(json);
  }
}
export function migrateProject(json) {
  if (!json || typeof json !== 'object') throw new TypeError('project must be an object');
  let current = structuredClone(json);
  const version = current.version ?? 1;
  if (version > PROJECT_VERSION) throw new RangeError(`project version ${version} is newer than supported ${PROJECT_VERSION}`);
  if (version === 1) {
    current = {
      version: 2,
      name: current.name ?? 'Untitled Project',
      createdAt: current.createdAt ?? new Date(0).toISOString(),
      modifiedAt: current.modifiedAt ?? current.createdAt ?? new Date(0).toISOString(),
      assets: current.media ?? [],
      timeline: {
        name: 'Sequence',
        fps: current.fps ?? 25,
        width: current.width ?? 1920,
        height: current.height ?? 1080,
        tracks: (current.tracks ?? []).map((track) => ({
          ...track,
          muted: track.muted ?? false,
          solo: false,
          locked: false,
          hidden: false,
          volumeDb: 0,
          pan: 0,
          clips: (track.clips ?? []).map((clip) => ({
            effects: [],
            transitionIn: null,
            transitionOut: null,
            fadeIn: 0,
            fadeOut: 0,
            volumeDb: 0,
            pan: 0,
            opacity: 1,
            speed: 1,
            inPoint: 0,
            groupId: null,
            enabled: true,
            metadata: {},
            ...clip,
          })),
        })),
        markers: current.markers ?? [],
      },
      subtitles: { language: 'en', style: 'default', cues: current.cues ?? [] },
    };
  }
  if (current.version === 2) {
    current.version = 3;
    current.settings = current.settings ?? {
      autosaveMinutes: 5,
      proxyEnabled: false,
      colorSpace: 'bt709',
      loudnessTargetDb: -14,
    };
    current.assetCounter = current.assetCounter ?? (current.assets?.length ?? 0);
    current.timeline.sampleRate = current.timeline.sampleRate ?? 48000;
    current.timeline.counter = current.timeline.counter ?? 1000;
    current.timeline.playhead = current.timeline.playhead ?? 0;
    current.timeline.selection = current.timeline.selection ?? [];
  }
  return current;
}
export function createProject(options = {}) {
  return new Project(options);
}
export function autosaveName(project, date = new Date()) {
  const stamp = date.toISOString().replace(/[:.]/g, '-');
  const safeName = project.name.replace(/[^\w-]+/g, '_');
  return `${safeName}.autosave.${stamp}.pawproj`;
}
export function projectSummary(project) {
  const stats = project.stats();
  const issues = project.validate();
  return {
    ...stats,
    valid: issues.length === 0,
    issueCount: issues.length,
    issues: issues.slice(0, 20),
  };
}
export function duplicateProject(project, newName) {
  const copy = Project.deserialize(project.serialize());
  copy.name = newName ?? `${project.name} copy`;
  copy.createdAt = new Date().toISOString();
  copy.touch();
  return copy;
}
export function mergeSubtitleTrack(project, subtitleTrack, options = {}) {
  const offset = options.offset ?? 0;
  for (const cue of subtitleTrack.cues) {
    project.subtitles.addCue({
      ...structuredClone(cue),
      id: undefined,
      start: cue.start + offset,
      end: cue.end + offset,
    });
  }
  project.subtitles.fixOverlaps();
  project.touch();
  return project.subtitles;
}
