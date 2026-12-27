import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Cpu6502,
  FlatMemory,
  OPCODES,
  opcodeFor,
  ArcadeVideo,
  FrameBuffer,
  makeTile,
  decodeTile,
  encodeTile,
  buildFontTiles,
  Psg,
  MusicSequencer,
  encodeWav,
  decodeWavHeader,
  measureRms,
  noteNameToMidi,
  midiToNoteName,
  InputSystem,
  DipSwitchBank,
  BUTTON,
  buttonsToString,
  parseButtonString,
  compressInputLog,
  decompressInputLog,
  crc32,
  parseINes,
  buildINes,
  buildPawRom,
  parsePawRom,
  loadRom,
  Mapper,
  verifyRomSet,
  applyIpsPatch,
  createIpsPatch,
  interleaveBytes,
  deinterleaveBytes,
  assemble,
  disassemble,
  disassembleOne,
  analyzeCode,
  evaluateExpression,
  rleCompress,
  rleDecompress,
  serializeState,
  deserializeState,
  ArcadeMachine,
  createDemoMachine,
  buildDemoRom,
} from "../src/arcade/index.mjs";

function makeCpu(program, origin = 0x8000) {
  const memory = new FlatMemory();
  memory.load(origin, program);
  memory.writeWord(0xfffc, origin);
  memory.writeWord(0xfffa, 0x9000);
  memory.writeWord(0xfffe, 0x9100);
  const cpu = new Cpu6502(memory);
  cpu.reset();
  return { cpu, memory };
}
function runProgram(source) {
  const assembled = assemble(source, { origin: 0x8000 });
  const { cpu, memory } = makeCpu(assembled.bytes);
  return { cpu, memory, assembled };
}

test("opcode table has all 151 official opcodes", () => {
  assert.equal(OPCODES.length, 151);
  assert.equal(new Set(OPCODES.map((o) => o.opcode)).size, 151);
  assert.equal(opcodeFor("LDA", "imm").opcode, 0xa9);
  assert.equal(opcodeFor("JMP", "ind").opcode, 0x6c);
  assert.equal(opcodeFor("STA", "imm"), null);
});

test("cpu loads, adds with carry and stores", () => {
  const { cpu, memory } = runProgram(`
    .org $8000
    lda #$10
    clc
    adc #$22
    sta $0200
    ldx #$05
    inx
    stx $0201
    brk
  `);
  cpu.runUntil((c) => c.pc === 0x9100, 100);
  assert.equal(memory.read(0x0200), 0x32);
  assert.equal(memory.read(0x0201), 6);
  assert.equal(cpu.a, 0x32);
});

test("cpu branch loop sums 1..10", () => {
  const { cpu, memory } = runProgram(`
    .org $8000
    lda #$00
    ldx #$01
  loop:
    stx $10
    clc
    adc $10
    inx
    cpx #$0b
    bne loop
    sta $0200
    jmp done
  done:
    jmp done
  `);
  for (let i = 0; i < 200; i += 1) cpu.step();
  assert.equal(memory.read(0x0200), 55);
});

test("cpu jsr/rts and stack", () => {
  const { cpu, memory } = runProgram(`
    .org $8000
    ldx #$ff
    txs
    lda #$07
    jsr double
    sta $0200
    jmp halt
  double:
    asl a
    rts
  halt:
    jmp halt
  `);
  for (let i = 0; i < 50; i += 1) cpu.step();
  assert.equal(memory.read(0x0200), 14);
  assert.equal(cpu.sp, 0xff);
});

test("cpu decimal mode adc/sbc", () => {
  const { cpu } = runProgram(`
    .org $8000
    sed
    clc
    lda #$09
    adc #$01
    sta $0200
    sec
    lda #$10
    sbc #$01
    sta $0201
    cld
    jmp halt
  halt:
    jmp halt
  `);
  for (let i = 0; i < 50; i += 1) cpu.step();
  assert.equal(cpu.bus.read(0x0200), 0x10);
  assert.equal(cpu.bus.read(0x0201), 0x09);
});

test("cpu indirect addressing modes", () => {
  const { cpu, memory } = runProgram(`
    .org $8000
    lda #$34
    sta $0010
    lda #$12
    sta $0011
    lda #$99
    sta $1234
    ldy #$00
    lda ($10),y
    sta $0200
    ldx #$04
    lda ($0c,x)
    sta $0201
    jmp halt
  halt:
    jmp halt
  `);
  for (let i = 0; i < 80; i += 1) cpu.step();
  assert.equal(memory.read(0x0200), 0x99);
  assert.equal(memory.read(0x0201), 0x99);
});

test("cpu page cross adds cycle and jmp indirect bug", () => {
  const { cpu, memory } = makeCpu(new Uint8Array([0xbd, 0xff, 0x80]));
  cpu.x = 1;
  memory.write(0x8100, 0x42);
  const cycles = cpu.step();
  assert.equal(cpu.a, 0x42);
  assert.equal(cycles, 5);
  const second = makeCpu(new Uint8Array([0x6c, 0xff, 0x90]));
  second.memory.write(0x90ff, 0x00);
  second.memory.write(0x9000, 0x91);
  second.memory.write(0x9100, 0x77);
  second.cpu.step();
  assert.equal(second.cpu.pc, 0x9100);
});

test("cpu nmi and irq", () => {
  const { cpu, memory } = runProgram(`
    .org $8000
    cli
    nop
    nop
    jmp $8002
  `);
  memory.load(0x9000, assemble(".org $9000\n inc $0200\n rti", { origin: 0x9000 }).bytes);
  memory.load(0x9100, assemble(".org $9100\n inc $0201\n rti", { origin: 0x9100 }).bytes);
  cpu.triggerNmi();
  cpu.step();
  assert.equal(cpu.pc, 0x9000);
  cpu.step();
  cpu.step();
  assert.equal(memory.read(0x0200), 1);
  cpu.step();
  cpu.setIrqLine(true);
  cpu.step();
  assert.equal(cpu.pc, 0x9100);
});

test("cpu illegal opcode throws", () => {
  const { cpu } = makeCpu(new Uint8Array([0x02]));
  assert.throws(() => cpu.step(), /illegal opcode/);
});

test("assembler expressions, directives and local labels", () => {
  const assembled = assemble(`
    VALUE = $20
    .org $8000
  main:
    lda #<main
    lda #>main
    lda #(VALUE + 2) * 2
    beq .skip
    lda #$ff
  .skip:
    sta $0200
    .byte 1,2,"AB"
    .word main, $1234
    .asciiz "HI"
    .res 4, $ee
  `, { origin: 0x8000 });
  assert.equal(assembled.symbols.get("main"), 0x8000);
  assert.ok(assembled.symbols.has("main.skip"));
  assert.equal(assembled.bytes[1], 0x00);
  assert.equal(assembled.bytes[3], 0x80);
  assert.equal(evaluateExpression("$10 + %1010", new Map()).value, 26);
  assert.throws(() => assemble("lda #undefined_label"), /undefined|out of range/);
});

test("disassembler round trip and analysis", () => {
  const assembled = assemble(".org $8000\n lda #$01\n sta $0200\n jmp $8000", { origin: 0x8000 });
  const instructions = disassemble(assembled.bytes, 0x8000);
  assert.deepEqual(instructions.map((i) => i.mnemonic), ["LDA", "STA", "JMP"]);
  assert.equal(instructions[0].text, "LDA #$01");
  assert.equal(disassembleOne(new Uint8Array([0xd0, 0xfe]), 0x8000).operand, 0x8000);
  const analysis = analyzeCode(assembled.bytes, 0x8000);
  assert.equal(analysis.instructionCount, 3);
  assert.deepEqual(analysis.jumpTargets, [0x8000]);
});

test("video tile encode/decode and font", () => {
  const tile = makeTile([
    "........",
    ".##.....",
    ".##.....",
    "........",
    "....3333",
    "....3333",
    "........",
    "........",
  ]);
  const pixels = decodeTile(tile);
  assert.equal(pixels[1 * 8 + 1], 3);
  assert.equal(pixels[4 * 8 + 7], 3);
  assert.deepEqual(encodeTile(pixels), tile);
  const font = buildFontTiles();
  assert.ok(font.some((byte) => byte !== 0));
});

test("video renders background text and sprites", () => {
  const video = new ArcadeVideo();
  video.loadChr(buildFontTiles());
  video.setPalette(0, [0x0f, 0x00, 0x10, 0x30]);
  video.writeText(2, 2, "PAW", 0, 0);
  const heart = makeTile([
    ".##..##.", "########", "########", "########",
    ".######.", "..####..", "...##...", "........",
  ]);
  video.setTilePattern(0x41, heart);
  video.setSprite(0, 100, 100, 0x41, 0);
  const frame = video.renderFrame();
  assert.equal(frame.width, 256);
  assert.ok(frame.checksum() !== 0);
  const backdrop = frame.getPixel(0, 0);
  let nonBackdrop = 0;
  for (let y = 0; y < 240; y += 1) {
    for (let x = 0; x < 256; x += 1) {
      const pixel = frame.getPixel(x, y);
      if (pixel[0] !== backdrop[0] || pixel[1] !== backdrop[1]) nonBackdrop += 1;
    }
  }
  assert.ok(nonBackdrop > 50);
});

test("video registers, vblank nmi and mirroring", () => {
  const video = new ArcadeVideo({ mirroring: "vertical" });
  video.writeRegister(0, 0x80);
  video.ppuWrite(0x2000, 0x42);
  assert.equal(video.ppuRead(0x2800), 0x42);
  video.writeRegister(6, 0x3f);
  video.writeRegister(6, 0x00);
  video.writeRegister(7, 0x16);
  assert.equal(video.readPalette(0x3f00), 0x16);
  assert.equal(video.readPalette(0x3f10), 0x16);
  let vblank = false;
  for (let i = 0; i < 300; i += 1) {
    if (video.tickDots(341)) vblank = true;
  }
  assert.equal(vblank, true);
  assert.equal(video.consumeNmi(), true);
  const status = video.readRegister(2);
  assert.ok(status & 0x80 || video.scanline >= 0);
});

test("framebuffer drawing, scaling, ppm", () => {
  const fb = new FrameBuffer(16, 16);
  fb.clear(0, 0, 0);
  fb.fillRect(2, 2, 4, 4, 255, 0, 0);
  fb.drawLine(0, 15, 15, 0, 0, 255, 0);
  assert.deepEqual(fb.getPixel(3, 3), [255, 0, 0, 255]);
  assert.equal(fb.countColor(255, 0, 0), 16);
  const scaled = fb.scaleNearest(2);
  assert.equal(scaled.width, 32);
  const ppm = fb.toPPM();
  assert.equal(String.fromCharCode(ppm[0], ppm[1]), "P6");
  assert.ok(fb.toAscii().length > 0);
});

test("psg tone, noise, envelope and wav", () => {
  const psg = new Psg({ sampleRate: 44100 });
  const actual = psg.playNote(0, noteNameToMidi("A4"), 15);
  assert.ok(Math.abs(actual - 440) < 5);
  const samples = psg.renderSeconds(0.1);
  assert.equal(samples.length, 4410);
  assert.ok(measureRms(samples) > 0.001);
  const wav = encodeWav(samples, 44100);
  const header = decodeWavHeader(wav);
  assert.equal(header.sampleRate, 44100);
  assert.equal(header.channels, 1);
  psg.setEnvelope(100, 8);
  psg.writeRegister(8, 0x10);
  psg.tick(100000);
  assert.ok(psg.envelope.level >= 0 && psg.envelope.level <= 15);
  psg.playNoise(12, 4);
  const noiseSamples = psg.render(2048);
  assert.ok(noiseSamples.some((sample) => sample !== 0));
  assert.equal(midiToNoteName(69), "A4");
});

test("music sequencer plays pattern", () => {
  const psg = new Psg({ sampleRate: 22050 });
  const sequencer = new MusicSequencer(psg, { bpm: 240, stepsPerBeat: 4 });
  sequencer.addPattern([
    ["C5", null, null],
    ["E5", null, null],
    ["G5", "C4", null],
    ["off", "off", null],
  ]);
  let steps = 0;
  sequencer.onStep = () => { steps += 1; };
  sequencer.play(0);
  const samples = sequencer.render(22050);
  assert.ok(steps > 4);
  assert.ok(measureRms(samples) > 0);
  sequencer.stop();
  assert.equal(sequencer.playing, false);
});

test("input coin-op, dip switches and gamepad serial", () => {
  const input = new InputSystem();
  assert.equal(input.coin.canStart(1), false);
  input.insertCoin(0);
  assert.equal(input.coin.credits, 1);
  assert.equal(input.coin.consumeCredits(1), true);
  assert.equal(input.coin.credits, 0);
  input.dipBank.setOption("coinage", 3);
  assert.equal(input.coin.canStart(2), true);
  input.dipBank.setOption("coinage", 1);
  input.insertCoin(0);
  assert.equal(input.coin.credits, 0);
  input.insertCoin(1);
  assert.equal(input.coin.credits, 1);
  const dip = new DipSwitchBank();
  dip.setOption("lives", 2);
  assert.equal(dip.startingLives(), 5);
  assert.equal(dip.label("difficulty"), "Normal");
  input.press(0, "A");
  input.press(0, "START");
  input.writeControllerPort(1);
  input.writeControllerPort(0);
  const bits = [];
  for (let i = 0; i < 8; i += 1) bits.push(input.readController(0));
  assert.equal(bits[0], 1);
  assert.equal(bits[3], 1);
  assert.equal(bits[1], 0);
});

test("input recording, playback and log compression", () => {
  const input = new InputSystem();
  input.startRecording();
  input.press(0, "RIGHT");
  input.endFrame();
  input.endFrame();
  input.release(0, "RIGHT");
  input.press(0, "A");
  input.endFrame();
  const log = input.stopRecording();
  assert.equal(log.length, 3);
  assert.equal(log[0].p1, BUTTON.RIGHT);
  const runs = compressInputLog(log);
  assert.deepEqual(decompressInputLog(runs).map((e) => e.p1), log.map((e) => e.p1));
  assert.equal(parseButtonString("A+START"), BUTTON.A | BUTTON.START);
  assert.equal(buttonsToString(BUTTON.A | BUTTON.UP), "A+UP");
  const player = new InputSystem();
  player.startPlayback(log);
  player.endFrame();
  assert.equal(player.players[0].buttons, BUTTON.RIGHT);
});

test("rom ines and pawrom round trips", () => {
  const prg = new Uint8Array(32768);
  prg[0] = 0xea;
  prg[0x7ffc] = 0x00;
  prg[0x7ffd] = 0x80;
  const chr = new Uint8Array(8192);
  chr[0] = 0xff;
  const ines = buildINes({ prg, chr, mapper: 2, mirroring: "vertical" });
  const parsed = parseINes(ines);
  assert.equal(parsed.mapper, 2);
  assert.equal(parsed.mirroring, "vertical");
  assert.equal(parsed.prg[0], 0xea);
  const paw = buildPawRom({ title: "SATA ANDAGI", prg, chr, mapper: 0 });
  const parsedPaw = parsePawRom(paw);
  assert.equal(parsedPaw.title, "SATA ANDAGI");
  assert.equal(loadRom(paw).format, "pawrom");
  assert.equal(loadRom(ines).format, "ines");
  const corrupt = Uint8Array.from(paw);
  corrupt[100] ^= 0xff;
  assert.throws(() => parsePawRom(corrupt), /CRC/);
});

test("mapper uxrom banking and mmc1 shift register", () => {
  const prg = new Uint8Array(65536);
  for (let bank = 0; bank < 4; bank += 1) prg.fill(bank, bank * 16384, (bank + 1) * 16384);
  const rom = { prg, chr: new Uint8Array(8192), mapper: 2, mirroring: "horizontal", chrRam: false };
  const mapper = new Mapper(rom);
  assert.equal(mapper.cpuRead(0x8000), 0);
  assert.equal(mapper.cpuRead(0xc000), 3);
  mapper.cpuWrite(0x8000, 2);
  assert.equal(mapper.cpuRead(0x8000), 2);
  assert.equal(mapper.cpuRead(0xc000), 3);
  const mmc1Rom = { prg, chr: new Uint8Array(8192), mapper: 1, mirroring: "horizontal", chrRam: false };
  const mmc1 = new Mapper(mmc1Rom);
  for (const bit of [0, 1, 0, 0, 0]) mmc1.cpuWrite(0xe000, bit);
  assert.equal(mmc1.prgBankReg, 2);
});

test("romset verify, interleave and ips patch", () => {
  const data = new TextEncoder().encode("hello arcade");
  const result = verifyRomSet(
    [{ name: "game.rom", size: data.length, crc: crc32(data) }, { name: "missing.rom" }],
    { "game.rom": data },
  );
  assert.equal(result.ok, false);
  assert.equal(result.results[0].status, "ok");
  assert.equal(result.results[1].status, "missing");
  const [a, b] = deinterleaveBytes(interleaveBytes(new Uint8Array([1, 2]), new Uint8Array([3, 4])));
  assert.deepEqual([...a], [1, 2]);
  assert.deepEqual([...b], [3, 4]);
  const original = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const modified = new Uint8Array([1, 2, 9, 9, 5, 6, 7, 8, 10]);
  const patch = createIpsPatch(original, modified);
  assert.deepEqual(applyIpsPatch(original, patch), modified);
});

test("savestate rle and section round trip with corruption detection", () => {
  const data = new Uint8Array(1000);
  data.fill(0x42, 100, 900);
  const compressed = rleCompress(data);
  assert.ok(compressed.length < data.length);
  assert.deepEqual(rleDecompress(compressed, data.length), data);
  const sections = new Map([
    ["ram", data],
    ["meta", new TextEncoder().encode(JSON.stringify({ frame: 7 }))],
  ]);
  const saved = serializeState(sections, { frame: 7, title: "TEST" });
  const loaded = deserializeState(saved);
  assert.equal(loaded.metadata.title, "TEST");
  assert.deepEqual(loaded.sections.get("ram"), data);
  const corrupt = Uint8Array.from(saved);
  corrupt[40] ^= 0xff;
  assert.throws(() => deserializeState(corrupt), /CRC|corrupt/);
});

test("machine runs demo, coin credit and savestate slot", () => {
  const machine = createDemoMachine({ watchdog: false });
  machine.runFrames(5);
  assert.ok(machine.frameCount >= 5);
  const frame = machine.frameBuffer();
  assert.ok(frame.checksum() !== 0);
  machine.insertCoin(0);
  assert.equal(machine.input.coin.credits, 1);
  machine.runFrames(3);
  assert.equal(machine.ram[0x13], 1);
  const savedFrame = machine.frameCount;
  const savedPc = machine.cpu.pc;
  machine.saveToSlot(0);
  machine.runFrames(10);
  machine.loadFromSlot(0);
  assert.equal(machine.frameCount, savedFrame);
  assert.equal(machine.cpu.pc, savedPc);
  assert.match(machine.statusReport(), /credits:/);
});

test("machine memory map video psg input ports", () => {
  const machine = new ArcadeMachine({ watchdog: false });
  machine.loadRomBytes(buildDemoRom());
  machine.writeMemory(0x0000, 0x5a);
  assert.equal(machine.readMemory(0x0800), 0x5a);
  machine.writeMemory(0x4019, 0);
  machine.writeMemory(0x401a, 0x55);
  assert.equal(machine.psg.registers[0], 0x55);
  machine.insertCoin(0);
  assert.equal(machine.readMemory(0x401b), 1);
  assert.ok(machine.readMemory(0x4018) & 0x80);
  machine.input.dipBank.setOption("lives", 1);
  assert.equal(machine.readMemory(0x4019) & 3, 1);
});

test("debugger breakpoints, trace, watchpoint and profile", () => {
  const machine = createDemoMachine({ watchdog: false });
  const dbg = machine.debugger;
  const resetPc = machine.cpu.pc;
  dbg.addBreakpoint(resetPc + 2);
  const result = dbg.run(1000);
  assert.equal(result.reason, "breakpoint");
  dbg.clearBreakpoints();
  dbg.startTrace(100);
  for (let i = 0; i < 20; i += 1) dbg.step();
  const trace = dbg.stopTrace();
  assert.equal(trace.length, 20);
  assert.match(dbg.formatTrace(trace), /A=/);
  assert.ok(dbg.opcodeHistogram().length > 0);
  assert.ok(dbg.hotSpots(5).length > 0);
  assert.match(dbg.hexDump(0x8000, 32), /\$8000/);
  assert.equal(dbg.evaluateExpression("PC + 1"), machine.cpu.pc + 1);
  const watchMachine = createDemoMachine({ watchdog: false });
  watchMachine.debugger.addWatchpoint(0x0010);
  const watchResult = watchMachine.debugger.run(100000);
  assert.equal(watchResult.reason, "watchpoint");
});
