import {
  Bitmap, DIRECT_BLOCKS, ROOT_INODE, TYPE_DIR, TYPE_FILE, TYPE_FREE,
  TYPE_SYMLINK, decodeDirBlock, decodeInode, decodeSuper, emptyInode,
  encodeDirBlock, encodeInode, encodeSuper, inodeLocation, layoutFromSuper,
  packDirEntries, readPointerBlock, writePointerBlock,
} from "./blockdev.mjs";
import { assertFs, fail } from "./util.mjs";

function issue(list, code, message, details = {}) {
  list.push({ code, message, fixable: true, ...details });
}
class FsckContext {
  constructor(device) {
    this.device = device;
    this.superblock = decodeSuper(device.readBlock(0));
    assertFs(this.superblock, "EINVAL", "fsck: no superblock");
    this.layout = layoutFromSuper(this.superblock);
    this.blockBitmap = Bitmap.fromBytes(
      device.readBlock(1), this.layout.totalBlocks);
    this.inodeBitmap = Bitmap.fromBytes(
      device.readBlock(2), this.layout.inodeCount);
    this.inodes = new Map();
    for (let number = 0; number < this.layout.inodeCount; number++) {
      this.inodes.set(number, this.readInodeRaw(number));
    }
    this.issues = [];
    this.repaired = [];
  }
  readInodeRaw(number) {
    const location = inodeLocation(this.layout, number);
    const block = this.device.readBlock(location.block);
    return decodeInode(block, location.offset);
  }
  writeInodeRaw(number, inode) {
    const location = inodeLocation(this.layout, number);
    const block = this.device.readBlock(location.block);
    block.set(encodeInode(inode), location.offset);
    this.device.writeBlock(location.block, block);
    this.inodes.set(number, { ...inode, direct: [...inode.direct] });
  }
  pointerBlock(blockNumber) {
    if (!blockNumber) {
      return new Array(this.layout.pointersPerBlock).fill(0);
    }
    if (blockNumber < this.layout.dataStart ||
      blockNumber >= this.layout.totalBlocks) {
      return new Array(this.layout.pointersPerBlock).fill(0);
    }
    return readPointerBlock(this.device.readBlock(blockNumber));
  }
  dataBlocksOf(inode) {
    const result = [];
    const per = this.layout.pointersPerBlock;
    inode.direct.forEach((physical, logical) => {
      if (physical) result.push({ logical, physical });
    });
    if (inode.indirect) {
      this.pointerBlock(inode.indirect).forEach((physical, index) => {
        if (physical) result.push({ logical: DIRECT_BLOCKS + index, physical });
      });
    }
    if (inode.doubleIndirect) {
      const outer = this.pointerBlock(inode.doubleIndirect);
      outer.forEach((innerBlock, outerIndex) => {
        if (!innerBlock) return;
        this.pointerBlock(innerBlock).forEach((physical, innerIndex) => {
          if (physical) {
            result.push({
              logical: DIRECT_BLOCKS + per + outerIndex * per + innerIndex,
              physical,
            });
          }
        });
      });
    }
    result.sort((a, b) => a.logical - b.logical);
    return result;
  }
  indirectBlocksOf(inode) {
    const result = [];
    if (inode.indirect) result.push(inode.indirect);
    if (inode.doubleIndirect) {
      result.push(inode.doubleIndirect);
      for (const inner of this.pointerBlock(inode.doubleIndirect)) {
        if (inner) result.push(inner);
      }
    }
    return result;
  }
  setDataPointer(inode, logical, physical) {
    const per = this.layout.pointersPerBlock;
    if (logical < DIRECT_BLOCKS) {
      inode.direct[logical] = physical;
      return;
    }
    if (logical < DIRECT_BLOCKS + per) {
      if (!inode.indirect) return;
      const pointers = this.pointerBlock(inode.indirect);
      pointers[logical - DIRECT_BLOCKS] = physical;
      this.device.writeBlock(inode.indirect,
        writePointerBlock(pointers, this.layout.blockSize));
      return;
    }
    const after = logical - DIRECT_BLOCKS - per;
    const outerIndex = Math.floor(after / per);
    const innerIndex = after % per;
    const outer = this.pointerBlock(inode.doubleIndirect);
    const innerBlock = outer[outerIndex];
    if (!innerBlock) return;
    const inner = this.pointerBlock(innerBlock);
    inner[innerIndex] = physical;
    this.device.writeBlock(innerBlock,
      writePointerBlock(inner, this.layout.blockSize));
  }
  dirEntriesOf(inode) {
    const entries = [];
    for (const { physical } of this.dataBlocksOf(inode)) {
      if (physical < this.layout.dataStart ||
        physical >= this.layout.totalBlocks) continue;
      for (const entry of decodeDirBlock(this.device.readBlock(physical))) {
        entries.push({ ...entry, block: physical });
      }
    }
    return entries;
  }
  rewriteDirectory(number, inode, entries) {
    const packed = packDirEntries(entries, this.layout.blockSize);
    const existing = this.dataBlocksOf(inode);
    const byLogical = new Map(existing.map((entry) => [entry.logical, entry.physical]));
    for (let logical = 0; logical < packed.length; logical++) {
      let physical = byLogical.get(logical);
      if (!physical) {
        physical = this.blockBitmap.findFirstFree(this.layout.dataStart);
        assertFs(physical >= 0, "ENOSPC", "fsck: no block for directory repair");
        this.blockBitmap.set(physical);
        this.setDataPointer(inode, logical, physical);
        if (logical < DIRECT_BLOCKS) inode.direct[logical] = physical;
      }
      this.device.writeBlock(physical, packed[logical]);
      byLogical.delete(logical);
    }
    for (const [logical] of byLogical) this.setDataPointer(inode, logical, 0);
    inode.size = packed.length * this.layout.blockSize;
    inode.storedSize = inode.size;
    this.writeInodeRaw(number, inode);
  }
}
function scanFilesystem(ctx) {
  const issues = [];
  const sb = ctx.superblock;
  const layout = ctx.layout;
  if (!sb.checksumValid) {
    issue(issues, "superblock-checksum", "superblock checksum mismatch");
  }
  if (sb.rootInode !== ROOT_INODE) {
    issue(issues, "bad-root", `root inode is ${sb.rootInode}, expected ${ROOT_INODE}`);
  }
  const reachable = new Set();
  const expectedLinks = new Map();
  const directoryEntries = [];
  const visitedDirectories = new Set();
  const stack = [{ inode: ROOT_INODE, parent: ROOT_INODE, path: "/" }];
  const seenNames = new Map();
  while (stack.length > 0) {
    const current = stack.pop();
    const inode = ctx.inodes.get(current.inode);
    if (!inode || inode.type === TYPE_FREE) {
      issue(issues, "missing-inode",
        `reachable inode ${current.inode} is free`, { inode: current.inode });
      continue;
    }
    reachable.add(current.inode);
    if (inode.type !== TYPE_DIR) continue;
    if (visitedDirectories.has(current.inode)) continue;
    visitedDirectories.add(current.inode);
    const entries = ctx.dirEntriesOf(inode);
    const namesHere = new Set();
    let dotSeen = false;
    let dotDotSeen = false;
    let subdirectories = 0;
    for (const entry of entries) {
      directoryEntries.push({ parent: current.inode, path: current.path, ...entry });
      if (entry.corrupt) {
        issue(issues, "corrupt-dir-entry",
          `corrupt entry in ${current.path}`, { inode: current.inode });
        continue;
      }
      if (namesHere.has(entry.name)) {
        issue(issues, "duplicate-name",
          `duplicate name ${entry.name} in ${current.path}`,
          { inode: current.inode, name: entry.name });
      }
      namesHere.add(entry.name);
      if (entry.name === ".") {
        dotSeen = true;
        if (entry.inode !== current.inode) {
          issue(issues, "bad-dot", `. in ${current.path} points to ${entry.inode}`,
            { inode: current.inode });
        }
        continue;
      }
      if (entry.name === "..") {
        dotDotSeen = true;
        if (entry.inode !== current.parent) {
          issue(issues, "bad-dotdot",
            `.. in ${current.path} points to ${entry.inode}, expected ${current.parent}`,
            { inode: current.inode });
        }
        continue;
      }
      const child = ctx.inodes.get(entry.inode);
      if (!child || child.type === TYPE_FREE) {
        issue(issues, "dangling-entry",
          `${current.path}/${entry.name} points to free inode ${entry.inode}`,
          { inode: current.inode, name: entry.name, target: entry.inode });
        continue;
      }
      if (entry.type !== child.type) {
        issue(issues, "entry-type-mismatch",
          `${entry.name} type ${entry.type} != inode type ${child.type}`,
          { inode: current.inode, name: entry.name });
      }
      const childPath = current.path === "/"
        ? `/${entry.name}`
        : `${current.path}/${entry.name}`;
      if (!seenNames.has(entry.inode)) seenNames.set(entry.inode, []);
      seenNames.get(entry.inode).push(childPath);
      if (child.type === TYPE_DIR) {
        subdirectories++;
        if (visitedDirectories.has(entry.inode) ||
          stack.some((item) => item.inode === entry.inode)) {
          issue(issues, "directory-cycle",
            `directory cycle through ${childPath}`,
            { inode: current.inode, name: entry.name, target: entry.inode });
        } else {
          stack.push({ inode: entry.inode, parent: current.inode, path: childPath });
        }
      } else {
        reachable.add(entry.inode);
        expectedLinks.set(entry.inode, (expectedLinks.get(entry.inode) || 0) + 1);
      }
    }
    if (!dotSeen) {
      issue(issues, "missing-dot", `${current.path} has no . entry`,
        { inode: current.inode });
    }
    if (!dotDotSeen) {
      issue(issues, "missing-dotdot", `${current.path} has no .. entry`,
        { inode: current.inode });
    }
    expectedLinks.set(current.inode, 2 + subdirectories);
  }
  const blockOwners = new Map();
  const referencedBlocks = new Set();
  for (let block = 0; block < layout.dataStart; block++) {
    referencedBlocks.add(block);
  }
  let fileCount = 0;
  let dirCount = 0;
  let symlinkCount = 0;
  for (let number = 1; number < layout.inodeCount; number++) {
    const inode = ctx.inodes.get(number);
    const bitmapUsed = ctx.inodeBitmap.isSet(number);
    if (inode.type === TYPE_FREE) {
      if (bitmapUsed) {
        issue(issues, "inode-bitmap-leak",
          `inode ${number} free but marked used in bitmap`, { inode: number });
      }
      continue;
    }
    if (!bitmapUsed) {
      issue(issues, "inode-bitmap-missing",
        `inode ${number} in use but marked free in bitmap`, { inode: number });
    }
    if (!inode.checksumValid) {
      issue(issues, "inode-checksum",
        `inode ${number} checksum mismatch`, { inode: number });
    }
    if (inode.type === TYPE_FILE) fileCount++;
    if (inode.type === TYPE_DIR) dirCount++;
    if (inode.type === TYPE_SYMLINK) symlinkCount++;
    if (!reachable.has(number)) {
      issue(issues, "orphan-inode",
        `inode ${number} allocated but not reachable`, { inode: number });
    }
    const expected = expectedLinks.get(number);
    if (reachable.has(number) && expected !== undefined && inode.links !== expected) {
      issue(issues, "link-count",
        `inode ${number} links=${inode.links}, expected ${expected}`,
        { inode: number, expected, actual: inode.links });
    }
    const storedBlocks = Math.ceil(
      (inode.type === TYPE_DIR ? inode.size : inode.storedSize) / layout.blockSize);
    for (const entry of ctx.dataBlocksOf(inode)) {
      if (entry.physical < layout.dataStart || entry.physical >= layout.totalBlocks) {
        issue(issues, "invalid-block-pointer",
          `inode ${number} logical ${entry.logical} -> invalid block ${entry.physical}`,
          { inode: number, block: entry.physical, logical: entry.logical });
        continue;
      }
      if (entry.logical >= storedBlocks && inode.type !== TYPE_DIR) {
        issue(issues, "block-beyond-eof",
          `inode ${number} has block beyond stored size at logical ${entry.logical}`,
          { inode: number, block: entry.physical, logical: entry.logical });
      }
      referencedBlocks.add(entry.physical);
      if (!blockOwners.has(entry.physical)) blockOwners.set(entry.physical, []);
      blockOwners.get(entry.physical).push({ inode: number, logical: entry.logical, kind: "data" });
    }
    for (const physical of ctx.indirectBlocksOf(inode)) {
      if (physical < layout.dataStart || physical >= layout.totalBlocks) {
        issue(issues, "invalid-indirect-pointer",
          `inode ${number} indirect -> invalid block ${physical}`,
          { inode: number, block: physical });
        continue;
      }
      referencedBlocks.add(physical);
      if (!blockOwners.has(physical)) blockOwners.set(physical, []);
      blockOwners.get(physical).push({ inode: number, logical: -1, kind: "indirect" });
    }
    const actualBlockCount = ctx.dataBlocksOf(inode).length +
      ctx.indirectBlocksOf(inode).length;
    if (inode.blockCount !== actualBlockCount) {
      issue(issues, "block-count",
        `inode ${number} blockCount=${inode.blockCount}, actual ${actualBlockCount}`,
        { inode: number, expected: actualBlockCount, actual: inode.blockCount });
    }
  }
  for (const [block, owners] of blockOwners) {
    if (owners.length > 1) {
      issue(issues, "duplicate-block",
        `block ${block} owned by ${owners.length} pointers`,
        { block, owners });
    }
  }
  for (let block = 0; block < layout.totalBlocks; block++) {
    const marked = ctx.blockBitmap.isSet(block);
    const referenced = referencedBlocks.has(block);
    if (marked && !referenced) {
      issue(issues, "block-bitmap-leak",
        `block ${block} marked used but not referenced`, { block });
    }
    if (!marked && referenced) {
      issue(issues, "block-bitmap-missing",
        `block ${block} referenced but marked free`, { block });
    }
  }
  const actualFreeBlocks = ctx.blockBitmap.countFree();
  if (sb.freeBlocks !== actualFreeBlocks) {
    issue(issues, "superblock-free-blocks",
      `superblock freeBlocks=${sb.freeBlocks}, bitmap says ${actualFreeBlocks}`);
  }
  const actualFreeInodes = ctx.inodeBitmap.countFree();
  if (sb.freeInodes !== actualFreeInodes) {
    issue(issues, "superblock-free-inodes",
      `superblock freeInodes=${sb.freeInodes}, bitmap says ${actualFreeInodes}`);
  }
  return {
    issues,
    reachable,
    expectedLinks,
    referencedBlocks,
    blockOwners,
    directoryEntries,
    stats: {
      files: fileCount,
      directories: dirCount,
      symlinks: symlinkCount,
      reachableInodes: reachable.size,
      referencedBlocks: referencedBlocks.size,
      freeBlocks: actualFreeBlocks,
      freeInodes: actualFreeInodes,
    },
  };
}
function repairFilesystem(ctx, scan) {
  const repaired = [];
  const layout = ctx.layout;
  const removeEntryCodes = new Set([
    "dangling-entry", "duplicate-name", "directory-cycle", "corrupt-dir-entry",
  ]);
  const entriesToRemove = new Map();
  for (const item of scan.issues) {
    if (removeEntryCodes.has(item.code) && item.inode !== undefined && item.name) {
      if (!entriesToRemove.has(item.inode)) entriesToRemove.set(item.inode, new Set());
      entriesToRemove.get(item.inode).add(item.name);
    }
  }
  const parentOf = new Map([[ROOT_INODE, ROOT_INODE]]);
  for (const entry of scan.directoryEntries) {
    if (entry.name !== "." && entry.name !== "..") {
      const child = ctx.inodes.get(entry.inode);
      if (child && child.type === TYPE_DIR && !parentOf.has(entry.inode)) {
        parentOf.set(entry.inode, entry.parent);
      }
    }
  }
  const directoriesToRewrite = new Set(entriesToRemove.keys());
  for (const item of scan.issues) {
    if (["bad-dot", "bad-dotdot", "missing-dot", "missing-dotdot",
      "entry-type-mismatch"].includes(item.code) && item.inode !== undefined) {
      directoriesToRewrite.add(item.inode);
    }
  }
  for (const dirNumber of directoriesToRewrite) {
    const inode = ctx.inodes.get(dirNumber);
    if (!inode || inode.type !== TYPE_DIR) continue;
    const removeNames = entriesToRemove.get(dirNumber) || new Set();
    const seen = new Set();
    const kept = [];
    for (const entry of ctx.dirEntriesOf(inode)) {
      if (entry.corrupt) continue;
      if (entry.name === "." || entry.name === "..") continue;
      if (removeNames.has(entry.name)) {
        if (seen.has(entry.name)) continue;
        const isCycleOrDangling = scan.issues.some((item) =>
          item.inode === dirNumber && item.name === entry.name &&
          (item.code === "directory-cycle" || item.code === "dangling-entry"));
        if (isCycleOrDangling) continue;
      }
      if (seen.has(entry.name)) continue;
      seen.add(entry.name);
      const child = ctx.inodes.get(entry.inode);
      if (!child || child.type === TYPE_FREE) continue;
      kept.push({ inode: entry.inode, name: entry.name, type: child.type });
    }
    const parent = parentOf.get(dirNumber) ?? ROOT_INODE;
    const entries = [
      { inode: dirNumber, name: ".", type: TYPE_DIR },
      { inode: parent, name: "..", type: TYPE_DIR },
      ...kept,
    ];
    ctx.rewriteDirectory(dirNumber, { ...inode, direct: [...inode.direct] }, entries);
    repaired.push(`rewrote directory inode ${dirNumber}`);
  }
  for (const item of scan.issues) {
    if (item.code !== "duplicate-block") continue;
    const owners = item.owners;
    for (let i = 1; i < owners.length; i++) {
      const owner = owners[i];
      if (owner.kind !== "data") continue;
      const freeBlock = ctx.blockBitmap.findFirstFree(layout.dataStart);
      if (freeBlock < 0) continue;
      ctx.blockBitmap.set(freeBlock);
      ctx.device.writeBlock(freeBlock, ctx.device.readBlock(item.block));
      const inode = ctx.inodes.get(owner.inode);
      const copy = { ...inode, direct: [...inode.direct] };
      ctx.setDataPointer(copy, owner.logical, freeBlock);
      ctx.writeInodeRaw(owner.inode, copy);
      repaired.push(`copied duplicate block ${item.block} to ${freeBlock} for inode ${owner.inode}`);
    }
  }
  for (const item of scan.issues) {
    if (item.code !== "invalid-block-pointer" && item.code !== "block-beyond-eof") {
      continue;
    }
    const inode = ctx.inodes.get(item.inode);
    if (!inode) continue;
    const copy = { ...inode, direct: [...inode.direct] };
    ctx.setDataPointer(copy, item.logical, 0);
    ctx.writeInodeRaw(item.inode, copy);
    repaired.push(`cleared bad pointer inode ${item.inode} logical ${item.logical}`);
  }
  const afterEntryRepair = scanFilesystem(new FsckContext(ctx.device));
  for (const item of afterEntryRepair.issues) {
    if (item.code !== "orphan-inode") continue;
    const inode = ctx.readInodeRaw(item.inode);
    const freed = emptyInode();
    freed.generation = inode.generation;
    ctx.writeInodeRaw(item.inode, freed);
    repaired.push(`freed orphan inode ${item.inode}`);
  }
  const refreshed = new FsckContext(ctx.device);
  for (let number = 1; number < layout.inodeCount; number++) {
    const inode = refreshed.inodes.get(number);
    if (inode.type === TYPE_FREE) continue;
    const expected = afterEntryRepair.expectedLinks.get(number);
    let changed = false;
    const copy = { ...inode, direct: [...inode.direct] };
    if (expected !== undefined && copy.links !== expected) {
      copy.links = expected;
      changed = true;
      repaired.push(`fixed link count inode ${number} to ${expected}`);
    }
    const actualBlocks = refreshed.dataBlocksOf(copy).length +
      refreshed.indirectBlocksOf(copy).length;
    if (copy.blockCount !== actualBlocks) {
      copy.blockCount = actualBlocks;
      changed = true;
      repaired.push(`fixed block count inode ${number} to ${actualBlocks}`);
    }
    if (!inode.checksumValid) {
      changed = true;
      repaired.push(`rewrote inode ${number} checksum`);
    }
    if (changed) ctx.writeInodeRaw(number, copy);
  }
  const finalScanContext = new FsckContext(ctx.device);
  const finalScan = scanFilesystem(finalScanContext);
  const rebuiltBlocks = new Bitmap(layout.blockSize, layout.totalBlocks);
  for (const block of finalScan.referencedBlocks) rebuiltBlocks.set(block);
  const rebuiltInodes = new Bitmap(layout.blockSize, layout.inodeCount);
  rebuiltInodes.set(0);
  for (let number = 1; number < layout.inodeCount; number++) {
    if (finalScanContext.inodes.get(number).type !== TYPE_FREE) {
      rebuiltInodes.set(number);
    }
  }
  ctx.device.writeBlock(1, rebuiltBlocks.toBytes(layout.blockSize));
  ctx.device.writeBlock(2, rebuiltInodes.toBytes(layout.blockSize));
  repaired.push("rebuilt block and inode bitmaps");
  const sb = { ...ctx.superblock };
  sb.rootInode = ROOT_INODE;
  sb.freeBlocks = rebuiltBlocks.countFree();
  sb.freeInodes = rebuiltInodes.countFree();
  ctx.device.writeBlock(0, encodeSuper(sb, layout.blockSize));
  repaired.push("rewrote superblock counters and checksum");
  return repaired;
}
export function runFsck(device, options = {}) {
  assertFs(device && typeof device.readBlock === "function",
    "EINVAL", "fsck needs a block device");
  const repair = Boolean(options.repair);
  const ctx = new FsckContext(device);
  const scan = scanFilesystem(ctx);
  let repaired = [];
  let after = null;
  if (repair && scan.issues.length > 0) {
    repaired = repairFilesystem(ctx, scan);
    const verifyContext = new FsckContext(device);
    const verifyScan = scanFilesystem(verifyContext);
    after = {
      ok: verifyScan.issues.length === 0,
      issues: verifyScan.issues,
      stats: verifyScan.stats,
    };
  } else if (repair) {
    after = { ok: true, issues: [], stats: scan.stats };
  }
  const byCode = {};
  for (const item of scan.issues) {
    byCode[item.code] = (byCode[item.code] || 0) + 1;
  }
  return {
    ok: repair && after ? after.ok : scan.issues.length === 0,
    clean: scan.issues.length === 0,
    repairRequested: repair,
    issues: scan.issues,
    issueCount: scan.issues.length,
    issuesByCode: byCode,
    repaired,
    stats: scan.stats,
    after,
  };
}
export function fsck(device, options = {}) {
  return runFsck(device, options);
}
export function checkFilesystem(device) {
  return runFsck(device, { repair: false });
}
export function repairFilesystemDevice(device) {
  return runFsck(device, { repair: true });
}
export { TYPE_FILE, TYPE_SYMLINK };
