// Cell-addressed memory for PawForth. One address holds one cell, which
// may be a number, a string reference, or an execution token. Character
// operations address the low byte / code point of a cell, so counted
// strings and addr/u strings share the same address space as data.
import { PawForthError, THROW_CODES } from "./errors.mjs";

export const DEFAULT_MEMORY_CELLS = 262144;
export const HEAP_START = 1024;
export const PAD_OFFSET = 512;
export const SCRATCH_SIZE = 1024;

export class PawMemory {
  constructor(cells = DEFAULT_MEMORY_CELLS) {
    this.size = cells;
    this.cells = new Array(cells).fill(0);
    this.here = HEAP_START;
    this.heapStart = HEAP_START;
    this.allocations = new Map();
    this.nextAllocation = 1;
    this.freeList = [];
  }

  checkAddress(address, count = 1) {
    if (!Number.isInteger(address) || address < 0 || address + count > this.size) {
      throw new PawForthError(
        THROW_CODES.INVALID_MEMORY_ADDRESS,
        `invalid memory address ${address}`,
      );
    }
    return address;
  }

  fetch(address) {
    this.checkAddress(address);
    return this.cells[address];
  }

  store(address, value) {
    this.checkAddress(address);
    this.cells[address] = value;
    return value;
  }

  fetchChar(address) {
    const value = this.fetch(address);
    if (typeof value === "string") return value.codePointAt(0) ?? 0;
    return Math.trunc(value) & 0xff;
  }

  storeChar(address, value) {
    this.checkAddress(address);
    const old = this.cells[address];
    const base = typeof old === "number" ? Math.trunc(old) & ~0xff : 0;
    this.cells[address] = base | (Math.trunc(value) & 0xff);
    return this.cells[address];
  }

  allot(count) {
    const start = this.here;
    const next = this.here + count;
    if (next < this.heapStart || next > this.size - SCRATCH_SIZE) {
      throw new PawForthError(THROW_CODES.DICTIONARY_OVERFLOW, "dictionary space exhausted");
    }
    this.here = next;
    return start;
  }

  align() {
    return this.here;
  }

  aligned(address) {
    return address;
  }

  comma(value) {
    const address = this.allot(1);
    this.cells[address] = value;
    return address;
  }

  charComma(value) {
    const address = this.allot(1);
    this.cells[address] = Math.trunc(value) & 0xff;
    return address;
  }

  stringComma(value) {
    const text = String(value);
    const address = this.allot(text.length + 1);
    this.cells[address] = text.length;
    for (let i = 0; i < text.length; i += 1) {
      this.cells[address + 1 + i] = text.codePointAt(i);
    }
    return address;
  }

  countedToString(address) {
    const length = this.fetchChar(address);
    return this.rangeToString(address + 1, length);
  }

  rangeToString(address, length) {
    this.checkAddress(address, Math.max(length, 0));
    let out = "";
    for (let i = 0; i < length; i += 1) {
      const value = this.cells[address + i];
      if (typeof value === "string") {
        out += value;
      } else {
        out += String.fromCodePoint(Math.trunc(value) & 0x10ffff);
      }
    }
    return out;
  }

  writeString(address, value) {
    const text = String(value);
    this.checkAddress(address, text.length);
    for (let i = 0; i < text.length; i += 1) {
      this.cells[address + i] = text.codePointAt(i);
    }
    return text.length;
  }

  writeCounted(address, value) {
    const text = String(value);
    this.checkAddress(address, text.length + 1);
    this.cells[address] = Math.min(text.length, 255);
    this.writeString(address + 1, text.slice(0, 255));
    return address;
  }

  fill(address, length, value) {
    this.checkAddress(address, Math.max(length, 0));
    for (let i = 0; i < length; i += 1) {
      this.cells[address + i] = value;
    }
  }

  erase(address, length) {
    this.fill(address, length, 0);
  }

  blank(address, length) {
    this.fill(address, length, 32);
  }

  move(source, destination, length) {
    this.checkAddress(source, Math.max(length, 0));
    this.checkAddress(destination, Math.max(length, 0));
    const copy = this.cells.slice(source, source + length);
    for (let i = 0; i < length; i += 1) {
      this.cells[destination + i] = copy[i];
    }
  }

  compare(first, firstLength, second, secondLength) {
    const a = this.rangeToString(first, firstLength);
    const b = this.rangeToString(second, secondLength);
    if (a === b) return 0;
    return a < b ? -1 : 1;
  }

  search(address, length, needle) {
    const haystack = this.rangeToString(address, length);
    const index = haystack.indexOf(needle);
    if (index === -1) return null;
    return { address: address + index, length: length - index, index };
  }

  padAddress() {
    return this.size - SCRATCH_SIZE;
  }

  scratchAddress(offset = 0) {
    return this.size - SCRATCH_SIZE + offset;
  }

  allocate(count) {
    const size = Math.max(1, Math.trunc(count));
    for (let i = 0; i < this.freeList.length; i += 1) {
      const block = this.freeList[i];
      if (block.size >= size) {
        this.freeList.splice(i, 1);
        const address = block.address;
        this.allocations.set(address, { address, size: block.size, requested: size });
        return address;
      }
    }
    const address = this.allot(size);
    this.allocations.set(address, { address, size, requested: size });
    return address;
  }

  free(address) {
    const block = this.allocations.get(address);
    if (!block) {
      throw new PawForthError(THROW_CODES.FREE_EXCEPTION, `FREE of unknown block ${address}`);
    }
    this.allocations.delete(address);
    this.freeList.push(block);
    this.freeList.sort((a, b) => a.size - b.size);
    return 0;
  }

  resize(address, newSize) {
    const block = this.allocations.get(address);
    if (!block) {
      throw new PawForthError(THROW_CODES.RESIZE_EXCEPTION, `RESIZE of unknown block ${address}`);
    }
    const wanted = Math.max(1, Math.trunc(newSize));
    if (wanted <= block.size) {
      block.requested = wanted;
      return address;
    }
    const next = this.allocate(wanted);
    this.move(address, next, Math.min(block.size, wanted));
    this.free(address);
    return next;
  }

  allocationSize(address) {
    return this.allocations.get(address)?.requested ?? null;
  }

  snapshot() {
    return {
      here: this.here,
      cells: this.cells.slice(0, this.here),
      allocations: new Map(this.allocations),
    };
  }

  restore(snapshot) {
    this.here = snapshot.here;
    for (let i = 0; i < snapshot.cells.length; i += 1) {
      this.cells[i] = snapshot.cells[i];
    }
    this.allocations = new Map(snapshot.allocations);
  }

  reset() {
    this.cells.fill(0);
    this.here = this.heapStart;
    this.allocations.clear();
    this.freeList = [];
  }

  dump(address, length) {
    const rows = [];
    for (let offset = 0; offset < length; offset += 8) {
      const slice = [];
      for (let i = 0; i < 8 && offset + i < length; i += 1) {
        slice.push(this.cells[address + offset + i]);
      }
      rows.push({ address: address + offset, cells: slice });
    }
    return rows;
  }

  usedCells() {
    return this.here - this.heapStart;
  }

  freeCells() {
    return this.size - SCRATCH_SIZE - this.here;
  }
}

export function createMemory(cells) {
  return new PawMemory(cells);
}
