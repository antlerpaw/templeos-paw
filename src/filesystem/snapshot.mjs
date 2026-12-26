import { sha256 } from "./crypto.mjs";
import {
  assertFs, bytesToHex, concatBytes, fail, readMagic, readU32, utf8Decode,
  utf8Encode, writeMagic, writeU32,
} from "./util.mjs";

export const SNAPSHOT_MAGIC = "PAWS";
function ensureSnapshots(fs) {
  if (!Array.isArray(fs._snapshots)) fs._snapshots = [];
  if (typeof fs._snapshotSequence !== "number") fs._snapshotSequence = 0;
  return fs._snapshots;
}
function blockHashes(fs) {
  const hashes = [];
  for (let block = 0; block < fs.layout.totalBlocks; block++) {
    hashes.push(bytesToHex(sha256(fs.device.readBlock(block))));
  }
  return hashes;
}
function inodeSummary(fs) {
  try {
    return fs.walk("/").map((entry) => ({
      path: entry.path,
      ino: entry.ino,
      type: entry.type,
      size: entry.size,
      storedSize: entry.storedSize,
      mtime: entry.mtime,
      links: entry.links,
      mode: entry.mode,
      uid: entry.uid,
      gid: entry.gid,
    }));
  } catch {
    return [];
  }
}
function publicSnapshot(snapshot) {
  return {
    id: snapshot.id,
    name: snapshot.name,
    createdAt: snapshot.createdAt,
    full: snapshot.full,
    baseId: snapshot.baseId,
    changedBlocks: snapshot.blocks.size,
    totalBlocks: snapshot.hashes.length,
    storedBytes: [...snapshot.blocks.values()]
      .reduce((sum, block) => sum + block.length, 0),
    entries: snapshot.summary.length,
  };
}
export function createSnapshot(fs, name) {
  fs.ensureMounted();
  fs.sync();
  const snapshots = ensureSnapshots(fs);
  const hashes = blockHashes(fs);
  const previous = snapshots.length ? snapshots[snapshots.length - 1] : null;
  const blocks = new Map();
  for (let block = 0; block < hashes.length; block++) {
    const changed = !previous || previous.hashes[block] !== hashes[block];
    if (!changed) continue;
    if (!previous && fs.device.isBlockZero(block)) continue;
    blocks.set(block, fs.device.readBlock(block));
  }
  const snapshot = {
    id: ++fs._snapshotSequence,
    name: name || `snapshot-${fs._snapshotSequence}`,
    createdAt: fs.clock.now(),
    full: !previous,
    baseId: previous ? previous.id : null,
    hashes,
    blocks,
    summary: inodeSummary(fs),
    layout: { ...fs.layout },
  };
  snapshots.push(snapshot);
  return publicSnapshot(snapshot);
}
export function listSnapshots(fs) {
  return ensureSnapshots(fs).map(publicSnapshot);
}
function findSnapshot(fs, id) {
  const snapshots = ensureSnapshots(fs);
  const snapshot = typeof id === "string"
    ? snapshots.find((item) => item.name === id)
    : snapshots.find((item) => item.id === id);
  assertFs(snapshot, "ENOENT", `no snapshot ${id}`);
  return snapshot;
}
function snapshotChain(fs, target) {
  const snapshots = ensureSnapshots(fs);
  const chain = [];
  let current = target;
  while (current) {
    chain.unshift(current);
    if (current.full || current.baseId === null) break;
    current = snapshots.find((item) => item.id === current.baseId);
    assertFs(current, "EINVAL", "snapshot chain is broken");
  }
  return chain;
}
function reconstructImage(fs, target) {
  const image = new Uint8Array(fs.device.sizeBytes);
  const chain = snapshotChain(fs, target);
  for (const snapshot of chain) {
    for (const [block, data] of snapshot.blocks) {
      image.set(data, block * fs.layout.blockSize);
    }
  }
  return image;
}
export function diffSnapshots(fs, firstId, secondId) {
  const first = findSnapshot(fs, firstId);
  const second = findSnapshot(fs, secondId);
  const changedBlocks = [];
  const total = Math.max(first.hashes.length, second.hashes.length);
  for (let block = 0; block < total; block++) {
    if (first.hashes[block] !== second.hashes[block]) changedBlocks.push(block);
  }
  const firstByPath = new Map(first.summary.map((entry) => [entry.path, entry]));
  const secondByPath = new Map(second.summary.map((entry) => [entry.path, entry]));
  const added = [];
  const removed = [];
  const modified = [];
  for (const [path, entry] of secondByPath) {
    const before = firstByPath.get(path);
    if (!before) added.push(path);
    else if (before.size !== entry.size || before.mtime !== entry.mtime ||
      before.mode !== entry.mode || before.links !== entry.links) {
      modified.push({
        path,
        before: { size: before.size, mtime: before.mtime, links: before.links },
        after: { size: entry.size, mtime: entry.mtime, links: entry.links },
      });
    }
  }
  for (const path of firstByPath.keys()) {
    if (!secondByPath.has(path)) removed.push(path);
  }
  return {
    from: publicSnapshot(first),
    to: publicSnapshot(second),
    changedBlocks,
    changedBlockCount: changedBlocks.length,
    changedBytes: changedBlocks.length * fs.layout.blockSize,
    added: added.sort(),
    removed: removed.sort(),
    modified,
  };
}
export function restoreSnapshot(fs, id) {
  const snapshot = findSnapshot(fs, id);
  assertFs(snapshot.layout.blockSize === fs.device.blockSize,
    "EINVAL", "snapshot block size differs from device");
  assertFs(snapshot.layout.totalBlocks === fs.layout.totalBlocks,
    "EINVAL", "snapshot size differs from filesystem");
  const image = reconstructImage(fs, snapshot);
  const wasMounted = fs.mounted;
  if (wasMounted) {
    for (const handle of [...fs.handles.values()]) handle.close();
  }
  fs.device.restoreImage(image);
  fs.mounted = false;
  fs.crashed = false;
  fs.mount();
  return {
    restored: publicSnapshot(snapshot),
    entries: inodeSummary(fs).length,
  };
}
function materializeSnapshot(fs, snapshot) {
  if (snapshot.full) return snapshot;
  const image = reconstructImage(fs, snapshot);
  const blocks = new Map();
  for (let block = 0; block < snapshot.hashes.length; block++) {
    const start = block * fs.layout.blockSize;
    const data = image.slice(start, start + fs.layout.blockSize);
    if (data.some((byte) => byte !== 0)) blocks.set(block, data);
  }
  snapshot.blocks = blocks;
  snapshot.full = true;
  snapshot.baseId = null;
  return snapshot;
}
export function deleteSnapshot(fs, id) {
  const snapshots = ensureSnapshots(fs);
  const snapshot = findSnapshot(fs, id);
  const dependents = snapshots.filter((item) => item.baseId === snapshot.id);
  for (const dependent of dependents) materializeSnapshot(fs, dependent);
  fs._snapshots = snapshots.filter((item) => item.id !== snapshot.id);
  return publicSnapshot(snapshot);
}
export function pruneSnapshots(fs, keep) {
  assertFs(Number.isInteger(keep) && keep >= 0, "EINVAL", "keep must be >= 0");
  const snapshots = ensureSnapshots(fs);
  const removed = [];
  while (snapshots.length > keep) {
    const oldest = snapshots[0];
    removed.push(publicSnapshot(oldest));
    deleteSnapshot(fs, oldest.id);
    snapshots.splice(0, snapshots.length, ...fs._snapshots);
  }
  return { removed, remaining: listSnapshots(fs) };
}
export function exportSnapshot(fs, id) {
  const snapshot = findSnapshot(fs, id);
  const image = reconstructImage(fs, snapshot);
  const storedBlocks = [];
  for (let block = 0; block < snapshot.hashes.length; block++) {
    const start = block * fs.layout.blockSize;
    const data = image.slice(start, start + fs.layout.blockSize);
    if (data.some((byte) => byte !== 0)) storedBlocks.push({ block, data });
  }
  const header = {
    name: snapshot.name,
    createdAt: snapshot.createdAt,
    hashes: snapshot.hashes,
    summary: snapshot.summary,
    layout: snapshot.layout,
    blocks: storedBlocks.map((entry) => entry.block),
  };
  const headerBytes = utf8Encode(JSON.stringify(header));
  const prefix = new Uint8Array(16);
  writeMagic(prefix, 0, SNAPSHOT_MAGIC);
  writeU32(prefix, 4, 1);
  writeU32(prefix, 8, headerBytes.length);
  writeU32(prefix, 12, storedBlocks.length);
  return concatBytes([
    prefix,
    headerBytes,
    ...storedBlocks.map((entry) => entry.data),
  ]);
}
export function importSnapshot(fs, bytes) {
  fs.ensureMounted();
  assertFs(bytes.length >= 16, "EINVAL", "snapshot archive too small");
  assertFs(readMagic(bytes, 0) === SNAPSHOT_MAGIC, "EINVAL", "bad snapshot magic");
  const version = readU32(bytes, 4);
  assertFs(version === 1, "EINVAL", `unsupported snapshot version ${version}`);
  const headerLength = readU32(bytes, 8);
  const blockCount = readU32(bytes, 12);
  assertFs(16 + headerLength <= bytes.length, "EINVAL", "truncated snapshot header");
  const header = JSON.parse(utf8Decode(bytes.subarray(16, 16 + headerLength)));
  assertFs(header.blocks.length === blockCount, "EINVAL", "snapshot block count mismatch");
  const blockSize = header.layout.blockSize;
  const expected = 16 + headerLength + blockCount * blockSize;
  assertFs(bytes.length >= expected, "EINVAL", "truncated snapshot payload");
  const blocks = new Map();
  let offset = 16 + headerLength;
  for (const block of header.blocks) {
    blocks.set(block, bytes.slice(offset, offset + blockSize));
    offset += blockSize;
  }
  const snapshots = ensureSnapshots(fs);
  const snapshot = {
    id: ++fs._snapshotSequence,
    name: header.name,
    createdAt: header.createdAt,
    full: true,
    baseId: null,
    hashes: header.hashes,
    blocks,
    summary: header.summary,
    layout: header.layout,
  };
  snapshots.push(snapshot);
  return publicSnapshot(snapshot);
}
export function fragmentationReport(fs) {
  fs.ensureMounted();
  const entries = fs.walk("/");
  const seen = new Set();
  const files = [];
  let totalExtents = 0;
  let fragmentedFiles = 0;
  let dataBlocks = 0;
  for (const entry of entries) {
    if (!entry.isFile || seen.has(entry.ino)) continue;
    seen.add(entry.ino);
    const extents = entry.extents;
    totalExtents += extents.length;
    dataBlocks += entry.dataBlocks.length;
    const fragmented = extents.length > 1;
    if (fragmented) fragmentedFiles++;
    files.push({
      path: entry.path,
      ino: entry.ino,
      size: entry.size,
      blocks: entry.dataBlocks.length,
      extents: extents.length,
      fragmented,
      extentList: extents,
    });
  }
  const freeRuns = fs.blockBitmap.freeRuns(fs.layout.dataStart);
  const freeBlocks = freeRuns.reduce((sum, run) => sum + run.length, 0);
  const largestFreeRun = freeRuns.reduce(
    (best, run) => Math.max(best, run.length), 0);
  const fileScore = files.length === 0
    ? 0
    : fragmentedFiles / files.length;
  const freeScore = freeBlocks === 0
    ? 0
    : 1 - largestFreeRun / freeBlocks;
  return {
    files,
    fileCount: files.length,
    fragmentedFiles,
    totalExtents,
    averageExtentsPerFile: files.length ? totalExtents / files.length : 0,
    dataBlocks,
    freeBlocks,
    freeRuns: freeRuns.length,
    largestFreeRun,
    fragmentationScore: Number(((fileScore + freeScore) / 2).toFixed(4)),
  };
}
export function defragmentFilesystem(fs) {
  fs.ensureMounted();
  const before = fragmentationReport(fs);
  const hashesBefore = new Map();
  for (const entry of fs.walk("/")) {
    if (!entry.isFile || entry.encrypted) continue;
    hashesBefore.set(entry.ino, fs.checksumFile(entry.path));
  }
  const layout = fs.layout;
  const allocatedInodes = [];
  for (let number = 1; number < layout.inodeCount; number++) {
    const inode = fs.readInode(number);
    if (inode.type !== 0) allocatedInodes.push({ number, inode });
  }
  const oldToNew = new Map();
  let nextBlock = layout.dataStart;
  const assignments = [];
  for (const { number, inode } of allocatedInodes) {
    for (const entry of fs._listDataBlocks(inode)) {
      if (oldToNew.has(entry.physical)) continue;
      oldToNew.set(entry.physical, nextBlock);
      assignments.push({
        inode: number,
        logical: entry.logical,
        oldBlock: entry.physical,
        newBlock: nextBlock,
        kind: "data",
      });
      nextBlock++;
    }
  }
  for (const { number, inode } of allocatedInodes) {
    for (const physical of fs._listIndirectBlocks(inode)) {
      if (oldToNew.has(physical)) continue;
      oldToNew.set(physical, nextBlock);
      assignments.push({
        inode: number,
        logical: -1,
        oldBlock: physical,
        newBlock: nextBlock,
        kind: "indirect",
      });
      nextBlock++;
    }
  }
  const contents = new Map();
  for (const assignment of assignments) {
    const raw = fs.device.readBlock(assignment.oldBlock);
    if (assignment.kind === "indirect") {
      const rewritten = new Uint8Array(layout.blockSize);
      for (let offset = 0; offset + 4 <= layout.blockSize; offset += 4) {
        const pointer = readU32(raw, offset);
        const mapped = pointer ? (oldToNew.get(pointer) || pointer) : 0;
        writeU32(rewritten, offset, mapped);
      }
      contents.set(assignment.newBlock, rewritten);
    } else {
      contents.set(assignment.newBlock, raw);
    }
  }
  const movedBlocks = assignments.filter(
    (assignment) => assignment.oldBlock !== assignment.newBlock).length;
  fs._transact(() => {
    for (const assignment of assignments) {
      fs._writeBlock(assignment.newBlock, contents.get(assignment.newBlock),
        assignment.kind === "indirect" ? "metadata" : "data");
    }
    for (const { number } of allocatedInodes) {
      const inode = fs.readInode(number);
      inode.direct = inode.direct.map((pointer) =>
        pointer ? (oldToNew.get(pointer) || pointer) : 0);
      if (inode.indirect) inode.indirect = oldToNew.get(inode.indirect) || inode.indirect;
      if (inode.doubleIndirect) {
        inode.doubleIndirect = oldToNew.get(inode.doubleIndirect) || inode.doubleIndirect;
      }
      fs.writeInode(number, inode);
    }
    for (let block = layout.dataStart; block < layout.totalBlocks; block++) {
      fs.blockBitmap.clear(block);
    }
    for (const assignment of assignments) {
      fs.blockBitmap.set(assignment.newBlock);
    }
  }, "defrag");
  const after = fragmentationReport(fs);
  let verified = 0;
  for (const entry of fs.walk("/")) {
    if (!entry.isFile || entry.encrypted) continue;
    const expected = hashesBefore.get(entry.ino);
    if (expected && fs.checksumFile(entry.path) === expected) verified++;
    else if (expected) fail("EIO", `defrag verification failed for ${entry.path}`);
  }
  return {
    before,
    after,
    movedBlocks,
    totalBlocks: assignments.length,
    verifiedFiles: verified,
    improved: after.fragmentationScore <= before.fragmentationScore,
  };
}
