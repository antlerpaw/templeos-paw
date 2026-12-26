import fs from "node:fs";
import path from "node:path";
import { crc32Hex } from "./crc32.mjs";
export const MANIFEST_NAME = "MANIFEST";
function encodeRecord(record) {
  const body = JSON.stringify(record);
  const crc = crc32Hex(Buffer.from(body, "utf8"));
  return `${crc} ${body}\n`;
}
function decodeLine(line) {
  const space = line.indexOf(" ");
  if (space !== 8) return undefined;
  const crc = line.slice(0, 8);
  const body = line.slice(9);
  if (crc32Hex(Buffer.from(body, "utf8")) !== crc) return undefined;
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}
export class Manifest {
  #dir;
  #path;
  #fd = null;
  #recordsAppended = 0;
  constructor(dir) {
    this.#dir = dir;
    this.#path = path.join(dir, MANIFEST_NAME);
  }
  get path() {
    return this.#path;
  }
  get recordsAppended() {
    return this.#recordsAppended;
  }
  openForAppend() {
    if (this.#fd === null) {
      this.#fd = fs.openSync(this.#path, "a");
    }
    return this;
  }
  append(record) {
    this.openForAppend();
    const line = encodeRecord({ ...record, at: Date.now() });
    fs.writeSync(this.#fd, line);
    fs.fsyncSync(this.#fd);
    this.#recordsAppended++;
    return record;
  }
  close() {
    if (this.#fd !== null) {
      fs.closeSync(this.#fd);
      this.#fd = null;
    }
  }
  recover() {
    const state = emptyManifestState();
    if (!fs.existsSync(this.#path)) return state;
    const text = fs.readFileSync(this.#path, "utf8");
    const lines = text.split("\n");
    for (const line of lines) {
      if (line.length === 0) continue;
      const record = decodeLine(line);
      if (record === undefined) {
        state.corruptRecords++;
        break;
      }
      applyRecord(state, record);
      state.recordsReplayed++;
    }
    return state;
  }
  rewrite(state) {
    this.close();
    const temporary = `${this.#path}.tmp`;
    const lines = [];
    lines.push(encodeRecord({ kind: "snapshot", version: 1 }));
    lines.push(encodeRecord({ kind: "setNextFile", nextFileId: state.nextFileId }));
    lines.push(encodeRecord({ kind: "setSeq", lastSeq: state.lastSeq }));
    lines.push(encodeRecord({ kind: "setWal", walId: state.walId }));
    lines.push(
      encodeRecord({ kind: "setFlushedSeq", flushedSeq: state.flushedSeq }),
    );
    for (const file of state.files.values()) {
      lines.push(encodeRecord({ kind: "addFile", file }));
    }
    fs.writeFileSync(temporary, lines.join(""));
    fs.renameSync(temporary, this.#path);
    this.openForAppend();
  }
  sizeBytes() {
    return fs.existsSync(this.#path) ? fs.statSync(this.#path).size : 0;
  }
}
export function emptyManifestState() {
  return {
    files: new Map(),
    nextFileId: 1,
    lastSeq: 0,
    walId: 0,
    flushedSeq: 0,
    recordsReplayed: 0,
    corruptRecords: 0,
    flushCount: 0,
    compactionCount: 0,
  };
}
export function applyRecord(state, record) {
  switch (record.kind) {
    case "snapshot":
      break;
    case "addFile":
      state.files.set(record.file.id, record.file);
      state.nextFileId = Math.max(state.nextFileId, record.file.id + 1);
      break;
    case "deleteFile":
      state.files.delete(record.fileId);
      break;
    case "setNextFile":
      state.nextFileId = Math.max(state.nextFileId, record.nextFileId);
      break;
    case "setSeq":
      state.lastSeq = Math.max(state.lastSeq, record.lastSeq);
      break;
    case "setWal":
      state.walId = record.walId;
      state.nextFileId = Math.max(state.nextFileId, record.walId + 1);
      break;
    case "setFlushedSeq":
      state.flushedSeq = Math.max(state.flushedSeq, record.flushedSeq);
      break;
    case "flush":
      state.flushCount++;
      state.flushedSeq = Math.max(state.flushedSeq, record.flushedSeq ?? 0);
      break;
    case "compaction":
      state.compactionCount++;
      break;
    default:
      state.corruptRecords++;
      break;
  }
  return state;
}
export function filesByLevel(state, levelCount) {
  const levels = Array.from({ length: levelCount }, () => []);
  for (const file of state.files.values()) {
    if (file.level >= 0 && file.level < levelCount) {
      levels[file.level].push(file);
    }
  }
  for (const level of levels) {
    level.sort((a, b) => {
      if (a.smallest < b.smallest) return -1;
      if (a.smallest > b.smallest) return 1;
      return a.id - b.id;
    });
  }
  return levels;
}
