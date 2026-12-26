// DMA controller: 7 channels, block and GPU linked-list modes,
// OTC ordering-table generation, DICR interrupt aggregation.
export const DMA_CHANNELS = {
  MDEC_IN: 0,
  MDEC_OUT: 1,
  GPU: 2,
  CDROM: 3,
  SPU: 4,
  PIO: 5,
  OTC: 6,
};
class DmaChannel {
  constructor(index) {
    this.index = index;
    this.reset();
  }
  reset() {
    this.madr = 0;
    this.blockSize = 0;
    this.blockCount = 0;
    this.chcr = 0;
  }
  get direction() {
    return this.chcr & 1;
  }
  get step() {
    return (this.chcr >> 1) & 1 ? -4 : 4;
  }
  get chopping() {
    return (this.chcr >> 8) & 1;
  }
  get syncMode() {
    return (this.chcr >> 9) & 3;
  }
  get chopDmaWindow() {
    return (this.chcr >> 16) & 7;
  }
  get chopCpuWindow() {
    return (this.chcr >> 20) & 7;
  }
  get active() {
    return (this.chcr >> 24) & 1;
  }
  get trigger() {
    return (this.chcr >> 28) & 1;
  }
}
export class Dma {
  constructor(bus) {
    this.bus = bus;
    this.channels = [];
    for (let i = 0; i < 7; i++) this.channels.push(new DmaChannel(i));
    this.devices = new Map();
    this.dpcr = 0x07654321;
    this.dicr = 0;
    this.onIrq = null;
    this.totalWords = 0;
  }
  reset() {
    for (const ch of this.channels) ch.reset();
    this.dpcr = 0x07654321;
    this.dicr = 0;
    this.totalWords = 0;
  }
  attach(channel, device) {
    this.devices.set(channel, device);
  }
  channelEnabled(index) {
    return (this.dpcr >> (index * 4 + 3)) & 1;
  }
  channelPriority(index) {
    return (this.dpcr >> (index * 4)) & 7;
  }
  read(offset, size) {
    if (offset === 0x70) return this.dpcr >>> 0;
    if (offset === 0x74) return this.dicr >>> 0;
    const index = Math.floor(offset / 16);
    if (index > 6) return 0;
    const ch = this.channels[index];
    const reg = offset % 16;
    if (reg === 0) return ch.madr & 0xffffff;
    if (reg === 4) return (ch.blockSize | (ch.blockCount << 16)) >>> 0;
    if (reg === 8) return ch.chcr >>> 0;
    return 0;
  }
  write(offset, size, value) {
    value = value >>> 0;
    if (offset === 0x70) {
      this.dpcr = value;
      return;
    }
    if (offset === 0x74) {
      const ack = (value >> 24) & 0x7f;
      this.dicr &= ~(ack << 24);
      this.dicr = (this.dicr & 0x7f000000) | (value & 0x00ffffff);
      this.updateDicrFlag();
      return;
    }
    const index = Math.floor(offset / 16);
    if (index > 6) return;
    const ch = this.channels[index];
    const reg = offset % 16;
    if (reg === 0) {
      ch.madr = value & 0xffffff;
      return;
    }
    if (reg === 4) {
      ch.blockSize = value & 0xffff;
      ch.blockCount = (value >> 16) & 0xffff;
      return;
    }
    if (reg === 8) {
      ch.chcr = value;
      if (ch.active && this.channelEnabled(index)) {
        if (ch.syncMode === 0 && !ch.trigger && index !== DMA_CHANNELS.OTC) {
          return;
        }
        this.runChannel(index);
      }
    }
  }
  updateDicrFlag() {
    const enable = (this.dicr >> 16) & 0x7f;
    const flags = (this.dicr >> 24) & 0x7f;
    const master = (this.dicr >> 23) & 1;
    const forced = (this.dicr >> 15) & 1;
    if (forced || (master && (enable & flags) !== 0)) {
      this.dicr |= 1 << 31;
    } else {
      this.dicr &= ~(1 << 31);
    }
  }
  completeChannel(index) {
    const ch = this.channels[index];
    ch.chcr &= ~(1 << 24);
    ch.chcr &= ~(1 << 28);
    this.dicr |= 1 << (24 + index);
    this.updateDicrFlag();
    if ((this.dicr >> 31) & 1 && this.onIrq) this.onIrq(index);
  }
  runChannel(index) {
    const ch = this.channels[index];
    if (index === DMA_CHANNELS.OTC) {
      this.runOtc(ch);
      this.completeChannel(index);
      return;
    }
    if (ch.syncMode === 2) {
      this.runLinkedList(index, ch);
      this.completeChannel(index);
      return;
    }
    this.runBlock(index, ch);
    this.completeChannel(index);
  }
  runOtc(ch) {
    let addr = ch.madr & 0x1ffffc;
    const count = ch.blockSize === 0 ? 0x10000 : ch.blockSize;
    for (let i = 0; i < count; i++) {
      if (i === count - 1) {
        this.bus.dmaWrite32(addr, 0x00ffffff);
      } else {
        const prev = (addr - 4) & 0x1fffff;
        this.bus.dmaWrite32(addr, prev);
      }
      addr = (addr - 4) & 0x1ffffc;
      this.totalWords++;
    }
    ch.madr = addr;
  }
  runBlock(index, ch) {
    const device = this.devices.get(index);
    let words;
    if (ch.syncMode === 1) {
      const size = ch.blockSize === 0 ? 0x10000 : ch.blockSize;
      const count = ch.blockCount === 0 ? 0x10000 : ch.blockCount;
      words = size * count;
    } else {
      words = ch.blockSize === 0 ? 0x10000 : ch.blockSize;
    }
    let addr = ch.madr & 0xffffff;
    for (let i = 0; i < words; i++) {
      if (ch.direction === 1) {
        const value = this.bus.dmaRead32(addr);
        if (device && device.writeWord) device.writeWord(value);
      } else {
        const value = device && device.readWord ? device.readWord() : 0;
        this.bus.dmaWrite32(addr, value);
      }
      addr = (addr + ch.step) & 0xffffff;
      this.totalWords++;
    }
    ch.madr = addr & 0xffffff;
    if (ch.syncMode === 1) ch.blockCount = 0;
  }
  runLinkedList(index, ch) {
    const device = this.devices.get(index);
    let addr = ch.madr & 0x1ffffc;
    let guard = 0;
    while (guard < 0x100000) {
      guard++;
      const header = this.bus.dmaRead32(addr) >>> 0;
      const count = header >>> 24;
      let dataAddr = (addr + 4) & 0x1ffffc;
      for (let i = 0; i < count; i++) {
        const value = this.bus.dmaRead32(dataAddr);
        if (device && device.writeWord) device.writeWord(value);
        dataAddr = (dataAddr + 4) & 0x1ffffc;
        this.totalWords++;
      }
      if (header & 0x800000) break;
      addr = header & 0x1ffffc;
      if (addr === 0x1ffffc) break;
    }
    ch.madr = 0x00ffffff;
  }
  snapshot() {
    return {
      dpcr: this.dpcr,
      dicr: this.dicr,
      channels: this.channels.map((ch) => ({
        madr: ch.madr,
        blockSize: ch.blockSize,
        blockCount: ch.blockCount,
        chcr: ch.chcr,
      })),
    };
  }
  restore(s) {
    this.dpcr = s.dpcr;
    this.dicr = s.dicr;
    s.channels.forEach((saved, i) => Object.assign(this.channels[i], saved));
  }
}
export class Mdec {
  constructor() {
    this.reset();
  }
  reset() {
    this.command = 0;
    this.status = 0x80040000;
    this.inputFifo = [];
    this.outputFifo = [];
    this.quantTable = new Uint8Array(64);
    this.cosTable = new Int16Array(64);
    this.colourDepth = 0;
    this.signedOutput = false;
    this.setBit15 = false;
    this.remainingWords = 0;
    this.currentBlock = 0;
  }
  read(offset, size) {
    if (offset === 0) {
      if (this.outputFifo.length === 0) return 0;
      return this.outputFifo.shift() >>> 0;
    }
    return this.status >>> 0;
  }
  write(offset, size, value) {
    if (offset === 4) {
      if (value & (1 << 31)) this.reset();
      if (value & (1 << 30)) {
        this.outputFifo = [];
        this.inputFifo = [];
      }
      return;
    }
    if (this.remainingWords > 0) {
      this.inputFifo.push(value >>> 0);
      this.remainingWords--;
      if (this.remainingWords === 0) this.processInput();
      return;
    }
    this.command = value >>> 0;
    const cmd = value >>> 29;
    if (cmd === 1) {
      this.colourDepth = (value >> 27) & 3;
      this.signedOutput = (value & (1 << 26)) !== 0;
      this.setBit15 = (value & (1 << 25)) !== 0;
      this.remainingWords = value & 0xffff;
      this.inputFifo = [];
    } else if (cmd === 2) {
      this.remainingWords = (value & 1) ? 32 : 16;
      this.pendingQuant = true;
      this.inputFifo = [];
    } else if (cmd === 3) {
      this.remainingWords = 32;
      this.pendingCos = true;
      this.inputFifo = [];
    }
  }
  processInput() {
    if (this.pendingQuant) {
      const bytes = [];
      for (const word of this.inputFifo) {
        bytes.push(word & 0xff, (word >> 8) & 0xff, (word >> 16) & 0xff, (word >> 24) & 0xff);
      }
      this.quantTable.set(bytes.slice(0, 64));
      this.pendingQuant = false;
      return;
    }
    if (this.pendingCos) {
      let i = 0;
      for (const word of this.inputFifo) {
        this.cosTable[i++] = word & 0xffff;
        this.cosTable[i++] = (word >> 16) & 0xffff;
      }
      this.pendingCos = false;
      return;
    }
    this.decodeMacroblocks();
  }
  decodeMacroblocks() {
    const words = this.inputFifo;
    let pos = 0;
    const readHalf = () => {
      const word = words[Math.floor(pos / 2)] || 0;
      const half = pos & 1 ? (word >> 16) & 0xffff : word & 0xffff;
      pos++;
      return half;
    };
    while (pos < words.length * 2) {
      const blocks = [];
      for (let b = 0; b < 6; b++) {
        const block = this.decodeBlock(readHalf);
        if (!block) return;
        blocks.push(block);
      }
      this.emitMacroblock(blocks);
    }
  }
  decodeBlock(readHalf) {
    let header = readHalf();
    while (header === 0xfe00) header = readHalf();
    const quantScale = (header >> 10) & 63;
    const dc = header & 0x3ff;
    const coeffs = new Float64Array(64);
    coeffs[0] = (dc >= 0x200 ? dc - 0x400 : dc) * this.quantTable[0];
    let index = 0;
    for (;;) {
      const half = readHalf();
      if (half === 0xfe00) break;
      const run = (half >> 10) & 63;
      let level = half & 0x3ff;
      if (level >= 0x200) level -= 0x400;
      index += run + 1;
      if (index >= 64) break;
      const zig = ZIGZAG[index];
      coeffs[zig] = level * this.quantTable[zig] * quantScale;
      if (index >= 63) break;
    }
    return this.idct(coeffs);
  }
  idct(coeffs) {
    const out = new Int16Array(64);
    const tmp = new Float64Array(64);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        let sum = 0;
        for (let u = 0; u < 8; u++) {
          const cu = u === 0 ? Math.SQRT1_2 : 1;
          sum += cu * coeffs[y * 8 + u] * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
        }
        tmp[y * 8 + x] = sum / 2;
      }
    }
    for (let x = 0; x < 8; x++) {
      for (let y = 0; y < 8; y++) {
        let sum = 0;
        for (let v = 0; v < 8; v++) {
          const cv = v === 0 ? Math.SQRT1_2 : 1;
          sum += cv * tmp[v * 8 + x] * Math.cos(((2 * y + 1) * v * Math.PI) / 16);
        }
        out[y * 8 + x] = Math.max(-128, Math.min(127, Math.round(sum / 2)));
      }
    }
    return out;
  }
  emitMacroblock(blocks) {
    const [cr, cb, y0, y1, y2, y3] = blocks;
    const quadrants = [y0, y1, y2, y3];
    for (let q = 0; q < 4; q++) {
      const yBlock = quadrants[q];
      const ox = (q & 1) * 8;
      const oy = (q >> 1) * 8;
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const lum = yBlock[y * 8 + x];
          const cx = Math.floor((ox + x) / 2);
          const cy = Math.floor((oy + y) / 2);
          const chromaR = cr[cy * 8 + cx];
          const chromaB = cb[cy * 8 + cx];
          const r = clamp255(lum + 1.402 * chromaR);
          const g = clamp255(lum - 0.344 * chromaB - 0.714 * chromaR);
          const b = clamp255(lum + 1.772 * chromaB);
          if (this.colourDepth === 3) {
            this.outputFifo.push((r | (g << 8) | (b << 16)) >>> 0);
          } else {
            let pixel = (r >> 3) | ((g >> 3) << 5) | ((b >> 3) << 10);
            if (this.setBit15) pixel |= 0x8000;
            this.pushHalf(pixel);
          }
        }
      }
    }
  }
  pushHalf(v) {
    if (this.pendingHalf === undefined) {
      this.pendingHalf = v & 0xffff;
    } else {
      this.outputFifo.push((this.pendingHalf | ((v & 0xffff) << 16)) >>> 0);
      this.pendingHalf = undefined;
    }
  }
}
function clamp255(v) {
  return Math.max(0, Math.min(255, Math.round(v + 128)));
}
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10,
  17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34,
  27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36,
  29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46,
  53, 60, 61, 54, 47, 55, 62, 63,
];
