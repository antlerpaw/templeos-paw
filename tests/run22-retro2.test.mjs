import { test } from "node:test";
import assert from "node:assert/strict";
import { RetroConsole, runHeadless } from "../src/retro2/index.mjs";
import { MemoryBus } from "../src/retro2/memory.mjs";
import { Cpu, OPCODES } from "../src/retro2/cpu.mjs";
import { Video, encodeTile, decodeTile, flipTileH, SCREEN_W, SCREEN_H } from "../src/retro2/video.mjs";
import { Audio, samplesToWav, analyzeSamples, NOTE_FREQUENCIES, frequencyToPeriod, periodToFrequency } from "../src/retro2/audio.mjs";
import { Cartridge, buildCartridgeImage, parseHeader, makeBlankPrg } from "../src/retro2/cartridge.mjs";
import { assemble, evaluateExpression } from "../src/retro2/assembler.mjs";
import { disassembleBytes, formatDisassembly, traceRecursive, buildControlFlowGraph } from "../src/retro2/disassembler.mjs";
import { serializeState, deserializeState, SavestateSlots, RewindBuffer, diffStates } from "../src/retro2/savestate.mjs";
import { Joypad, InputSystem, BUTTON_A, BUTTON_RIGHT, BUTTON_LEFT, encodeInputMovie, decodeInputMovie, scriptedInput } from "../src/retro2/input.mjs";
import { buildDemoRom, generatePlatformLevel, encodeLevelRle, decodeLevelRle, PhysicsBody, SpriteAnimator } from "../src/retro2/demo.mjs";
import { crc32, rleEncode, rleDecode, XorShift32, bcdToBinary, binaryToBcd } from "../src/retro2/util.mjs";

function machineWithProgram(source) {
  const assembled = assemble(source, { origin: 0xd000 });
  const prg = new Uint8Array(0x8000);
  prg.fill(0x01);
  prg.set(assembled.bytes, 0);
  prg[0x2ffc] = 0x00;
  prg[0x2ffd] = 0xd0;
  prg[0x2ffa] = 0x00;
  prg[0x2ffb] = 0xd0;
  prg[0x2ffe] = 0x00;
  prg[0x2fff] = 0xd0;
  const image = buildCartridgeImage({ prg, mapper: 0, title: "TEST" });
  const machine = new RetroConsole();
  machine.loadCartridge(image);
  return { machine, assembled };
}

test("util crc/rle/bcd/rng are deterministic", () => {
  assert.equal(crc32(new Uint8Array([1, 2, 3])), crc32(new Uint8Array([1, 2, 3])));
  const data = new Uint8Array([0, 0, 0, 0, 5, 6, 7, 7, 7, 7, 7, 1]);
  assert.deepEqual(Array.from(rleDecode(rleEncode(data), data.length)), Array.from(data));
  assert.equal(bcdToBinary(0x42), 42);
  assert.equal(binaryToBcd(99), 0x99);
  const a = new XorShift32(7);
  const b = new XorShift32(7);
  assert.equal(a.nextU32(), b.nextU32());
});

test("opcode table has unique codes and many mnemonics", () => {
  const codes = new Set(OPCODES.map((entry) => entry.opcode));
  assert.equal(codes.size, OPCODES.length);
  assert.ok(OPCODES.length >= 100);
  assert.ok(new Set(OPCODES.map((entry) => entry.mnemonic)).size >= 60);
});

test("cpu arithmetic, flags and branch loop sum 1..10", () => {
  const { machine } = machineWithProgram(`
    LDA #$00
    STA $10
    LDX #$0001
  loop:
    TXA
    ADD $10
    STA $10
    INX
    CPX #$000B
    BNE loop
    HALT
  `);
  const result = machine.runUntilHalt();
  assert.equal(result.halted, true);
  assert.equal(machine.bus.peek(0x10), 55);
});

test("cpu stack, jsr/rts and 16-bit registers", () => {
  const { machine } = machineWithProgram(`
    LDX #$1234
    PHX
    LDX #$0000
    PLX
    JSR double_a
    HALT
  double_a:
    LDA #$15
    ADD #$15
    RTS
  `);
  machine.runUntilHalt();
  assert.equal(machine.cpu.x, 0x1234);
  assert.equal(machine.cpu.a, 42);
});

test("cpu mul/div/mod and shifts", () => {
  const { machine } = machineWithProgram(`
    LDA #$0C
    MUL #$0B
    STA $20
    LDA #$64
    DIV #$07
    STA $21
    LDA #$64
    MOD #$07
    STA $22
    LDA #$81
    ASL A
    STA $23
    HALT
  `);
  machine.runUntilHalt();
  assert.equal(machine.bus.peek(0x20), 132);
  assert.equal(machine.bus.peek(0x21), 14);
  assert.equal(machine.bus.peek(0x22), 2);
  assert.equal(machine.bus.peek(0x23), 2);
  assert.equal(machine.cpu.flagC, true);
});

test("cpu indirect addressing modes", () => {
  const { machine } = machineWithProgram(`
    LDA #$34
    STA $30
    LDA #$02
    STA $31
    LDA #$77
    STA $0234
    LDY #$0000
    LDA ($30),Y
    STA $40
    HALT
  `);
  machine.runUntilHalt();
  assert.equal(machine.bus.peek(0x40), 0x77);
});

test("memory bus regions, dma, timer and search", () => {
  const bus = new MemoryBus();
  bus.write(0x0010, 0xab);
  assert.equal(bus.read(0x0010), 0xab);
  assert.equal(bus.regionOf(0x0010), "zero-page");
  assert.equal(bus.regionOf(0xc000), "video-io");
  bus.loadRam(0x1000, new Uint8Array([9, 8, 7, 6]));
  bus.write(0xc400, 0x00);
  bus.write(0xc401, 0x10);
  bus.write(0xc402, 0x00);
  bus.write(0xc403, 0x20);
  bus.write(0xc404, 0x04);
  bus.write(0xc405, 0x00);
  bus.write(0xc406, 0x01);
  assert.deepEqual([0, 1, 2, 3].map((i) => bus.peek(0x2000 + i)), [9, 8, 7, 6]);
  assert.deepEqual(bus.searchBytes(new Uint8Array([8, 7]), 0x1000, 0x1010), [0x1001]);
  bus.writeTimer(0xc302, 2);
  bus.writeTimer(0xc304, 1);
  for (let i = 0; i < 200; i += 1) bus.tick(16);
  assert.equal(bus.timer.irqPending, true);
  assert.match(bus.hexDump(0x1000, 16), /1000/);
});

test("video tile encode/decode/flip roundtrip", () => {
  const pixels = new Uint8Array(64);
  for (let i = 0; i < 64; i += 1) pixels[i] = i % 4;
  assert.deepEqual(Array.from(decodeTile(encodeTile(pixels))), Array.from(pixels));
  const flipped = flipTileH(pixels);
  assert.equal(flipped[0], pixels[7]);
});

test("video renders background text and sprite", () => {
  const video = new Video();
  video.loadFont(0x20);
  video.fillTilemap(video.tileForChar(" "));
  video.writeText(1, 1, "PAW");
  video.setTile(1, new Uint8Array(64).fill(3));
  video.setSprite(0, 16, 16, 1, 0);
  video.renderFrame();
  assert.equal(video.framebuffer.length, SCREEN_W * SCREEN_H);
  assert.ok(video.countColors().size >= 2);
  const ppm = video.framebufferToPpm();
  assert.equal(String.fromCharCode(ppm[0], ppm[1]), "P6");
});

test("video scroll, window and raster wave do not crash", () => {
  const video = new Video();
  video.loadFont();
  video.writeText(0, 0, "HELLO WORLD HELLO");
  video.scrollX = 13;
  video.scrollY = 5;
  video.windowEnabled = true;
  video.windowX = 100;
  video.windowY = 50;
  video.applyWaveScroll(4, 10);
  video.renderFrame();
  assert.equal(video.frame, 1);
  assert.notEqual(video.pixelAt(10, 10), undefined);
});

test("audio pulse note generates non-silent bounded samples and wav", () => {
  const audio = new Audio();
  audio.playNote("pulse1", "A4", 12, 2);
  audio.writeStatus(1);
  const samples = audio.generateSamples(4410);
  const analysis = analyzeSamples(samples);
  assert.ok(analysis.peak > 0.01);
  assert.ok(analysis.peak <= 1);
  assert.ok(analysis.zeroCrossings > 10);
  const wav = samplesToWav(samples);
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), "RIFF");
  assert.equal(wav.length, 44 + samples.length * 2);
});

test("audio triangle, noise, envelope and note tables", () => {
  assert.ok(Math.abs(NOTE_FREQUENCIES.A4 - 440) < 0.001);
  assert.ok(Math.abs(periodToFrequency(frequencyToPeriod(440)) - 440) < 5);
  const audio = new Audio();
  audio.playNote("triangle", "C4");
  audio.writeStatus(4);
  const tri = audio.generateSamples(2205);
  assert.ok(analyzeSamples(tri).peak > 0);
  audio.noise.writeControl(0x3f);
  audio.noise.writePeriod(4);
  audio.writeStatus(8);
  audio.noise.length.counter = 100;
  const noise = audio.generateSamples(2205);
  assert.equal(noise.length, 2205);
});

test("cartridge header build/parse and crc", () => {
  const prg = makeBlankPrg(2);
  const image = buildCartridgeImage({ prg, mapper: 2, title: "HELLO", battery: true });
  const header = parseHeader(image);
  assert.equal(header.title, "HELLO");
  assert.equal(header.mapper, 2);
  assert.equal(header.battery, true);
  const cart = new Cartridge(image);
  assert.equal(cart.verifyCrc(), true);
  assert.equal(cart.describe().mapperName, "UxROM-Paw");
  assert.throws(() => parseHeader(new Uint8Array([1, 2, 3])), /too small|bad magic/);
});

test("mapper UxROM bank switching and MMC3 scanline irq", () => {
  const prg = new Uint8Array(0x4000 * 4);
  for (let bank = 0; bank < 4; bank += 1) prg.fill(bank + 0x10, bank * 0x4000, (bank + 1) * 0x4000);
  const ux = Cartridge.build({ prg, mapper: 2, title: "UX" });
  assert.equal(ux.read(0, 0xd000), 0x10);
  ux.write(0, 2, 0xd000);
  assert.equal(ux.read(0, 0xd000), 0x12);
  assert.equal(ux.read(0x2000, 0xf000), 0x13);
  const mmc3 = Cartridge.build({ prg, mapper: 4, title: "M3" });
  mmc3.write(0, 0, 0xf000);
  mmc3.write(0, 1, 0xf001);
  mmc3.write(0, 1, 0xf801);
  mmc3.scanline();
  mmc3.scanline();
  assert.equal(mmc3.irqPending(), true);
});

test("mapper MMC1 serial writes and PawBank16", () => {
  const prg = new Uint8Array(0x4000 * 4);
  for (let bank = 0; bank < 4; bank += 1) prg.fill(bank + 0x20, bank * 0x4000, (bank + 1) * 0x4000);
  const mmc1 = Cartridge.build({ prg, mapper: 1, title: "M1" });
  for (const bit of [1, 0, 0, 0, 0]) mmc1.write(0, bit, 0xf800);
  assert.equal(mmc1.read(0, 0xd000), 0x21);
  const paw = Cartridge.build({ prg, mapper: 9, title: "PAW" });
  paw.write(0, 5, 0xd000);
  assert.equal(paw.read(0, 0xd000), 0x21);
});

test("assembler labels, expressions, directives and macros", () => {
  const result = assemble(`
    VALUE = $20 + 2
    .macro load_imm val
      LDA #val
    .endm
  start:
    load_imm VALUE
    STA $10
    .byte 1,2,<start,>start
    .word start
    .text "HI"
    .asciiz "OK"
    HALT
  `, { origin: 0xd000 });
  assert.equal(result.symbols.get("start"), 0xd000);
  assert.equal(result.bytes[1], 0x22);
  assert.ok(result.listing.length >= 5);
  assert.equal(evaluateExpression("2+3*4", new Map()), 14);
  assert.equal(evaluateExpression("<$1234", new Map()), 0x34);
  assert.equal(evaluateExpression(">$1234", new Map()), 0x12);
});

test("assembler branch range and undefined symbol errors", () => {
  assert.throws(() => assemble("JMP nowhere", { origin: 0xd000 }), /undefined symbol/);
  assert.throws(() => assemble("BRA far\n.fill 200,0\nfar: HALT", { origin: 0xd000 }), /branch out of range/);
});

test("disassembler linear, recursive and cfg", () => {
  const assembled = assemble(`
  start:
    LDA #$01
    JSR sub
    BEQ start
    HALT
  sub:
    INA
    RTS
  `, { origin: 0xd000 });
  const instructions = disassembleBytes(assembled.bytes, 0xd000);
  assert.equal(instructions[0].mnemonic, "LDA");
  assert.match(formatDisassembly(instructions), /JSR/);
  const readByte = (addr) => assembled.bytes[addr - 0xd000] || 0;
  const traced = traceRecursive(readByte, [0xd000]);
  assert.ok(traced.instructions.length >= 6);
  assert.ok(traced.labels.size >= 2);
  const cfg = buildControlFlowGraph(traced.instructions);
  assert.ok(cfg.edges.some((edge) => edge.kind === "call"));
});

test("savestate serialize/deserialize, slots, rewind and diff", () => {
  const { machine } = machineWithProgram("LDA #$42\nSTA $10\nHALT");
  machine.runUntilHalt();
  const bytes = machine.saveState({ note: "test" });
  const state = deserializeState(bytes);
  assert.equal(state.cpu.a, 0x42);
  machine.bus.write(0x10, 0);
  machine.loadState(bytes);
  assert.equal(machine.bus.peek(0x10), 0x42);
  const slots = new SavestateSlots(4);
  slots.save(1, bytes, "one");
  assert.equal(slots.has(1), true);
  assert.equal(slots.list()[1].empty, false);
  const rewind = new RewindBuffer(3);
  rewind.push(bytes);
  assert.equal(rewind.length, 1);
  assert.ok(rewind.pop().length > 0);
  const before = deserializeState(bytes);
  machine.bus.write(0x11, 9);
  const after = deserializeState(machine.saveState());
  assert.ok(diffStates(before, after).length >= 1);
  const corrupted = Uint8Array.from(bytes);
  corrupted[20] ^= 0xff;
  assert.throws(() => deserializeState(corrupted), /CRC/);
});

test("serializeState standalone roundtrip", () => {
  const bytes = serializeState({ cpu: { pc: 0xd000, a: 3 }, ram: new Uint8Array([1, 2, 3]) });
  const state = deserializeState(bytes);
  assert.equal(state.cpu.pc, 0xd000);
  assert.deepEqual(Array.from(state.ram), [1, 2, 3]);
});

test("input joypad serial read, edges, turbo and movie codec", () => {
  const pad = new Joypad();
  pad.setButtons(BUTTON_A | BUTTON_RIGHT);
  assert.equal(pad.justPressed(BUTTON_A), true);
  pad.writeStrobe(1);
  pad.writeStrobe(0);
  const bits = [];
  for (let i = 0; i < 8; i += 1) bits.push(pad.read());
  assert.deepEqual(bits, [1, 0, 0, 0, 0, 0, 0, 1]);
  pad.setButtons(BUTTON_LEFT | BUTTON_RIGHT);
  assert.equal(pad.effectiveState() & (BUTTON_LEFT | BUTTON_RIGHT), 0);
  const frames = scriptedInput([{ buttons: ["a"], frames: 3 }, { buttons: ["right"], frames: 2 }]);
  assert.deepEqual(decodeInputMovie(encodeInputMovie(frames)), frames);
  const input = new InputSystem();
  input.registerCombo("hadouken", ["down", "right", "a"]);
  input.setButtons(0, 0x20);
  input.tickFrame();
  input.setButtons(0, BUTTON_RIGHT);
  input.tickFrame();
  input.setButtons(0, BUTTON_A);
  input.tickFrame();
  assert.equal(input.combos[0].triggerCount, 1);
});

test("debugger breakpoints, watchpoints, step over and profiler", () => {
  const { machine, assembled } = machineWithProgram(`
    LDA #$01
    JSR sub
    STA $10
    HALT
  sub:
    ADD #$41
    RTS
  `);
  const dbg = machine.debugger;
  dbg.enableProfiler();
  dbg.addWatchpoint(0x10, 0x10, "write");
  dbg.addBreakpoint(assembled.symbols.get("sub"));
  const hit = dbg.runUntilBreakpoint(1000);
  assert.equal(hit.reason, "breakpoint");
  dbg.stepOver();
  dbg.runUntilBreakpoint(1000);
  assert.equal(machine.bus.peek(0x10), 0x42);
  assert.ok(dbg.watchpoints[0].hits.length >= 1);
  assert.ok(dbg.profilerReport().length >= 1);
  assert.match(dbg.formatContext(), /\$/);
  assert.equal(dbg.evaluateWatch("a"), 0x42);
});

test("demo ROM boots, runs frames, scrolls and saves", () => {
  const demo = buildDemoRom();
  assert.ok(demo.image.length > 0x8000);
  const machine = new RetroConsole();
  const info = machine.loadCartridge(demo.image);
  assert.equal(info.title, "PAW RETRO2 DEMO");
  assert.equal(info.resetVector, 0xd000);
  machine.runFrames(5);
  assert.equal(machine.frameCount, 5);
  assert.ok(machine.bus.peek(0x10) >= 5);
  assert.equal(machine.cpu.halted, false);
  const saved = machine.saveState();
  machine.runFrames(2);
  machine.loadState(saved);
  assert.equal(machine.frameCount, 5);
  const ppm = machine.screenshotPpm();
  assert.ok(ppm.length > SCREEN_W * SCREEN_H * 3);
});

test("demo level generation, rle, physics and animation", () => {
  const level = generatePlatformLevel(64, 20, 99);
  assert.equal(level.length, 20);
  assert.equal(level[19][0], 1);
  const decoded = decodeLevelRle(encodeLevelRle(level), 64, 20);
  assert.deepEqual(Array.from(decoded[19]), Array.from(level[19]));
  const body = new PhysicsBody(16, 0, 8, 8);
  for (let i = 0; i < 120; i += 1) {
    body.applyGravity();
    body.moveAndCollide(level, [1, 2]);
    if (body.onGround) break;
  }
  assert.equal(body.onGround, true);
  const animator = new SpriteAnimator([1, 2, 3], 2);
  assert.equal(animator.currentFrame(), 1);
  animator.update();
  animator.update();
  assert.equal(animator.currentFrame(), 2);
});

test("console IO wiring: program writes video and audio registers", () => {
  const { machine } = machineWithProgram(`
    LDA #$03
    STA $C000
    LDA #$0F
    STA $C115
    LDA #$9A
    STA $C100
    LDA #$FD
    STA $C102
    LDA #$01
    STA $C200
    LDA #$00
    STA $C200
    LDA $C202
    STA $10
    HALT
  `);
  machine.setButtons(0, BUTTON_A | BUTTON_RIGHT);
  machine.runUntilHalt();
  assert.equal(machine.video.bgEnabled, true);
  assert.equal(machine.audio.pulse1.enabled, true);
  assert.equal(machine.bus.peek(0x10), BUTTON_A | BUTTON_RIGHT);
});

test("runHeadless helper and cpu interrupt via nmi", () => {
  const demo = buildDemoRom();
  const result = runHeadless(demo.image, 3);
  assert.equal(result.frames, 3);
  assert.equal(result.halted, false);
  const { machine } = machineWithProgram(`
    LDA #$00
    STA $10
  loop:
    JMP loop
  `);
  machine.cpu.requestNmi();
  machine.cpu.step();
  assert.equal(machine.cpu.pc, 0xd000);
});
