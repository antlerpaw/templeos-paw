import { RGBAImage } from "./image.js";

export class History {
  constructor(initialImage = null, options = {}) {
    this.maxEntries = options.maxEntries ?? 50;
    this.entries = [];
    this.index = -1;
    if (initialImage) this.push(initialImage, options.label ?? "initial");
  }
  get length() { return this.entries.length; }
  get canUndo() { return this.index > 0; }
  get canRedo() { return this.index < this.entries.length - 1; }
  get current() {
    return this.index >= 0 ? this.entries[this.index].image.clone() : null;
  }
  get currentLabel() {
    return this.index >= 0 ? this.entries[this.index].label : null;
  }
  push(image, label = "edit") {
    if (!(image instanceof RGBAImage)) throw new TypeError("History.push requires RGBAImage");
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push({ image: image.clone(), label, timestamp: Date.now() });
    if (this.entries.length > this.maxEntries) {
      const overflow = this.entries.length - this.maxEntries;
      this.entries.splice(0, overflow);
    }
    this.index = this.entries.length - 1;
    return this.current;
  }
  undo() {
    if (!this.canUndo) return null;
    this.index--;
    return this.current;
  }
  redo() {
    if (!this.canRedo) return null;
    this.index++;
    return this.current;
  }
  goTo(index) {
    if (index < 0 || index >= this.entries.length) throw new RangeError("history index out of range");
    this.index = index;
    return this.current;
  }
  labels() {
    return this.entries.map((entry, i) => ({
      index: i,
      label: entry.label,
      current: i === this.index,
      timestamp: entry.timestamp,
    }));
  }
  clear(keepCurrent = true) {
    if (keepCurrent && this.index >= 0) {
      const entry = this.entries[this.index];
      this.entries = [entry];
      this.index = 0;
    } else {
      this.entries = [];
      this.index = -1;
    }
    return this;
  }
  memoryBytes() {
    return this.entries.reduce((sum, entry) => sum + entry.image.byteLength, 0);
  }
  pruneToBytes(maxBytes) {
    while (this.memoryBytes() > maxBytes && this.entries.length > 1 && this.index > 0) {
      this.entries.shift();
      this.index--;
    }
    return this;
  }
}

export class ImageEditor {
  constructor(image, options = {}) {
    this.image = image.clone();
    this.history = new History(this.image, { maxEntries: options.maxHistory ?? 50 });
    this.selection = null;
    this.dirty = false;
  }
  get width() { return this.image.width; }
  get height() { return this.image.height; }
  apply(fn, label = "edit") {
    const result = fn(this.image.clone());
    if (!(result instanceof RGBAImage)) throw new TypeError("editor operation must return RGBAImage");
    this.image = result;
    this.history.push(result, label);
    this.dirty = true;
    return this.image;
  }
  applyInPlace(fn, label = "edit") {
    fn(this.image);
    this.history.push(this.image, label);
    this.dirty = true;
    return this.image;
  }
  undo() {
    const image = this.history.undo();
    if (image) {
      this.image = image;
      this.dirty = true;
    }
    return image;
  }
  redo() {
    const image = this.history.redo();
    if (image) {
      this.image = image;
      this.dirty = true;
    }
    return image;
  }
  get canUndo() { return this.history.canUndo; }
  get canRedo() { return this.history.canRedo; }
  setSelection(selection) {
    this.selection = selection;
    return this;
  }
  clearSelection() {
    this.selection = null;
    return this;
  }
  markSaved() {
    this.dirty = false;
    return this;
  }
  snapshot(label = "snapshot") {
    this.history.push(this.image, label);
    return this;
  }
  revertToSaved() {
    const first = this.history.goTo(0);
    this.image = first;
    this.dirty = false;
    return this.image;
  }
}
