export function signExtend(value, bits) {
  const shift = 32 - bits;
  return (value << shift) >> shift;
}
export function thumbShift(cpu, type, value, amount) {
  const input = value >>> 0;
  if (amount === 0) {
    if (type === 0) return { result: input, carry: cpu.flag("C") };
    if (type === 1) return { result: 0, carry: (input >>> 31) & 1 };
    if (type === 2) {
      const sign = (input >>> 31) & 1;
      return { result: sign ? 0xffffffff : 0, carry: sign };
    }
    const carry = input & 1;
    const result = ((cpu.flag("C") << 31) | (input >>> 1)) >>> 0;
    return { result, carry };
  }
  if (type === 0) {
    if (amount >= 32) return { result: 0, carry: amount === 32 ? input & 1 : 0 };
    return { result: (input << amount) >>> 0, carry: (input >>> (32 - amount)) & 1 };
  }
  if (type === 1) {
    if (amount >= 32) return { result: 0, carry: amount === 32 ? (input >>> 31) & 1 : 0 };
    return { result: input >>> amount, carry: (input >>> (amount - 1)) & 1 };
  }
  if (type === 2) {
    if (amount >= 32) {
      const sign = (input >>> 31) & 1;
      return { result: sign ? 0xffffffff : 0, carry: sign };
    }
    return { result: (input | 0) >> amount >>> 0, carry: ((input | 0) >> (amount - 1)) & 1 };
  }
  const amt = amount & 31;
  if (amt === 0) return { result: input, carry: (input >>> 31) & 1 };
  const result = ((input >>> amt) | (input << (32 - amt))) >>> 0;
  return { result, carry: (result >>> 31) & 1 };
}
export function addWithCarry(cpu, a, b, carryIn) {
  const sum = (a >>> 0) + (b >>> 0) + carryIn;
  const result = sum >>> 0;
  const carry = sum > 0xffffffff ? 1 : 0;
  const overflow = ((~(a ^ b) & (a ^ result)) >>> 31) & 1;
  return { result, carry, overflow };
}
function setAddFlags(cpu, a, b, carryIn, resultInfo) {
  cpu.setNZ(resultInfo.result);
  cpu.setFlag("C", resultInfo.carry);
  cpu.setFlag("V", resultInfo.overflow);
}
function loadWordRotated(cpu, address) {
  const aligned = address & ~3;
  let value = cpu.bus.read32(aligned);
  const rotate = (address & 3) * 8;
  if (rotate !== 0) {
    value = ((value >>> rotate) | (value << (32 - rotate))) >>> 0;
  }
  return value >>> 0;
}
function loadHalfRotated(cpu, address) {
  const aligned = address & ~1;
  let value = cpu.bus.read16(aligned);
  if (address & 1) {
    value = ((value >>> 8) | (value << 24)) >>> 0;
  }
  return value >>> 0;
}
export function execThumb(cpu, instr) {
  const pc = cpu.regs[15] >>> 0;
  const nextPc = (pc + 2) >>> 0;
  cpu.regs[15] = nextPc;
  const top = instr >>> 12;
  if (top === 0x0 || top === 0x1) {
    return execThumbShiftOrAddSub(cpu, instr);
  }
  if (top === 0x2 || top === 0x3) {
    return execThumbImmediate(cpu, instr);
  }
  if (top === 0x4) {
    const sub = (instr >>> 10) & 3;
    if (sub === 0) return execThumbAlu(cpu, instr);
    if (sub === 1) return execThumbHiReg(cpu, instr);
    return execThumbPcLoad(cpu, instr);
  }
  if (top === 0x5) {
    return execThumbLoadStoreReg(cpu, instr);
  }
  if (top === 0x6 || top === 0x7) {
    return execThumbLoadStoreImm(cpu, instr);
  }
  if (top === 0x8) {
    return execThumbHalfImm(cpu, instr);
  }
  if (top === 0x9) {
    return execThumbSpLoadStore(cpu, instr);
  }
  if (top === 0xa) {
    return execThumbLoadAddress(cpu, instr);
  }
  if (top === 0xb) {
    return execThumbMisc(cpu, instr);
  }
  if (top === 0xc) {
    return execThumbBlock(cpu, instr);
  }
  if (top === 0xd) {
    return execThumbConditionalOrSwi(cpu, instr, pc);
  }
  if (top === 0xe) {
    return execThumbUnconditional(cpu, instr, pc);
  }
  return execThumbLongBranch(cpu, instr, pc);
}
function execThumbShiftOrAddSub(cpu, instr) {
  const opcode = (instr >>> 11) & 3;
  if (opcode === 3) {
    const isImm = (instr >>> 10) & 1;
    const isSub = (instr >>> 9) & 1;
    const rnOrImm = (instr >>> 6) & 7;
    const rs = (instr >>> 3) & 7;
    const rd = instr & 7;
    const operand = isImm ? rnOrImm : cpu.regs[rnOrImm];
    const a = cpu.regs[rs];
    let info;
    if (isSub) {
      info = addWithCarry(cpu, a, ~operand, 1);
    } else {
      info = addWithCarry(cpu, a, operand, 0);
    }
    cpu.regs[rd] = info.result;
    setAddFlags(cpu, a, operand, 0, info);
    return 1;
  }
  const amount = (instr >>> 6) & 31;
  const rs = (instr >>> 3) & 7;
  const rd = instr & 7;
  const shifted = thumbShift(cpu, opcode, cpu.regs[rs], amount);
  cpu.regs[rd] = shifted.result;
  cpu.setNZ(shifted.result);
  cpu.setFlag("C", shifted.carry);
  return 1;
}
function execThumbImmediate(cpu, instr) {
  const opcode = (instr >>> 11) & 3;
  const rd = (instr >>> 8) & 7;
  const imm = instr & 0xff;
  if (opcode === 0) {
    cpu.regs[rd] = imm;
    cpu.setNZ(imm);
    return 1;
  }
  if (opcode === 1) {
    const info = addWithCarry(cpu, cpu.regs[rd], ~imm, 1);
    cpu.setNZ(info.result);
    cpu.setFlag("C", info.carry);
    cpu.setFlag("V", info.overflow);
    return 1;
  }
  if (opcode === 2) {
    const info = addWithCarry(cpu, cpu.regs[rd], imm, 0);
    cpu.regs[rd] = info.result;
    setAddFlags(cpu, cpu.regs[rd], imm, 0, info);
    return 1;
  }
  const info = addWithCarry(cpu, cpu.regs[rd], ~imm, 1);
  cpu.regs[rd] = info.result;
  setAddFlags(cpu, cpu.regs[rd], imm, 0, info);
  return 1;
}
function execThumbAlu(cpu, instr) {
  const opcode = (instr >>> 6) & 15;
  const rs = (instr >>> 3) & 7;
  const rd = instr & 7;
  const a = cpu.regs[rd] >>> 0;
  const b = cpu.regs[rs] >>> 0;
  if (opcode === 0) {
    const result = (a & b) >>> 0;
    cpu.regs[rd] = result;
    cpu.setNZ(result);
    return 1;
  }
  if (opcode === 1) {
    const result = (a ^ b) >>> 0;
    cpu.regs[rd] = result;
    cpu.setNZ(result);
    return 1;
  }
  if (opcode === 2 || opcode === 3 || opcode === 4 || opcode === 7) {
    const typeMap = { 2: 0, 3: 1, 4: 2, 7: 3 };
    const shifted = thumbShift(cpu, typeMap[opcode], a, b & 0xff);
    cpu.regs[rd] = shifted.result;
    cpu.setNZ(shifted.result);
    if ((b & 0xff) !== 0) cpu.setFlag("C", shifted.carry);
    return 1 + ((b & 0xff) !== 0 ? 1 : 0);
  }
  if (opcode === 5) {
    const info = addWithCarry(cpu, a, b, cpu.flag("C"));
    cpu.regs[rd] = info.result;
    setAddFlags(cpu, a, b, cpu.flag("C"), info);
    return 1;
  }
  if (opcode === 6) {
    const info = addWithCarry(cpu, a, ~b, cpu.flag("C"));
    cpu.regs[rd] = info.result;
    setAddFlags(cpu, a, b, cpu.flag("C"), info);
    return 1;
  }
  if (opcode === 8) {
    const result = (a & b) >>> 0;
    cpu.setNZ(result);
    return 1;
  }
  if (opcode === 9) {
    const info = addWithCarry(cpu, 0, ~b, 1);
    cpu.regs[rd] = info.result;
    setAddFlags(cpu, 0, b, 0, info);
    return 1;
  }
  if (opcode === 10) {
    const info = addWithCarry(cpu, a, ~b, 1);
    cpu.setNZ(info.result);
    cpu.setFlag("C", info.carry);
    cpu.setFlag("V", info.overflow);
    return 1;
  }
  if (opcode === 11) {
    const info = addWithCarry(cpu, a, b, 0);
    cpu.setNZ(info.result);
    cpu.setFlag("C", info.carry);
    cpu.setFlag("V", info.overflow);
    return 1;
  }
  if (opcode === 12) {
    const result = (a | b) >>> 0;
    cpu.regs[rd] = result;
    cpu.setNZ(result);
    return 1;
  }
  if (opcode === 13) {
    const result = Math.imul(a | 0, b | 0) >>> 0;
    cpu.regs[rd] = result;
    cpu.setNZ(result);
    cpu.setFlag("C", 0);
    return 2;
  }
  if (opcode === 14) {
    const result = (a & ~b) >>> 0;
    cpu.regs[rd] = result;
    cpu.setNZ(result);
    return 1;
  }
  const result = (~b) >>> 0;
  cpu.regs[rd] = result;
  cpu.setNZ(result);
  return 1;
}
function execThumbHiReg(cpu, instr) {
  const opcode = (instr >>> 8) & 3;
  const h1 = (instr >>> 7) & 1;
  const h2 = (instr >>> 6) & 1;
  const rs = ((instr >>> 3) & 7) | (h2 << 3);
  const rd = (instr & 7) | (h1 << 3);
  if (opcode === 0) {
    const a = cpu.regs[rd];
    const b = cpu.regs[rs];
    const result = (a + b) >>> 0;
    if (rd === 15) {
      cpu.branchTo(result & ~1, true);
    } else {
      cpu.regs[rd] = result;
    }
    return 1;
  }
  if (opcode === 1) {
    const info = addWithCarry(cpu, cpu.regs[rd], ~cpu.regs[rs], 1);
    cpu.setNZ(info.result);
    cpu.setFlag("C", info.carry);
    cpu.setFlag("V", info.overflow);
    return 1;
  }
  if (opcode === 2) {
    const value = cpu.regs[rs] >>> 0;
    if (rd === 15) {
      cpu.branchTo(value & ~1, true);
    } else {
      cpu.regs[rd] = value;
    }
    return 1;
  }
  const target = cpu.regs[rs] >>> 0;
  const thumb = (target & 1) !== 0;
  cpu.setFlag("T", thumb ? 1 : 0);
  cpu.branchTo(target & ~1, thumb);
  return 3;
}
function execThumbPcLoad(cpu, instr) {
  const rd = (instr >>> 8) & 7;
  const imm = (instr & 0xff) * 4;
  const base = (cpu.regs[15] + 2) & ~3;
  const address = (base + imm) >>> 0;
  cpu.regs[rd] = cpu.bus.read32(address);
  return 3;
}
function execThumbLoadStoreReg(cpu, instr) {
  const opcode = (instr >>> 9) & 7;
  const ro = (instr >>> 6) & 7;
  const rb = (instr >>> 3) & 7;
  const rd = instr & 7;
  const address = (cpu.regs[rb] + cpu.regs[ro]) >>> 0;
  if (opcode === 0) {
    cpu.bus.write32(address & ~3, cpu.regs[rd]);
    return 2;
  }
  if (opcode === 1) {
    cpu.bus.write16(address & ~1, cpu.regs[rd] & 0xffff);
    return 2;
  }
  if (opcode === 2) {
    cpu.bus.write8(address, cpu.regs[rd] & 0xff);
    return 2;
  }
  if (opcode === 3) {
    const byte = cpu.bus.read8(address);
    cpu.regs[rd] = signExtend(byte, 8) >>> 0;
    return 3;
  }
  if (opcode === 4) {
    cpu.regs[rd] = loadWordRotated(cpu, address);
    return 3;
  }
  if (opcode === 5) {
    cpu.regs[rd] = loadHalfRotated(cpu, address);
    return 3;
  }
  if (opcode === 6) {
    cpu.regs[rd] = cpu.bus.read8(address);
    return 3;
  }
  const half = cpu.bus.read16(address & ~1);
  if (address & 1) {
    cpu.regs[rd] = signExtend(half >> 8, 8) >>> 0;
  } else {
    cpu.regs[rd] = signExtend(half, 16) >>> 0;
  }
  return 3;
}
function execThumbLoadStoreImm(cpu, instr) {
  const isLoad = (instr >>> 11) & 1;
  const isByte = (instr >>> 12) & 1;
  const offset5 = (instr >>> 6) & 31;
  const rb = (instr >>> 3) & 7;
  const rd = instr & 7;
  const offset = isByte ? offset5 : offset5 * 4;
  const address = (cpu.regs[rb] + offset) >>> 0;
  if (!isLoad && !isByte) {
    cpu.bus.write32(address & ~3, cpu.regs[rd]);
    return 2;
  }
  if (!isLoad && isByte) {
    cpu.bus.write8(address, cpu.regs[rd] & 0xff);
    return 2;
  }
  if (isLoad && !isByte) {
    cpu.regs[rd] = loadWordRotated(cpu, address);
    return 3;
  }
  cpu.regs[rd] = cpu.bus.read8(address);
  return 3;
}
function execThumbHalfImm(cpu, instr) {
  const isLoad = (instr >>> 11) & 1;
  const offset = ((instr >>> 6) & 31) * 2;
  const rb = (instr >>> 3) & 7;
  const rd = instr & 7;
  const address = (cpu.regs[rb] + offset) >>> 0;
  if (isLoad) {
    cpu.regs[rd] = loadHalfRotated(cpu, address);
    return 3;
  }
  cpu.bus.write16(address & ~1, cpu.regs[rd] & 0xffff);
  return 2;
}
function execThumbSpLoadStore(cpu, instr) {
  const isLoad = (instr >>> 11) & 1;
  const rd = (instr >>> 8) & 7;
  const offset = (instr & 0xff) * 4;
  const address = (cpu.regs[13] + offset) >>> 0;
  if (isLoad) {
    cpu.regs[rd] = cpu.bus.read32(address & ~3);
    return 3;
  }
  cpu.bus.write32(address & ~3, cpu.regs[rd]);
  return 2;
}
function execThumbLoadAddress(cpu, instr) {
  const useSp = (instr >>> 11) & 1;
  const rd = (instr >>> 8) & 7;
  const imm = (instr & 0xff) * 4;
  if (useSp) {
    cpu.regs[rd] = (cpu.regs[13] + imm) >>> 0;
  } else {
    const base = (cpu.regs[15] + 2) & ~3;
    cpu.regs[rd] = (base + imm) >>> 0;
  }
  return 1;
}
function execThumbMisc(cpu, instr) {
  const sub = (instr >>> 8) & 15;
  if (sub === 0) {
    const sign = (instr >>> 7) & 1;
    const imm = (instr & 0x7f) * 4;
    cpu.regs[13] = (cpu.regs[13] + (sign ? -imm : imm)) >>> 0;
    return 1;
  }
  if ((instr & 0xfe00) === 0xb400) {
    return execThumbPush(cpu, instr);
  }
  if ((instr & 0xfe00) === 0xbc00) {
    return execThumbPop(cpu, instr);
  }
  if ((instr & 0xff00) === 0xbe00) {
    const imm = instr & 0xff;
    if (cpu.onBreakpoint) cpu.onBreakpoint(imm, cpu.regs[15] - 2);
    cpu.lastBreakpoint = imm;
    return 1;
  }
  if ((instr & 0xff00) === 0xbf00) {
    return 1;
  }
  if ((instr & 0xf300) === 0xb200) {
    return execThumbExtend(cpu, instr);
  }
  if ((instr & 0xf300) === 0xb000) {
    const sign = (instr >>> 7) & 1;
    const imm = (instr & 0x7f) * 4;
    cpu.regs[13] = (cpu.regs[13] + (sign ? -imm : imm)) >>> 0;
    return 1;
  }
  cpu.undefinedCount++;
  return 1;
}
function execThumbExtend(cpu, instr) {
  const opcode = (instr >>> 6) & 3;
  const rs = (instr >>> 3) & 7;
  const rd = instr & 7;
  const value = cpu.regs[rs];
  if (opcode === 0) cpu.regs[rd] = signExtend(value & 0xffff, 16) >>> 0;
  if (opcode === 1) cpu.regs[rd] = signExtend(value & 0xff, 8) >>> 0;
  if (opcode === 2) cpu.regs[rd] = value & 0xffff;
  if (opcode === 3) cpu.regs[rd] = value & 0xff;
  return 1;
}
function execThumbPush(cpu, instr) {
  const includeLr = (instr >>> 8) & 1;
  const list = instr & 0xff;
  let count = 0;
  for (let i = 0; i < 8; i++) {
    if (list & (1 << i)) count++;
  }
  if (includeLr) count++;
  let sp = (cpu.regs[13] - count * 4) >>> 0;
  cpu.regs[13] = sp;
  for (let i = 0; i < 8; i++) {
    if (list & (1 << i)) {
      cpu.bus.write32(sp, cpu.regs[i]);
      sp = (sp + 4) >>> 0;
    }
  }
  if (includeLr) {
    cpu.bus.write32(sp, cpu.regs[14]);
  }
  return 1 + count;
}
function execThumbPop(cpu, instr) {
  const includePc = (instr >>> 8) & 1;
  const list = instr & 0xff;
  let sp = cpu.regs[13] >>> 0;
  let count = 0;
  for (let i = 0; i < 8; i++) {
    if (list & (1 << i)) {
      cpu.regs[i] = cpu.bus.read32(sp);
      sp = (sp + 4) >>> 0;
      count++;
    }
  }
  if (includePc) {
    const target = cpu.bus.read32(sp);
    sp = (sp + 4) >>> 0;
    count++;
    cpu.regs[13] = sp;
    const thumb = (target & 1) !== 0;
    cpu.setFlag("T", thumb ? 1 : 0);
    cpu.branchTo(target & ~1, thumb);
    return 2 + count;
  }
  cpu.regs[13] = sp;
  return 1 + count;
}
function execThumbBlock(cpu, instr) {
  const isLoad = (instr >>> 11) & 1;
  const rb = (instr >>> 8) & 7;
  const list = instr & 0xff;
  let address = cpu.regs[rb] >>> 0;
  const base = address;
  let count = 0;
  if (list === 0) {
    if (isLoad) {
      cpu.branchTo(cpu.bus.read32(address) & ~1, true);
    } else {
      cpu.bus.write32(address, cpu.regs[15] + 2);
    }
    cpu.regs[rb] = (base + 0x40) >>> 0;
    return 4;
  }
  for (let i = 0; i < 8; i++) {
    if (!(list & (1 << i))) continue;
    if (isLoad) {
      cpu.regs[i] = cpu.bus.read32(address);
    } else {
      const value = i === rb && count !== 0 ? (base + 0) : cpu.regs[i];
      cpu.bus.write32(address, value);
    }
    address = (address + 4) >>> 0;
    count++;
  }
  if (!isLoad || !(list & (1 << rb))) {
    cpu.regs[rb] = address;
  }
  return 1 + count;
}
function execThumbConditionalOrSwi(cpu, instr, pc) {
  const cond = (instr >>> 8) & 15;
  if (cond === 15) {
    const imm = instr & 0xff;
    cpu.handleSwi(imm, pc);
    return 3;
  }
  if (cond === 14) {
    cpu.undefinedCount++;
    return 1;
  }
  if (!cpu.conditionPassed(cond)) {
    return 1;
  }
  const offset = signExtend(instr & 0xff, 8) * 2;
  const target = (pc + 4 + offset) >>> 0;
  cpu.branchTo(target, true);
  return 3;
}
function execThumbUnconditional(cpu, instr, pc) {
  if ((instr & 0xf800) !== 0xe000) {
    cpu.undefinedCount++;
    return 1;
  }
  const offset = signExtend(instr & 0x7ff, 11) * 2;
  const target = (pc + 4 + offset) >>> 0;
  cpu.branchTo(target, true);
  return 3;
}
function execThumbLongBranch(cpu, instr, pc) {
  const isSecond = (instr >>> 11) & 1;
  const imm11 = instr & 0x7ff;
  if (!isSecond) {
    const offset = signExtend(imm11, 11) << 12;
    cpu.regs[14] = (pc + 4 + offset) >>> 0;
    return 1;
  }
  const target = (cpu.regs[14] + imm11 * 2) >>> 0;
  cpu.regs[14] = ((pc + 2) | 1) >>> 0;
  cpu.branchTo(target & ~1, true);
  return 3;
}
export function thumbInstructionLength(instr) {
  if ((instr & 0xf800) === 0xf000) return 4;
  if ((instr & 0xf800) === 0xf800) return 4;
  return 2;
}
export function isThumbBranch(instr) {
  const top = instr >>> 12;
  if (top === 0xd && ((instr >>> 8) & 15) < 14) return true;
  if (top === 0xe) return true;
  if (top === 0xf) return true;
  if ((instr & 0xff87) === 0x4700) return true;
  return false;
}
