// PawAPL — an APL-like array language for TempleOS-paw (compiler16).
//
//   import { createPawAPL } from "./index.mjs";
//   const paw = createPawAPL();
//   paw.eval("+/⍳10");        // PawArray scalar 55
//   paw.format("2 3⍴⍳6");     // "1 2 3\n4 5 6"
//   paw.repl.feed("mean ⍳100");
//
// Evaluation is right-to-left with no precedence, functions are
// ambivalent (monadic/dyadic), arrays are dense and row-major with
// shape/rank, dfns use ⍺/⍵/∇, operators derive new functions, and the
// stdlib is written in PawAPL itself.
import {
  createWorkspace, evaluate, functionToString, isFunctionValue,
} from "./evaluator.mjs";
import { formatValue } from "./formatter.mjs";
import { PawRepl } from "./repl.mjs";
import { installStdlib } from "./stdlib.mjs";

export const VERSION = "0.1.0";
export const LANGUAGE_NAME = "PawAPL";

export function createPawAPL(options = {}) {
  const workspace = createWorkspace(options);
  if (options.stdlib !== false) installStdlib(workspace);
  const repl = new PawRepl({ workspace });
  return {
    workspace,
    repl,
    eval(source) {
      const result = evaluate(source, workspace);
      return result.value;
    },
    evaluate(source) {
      return evaluate(source, workspace);
    },
    format(sourceOrValue) {
      const value = typeof sourceOrValue === "string"
        ? evaluate(sourceOrValue, workspace).value
        : sourceOrValue;
      if (isFunctionValue(value)) return functionToString(value);
      return formatValue(value, { pp: workspace.pp });
    },
    run(source) {
      const result = evaluate(source, workspace);
      const parts = [...result.outputs];
      if (result.hasValue && !result.shy) {
        parts.push(
          isFunctionValue(result.value)
            ? functionToString(result.value)
            : formatValue(result.value, { pp: workspace.pp }),
        );
      }
      return parts.join("\n");
    },
  };
}

export {
  PawArray, assembleCells, charVector, depthOf, emptyVector, enclose,
  disclose, fromNested, gradeIndices, indexSelect, matchArrays, ravel,
  reshape, reverseAxis, rotateAxis, scalar, sliceAlongAxis, splitCells,
  tallyOf, transposePerm, vector,
} from "./array.mjs";
export {
  PawError, domainError, indexError, lengthError, limitError, rankError,
  syntaxError, valueError,
} from "./errors.mjs";
export {
  Env, Workspace, applyFunction, applyTrain, classifyItem, createWorkspace,
  evaluate, evaluatePhrase, evaluateToArray, executeStatements,
  functionToString, installAliases, isFunctionValue, makeBuiltinFunction,
  makeDerivedFunction, makeDfnFunction, makePrimFunction, makeTrainFunction,
  strandValue, truthy,
} from "./evaluator.mjs";
export {
  boxLines, describeShape, displayWidth, formatLines, formatNumber,
  formatValue, formatWithSpec,
} from "./formatter.mjs";
export { DIGRAPHS, GLYPHS, OPERATOR_GLYPHS, Token, tokenize } from "./lexer.mjs";
export {
  compilePhrase, compileSource, countAstNodes, disassemble,
  executeBytecode, optimizePhrase, optimizeProgram, optimizeSource,
  optimizeStatement,
} from "./optimizer.mjs";
export {
  Parser, isCompleteSource, itemToString, literalToString, numberToString,
  parse, parsePhraseSource, phraseToString, programToString,
  statementToString,
} from "./parser.mjs";
export {
  IDENTITY_ELEMENTS, PRIMITIVE_INFO, applyPrimitiveDyadic,
  applyPrimitiveMonadic, fromMajorCells, isPrimitiveGlyph, majorCells,
  primitiveInfo,
} from "./primitives.mjs";
export { PawRepl, createRepl, helpText } from "./repl.mjs";
export {
  EXAMPLES, STDLIB_NAMES, STDLIB_SOURCE, createStdlibWorkspace,
  installStdlib, runAllExamples, runExample,
} from "./stdlib.mjs";
