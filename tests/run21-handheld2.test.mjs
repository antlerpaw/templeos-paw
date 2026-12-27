import test from "node:test";
import assert from "node:assert/strict";
import {
  AssemblerError,
  Audio,
  BUTTON_A,
  BUTTON_RIGHT,
  CB_OPCODES,
  Cartridge,
  Handheld2,
  InputRecorder,
  Joypad,
  OPCODES,
  Timer,
  InterruptController,
  assemble,
  assembleToCartridge,
  buildCartridge,
  crc32,
  decodeSavestate,
  disassembleBytes,
  encodeSavestate,
  formatDisassembly,
  headerChecksum,
  hexDump,
  parseHeader,
  rgb555ToRgb888,
  rgb888ToRgb555,
  rleDecode,
  rleEncode,
} from "../src/handheld2/index.mjs";
function machineFromSource(source, options = {}) {
  const { rom, symbols } = assembleToCartridge(source, { title: "HH2TEST", ...options });
  const machine = new Handheld2({ rom });
  return { machine, rom, symbols };
}
function runSource(source, cycles = 4000, options = {}) {
  const context = machineFromSource(source, options);
  context.machine.runCycles(cycles);
  return context;
}
test("constants helpers: crc32 and rgb555 roundtrip", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  assert.equal(rgb555ToRgb888(0x7fff), 0xffffff);
  assert.equal(rgb555ToRgb888(0x001f), 0xff0000);
  assert.equal(rgb888ToRgb555(0xffffff), 0x7fff);
});
test("opcode tables are complete", () => {
  assert.equal(OPCODES.length, 256);
  assert.equal(CB_OPCODES.length, 256);
  assert.ok(OPCODES.every((info) => info && info.pattern.length > 0));
  assert.ok(CB_OPCODES.every((info) => info && info.bytes === 2));
  assert.equal(OPCODES[0x76].mnemonic, "HALT");
  assert.equal(CB_OPCODES[0x7c].pattern, "BIT 7,H");
});
test("assembler: labels, expressions, directives, macros, local labels", () => {
  const result = assemble(`
VALUE EQU $10
MACRO LOADVAL reg, val
  ld reg, val
ENDM
main:
  LOADVAL b, VALUE + 2
  jr .skip
  ld a, 1
.skip:
  ld a, LOW(main)
  ld c, HIGH(main)
  ld d, 'A'
  ld e, %1010
  db "Hi", 0
  dw main
  ds 3, $ff
  align 16
after:
  nop
`);
  assert.equal(result.bytes[0], 0x06);
  assert.equal(result.bytes[1], 0x12);
  assert.equal(result.symbols.get("main"), 0x150);
  assert.ok(result.symbols.has("main.skip"));
  assert.ok(result.symbols.get("after") % 16 === 0);
  const text = Buffer.from(result.bytes).toString("latin1");
  assert.ok(text.includes("Hi"));
});
test("assembler: many instruction forms encode correctly", () => {
  const result = assemble(`
  ld bc, $1234
  ld (hl+), a
  ld a, (hl-)
  push af
  pop hl
  call nz, $0200
  jp c, $0300
  ret z
  rst $18
  bit 7, h
  res 0, (hl)
  set 3, a
  sla b
  swap (hl)
  ldh ($44), a
  ldh a, ($ff00 + $44)
  ld hl, sp+5
  ld hl, sp-2
  add sp, -8
  stop
  ei
  di
  reti
`);
  const bytes = [...result.bytes];
  assert.deepEqual(bytes.slice(0, 3), [0x01, 0x34, 0x12]);
  assert.ok(bytes.includes(0x22));
  assert.ok(bytes.includes(0x3a));
  assert.ok(bytes.includes(0xf5));
  assert.ok(bytes.includes(0xe1));
  assert.ok(bytes.includes(0xc4));
  assert.ok(bytes.includes(0xda));
  assert.ok(bytes.includes(0xc8));
  assert.ok(bytes.includes(0xdf));
  const cbIndex = bytes.indexOf(0xcb);
  assert.equal(bytes[cbIndex + 1], 0x7c);
  assert.ok(bytes.includes(0xf8));
  assert.ok(bytes.includes(0x10));
});
test("assembler reports line numbers for bad instructions", () => {
  assert.throws(
    () => assemble("nop\nfrobnicate a, b\n"),
    (error) => error instanceof AssemblerError && error.line === 2,
  );
  assert.throws(() => assemble("jr $9000\n"), /out of range/);
});
test("disassembler formats code and branch targets", () => {
  const { bytes } = assemble("main: ld a, $2a\njr main\ncall $0200\nret\n");
  const instructions = disassembleBytes(bytes, 0x150);
  assert.equal(instructions[0].text, "LD A,$2A");
  assert.equal(instructions[1].target, 0x150);
  const formatted = formatDisassembly(instructions, { showCycles: true });
  assert.match(formatted, /loc_0150:/);
  assert.match(formatted, /CALL \$0200/);
  assert.match(hexDump(new Uint8Array([0x41, 0x42]), 0xc000), /\|AB\|/);
});
test("cpu arithmetic, flags and DAA", () => {
  const { machine } = runSource(`
    ld a, $15
    add a, $27
    daa
    ld ($c000), a
    ld a, $ff
    add a, 1
    ld ($c001), a
    jr $
  `, 500);
  assert.equal(machine.bus.read(0xc000), 0x42);
  assert.equal(machine.bus.read(0xc001), 0x00);
  assert.equal(machine.cpu.flagZ, true);
  assert.equal(machine.cpu.flagC, true);
});
test("cpu CB operations and bit manipulation", () => {
  const { machine } = runSource(`
    ld b, $81
    sla b
    ld a, b
    ld ($c000), a
    swap b
    bit 5, b
    jr z, fail
    res 5, b
    set 3, b
    ld a, b
    ld ($c001), a
    jr done
fail:
    ld a, $ee
    ld ($c001), a
done:
    jr $
  `, 500);
  assert.equal(machine.bus.read(0xc000), 0x02);
  assert.equal(machine.bus.read(0xc001), 0x08);
});
test("cpu stack, call/return and 16-bit arithmetic", () => {
  const { machine } = runSource(`
    ld sp, $d000
    ld hl, $0fff
    ld bc, $0001
    add hl, bc
    push hl
    call double_a
    ld ($c000), a
    pop bc
    ld a, b
    ld ($c001), a
    ld a, c
    ld ($c002), a
    jr $
double_a:
    ld a, 21
    add a, a
    ret
  `, 500);
  assert.equal(machine.bus.read(0xc000), 42);
  assert.equal(machine.bus.read(0xc001), 0x10);
  assert.equal(machine.bus.read(0xc002), 0x00);
});
test("cpu ADD SP,e8 flags", () => {
  const { machine } = runSource("ld sp, $fff8\nadd sp, 8\njr $", 200);
  assert.equal(machine.cpu.sp, 0x0000);
  assert.equal(machine.cpu.flagZ, false);
  assert.equal(machine.cpu.flagH, true);
  assert.equal(machine.cpu.flagC, true);
});
test("cpu loop sums 1..10", () => {
  const { machine } = runSource(`
    ld b, 10
    xor a
loop:
    add a, b
    dec b
    jr nz, loop
    ld ($c000), a
    jr $
  `, 1000);
  assert.equal(machine.bus.read(0xc000), 55);
});
test("cpu illegal opcode throws in strict mode", () => {
  const { rom } = assembleToCartridge("db $d3\n", { title: "BAD" });
  const machine = new Handheld2({ rom });
  assert.throws(() => machine.runCycles(200), /illegal opcode/);
  machine.cpu.strictIllegal = false;
  machine.cpu.pc = 0x150;
  assert.equal(machine.stepInstruction(), 4);
});
test("interrupts dispatch through the vector and RETI returns", () => {
  const handler = assemble("push af\nld a, ($c000)\ninc a\nld ($c000), a\npop af\nreti\n", { origin: 0x40 });
  const { rom } = assembleToCartridge(`
    ld a, 1
    ld ($ffff), a
    ei
    nop
    nop
loop:
    jr loop
  `, { title: "IRQ" });
  rom.set(handler.bytes, 0x40);
  const machine = new Handheld2({ rom });
  machine.runCycles(600);
  assert.equal(machine.bus.read(0xc000), 1);
  assert.equal(machine.cpu.ime, true);
});
test("HALT wakes on a pending interrupt even with IME off", () => {
  const { machine } = machineFromSource(`
    di
    xor a
    ldh ($0f), a
    ld a, 1
    ld ($ffff), a
    halt
    ld a, $77
    ld ($c000), a
    jr $
  `);
  machine.runCycles(300);
  assert.equal(machine.cpu.halted, true);
  machine.bus.write(0xff0f, 1);
  machine.runCycles(300);
  assert.equal(machine.bus.read(0xc000), 0x77);
});
test("memory: WRAM banking, echo RAM, HRAM", () => {
  const { machine } = machineFromSource("jr $");
  machine.bus.write(0xff70, 2);
  machine.bus.write(0xd000, 0xaa);
  machine.bus.write(0xff70, 3);
  machine.bus.write(0xd000, 0xbb);
  machine.bus.write(0xff70, 2);
  assert.equal(machine.bus.read(0xd000), 0xaa);
  machine.bus.write(0xc123, 0x5a);
  assert.equal(machine.bus.read(0xe123), 0x5a);
  machine.bus.write(0xff80, 0x99);
  assert.equal(machine.bus.read(0xff80), 0x99);
  assert.equal(machine.bus.read(0xfea0), 0xff);
  assert.equal(machine.bus.regionName(0xff80), "HRAM");
});
test("memory: VRAM banking", () => {
  const { machine } = machineFromSource("jr $");
  machine.video.mode = 0;
  machine.bus.write(0xff4f, 1);
  machine.bus.write(0x8000, 0x11);
  machine.bus.write(0xff4f, 0);
  machine.bus.write(0x8000, 0x22);
  assert.equal(machine.bus.read(0x8000), 0x22);
  machine.bus.write(0xff4f, 1);
  assert.equal(machine.bus.read(0x8000), 0x11);
});
test("cartridge header parsing and checksums", () => {
  const rom = buildCartridge({
    code: new Uint8Array([0x00, 0x18, 0xfe]),
    title: "PAW QUEST",
    type: 0x1b,
    ramSize: 32768,
    colorMode: "color-enhanced",
  });
  const header = parseHeader(rom);
  assert.equal(header.title, "PAW QUEST");
  assert.equal(header.mbc, "paw5");
  assert.equal(header.hasBattery, true);
  assert.equal(header.headerChecksumOk, true);
  assert.equal(header.globalChecksumOk, true);
  assert.equal(headerChecksum(rom), rom[0x14d]);
  const broken = new Uint8Array(rom);
  broken[0x104] ^= 0xff;
  assert.throws(() => new Cartridge(broken), /magic/);
});
test("cartridge PAW5 ROM banking and RAM enable", () => {
  const rom = buildCartridge({
    code: new Uint8Array([0x18, 0xfe]),
    title: "BANK",
    type: 0x1b,
    ramSize: 32768,
    romSize: 0x80000,
    extraBanks: { 2: new Uint8Array([0xab]), 17: new Uint8Array([0xcd]) },
  });
  const { machine } = { machine: new Handheld2({ rom }) };
  assert.equal(machine.bus.read(0xa000), 0xff);
  machine.bus.write(0x0000, 0x0a);
  machine.bus.write(0xa000, 0x42);
  assert.equal(machine.bus.read(0xa000), 0x42);
  machine.bus.write(0x2000, 2);
  assert.equal(machine.bus.read(0x4000), 0xab);
  machine.bus.write(0x2000, 17);
  assert.equal(machine.bus.read(0x4000), 0xcd);
  machine.bus.write(0x4000, 3);
  machine.bus.write(0xa000, 0x99);
  machine.bus.write(0x4000, 0);
  assert.equal(machine.bus.read(0xa000), 0x42);
  const saved = machine.dumpBatteryRam();
  machine.bus.write(0xa000, 0x00);
  machine.loadBatteryRam(saved);
  assert.equal(machine.bus.read(0xa000), 0x42);
});
test("cartridge PAW1 banking mode and PAW2 nibble RAM", () => {
  const paw1Rom = buildCartridge({
    code: new Uint8Array([0x18, 0xfe]),
    title: "PAW1",
    type: 0x03,
    ramSize: 32768,
    romSize: 0x100000,
    extraBanks: { 33: new Uint8Array([0x5c]) },
  });
  const paw1 = new Handheld2({ rom: paw1Rom });
  paw1.bus.write(0x2000, 1);
  paw1.bus.write(0x4000, 1);
  assert.equal(paw1.bus.read(0x4000), 0x5c);
  const paw2Rom = buildCartridge({
    code: new Uint8Array([0x18, 0xfe]),
    title: "PAW2",
    type: 0x06,
    romSize: 0x10000,
  });
  const paw2 = new Handheld2({ rom: paw2Rom });
  paw2.bus.write(0x0000, 0x0a);
  paw2.bus.write(0xa000, 0xab);
  assert.equal(paw2.bus.read(0xa000), 0xfb);
});
test("cartridge PAW3 real-time clock latch", () => {
  const rom = buildCartridge({
    code: new Uint8Array([0x18, 0xfe]),
    title: "RTC",
    type: 0x10,
    ramSize: 8192,
    romSize: 0x80000,
  });
  const machine = new Handheld2({ rom });
  machine.bus.write(0x0000, 0x0a);
  machine.bus.write(0x4000, 0x08);
  machine.bus.write(0xa000, 30);
  machine.bus.write(0x6000, 0);
  machine.bus.write(0x6000, 1);
  assert.equal(machine.bus.read(0xa000), 30);
  machine.cartridge.tickRtc(31);
  assert.equal(machine.bus.read(0xa000), 30);
  machine.bus.write(0x6000, 0);
  machine.bus.write(0x6000, 1);
  assert.equal(machine.bus.read(0xa000), 1);
  machine.bus.write(0x4000, 0x09);
  assert.equal(machine.bus.read(0xa000), 1);
});
test("video renders background tiles with color palettes", () => {
  const { machine } = machineFromSource("jr $");
  machine.video.encodeTile(new Uint8Array(64).fill(3), 1, 0);
  machine.video.vram[0x1800] = 1;
  machine.video.renderFrameNow();
  assert.equal(machine.video.getPixel(0, 0), 0x000000);
  assert.equal(machine.video.getPixel(8, 0), 0xffffff);
  const rgba = machine.framebufferRgba();
  assert.equal(rgba.length, 160 * 144 * 4);
  assert.equal(rgba[3], 0xff);
});
test("video scrolling, window and mono palettes", () => {
  const { machine } = machineFromSource("jr $");
  machine.video.encodeTile(new Uint8Array(64).fill(3), 1, 0);
  machine.video.vram[0x1801] = 1;
  machine.video.scx = 8;
  machine.video.renderFrameNow();
  assert.equal(machine.video.getPixel(0, 0), 0x000000);
  machine.video.scx = 0;
  machine.video.vram[0x1c00] = 1;
  machine.video.lcdc = 0x91 | 0x20 | 0x40;
  machine.video.wy = 0;
  machine.video.wx = 7;
  machine.video.renderFrameNow();
  assert.equal(machine.video.getPixel(0, 0), 0x000000);
  machine.video.colorMode = false;
  machine.video.lcdc = 0x91;
  machine.video.bgp = 0xe4;
  machine.video.vram[0x1800] = 1;
  machine.video.renderFrameNow();
  assert.equal(machine.video.getPixel(0, 0), 0x183018);
});
test("video sprites: priority, flip and 8x16", () => {
  const { machine } = machineFromSource("jr $");
  const half = new Uint8Array(64);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 4; x += 1) half[y * 8 + x] = 3;
  }
  machine.video.encodeTile(half, 1, 0);
  machine.video.encodeTile(new Uint8Array(64).fill(3), 2, 0);
  machine.video.oam.set([16, 8, 1, 0x00], 0);
  machine.video.lcdc = 0x93;
  machine.video.renderFrameNow();
  assert.equal(machine.video.getPixel(0, 0), 0xff0000);
  assert.equal(machine.video.getPixel(7, 0), 0xffffff);
  machine.video.oam[3] = 0x20;
  machine.video.renderFrameNow();
  assert.equal(machine.video.getPixel(0, 0), 0xffffff);
  assert.equal(machine.video.getPixel(7, 0), 0xff0000);
  machine.video.vram[0x1800] = 2;
  machine.video.oam[3] = 0x80;
  machine.video.renderFrameNow();
  assert.equal(machine.video.getPixel(7, 0), 0x000000);
  const info = machine.video.spriteInfo(0);
  assert.equal(info.behindBg, true);
  assert.equal(info.tile, 1);
});
test("video timing raises VBlank and STAT LYC interrupts", () => {
  const { machine } = machineFromSource("jr $");
  machine.bus.write(0xff0f, 0);
  machine.runFrame();
  assert.equal(machine.video.frameCount, 1);
  assert.equal(machine.bus.interrupts.flagRegister & 1, 1);
  machine.bus.write(0xff0f, 0);
  machine.video.ly = 0;
  machine.bus.write(0xff45, 0);
  machine.bus.write(0xff41, 0x40);
  assert.equal(machine.bus.interrupts.flagRegister & 2, 2);
});
test("tile encode/decode roundtrip", () => {
  const { machine } = machineFromSource("jr $");
  const pixels = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) pixels[i] = i % 4;
  machine.video.encodeTile(pixels, 5, 1);
  assert.deepEqual([...machine.video.decodeTile(5, 1)], [...pixels]);
});
test("audio square channel trigger, status and samples", () => {
  const audio = new Audio();
  audio.writeRegister(0xff26, 0x80);
  audio.writeRegister(0xff11, 0x80);
  audio.writeRegister(0xff12, 0xf0);
  audio.writeRegister(0xff13, 0x00);
  audio.writeRegister(0xff14, 0x87);
  assert.equal(audio.channel1.enabled, true);
  assert.equal(audio.readStatus() & 1, 1);
  assert.equal(audio.channel1.frequencyHz(), 512);
  audio.step(44100);
  const samples = audio.drainSamples();
  assert.ok(samples.length > 100);
  assert.ok([...samples].some((sample) => Math.abs(sample) > 0.001));
});
test("audio envelope, length counter and sweep overflow", () => {
  const audio = new Audio();
  audio.writeRegister(0xff26, 0x80);
  audio.writeRegister(0xff11, 0xbf);
  audio.writeRegister(0xff12, 0xf1);
  audio.writeRegister(0xff13, 0x00);
  audio.writeRegister(0xff14, 0x87);
  audio.step(8192 * 8);
  assert.equal(audio.channel1.envelope.volume, 14);
  const lengthAudio = new Audio();
  lengthAudio.writeRegister(0xff26, 0x80);
  lengthAudio.writeRegister(0xff16, 0x3f);
  lengthAudio.writeRegister(0xff17, 0xf0);
  lengthAudio.writeRegister(0xff19, 0xc7);
  assert.equal(lengthAudio.channel2.enabled, true);
  lengthAudio.step(8192);
  assert.equal(lengthAudio.channel2.enabled, false);
  const sweepAudio = new Audio();
  sweepAudio.writeRegister(0xff26, 0x80);
  sweepAudio.writeRegister(0xff10, 0x11);
  sweepAudio.writeRegister(0xff12, 0xf0);
  sweepAudio.writeRegister(0xff13, 0x00);
  sweepAudio.writeRegister(0xff14, 0x87);
  assert.equal(sweepAudio.channel1.enabled, false);
});
test("audio wave and noise channels, WAV export, power off", () => {
  const audio = new Audio();
  audio.writeRegister(0xff26, 0x80);
  audio.writeRegister(0xff1a, 0x80);
  audio.writeRegister(0xff1c, 0x20);
  audio.writeRegister(0xff1d, 0x00);
  audio.writeRegister(0xff1e, 0x87);
  assert.equal(audio.channel3.enabled, true);
  assert.equal(audio.readStatus() & 4, 4);
  audio.writeRegister(0xff21, 0xf0);
  audio.writeRegister(0xff22, 0x00);
  audio.writeRegister(0xff23, 0x80);
  assert.equal(audio.channel4.enabled, true);
  const lfsrBefore = audio.channel4.lfsr;
  audio.step(2000);
  assert.notEqual(audio.channel4.lfsr, lfsrBefore);
  const wav = audio.encodeWav(new Float32Array([0, 0, 0.5, -0.5]));
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), "RIFF");
  assert.equal(wav.length, 44 + 8);
  audio.writeRegister(0xff26, 0x00);
  assert.equal(audio.powered, false);
  assert.equal(audio.readStatus() & 0x80, 0);
});
test("joypad register selection and interrupt", () => {
  const { machine } = machineFromSource("jr $");
  machine.bus.write(0xff0f, 0);
  machine.bus.write(0xff00, 0x20);
  machine.setButton(BUTTON_RIGHT, true);
  assert.equal(machine.bus.read(0xff00), 0xee);
  assert.equal(machine.bus.interrupts.flagRegister & 0x10, 0x10);
  machine.bus.write(0xff00, 0x10);
  machine.setButton(BUTTON_A, true);
  assert.equal(machine.bus.read(0xff00), 0xde);
  assert.deepEqual(machine.bus.joypad.pressedNames(), ["RIGHT", "A"]);
  const pad = new Joypad();
  assert.equal(pad.handleKey("ArrowUp", true), true);
  assert.equal(pad.handleKey("KeyQ", true), false);
});
test("input recorder compression, bytes and machine playback", () => {
  const recorder = new InputRecorder();
  recorder.startRecording();
  recorder.recordFrame(0x10);
  recorder.recordFrame(0x10);
  recorder.recordFrame(0x00);
  recorder.stopRecording();
  assert.deepEqual(recorder.compress(), [
    { mask: 0x10, count: 2 },
    { mask: 0x00, count: 1 },
  ]);
  const restored = InputRecorder.fromBytes(recorder.toBytes());
  assert.deepEqual(restored.frames, [0x10, 0x10, 0x00]);
  const { machine } = machineFromSource("jr $");
  machine.inputRecorder.frames = [0x10, 0x00];
  machine.inputRecorder.startPlayback();
  machine.runFrame();
  assert.equal(machine.bus.joypad.getMask(), 0x10);
  machine.runFrame();
  assert.equal(machine.bus.joypad.getMask(), 0x00);
});
test("timer overflow reloads modulo and interrupts", () => {
  const interrupts = new InterruptController();
  const timer = new Timer(interrupts);
  timer.divider = 0;
  timer.counter = 0xff;
  timer.modulo = 0x42;
  timer.control = 0x05;
  timer.step(16);
  timer.step(4);
  assert.equal(timer.counter, 0x42);
  assert.equal(interrupts.flagRegister & 4, 4);
  assert.equal(timer.frequencyHz(), 262144);
  timer.writeDivider();
  assert.equal(timer.readDivider(), 0);
});
test("serial transfer without a peer reads ones and interrupts", () => {
  const { machine } = runSource(`
    ld a, $a5
    ldh ($01), a
    ld a, $81
    ldh ($02), a
loop:
    ldh a, ($02)
    bit 7, a
    jr nz, loop
    ldh a, ($01)
    ld ($c000), a
    jr $
  `, 20000);
  assert.equal(machine.bus.read(0xc000), 0xff);
  assert.deepEqual(machine.serialOutput, [0xff]);
});
test("serial link exchanges bytes between two machines", () => {
  const a = machineFromSource(`
    ld a, $a5
    ldh ($01), a
    ld a, $81
    ldh ($02), a
    jr $
  `).machine;
  const b = machineFromSource("jr $").machine;
  a.connectSerial(b);
  b.bus.serial.writeData(0x3c);
  b.bus.serial.writeControl(0x81);
  a.runCycles(20000);
  assert.equal(a.bus.serial.readData(), 0x3c);
  assert.equal(b.bus.serial.readData(), 0xa5);
  assert.deepEqual(a.serialOutput, [0x3c]);
  a.disconnectSerial();
  assert.equal(b.bus.serial.peer, null);
});
test("DMA copies to OAM and HDMA copies a block to VRAM", () => {
  const { machine } = machineFromSource("jr $");
  for (let i = 0; i < 160; i += 1) machine.bus.write(0xc000 + i, i ^ 0x5a);
  machine.bus.write(0xff46, 0xc0);
  assert.equal(machine.video.oam[0], 0x5a);
  assert.equal(machine.video.oam[159], 159 ^ 0x5a);
  for (let i = 0; i < 16; i += 1) machine.bus.write(0xc100 + i, 0xa0 + i);
  machine.bus.write(0xff51, 0xc1);
  machine.bus.write(0xff52, 0x00);
  machine.bus.write(0xff53, 0x00);
  machine.bus.write(0xff54, 0x00);
  machine.bus.write(0xff55, 0x00);
  assert.equal(machine.video.vram[0], 0xa0);
  assert.equal(machine.video.vram[15], 0xaf);
});
test("savestate roundtrip restores cpu, memory and video", () => {
  const { machine } = runSource(`
    ld a, $42
    ld ($c000), a
    ld b, 7
    jr $
  `, 500);
  machine.video.vram[0x1800] = 9;
  const state = machine.saveState();
  const info = machine.inspectState(state);
  assert.equal(info.title, "HH2TEST");
  assert.ok(info.sections.includes("cpu"));
  machine.cpu.a = 0;
  machine.bus.write(0xc000, 0);
  machine.video.vram[0x1800] = 0;
  machine.loadState(state);
  assert.equal(machine.cpu.a, 0x42);
  assert.equal(machine.bus.read(0xc000), 0x42);
  assert.equal(machine.video.vram[0x1800], 9);
});
test("savestate detects corruption and cartridge mismatch", () => {
  const { machine } = machineFromSource("jr $");
  const state = machine.saveState();
  const corrupted = new Uint8Array(state);
  corrupted[20] ^= 0xff;
  assert.throws(() => machine.loadState(corrupted), /CRC/);
  const other = machineFromSource("nop\njr $").machine;
  assert.throws(() => other.loadState(state), /different cartridge/);
  const decoded = decodeSavestate(state);
  assert.equal(decoded.meta.title, "HH2TEST");
  const reencoded = encodeSavestate(decoded, decoded.meta);
  assert.equal(decodeSavestate(reencoded).meta.fingerprint, decoded.meta.fingerprint);
});
test("RLE codec roundtrips runs and literals", () => {
  const data = new Uint8Array([1, 2, 3, ...new Array(100).fill(7), 9, 8, 7]);
  assert.deepEqual([...rleDecode(rleEncode(data), data.length)], [...data]);
  assert.deepEqual([...rleDecode(rleEncode(new Uint8Array(0)), 0)], []);
});
test("debugger breakpoints and watchpoints", () => {
  const { machine, symbols } = machineFromSource(`
    xor a
loop:
    inc a
    ld ($c000), a
    jr loop
  `);
  const dbg = machine.getDebugger();
  const bpId = dbg.addBreakpoint(symbols.get("loop"));
  const result = dbg.run(1000);
  assert.equal(result.reason, "breakpoint");
  assert.equal(machine.cpu.pc, symbols.get("loop"));
  assert.equal(dbg.listBreakpoints()[0].hitCount, 1);
  dbg.removeBreakpoint(bpId);
  dbg.addWatchpoint(0xc000, { kind: "write" });
  const watchResult = dbg.run(1000);
  assert.equal(watchResult.reason, "watchpoint");
  assert.equal(watchResult.hit.address, 0xc000);
});
test("debugger step over, step out, expressions and profile", () => {
  const { machine } = machineFromSource(`
    call sub
    ld a, 1
    ld ($c000), a
    jr $
sub:
    ld b, 5
    ret
  `);
  machine.runCycles(20);
  const dbg = machine.getDebugger();
  const over = dbg.stepOver(100);
  assert.equal(over.reason, "breakpoint");
  assert.equal(machine.cpu.b, 5);
  machine.bus.write(0xc010, 0x20);
  assert.equal(dbg.evaluateExpression("B + [$C010]"), 0x25);
  assert.equal(dbg.evaluateExpression("$10 + 2 * 3"), 0x16);
  dbg.setRegister("HL", 0xc000);
  assert.equal(machine.cpu.hl, 0xc000);
  dbg.profiling = true;
  dbg.run(10);
  const profile = dbg.profileReport();
  assert.ok(profile.totalInstructions >= 10);
  assert.match(dbg.disassembleAround(machine.cpu.pc), /\$[0-9A-F]{4}/);
  assert.match(dbg.dumpMemory(0xc000, 16), /\$C000/);
  assert.match(dbg.dumpStack(2), /SP\+00/);
  const summary = dbg.stateSummary();
  assert.equal(summary.cpu.pc, machine.cpu.pc);
});
test("debugger tracing records instruction lines", () => {
  const { machine } = machineFromSource("nop\nnop\njr $");
  const dbg = machine.getDebugger();
  dbg.startTracing(10);
  dbg.step();
  dbg.step();
  const trace = dbg.stopTracing();
  assert.equal(trace.length, 2);
  assert.match(trace[0], /NOP/);
});
test("machine runs frames, snapshots and double-speed switch", () => {
  const { machine } = runSource(`
    ld a, 1
    ldh ($4d), a
    stop
    ld a, $55
    ld ($c000), a
    jr $
  `, 1000);
  assert.equal(machine.bus.doubleSpeed, true);
  assert.equal(machine.bus.read(0xc000), 0x55);
  const before = machine.video.frameCount;
  machine.runFrames(2);
  assert.equal(machine.video.frameCount, before + 2);
  const snapshot = machine.snapshot();
  assert.equal(snapshot.title, "HH2TEST");
  assert.equal(snapshot.screen.width, 160);
  assert.ok(snapshot.cycleCount > 0);
});
test("boot ROM overlay runs then hands over to the cartridge", () => {
  const boot = assemble(`
    ld a, $99
    ld ($c000), a
    ds $fc - $
    ld a, 1
    ldh ($50), a
  `, { origin: 0 });
  const { rom } = assembleToCartridge("ld a, $77\nld ($c001), a\njr $", { title: "BOOT" });
  const machine = new Handheld2({ rom, bootRom: boot.bytes });
  assert.equal(machine.cpu.pc, 0);
  machine.runCycles(5000);
  assert.equal(machine.bus.read(0xc000), 0x99);
  assert.equal(machine.bus.read(0xc001), 0x77);
  assert.equal(machine.bus.bootRomEnabled, false);
});
test("a small demo program draws a tile and plays a note", () => {
  const { machine } = machineFromSource(`
    xor a
    ldh ($40), a
    ld a, $80
    ldh ($26), a
    ld a, $80
    ldh ($11), a
    ld a, $f0
    ldh ($12), a
    xor a
    ldh ($13), a
    ld a, $87
    ldh ($14), a
    ld hl, $8010
    ld b, 16
fill_tile:
    ld a, $ff
    ld (hl+), a
    dec b
    jr nz, fill_tile
    ld a, 1
    ld ($9800), a
    ld a, $91
    ldh ($40), a
    jr $
  `);
  machine.runFrame();
  assert.equal(machine.audio.channel1.enabled, true);
  machine.video.renderFrameNow();
  assert.equal(machine.video.getPixel(0, 0), 0x000000);
  assert.ok(machine.audio.bufferedFrames() > 0);
});
