// PawPocket PP-8 CPU: 8-bit registers with 16-bit pairs, shadow register
// set, full primary + EXT + EXT2 opcode execution, interrupts, HALT/STOP.

import { FLAG, INTERRUPT_VECTORS, RESET_PC, RESET_SP } from './constants.mjs';
import {
  EXT2_OPS,
  EXT_PREFIX,
  EXT2_PREFIX,
  OPCODE_TABLE,
  conditionMet,
} from './opcodes.mjs';
import { sign8 } from './util.mjs';

export class CpuError extends Error {
  constructor(message, pc, opcode) {
    super(message);
    this.name = 'CpuError';
    this.pc = pc;
    this.opcode = opcode;
  }
}

export class Cpu {
  constructor(bus) {
    this.bus = bus;
    this.reset();
  }

  reset(entry = RESET_PC) {
    this.a = 0x01;
    this.f = FLAG.Z | FLAG.H | FLAG.C;
    this.b = 0x00;
    this.c = 0x13;
    this.d = 0x00;
    this.e = 0xd8;
    this.h = 0x01;
    this.l = 0x4d;
    this.shadow = { a: 0, f: 0, b: 0, c: 0, d: 0, e: 0, h: 0, l: 0 };
    this.sp = RESET_SP;
    this.pc = entry & 0xffff;
    this.ime = false;
    this.imeDelay = 0;
    this.halted = false;
    this.stopped = false;
    this.cycles = 0;
    this.instructions = 0;
    this.lastTrap = null;
    this.breakRequested = false;
    this.interruptVectorBase = 0;
  }

  get af() { return (this.a << 8) | (this.f & 0xf0); }
  set af(value) {
    this.a = (value >> 8) & 0xff;
    this.f = value & 0xf0;
  }

  get bc() { return (this.b << 8) | this.c; }
  set bc(value) {
    this.b = (value >> 8) & 0xff;
    this.c = value & 0xff;
  }

  get de() { return (this.d << 8) | this.e; }
  set de(value) {
    this.d = (value >> 8) & 0xff;
    this.e = value & 0xff;
  }

  get hl() { return (this.h << 8) | this.l; }
  set hl(value) {
    this.h = (value >> 8) & 0xff;
    this.l = value & 0xff;
  }

  get zeroFlag() { return (this.f & FLAG.Z) !== 0; }
  get subtractFlag() { return (this.f & FLAG.N) !== 0; }
  get halfCarryFlag() { return (this.f & FLAG.H) !== 0; }
  get carryFlag() { return (this.f & FLAG.C) !== 0; }

  setFlags({ z, n, h, c }) {
    let f = this.f;
    if (z !== undefined) f = z ? f | FLAG.Z : f & ~FLAG.Z;
    if (n !== undefined) f = n ? f | FLAG.N : f & ~FLAG.N;
    if (h !== undefined) f = h ? f | FLAG.H : f & ~FLAG.H;
    if (c !== undefined) f = c ? f | FLAG.C : f & ~FLAG.C;
    this.f = f & 0xf0;
  }

  getRegister(index) {
    switch (index) {
      case 0: return this.a;
      case 1: return this.b;
      case 2: return this.c;
      case 3: return this.d;
      case 4: return this.e;
      case 5: return this.h;
      case 6: return this.l;
      case 7: return this.bus.read(this.hl);
      default: throw new RangeError(`bad register ${index}`);
    }
  }

  setRegister(index, value) {
    value &= 0xff;
    switch (index) {
      case 0: this.a = value; break;
      case 1: this.b = value; break;
      case 2: this.c = value; break;
      case 3: this.d = value; break;
      case 4: this.e = value; break;
      case 5: this.h = value; break;
      case 6: this.l = value; break;
      case 7: this.bus.write(this.hl, value); break;
      default: throw new RangeError(`bad register ${index}`);
    }
  }

  getPair(index) {
    switch (index) {
      case 0: return this.bc;
      case 1: return this.de;
      case 2: return this.hl;
      case 3: return this.sp;
      default: throw new RangeError(`bad pair ${index}`);
    }
  }

  setPair(index, value) {
    value &= 0xffff;
    switch (index) {
      case 0: this.bc = value; break;
      case 1: this.de = value; break;
      case 2: this.hl = value; break;
      case 3: this.sp = value; break;
      default: throw new RangeError(`bad pair ${index}`);
    }
  }

  getStackPair(index) {
    return index === 3 ? this.af : this.getPair(index);
  }

  setStackPair(index, value) {
    if (index === 3) this.af = value;
    else this.setPair(index, value);
  }

  fetchByte() {
    const value = this.bus.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return value;
  }

  fetchWord() {
    const low = this.fetchByte();
    const high = this.fetchByte();
    return low | (high << 8);
  }

  pushWord(value) {
    this.sp = (this.sp - 1) & 0xffff;
    this.bus.write(this.sp, (value >> 8) & 0xff);
    this.sp = (this.sp - 1) & 0xffff;
    this.bus.write(this.sp, value & 0xff);
  }

  popWord() {
    const low = this.bus.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    const high = this.bus.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return low | (high << 8);
  }

  alu(operation, operand) {
    const a = this.a;
    let result;
    switch (operation) {
      case 0: { // add
        const sum = a + operand;
        result = sum & 0xff;
        this.setFlags({
          z: result === 0,
          n: false,
          h: ((a & 0x0f) + (operand & 0x0f)) > 0x0f,
          c: sum > 0xff,
        });
        this.a = result;
        break;
      }
      case 1: { // sub
        result = (a - operand) & 0xff;
        this.setFlags({
          z: result === 0,
          n: true,
          h: (a & 0x0f) < (operand & 0x0f),
          c: a < operand,
        });
        this.a = result;
        break;
      }
      case 2: // and
        result = a & operand;
        this.setFlags({ z: result === 0, n: false, h: true, c: false });
        this.a = result;
        break;
      case 3: // or
        result = a | operand;
        this.setFlags({ z: result === 0, n: false, h: false, c: false });
        this.a = result;
        break;
      case 4: // xor
        result = a ^ operand;
        this.setFlags({ z: result === 0, n: false, h: false, c: false });
        this.a = result;
        break;
      case 5: { // cp
        result = (a - operand) & 0xff;
        this.setFlags({
          z: result === 0,
          n: true,
          h: (a & 0x0f) < (operand & 0x0f),
          c: a < operand,
        });
        break;
      }
      case 6: { // adc
        const carry = this.carryFlag ? 1 : 0;
        const sum = a + operand + carry;
        result = sum & 0xff;
        this.setFlags({
          z: result === 0,
          n: false,
          h: ((a & 0x0f) + (operand & 0x0f) + carry) > 0x0f,
          c: sum > 0xff,
        });
        this.a = result;
        break;
      }
      case 7: { // sbc
        const carry = this.carryFlag ? 1 : 0;
        const diff = a - operand - carry;
        result = diff & 0xff;
        this.setFlags({
          z: result === 0,
          n: true,
          h: (a & 0x0f) < ((operand & 0x0f) + carry),
          c: diff < 0,
        });
        this.a = result;
        break;
      }
      default:
        throw new RangeError(`bad ALU operation ${operation}`);
    }
    return result;
  }

  increment8(value) {
    const result = (value + 1) & 0xff;
    this.setFlags({
      z: result === 0,
      n: false,
      h: (value & 0x0f) === 0x0f,
    });
    return result;
  }

  decrement8(value) {
    const result = (value - 1) & 0xff;
    this.setFlags({
      z: result === 0,
      n: true,
      h: (value & 0x0f) === 0x00,
    });
    return result;
  }

  addHl(value) {
    const hl = this.hl;
    const sum = hl + value;
    this.setFlags({
      n: false,
      h: ((hl & 0x0fff) + (value & 0x0fff)) > 0x0fff,
      c: sum > 0xffff,
    });
    this.hl = sum & 0xffff;
  }

  addSpRelative(offset) {
    const sp = this.sp;
    const result = (sp + offset) & 0xffff;
    const unsignedOffset = offset & 0xff;
    this.setFlags({
      z: false,
      n: false,
      h: ((sp & 0x0f) + (unsignedOffset & 0x0f)) > 0x0f,
      c: ((sp & 0xff) + unsignedOffset) > 0xff,
    });
    return result;
  }

  rotateAccumulator(kind) {
    const a = this.a;
    let result;
    let carry;
    if (kind === 'rol-a') {
      carry = (a >> 7) & 1;
      result = ((a << 1) | carry) & 0xff;
    } else if (kind === 'ror-a') {
      carry = a & 1;
      result = ((a >> 1) | (carry << 7)) & 0xff;
    } else if (kind === 'rl-a') {
      carry = (a >> 7) & 1;
      result = ((a << 1) | (this.carryFlag ? 1 : 0)) & 0xff;
    } else {
      carry = a & 1;
      result = ((a >> 1) | (this.carryFlag ? 0x80 : 0)) & 0xff;
    }
    this.a = result;
    this.setFlags({ z: false, n: false, h: false, c: carry !== 0 });
  }

  decimalAdjust() {
    let a = this.a;
    let carry = this.carryFlag;
    if (!this.subtractFlag) {
      if (carry || a > 0x99) {
        a += 0x60;
        carry = true;
      }
      if (this.halfCarryFlag || (a & 0x0f) > 0x09) {
        a += 0x06;
      }
    } else {
      if (carry) a -= 0x60;
      if (this.halfCarryFlag) a -= 0x06;
    }
    this.a = a & 0xff;
    this.setFlags({ z: this.a === 0, h: false, c: carry });
  }

  serviceInterrupt(pending) {
    for (let i = 0; i < 5; i += 1) {
      if ((pending & (1 << i)) !== 0) {
        this.bus.clearInterrupt(i);
        this.ime = false;
        this.halted = false;
        this.pushWord(this.pc);
        this.pc = INTERRUPT_VECTORS[i];
        this.cycles += 20;
        return 20;
      }
    }
    return 0;
  }

  wakeFromStop() {
    this.stopped = false;
  }

  step() {
    const pending = this.bus.pendingInterrupts();
    if (this.stopped) {
      this.cycles += 4;
      return 4;
    }
    if (this.halted) {
      if (pending === 0) {
        this.cycles += 4;
        return 4;
      }
      this.halted = false;
      if (this.ime) {
        this.instructions += 1;
        return this.serviceInterrupt(pending);
      }
    } else if (this.ime && pending !== 0) {
      this.instructions += 1;
      return this.serviceInterrupt(pending);
    }
    const cycles = this.executeInstruction();
    this.cycles += cycles;
    this.instructions += 1;
    if (this.imeDelay > 0) {
      this.imeDelay -= 1;
      if (this.imeDelay === 0) this.ime = true;
    }
    return cycles;
  }

  executeInstruction() {
    const instructionPc = this.pc;
    const opcode = this.fetchByte();
    if (opcode === EXT_PREFIX) return this.executeExt();
    if (opcode === EXT2_PREFIX) return this.executeExt2(instructionPc);
    const info = OPCODE_TABLE[opcode];
    const kind = info.kind;

    if (kind === 'ld-r-r') {
      const dst = (opcode >> 3) & 7;
      const src = opcode & 7;
      this.setRegister(dst, this.getRegister(src));
      return info.cycles;
    }
    if (kind === 'alu-r') {
      const operation = (opcode >> 3) & 7;
      this.alu(operation, this.getRegister(opcode & 7));
      return info.cycles;
    }
    if (kind === 'inc-r') {
      const index = opcode & 7;
      this.setRegister(index, this.increment8(this.getRegister(index)));
      return info.cycles;
    }
    if (kind === 'dec-r') {
      const index = opcode & 7;
      this.setRegister(index, this.decrement8(this.getRegister(index)));
      return info.cycles;
    }
    if (kind === 'ld-r-imm8') {
      const value = this.fetchByte();
      this.setRegister(opcode & 7, value);
      return info.cycles;
    }
    if (
      kind === 'rol-a' || kind === 'ror-a' ||
      kind === 'rl-a' || kind === 'rr-a'
    ) {
      this.rotateAccumulator(kind);
      return info.cycles;
    }
    if (kind === 'daa') {
      this.decimalAdjust();
      return info.cycles;
    }
    if (kind === 'cpl') {
      this.a = ~this.a & 0xff;
      this.setFlags({ n: true, h: true });
      return info.cycles;
    }
    if (kind === 'scf' || kind === 'sec') {
      this.setFlags({ n: false, h: false, c: true });
      return info.cycles;
    }
    if (kind === 'clc') {
      this.setFlags({ n: false, h: false, c: false });
      return info.cycles;
    }
    if (kind === 'ld-pair-imm16') {
      this.setPair(opcode & 3, this.fetchWord());
      return info.cycles;
    }
    if (kind === 'inc-pair') {
      const pair = opcode & 3;
      this.setPair(pair, (this.getPair(pair) + 1) & 0xffff);
      return info.cycles;
    }
    if (kind === 'dec-pair') {
      const pair = opcode & 3;
      this.setPair(pair, (this.getPair(pair) - 1) & 0xffff);
      return info.cycles;
    }
    if (kind === 'add-hl-pair') {
      this.addHl(this.getPair(opcode & 3));
      return info.cycles;
    }
    if (kind === 'push') {
      this.pushWord(this.getStackPair(opcode & 3));
      return info.cycles;
    }
    if (kind === 'pop') {
      this.setStackPair(opcode & 3, this.popWord());
      return info.cycles;
    }
    if (kind === 'ld-indirect-a' || kind === 'ld-a-indirect') {
      return this.executeIndirect(opcode, kind, info.cycles);
    }
    if (kind === 'jp') {
      this.pc = this.fetchWord();
      return info.cycles;
    }
    if (kind === 'call') {
      const target = this.fetchWord();
      this.pushWord(this.pc);
      this.pc = target;
      return info.cycles;
    }
    if (kind === 'ret') {
      this.pc = this.popWord();
      return info.cycles;
    }
    if (kind === 'reti') {
      this.pc = this.popWord();
      this.ime = true;
      return info.cycles;
    }
    if (kind === 'jp-cc') {
      const target = this.fetchWord();
      if (conditionMet(opcode & 3, this.f)) {
        this.pc = target;
        return info.cyclesTaken;
      }
      return info.cycles;
    }
    if (kind === 'call-cc') {
      const target = this.fetchWord();
      if (conditionMet(opcode & 3, this.f)) {
        this.pushWord(this.pc);
        this.pc = target;
        return info.cyclesTaken;
      }
      return info.cycles;
    }
    if (kind === 'ret-cc') {
      if (conditionMet(opcode & 3, this.f)) {
        this.pc = this.popWord();
        return info.cyclesTaken;
      }
      return info.cycles;
    }
    if (kind === 'jr') {
      const offset = sign8(this.fetchByte());
      this.pc = (this.pc + offset) & 0xffff;
      return info.cycles;
    }
    if (kind === 'jr-cc') {
      const offset = sign8(this.fetchByte());
      if (conditionMet(opcode - 0xd1, this.f)) {
        this.pc = (this.pc + offset) & 0xffff;
        return info.cyclesTaken;
      }
      return info.cycles;
    }
    if (kind === 'jp-hl') {
      this.pc = this.hl;
      return info.cycles;
    }
    if (kind === 'ld-addr-a') {
      this.bus.write(this.fetchWord(), this.a);
      return info.cycles;
    }
    if (kind === 'ld-a-addr') {
      this.a = this.bus.read(this.fetchWord());
      return info.cycles;
    }
    if (kind === 'ld-addr-sp') {
      const address = this.fetchWord();
      this.bus.write(address, this.sp & 0xff);
      this.bus.write((address + 1) & 0xffff, (this.sp >> 8) & 0xff);
      return info.cycles;
    }
    if (kind === 'ld-sp-hl') {
      this.sp = this.hl;
      return info.cycles;
    }
    if (kind === 'add-sp-rel8') {
      this.sp = this.addSpRelative(sign8(this.fetchByte()));
      return info.cycles;
    }
    if (kind === 'ld-hl-sp-rel8') {
      this.hl = this.addSpRelative(sign8(this.fetchByte()));
      return info.cycles;
    }
    if (kind === 'ldh-imm-a') {
      this.bus.write(0xff00 + this.fetchByte(), this.a);
      return info.cycles;
    }
    if (kind === 'ldh-a-imm') {
      this.a = this.bus.read(0xff00 + this.fetchByte());
      return info.cycles;
    }
    if (kind === 'ldh-c-a') {
      this.bus.write(0xff00 + this.c, this.a);
      return info.cycles;
    }
    if (kind === 'ldh-a-c') {
      this.a = this.bus.read(0xff00 + this.c);
      return info.cycles;
    }
    if (kind === 'alu-imm8') {
      this.alu(opcode & 7, this.fetchByte());
      return info.cycles;
    }
    if (kind === 'rst') {
      this.pushWord(this.pc);
      this.pc = (opcode & 7) * 8;
      return info.cycles;
    }
    if (kind === 'nop') return info.cycles;
    if (kind === 'halt') {
      if (this.bus.pendingInterrupts() === 0) this.halted = true;
      return info.cycles;
    }
    if (kind === 'stop') {
      this.stopped = true;
      return info.cycles;
    }
    if (kind === 'di') {
      this.ime = false;
      this.imeDelay = 0;
      return info.cycles;
    }
    if (kind === 'ei') {
      this.imeDelay = 2;
      return info.cycles;
    }
    if (kind === 'swap-a') {
      this.a = ((this.a << 4) | (this.a >> 4)) & 0xff;
      this.setFlags({ z: this.a === 0, n: false, h: false, c: false });
      return info.cycles;
    }
    if (kind === 'xchg-hl-de') {
      const hl = this.hl;
      this.hl = this.de;
      this.de = hl;
      return info.cycles;
    }
    if (kind === 'xchg-af') {
      const a = this.a;
      const f = this.f;
      this.a = this.shadow.a;
      this.f = this.shadow.f & 0xf0;
      this.shadow.a = a;
      this.shadow.f = f;
      return info.cycles;
    }
    if (kind === 'exx') {
      for (const reg of ['b', 'c', 'd', 'e', 'h', 'l']) {
        const current = this[reg];
        this[reg] = this.shadow[reg];
        this.shadow[reg] = current;
      }
      return info.cycles;
    }
    if (kind === 'ld-a-iv') {
      this.a = this.bus.interruptEnable;
      this.setFlags({ z: this.a === 0, n: false, h: false });
      return info.cycles;
    }
    if (kind === 'trap') {
      const code = this.fetchByte();
      this.lastTrap = { code, pc: instructionPc };
      this.pushWord(this.pc);
      this.pc = 0x0038;
      return info.cycles;
    }
    if (kind === 'brk') {
      this.breakRequested = true;
      this.lastTrap = { code: 0xfd, pc: instructionPc };
      return info.cycles;
    }
    if (kind === 'illegal') {
      throw new CpuError(
        `illegal opcode $FE at $${instructionPc.toString(16)}`,
        instructionPc,
        opcode,
      );
    }
    throw new CpuError(
      `unimplemented opcode kind ${kind}`,
      instructionPc,
      opcode,
    );
  }

  executeIndirect(opcode, kind, cycles) {
    const mode = opcode & 7;
    let address;
    if (mode === 0 || mode === 4) address = this.bc;
    else if (mode === 1 || mode === 5) address = this.de;
    else address = this.hl;
    if (kind === 'ld-indirect-a') {
      this.bus.write(address, this.a);
    } else {
      this.a = this.bus.read(address);
    }
    if (mode === 2 || mode === 6) this.hl = (this.hl + 1) & 0xffff;
    if (mode === 3 || mode === 7) this.hl = (this.hl - 1) & 0xffff;
    return cycles;
  }

  executeExt() {
    const opcode = this.fetchByte();
    const index = opcode & 7;
    if (opcode < 0x40) {
      const operation = (opcode >> 3) & 7;
      const value = this.getRegister(index);
      const result = this.rotateShift(operation, value);
      this.setRegister(index, result);
      return index === 7 ? 16 : 8;
    }
    const bit = (opcode >> 3) & 7;
    const mask = 1 << bit;
    if (opcode < 0x80) {
      const value = this.getRegister(index);
      this.setFlags({
        z: (value & mask) === 0,
        n: false,
        h: true,
      });
      return index === 7 ? 12 : 8;
    }
    const value = this.getRegister(index);
    if (opcode < 0xc0) {
      this.setRegister(index, value & ~mask);
    } else {
      this.setRegister(index, value | mask);
    }
    return index === 7 ? 16 : 8;
  }

  rotateShift(operation, value) {
    let result;
    let carry;
    switch (operation) {
      case 0: // rlc
        carry = (value >> 7) & 1;
        result = ((value << 1) | carry) & 0xff;
        break;
      case 1: // rrc
        carry = value & 1;
        result = ((value >> 1) | (carry << 7)) & 0xff;
        break;
      case 2: // rl
        carry = (value >> 7) & 1;
        result = ((value << 1) | (this.carryFlag ? 1 : 0)) & 0xff;
        break;
      case 3: // rr
        carry = value & 1;
        result = ((value >> 1) | (this.carryFlag ? 0x80 : 0)) & 0xff;
        break;
      case 4: // sla
        carry = (value >> 7) & 1;
        result = (value << 1) & 0xff;
        break;
      case 5: // sra
        carry = value & 1;
        result = ((value >> 1) | (value & 0x80)) & 0xff;
        break;
      case 6: // swap
        carry = 0;
        result = ((value << 4) | (value >> 4)) & 0xff;
        break;
      case 7: // srl
        carry = value & 1;
        result = (value >> 1) & 0xff;
        break;
      default:
        throw new RangeError(`bad rotate operation ${operation}`);
    }
    this.setFlags({
      z: result === 0,
      n: false,
      h: false,
      c: carry !== 0,
    });
    return result;
  }

  executeExt2(instructionPc) {
    const opcode = this.fetchByte();
    const info = EXT2_OPS[opcode];
    if (!info) {
      throw new CpuError(
        `illegal EXT2 opcode $${opcode.toString(16)}`,
        instructionPc,
        opcode,
      );
    }
    if (info.mnemonic === 'mul') {
      const product = this.hl * this.getPair(opcode & 3);
      this.de = (product >>> 16) & 0xffff;
      this.hl = product & 0xffff;
      this.setFlags({
        z: (product >>> 0) === 0,
        n: false,
        h: false,
        c: product > 0xffff,
      });
      return info.cycles;
    }
    if (info.mnemonic === 'div' || info.mnemonic === 'mod') {
      const divisor = this.getPair(opcode & 3);
      if (divisor === 0) {
        this.setFlags({ z: false, n: false, h: false, c: true });
        this.de = 0xffff;
        return info.cycles;
      }
      const quotient = Math.floor(this.hl / divisor);
      const remainder = this.hl % divisor;
      if (info.mnemonic === 'div') {
        this.hl = quotient;
        this.de = remainder;
      } else {
        this.hl = remainder;
        this.de = quotient;
      }
      this.setFlags({ z: this.hl === 0, n: false, h: false, c: false });
      return info.cycles;
    }
    if (info.operand === 'hl16') {
      const value = this.hl;
      let result;
      let carry;
      if (info.mnemonic === 'sla') {
        carry = (value >> 15) & 1;
        result = (value << 1) & 0xffff;
      } else if (info.mnemonic === 'sra') {
        carry = value & 1;
        result = ((value >> 1) | (value & 0x8000)) & 0xffff;
      } else if (info.mnemonic === 'srl') {
        carry = value & 1;
        result = (value >> 1) & 0xffff;
      } else {
        carry = 0;
        result = ((value << 8) | (value >> 8)) & 0xffff;
      }
      this.hl = result;
      this.setFlags({ z: result === 0, n: false, h: false, c: carry !== 0 });
      return info.cycles;
    }
    if (info.mnemonic === 'ldir' || info.mnemonic === 'lddr') {
      const count = this.bc === 0 ? 0x10000 : this.bc;
      const step = info.mnemonic === 'ldir' ? 1 : -1;
      for (let i = 0; i < count; i += 1) {
        this.bus.write(this.de, this.bus.read(this.hl));
        this.hl = (this.hl + step) & 0xffff;
        this.de = (this.de + step) & 0xffff;
      }
      this.bc = 0;
      this.setFlags({ n: false, h: false });
      return 16 + count * 8;
    }
    if (info.mnemonic === 'fill') {
      const count = this.bc === 0 ? 0x10000 : this.bc;
      for (let i = 0; i < count; i += 1) {
        this.bus.write(this.hl, this.a);
        this.hl = (this.hl + 1) & 0xffff;
      }
      this.bc = 0;
      this.setFlags({ n: false, h: false });
      return 16 + count * 8;
    }
    if (info.mnemonic === 'memcmp') {
      const count = this.bc === 0 ? 0x10000 : this.bc;
      let compared = 0;
      let difference = 0;
      for (let i = 0; i < count; i += 1) {
        const left = this.bus.read(this.hl);
        const right = this.bus.read(this.de);
        compared += 1;
        this.hl = (this.hl + 1) & 0xffff;
        this.de = (this.de + 1) & 0xffff;
        if (left !== right) {
          difference = left - right;
          break;
        }
      }
      this.bc = (count - compared) & 0xffff;
      this.setFlags({
        z: difference === 0,
        n: true,
        h: false,
        c: difference < 0,
      });
      return 16 + compared * 8;
    }
    if (info.mnemonic === 'push' && info.operand === 'imm16') {
      this.pushWord(this.fetchWord());
      return info.cycles;
    }
    if (info.mnemonic === 'sext') {
      this.hl = this.a >= 0x80 ? 0xff00 | this.a : this.a;
      this.setFlags({ z: this.a === 0, n: false, h: false });
      return info.cycles;
    }
    if (info.mnemonic === 'in') {
      const port = this.fetchByte();
      this.a = this.bus.read(0xff00 + port);
      this.setFlags({ z: this.a === 0, n: false, h: false });
      return info.cycles;
    }
    if (info.mnemonic === 'out') {
      const port = this.fetchByte();
      this.bus.write(0xff00 + port, this.a);
      return info.cycles;
    }
    if (info.mnemonic === 'neg') {
      const before = this.a;
      this.a = (-before) & 0xff;
      this.setFlags({
        z: this.a === 0,
        n: true,
        h: (before & 0x0f) !== 0,
        c: before !== 0,
      });
      return info.cycles;
    }
    if (info.mnemonic === 'tst') {
      this.setFlags({
        z: this.a === 0,
        n: false,
        h: false,
        c: (this.a & 0x80) !== 0,
      });
      return info.cycles;
    }
    if (info.operand === 'a16') {
      if (info.mnemonic === 'inc') this.a = (this.a + 1) & 0xff;
      else this.a = (this.a - 1) & 0xff;
      this.hl = this.a >= 0x80 ? 0xff00 | this.a : this.a;
      this.setFlags({ z: this.a === 0, n: info.mnemonic === 'dec', h: false });
      return info.cycles;
    }
    if (info.operand === 'a-hl-plus-imm') {
      const offset = sign8(this.fetchByte());
      this.a = this.bus.read((this.hl + offset) & 0xffff);
      return info.cycles;
    }
    if (info.operand === 'hl-plus-imm-a') {
      const offset = sign8(this.fetchByte());
      this.bus.write((this.hl + offset) & 0xffff, this.a);
      return info.cycles;
    }
    if (info.operand === 'hl-imm8') {
      const value = this.fetchByte();
      if (info.mnemonic === 'add') this.addHl(value);
      else {
        const result = (this.hl - value) & 0xffff;
        this.setFlags({
          n: true,
          h: (this.hl & 0x0fff) < value,
          c: this.hl < value,
        });
        this.hl = result;
      }
      return info.cycles;
    }
    throw new CpuError(`unimplemented EXT2 ${info.mnemonic}`, instructionPc, opcode);
  }

  registers() {
    return {
      a: this.a,
      f: this.f,
      b: this.b,
      c: this.c,
      d: this.d,
      e: this.e,
      h: this.h,
      l: this.l,
      af: this.af,
      bc: this.bc,
      de: this.de,
      hl: this.hl,
      sp: this.sp,
      pc: this.pc,
      ime: this.ime,
      halted: this.halted,
      stopped: this.stopped,
      flags: {
        z: this.zeroFlag,
        n: this.subtractFlag,
        h: this.halfCarryFlag,
        c: this.carryFlag,
      },
    };
  }

  snapshotState() {
    return {
      a: this.a,
      f: this.f,
      b: this.b,
      c: this.c,
      d: this.d,
      e: this.e,
      h: this.h,
      l: this.l,
      shadow: { ...this.shadow },
      sp: this.sp,
      pc: this.pc,
      ime: this.ime,
      imeDelay: this.imeDelay,
      halted: this.halted,
      stopped: this.stopped,
      cycles: this.cycles,
      instructions: this.instructions,
    };
  }

  restoreState(state) {
    this.a = state.a;
    this.f = state.f & 0xf0;
    this.b = state.b;
    this.c = state.c;
    this.d = state.d;
    this.e = state.e;
    this.h = state.h;
    this.l = state.l;
    this.shadow = { ...state.shadow };
    this.sp = state.sp;
    this.pc = state.pc;
    this.ime = state.ime;
    this.imeDelay = state.imeDelay;
    this.halted = state.halted;
    this.stopped = state.stopped;
    this.cycles = state.cycles;
    this.instructions = state.instructions;
    this.breakRequested = false;
    this.lastTrap = null;
  }
}
