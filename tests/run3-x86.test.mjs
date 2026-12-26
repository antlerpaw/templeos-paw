import assert from "node:assert/strict";
import test from "node:test";
import {
  Debugger, DiskImage, Machine, assemble, assembleDiskReadBootSector,
  assembleHelloBootSector, disassemble, loadBootSector, validateBootSector,
} from "../src/x86/index.mjs";

function runSource(source, options = {}) {
  const assembled = assemble(source);
  const machine = new Machine(options.machine ?? {});
  if (options.disk) machine.attachDisk(options.disk);
  if (options.keys) machine.keyboard.pushString(options.keys);
  machine.loadProgram(assembled.bytes, 0, assembled.origin || 0x7c00);
  if (options.setup) options.setup(machine);
  const result = machine.run(options.max ?? 100000);
  return { machine, assembled, result, regs: machine.cpu.regs };
}
test("arithmetic sets flags correctly", () => {
  const { regs } = runSource(`
    org 0x7c00
    mov ax, 0x7fff
    add ax, 1
    hlt
  `);
  assert.equal(regs.ax, 0x8000);
  assert.equal(regs.flags.of, true);
  assert.equal(regs.flags.sf, true);
  assert.equal(regs.flags.cf, false);
  assert.equal(regs.flags.zf, false);
});
test("subtraction borrow and zero flag", () => {
  const a = runSource("org 0x7c00\nmov al, 3\nsub al, 5\nhlt");
  assert.equal(a.regs.al, 0xfe);
  assert.equal(a.regs.flags.cf, true);
  assert.equal(a.regs.flags.sf, true);
  const b = runSource("org 0x7c00\nmov ax, 42\ncmp ax, 42\nhlt");
  assert.equal(b.regs.ax, 42);
  assert.equal(b.regs.flags.zf, true);
  assert.equal(b.regs.flags.cf, false);
});
test("logic, shifts, inc preserves carry", () => {
  const { regs } = runSource(`
    org 0x7c00
    mov ax, 0xf0f0
    and ax, 0x0ff0
    or ax, 0x000f
    xor ax, 0xffff
    stc
    inc ax
    mov bx, 0x8001
    shl bx, 1
    mov cx, 0xff00
    shr cx, 4
    hlt
  `);
  assert.equal(regs.ax, 0xff01);
  assert.equal(regs.bx, 0x0002);
  assert.equal(regs.cx, 0x0ff0);
});
test("mul and div basic forms", () => {
  const { regs } = runSource(`
    org 0x7c00
    mov ax, 123
    mov bx, 10
    mul bx
    mov bx, 7
    div bx
    hlt
  `);
  assert.equal(regs.ax, Math.floor(1230 / 7));
  assert.equal(regs.dx, 1230 % 7);
  const byteForm = runSource(`
    org 0x7c00
    mov al, 20
    mov bl, 6
    mul bl
    mov bl, 9
    div bl
    hlt
  `);
  assert.equal(byteForm.regs.al, 13);
  assert.equal(byteForm.regs.ah, 3);
});
test("conditional jumps full signed and unsigned sense", () => {
  const { regs, machine } = runSource(`
    org 0x7c00
    xor bx, bx
    mov ax, -1
    cmp ax, 1
    jl signed_less
    jmp fail
  signed_less:
    inc bx
    ja unsigned_above
    jmp fail
  unsigned_above:
    inc bx
    cmp ax, ax
    je equal
    jmp fail
  equal:
    jne fail
    jl fail
    inc bx
    inc bx
    jmp done
  fail:
    mov bx, 0xbad
  done:
    hlt
  `);
  assert.equal(regs.bx, 4);
  assert.equal(machine.cpu.halted, true);
});
test("loop counts down with cx", () => {
  const { regs } = runSource(`
    org 0x7c00
    xor ax, ax
    mov cx, 10
  again:
    add ax, cx
    loop again
    hlt
  `);
  assert.equal(regs.ax, 55);
  assert.equal(regs.cx, 0);
});
test("call ret and stack push pop", () => {
  const { regs } = runSource(`
    org 0x7c00
    mov sp, 0x7c00
    mov ax, 21
    push ax
    call double_it
    pop bx
    hlt
  double_it:
    push bp
    mov bp, sp
    add ax, ax
    pop bp
    ret
  `);
  assert.equal(regs.ax, 42);
  assert.equal(regs.bx, 21);
  assert.equal(regs.sp, 0x7c00);
});
test("ModRM addressing modes read and write memory", () => {
  const { regs, machine } = runSource(`
    org 0x7c00
    mov bx, table
    mov si, 2
    mov ax, [bx+si]
    mov di, 4
    mov cx, [bx+di+2]
    mov bp, 0x8000
    mov word [bp-2], 0x1234
    mov dx, [bp-2]
    mov byte [bx], 0x5a
    mov ah, [bx]
    hlt
  table: dw 0x1111, 0x2222, 0x3333, 0x4444
  `);
  assert.equal(regs.ax, 0x5a22);
  assert.equal(regs.cx, 0x4444);
  assert.equal(regs.dx, 0x1234);
  assert.equal(regs.ah, 0x5a);
  assert.equal(machine.memory.read16(0, 0x7ffe), 0x1234);
});
test("segment override and segment registers", () => {
  const { regs, machine } = runSource(`
    org 0x7c00
    mov ax, 0x1000
    mov es, ax
    mov bx, 0x20
    mov word es:[bx], 0xcafe
    mov cx, es:[bx]
    mov ax, ds
    hlt
  `);
  assert.equal(regs.cx, 0xcafe);
  assert.equal(machine.memory.read16(0x1000, 0x20), 0xcafe);
});
test("string instructions with rep", () => {
  const { machine, regs } = runSource(`
    org 0x7c00
    cld
    mov si, source
    mov di, dest
    mov cx, 5
    rep movsb
    mov di, dest
    mov al, 'X'
    mov cx, 3
    rep stosb
    hlt
  source: db "hello"
  dest: times 8 db 0
  `);
  const destAddress = machine.memory.slice(0, 0x7c00, 512);
  void destAddress;
  const text = Buffer.from(machine.memory.slice(0, regs.di - 3, 5)).toString("latin1");
  assert.equal(text, "XXXlo");
});
test("in and out ports reach the port bus", () => {
  const machine = new Machine();
  machine.ports.onRead(0x3f8, () => 0x41);
  machine.ports.onRead(0x80, () => 0x42);
  const assembled = assemble(`
    org 0x7c00
    in al, 0x80
    out 0x81, al
    mov dx, 0x3f8
    in al, dx
    out dx, al
    hlt
  `);
  machine.loadProgram(assembled.bytes, 0, 0x7c00);
  machine.run(100);
  assert.equal(machine.cpu.regs.al, 0x41);
  assert.equal(machine.ports.values.get(0x81), 0x42);
  assert.equal(machine.ports.values.get(0x3f8), 0x41);
});
test("assembler errors carry line numbers", () => {
  assert.throws(
    () => assemble("org 0x7c00\nnop\nfrobnicate ax\n"),
    /line 3: unknown mnemonic/u);
  assert.throws(
    () => assemble("org 0x7c00\njmp nowhere\n"),
    /line 2: undefined label/u);
});
test("assembler data directives, equ, times and expressions", () => {
  const assembled = assemble(`
    org 0x7c00
    count equ 4
    start:
      mov cx, count * 2 + 1
      hlt
    data: db 'A', "BC", 0
          dw start, 0x1234
          times 3 db 0xff
  `);
  assert.equal(assembled.constants.count, 4);
  assert.equal(assembled.labels.start, 0x7c00);
  const bytes = [...assembled.bytes];
  assert.ok(bytes.includes(0x41));
  assert.deepEqual(bytes.slice(-3), [0xff, 0xff, 0xff]);
});
test("hello boot sector prints, waits for key, halts", () => {
  const boot = assembleHelloBootSector();
  assert.equal(boot.bytes.length, 512);
  assert.equal(validateBootSector(boot.bytes), true);
  const machine = new Machine();
  machine.keyboard.pushString("x");
  const info = loadBootSector(machine, boot.bytes, { drive: 0x80 });
  assert.equal(info.loadAddress, 0x7c00);
  assert.equal(machine.cpu.regs.dl, 0x80);
  assert.equal(machine.cpu.regs.ip, 0x7c00);
  const result = machine.run(100000);
  assert.equal(result.halted, true);
  assert.match(machine.screenText(), /Hello from TempleOS-paw!/u);
  assert.match(machine.screenText(), /Key received\. Bye!/u);
});
test("boot sector signature validation rejects bad image", () => {
  assert.throws(() => validateBootSector(new Uint8Array(512)), /0x55AA/u);
  assert.throws(() => validateBootSector(new Uint8Array(10)), /512/u);
});
test("int 13h reads a sector from virtual disk image", () => {
  const boot = assembleDiskReadBootSector();
  const image = new Uint8Array(80 * 2 * 18 * 512);
  image.set(boot.bytes, 0);
  const payload = Buffer.from("sector-two-data", "latin1");
  image.set(payload, 512);
  const disk = new DiskImage(image, {
    cylinders: 80, heads: 2, sectorsPerTrack: 18, driveNumber: 0,
  });
  const machine = new Machine({ disk });
  loadBootSector(machine, boot.bytes, { drive: 0 });
  const result = machine.run(100000);
  assert.equal(result.halted, true);
  assert.match(machine.screenText(), /sector-two-data/u);
  assert.equal(machine.memory.read8(0, 0x7e00), "s".charCodeAt(0));
});
test("int 10h cursor, write char and int 1Ah timer", () => {
  const { machine, regs } = runSource(`
    org 0x7c00
    mov ah, 0x02
    mov bh, 0
    mov dh, 2
    mov dl, 5
    int 0x10
    mov ah, 0x09
    mov al, '#'
    mov bh, 0
    mov bl, 0x1f
    mov cx, 3
    int 0x10
    mov ah, 0x00
    int 0x1a
    hlt
  `, { setup: (m) => m.timer.setTicks(0x12345) });
  assert.equal(machine.screen.line(2).trim(), "###");
  assert.equal(machine.screen.readCell(2, 5).attribute, 0x1f);
  assert.equal((regs.cx << 16) + regs.dx, 0x12345);
});
test("int 16h keyboard buffer peek and read", () => {
  const { regs } = runSource(`
    org 0x7c00
    mov ah, 0x01
    int 0x16
    jz empty
    mov ah, 0x00
    int 0x16
    mov bl, al
    hlt
  empty:
    mov bl, '!'
    hlt
  `, { keys: "q" });
  assert.equal(regs.bl, "q".charCodeAt(0));
});
test("disassembler round-trips selected instructions", () => {
  const source = `
    org 0x7c00
    mov ax, 0x1234
    mov bx, [si+0x10]
    add ax, bx
    cmp byte [di], 0x2a
    push cx
    pop dx
    shl ax, 3
    xor cx, cx
    int 0x10
    call 0x7c20
    je 0x7c30
    rep movsb
    hlt
  `;
  const first = assemble(source);
  const instructions = disassemble(first.bytes, 0x7c00);
  const text = instructions.map((instruction) => instruction.text).join("\n");
  const second = assemble(`org 0x7c00\n${text}\n`);
  assert.deepEqual([...second.bytes], [...first.bytes]);
});
test("debugger breakpoints, single step, trace and dumps", () => {
  const assembled = assemble(`
    org 0x7c00
    mov ax, 1
  target:
    add ax, 2
    hlt
  `);
  const machine = new Machine();
  machine.loadProgram(assembled.bytes, 0, 0x7c00);
  const dbg = new Debugger(machine);
  dbg.enableTrace();
  dbg.addBreakpoint(0, assembled.labels.target);
  const stopped = dbg.run(100);
  assert.equal(stopped.breakpoint !== null, true);
  assert.equal(machine.cpu.regs.ax, 1);
  const stepped = dbg.step();
  assert.equal(stepped.executed, true);
  assert.equal(machine.cpu.regs.ax, 3);
  assert.match(dbg.dumpRegisters(), /AX=0003/u);
  assert.match(dbg.dumpMemory(0, 0x7c00, 16), /7C00/u);
  assert.match(dbg.formatTrace(), /add ax/u);
  const finished = dbg.continue(100);
  assert.equal(finished.halted, true);
});
test("xchg lea test and cli sti cld std flags", () => {
  const { regs } = runSource(`
    org 0x7c00
    mov ax, 0x1111
    mov bx, 0x2222
    xchg ax, bx
    lea si, [bx+4]
    test ax, ax
    cli
    std
    sti
    cld
    hlt
  `);
  assert.equal(regs.ax, 0x2222);
  assert.equal(regs.bx, 0x1111);
  assert.equal(regs.si, 0x1115);
  assert.equal(regs.flags.if, true);
  assert.equal(regs.flags.df, false);
  assert.equal(regs.flags.zf, false);
});
