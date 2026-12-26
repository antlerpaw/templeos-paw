// Native x86-64 compiler module: public surface.
export { tokenize, Lexer, LexError } from './lexer.mjs';
export { parse, Parser, ParseError, prettyPrint, walkAst } from './parser.mjs';
export {
  lowerProgram, formatIR, buildCFG, validateProgram, SemanticError,
} from './ir.mjs';
export {
  allocateFunction, computeLiveness, buildIntervals, linearScan,
  verifyAllocation, formatAllocation,
} from './regalloc.mjs';
export {
  encodeInstruction, encodeProgram, encodeToArray, formatAssembly,
  formatInstruction, reg, immOp, mem, memIndexed, ripRef, labelOp,
  labelInstr, instr, EncodeError,
} from './encoder.mjs';
export { generateFunction, generateProgram, generateStart } from './codegen.mjs';
export { peepholeOptimize, peepholeRuleNames } from './peephole.mjs';
export {
  decodeInstruction, disassemble, formatDisassembly, verifyDecodable,
  DisasmError,
} from './disasm.mjs';
export { assemble, parseAssembly, undefinedSymbols, AsmError } from './assembler.mjs';
export {
  buildExecutable, buildRelocatable, parseElf, verifyElf,
  formatElfSummary, executableLayout, ElfError,
} from './elf.mjs';
export {
  compile, compileToAssembly, compileToObject, layoutRodata, CompileError,
} from './compiler.mjs';
export {
  ARG_REGISTERS, CALLEE_SAVED, CALLER_SAVED, ALLOCATABLE,
  parseRegister, isRegister, sizedRegister,
} from './regs.mjs';
