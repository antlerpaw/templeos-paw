import assert from 'node:assert/strict';
import test from 'node:test';

import {
  Audio,
  Debugger,
  EXT_OPCODE_TABLE,
  IO,
  MAPPER,
  OPCODE_TABLE,
  Pocket,
  SerialLink,
  Timer,
  Video,
  assemble,
  buildDemoRom,
  createDemoPocket,
  disassembleBytes,
  disassembleOne,
  formatDisassembly,
  frequencyToRegister,
  inspectSaveState,
  instructionLength,
  loadState,
  loadStateFromBase64,
  makeCartridgeImage,
  parseHeader,
  registerToFrequency,
  saveState,
  saveStateToBase64,
} from '../src/pocket/index.mjs';

function cpuPocket(source) {
  const assembled = assemble(`org $c000\n${source}\n`);
  const pocket = new Pocket();
  pocket.bus.wram.set(assembled.bytes);
  pocket.cpu.pc = 0xc000;
  pocket.cpu.sp = 0xfffe;
  pocket.writeMemory(IO.LCDC, 0);
  return pocket;
}

function romPocket(source, options = {}) {
  const assembled = assemble(source);
  const image = makeCartridgeImage({
    code: assembled.bytes,
    codeOffset: assembled.baseAddress,
    title: options.title ?? 'TEST',
    mapper: options.mapper ?? MAPPER.ROM_ONLY,
    romSize: options.romSize ?? 0x8000,
    ramSize: options.ramSize ?? 0,
    battery: options.battery ?? false,
    entry: assembled.symbols.start ?? 0x0200,
    data: options.data,
  });
  return new Pocket({ rom: image, seed: options.seed });
}

test('opcode tables cover the full primary and EXT spaces', () => {
  assert.equal(OPCODE_TABLE.length, 256);
  assert.equal(EXT_OPCODE_TABLE.length, 256);
  assert.ok(OPCODE_TABLE.every((entry) => entry && entry.mnemonic));
  assert.ok(EXT_OPCODE_TABLE.every((entry) => entry && entry.mnemonic));
  assert.equal(OPCODE_TABLE.filter((entry) => entry.illegal).length, 1);
  assert.equal(OPCODE_TABLE[0x3f].mnemonic, 'halt');
  assert.equal(instructionLength(0xff, 0x14), 4);
  assert.equal(instructionLength(0xff, 0x16), 3);
  assert.equal(instructionLength(0x9f, 0x40), 2);
});

test('assembler encodes the PawPocket instruction forms', () => {
  const { bytes } = assemble(`
    org $0200
start:
    ld a,$12
    ld b,a
    ld (hl),a
    add a,b
    sub a,$03
    ld hl,$c000
    push af
    pop bc
    jr nz,start
    bit 7,a
    mul bc
    ldh ($40),a
    halt
  `);
  assert.deepEqual(
    [...bytes],
    [
      0x90, 0x12,
      0x08,
      0x38,
      0x41,
      0xe1, 0x03,
      0xa2, 0x00, 0xc0,
      0xb3,
      0xb4,
      0xd2, 0xf2,
      0x9f, 0x78,
      0xff, 0x00,
      0xdc, 0x40,
      0xf1,
    ],
  );
});

test('assembler supports labels, equ, expressions and data directives', () => {
  const result = assemble(
    `
VALUE equ $20
        org $0100
start:  db <target, >target, 1 + 2 * 3, VALUE | %1010, 'A', "hi\\n"
        dw target, start
        ds 3, $ff
        align 16, $00
target: db $42
        assert target > start
        incbin "blob", 1, 2
    `,
    { includes: { blob: new Uint8Array([9, 8, 7, 6]) } },
  );
  assert.equal(result.baseAddress, 0x0100);
  assert.equal(result.symbols.VALUE, 0x20);
  assert.equal(result.symbols.target, 0x0110);
  assert.deepEqual(
    [...result.bytes.slice(0, 8)],
    [0x10, 0x01, 7, 0x2a, 65, 104, 105, 10],
  );
  assert.deepEqual([...result.bytes.slice(-3)], [0x42, 8, 7]);
  assert.ok(result.listing.length > 5);
});

test('assembler reports useful errors', () => {
  assert.throws(() => assemble('org $200\nstart: jr missing'), /undefined symbol/);
  assert.throws(
    () => assemble('org $200\nstart: nop\nstart: nop'),
    /duplicate label/,
  );
  assert.throws(
    () => assemble('org $200\nstart: jr far\n ds 200\nfar: nop'),
    /out of range/,
  );
  assert.throws(() => assemble('org $200\nfrobnicate a'), /unknown mnemonic/);
  assert.throws(() => assemble('org $200\nld a,$123'), /out of range/);
});

test('disassembler decodes primary, EXT and EXT2 instructions', () => {
  const decoded = disassembleBytes(
    new Uint8Array([0x90, 0x12, 0x9f, 0x78, 0xff, 0x00, 0xdc, 0x40, 0xd2, 0xfe]),
    0x0200,
  );
  assert.deepEqual(
    decoded.map((entry) => entry.text),
    ['ld a,$12', 'bit 7,a', 'mul hl,bc', 'ldh ($FF40),a', 'jr nz,$0208'],
  );
  assert.match(formatDisassembly(decoded[0]), /\$0200: 90 12/);
  const illegal = disassembleOne(() => 0xfe, 0x1234);
  assert.equal(illegal.mnemonic, 'illegal');
});

test('CPU load and ALU instructions set flags correctly', () => {
  const pocket = cpuPocket(`
    ld a,$3a
    add a,$c6
    ld b,a
    ld a,$10
    sub a,$01
    adc a,$00
    and a,$0f
    or a,$80
    xor a,$ff
    cp a,$70
    halt
  `);
  pocket.runInstructions(2);
  assert.equal(pocket.cpu.a, 0x00);
  assert.equal(pocket.cpu.zeroFlag, true);
  assert.equal(pocket.cpu.carryFlag, true);
  assert.equal(pocket.cpu.halfCarryFlag, true);
  pocket.runInstructions(3);
  assert.equal(pocket.cpu.a, 0x0f);
  assert.equal(pocket.cpu.subtractFlag, true);
  pocket.runInstructions(6);
  assert.equal(pocket.cpu.a, 0x70);
  assert.equal(pocket.cpu.zeroFlag, true);
});

test('CPU 16-bit arithmetic, stack and control flow', () => {
  const pocket = cpuPocket(`
    ld sp,$fffe
    ld hl,$0fff
    ld bc,$0001
    add hl,bc
    ld a,h
    push hl
    ld hl,$0000
    pop de
    call subroutine
    jr done
subroutine:
    ld a,$42
    ret
done:
    add sp,-2
    ld hl,sp+4
    halt
  `);
  pocket.runInstructions(20);
  assert.equal(pocket.cpu.a, 0x42);
  assert.equal(pocket.cpu.de, 0x1000);
  assert.equal(pocket.cpu.sp, 0xfffc);
  assert.equal(pocket.cpu.hl, 0x0000);
  assert.equal(pocket.cpu.halfCarryFlag, true);
  assert.equal(pocket.cpu.carryFlag, true);
});

test('CPU conditional relative jumps use the right conditions', () => {
  for (const [setup, jump, shouldJump] of [
    ['xor a,a', 'jr z', true],
    ['xor a,a', 'jr nz', false],
    ['sec', 'jr c', true],
    ['clc', 'jr nc', true],
    ['clc', 'jr c', false],
  ]) {
    const pocket = cpuPocket(`
      ${setup}
      ${jump},target
      ld a,$01
      jr done
target:
      ld a,$02
done:
      halt
    `);
    pocket.runInstructions(10);
    assert.equal(pocket.cpu.a, shouldJump ? 2 : 1, `${setup} / ${jump}`);
  }
});

test('CPU EXT rotate and bit operations', () => {
  const pocket = cpuPocket(`
    ld b,$81
    sla b
    bit 1,b
    res 1,b
    set 7,b
    swap b
    srl b
    ld hl,$c100
    ld (hl),$0f
    inc (hl)
    halt
  `);
  pocket.runInstructions(2);
  assert.equal(pocket.cpu.b, 0x02);
  assert.equal(pocket.cpu.carryFlag, true);
  pocket.runInstructions(8);
  assert.equal(pocket.cpu.b, 0x04);
  assert.equal(pocket.peekMemory(0xc100), 0x10);
});

test('CPU EXT2 multiply, divide and block operations', () => {
  const pocket = cpuPocket(`
    ld hl,300
    ld bc,20
    mul bc
    ld bc,7
    div bc
    ld hl,$c200
    ld bc,$0010
    ld a,$5a
    fill
    ld hl,$c200
    ld de,$c300
    ld bc,$0010
    ldir
    halt
  `);
  pocket.runInstructions(3);
  assert.equal(pocket.cpu.hl, 6000);
  pocket.runInstructions(2);
  assert.equal(pocket.cpu.hl, 857);
  assert.equal(pocket.cpu.de, 1);
  pocket.runInstructions(20);
  assert.equal(pocket.peekMemory(0xc20f), 0x5a);
  assert.equal(pocket.peekMemory(0xc30f), 0x5a);
  assert.equal(pocket.cpu.bc, 0);
});

test('CPU divide by zero, shadow registers and accumulator ops', () => {
  const pocket = cpuPocket(`
    ld hl,$1234
    ld bc,$0000
    div bc
    ld a,$15
    add a,$27
    daa
    ld b,$11
    exx
    ld b,$22
    exx
    xchg af,af'
    halt
  `);
  pocket.runInstructions(3);
  assert.equal(pocket.cpu.carryFlag, true);
  assert.equal(pocket.cpu.de, 0xffff);
  pocket.runInstructions(9);
  assert.equal(pocket.cpu.b, 0x11);
  assert.equal(pocket.cpu.shadow.b, 0x22);
  assert.equal(pocket.cpu.shadow.a, 0x42);
});

test('CPU trap, brk and illegal opcode handling', () => {
  const pocket = romPocket(`
        org $0038
        ld a,$99
        reti
        org $0200
start:
        trap $07
        brk
        halt
  `);
  pocket.writeMemory(IO.LCDC, 0);
  pocket.runInstructions(10);
  assert.equal(pocket.cpu.a, 0x99);
  assert.equal(pocket.cpu.lastTrap.code, 0xfd);
  assert.equal(pocket.cpu.breakRequested, true);

  const illegal = cpuPocket('db $fe');
  assert.throws(() => illegal.step(), /illegal opcode/);
});

test('interrupts honour EI delay and RETI restores IME', () => {
  const pocket = romPocket(`
        org $0040
        jp handler
        org $0200
start:
        di
        ld sp,$fffe
        ld a,1
        ld ($ffff),a
        ldh ($0f),a
        ei
        nop
loop:   jr loop
handler:
        ld a,$42
        ld ($c000),a
        reti
  `);
  pocket.writeMemory(IO.LCDC, 0);
  pocket.runInstructions(30);
  assert.equal(pocket.peekMemory(0xc000), 0x42);
  assert.equal(pocket.cpu.ime, true);
});

test('HALT wakes on a pending interrupt and STOP wakes on joypad', () => {
  const pocket = cpuPocket(`
    halt
    ld a,$77
    halt
  `);
  pocket.bus.interruptEnable = 1;
  pocket.step();
  assert.equal(pocket.cpu.halted, true);
  pocket.bus.interruptFlags = 1;
  pocket.runInstructions(3);
  assert.equal(pocket.cpu.a, 0x77);

  const stopped = cpuPocket('stop\nnop');
  stopped.step();
  assert.equal(stopped.cpu.stopped, true);
  assert.equal(stopped.step(), 0);
  stopped.pressButton('a');
  assert.equal(stopped.cpu.stopped, false);
});

test('timer divider, TIMA overflow and interrupt', () => {
  const timer = new Timer();
  let interrupts = 0;
  timer.onInterrupt = () => { interrupts += 1; };
  timer.writeRegister(IO.TMA, 0x42);
  timer.writeRegister(IO.TIMA, 0xff);
  timer.writeRegister(IO.TAC, 0x05);
  timer.step(36);
  assert.equal(interrupts, 1);
  assert.equal(timer.tima, 0x42);
  assert.ok(timer.divider >= 0);
  timer.step(256);
  assert.equal(timer.readRegister(IO.DIV), 1);
  timer.writeRegister(IO.DIV, 0);
  assert.equal(timer.readRegister(IO.DIV), 0);
});

test('serial internal transfer exchanges bytes and interrupts', () => {
  const pocket = new Pocket();
  pocket.writeMemory(IO.LCDC, 0);
  pocket.cpu.pc = 0xc000;
  pocket.bus.wram[0] = 0xf1;
  pocket.serial.queueIncoming(0xa5);
  pocket.writeMemory(IO.SB, 0x3c);
  pocket.writeMemory(IO.SC, 0x81);
  pocket.runCycles(6000);
  assert.equal(pocket.readMemory(IO.SB), 0xa5);
  assert.deepEqual(pocket.serial.bytesSent, [0x3c]);
  assert.equal(pocket.bus.interruptFlags & 0x08, 0x08);

  const link = new SerialLink();
  link.writeRegister(IO.SB, 0x80);
  link.writeRegister(IO.SC, 0x80);
  let receivedByPeer = 0;
  for (let i = 0; i < 8; i += 1) {
    receivedByPeer = (receivedByPeer << 1) | link.externalClockPulse(1);
  }
  assert.equal(receivedByPeer, 0x80);
  assert.equal(link.readRegister(IO.SB), 0xff);
});

test('joypad register and press interrupt', () => {
  const pocket = new Pocket();
  pocket.pressButton('right');
  pocket.pressButton('a');
  assert.equal(pocket.readMemory(IO.JOYP), 0x11);
  assert.equal(pocket.bus.interruptFlags & 0x10, 0x10);
  assert.deepEqual(pocket.joypad.pressedNames(), ['right', 'a']);
  pocket.releaseButton('right');
  assert.equal(pocket.joypad.isPressed('a'), true);
  assert.throws(() => pocket.pressButton('jump'), /unknown button/);
});

test('bus memory map: echo RAM, HRAM, unusable area and IE masking', () => {
  const pocket = new Pocket();
  pocket.writeMemory(0xc123, 0x5a);
  assert.equal(pocket.readMemory(0xe123), 0x5a);
  pocket.writeMemory(0xe124, 0xa5);
  assert.equal(pocket.readMemory(0xc124), 0xa5);
  pocket.writeMemory(0xff80, 0x12);
  assert.equal(pocket.readMemory(0xff80), 0x12);
  assert.equal(pocket.readMemory(0xfea0), 0xff);
  pocket.writeMemory(0xffff, 0xff);
  assert.equal(pocket.readMemory(0xffff), 0x1f);
  pocket.writeMemory(IO.IF, 0xff);
  assert.equal(pocket.readMemory(IO.IF), 0xff);
});

test('cartridge header validation and checksums', () => {
  const image = buildDemoRom();
  const header = parseHeader(image);
  assert.equal(header.title, 'PAW DEMO');
  assert.equal(header.mapperName, 'paw1');
  assert.equal(header.battery, true);

  const corrupted = new Uint8Array(image);
  corrupted[0x200] ^= 0xff;
  assert.throws(() => parseHeader(corrupted), /global checksum/);
  assert.equal(parseHeader(corrupted, { strict: false }).title, 'PAW DEMO');

  const badMagic = new Uint8Array(image);
  badMagic[0x100] = 0x58;
  assert.throws(() => parseHeader(badMagic), /bad cartridge magic/);
});

test('paw1 mapper banks ROM and RAM with banking modes', () => {
  const pocket = romPocket(
    'org $0200\nstart: halt',
    {
      mapper: MAPPER.PAW1,
      romSize: 0x20000,
      ramSize: 0x8000,
      data: [
        [0x4000, new Uint8Array([0x11])],
        [0x8000, new Uint8Array([0x22])],
        [0xc000, new Uint8Array([0x33])],
      ],
    },
  );
  assert.equal(pocket.readMemory(0x4000), 0x11);
  pocket.writeMemory(0x2000, 2);
  assert.equal(pocket.readMemory(0x4000), 0x22);
  pocket.writeMemory(0x2000, 0);
  assert.equal(pocket.readMemory(0x4000), 0x11);
  assert.equal(pocket.readMemory(0xa000), 0xff);
  pocket.writeMemory(0x0000, 0x0a);
  pocket.writeMemory(0x6000, 1);
  pocket.writeMemory(0x4000, 1);
  pocket.writeMemory(0xa000, 0x66);
  pocket.writeMemory(0x4000, 0);
  assert.equal(pocket.readMemory(0xa000), 0x00);
  pocket.writeMemory(0x4000, 1);
  assert.equal(pocket.readMemory(0xa000), 0x66);
});

test('paw2 mapper and battery RAM persistence', () => {
  const options = {
    mapper: MAPPER.PAW2,
    romSize: 0x40000,
    ramSize: 0x8000,
    battery: true,
    data: [[0x4000 * 5, new Uint8Array([0x55])]],
  };
  const pocket = romPocket('org $0200\nstart: halt', options);
  pocket.writeMemory(0x2000, 5);
  assert.equal(pocket.readMemory(0x4000), 0x55);
  pocket.writeMemory(0x0000, 0x0a);
  pocket.writeMemory(0x4000, 2);
  pocket.writeMemory(0xa000, 0x77);
  const saved = pocket.exportBatteryRam();

  const restored = romPocket('org $0200\nstart: halt', options);
  restored.importBatteryRam(saved);
  restored.writeMemory(0x0000, 0x0a);
  restored.writeMemory(0x4000, 2);
  assert.equal(restored.readMemory(0xa000), 0x77);
  assert.throws(
    () => restored.importBatteryRam(new Uint8Array(4)),
    /does not match/,
  );
});

test('paw3 mapper RTC latch and time advance', () => {
  const pocket = romPocket('org $0200\nstart: halt', {
    mapper: MAPPER.PAW3_RTC,
    romSize: 0x8000,
    ramSize: 0x2000,
    battery: true,
  });
  pocket.writeMemory(0x0000, 0x0a);
  pocket.writeMemory(0x4000, 0x08);
  pocket.writeMemory(0xa000, 30);
  pocket.writeMemory(0x6000, 0);
  pocket.writeMemory(0x6000, 1);
  pocket.advanceRtcSeconds(90);
  assert.equal(pocket.readMemory(0xa000), 30);
  pocket.writeMemory(0x6000, 0);
  pocket.writeMemory(0x6000, 1);
  assert.equal(pocket.readMemory(0xa000), 0);
  pocket.writeMemory(0x4000, 0x09);
  assert.equal(pocket.readMemory(0xa000), 2);
});

test('video renders background, scroll, window and sprites', () => {
  const video = new Video();
  // Tile 1: solid colour 3. Tile 2: left half colour 1, right colour 2.
  for (let row = 0; row < 8; row += 1) {
    video.vram[16 + row * 2] = 0xff;
    video.vram[16 + row * 2 + 1] = 0xff;
    video.vram[32 + row * 2] = 0xf0;
    video.vram[32 + row * 2 + 1] = 0x0f;
  }
  video.vram.fill(2, 0x1800, 0x1800 + 1024);
  video.vram.fill(1, 0x1c00, 0x1c00 + 1024);
  video.writeRegister(IO.LCDC, 0x93);
  video.renderFrame();
  assert.equal(video.framebuffer[0], 1);
  assert.equal(video.framebuffer[4], 2);

  video.writeRegister(IO.SCX, 4);
  video.renderFrame();
  assert.equal(video.framebuffer[0], 2);

  video.writeRegister(IO.SCX, 0);
  video.writeRegister(IO.WY, 0);
  video.writeRegister(IO.WX, 7);
  video.writeRegister(IO.LCDC, 0xf3);
  video.windowLine = 0;
  video.renderFrame();
  assert.equal(video.framebuffer[0], 3);

  video.writeRegister(IO.LCDC, 0x93);
  video.vram.fill(0, 0x1800, 0x1800 + 1024);
  video.oam.set([16, 8, 1, 0x00]);
  video.renderFrame();
  assert.equal(video.framebuffer[0], 3);
  video.oam.set([16, 8, 1, 0x80]);
  video.vram.fill(1, 0x1800, 0x1800 + 1024);
  video.renderFrame();
  assert.equal(video.framebuffer[0], 3);
  assert.deepEqual(video.shadeHistogram().length, 4);
  assert.equal(video.toRGBA('mono').length, 192 * 144 * 4);
});

test('video timing raises VBlank and STAT interrupts', () => {
  const pocket = new Pocket();
  pocket.cpu.pc = 0xc000;
  pocket.bus.wram[0] = 0xf1;
  pocket.writeMemory(IO.STAT, 0x40);
  pocket.writeMemory(IO.LYC, 10);
  pocket.runCycles(456 * 12);
  assert.equal(pocket.bus.interruptFlags & 0x02, 0x02);
  pocket.bus.interruptFlags = 0;
  pocket.runFrame();
  assert.ok(pocket.video.frameCount >= 1);
  assert.equal(pocket.bus.interruptFlags & 0x01, 0x01);
  pocket.writeMemory(IO.LCDC, 0);
  assert.equal(pocket.readMemory(IO.LY), 0);
  assert.ok(pocket.video.shadeHistogram()[0] > 0);
});

test('OAM DMA and HDMA transfers', () => {
  const pocket = new Pocket();
  pocket.cpu.pc = 0xc000;
  pocket.bus.wram[0] = 0xf1;
  for (let i = 0; i < 160; i += 1) {
    pocket.bus.wram[0x100 + i] = i;
  }
  pocket.writeMemory(IO.DMA, 0xc1);
  pocket.runCycles(300);
  assert.equal(pocket.video.oam[0], 0);
  assert.equal(pocket.video.oam[159], 159);

  for (let i = 0; i < 32; i += 1) {
    pocket.bus.wram[0x200 + i] = 0xa0 + i;
  }
  pocket.writeMemory(IO.HDMA_SRC_HI, 0xc2);
  pocket.writeMemory(IO.HDMA_SRC_LO, 0x00);
  pocket.writeMemory(IO.HDMA_DST_HI, 0x00);
  pocket.writeMemory(IO.HDMA_DST_LO, 0x00);
  pocket.writeMemory(IO.HDMA_CTRL, 0x01);
  pocket.runCycles(200);
  assert.equal(pocket.video.vram[0], 0xa0);
  assert.equal(pocket.video.vram[31], 0xbf);
  assert.equal(pocket.readMemory(IO.HDMA_CTRL), 0xff);
});

test('HDMA hblank mode transfers one block per hblank', () => {
  const pocket = new Pocket();
  pocket.cpu.pc = 0xc000;
  pocket.bus.wram[0] = 0xf1;
  for (let i = 0; i < 32; i += 1) pocket.bus.wram[0x200 + i] = i + 1;
  pocket.writeMemory(IO.HDMA_SRC_HI, 0xc2);
  pocket.writeMemory(IO.HDMA_SRC_LO, 0x00);
  pocket.writeMemory(IO.HDMA_DST_HI, 0x00);
  pocket.writeMemory(IO.HDMA_DST_LO, 0x00);
  pocket.writeMemory(IO.HDMA_CTRL, 0x81);
  pocket.runCycles(456 * 3);
  assert.ok(pocket.video.vram[0] === 1);
  assert.ok(pocket.readMemory(IO.HDMA_CTRL) !== 0x01);
});

test('audio square channel, envelope, sweep and samples', () => {
  const audio = new Audio({ sampleRate: 44100 });
  audio.writeRegister(IO.CH1_SWEEP, 0x13);
  audio.writeRegister(IO.CH1_DUTY, 0x80);
  audio.writeRegister(IO.CH1_ENV, 0xf1);
  const register = frequencyToRegister(440);
  assert.ok(Math.abs(registerToFrequency(register) - 440) < 2);
  audio.writeRegister(IO.CH1_FREQ_LO, register & 0xff);
  audio.writeRegister(IO.CH1_FREQ_HI, 0x80 | (register >> 8));
  assert.equal(audio.channel1.enabled, true);
  audio.step(200000);
  const samples = audio.drainSamples();
  assert.ok(samples.length > 800);
  assert.ok(samples.some((sample) => Math.abs(sample) > 0.01));
  assert.ok(audio.channel1.envelope.volume < 15);
  assert.equal(audio.readRegister(IO.AUDIO_POWER) & 0x80, 0x80);
});

test('audio wave and noise channels are deterministic', () => {
  const makeNoise = () => {
    const audio = new Audio();
    audio.writeRegister(IO.CH4_ENV, 0xf0);
    audio.writeRegister(IO.CH4_POLY, 0x43);
    audio.writeRegister(IO.CH4_CTRL, 0x80);
    audio.step(10000);
    return audio;
  };
  const first = makeNoise();
  const second = makeNoise();
  assert.equal(first.channel4.lfsr, second.channel4.lfsr);
  assert.notEqual(first.channel4.lfsr, 0x7fff);

  const audio = new Audio();
  audio.writeRegister(IO.WAVE_RAM_START, 0x12);
  audio.writeRegister(IO.CH3_DAC, 0x80);
  audio.writeRegister(IO.CH3_VOLUME, 0x20);
  audio.writeRegister(IO.CH3_FREQ_LO, 0x00);
  audio.writeRegister(IO.CH3_FREQ_HI, 0x85);
  assert.equal(audio.channel3.enabled, true);
  audio.step(10000);
  assert.ok(audio.drainSamples().some((sample) => sample !== 0));

  audio.writeRegister(IO.AUDIO_POWER, 0x00);
  assert.equal(audio.channel3.enabled, false);
  assert.equal(audio.readRegister(IO.WAVE_RAM_START), 0x12);
});

test('savestate round-trip, checksum and ROM identity checks', () => {
  const pocket = createDemoPocket();
  pocket.runFrames(5);
  const state = saveState(pocket);
  const info = inspectSaveState(state);
  assert.equal(info.checksumValid, true);
  pocket.runFrames(5);
  const expectedFramebuffer = new Uint8Array(pocket.framebuffer);
  const expectedPc = pocket.cpu.pc;
  const expectedCycles = pocket.totalCycles;

  loadState(pocket, state);
  pocket.runFrames(5);
  assert.deepEqual(pocket.framebuffer, expectedFramebuffer);
  assert.equal(pocket.cpu.pc, expectedPc);
  assert.equal(pocket.totalCycles, expectedCycles);

  const corrupted = new Uint8Array(state);
  corrupted[corrupted.length - 5] ^= 0xff;
  assert.throws(() => loadState(pocket, corrupted), /checksum mismatch/);

  const other = romPocket('org $0200\nstart: halt');
  assert.throws(() => loadState(other, state), /different ROM/);

  const encoded = saveStateToBase64(pocket);
  loadStateFromBase64(pocket, encoded);
});

test('debugger breakpoints, watchpoints, step-over and trace', () => {
  const pocket = cpuPocket(`
    call subroutine
    ld a,$01
    ld ($c100),a
    halt
subroutine:
    ld a,$02
    ret
  `);
  const dbg = new Debugger(pocket, { trace: true });
  const over = dbg.stepOver();
  assert.equal(over.reason, 'step-over');
  assert.equal(pocket.cpu.a, 0x02);
  dbg.addWatchpoint(0xc100, 'write');
  const watched = dbg.run(20);
  assert.equal(watched.reason, 'watchpoint');
  assert.equal(watched.watchHits[0].value, 0x01);
  assert.ok(dbg.trace.length > 0);
  assert.match(dbg.disassemblyText(0xc000, 3), /call/);
  assert.match(dbg.memoryDump(0xc100, 16), /\$C100/);
  dbg.addWatch('result', 0xc100);
  assert.equal(dbg.evaluateWatches()[0].value, 0x01);
  dbg.setRegister('hl', 0x1234);
  assert.equal(dbg.registers().hl, 0x1234);
  dbg.detach();
});

test('debugger runTo stops at a breakpoint', () => {
  const pocket = cpuPocket(`
    ld a,$01
    inc a
    inc a
    halt
  `);
  const dbg = new Debugger(pocket);
  const result = dbg.runTo(0xc003);
  assert.equal(result.reason, 'breakpoint');
  assert.equal(pocket.cpu.a, 2);
  dbg.detach();
});

test('demo cartridge runs, renders, plays audio and reads joypad', () => {
  const pocket = createDemoPocket();
  assert.equal(pocket.header.title, 'PAW DEMO');
  pocket.runFrames(30);
  const histogram = pocket.video.shadeHistogram();
  assert.ok(histogram.every((count) => count > 0));
  assert.ok(pocket.peekMemory(0xc000) >= 28);
  assert.ok(pocket.peekMemory(0xc004) >= 28);
  const samples = pocket.drainAudioSamples();
  assert.ok(samples.length > 10000);
  assert.ok(samples.some((sample) => Math.abs(sample) > 0.05));
  const beforeX = pocket.peekMemory(0xc001);
  pocket.pressButton('right');
  pocket.runFrames(10);
  pocket.releaseButton('right');
  assert.equal(pocket.peekMemory(0xc001), beforeX + 10);
  assert.equal(pocket.stateSummary().mapper, 'paw1');
});

test('seeded power-on RAM and demo execution are deterministic', () => {
  const first = new Pocket({ seed: 1234 });
  const second = new Pocket({ seed: 1234 });
  const third = new Pocket({ seed: 4321 });
  assert.deepEqual(first.bus.wram, second.bus.wram);
  assert.notDeepEqual(first.bus.wram, third.bus.wram);

  const demoA = createDemoPocket();
  const demoB = createDemoPocket();
  demoA.runFrames(12);
  demoB.runFrames(12);
  assert.deepEqual(demoA.framebuffer, demoB.framebuffer);
  assert.equal(demoA.totalCycles, demoB.totalCycles);
  assert.equal(demoA.cpu.pc, demoB.cpu.pc);
});

test('machine runUntil and runCycles helpers', () => {
  const pocket = cpuPocket(`
    ld a,$00
loop:
    inc a
    cp a,$05
    jr nz,loop
    halt
  `);
  const result = pocket.runUntil((machine) => machine.cpu.a === 5, 10000);
  assert.equal(result.reached, true);
  const cycles = pocket.runCycles(100);
  assert.ok(cycles >= 100);
});

test('every defined opcode executes without an unimplemented path', () => {
  for (let opcode = 0; opcode < 256; opcode += 1) {
    if (opcode === 0xfe || opcode === 0xff || opcode === 0x9f) continue;
    const pocket = cpuPocket(`db $${opcode.toString(16)},$00,$00`);
    pocket.cpu.hl = 0xc100;
    pocket.cpu.de = 0xc200;
    pocket.cpu.bc = 0x0001;
    assert.doesNotThrow(() => pocket.step(), `primary $${opcode.toString(16)}`);
  }
  for (let opcode = 0; opcode < 256; opcode += 1) {
    const pocket = cpuPocket(`db $9f,$${opcode.toString(16)}`);
    pocket.cpu.hl = 0xc100;
    assert.doesNotThrow(() => pocket.step(), `ext $${opcode.toString(16)}`);
  }
  for (let opcode = 0; opcode < 0x20; opcode += 1) {
    const pocket = cpuPocket(`db $ff,$${opcode.toString(16)},$00,$00`);
    pocket.cpu.hl = 0xc100;
    pocket.cpu.de = 0xc200;
    pocket.cpu.bc = 0x0001;
    assert.doesNotThrow(() => pocket.step(), `ext2 $${opcode.toString(16)}`);
  }
});

test('video signed tile data, tall sprites and flipping', () => {
  const video = new Video();
  for (let row = 0; row < 16; row += 1) {
    video.vram[0x0800 + row * 2] = 0xff;
    video.vram[0x0800 + row * 2 + 1] = 0xff;
  }
  video.vram.fill(0x80, 0x1800, 0x1800 + 1024);
  video.writeRegister(IO.LCDC, 0x83);
  video.renderFrame();
  assert.equal(video.framebuffer[0], 3);

  video.vram.fill(0, 0x1800, 0x1800 + 1024);
  for (let row = 0; row < 8; row += 1) {
    video.vram[row * 2] = 0x80;
    video.vram[row * 2 + 1] = 0x80;
    video.vram[16 + row * 2] = 0x01;
    video.vram[16 + row * 2 + 1] = 0x01;
  }
  video.oam.set([16, 8, 0, 0x20]);
  video.writeRegister(IO.LCDC, 0x97);
  video.renderFrame();
  assert.equal(video.framebuffer[7], 3);
  assert.equal(video.framebuffer[8 * 192], 3);
  assert.equal(video.framebuffer[8 * 192 + 7], 0);
});

test('audio panning, master volume and length counter', () => {
  const audio = new Audio();
  audio.writeRegister(IO.CH2_DUTY, 0xbf);
  audio.writeRegister(IO.CH2_ENV, 0xf0);
  audio.writeRegister(IO.CH2_FREQ_LO, 0x00);
  audio.writeRegister(IO.CH2_FREQ_HI, 0xc7);
  audio.writeRegister(IO.PANNING, 0x02);
  audio.writeRegister(IO.MASTER_VOLUME, 0x07);
  const [left, right] = audio.mixSample();
  assert.equal(left, 0);
  assert.notEqual(right, 0);
  assert.equal(audio.channel2.length.enabled, true);
  for (let i = 0; i < 4 && audio.channel2.enabled; i += 1) {
    audio.channel2.clockLength();
  }
  assert.equal(audio.channel2.enabled, false);
});
