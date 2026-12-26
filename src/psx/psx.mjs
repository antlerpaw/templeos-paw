// Whole-machine integration: wires bus/CPU/GTE/GPU/SPU/CD/DMA/timers/SIO,
// loads PS-X EXE files, steps frames, serialises savestates.
import { Bus, IRQ } from './bus.mjs';
import { Cpu } from './cpu.mjs';
import { Gte } from './gte.mjs';
import { Gpu } from './gpu.mjs';
import { Spu } from './spu.mjs';
import { CdRom } from './cdrom.mjs';
import { Dma, Mdec, DMA_CHANNELS } from './dma.mjs';
import { Timers, Sio0, Sio1 } from './peripherals.mjs';
export const CPU_CLOCK = 33868800;
export const CYCLES_PER_FRAME_NTSC = Math.floor(CPU_CLOCK / 60);
export const CYCLES_PER_FRAME_PAL = Math.floor(CPU_CLOCK / 50);
export class Psx {
  constructor() {
    this.bus = new Bus();
    this.gte = new Gte();
    this.cpu = new Cpu(this.bus, this.gte);
    this.gpu = new Gpu();
    this.spu = new Spu();
    this.cdrom = new CdRom();
    this.dma = new Dma(this.bus);
    this.mdec = new Mdec();
    this.timers = new Timers();
    this.sio0 = new Sio0();
    this.sio1 = new Sio1();
    this.frameCount = 0;
    this.pal = false;
    this.wireDevices();
  }
  wireDevices() {
    this.bus.registerIo(0x1f801080, 0x80, this.dma);
    this.bus.registerIo(0x1f801100, 0x30, this.timers);
    this.bus.registerIo(0x1f801400, 0x10, this.sio1);
    this.bus.registerIo(0x1f801040, 0x10, this.sio0);
    this.bus.registerIo(0x1f801800, 0x10, {
      read: (offset, size) => {
        let v = 0;
        for (let i = 0; i < size; i++) {
          v |= this.cdrom.read(offset + i, 1) << (8 * i);
        }
        return v >>> 0;
      },
      write: (offset, size, value) => {
        for (let i = 0; i < size; i++) {
          this.cdrom.write(offset + i, 1, (value >> (8 * i)) & 0xff);
        }
      },
    });
    this.bus.registerIo(0x1f801810, 0x08, this.gpu);
    this.bus.registerIo(0x1f801820, 0x08, this.mdec);
    this.bus.registerIo(0x1f801c00, 0x200, this.spu);
    this.gpu.onIrq = () => this.bus.raiseIrq(IRQ.GPU);
    this.cdrom.onIrq = () => this.bus.raiseIrq(IRQ.CDROM);
    this.cdrom.onAudio = (samples) => this.spu.pushCdAudio(Array.from(samples));
    this.dma.onIrq = () => this.bus.raiseIrq(IRQ.DMA);
    this.spu.onIrq = () => this.bus.raiseIrq(IRQ.SPU);
    this.sio0.onIrq = () => this.bus.raiseIrq(IRQ.CONTROLLER);
    this.timers.onIrq = (index) => this.bus.raiseIrq(IRQ.TIMER0 + index);
    this.dma.attach(DMA_CHANNELS.GPU, {
      writeWord: (v) => this.gpu.writeGp0(v),
      readWord: () => this.gpu.readGp0(),
    });
    this.dma.attach(DMA_CHANNELS.CDROM, {
      readWord: () => this.cdrom.readDataWord(),
      writeWord: () => {},
    });
    this.dma.attach(DMA_CHANNELS.SPU, {
      writeWord: (v) => {
        this.spu.write16(0x1a8, v & 0xffff);
        this.spu.write16(0x1a8, (v >> 16) & 0xffff);
      },
      readWord: () => {
        const lo = this.spu.read16(0x1a8);
        const hi = this.spu.read16(0x1a8);
        return (lo | (hi << 16)) >>> 0;
      },
    });
    this.dma.attach(DMA_CHANNELS.MDEC_IN, {
      writeWord: (v) => this.mdec.write(0, 4, v),
      readWord: () => 0,
    });
    this.dma.attach(DMA_CHANNELS.MDEC_OUT, {
      readWord: () => this.mdec.read(0, 4),
      writeWord: () => {},
    });
    this.dma.attach(DMA_CHANNELS.PIO, {
      readWord: () => 0xffffffff,
      writeWord: () => {},
    });
  }
  reset() {
    this.bus.reset();
    this.gte.reset();
    this.cpu.reset();
    this.gpu.reset();
    this.spu.reset();
    this.cdrom.reset();
    this.dma.reset();
    this.mdec.reset();
    this.timers.reset();
    this.sio0.reset();
    this.sio1.reset();
    this.frameCount = 0;
  }
  loadBios(bytes) {
    return this.bus.loadBios(bytes);
  }
  loadDisc(bytes, sectorSize = 2352, tracks = null) {
    return this.cdrom.loadDisc(bytes, sectorSize, tracks);
  }
  loadExe(bytes) {
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = String.fromCharCode(...bytes.subarray(0, 8));
    if (magic !== 'PS-X EXE') throw new Error(`bad EXE magic: ${magic}`);
    const entry = header.getUint32(0x10, true);
    const gp = header.getUint32(0x14, true);
    const loadAddr = header.getUint32(0x18, true);
    const loadSize = header.getUint32(0x1c, true);
    const bssAddr = header.getUint32(0x28, true);
    const bssSize = header.getUint32(0x2c, true);
    const stackBase = header.getUint32(0x30, true);
    const stackOffset = header.getUint32(0x34, true);
    const body = bytes.subarray(2048, 2048 + loadSize);
    for (let i = 0; i < body.length; i++) {
      this.bus.write8(loadAddr + i, body[i]);
    }
    for (let i = 0; i < bssSize; i++) {
      this.bus.write8(bssAddr + i, 0);
    }
    this.cpu.pc = entry >>> 0;
    this.cpu.nextPc = (entry + 4) >>> 0;
    this.cpu.regs[28] = gp | 0;
    if (stackBase !== 0) {
      this.cpu.regs[29] = (stackBase + stackOffset) | 0;
      this.cpu.regs[30] = (stackBase + stackOffset) | 0;
    }
    return { entry, gp, loadAddr, loadSize, bssAddr, bssSize };
  }
  loadRaw(bytes, address, entry = null) {
    for (let i = 0; i < bytes.length; i++) {
      this.bus.write8(address + i, bytes[i]);
    }
    if (entry !== null) {
      this.cpu.pc = entry >>> 0;
      this.cpu.nextPc = (entry + 4) >>> 0;
    }
    return bytes.length;
  }
  step(cycles = 1) {
    let remaining = cycles;
    while (remaining > 0) {
      const chunk = Math.min(remaining, 128);
      this.cpu.run(chunk);
      this.timers.tick(chunk);
      this.cdrom.tick(chunk);
      remaining -= chunk;
    }
    return cycles;
  }
  runFrame() {
    const cycles = this.pal ? CYCLES_PER_FRAME_PAL : CYCLES_PER_FRAME_NTSC;
    const vblankStart = Math.floor(cycles * 0.92);
    this.timers.setVblank(false);
    this.step(vblankStart);
    this.timers.setVblank(true);
    this.bus.raiseIrq(IRQ.VBLANK);
    this.step(cycles - vblankStart);
    this.timers.setVblank(false);
    this.frameCount++;
    const audioSamples = Math.floor(44100 / (this.pal ? 50 : 60));
    const audio = this.spu.render(audioSamples);
    return {
      frame: this.frameCount,
      cycles,
      audio,
      display: this.gpu.displayPixels(),
    };
  }
  runFrames(count) {
    let last = null;
    for (let i = 0; i < count; i++) last = this.runFrame();
    return last;
  }
  saveState() {
    return serializeState(this);
  }
  loadState(bytes) {
    deserializeState(this, bytes);
  }
}
const STATE_MAGIC = 'PSXP';
function writeU32(out, v) {
  out.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff);
}
function writeSection(out, name, payload) {
  for (let i = 0; i < 4; i++) out.push(name.charCodeAt(i));
  writeU32(out, payload.length);
  for (const b of payload) out.push(b);
}
function jsonPayload(obj) {
  return new TextEncoder().encode(JSON.stringify(obj));
}
export function serializeState(psx) {
  const out = [];
  for (const ch of STATE_MAGIC) out.push(ch.charCodeAt(0));
  writeU32(out, 1);
  writeSection(out, 'BUS ', psx.bus.ram);
  writeSection(out, 'SCRA', psx.bus.scratch);
  writeSection(out, 'CPU ', jsonPayload(psx.cpu.snapshot()));
  writeSection(out, 'GTE ', jsonPayload(psx.gte.snapshot()));
  const vramBytes = new Uint8Array(psx.gpu.vram.buffer.slice(0));
  writeSection(out, 'VRAM', vramBytes);
  const gpuSnap = psx.gpu.snapshot();
  delete gpuSnap.vram;
  writeSection(out, 'GPU ', jsonPayload(gpuSnap));
  writeSection(out, 'SPUR', psx.spu.ram);
  const spuSnap = psx.spu.snapshot();
  delete spuSnap.ram;
  writeSection(out, 'SPU ', jsonPayload(spuSnap));
  writeSection(out, 'CD  ', jsonPayload(psx.cdrom.snapshot()));
  writeSection(out, 'DMA ', jsonPayload(psx.dma.snapshot()));
  writeSection(out, 'TIMR', jsonPayload(psx.timers.snapshot()));
  const sioSnap = psx.sio0.snapshot();
  writeSection(out, 'CARD', sioSnap.card);
  writeSection(out, 'SIO ', jsonPayload({
    buttons: sioSnap.buttons,
    analog: sioSnap.analog,
    cardFlag: sioSnap.cardFlag,
    iStat: psx.bus.iStat,
    iMask: psx.bus.iMask,
    frameCount: psx.frameCount,
  }));
  const body = new Uint8Array(out);
  let checksum = 0;
  for (const b of body) checksum = (checksum * 31 + b) >>> 0;
  const tail = [];
  writeU32(tail, checksum);
  const result = new Uint8Array(body.length + 4);
  result.set(body, 0);
  result.set(tail, body.length);
  return result;
}
export function deserializeState(psx, bytes) {
  if (bytes.length < 12) throw new Error('savestate too small');
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic !== STATE_MAGIC) throw new Error(`bad savestate magic: ${magic}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(4, true);
  if (version !== 1) throw new Error(`unsupported savestate version: ${version}`);
  const storedChecksum = view.getUint32(bytes.length - 4, true);
  let checksum = 0;
  for (let i = 0; i < bytes.length - 4; i++) {
    checksum = (checksum * 31 + bytes[i]) >>> 0;
  }
  if (checksum !== storedChecksum) throw new Error('savestate checksum mismatch');
  let pos = 8;
  const end = bytes.length - 4;
  const decoder = new TextDecoder();
  while (pos + 8 <= end) {
    const name = String.fromCharCode(...bytes.subarray(pos, pos + 4));
    const length = view.getUint32(pos + 4, true);
    const payload = bytes.subarray(pos + 8, pos + 8 + length);
    if (payload.length !== length) throw new Error(`truncated section ${name}`);
    applySection(psx, name, payload, decoder);
    pos += 8 + length;
  }
}
function applySection(psx, name, payload, decoder) {
  const parse = () => JSON.parse(decoder.decode(payload));
  switch (name) {
    case 'BUS ':
      psx.bus.ram.set(payload.subarray(0, psx.bus.ram.length));
      return;
    case 'SCRA':
      psx.bus.scratch.set(payload.subarray(0, psx.bus.scratch.length));
      return;
    case 'CPU ':
      psx.cpu.restore(parse());
      return;
    case 'GTE ':
      psx.gte.restore(parse());
      return;
    case 'VRAM': {
      const copy = new Uint8Array(payload);
      psx.gpu.vram = new Uint16Array(copy.buffer);
      return;
    }
    case 'GPU ': {
      const snap = parse();
      const vram = psx.gpu.vram;
      Object.assign(psx.gpu, snap);
      psx.gpu.vram = vram;
      psx.gpu.fifo = [];
      psx.gpu.vramTransfer = null;
      return;
    }
    case 'SPUR':
      psx.spu.ram.set(payload.subarray(0, psx.spu.ram.length));
      return;
    case 'SPU ': {
      const snap = parse();
      snap.ram = psx.spu.ram;
      psx.spu.restore(snap);
      return;
    }
    case 'CD  ':
      psx.cdrom.restore(parse());
      return;
    case 'DMA ':
      psx.dma.restore(parse());
      return;
    case 'TIMR':
      psx.timers.restore(parse());
      return;
    case 'CARD':
      psx.sio0.card.data.set(payload.subarray(0, psx.sio0.card.data.length));
      return;
    case 'SIO ': {
      const snap = parse();
      psx.sio0.pad.buttons = snap.buttons;
      psx.sio0.pad.analog = snap.analog;
      psx.sio0.card.flag = snap.cardFlag;
      psx.bus.iStat = snap.iStat;
      psx.bus.iMask = snap.iMask;
      psx.frameCount = snap.frameCount;
      return;
    }
    default:
      return;
  }
}
export function makeExeHeader({ entry, loadAddr, loadSize, gp = 0, stack = 0x801ffff0 }) {
  const header = new Uint8Array(2048);
  const magic = 'PS-X EXE';
  for (let i = 0; i < magic.length; i++) header[i] = magic.charCodeAt(i);
  const view = new DataView(header.buffer);
  view.setUint32(0x10, entry >>> 0, true);
  view.setUint32(0x14, gp >>> 0, true);
  view.setUint32(0x18, loadAddr >>> 0, true);
  view.setUint32(0x1c, loadSize >>> 0, true);
  view.setUint32(0x30, stack >>> 0, true);
  view.setUint32(0x34, 0, true);
  return header;
}
