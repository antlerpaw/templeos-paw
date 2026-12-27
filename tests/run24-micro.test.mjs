import assert from "node:assert/strict";
import test from "node:test";
import { assemble, evalExpression } from "../src/micro/assembler.mjs";
import { Audio, Sequencer, parseNoteSequence } from "../src/micro/audio.mjs";
import { buildCartridge, Disk, parseCartridge, verifyCartridge } from "../src/micro/cartridge.mjs";
import { IO, JOY_A, JOY_RIGHT, OPCODES } from "../src/micro/constants.mjs";
import { Cpu } from "../src/micro/cpu.mjs";
import { Debugger } from "../src/micro/debugger.mjs";
import { COUNTER_SOURCE, DEMO_SOURCE, FIB_SOURCE, IRQ_SOURCE, buildDemo } from "../src/micro/demo.mjs";
import { disassembleBytes, decodeInstruction, traceControlFlow } from "../src/micro/disassembler.mjs";
import { Input, joypadFromNames, namesFromJoypad } from "../src/micro/input.mjs";
import { Machine } from "../src/micro/machine.mjs";
import { Memory } from "../src/micro/memory.mjs";
import { SaveSlots, deserializeState, parseState, serializeState, stateInfo } from "../src/micro/savestate.mjs";
import { ByteReader, ByteWriter, Rng, crc32, fnv1a, parseNumber } from "../src/micro/util.mjs";
import { Video, makeTileFromRows } from "../src/micro/video.mjs";

function machineWith(source) {
  const machine = new Machine();
  machine.loadAssembly(source);
  return machine;
}
test("opcode table is dense and sized", () => {
  assert.ok(OPCODES.length >= 100);
  OPCODES.forEach((op, i) => assert.equal(op.code, i));
  assert.ok(OPCODES.every((op) => op.size >= 1 && op.cycles >= 4));
});
test("util checksums and rng are deterministic", () => {
  const data = Uint8Array.from([1, 2, 3, 4]);
  assert.equal(crc32(data), crc32(data.slice()));
  assert.notEqual(crc32(data), crc32(Uint8Array.from([1, 2, 3, 5])));
  assert.notEqual(fnv1a(data), 0);
  const a = new Rng(42);
  const b = new Rng(42);
  assert.deepEqual([a.nextU8(), a.nextU8()], [b.nextU8(), b.nextU8()]);
  assert.equal(parseNumber("$ff"), 255);
  assert.equal(parseNumber("0b1010"), 10);
});
test("byte writer/reader roundtrip", () => {
  const writer = new ByteWriter();
  writer.u8(7).u16le(0x1234).u32le(0xdeadbeef).ascii("PAW", 6);
  const reader = new ByteReader(writer.toBytes());
  assert.equal(reader.u8(), 7);
  assert.equal(reader.u16le(), 0x1234);
  assert.equal(reader.u32le(), 0xdeadbeef);
  assert.equal(reader.ascii(6), "PAW");
});
test("expression evaluator precedence and symbols", () => {
  const symbols = new Map([["BASE", 0x8000]]);
  assert.equal(evalExpression("BASE + 2 * 3", symbols), 0x8006);
  assert.equal(evalExpression("(1 << 4) | 3", symbols), 19);
  assert.equal(evalExpression("<$1234", symbols), 0x34);
  assert.equal(evalExpression(">$1234", symbols), 0x12);
  assert.throws(() => evalExpression("NOPE + 1", symbols), /unknown symbol/);
});
test("assembler labels, local labels, db/dw/text", () => {
  const result = assemble(`
    ORG $100
  start:
    LD A, $01
    JR .done
    LD A, $02
  .done:
    LD [$8000], A
    HALT
  data:
    DB $01, "AB"
    DW start
    TEXT "HI"
  `);
  assert.equal(result.origin, 0x100);
  assert.equal(result.symbols.start, 0x100);
  assert.ok(result.symbols["start.done"] > 0x100);
  assert.ok(result.bytes.includes(0x41));
});
test("assembler EQU and errors", () => {
  const result = assemble("LIMIT EQU 10\nLD B, LIMIT\nHALT");
  assert.equal(result.symbols.LIMIT, 10);
  assert.throws(() => assemble("BOGUS A"), /unknown instruction|no opcode/);
  assert.throws(() => assemble("x:\nx:\nNOP"), /duplicate/);
});
test("cpu arithmetic flags", () => {
  const machine = machineWith("LD A, $FF\nADD A, $01\nHALT");
  machine.runCycles(100);
  assert.equal(machine.cpu.a, 0);
  assert.equal(machine.cpu.flagZ, true);
  assert.equal(machine.cpu.flagC, true);
  assert.equal(machine.cpu.flagH, true);
});
test("cpu subtract and compare keep A for CP", () => {
  const machine = machineWith("LD A, $10\nCP A, $10\nHALT");
  machine.runCycles(100);
  assert.equal(machine.cpu.a, 0x10);
  assert.equal(machine.cpu.flagZ, true);
});
test("cpu 16-bit pairs, stack push/pop", () => {
  const machine = machineWith(`
    LD SP, $FFFE
    LD BC, $1234
    PUSH BC
    LD BC, $0000
    POP DE
    HALT`);
  machine.runCycles(200);
  assert.equal(machine.cpu.de, 0x1234);
  assert.equal(machine.cpu.sp, 0xfffe);
});
test("cpu call/ret and conditional jump", () => {
  const machine = machineWith(`
    LD SP, $FFFE
    CALL sub
    LD [$8000], A
    HALT
  sub:
    LD A, $2A
    RET`);
  machine.runCycles(200);
  assert.equal(machine.memory.read(0x8000), 0x2a);
});
test("cpu shifts, bit ops, swap", () => {
  const machine = machineWith(`
    LD A, $81
    SLA A
    SET 0, A
    BIT 1, A
    SWAP A
    HALT`);
  machine.runCycles(200);
  assert.equal(machine.cpu.a, 0x30);
});
test("cpu mul div mod", () => {
  const machine = machineWith("LD A, $0C\nLD B, $05\nMUL A, B\nHALT");
  machine.runCycles(100);
  assert.equal(machine.cpu.hl, 60);
  const m2 = machineWith("LD A, $11\nLD B, $05\nDIV A, B\nHALT");
  m2.runCycles(100);
  assert.equal(m2.cpu.b, 3);
  assert.equal(m2.cpu.a, 2);
});
test("cpu indexed IX/IY addressing", () => {
  const machine = machineWith(`
    LD IX, $8000
    LD A, $77
    LD [IX+3], A
    LD B, [IX+3]
    LD IY, $8010
    LD [IY-1], B
    HALT`);
  machine.runCycles(200);
  assert.equal(machine.cpu.b, 0x77);
  assert.equal(machine.memory.read(0x800f), 0x77);
});
test("cpu HL indirect inc/dec", () => {
  const machine = machineWith(`
    LD HL, $8000
    LD A, $11
    LD [HL+], A
    LD A, $22
    LD [HL+], A
    LD A, [HL-]
    HALT`);
  machine.runCycles(200);
  assert.equal(machine.memory.read(0x8000), 0x11);
  assert.equal(machine.cpu.a, 0);
});
test("counter demo sums 10..1", () => {
  const machine = machineWith(COUNTER_SOURCE);
  machine.runCycles(2000);
  assert.equal(machine.memory.read(0x8000), 55);
});
test("fib demo writes sequence", () => {
  const machine = machineWith(FIB_SOURCE);
  machine.runCycles(5000);
  assert.deepEqual([...machine.memory.ram.slice(0, 8)],
    [0, 1, 1, 2, 3, 5, 8, 13]);
});
test("disassembler decodes and roundtrips text", () => {
  const result = assemble("LD A, $12\nADD A, B\nJP $1234\nJR -2");
  const list = disassembleBytes(result.bytes, 0);
  assert.equal(list[0].text, "LD A, $12");
  assert.equal(list[1].text, "ADD A, B");
  assert.equal(list[2].target, 0x1234);
  const again = assemble(list.map((i) => i.text).join("\n"));
  assert.deepEqual([...again.bytes], [...result.bytes]);
});
test("disassembler control flow trace", () => {
  const result = assemble("start: NOP\nCALL sub\nHALT\nsub: RET");
  const visited = traceControlFlow(result.bytes, 0);
  assert.ok(visited.includes(result.symbols.sub));
  assert.equal(decodeInstruction((a) => result.bytes[a], 0).text, "NOP");
});
test("memory banking switches ROM bank", () => {
  const memory = new Memory({ romBanks: 4 });
  const rom = new Uint8Array(4 * 0x4000);
  rom[0x4000] = 0xaa;
  rom[0x8000] = 0xbb;
  memory.loadRom(rom);
  memory.writeIo(IO.BANK_ROM, 1);
  assert.equal(memory.read(0x4000), 0xaa);
  memory.writeIo(IO.BANK_ROM, 2);
  assert.equal(memory.read(0x4000), 0xbb);
  assert.equal(memory.regionOf(0xd000), "io");
});
test("memory watchpoints and DMA", () => {
  const memory = new Memory();
  let hits = 0;
  memory.addWatchpoint(0x8000, "write", () => hits++);
  memory.write(0x8000, 5);
  assert.equal(hits, 1);
  memory.writeBlock(0x8010, Uint8Array.from([9, 8, 7]));
  memory.startDma(0x8010, 0xc000, 3);
  assert.equal(memory.runDmaToCompletion(), 3);
  assert.deepEqual([...memory.oam.slice(0, 3)], [9, 8, 7]);
});
test("memory mapper writes select banks", () => {
  const memory = new Memory({ romBanks: 8 });
  memory.write(0x2000, 3);
  assert.equal(memory.romBank, 3);
  memory.write(0x0000, 0x0a);
  assert.equal(memory.ramEnabled, true);
});
test("video tile write/read and text", () => {
  const memory = new Memory();
  const video = new Video(memory);
  video.loadFont();
  video.clearTileMap(32);
  video.printText(0, 0, "PAW");
  assert.equal(video.getTileMapCell(0, 0), "P".charCodeAt(0));
  video.writeTile(200, makeTileFromRows(["#.......", ".#......"]));
  const pixels = video.readTile(200);
  assert.equal(pixels[0], 3);
  assert.equal(pixels[9], 3);
  video.renderFrame();
  assert.ok(video.framebuffer.some((v) => v !== 0));
  assert.equal(video.toPpm()[0], "P".charCodeAt(0));
});
test("video sprites render and flip", () => {
  const memory = new Memory();
  const video = new Video(memory);
  video.loadFont();
  video.clearTileMap(32);
  video.setSprite(0, { x: 16, y: 24, tile: 65, flags: 0 });
  video.renderFrame();
  assert.ok(video.spritesOnLine(10).length >= 1);
  assert.equal(video.getSprite(0).tile, 65);
});
test("video scroll and palette", () => {
  const machine = new Machine();
  machine.video.setPaletteColor(1, 10, 20, 30);
  assert.deepEqual(machine.video.getPaletteColor(1), [10, 20, 30]);
  machine.memory.write(0xd022, 5);
  assert.equal(machine.video.scrollX, 5);
  assert.equal(machine.memory.read(0xd022), 5);
});
test("audio square channel renders non-silent", () => {
  const audio = new Audio({ sampleRate: 8000 });
  audio.playNote(0, 69, 15, 2);
  const samples = audio.render(0.05);
  const stats = audio.analyse(samples);
  assert.ok(stats.peak > 0.1);
  assert.ok(stats.zeroCrossings > 10);
  const wav = audio.toWav(0.01);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), "RIFF");
});
test("audio noise, beeper, envelope", () => {
  const audio = new Audio({ sampleRate: 8000 });
  audio.writeIo(IO.NOISE_ENV, 0xf0);
  audio.writeIo(IO.NOISE_CTRL, 0x80);
  assert.ok(audio.noise.enabled);
  assert.ok(audio.render(0.02).some((v) => v !== 0));
  audio.writeIo(IO.BEEPER, 1);
  assert.equal(audio.beeperLevel, 1);
});
test("sequencer parses and renders melody", () => {
  const notes = parseNoteSequence("C4 E4 G4 - C5:2");
  assert.equal(notes.length, 5);
  assert.equal(notes[3], null);
  const audio = new Audio({ sampleRate: 8000 });
  const seq = new Sequencer(audio, 0, 240);
  seq.load("A4 B4 C5");
  assert.ok(seq.renderAll().length > 1000);
});
test("input joypad groups and keyboard queue", () => {
  const input = new Input();
  input.press("right");
  input.press("a");
  assert.ok(input.isPressed(JOY_RIGHT));
  assert.ok(input.isPressed(JOY_A));
  input.writeIo(IO.JOYPAD, 0x10);
  assert.equal(input.readIo(IO.JOYPAD) & 0x01, 0);
  input.pushText("hi");
  assert.equal(input.popKey(), "h".charCodeAt(0));
  assert.deepEqual(namesFromJoypad(joypadFromNames(["up", "start"])),
    ["up", "start"]);
});
test("input repeat and gamepad polling", () => {
  const input = new Input();
  input.pollGamepad({
    buttons: [{ pressed: true }],
    axes: [-1, 0],
  });
  assert.ok(input.pressedNames().includes("a"));
  assert.ok(input.pressedNames().includes("left"));
});
test("cartridge build/parse/verify and corruption", () => {
  const program = assemble("NOP\nHALT").bytes;
  const cart = buildCartridge(program, { title: "TEST", romBanks: 2 });
  const parsed = parseCartridge(cart);
  assert.equal(parsed.title, "TEST");
  assert.equal(parsed.headerValid, true);
  assert.equal(parsed.programValid, true);
  const bad = cart.slice();
  bad[64] ^= 0xff;
  assert.equal(verifyCartridge(bad).ok, false);
});
test("disk format, sectors, files", () => {
  const disk = new Disk({ sectors: 64 });
  disk.writeSector(5, Uint8Array.from([1, 2, 3]));
  assert.deepEqual([...disk.readSector(5).slice(0, 3)], [1, 2, 3]);
  const info = disk.storeFile("HELLO.TXT",
    Uint8Array.from([... "sata andagi"].map((c) => c.charCodeAt(0))));
  const loaded = disk.loadFile(info.firstSector);
  assert.equal(loaded.name, "HELLO.TXT");
  assert.equal(String.fromCharCode(...loaded.bytes), "sata andagi");
  assert.ok(disk.listFiles().some((f) => f.name === "HELLO.TXT"));
  const image = disk.toImage();
  assert.equal(Disk.fromImage(image).checksum(), disk.checksum());
});
test("savestate roundtrip restores cpu and ram", () => {
  const machine = machineWith(COUNTER_SOURCE);
  machine.runCycles(300);
  const state = serializeState(machine);
  const info = stateInfo(state);
  assert.equal(info.version, 1);
  assert.ok(info.sections.length >= 8);
  const savedA = machine.cpu.a;
  machine.cpu.a = 0;
  machine.memory.write(0x8000, 0);
  deserializeState(machine, state);
  assert.equal(machine.cpu.a, savedA);
  const bad = state.slice();
  bad[20] ^= 1;
  assert.throws(() => parseState(bad), /checksum/);
});
test("save slots", () => {
  const machine = new Machine();
  machine.loadDemo();
  machine.runFrames(2);
  const slots = new SaveSlots(machine);
  assert.ok(slots.save(0) > 1000);
  assert.equal(slots.has(0), true);
  machine.runFrames(2);
  slots.load(0);
  assert.ok(slots.info(0).pc >= 0);
});
test("debugger breakpoints step and commands", () => {
  const machine = machineWith(COUNTER_SOURCE);
  const dbg = machine.debugger;
  dbg.setSymbols(machine.symbols);
  const id = dbg.addBreakpoint("loop");
  const result = dbg.runUntilBreakpoint(10000);
  assert.equal(result.reason, "breakpoint");
  assert.equal(result.breakpoint.id, id);
  const entry = dbg.step();
  assert.ok(entry.text.length > 0);
  assert.match(dbg.command("regs"), /PC=/);
  assert.match(dbg.command("dis 0 3"), /LD/);
  assert.match(dbg.command("help"), /step/);
});
test("debugger step-over call and profile", () => {
  const machine = machineWith(`
    LD SP, $FFFE
    CALL sub
    HALT
  sub:
    LD A, $09
    RET`);
  machine.debugger.step();
  const result = machine.debugger.stepOver();
  assert.equal(machine.cpu.a, 9);
  assert.ok(result.steps >= 1);
  const m2 = machineWith(COUNTER_SOURCE);
  const profile = m2.debugger.profile(500);
  assert.ok(profile.instructions > 10);
  assert.ok(profile.hot.length > 0);
});
test("timer interrupt fires", () => {
  const machine = machineWith(`
    ORG $0000
    JP main
    DS $45
  timer_irq:
    LD A, [$8000]
    INC A
    LD [$8000], A
    RETI
  main:
    LD SP, $FFFE
    LD A, $02
    LD [$D010], A
    LD A, $FF
    LD [$D005], A
    LD A, $05
    LD [$D007], A
    EI
  wait:
    HALT
    JR wait`);
  machine.runCycles(200000);
  assert.ok(machine.memory.read(0x8000) > 0);
});
test("vblank irq demo source assembles at vector", () => {
  const result = assemble(IRQ_SOURCE);
  assert.equal(result.symbols.vblank_irq, 0x40);
  const machine = machineWith(IRQ_SOURCE);
  machine.runFrames(5);
  assert.ok(machine.memory.read(0x8000) >= 1);
});
test("machine demo runs, moves sprite with input", () => {
  const machine = new Machine();
  const demo = machine.loadDemo();
  assert.ok(demo.assembly.symbols.main_loop > 0);
  machine.runFrames(5);
  const beforeX = machine.memory.oam[1];
  machine.press("right");
  machine.runFrames(5);
  machine.release("right");
  assert.ok(machine.memory.oam[1] > beforeX);
  assert.ok(machine.framebufferChecksum() !== 0);
  assert.equal(machine.stats().cartridge, "PAWMICRO DEMO");
});
test("machine load cartridge and assembly symbols", () => {
  const demo = buildDemo();
  const machine = new Machine();
  const cart = machine.loadCartridge(demo.cartridge);
  assert.equal(cart.title, "PAWMICRO DEMO");
  machine.runFrames(3);
  assert.ok(machine.cpu.cycles > 0);
});
test("machine serial and ports", () => {
  const machine = machineWith(`
    LD A, $41
    OUT [$02], A
    LD A, $42
    LD [$D050], A
    LD A, $80
    LD [$D051], A
    HALT`);
  machine.runCycles(500);
  assert.equal(machine.serialText(), "AB");
});
test("machine melody and disk io", () => {
  const machine = new Machine();
  const samples = machine.playMelody("C4 E4 G4");
  assert.ok(samples.length > 1000);
  machine.memory.write(0x8000, 0x5a);
  machine.memory.write(0xd061, 7);
  machine.memory.write(0xd062, 0);
  machine.memory.write(0xd063, 2);
  machine.memory.write(0x8000, 0);
  machine.memory.write(0xd063, 1);
  assert.equal(machine.memory.read(0x8000), 0x5a);
});
test("cpu standalone with memory", () => {
  const memory = new Memory();
  memory.loadRom(assemble("LD A, $07\nINC A\nHALT").bytes);
  const cpu = new Cpu(memory);
  cpu.runInstructions(2);
  assert.equal(cpu.a, 8);
  assert.match(cpu.registersText(), /A=08/);
});
test("demo source is substantial", () => {
  assert.ok(DEMO_SOURCE.split("\n").length > 80);
  const result = assemble(DEMO_SOURCE);
  assert.ok(result.bytes.length > 200);
});
