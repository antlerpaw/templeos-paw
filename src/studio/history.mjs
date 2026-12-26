import { StudioProject } from './project.mjs';
export class UndoStack {
  constructor(limit = 100) {
    this.limit = Math.max(1, Math.floor(limit));
    this.undoEntries = [];
    this.redoEntries = [];
    this.transactionDepth = 0;
    this.transactionLabel = null;
    this.transactionSnapshot = null;
  }
  get canUndo() {
    return this.undoEntries.length > 0;
  }
  get canRedo() {
    return this.redoEntries.length > 0;
  }
  get undoDepth() {
    return this.undoEntries.length;
  }
  get redoDepth() {
    return this.redoEntries.length;
  }
  push(label, snapshot) {
    if (this.transactionDepth > 0) return false;
    const last = this.undoEntries[this.undoEntries.length - 1];
    if (last && last.label === label && last.coalesceKey && last.coalesceKey === snapshot?.coalesceKey) {
      return false;
    }
    this.undoEntries.push({ label: String(label), snapshot: structuredClone(snapshot) });
    while (this.undoEntries.length > this.limit) this.undoEntries.shift();
    this.redoEntries = [];
    return true;
  }
  pushCoalescing(label, snapshot, coalesceKey) {
    const last = this.undoEntries[this.undoEntries.length - 1];
    if (last && last.coalesceKey === coalesceKey && this.redoEntries.length === 0) {
      return false;
    }
    this.undoEntries.push({
      label: String(label),
      snapshot: structuredClone(snapshot),
      coalesceKey,
    });
    while (this.undoEntries.length > this.limit) this.undoEntries.shift();
    this.redoEntries = [];
    return true;
  }
  beginTransaction(label, snapshot) {
    if (this.transactionDepth === 0) {
      this.transactionLabel = String(label);
      this.transactionSnapshot = structuredClone(snapshot);
    }
    this.transactionDepth += 1;
    return this.transactionDepth;
  }
  commitTransaction() {
    if (this.transactionDepth === 0) {
      throw new RangeError('no open transaction to commit');
    }
    this.transactionDepth -= 1;
    if (this.transactionDepth > 0) return false;
    const label = this.transactionLabel;
    const snapshot = this.transactionSnapshot;
    this.transactionLabel = null;
    this.transactionSnapshot = null;
    this.undoEntries.push({ label, snapshot });
    while (this.undoEntries.length > this.limit) this.undoEntries.shift();
    this.redoEntries = [];
    return true;
  }
  cancelTransaction() {
    const snapshot = this.transactionSnapshot;
    this.transactionDepth = 0;
    this.transactionLabel = null;
    this.transactionSnapshot = null;
    return snapshot ? structuredClone(snapshot) : null;
  }
  undo(currentSnapshot) {
    const entry = this.undoEntries.pop();
    if (!entry) return null;
    this.redoEntries.push({
      label: entry.label,
      snapshot: structuredClone(currentSnapshot),
    });
    return { label: entry.label, snapshot: structuredClone(entry.snapshot) };
  }
  redo(currentSnapshot) {
    const entry = this.redoEntries.pop();
    if (!entry) return null;
    this.undoEntries.push({
      label: entry.label,
      snapshot: structuredClone(currentSnapshot),
    });
    return { label: entry.label, snapshot: structuredClone(entry.snapshot) };
  }
  peekUndoLabel() {
    const entry = this.undoEntries[this.undoEntries.length - 1];
    return entry ? entry.label : null;
  }
  peekRedoLabel() {
    const entry = this.redoEntries[this.redoEntries.length - 1];
    return entry ? entry.label : null;
  }
  labels() {
    return {
      undo: this.undoEntries.map((e) => e.label),
      redo: this.redoEntries.map((e) => e.label),
    };
  }
  clear() {
    this.undoEntries = [];
    this.redoEntries = [];
    this.transactionDepth = 0;
    this.transactionLabel = null;
    this.transactionSnapshot = null;
  }
}
export class ProjectHistory {
  constructor(project, limit = 100) {
    this.project = project;
    this.stack = new UndoStack(limit);
    this.lastLabel = 'open project';
  }
  snapshot() {
    return this.project.toJSON();
  }
  restore(snapshot) {
    const restored = StudioProject.fromJSON(structuredClone(snapshot));
    this.project.title = restored.title;
    this.project.sampleRate = restored.sampleRate;
    this.project.timeSignature = restored.timeSignature;
    this.project.tempoMap = restored.tempoMap;
    this.project.swing = restored.swing;
    this.project.masterVolumeDb = restored.masterVolumeDb;
    this.project.tracks = restored.tracks;
    this.project.markers = restored.markers;
    this.project.loop = restored.loop;
    this.project.keyRoot = restored.keyRoot;
    this.project.scaleName = restored.scaleName;
    return this.project;
  }
  checkpoint(label) {
    const pushed = this.stack.push(label, this.snapshot());
    if (pushed) this.lastLabel = String(label);
    return pushed;
  }
  edit(label, mutator) {
    this.checkpoint(label);
    const result = mutator(this.project);
    this.lastLabel = String(label);
    return result;
  }
  editCoalescing(label, coalesceKey, mutator) {
    this.stack.pushCoalescing(label, this.snapshot(), coalesceKey);
    const result = mutator(this.project);
    this.lastLabel = String(label);
    return result;
  }
  transact(label, mutator) {
    this.stack.beginTransaction(label, this.snapshot());
    try {
      const result = mutator(this.project);
      this.stack.commitTransaction();
      this.lastLabel = String(label);
      return result;
    } catch (error) {
      const snapshot = this.stack.cancelTransaction();
      if (snapshot) this.restore(snapshot);
      throw error;
    }
  }
  undo() {
    const entry = this.stack.undo(this.snapshot());
    if (!entry) return null;
    this.restore(entry.snapshot);
    this.lastLabel = `undo ${entry.label}`;
    return entry.label;
  }
  redo() {
    const entry = this.stack.redo(this.snapshot());
    if (!entry) return null;
    this.restore(entry.snapshot);
    this.lastLabel = `redo ${entry.label}`;
    return entry.label;
  }
  get canUndo() {
    return this.stack.canUndo;
  }
  get canRedo() {
    return this.stack.canRedo;
  }
  status() {
    return {
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      undoDepth: this.stack.undoDepth,
      redoDepth: this.stack.redoDepth,
      nextUndo: this.stack.peekUndoLabel(),
      nextRedo: this.stack.peekRedoLabel(),
      lastLabel: this.lastLabel,
    };
  }
  clear() {
    this.stack.clear();
    this.lastLabel = 'history cleared';
  }
}
export class EditSession {
  constructor(project, opts = {}) {
    this.project = project;
    this.history = new ProjectHistory(project, opts.historyLimit ?? 100);
    this.selectedTrackId = project.tracks[0]?.id ?? null;
    this.selectedClipId = null;
    this.playheadBeat = 0;
    this.gridBeats = opts.gridBeats ?? 0.25;
  }
  selectTrack(idOrName) {
    const track = this.project.getTrack(idOrName);
    this.selectedTrackId = track.id;
    return track;
  }
  selectedTrack() {
    if (!this.selectedTrackId) return null;
    return this.project.findTrack(this.selectedTrackId);
  }
  selectClip(clipId) {
    for (const track of this.project.tracks) {
      const clip = track.findClip(clipId);
      if (clip) {
        this.selectedTrackId = track.id;
        this.selectedClipId = clip.id;
        return clip;
      }
    }
    throw new RangeError(`unknown clip ${clipId}`);
  }
  movePlayhead(beat, snap = false) {
    let next = Math.max(0, beat);
    if (snap) next = Math.round(next / this.gridBeats) * this.gridBeats;
    this.playheadBeat = next;
    return this.playheadBeat;
  }
  advancePlayhead(beats) {
    return this.movePlayhead(this.playheadBeat + beats);
  }
  edit(label, mutator) {
    return this.history.edit(label, mutator);
  }
  undo() {
    return this.history.undo();
  }
  redo() {
    return this.history.redo();
  }
}
