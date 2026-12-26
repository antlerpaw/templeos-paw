import { dirname } from "../kernel/vfs.mjs";
export class ShellHistory {
  constructor(vfs, path = "/home/osaka/.paw_history", maxEntries = 1000) {
    this.vfs = vfs;
    this.path = path;
    this.maxEntries = maxEntries;
    this.entries = [];
    this.cursor = null;
    this.searchState = null;
  }
  load() {
    this.entries = [];
    try {
      if (this.vfs.exists(this.path)) {
        const text = this.vfs.readText(this.path);
        this.entries = text.split("\n").filter((line) => line.trim() !== "");
      }
    } catch {
      this.entries = [];
    }
    this.trim();
    this.cursor = null;
    return [...this.entries];
  }
  save() {
    const parent = dirname(this.path);
    if (!this.vfs.exists(parent)) this.vfs.mkdirp(parent);
    this.vfs.writeFile(this.path, this.entries.length ? `${this.entries.join("\n")}\n` : "");
    return { path: this.path, count: this.entries.length };
  }
  trim() {
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }
  }
  add(line) {
    const trimmed = String(line ?? "").trim();
    if (trimmed === "") return null;
    if (this.entries[this.entries.length - 1] === trimmed) return this.entries.length;
    this.entries.push(trimmed);
    this.trim();
    this.cursor = null;
    return this.entries.length;
  }
  list(limit = null) {
    const start = limit === null ? 0 : Math.max(0, this.entries.length - limit);
    return this.entries.slice(start).map((command, i) => ({ index: start + i + 1, command }));
  }
  get(index) {
    const resolved = index < 0 ? this.entries.length + index + 1 : index;
    if (resolved < 1 || resolved > this.entries.length) return null;
    return this.entries[resolved - 1];
  }
  last() {
    return this.entries.length ? this.entries[this.entries.length - 1] : null;
  }
  clear() {
    const count = this.entries.length;
    this.entries = [];
    this.cursor = null;
    return count;
  }
  delete(index) {
    const resolved = index < 0 ? this.entries.length + index + 1 : index;
    if (resolved < 1 || resolved > this.entries.length) return null;
    const [removed] = this.entries.splice(resolved - 1, 1);
    return removed;
  }
  search(query, { limit = 50, reverse = true } = {}) {
    const needle = String(query ?? "").toLowerCase();
    const matches = [];
    const indexes = this.entries.map((_, i) => i);
    if (reverse) indexes.reverse();
    for (const i of indexes) {
      if (needle === "" || this.entries[i].toLowerCase().includes(needle)) {
        matches.push({ index: i + 1, command: this.entries[i] });
        if (matches.length >= limit) break;
      }
    }
    return matches;
  }
  searchPrefix(prefix) {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      if (this.entries[i].startsWith(prefix)) return { index: i + 1, command: this.entries[i] };
    }
    return null;
  }
  reverseSearch(query, fromIndex = null) {
    const needle = String(query ?? "");
    let start = fromIndex === null ? this.entries.length - 1 : fromIndex - 2;
    start = Math.min(start, this.entries.length - 1);
    for (let i = start; i >= 0; i--) {
      if (this.entries[i].includes(needle)) {
        this.searchState = { query: needle, index: i + 1 };
        return { index: i + 1, command: this.entries[i] };
      }
    }
    this.searchState = { query: needle, index: null };
    return null;
  }
  previous() {
    if (this.entries.length === 0) return null;
    this.cursor = this.cursor === null ? this.entries.length - 1 : Math.max(0, this.cursor - 1);
    return this.entries[this.cursor];
  }
  next() {
    if (this.cursor === null) return null;
    this.cursor++;
    if (this.cursor >= this.entries.length) {
      this.cursor = null;
      return "";
    }
    return this.entries[this.cursor];
  }
  expand(line) {
    if (!line.includes("!")) return { line, expanded: false };
    let expanded = false;
    let error = null;
    const out = line.replace(/!(!|-?\d+|[A-Za-z_][A-Za-z0-9_-]*|\$|\^)/g, (whole, ref, offset) => {
      if (offset > 0 && line[offset - 1] === "\\") return whole;
      if (ref === "!") {
        const value = this.last();
        if (value === null) { error = "!!: event not found"; return whole; }
        expanded = true;
        return value;
      }
      if (ref === "$" || ref === "^") {
        const value = this.last();
        if (value === null) { error = `!${ref}: event not found`; return whole; }
        const words = value.split(/\s+/).filter(Boolean);
        expanded = true;
        return ref === "$" ? (words[words.length - 1] ?? "") : (words[1] ?? words[0] ?? "");
      }
      if (/^-?\d+$/.test(ref)) {
        const value = this.get(Number(ref));
        if (value === null) { error = `!${ref}: event not found`; return whole; }
        expanded = true;
        return value;
      }
      const found = this.searchPrefix(ref);
      if (!found) { error = `!${ref}: event not found`; return whole; }
      expanded = true;
      return found.command;
    });
    return { line: error ? line : out.replace(/\\!/g, "!"), expanded, error };
  }
  stats() {
    const counts = new Map();
    for (const entry of this.entries) {
      const command = entry.split(/\s+/)[0];
      counts.set(command, (counts.get(command) ?? 0) + 1);
    }
    const top = [...counts.entries()]
      .map(([command, count]) => ({ command, count }))
      .sort((a, b) => b.count - a.count || a.command.localeCompare(b.command))
      .slice(0, 10);
    return { total: this.entries.length, unique: new Set(this.entries).size, top };
  }
}
