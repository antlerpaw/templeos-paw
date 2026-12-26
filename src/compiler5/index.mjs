export * from './errors.mjs';
export * from './lexer.mjs';
export * from './ast.mjs';
export * from './parser.mjs';
export * from './types.mjs';
export * from './classes.mjs';
export * from './desugar.mjs';
export * from './infer.mjs';
export * from './eval.mjs';
export * from './builtins.mjs';
export * from './stdlib.mjs';
export * from './pretty.mjs';
export * from './repl.mjs';
import { Session, createSession, evaluateExpression, runProgram, compile } from './repl.mjs';
export const PawML = Object.freeze({
  Session,
  createSession,
  evaluateExpression,
  runProgram,
  compile,
  version: '0.1.0',
  language: 'PawML',
});
export default PawML;
