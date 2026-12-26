export const CCR = Object.freeze({ C: 1, V: 2, Z: 4, N: 8, X: 16 });
export const SIZE_BYTES = [1, 2, 4];
export const SIZE_MASKS = [0xff, 0xffff, 0xffffffff];
export const SIZE_SIGNS = [0x80, 0x8000, 0x80000000];
export function signExtend(value, size) {
  const bits = SIZE_BYTES[size] * 8;
  const masked = value & SIZE_MASKS[size];
  return masked & SIZE_SIGNS[size] ? masked - 2 ** bits : masked;
}
export function toSigned32(value) { return value | 0; }
export class FlatBus {
  constructor(size = 0x100000) {
    this.memory = new Uint8Array(size);
    this.size = size;
  }
  read8(address) { return this.memory[address % this.size]; }
  write8(address, value) { this.memory[address % this.size] = value & 0xff; }
  read16(address) { return (this.read8(address) << 8) | this.read8(address + 1); }
  write16(address, value) {
    this.write8(address, value >> 8);
    this.write8(address + 1, value);
  }
  read32(address) {
    return ((this.read16(address) << 16) | this.read16(address + 2)) >>> 0;
  }
  write32(address, value) {
    this.write16(address, value >>> 16);
    this.write16(address + 2, value);
  }
  load(address, bytes) { this.memory.set(bytes, address); }
}
export function ensureBusMethods(bus) {
  if (!bus.read16) bus.read16 = (a) => (bus.read8(a) << 8) | bus.read8(a + 1);
  if (!bus.write16) {
    bus.write16 = (a, v) => { bus.write8(a, v >> 8); bus.write8(a + 1, v); };
  }
  if (!bus.read32) bus.read32 = (a) => ((bus.read16(a) << 16) | bus.read16(a + 2)) >>> 0;
  if (!bus.write32) {
    bus.write32 = (a, v) => { bus.write16(a, v >>> 16); bus.write16(a + 2, v); };
  }
  return bus;
}
const CONDITIONS = [
  () => true, () => false,
  (cpu) => !cpu.flagC && !cpu.flagZ,
  (cpu) => cpu.flagC || cpu.flagZ,
  (cpu) => !cpu.flagC,
  (cpu) => cpu.flagC,
  (cpu) => !cpu.flagZ,
  (cpu) => cpu.flagZ,
  (cpu) => !cpu.flagV,
  (cpu) => cpu.flagV,
  (cpu) => !cpu.flagN,
  (cpu) => cpu.flagN,
  (cpu) => cpu.flagN === cpu.flagV,
  (cpu) => cpu.flagN !== cpu.flagV,
  (cpu) => !cpu.flagZ && cpu.flagN === cpu.flagV,
  (cpu) => cpu.flagZ || cpu.flagN !== cpu.flagV,
];
export const CONDITION_NAMES = [
  "T", "F", "HI", "LS", "CC", "CS", "NE", "EQ",
  "VC", "VS", "PL", "MI", "GE", "LT", "GT", "LE",
];
export class CPU68000 {
  constructor(bus) {
    this.bus = ensureBusMethods(bus);
    this.d = new Uint32Array(8);
    this.a = new Uint32Array(8);
    this.pc = 0;
    this.sr = 0x2700;
    this.usp = 0;
    this.ssp = 0;
    this.stopped = false;
    this.cycles = 0;
    this.instructionCount = 0;
    this.lastException = null;
    this.traceEnabled = false;
    this.traceLog = [];
    this.interruptLevel = 0;
    this.pendingInterrupt = 0;
  }
  get flagC() { return (this.sr & CCR.C) !== 0; }
  get flagV() { return (this.sr & CCR.V) !== 0; }
  get flagZ() { return (this.sr & CCR.Z) !== 0; }
  get flagN() { return (this.sr & CCR.N) !== 0; }
  get flagX() { return (this.sr & CCR.X) !== 0; }
  get supervisor() { return (this.sr & 0x2000) !== 0; }
  get interruptMask() { return (this.sr >> 8) & 7; }
  setFlag(bit, condition) {
    this.sr = condition ? this.sr | bit : this.sr & ~bit;
  }
  setFlags({ c, v, z, n, x }) {
    if (c !== undefined) this.setFlag(CCR.C, c);
    if (v !== undefined) this.setFlag(CCR.V, v);
    if (z !== undefined) this.setFlag(CCR.Z, z);
    if (n !== undefined) this.setFlag(CCR.N, n);
    if (x !== undefined) this.setFlag(CCR.X, x);
  }
  setNZ(value, size) {
    const masked = value & SIZE_MASKS[size];
    this.setFlag(CCR.N, (masked & SIZE_SIGNS[size]) !== 0);
    this.setFlag(CCR.Z, masked === 0);
    return masked;
  }
  setLogicFlags(value, size) {
    const masked = this.setNZ(value, size);
    this.setFlag(CCR.V, false);
    this.setFlag(CCR.C, false);
    return masked;
  }
  reset() {
    this.ssp = this.bus.read32(0) >>> 0;
    this.a[7] = this.ssp;
    this.pc = this.bus.read32(4) >>> 0;
    this.sr = 0x2700;
    this.stopped = false;
    this.pendingInterrupt = 0;
    this.lastException = null;
  }
  fetch16() {
    const value = this.bus.read16(this.pc) & 0xffff;
    this.pc = (this.pc + 2) >>> 0;
    return value;
  }
  fetch32() {
    const high = this.fetch16();
    const low = this.fetch16();
    return ((high << 16) | low) >>> 0;
  }
  readMemory(address, size) {
    address >>>= 0;
    if (size === 0) return this.bus.read8(address) & 0xff;
    if (size === 1) return this.bus.read16(address) & 0xffff;
    return this.bus.read32(address) >>> 0;
  }
  writeMemory(address, size, value) {
    address >>>= 0;
    if (size === 0) this.bus.write8(address, value & 0xff);
    else if (size === 1) this.bus.write16(address, value & 0xffff);
    else this.bus.write32(address, value >>> 0);
  }
  push16(value) {
    this.a[7] = (this.a[7] - 2) >>> 0;
    this.bus.write16(this.a[7], value & 0xffff);
  }
  push32(value) {
    this.a[7] = (this.a[7] - 4) >>> 0;
    this.bus.write32(this.a[7], value >>> 0);
  }
  pop16() {
    const value = this.bus.read16(this.a[7]) & 0xffff;
    this.a[7] = (this.a[7] + 2) >>> 0;
    return value;
  }
  pop32() {
    const value = this.bus.read32(this.a[7]) >>> 0;
    this.a[7] = (this.a[7] + 4) >>> 0;
    return value;
  }
  switchStackPointer(newSupervisor) {
    const wasSupervisor = this.supervisor;
    if (wasSupervisor === newSupervisor) return;
    if (wasSupervisor) {
      this.ssp = this.a[7];
      this.a[7] = this.usp;
    } else {
      this.usp = this.a[7];
      this.a[7] = this.ssp;
    }
  }
  setSR(value) {
    const newSupervisor = (value & 0x2000) !== 0;
    this.switchStackPointer(newSupervisor);
    this.sr = value & 0xffe0 | (value & 0x1f);
    this.sr &= 0xa71f;
    this.sr |= value & 0x2700;
  }
  exception(vector, returnPc = this.pc) {
    const oldSr = this.sr;
    this.switchStackPointer(true);
    this.sr |= 0x2000;
    this.sr &= ~0x8000;
    this.push32(returnPc);
    this.push16(oldSr);
    this.pc = this.bus.read32(vector * 4) >>> 0;
    this.stopped = false;
    this.lastException = vector;
    return 34;
  }
  raiseInterrupt(level) {
    if (level > 0 && level <= 7) this.pendingInterrupt = Math.max(this.pendingInterrupt, level);
  }
  serviceInterrupt() {
    const level = this.pendingInterrupt;
    if (level === 0) return 0;
    if (level !== 7 && level <= this.interruptMask) return 0;
    this.pendingInterrupt = 0;
    const vector = 24 + level;
    const cycles = this.exception(vector, this.pc);
    this.sr = (this.sr & ~0x0700) | (level << 8);
    return cycles;
  }
  decodeEA(mode, reg, size) {
    mode &= 7;
    reg &= 7;
    if (mode === 0) return { mode, reg, kind: "d" };
    if (mode === 1) return { mode, reg, kind: "a" };
    if (mode === 2) return { mode, reg, kind: "mem", address: this.a[reg] >>> 0 };
    if (mode === 3) {
      const address = this.a[reg] >>> 0;
      const step = size === 0 && reg === 7 ? 2 : SIZE_BYTES[size];
      this.a[reg] = (this.a[reg] + step) >>> 0;
      return { mode, reg, kind: "mem", address };
    }
    if (mode === 4) {
      const step = size === 0 && reg === 7 ? 2 : SIZE_BYTES[size];
      this.a[reg] = (this.a[reg] - step) >>> 0;
      return { mode, reg, kind: "mem", address: this.a[reg] >>> 0 };
    }
    if (mode === 5) {
      const displacement = signExtend(this.fetch16(), 1);
      return { mode, reg, kind: "mem", address: (this.a[reg] + displacement) >>> 0, displacement };
    }
    if (mode === 6) {
      const extension = this.fetch16();
      const indexReg = (extension >> 12) & 7;
      const indexIsAddress = (extension & 0x8000) !== 0;
      const longIndex = (extension & 0x0800) !== 0;
      let indexValue = indexIsAddress ? this.a[indexReg] : this.d[indexReg];
      if (!longIndex) indexValue = signExtend(indexValue & 0xffff, 1) >>> 0;
      const displacement = signExtend(extension & 0xff, 0);
      const scale = 1 << ((extension >> 9) & 3);
      const address = (this.a[reg] + displacement + indexValue * scale) >>> 0;
      return { mode, reg, kind: "mem", address, displacement, indexReg, indexIsAddress, scale };
    }
    if (reg === 0) {
      const address = signExtend(this.fetch16(), 1) >>> 0;
      return { mode, reg, kind: "mem", address };
    }
    if (reg === 1) {
      const address = this.fetch32();
      return { mode, reg, kind: "mem", address };
    }
    if (reg === 2) {
      const pcBefore = this.pc;
      const displacement = signExtend(this.fetch16(), 1);
      return { mode, reg, kind: "mem", address: (pcBefore + displacement) >>> 0, displacement };
    }
    if (reg === 3) {
      const pcBefore = this.pc;
      const extension = this.fetch16();
      const indexReg = (extension >> 12) & 7;
      const indexIsAddress = (extension & 0x8000) !== 0;
      const longIndex = (extension & 0x0800) !== 0;
      let indexValue = indexIsAddress ? this.a[indexReg] : this.d[indexReg];
      if (!longIndex) indexValue = signExtend(indexValue & 0xffff, 1) >>> 0;
      const displacement = signExtend(extension & 0xff, 0);
      const scale = 1 << ((extension >> 9) & 3);
      const address = (pcBefore + displacement + indexValue * scale) >>> 0;
      return { mode, reg, kind: "mem", address, displacement, indexReg, scale };
    }
    if (reg === 4) {
      let immediate;
      if (size === 0) immediate = this.fetch16() & 0xff;
      else if (size === 1) immediate = this.fetch16();
      else immediate = this.fetch32();
      return { mode, reg, kind: "imm", immediate: immediate >>> 0 };
    }
    return { mode, reg, kind: "invalid", address: 0 };
  }
  effectiveAddress(mode, reg) {
    const ea = this.decodeEA(mode, reg, 2);
    if (ea.kind === "mem") return ea.address;
    if (ea.kind === "a") return this.a[reg];
    if (ea.kind === "d") return this.d[reg];
    return ea.immediate ?? 0;
  }
  readEA(ea, size) {
    if (ea.kind === "d") return this.d[ea.reg] & SIZE_MASKS[size];
    if (ea.kind === "a") {
      if (size === 1) return signExtend(this.a[ea.reg] & 0xffff, 1) >>> 0;
      return this.a[ea.reg] & SIZE_MASKS[size];
    }
    if (ea.kind === "imm") return ea.immediate & SIZE_MASKS[size];
    return this.readMemory(ea.address, size);
  }
  writeEA(ea, size, value) {
    value &= SIZE_MASKS[size];
    if (ea.kind === "d") {
      const mask = SIZE_MASKS[size];
      this.d[ea.reg] = ((this.d[ea.reg] & ~mask) | value) >>> 0;
      return;
    }
    if (ea.kind === "a") {
      if (size === 1) this.a[ea.reg] = signExtend(value, 1) >>> 0;
      else this.a[ea.reg] = value >>> 0;
      return;
    }
    if (ea.kind === "mem") this.writeMemory(ea.address, size, value);
  }
  condition(index) { return CONDITIONS[index & 0x0f](this); }
  addValues(left, right, size, carry = 0, updateX = true) {
    const mask = SIZE_MASKS[size];
    const sign = SIZE_SIGNS[size];
    const a = (left & mask) >>> 0;
    const b = (right & mask) >>> 0;
    const resultFull = a + b + carry;
    const result = (resultFull & mask) >>> 0;
    const overflow = ((~(a ^ b) & (a ^ result)) & sign) !== 0;
    const carryOut = resultFull > mask;
    this.setNZ(result, size);
    this.setFlag(CCR.V, overflow);
    this.setFlag(CCR.C, carryOut);
    if (updateX) this.setFlag(CCR.X, carryOut);
    return result;
  }
  subValues(left, right, size, borrow = 0, updateX = true) {
    const mask = SIZE_MASKS[size];
    const sign = SIZE_SIGNS[size];
    const a = (left & mask) >>> 0;
    const b = (right & mask) >>> 0;
    const resultFull = a - b - borrow;
    const result = (resultFull & mask) >>> 0;
    const overflow = (((a ^ b) & (a ^ result)) & sign) !== 0;
    const borrowOut = resultFull < 0;
    this.setNZ(result, size);
    this.setFlag(CCR.V, overflow);
    this.setFlag(CCR.C, borrowOut);
    if (updateX) this.setFlag(CCR.X, borrowOut);
    return result;
  }
  compareValues(left, right, size) {
    const savedX = this.flagX;
    const result = this.subValues(left, right, size, 0, false);
    this.setFlag(CCR.X, savedX);
    return result;
  }
  step() {
    const interruptCycles = this.serviceInterrupt();
    if (interruptCycles) {
      this.cycles += interruptCycles;
      return interruptCycles;
    }
    if (this.stopped) {
      this.cycles += 4;
      return 4;
    }
    const instructionPc = this.pc;
    const opcode = this.fetch16();
    if (this.traceEnabled) {
      this.traceLog.push({ pc: instructionPc, opcode });
      if (this.traceLog.length > 10000) this.traceLog.shift();
    }
    const cycles = this.execute(opcode, instructionPc);
    this.cycles += cycles;
    this.instructionCount++;
    return cycles;
  }
  run(maxCycles) {
    let used = 0;
    while (used < maxCycles && !this.stopped) used += this.step();
    return used;
  }
  runInstructions(count) {
    let cycles = 0;
    for (let i = 0; i < count && !this.stopped; i++) cycles += this.step();
    return cycles;
  }
  execute(opcode, instructionPc) {
    const top = (opcode >> 12) & 0x0f;
    switch (top) {
      case 0x0: return this.executeGroup0(opcode, instructionPc);
      case 0x1: return this.executeMove(opcode, 0);
      case 0x2: return this.executeMove(opcode, 2);
      case 0x3: return this.executeMove(opcode, 1);
      case 0x4: return this.executeGroup4(opcode, instructionPc);
      case 0x5: return this.executeGroup5(opcode);
      case 0x6: return this.executeBranch(opcode);
      case 0x7: return this.executeMoveq(opcode);
      case 0x8: return this.executeOrDiv(opcode);
      case 0x9: return this.executeAddSub(opcode, false);
      case 0xa: return this.exception(10, instructionPc);
      case 0xb: return this.executeCmpEor(opcode);
      case 0xc: return this.executeAndMulExg(opcode);
      case 0xd: return this.executeAddSub(opcode, true);
      case 0xe: return this.executeShift(opcode);
      case 0xf: return this.exception(11, instructionPc);
      default: return this.exception(4, instructionPc);
    }
  }
  executeMove(opcode, size) {
    const destReg = (opcode >> 9) & 7;
    const destMode = (opcode >> 6) & 7;
    const sourceMode = (opcode >> 3) & 7;
    const sourceReg = opcode & 7;
    const source = this.decodeEA(sourceMode, sourceReg, size);
    const value = this.readEA(source, size);
    const dest = this.decodeEA(destMode, destReg, size);
    this.writeEA(dest, size, value);
    if (destMode !== 1) this.setLogicFlags(value, size);
    return size === 2 ? 12 : 8;
  }
  executeMoveq(opcode) {
    if (opcode & 0x0100) return this.exception(4, this.pc - 2);
    const reg = (opcode >> 9) & 7;
    const value = signExtend(opcode & 0xff, 0) >>> 0;
    this.d[reg] = value;
    this.setLogicFlags(value, 2);
    return 4;
  }
  executeBranch(opcode) {
    const condition = (opcode >> 8) & 0x0f;
    let displacement = opcode & 0xff;
    const basePc = this.pc;
    if (displacement === 0) displacement = signExtend(this.fetch16(), 1);
    else if (displacement === 0xff) displacement = signExtend(this.fetch32(), 2);
    else displacement = signExtend(displacement, 0);
    if (condition === 1) {
      this.push32(this.pc);
      this.pc = (basePc + displacement) >>> 0;
      return 18;
    }
    if (condition === 0 || this.condition(condition)) {
      this.pc = (basePc + displacement) >>> 0;
      return 10;
    }
    return 8;
  }
  executeGroup0(opcode, instructionPc) {
    if ((opcode & 0xff00) === 0x0c00 || (opcode & 0xff00) === 0x0000 ||
        (opcode & 0xff00) === 0x0200 || (opcode & 0xff00) === 0x0400 ||
        (opcode & 0xff00) === 0x0600 || (opcode & 0xff00) === 0x0a00) {
      const operation = (opcode >> 9) & 7;
      const size = (opcode >> 6) & 3;
      if (size === 3) {
        const eaMode = (opcode >> 3) & 7;
        if (eaMode !== 7 || (opcode & 7) !== 4) return this.exception(4, instructionPc);
        if (operation === 0) {
          const value = this.fetch16();
          this.setSR((this.sr & 0xff00) | ((this.sr | value) & 0xff));
          this.sr = (this.sr & ~0xff) | ((this.sr | value) & 0x1f);
          return 20;
        }
        if (operation === 1) {
          const value = this.fetch16();
          this.sr = (this.sr & ~0xff) | ((this.sr & value) & 0x1f);
          return 20;
        }
        if (operation === 5) {
          const value = this.fetch16();
          this.sr = (this.sr & ~0xff) | ((this.sr ^ value) & 0x1f);
          return 20;
        }
        return this.exception(4, instructionPc);
      }
      const immediateEa = this.decodeEA(7, 4, size);
      const immediate = immediateEa.immediate;
      const dest = this.decodeEA((opcode >> 3) & 7, opcode & 7, size);
      const current = this.readEA(dest, size);
      let result;
      if (operation === 0) result = current | immediate;
      else if (operation === 1) result = current & immediate;
      else if (operation === 2) result = this.subValues(current, immediate, size);
      else if (operation === 3) result = this.addValues(current, immediate, size);
      else if (operation === 5) result = current ^ immediate;
      else if (operation === 6) {
        this.compareValues(current, immediate, size);
        return 12;
      } else return this.exception(4, instructionPc);
      if (operation === 0 || operation === 1 || operation === 5) {
        this.setLogicFlags(result, size);
      }
      this.writeEA(dest, size, result);
      return 12;
    }
    if ((opcode & 0xf138) === 0x0108) {
      const reg = (opcode >> 9) & 7;
      const eaReg = opcode & 7;
      const longWord = (opcode & 0x0040) !== 0;
      const toMemory = (opcode & 0x0080) !== 0;
      const displacement = signExtend(this.fetch16(), 1);
      const address = (this.a[eaReg] + displacement) >>> 0;
      if (toMemory) {
        if (longWord) {
          const value = this.d[reg];
          this.bus.write8(address, value >>> 24);
          this.bus.write8(address + 2, value >>> 16);
          this.bus.write8(address + 4, value >>> 8);
          this.bus.write8(address + 6, value);
        } else {
          const value = this.d[reg] & 0xffff;
          this.bus.write8(address, value >>> 8);
          this.bus.write8(address + 2, value);
        }
      } else if (longWord) {
        let value = 0;
        for (let i = 0; i < 4; i++) {
          value = ((value << 8) | this.bus.read8(address + i * 2)) >>> 0;
        }
        this.d[reg] = value;
      } else {
        const value = (this.bus.read8(address) << 8) | this.bus.read8(address + 2);
        this.d[reg] = (this.d[reg] & 0xffff0000) | value;
      }
      return 16;
    }
    if ((opcode & 0xff00) === 0x0800) {
      return this.executeBitOperation(opcode, true);
    }
    if ((opcode & 0x0100) !== 0) {
      return this.executeBitOperation(opcode, false);
    }
    return this.exception(4, instructionPc);
  }
  executeBitOperation(opcode, staticBit) {
    const type = (opcode >> 6) & 3;
    let bitNumber;
    if (staticBit) {
      bitNumber = this.fetch16() & 0xff;
    } else {
      bitNumber = this.d[(opcode >> 9) & 7] & 0xff;
    }
    const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, eaSizeForBit(opcode));
    const size = ea.kind === "d" ? 2 : 0;
    const modulo = size === 2 ? 32 : 8;
    const bit = bitNumber % modulo;
    const value = this.readEA(ea, size);
    const wasSet = (value & (1 << bit)) !== 0;
    this.setFlag(CCR.Z, !wasSet);
    if (type === 0) return 8;
    let result = value;
    if (type === 1) result = value ^ (1 << bit);
    else if (type === 2) result = value & ~(1 << bit);
    else result = value | (1 << bit);
    this.writeEA(ea, size, result >>> 0);
    return 12;
  }
  executeGroup4(opcode, instructionPc) {
    if (opcode === 0x4afc) return this.exception(4, instructionPc);
    if (opcode === 0x4e71) return 4;
    if (opcode === 0x4e70) return 132;
    if (opcode === 0x4e72) {
      const value = this.fetch16();
      if (!this.supervisor) return this.exception(8, instructionPc);
      this.setSR(value);
      this.stopped = true;
      return 4;
    }
    if (opcode === 0x4e73) {
      if (!this.supervisor) return this.exception(8, instructionPc);
      const sr = this.pop16();
      const pc = this.pop32();
      this.setSR(sr);
      this.pc = pc;
      return 20;
    }
    if (opcode === 0x4e75) {
      this.pc = this.pop32();
      return 16;
    }
    if (opcode === 0x4e77) {
      const sr = this.pop16();
      this.pc = this.pop32();
      this.sr = (this.sr & ~0x1f) | (sr & 0x1f);
      return 20;
    }
    if ((opcode & 0xfff0) === 0x4e40) {
      return this.exception(32 + (opcode & 0x0f), this.pc);
    }
    if ((opcode & 0xfff8) === 0x4e50) {
      const reg = opcode & 7;
      const displacement = signExtend(this.fetch16(), 1);
      this.push32(this.a[reg]);
      this.a[reg] = this.a[7];
      this.a[7] = (this.a[7] + displacement) >>> 0;
      return 16;
    }
    if ((opcode & 0xfff8) === 0x4e58) {
      const reg = opcode & 7;
      this.a[7] = this.a[reg];
      this.a[reg] = this.pop32();
      return 12;
    }
    if ((opcode & 0xfff8) === 0x4e60) {
      if (!this.supervisor) return this.exception(8, instructionPc);
      this.usp = this.a[opcode & 7];
      return 4;
    }
    if ((opcode & 0xfff8) === 0x4e68) {
      if (!this.supervisor) return this.exception(8, instructionPc);
      this.a[opcode & 7] = this.usp;
      return 4;
    }
    if ((opcode & 0xfff8) === 0x4840) {
      const reg = opcode & 7;
      const value = this.d[reg];
      this.d[reg] = ((value << 16) | (value >>> 16)) >>> 0;
      this.setLogicFlags(this.d[reg], 2);
      return 4;
    }
    if ((opcode & 0xfff8) === 0x4880) {
      const reg = opcode & 7;
      this.d[reg] = signExtend(this.d[reg] & 0xff, 0) >>> 0;
      this.setLogicFlags(this.d[reg] & 0xffff, 1);
      return 4;
    }
    if ((opcode & 0xfff8) === 0x48c0) {
      const reg = opcode & 7;
      this.d[reg] = signExtend(this.d[reg] & 0xffff, 1) >>> 0;
      this.setLogicFlags(this.d[reg], 2);
      return 4;
    }
    if ((opcode & 0xffc0) === 0x40c0) {
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, 1);
      this.writeEA(ea, 1, this.sr);
      return 8;
    }
    if ((opcode & 0xffc0) === 0x44c0) {
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, 1);
      const value = this.readEA(ea, 1);
      this.sr = (this.sr & ~0x1f) | (value & 0x1f);
      return 12;
    }
    if ((opcode & 0xffc0) === 0x46c0) {
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, 1);
      const value = this.readEA(ea, 1);
      if (!this.supervisor) return this.exception(8, instructionPc);
      this.setSR(value);
      return 12;
    }
    if ((opcode & 0xf1c0) === 0x41c0) {
      const reg = (opcode >> 9) & 7;
      this.a[reg] = this.effectiveAddress((opcode >> 3) & 7, opcode & 7);
      return 8;
    }
    if ((opcode & 0xf1c0) === 0x4180) {
      const reg = (opcode >> 9) & 7;
      const size = (opcode & 0x0040) ? 2 : 1;
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, size);
      const value = this.readEA(ea, size);
      const signed = signExtend(value, size);
      const dn = signExtend(this.d[reg] & 0xffff, 1);
      if (dn < 0 || dn > signed) {
        return this.exception(6, this.pc);
      }
      return 10;
    }
    if ((opcode & 0xffc0) === 0x4840) {
      const address = this.effectiveAddress((opcode >> 3) & 7, opcode & 7);
      this.push32(address);
      return 12;
    }
    if ((opcode & 0xffc0) === 0x4ac0) {
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, 0);
      const value = this.readEA(ea, 0);
      this.setLogicFlags(value, 0);
      this.writeEA(ea, 0, value | 0x80);
      return 14;
    }
    if ((opcode & 0xfb80) === 0x4880) {
      return this.executeMovem(opcode);
    }
    if ((opcode & 0xffc0) === 0x4e80) {
      const address = this.effectiveAddress((opcode >> 3) & 7, opcode & 7);
      this.push32(this.pc);
      this.pc = address;
      return 16;
    }
    if ((opcode & 0xffc0) === 0x4ec0) {
      this.pc = this.effectiveAddress((opcode >> 3) & 7, opcode & 7);
      return 8;
    }
    const unary = (opcode >> 8) & 0x0f;
    const size = (opcode >> 6) & 3;
    if (size !== 3 && [0, 2, 4, 6, 8, 10].includes(unary)) {
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, size);
      const value = this.readEA(ea, size);
      let result;
      if (unary === 2) {
        result = 0;
        this.setLogicFlags(0, size);
      } else if (unary === 0) {
        const borrow = this.flagX ? 1 : 0;
        const savedZ = this.flagZ;
        result = this.subValues(0, value, size, borrow);
        if (result === 0 && savedZ) this.setFlag(CCR.Z, true);
        else if (result === 0) this.setFlag(CCR.Z, false);
      } else if (unary === 4) {
        result = this.subValues(0, value, size, 0);
      } else if (unary === 6) {
        result = (~value) & SIZE_MASKS[size];
        this.setLogicFlags(result, size);
      } else if (unary === 10) {
        this.setLogicFlags(value, size);
        return 8;
      } else {
        return this.exception(4, instructionPc);
      }
      this.writeEA(ea, size, result);
      return 8;
    }
    if (opcode === 0x4afc) return this.exception(4, instructionPc);
    return this.exception(4, instructionPc);
  }
  executeMovem(opcode) {
    const toMemory = (opcode & 0x0400) === 0;
    const longWord = (opcode & 0x0040) !== 0;
    const size = longWord ? 2 : 1;
    const mode = (opcode >> 3) & 7;
    const reg = opcode & 7;
    const mask = this.fetch16();
    const bytes = SIZE_BYTES[size];
    if (toMemory && mode === 4) {
      let address = this.a[reg];
      const order = [];
      for (let i = 0; i < 16; i++) if (mask & (1 << i)) order.push(i);
      for (const bit of order) {
        address = (address - bytes) >>> 0;
        const registerIndex = 15 - bit;
        const value = registerIndex < 8 ? this.d[registerIndex] : this.a[registerIndex - 8];
        this.writeMemory(address, size, value);
      }
      this.a[reg] = address;
      return 8 + order.length * 8;
    }
    const ea = this.decodeEA(mode, reg, size);
    let address = ea.address ?? 0;
    let count = 0;
    for (let i = 0; i < 16; i++) {
      if (!(mask & (1 << i))) continue;
      count++;
      if (toMemory) {
        const value = i < 8 ? this.d[i] : this.a[i - 8];
        this.writeMemory(address, size, value);
      } else {
        const value = this.readMemory(address, size);
        if (i < 8) {
          this.d[i] = longWord ? value >>> 0 : signExtend(value, 1) >>> 0;
        } else if (!(mode === 3 && i - 8 === reg)) {
          this.a[i - 8] = longWord ? value >>> 0 : signExtend(value, 1) >>> 0;
        }
      }
      address = (address + bytes) >>> 0;
    }
    if (!toMemory && mode === 3) this.a[reg] = address;
    return 12 + count * 8;
  }
  executeGroup5(opcode) {
    const data = (opcode >> 9) & 7;
    const size = (opcode >> 6) & 3;
    if (size === 3) {
      const condition = (opcode >> 8) & 0x0f;
      const mode = (opcode >> 3) & 7;
      const reg = opcode & 7;
      if (mode === 1) {
        const displacement = signExtend(this.fetch16(), 1);
        if (!this.condition(condition)) {
          this.d[reg] = (this.d[reg] & 0xffff0000) | (((this.d[reg] & 0xffff) - 1) & 0xffff);
          if ((this.d[reg] & 0xffff) !== 0xffff) {
            this.pc = (this.pc - 2 + displacement) >>> 0;
            return 10;
          }
        }
        return 12;
      }
      const ea = this.decodeEA(mode, reg, 0);
      this.writeEA(ea, 0, this.condition(condition) ? 0xff : 0x00);
      return 8;
    }
    const subtract = (opcode & 0x0100) !== 0;
    const amount = data === 0 ? 8 : data;
    const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, size);
    const value = this.readEA(ea, size);
    if (ea.kind === "a") {
      this.a[ea.reg] = (subtract ? this.a[ea.reg] - amount : this.a[ea.reg] + amount) >>> 0;
      return 8;
    }
    const result = subtract
      ? this.subValues(value, amount, size)
      : this.addValues(value, amount, size);
    this.writeEA(ea, size, result);
    return 8;
  }
  executeOrDiv(opcode) {
    const reg = (opcode >> 9) & 7;
    const opmode = (opcode >> 6) & 7;
    if ((opcode & 0xf1f0) === 0x8100) {
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, 0);
      const source = this.readEA(ea, 0);
      const dest = this.d[reg] & 0xff;
      const low = (dest & 0x0f) + (source & 0x0f);
      const high = (dest >> 4) + (source >> 4) + (low > 9 ? 1 : 0);
      let result = ((high % 10) << 4) | (low % 10);
      const carry = high > 9;
      if (this.flagX) {
        const withCarryLow = (result & 0x0f) + 1;
        result = (result & 0xf0) | (withCarryLow % 10);
        if (withCarryLow > 9) result += 0x10;
      }
      this.d[reg] = (this.d[reg] & 0xffffff00) | (result & 0xff);
      this.setFlag(CCR.C, carry);
      this.setFlag(CCR.X, carry);
      if ((result & 0xff) !== 0) this.setFlag(CCR.Z, false);
      this.setFlag(CCR.N, (result & 0x80) !== 0);
      this.setFlag(CCR.V, false);
      return 6;
    }
    if (opmode === 3 || opmode === 7) {
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, 1);
      const divisorRaw = this.readEA(ea, 1);
      if (opmode === 3) {
        const divisor = divisorRaw & 0xffff;
        if (divisor === 0) return this.exception(5, this.pc);
        const quotient = Math.floor((this.d[reg] >>> 0) / divisor);
        const remainder = (this.d[reg] >>> 0) % divisor;
        if (quotient > 0xffff) {
          this.setFlag(CCR.V, true);
          this.setFlag(CCR.C, false);
          return 90;
        }
        this.d[reg] = ((remainder << 16) | quotient) >>> 0;
        this.setLogicFlags(quotient, 1);
        return 90;
      }
      const divisor = signExtend(divisorRaw, 1);
      if (divisor === 0) return this.exception(5, this.pc);
      const dividend = toSigned32(this.d[reg]);
      const quotient = Math.trunc(dividend / divisor);
      const remainder = dividend - quotient * divisor;
      if (quotient > 32767 || quotient < -32768) {
        this.setFlag(CCR.V, true);
        this.setFlag(CCR.C, false);
        return 110;
      }
      this.d[reg] = (((remainder & 0xffff) << 16) | (quotient & 0xffff)) >>> 0;
      this.setLogicFlags(quotient & 0xffff, 1);
      return 110;
    }
    const size = opmode & 3;
    if (size === 3) return this.exception(4, this.pc - 2);
    const toMemory = opmode >= 4;
    const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, size);
    const eaValue = this.readEA(ea, size);
    const regValue = this.d[reg] & SIZE_MASKS[size];
    const result = (eaValue | regValue) & SIZE_MASKS[size];
    this.setLogicFlags(result, size);
    if (toMemory) this.writeEA(ea, size, result);
    else {
      const mask = SIZE_MASKS[size];
      this.d[reg] = ((this.d[reg] & ~mask) | result) >>> 0;
    }
    return 8;
  }
  executeAddSub(opcode, isAdd) {
    const reg = (opcode >> 9) & 7;
    const opmode = (opcode >> 6) & 7;
    if ((opcode & 0xf130) === 0x9100 || (opcode & 0xf130) === 0xd100) {
      const size = (opcode >> 6) & 3;
      if (size === 3) return this.exception(4, this.pc - 2);
      const registerMode = (opcode & 0x0008) === 0;
      const sourceReg = opcode & 7;
      let source;
      let destValue;
      let destEa = null;
      if (registerMode) {
        source = this.d[sourceReg] & SIZE_MASKS[size];
        destValue = this.d[reg] & SIZE_MASKS[size];
      } else {
        const sourceEa = this.decodeEA(4, sourceReg, size);
        source = this.readEA(sourceEa, size);
        destEa = this.decodeEA(4, reg, size);
        destValue = this.readEA(destEa, size);
      }
      const carry = this.flagX ? 1 : 0;
      const savedZ = this.flagZ;
      const result = isAdd
        ? this.addValues(destValue, source, size, carry)
        : this.subValues(destValue, source, size, carry);
      if (result === 0 && !savedZ) this.setFlag(CCR.Z, false);
      if (registerMode) {
        const mask = SIZE_MASKS[size];
        this.d[reg] = ((this.d[reg] & ~mask) | result) >>> 0;
      } else {
        this.writeEA(destEa, size, result);
      }
      return 8;
    }
    if (opmode === 3 || opmode === 7) {
      const size = opmode === 3 ? 1 : 2;
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, size);
      const value = signExtend(this.readEA(ea, size), size);
      this.a[reg] = (isAdd ? this.a[reg] + value : this.a[reg] - value) >>> 0;
      return 8;
    }
    const size = opmode & 3;
    const toMemory = opmode >= 4;
    const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, size);
    const eaValue = this.readEA(ea, size);
    const regValue = this.d[reg] & SIZE_MASKS[size];
    let result;
    if (toMemory) {
      result = isAdd
        ? this.addValues(eaValue, regValue, size)
        : this.subValues(eaValue, regValue, size);
      this.writeEA(ea, size, result);
    } else {
      result = isAdd
        ? this.addValues(regValue, eaValue, size)
        : this.subValues(regValue, eaValue, size);
      const mask = SIZE_MASKS[size];
      this.d[reg] = ((this.d[reg] & ~mask) | result) >>> 0;
    }
    return 8;
  }
  executeCmpEor(opcode) {
    const reg = (opcode >> 9) & 7;
    const opmode = (opcode >> 6) & 7;
    if (opmode === 3 || opmode === 7) {
      const size = opmode === 3 ? 1 : 2;
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, size);
      const value = signExtend(this.readEA(ea, size), size) >>> 0;
      this.compareValues(this.a[reg], value, 2);
      return 8;
    }
    const size = opmode & 3;
    if (opmode >= 4) {
      if ((opcode & 0xf138) === 0xb108) {
        const sourceEa = this.decodeEA(3, opcode & 7, size);
        const source = this.readEA(sourceEa, size);
        const destEa = this.decodeEA(3, reg, size);
        const dest = this.readEA(destEa, size);
        this.compareValues(dest, source, size);
        return 12;
      }
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, size);
      const value = this.readEA(ea, size);
      const result = (value ^ (this.d[reg] & SIZE_MASKS[size])) & SIZE_MASKS[size];
      this.setLogicFlags(result, size);
      this.writeEA(ea, size, result);
      return 8;
    }
    const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, size);
    const value = this.readEA(ea, size);
    this.compareValues(this.d[reg] & SIZE_MASKS[size], value, size);
    return 8;
  }
  executeAndMulExg(opcode) {
    const reg = (opcode >> 9) & 7;
    const opmode = (opcode >> 6) & 7;
    if ((opcode & 0xf1f8) === 0xc140 || (opcode & 0xf1f8) === 0xc148 ||
        (opcode & 0xf1f8) === 0xc188) {
      const other = opcode & 7;
      const type = (opcode >> 3) & 0x1f;
      if (type === 0x08) {
        const temp = this.d[reg];
        this.d[reg] = this.d[other];
        this.d[other] = temp;
      } else if (type === 0x09) {
        const temp = this.a[reg];
        this.a[reg] = this.a[other];
        this.a[other] = temp;
      } else {
        const temp = this.d[reg];
        this.d[reg] = this.a[other];
        this.a[other] = temp;
      }
      return 6;
    }
    if ((opcode & 0xf1f0) === 0xc100) {
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, 0);
      const source = this.readEA(ea, 0);
      const dest = this.d[reg] & 0xff;
      const low = (dest & 0x0f) + (source & 0x0f) + (this.flagX ? 1 : 0);
      const high = (dest >> 4) + (source >> 4) + (low > 9 ? 1 : 0);
      const result = ((high % 10) << 4) | (low % 10);
      const carry = high > 9;
      this.d[reg] = (this.d[reg] & 0xffffff00) | result;
      this.setFlag(CCR.C, carry);
      this.setFlag(CCR.X, carry);
      if (result !== 0) this.setFlag(CCR.Z, false);
      this.setFlag(CCR.N, (result & 0x80) !== 0);
      this.setFlag(CCR.V, false);
      return 6;
    }
    if (opmode === 3 || opmode === 7) {
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, 1);
      const operand = this.readEA(ea, 1) & 0xffff;
      let result;
      if (opmode === 3) {
        result = ((this.d[reg] & 0xffff) * operand) >>> 0;
      } else {
        result = (signExtend(this.d[reg] & 0xffff, 1) * signExtend(operand, 1)) >>> 0;
      }
      this.d[reg] = result;
      this.setLogicFlags(result, 2);
      return 70;
    }
    const size = opmode & 3;
    if (size === 3) return this.exception(4, this.pc - 2);
    const toMemory = opmode >= 4;
    const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, size);
    const eaValue = this.readEA(ea, size);
    const regValue = this.d[reg] & SIZE_MASKS[size];
    const result = (eaValue & regValue) & SIZE_MASKS[size];
    this.setLogicFlags(result, size);
    if (toMemory) this.writeEA(ea, size, result);
    else {
      const mask = SIZE_MASKS[size];
      this.d[reg] = ((this.d[reg] & ~mask) | result) >>> 0;
    }
    return 8;
  }
  shiftValue(value, size, type, direction, count) {
    const mask = SIZE_MASKS[size];
    const bits = SIZE_BYTES[size] * 8;
    let result = value & mask;
    let carry = false;
    let overflow = false;
    if (count === 0) {
      this.setNZ(result, size);
      this.setFlag(CCR.V, false);
      this.setFlag(CCR.C, false);
      return result;
    }
    for (let i = 0; i < count; i++) {
      if (direction === 1) {
        const newCarry = (result & SIZE_SIGNS[size]) !== 0;
        if (type === 0 && newCarry !== ((result & SIZE_SIGNS[size]) !== 0)) overflow = true;
        if (type === 0 && ((result & SIZE_SIGNS[size]) !== 0) !==
            ((result & (SIZE_SIGNS[size] >> 1)) !== 0)) overflow = true;
        carry = newCarry;
        if (type === 3) {
          result = ((result << 1) | (carry ? 1 : 0)) & mask;
        } else if (type === 2) {
          result = ((result << 1) | (this.flagX && i === 0 ? 1 : carry ? 1 : 0)) & mask;
          if (i > 0) result = ((result & ~1) | (carry ? 1 : 0)) & mask;
        } else {
          result = (result << 1) & mask;
        }
      } else {
        const newCarry = (result & 1) !== 0;
        carry = newCarry;
        if (type === 0) {
          result = ((result >> 1) | (result & SIZE_SIGNS[size])) & mask;
        } else if (type === 3) {
          result = ((result >> 1) | (carry ? SIZE_SIGNS[size] : 0)) & mask;
        } else if (type === 2) {
          const xIn = i === 0 && this.flagX ? SIZE_SIGNS[size] : 0;
          result = ((result >> 1) | xIn) & mask;
        } else {
          result = (result >> 1) & mask;
        }
      }
      void bits;
    }
    this.setNZ(result, size);
    this.setFlag(CCR.V, type === 0 && direction === 1 ? overflow : false);
    this.setFlag(CCR.C, carry);
    if (type !== 3) this.setFlag(CCR.X, carry);
    return result;
  }
  executeShift(opcode) {
    const direction = (opcode >> 8) & 1;
    const size = (opcode >> 6) & 3;
    if (size === 3) {
      const type = (opcode >> 9) & 3;
      const ea = this.decodeEA((opcode >> 3) & 7, opcode & 7, 1);
      const value = this.readEA(ea, 1);
      const result = this.shiftValue(value, 1, type, direction, 1);
      this.writeEA(ea, 1, result);
      return 8;
    }
    const type = (opcode >> 3) & 3;
    const countField = (opcode >> 9) & 7;
    const countInRegister = (opcode & 0x0020) !== 0;
    const count = countInRegister ? this.d[countField] % 64 : (countField === 0 ? 8 : countField);
    const reg = opcode & 7;
    const value = this.d[reg] & SIZE_MASKS[size];
    const result = this.shiftValue(value, size, type, direction, count);
    const mask = SIZE_MASKS[size];
    this.d[reg] = ((this.d[reg] & ~mask) | result) >>> 0;
    return 6 + count * 2;
  }
  serialize() {
    return {
      d: Array.from(this.d),
      a: Array.from(this.a),
      pc: this.pc,
      sr: this.sr,
      usp: this.usp,
      ssp: this.ssp,
      stopped: this.stopped,
      cycles: this.cycles,
      instructionCount: this.instructionCount,
      pendingInterrupt: this.pendingInterrupt,
    };
  }
  deserialize(state) {
    this.d.set(state.d);
    this.a.set(state.a);
    this.pc = state.pc >>> 0;
    this.sr = state.sr & 0xffff;
    this.usp = state.usp >>> 0;
    this.ssp = state.ssp >>> 0;
    this.stopped = Boolean(state.stopped);
    this.cycles = state.cycles;
    this.instructionCount = state.instructionCount;
    this.pendingInterrupt = state.pendingInterrupt;
  }
}
function eaSizeForBit(opcode) {
  return ((opcode >> 3) & 7) === 0 ? 2 : 0;
}
export function conditionName(index) { return CONDITION_NAMES[index & 0x0f]; }
