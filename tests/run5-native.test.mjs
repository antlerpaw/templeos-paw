import { test } from 'node:test';
import assert from 'node:assert/strict';

import { tokenize } from '../src/native/lexer.mjs';
import { parse, prettyPrint } from '../src/native/parser.mjs';
import { lowerProgram, formatIR } from '../src/native/ir.mjs';
import {
  allocateFunction, buildIntervals, verifyAllocation, linearScan,
} from '../src/native/regalloc.mjs';
import {
  encodeToArray, encodeProgram, reg, immOp, mem, memIndexed,
  ripRef, labelOp, labelInstr, instr,
} from '../src/native/encoder.mjs';
import { peepholeOptimize } from '../src/native/peephole.mjs';
import { decodeInstruction, disassemble, verifyDecodable } from '../src/native/disasm.mjs';
import { assemble, parseAssembly, undefinedSymbols } from '../src/native/assembler.mjs';
import {
  parseElf, verifyElf, PT_LOAD, PF_R, PF_X, ET_EXEC, ET_REL, EM_X86_64,
} from '../src/native/elf.mjs';
import { compile, compileToObject, compileToAssembly } from '../src/native/compiler.mjs';

// ---------------------------------------------------------------- lexer

test('lexer tokenises numbers, strings, keywords and operators', () => {
  const tokens = tokenize('fn main() { let x = 0x2A + 0b101; return x << 2; }');
  assert.equal(tokens[0].value, 'fn');
  assert.equal(tokens[0].type, 'keyword');
  const ints = tokens.filter((t) => t.type === 'int').map((t) => t.value);
  assert.deepEqual(ints, [42n, 5n, 2n]);
  assert.ok(tokens.some((t) => t.value === '<<'));
  assert.equal(tokens.at(-1).type, 'eof');
});

test('lexer decodes string and char escapes', () => {
  const tokens = tokenize(String.raw`const S = "a\n\t\x41"; fn f() { return 'z'; }`);
  const string = tokens.find((t) => t.type === 'string');
  assert.equal(string.value, 'a\n\tA');
  const ints = tokens.filter((t) => t.type === 'int').map((t) => t.value);
  assert.deepEqual(ints, [122n]);
});

test('lexer rejects unterminated string and bad characters with position', () => {
  assert.throws(() => tokenize('fn f() { return "oops; }'), /unterminated string/);
  assert.throws(() => tokenize('fn f() { return @; }'), /1:17: unexpected character/);
  assert.throws(() => tokenize('/* never closed'), /unterminated block comment/);
});

// --------------------------------------------------------------- parser

test('parser respects operator precedence and associativity', () => {
  const program = parse('fn f() { return 1 + 2 * 3 - 4; }');
  const ret = program.items[0].body.statements[0];
  assert.equal(ret.value.operator, '-');
  assert.equal(ret.value.left.operator, '+');
  assert.equal(ret.value.left.right.operator, '*');
  const cmp = parse('fn f(a, b) { return a < b == true; }');
  const cmpRet = cmp.items[0].body.statements[0].value;
  assert.equal(cmpRet.operator, '==');
  assert.equal(cmpRet.left.operator, '<');
});

test('parser handles else-if, compound assignment and calls', () => {
  const source = `
    fn g(x) { return x; }
    fn f(x) {
      x += g(1);
      if (x == 0) { return 1; } else if (x == 1) { return 2; } else { return 3; }
    }`;
  const program = parse(source);
  assert.equal(program.items.length, 2);
  const printed = prettyPrint(program);
  assert.match(printed, /fn f\(x\)/);
  assert.match(printed, /else/);
  assert.throws(() => parse('fn f( { return 1; }'), /expected/);
  assert.throws(() => parse('fn f() { let = 3; }'), /expected variable name/);
});

// ------------------------------------------------------------------- IR

test('IR lowering folds constants and branches on comparisons directly', () => {
  const program = lowerProgram(parse(`
    fn f(x) {
      let y = 2 * 3 + 4;
      if (x < y) { return y; }
      return x;
    }`));
  const fn = program.functions[0];
  const text = formatIR(fn);
  assert.match(text, /if %0\(x\) ge %1\(y\) jmp/);
  assert.ok(fn.ir.some((i) => i.op === 'cjmp' && i.cond === 'ge'));
  assert.ok(!fn.ir.some((i) => i.op === 'bin' && i.operator === '*'));
});

test('IR lowering short-circuits && and || with labels', () => {
  const program = lowerProgram(parse(
    'fn f(a, b) { if (a != 0 && b != 0) { return 1; } return 0; }',
  ));
  const fn = program.functions[0];
  // Branching on false for && emits one conditional jump per operand.
  assert.equal(fn.ir.filter((i) => i.op === 'cjmp').length, 2);
  // Materialising && as a value needs the skip label.
  const value = lowerProgram(parse('fn f(a, b) { return a && b; }')).functions[0];
  assert.ok(value.ir.some((i) => i.op === 'label' && i.name.includes('and_skip')));
});

test('semantic errors: undefined name, wrong arity, duplicates, break', () => {
  assert.throws(() => lowerProgram(parse('fn f() { return missing; }')), /undefined variable/);
  assert.throws(
    () => lowerProgram(parse('fn g(a) { return a; } fn f() { return g(1, 2); }')),
    /takes 1 argument/,
  );
  assert.throws(
    () => lowerProgram(parse('fn f() { return 1; } fn f() { return 2; }')),
    /duplicate function/,
  );
  assert.throws(() => lowerProgram(parse('fn f() { break; }')), /outside a loop/);
  assert.throws(
    () => lowerProgram(parse('fn f() { let x = 1; let x = 2; return x; }')),
    /already declared/,
  );
});

test('strings are interned once in IR program', () => {
  const program = lowerProgram(parse(
    'fn f() { let a = "hi"; let b = "hi"; let c = "yo"; return a != b; }',
  ));
  assert.equal(program.strings.length, 2);
  assert.deepEqual([...program.strings[0].bytes], [0x68, 0x69]);
});

// ------------------------------------------------------------- regalloc

test('linear scan assigns non-overlapping intervals the same register', () => {
  const intervals = [
    { vreg: 0, start: 0, end: 2, crossesCall: false },
    { vreg: 1, start: 3, end: 5, crossesCall: false },
    { vreg: 2, start: 1, end: 4, crossesCall: false },
  ];
  const { assignment, spillCount } = linearScan(intervals, { registers: ['rbx', 'r12'] });
  assert.equal(spillCount, 0);
  assert.equal(assignment.get(0).reg, assignment.get(1).reg);
  assert.notEqual(assignment.get(0).reg, assignment.get(2).reg);
  assert.deepEqual(verifyAllocation(intervals, assignment), []);
});

test('linear scan spills when registers run out, furthest end first', () => {
  const intervals = Array.from({ length: 6 }, (_, i) => ({
    vreg: i, start: 0, end: 10 + i, crossesCall: false,
  }));
  const { assignment, spillCount } = linearScan(intervals, {
    registers: ['rbx', 'r12'],
    calleeSaved: ['rbx', 'r12'],
  });
  assert.equal(spillCount, 4);
  assert.deepEqual(verifyAllocation(intervals, assignment), []);
});

test('allocation of a register-hungry function has no conflicts', () => {
  const vars = Array.from({ length: 14 }, (_, i) => `let v${i} = x + ${i};`).join('\n');
  const sum = Array.from({ length: 14 }, (_, i) => `v${i}`).join(' + ');
  const program = lowerProgram(parse(`fn f(x) { ${vars} return ${sum}; }`));
  const fn = program.functions[0];
  const allocation = allocateFunction(fn);
  assert.ok(allocation.spillCount > 0, 'expected spills with 14 live values');
  assert.deepEqual(verifyAllocation(allocation.intervals, allocation.assignment), []);
  // Every vreg has exactly one home.
  assert.equal(allocation.assignment.size, fn.vregCount);
});

test('values live across a call never get caller-saved registers', () => {
  const program = lowerProgram(parse(`
    fn g(x) { return x + 1; }
    fn f(x) {
      let a = x + 1;
      let b = x + 2;
      let c = g(x);
      return a + b + c;
    }`));
  const fn = program.functions.find((entry) => entry.name === 'f');
  const allocation = allocateFunction(fn);
  const crossing = allocation.intervals.filter((interval) => interval.crossesCall);
  assert.ok(crossing.length >= 2);
  for (const interval of crossing) {
    const loc = allocation.assignment.get(interval.vreg);
    if (loc.kind === 'reg') {
      assert.ok(
        ['rbx', 'r12', 'r13', 'r14', 'r15'].includes(loc.reg),
        `vreg ${interval.vreg} in ${loc.reg} across call`,
      );
    }
  }
  assert.deepEqual(verifyAllocation(buildIntervals(fn), allocation.assignment), []);
});

// -------------------------------------------------------------- encoder

test('encoder emits known instruction byte patterns', () => {
  const cases = [
    [['push', reg('rbp')], [0x55]],
    [['mov', reg('rbp'), reg('rsp')], [0x48, 0x89, 0xe5]],
    [['ret'], [0xc3]],
    [['xor', reg('eax'), reg('eax')], [0x31, 0xc0]],
    [['mov', reg('rax'), immOp(1)], [0x48, 0xc7, 0xc0, 1, 0, 0, 0]],
    [['mov', reg('eax'), immOp(60)], [0xb8, 60, 0, 0, 0]],
    [['add', reg('rax'), reg('rcx')], [0x48, 0x01, 0xc8]],
    [['sub', reg('rsp'), immOp(16)], [0x48, 0x83, 0xec, 16]],
    [['sub', reg('rsp'), immOp(128)], [0x48, 0x81, 0xec, 128, 0, 0, 0]],
    [['cmp', reg('rax'), reg('rcx')], [0x48, 0x39, 0xc8]],
    [['imul', reg('rax'), reg('rcx')], [0x48, 0x0f, 0xaf, 0xc1]],
    [['idiv', reg('rcx')], [0x48, 0xf7, 0xf9]],
    [['cqo'], [0x48, 0x99]],
    [['mov', reg('rax'), mem('rbp', -8)], [0x48, 0x8b, 0x45, 0xf8]],
    [['mov', mem('rbp', -8), reg('rax')], [0x48, 0x89, 0x45, 0xf8]],
    [['mov', reg('rax'), mem('rsp', 0)], [0x48, 0x8b, 0x04, 0x24]],
    [['mov', reg('rax'), mem('rbp', 0)], [0x48, 0x8b, 0x45, 0x00]],
    [['mov', reg('rax'), mem('r12', 0)], [0x49, 0x8b, 0x04, 0x24]],
    [['push', reg('r12')], [0x41, 0x54]],
    [['pop', reg('r12')], [0x41, 0x5c]],
    [['mov', reg('r10'), reg('rdi')], [0x49, 0x89, 0xfa]],
    [['mov', reg('rax'), reg('r10')], [0x4c, 0x89, 0xd0]],
    [['sete', reg('al')], [0x0f, 0x94, 0xc0]],
    [['setne', reg('al')], [0x0f, 0x95, 0xc0]],
    [['movzx', reg('rax'), reg('al')], [0x48, 0x0f, 0xb6, 0xc0]],
    [['shl', reg('rax'), immOp(3)], [0x48, 0xc1, 0xe0, 3]],
    [['shl', reg('rax'), reg('cl')], [0x48, 0xd3, 0xe0]],
    [['sar', reg('rax'), immOp(1)], [0x48, 0xd1, 0xf8]],
    [['neg', reg('rax')], [0x48, 0xf7, 0xd8]],
    [['not', reg('rax')], [0x48, 0xf7, 0xd0]],
    [['test', reg('rax'), reg('rax')], [0x48, 0x85, 0xc0]],
    [['syscall'], [0x0f, 0x05]],
    [['mov', reg('rax'), memIndexed('rax', 'rcx', 4, 16)],
      [0x48, 0x8b, 0x44, 0x88, 16]],
    [['lea', reg('rax'), memIndexed('rbx', 'rcx', 8, 0)],
      [0x48, 0x8d, 0x04, 0xcb]],
    [['imul', reg('rax'), reg('rax'), immOp(7)], [0x48, 0x6b, 0xc0, 7]],
    [['add', reg('rax'), immOp(-1)], [0x48, 0x83, 0xc0, 0xff]],
  ];
  for (const [[op, ...args], expected] of cases) {
    assert.deepEqual(encodeToArray(op, ...args), expected, `${op} encoding`);
  }
});

test('encoder emits imm64 moves with REX.B for extended registers', () => {
  assert.deepEqual(
    encodeToArray('mov', reg('rax'), immOp(0x1122334455667788n)),
    [0x48, 0xb8, 0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11],
  );
  assert.deepEqual(
    encodeToArray('mov', reg('r8'), immOp(0x1122334455667788n)),
    [0x49, 0xb8, 0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11],
  );
});

test('encoder resolves rel32 branches and RIP-relative lea', () => {
  const encoded = encodeProgram([
    labelInstr('start'),
    instr('call', labelOp('helper')),
    instr('je', labelOp('start')),
    instr('lea', reg('rdi'), ripRef('msg')),
    labelInstr('helper'),
    instr('ret'),
  ], { baseAddress: 0x401000, symbols: new Map([['msg', 0x402000]]) });
  const decoded = disassemble(encoded.bytes, 0x401000);
  assert.equal(decoded[0].mnemonic, 'call');
  assert.equal(decoded[0].operands[0].address, encoded.symbols.get('helper'));
  assert.equal(decoded[1].mnemonic, 'je');
  assert.equal(decoded[1].operands[0].address, 0x401000);
  assert.equal(decoded[2].mnemonic, 'lea');
  assert.equal(decoded[2].operands[1].target, 0x402000);
  assert.deepEqual(encoded.relocations, []);
});

test('encoder records relocations for undefined symbols', () => {
  const encoded = encodeProgram([
    instr('call', labelOp('puts')),
    instr('lea', reg('rdi'), ripRef('.Lstr0')),
    instr('ret'),
  ]);
  assert.equal(encoded.relocations.length, 2);
  assert.equal(encoded.relocations[0].type, 'R_X86_64_PLT32');
  assert.equal(encoded.relocations[0].symbol, 'puts');
  assert.equal(encoded.relocations[0].addend, -4);
  assert.equal(encoded.relocations[0].offset, 1);
  assert.equal(encoded.relocations[1].type, 'R_X86_64_PC32');
  assert.equal(encoded.relocations[1].offset, 5 + 3);
});

// ------------------------------------------------------------- peephole

test('peephole removes redundant moves and folds idioms', () => {
  const { instructions, stats } = peepholeOptimize([
    instr('mov', reg('rax'), reg('rax')),
    instr('mov', reg('rbx'), immOp(0)),
    instr('add', reg('rcx'), immOp(0)),
    instr('imul', reg('rdx'), immOp(8)),
    instr('push', reg('r12')),
    instr('pop', reg('r12')),
    instr('cmp', reg('rax'), immOp(0)),
    instr('ret'),
    instr('mov', reg('rax'), immOp(99)),
  ]);
  const ops = instructions.map((i) => i.op);
  assert.deepEqual(ops, ['xor', 'shl', 'test', 'ret']);
  assert.equal(instructions[0].args[0].name, 'ebx');
  assert.equal(instructions[1].args[1].value, 3n);
  assert.ok(stats['mov-self'] >= 1);
  assert.ok(stats.unreachable >= 1);
});

test('peephole threads jumps and drops jump-to-next', () => {
  const { instructions } = peepholeOptimize([
    instr('jmp', labelOp('a')),
    labelInstr('b'),
    instr('ret'),
    labelInstr('a'),
    instr('jmp', labelOp('b')),
  ]);
  // Threading rewrites jmp a -> jmp b, then jump-to-next removes it
  // entirely because label b follows immediately.
  assert.ok(!instructions.some((i) => i.op === 'jmp' && i.args[0].name === 'a'));
});

// ----------------------------------------------------------- disassembler

test('disassembler decodes known bytes back to text', () => {
  const cases = [
    [[0x55], 'push rbp'],
    [[0x48, 0x89, 0xe5], 'mov rbp, rsp'],
    [[0x48, 0x83, 0xec, 0x10], 'sub rsp, 16'],
    [[0x48, 0x8b, 0x45, 0xf8], 'mov rax, [rbp - 8]'],
    [[0x48, 0x01, 0xc8], 'add rax, rcx'],
    [[0x0f, 0x05], 'syscall'],
    [[0xc3], 'ret'],
    [[0x41, 0x54], 'push r12'],
    [[0x48, 0xf7, 0xf9], 'idiv rcx'],
    [[0x48, 0x99], 'cqo'],
  ];
  for (const [bytes, text] of cases) {
    const decoded = decodeInstruction(Uint8Array.from(bytes), 0, 0x401000);
    assert.equal(decoded.text, text);
    assert.equal(decoded.length, bytes.length);
  }
  assert.throws(() => decodeInstruction(Uint8Array.from([0x48]), 0, 0), /truncated|unsupported/);
});

// ------------------------------------------------------------- assembler

test('assembler roundtrip: asm -> bytes -> disasm keeps mnemonics', () => {
  const source = `
    main:
        push rbp
        mov rbp, rsp
        sub rsp, 16
        mov rax, [rbp - 8]
        mov rcx, [rax + rcx*4 + 16]
        add rax, rcx
        imul rax, rax, 3
        cmp rax, 10
        jge done
        shl rax, 2
    done:
        add rsp, 16
        pop rbp
        ret`;
  const assembled = assemble(source, { baseAddress: 0x401000 });
  const decoded = verifyDecodable(assembled.bytes, 0x401000);
  const expected = parseAssembly(source).instructions
    .filter((i) => i.op !== 'label')
    .map((i) => i.op);
  assert.deepEqual(decoded.map((i) => i.mnemonic), expected);
  assert.equal(assembled.symbols.get('main'), 0x401000);
  const jge = decoded.find((i) => i.mnemonic === 'jge');
  assert.equal(jge.operands[0].address, assembled.symbols.get('done'));
});

test('assembler handles directives, rip labels and extern relocations', () => {
  const assembled = assemble(`
    .globl main
    main:
        lea rdi, [rip + msg]
        call puts
        xor eax, eax
        ret
    msg:
        .asciz "hi"
        .align 8
        .quad main`);
  assert.ok(assembled.globals.has('main'));
  assert.deepEqual(undefinedSymbols(assembled), ['puts']);
  assert.equal(assembled.relocations[0].type, 'R_X86_64_PLT32');
  // "hi\0" is present in the byte stream.
  const text = [...assembled.bytes];
  const at = text.findIndex((b, i) => b === 0x68 && text[i + 1] === 0x69 && text[i + 2] === 0);
  assert.ok(at > 0);
  assert.throws(() => assemble('frobnicate rax'), /unknown mnemonic/);
  assert.throws(() => assemble('mov rax, [rsp + rsp]'), /index|too many/);
});

// ------------------------------------------------------------------ ELF

test('compiled executable has ELF magic, headers and PT_LOAD segments', () => {
  const result = compile('fn main() { return 42; }');
  assert.deepEqual([...result.elf.slice(0, 4)], [0x7f, 0x45, 0x4c, 0x46]);
  assert.equal(result.elf[4], 2); // ELFCLASS64
  assert.equal(result.elf[5], 1); // little-endian
  const parsed = parseElf(result.elf);
  assert.equal(parsed.header.type, ET_EXEC);
  assert.equal(parsed.header.machine, EM_X86_64);
  assert.equal(parsed.header.entry, result.entry);
  assert.equal(result.entryName, '_start');
  const loads = parsed.programHeaders.filter((ph) => ph.type === PT_LOAD);
  assert.ok(loads.length >= 1);
  assert.ok(loads[0].flags & PF_R);
  assert.ok(loads[0].flags & PF_X);
  assert.deepEqual(verifyElf(result.elf), []);
  // Entry bytes are _start: xor ebp, ebp; call main.
  const entryOffset = result.entry - loads[0].vaddr + loads[0].offset;
  assert.deepEqual([...result.elf.slice(entryOffset, entryOffset + 3)], [0x31, 0xed, 0xe8]);
});

test('string constants land in a read-only PT_LOAD and lea points at them', () => {
  const result = compile(`
    const MSG = "sata andagi";
    fn main() { let s = MSG; return s != 0; }`);
  const parsed = parseElf(result.elf);
  const loads = parsed.programHeaders.filter((ph) => ph.type === PT_LOAD);
  assert.equal(loads.length, 2);
  const rodataSegment = loads[1];
  assert.equal(rodataSegment.flags, PF_R);
  const stored = new TextDecoder().decode(
    result.elf.slice(rodataSegment.offset, rodataSegment.offset + 11),
  );
  assert.equal(stored, 'sata andagi');
  assert.equal(result.elf[rodataSegment.offset + 11], 0);
  const decoded = disassemble(result.text, result.layout.textVaddr);
  const lea = decoded.find((i) => i.mnemonic === 'lea');
  assert.equal(lea.operands[1].target, rodataSegment.vaddr);
});

test('relocatable object carries symbols and .rela.text entries', () => {
  const result = compileToObject(`
    extern fn puts(s);
    fn main() { return puts("hello"); }`);
  const parsed = parseElf(result.elf);
  assert.equal(parsed.header.type, ET_REL);
  const names = parsed.sections.map((s) => s.name);
  assert.ok(names.includes('.text'));
  assert.ok(names.includes('.rodata'));
  assert.ok(names.includes('.rela.text'));
  assert.ok(names.includes('.symtab'));
  const puts = parsed.symbols.find((s) => s.name === 'puts');
  assert.equal(puts.shndx, 0); // undefined
  const main = parsed.symbols.find((s) => s.name === 'main');
  assert.ok(main.shndx > 0);
  const types = parsed.relocations.map((r) => r.typeName).sort();
  assert.deepEqual(types, ['R_X86_64_PC32', 'R_X86_64_PLT32']);
  assert.deepEqual(verifyElf(result.elf), []);
});

test('executable link refuses unresolved externs', () => {
  assert.throws(
    () => compile('extern fn puts(s); fn main() { return puts("x"); }'),
    /unresolved symbol.*puts/,
  );
});

// -------------------------------------------------------------- codegen

test('codegen emits SysV prologue, argument moves and epilogue', () => {
  const { assembly } = compileToAssembly(
    'fn add(a, b) { return a + b; } fn main() { return add(2, 3); }',
  );
  assert.match(assembly, /add:\n {4}push rbp\n {4}mov rbp, rsp/);
  assert.match(assembly, /call add/);
  assert.match(assembly, /pop rbp\n {4}ret/);
});

test('codegen passes stack arguments beyond the sixth register', () => {
  const { assembly, instructions } = compileToAssembly(`
    fn sum8(a, b, c, d, e, f, g, h) { return a + b + c + d + e + f + g + h; }
    fn main() { return sum8(1, 2, 3, 4, 5, 6, 7, 8); }`);
  // 7th parameter is read from [rbp + 16], 8th from [rbp + 24].
  assert.match(assembly, /\[rbp \+ 16\]/);
  assert.match(assembly, /\[rbp \+ 24\]/);
  const pushes = instructions.filter((i) => i.op === 'push');
  assert.ok(pushes.length >= 2);
  // Caller cleans up stack arguments after the call.
  assert.match(assembly, /call sum8\n {4}add rsp, 16/);
});

test('codegen emits idiv/cqo for division and remainder, sar for >>', () => {
  const { assembly } = compileToAssembly(`
    fn f(a, b) { return a / b + a % b + (a >> 2) + (a << b); }
    fn main() { return f(20, 3); }`);
  assert.match(assembly, /cqo\n {4}idiv rcx/);
  assert.match(assembly, /mov rax, rdx/);
  assert.match(assembly, /sar rax, 2/);
  assert.match(assembly, /shl rax, cl/);
});

test('compiled program text decodes cleanly end to end', () => {
  const result = compile(`
    fn fib(n) {
      if (n < 2) { return n; }
      return fib(n - 1) + fib(n - 2);
    }
    fn main() {
      let total = 0;
      let i = 0;
      while (i < 10) {
        if (i == 5) { i = i + 1; continue; }
        total = total + fib(i);
        i = i + 1;
        if (total > 1000) { break; }
      }
      return total;
    }`);
  const decoded = verifyDecodable(result.text, result.layout.textVaddr);
  assert.ok(decoded.length > 40);
  assert.ok(decoded.some((i) => i.mnemonic === 'syscall'));
  assert.deepEqual(result.relocations, []);
  // Re-assembling the printed assembly reproduces the same text bytes
  // (no strings here, so every reference is internal).
  const reassembled = assemble(result.assembly, { baseAddress: result.layout.textVaddr });
  assert.deepEqual([...reassembled.bytes], [...result.text]);
});

test('logical operators materialise 0/1 and comparisons use setcc', () => {
  const { assembly } = compileToAssembly(`
    fn f(a, b) { return (a && b) + (a < b) + (a == b); }
    fn main() { return f(1, 2); }`);
  assert.match(assembly, /setl al/);
  assert.match(assembly, /sete al/);
  assert.match(assembly, /movzx rax, al/);
});
