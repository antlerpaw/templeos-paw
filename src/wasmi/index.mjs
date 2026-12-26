import { parseModule } from "./parser.mjs";
import { validateModule } from "./validator.mjs";
import { Instance, Module } from "./instance.mjs";
import { CompileError } from "./errors.mjs";

export { CompileError, LinkError, TrapError, WasmError } from "./errors.mjs";
export { ByteReader, ByteWriter } from "./leb128.mjs";
export { parseModule } from "./parser.mjs";
export { validateModule } from "./validator.mjs";
export { Memory, Table, Global, PAGE_SIZE } from "./memory.mjs";
export { Instance, Module } from "./instance.mjs";
export {
  Instr,
  ModuleBuilder,
  buildModule,
  instr,
  constExpr,
  i32Expr,
  i64Expr,
  f64Expr,
  refNullExpr,
  refFuncExpr,
  globalGetExpr,
} from "./builder.mjs";
export { OPCODES, FC_OPCODES } from "./opcodes.mjs";

export function compile(bytes) {
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const parsed = parseModule(source);
  validateModule(parsed);
  return new Module(parsed, source);
}
export function validate(bytes) {
  try {
    compile(bytes);
    return true;
  } catch (error) {
    if (error instanceof CompileError) {
      return false;
    }
    throw error;
  }
}
export function instantiate(bytesOrModule, importObject = {}) {
  if (bytesOrModule instanceof Module) {
    return new Instance(bytesOrModule, importObject);
  }
  const module = compile(bytesOrModule);
  return new Instance(module, importObject);
}
export async function instantiateAsync(bytesOrModule, importObject = {}) {
  const instance = instantiate(bytesOrModule, importObject);
  if (bytesOrModule instanceof Module) {
    return instance;
  }
  return { module: instance.moduleObject, instance };
}
export async function compileAsync(bytes) {
  return compile(bytes);
}
export const wasmi = {
  compile,
  validate,
  instantiate,
  instantiateAsync,
  compileAsync,
  Module,
  Instance,
};
export default wasmi;
