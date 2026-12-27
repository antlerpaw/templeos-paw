import { SAVE_MAGIC, SAVE_VERSION } from "./constants.mjs";
import { ByteReader, ByteWriter, bytesEqual, crc32 } from "./util.mjs";

const SECTION = {
  CPU: 1, MEMORY_META: 2, RAM: 3, VRAM: 4, OAM: 5,
  IO: 6, VIDEO: 7, AUDIO: 8, INPUT: 9, FRAMEBUFFER: 10,
};
function writeSection(writer, id, payload) {
  writer.u8(id);
  writer.u32le(payload.length);
  writer.u32le(crc32(payload));
  writer.bytes(payload);
}
function cpuPayload(cpu) {
  const s = cpu.snapshot();
  const writer = new ByteWriter(64);
  writer.u8(s.a); writer.u8(s.b); writer.u8(s.c); writer.u8(s.d);
  writer.u8(s.e); writer.u8(s.h); writer.u8(s.l); writer.u8(s.f);
  writer.u16le(s.sp); writer.u16le(s.pc);
  writer.u16le(s.ix); writer.u16le(s.iy);
  writer.u8(s.ime ? 1 : 0);
  writer.u8(s.halted ? 1 : 0);
  writer.u8(s.stopped ? 1 : 0);
  writer.u32le(s.cycles >>> 0);
  writer.u32le(s.instructions >>> 0);
  writer.u8(s.irqFlag); writer.u8(s.irqEnable);
  writer.u8(s.timerDiv); writer.u8(s.timerCount);
  writer.u8(s.timerModulo); writer.u8(s.timerCtrl);
  writer.u32le(s.rngState >>> 0);
  return writer.toBytes();
}
function readCpuPayload(payload) {
  const reader = new ByteReader(payload);
  return {
    a: reader.u8(), b: reader.u8(), c: reader.u8(), d: reader.u8(),
    e: reader.u8(), h: reader.u8(), l: reader.u8(), f: reader.u8(),
    sp: reader.u16le(), pc: reader.u16le(),
    ix: reader.u16le(), iy: reader.u16le(),
    ime: reader.u8() !== 0, halted: reader.u8() !== 0,
    stopped: reader.u8() !== 0,
    cycles: reader.u32le(), instructions: reader.u32le(),
    irqFlag: reader.u8(), irqEnable: reader.u8(),
    timerDiv: reader.u8(), timerCount: reader.u8(),
    timerModulo: reader.u8(), timerCtrl: reader.u8(),
    rngState: reader.u32le(),
  };
}
function videoPayload(video) {
  const s = video.snapshot();
  const writer = new ByteWriter(128);
  writer.u8(s.ctrl); writer.u8(s.status);
  writer.u8(s.scrollX); writer.u8(s.scrollY);
  writer.u8(s.scanline); writer.u8(s.scanlineCmp);
  writer.u8(s.bgPaletteMap); writer.u8(s.spritePaletteMap);
  writer.u8(s.windowX); writer.u8(s.windowY);
  writer.u32le(s.frame >>> 0);
  writer.u16le(s.dot);
  writer.u8(s.mode);
  for (const [r, g, b] of s.palette) {
    writer.u8(r); writer.u8(g); writer.u8(b);
  }
  return writer.toBytes();
}
function readVideoPayload(payload, framebuffer) {
  const reader = new ByteReader(payload);
  const state = {
    ctrl: reader.u8(), status: reader.u8(),
    scrollX: reader.u8(), scrollY: reader.u8(),
    scanline: reader.u8(), scanlineCmp: reader.u8(),
    bgPaletteMap: reader.u8(), spritePaletteMap: reader.u8(),
    windowX: reader.u8(), windowY: reader.u8(),
    frame: reader.u32le(), dot: reader.u16le(), mode: reader.u8(),
    palette: [],
    framebuffer,
  };
  for (let i = 0; i < 16; i++) {
    state.palette.push([reader.u8(), reader.u8(), reader.u8()]);
  }
  return state;
}
function audioPayload(audio) {
  const s = audio.snapshot();
  const writer = new ByteWriter(256);
  writer.u8(s.enabled ? 1 : 0);
  writer.u8(Math.round(s.masterVolume * 255));
  writer.u8(s.beeperLevel);
  writer.u8(s.frameCounter);
  for (const ch of s.channels) {
    writer.u16le(Math.round(ch.frequency));
    writer.u8(ch.duty); writer.u8(ch.volume);
    writer.u8(ch.envVolume); writer.u8(ch.envPeriod);
    writer.u8(ch.envDirection > 0 ? 1 : 0);
    writer.u8(ch.enabled ? 1 : 0);
    writer.u8(ch.length); writer.u8(ch.lengthEnabled ? 1 : 0);
  }
  writer.u8(s.noise.volume); writer.u8(s.noise.envVolume);
  writer.u8(s.noise.enabled ? 1 : 0);
  writer.u16le(s.noise.lfsr);
  writer.u8(s.noise.clockShift);
  return writer.toBytes();
}
function readAudioPayload(payload, audio) {
  const reader = new ByteReader(payload);
  const state = audio.snapshot();
  state.enabled = reader.u8() !== 0;
  state.masterVolume = reader.u8() / 255;
  state.beeperLevel = reader.u8();
  state.frameCounter = reader.u8();
  for (const ch of state.channels) {
    ch.frequency = reader.u16le();
    ch.duty = reader.u8(); ch.volume = reader.u8();
    ch.envVolume = reader.u8(); ch.envPeriod = reader.u8();
    ch.envDirection = reader.u8() ? 1 : -1;
    ch.enabled = reader.u8() !== 0;
    ch.length = reader.u8(); ch.lengthEnabled = reader.u8() !== 0;
  }
  state.noise.volume = reader.u8();
  state.noise.envVolume = reader.u8();
  state.noise.enabled = reader.u8() !== 0;
  state.noise.lfsr = reader.u16le();
  state.noise.clockShift = reader.u8();
  return state;
}
function inputPayload(input) {
  const s = input.snapshot();
  const writer = new ByteWriter(128);
  writer.u8(s.joypad); writer.u8(s.previousJoypad);
  writer.u8(s.selectGroup);
  writer.u32le(s.frame >>> 0);
  writer.u8(s.keyQueue.length);
  writer.bytes(Uint8Array.from(s.keyQueue));
  writer.bytes(Uint8Array.from(s.matrixRows));
  return writer.toBytes();
}
function readInputPayload(payload) {
  const reader = new ByteReader(payload);
  const joypad = reader.u8();
  const previousJoypad = reader.u8();
  const selectGroup = reader.u8();
  const frame = reader.u32le();
  const queueLength = reader.u8();
  const keyQueue = [...reader.bytes(queueLength)];
  const matrixRows = [...reader.bytes(8)];
  return { joypad, previousJoypad, selectGroup, frame, keyQueue, matrixRows };
}
export function serializeState(machine) {
  const writer = new ByteWriter(65536);
  writer.bytes(SAVE_MAGIC);
  writer.u8(SAVE_VERSION);
  writer.u8(0);
  writer.u16le(0);
  const memory = machine.memory.snapshot();
  const meta = new ByteWriter(16);
  meta.u8(memory.romBank); meta.u8(memory.ramBank);
  meta.u8(memory.vramBank); meta.u8(memory.ramEnabled ? 1 : 0);
  writeSection(writer, SECTION.CPU, cpuPayload(machine.cpu));
  writeSection(writer, SECTION.MEMORY_META, meta.toBytes());
  writeSection(writer, SECTION.RAM, memory.ram);
  writeSection(writer, SECTION.VRAM, memory.vram);
  writeSection(writer, SECTION.OAM, memory.oam);
  writeSection(writer, SECTION.IO, memory.ioStorage);
  writeSection(writer, SECTION.VIDEO, videoPayload(machine.video));
  writeSection(writer, SECTION.AUDIO, audioPayload(machine.audio));
  writeSection(writer, SECTION.INPUT, inputPayload(machine.input));
  writeSection(writer, SECTION.FRAMEBUFFER, machine.video.framebuffer);
  const body = writer.toBytes();
  const out = new ByteWriter(body.length + 4);
  out.bytes(body);
  out.u32le(crc32(body));
  return out.toBytes();
}
export function parseState(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  if (data.length < 12) throw new Error("savestate too small");
  if (!bytesEqual(data.subarray(0, 4), Uint8Array.from(SAVE_MAGIC))) {
    throw new Error("bad savestate magic");
  }
  const body = data.subarray(0, data.length - 4);
  const storedCrc = new ByteReader(data.subarray(data.length - 4)).u32le();
  if (crc32(body) !== storedCrc) throw new Error("savestate checksum mismatch");
  const reader = new ByteReader(body);
  reader.skip(4);
  const version = reader.u8();
  if (version !== SAVE_VERSION) throw new Error(`savestate version ${version}`);
  reader.u8();
  reader.u16le();
  const sections = new Map();
  while (!reader.eof()) {
    const id = reader.u8();
    const length = reader.u32le();
    const crc = reader.u32le();
    const payload = reader.bytes(length);
    if (crc32(payload) !== crc) {
      throw new Error(`savestate section ${id} checksum mismatch`);
    }
    sections.set(id, payload);
  }
  return { version, sections, checksum: storedCrc };
}
export function deserializeState(machine, bytes) {
  const { sections } = parseState(bytes);
  const required = [SECTION.CPU, SECTION.RAM, SECTION.VRAM, SECTION.VIDEO];
  for (const id of required) {
    if (!sections.has(id)) throw new Error(`missing savestate section ${id}`);
  }
  machine.cpu.restore(readCpuPayload(sections.get(SECTION.CPU)));
  const meta = sections.get(SECTION.MEMORY_META);
  const memoryState = machine.memory.snapshot();
  if (meta) {
    memoryState.romBank = meta[0];
    memoryState.ramBank = meta[1];
    memoryState.vramBank = meta[2];
    memoryState.ramEnabled = meta[3] !== 0;
  }
  memoryState.ram = sections.get(SECTION.RAM);
  memoryState.vram = sections.get(SECTION.VRAM);
  if (sections.has(SECTION.OAM)) memoryState.oam = sections.get(SECTION.OAM);
  if (sections.has(SECTION.IO)) memoryState.ioStorage = sections.get(SECTION.IO);
  machine.memory.restore(memoryState);
  const framebuffer = sections.get(SECTION.FRAMEBUFFER) ??
    machine.video.framebuffer;
  machine.video.restore(
    readVideoPayload(sections.get(SECTION.VIDEO), framebuffer));
  if (sections.has(SECTION.AUDIO)) {
    machine.audio.restore(
      readAudioPayload(sections.get(SECTION.AUDIO), machine.audio));
  }
  if (sections.has(SECTION.INPUT)) {
    machine.input.restore(readInputPayload(sections.get(SECTION.INPUT)));
  }
  return true;
}
export function stateInfo(bytes) {
  const parsed = parseState(bytes);
  const cpu = readCpuPayload(parsed.sections.get(SECTION.CPU));
  return {
    version: parsed.version,
    checksum: parsed.checksum,
    size: bytes.length,
    sections: [...parsed.sections.keys()],
    pc: cpu.pc,
    sp: cpu.sp,
    cycles: cpu.cycles,
    instructions: cpu.instructions,
  };
}
export class SaveSlots {
  constructor(machine, slots = 8) {
    this.machine = machine;
    this.slots = new Array(slots).fill(null);
  }
  save(slot) {
    this.checkSlot(slot);
    this.slots[slot] = serializeState(this.machine);
    return this.slots[slot].length;
  }
  load(slot) {
    this.checkSlot(slot);
    if (!this.slots[slot]) throw new Error(`empty save slot ${slot}`);
    return deserializeState(this.machine, this.slots[slot]);
  }
  has(slot) {
    this.checkSlot(slot);
    return this.slots[slot] !== null;
  }
  info(slot) {
    this.checkSlot(slot);
    return this.slots[slot] ? stateInfo(this.slots[slot]) : null;
  }
  clear(slot) {
    this.checkSlot(slot);
    this.slots[slot] = null;
  }
  exportSlot(slot) {
    this.checkSlot(slot);
    return this.slots[slot]?.slice() ?? null;
  }
  importSlot(slot, bytes) {
    this.checkSlot(slot);
    parseState(bytes);
    this.slots[slot] = Uint8Array.from(bytes);
  }
  checkSlot(slot) {
    if (slot < 0 || slot >= this.slots.length) {
      throw new Error(`save slot out of range ${slot}`);
    }
  }
}
