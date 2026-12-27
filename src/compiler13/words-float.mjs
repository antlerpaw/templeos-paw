
// Floating-point stack words. Floats live on their own stack, as in the
// Forth floating-point word set; literals containing a decimal point or
// an exponent are compiled onto that stack.
import { PawForthError, THROW_CODES } from "./errors.mjs";
import { formatFloat } from "./lexer.mjs";

export function printFloatStack(vm) {
  const items = vm.floatStack.map((value) => formatFloat(value, { precision: vm.precision }));
  return `F<${vm.floatStack.length}> ${items.join(" ")}${items.length ? " " : ""}`;
}

export function installFloatWords(vm) {
  vm.definePrimitive("F+", (vm) => {
    const [a, b] = vm.fpop2("F+"); vm.fpush(a + b);
  }, { category: "float", stackEffect: "( F: r1 r2 -- r )", doc: "add floats" });
  vm.definePrimitive("F-", (vm) => {
    const [a, b] = vm.fpop2("F-"); vm.fpush(a - b);
  }, { category: "float", stackEffect: "( F: r1 r2 -- r )", doc: "subtract floats" });
  vm.definePrimitive("F*", (vm) => {
    const [a, b] = vm.fpop2("F*"); vm.fpush(a * b);
  }, { category: "float", stackEffect: "( F: r1 r2 -- r )", doc: "multiply floats" });
  vm.definePrimitive("F/", (vm) => {
    const [a, b] = vm.fpop2("F/"); if (b === 0) throw new PawForthError(THROW_CODES.FLOATING_POINT_DIVIDE_BY_ZERO, "floating divide by zero"); vm.fpush(a / b);
  }, { category: "float", stackEffect: "( F: r1 r2 -- r )", doc: "divide floats" });
  vm.definePrimitive("FNEGATE", (vm) => {
    vm.fpush(-vm.fpop("FNEGATE"));
  }, { category: "float", stackEffect: "( F: r -- -r )", doc: "negate float" });
  vm.definePrimitive("FABS", (vm) => {
    vm.fpush(Math.abs(vm.fpop("FABS")));
  }, { category: "float", stackEffect: "( F: r -- | r | )", doc: "absolute value of float" });
  vm.definePrimitive("FMIN", (vm) => {
    const [a, b] = vm.fpop2("FMIN"); vm.fpush(Math.min(a, b));
  }, { category: "float", stackEffect: "( F: r1 r2 -- r )", doc: "smaller float" });
  vm.definePrimitive("FMAX", (vm) => {
    const [a, b] = vm.fpop2("FMAX"); vm.fpush(Math.max(a, b));
  }, { category: "float", stackEffect: "( F: r1 r2 -- r )", doc: "larger float" });
  vm.definePrimitive("FSQRT", (vm) => {
    vm.fpush(Math.sqrt(vm.fpop("FSQRT")));
  }, { category: "float", stackEffect: "( F: r -- sqrt )", doc: "square root" });
  vm.definePrimitive("FSIN", (vm) => {
    vm.fpush(Math.sin(vm.fpop("FSIN")));
  }, { category: "float", stackEffect: "( F: r -- sin )", doc: "sine, radians" });
  vm.definePrimitive("FCOS", (vm) => {
    vm.fpush(Math.cos(vm.fpop("FCOS")));
  }, { category: "float", stackEffect: "( F: r -- cos )", doc: "cosine, radians" });
  vm.definePrimitive("FTAN", (vm) => {
    vm.fpush(Math.tan(vm.fpop("FTAN")));
  }, { category: "float", stackEffect: "( F: r -- tan )", doc: "tangent, radians" });
  vm.definePrimitive("FASIN", (vm) => {
    vm.fpush(Math.asin(vm.fpop("FASIN")));
  }, { category: "float", stackEffect: "( F: r -- asin )", doc: "arc sine" });
  vm.definePrimitive("FACOS", (vm) => {
    vm.fpush(Math.acos(vm.fpop("FACOS")));
  }, { category: "float", stackEffect: "( F: r -- acos )", doc: "arc cosine" });
  vm.definePrimitive("FATAN", (vm) => {
    vm.fpush(Math.atan(vm.fpop("FATAN")));
  }, { category: "float", stackEffect: "( F: r -- atan )", doc: "arc tangent" });
  vm.definePrimitive("FATAN2", (vm) => {
    const [a, b] = vm.fpop2("FATAN2"); vm.fpush(Math.atan2(a, b));
  }, { category: "float", stackEffect: "( F: r1 r2 -- atan2 )", doc: "arc tangent of r1/r2" });
  vm.definePrimitive("FSINCOS", (vm) => {
    const a = vm.fpop("FSINCOS"); vm.fpush(Math.sin(a)); vm.fpush(Math.cos(a));
  }, { category: "float", stackEffect: "( F: r -- sin cos )", doc: "sine and cosine" });
  vm.definePrimitive("FEXP", (vm) => {
    vm.fpush(Math.exp(vm.fpop("FEXP")));
  }, { category: "float", stackEffect: "( F: r -- e^r )", doc: "exponential" });
  vm.definePrimitive("FEXPM1", (vm) => {
    vm.fpush(Math.expm1(vm.fpop("FEXPM1")));
  }, { category: "float", stackEffect: "( F: r -- e^r-1 )", doc: "exponential minus one" });
  vm.definePrimitive("FLN", (vm) => {
    vm.fpush(Math.log(vm.fpop("FLN")));
  }, { category: "float", stackEffect: "( F: r -- ln )", doc: "natural logarithm" });
  vm.definePrimitive("FLNP1", (vm) => {
    vm.fpush(Math.log1p(vm.fpop("FLNP1")));
  }, { category: "float", stackEffect: "( F: r -- ln(1+r) )", doc: "natural logarithm of 1+r" });
  vm.definePrimitive("FLOG", (vm) => {
    vm.fpush(Math.log10(vm.fpop("FLOG")));
  }, { category: "float", stackEffect: "( F: r -- log10 )", doc: "base ten logarithm" });
  vm.definePrimitive("FALOG", (vm) => {
    vm.fpush(10 ** vm.fpop("FALOG"));
  }, { category: "float", stackEffect: "( F: r -- 10^r )", doc: "ten to the power r" });
  vm.definePrimitive("F**", (vm) => {
    const [a, b] = vm.fpop2("F**"); vm.fpush(a ** b);
  }, { category: "float", stackEffect: "( F: r1 r2 -- r )", doc: "float power" });
  vm.definePrimitive("FSINH", (vm) => {
    vm.fpush(Math.sinh(vm.fpop("FSINH")));
  }, { category: "float", stackEffect: "( F: r -- sinh )", doc: "hyperbolic sine" });
  vm.definePrimitive("FCOSH", (vm) => {
    vm.fpush(Math.cosh(vm.fpop("FCOSH")));
  }, { category: "float", stackEffect: "( F: r -- cosh )", doc: "hyperbolic cosine" });
  vm.definePrimitive("FTANH", (vm) => {
    vm.fpush(Math.tanh(vm.fpop("FTANH")));
  }, { category: "float", stackEffect: "( F: r -- tanh )", doc: "hyperbolic tangent" });
  vm.definePrimitive("FASINH", (vm) => {
    vm.fpush(Math.asinh(vm.fpop("FASINH")));
  }, { category: "float", stackEffect: "( F: r -- asinh )", doc: "inverse hyperbolic sine" });
  vm.definePrimitive("FACOSH", (vm) => {
    vm.fpush(Math.acosh(vm.fpop("FACOSH")));
  }, { category: "float", stackEffect: "( F: r -- acosh )", doc: "inverse hyperbolic cosine" });
  vm.definePrimitive("FATANH", (vm) => {
    vm.fpush(Math.atanh(vm.fpop("FATANH")));
  }, { category: "float", stackEffect: "( F: r -- atanh )", doc: "inverse hyperbolic tangent" });
  vm.definePrimitive("FFLOOR", (vm) => {
    vm.fpush(Math.floor(vm.fpop("FFLOOR")));
  }, { category: "float", stackEffect: "( F: r -- floor )", doc: "round toward negative infinity" });
  vm.definePrimitive("FCEIL", (vm) => {
    vm.fpush(Math.ceil(vm.fpop("FCEIL")));
  }, { category: "float", stackEffect: "( F: r -- ceil )", doc: "round toward positive infinity" });
  vm.definePrimitive("FROUND", (vm) => {
    vm.fpush(Math.round(vm.fpop("FROUND")));
  }, { category: "float", stackEffect: "( F: r -- round )", doc: "round to nearest integer" });
  vm.definePrimitive("FTRUNC", (vm) => {
    vm.fpush(Math.trunc(vm.fpop("FTRUNC")));
  }, { category: "float", stackEffect: "( F: r -- trunc )", doc: "truncate toward zero" });
  vm.definePrimitive("F>", (vm) => {
    const [a, b] = vm.fpop2("F>"); vm.pushFlag(a > b);
  }, { category: "float", stackEffect: "( F: r1 r2 -- ) ( -- flag )", doc: "float greater than" });
  vm.definePrimitive("F<", (vm) => {
    const [a, b] = vm.fpop2("F<"); vm.pushFlag(a < b);
  }, { category: "float", stackEffect: "( F: r1 r2 -- ) ( -- flag )", doc: "float less than" });
  vm.definePrimitive("F=", (vm) => {
    const [a, b] = vm.fpop2("F="); vm.pushFlag(a === b);
  }, { category: "float", stackEffect: "( F: r1 r2 -- ) ( -- flag )", doc: "floats equal" });
  vm.definePrimitive("F<>", (vm) => {
    const [a, b] = vm.fpop2("F<>"); vm.pushFlag(a !== b);
  }, { category: "float", stackEffect: "( F: r1 r2 -- ) ( -- flag )", doc: "floats not equal" });
  vm.definePrimitive("F<=", (vm) => {
    const [a, b] = vm.fpop2("F<="); vm.pushFlag(a <= b);
  }, { category: "float", stackEffect: "( F: r1 r2 -- ) ( -- flag )", doc: "float less or equal" });
  vm.definePrimitive("F>=", (vm) => {
    const [a, b] = vm.fpop2("F>="); vm.pushFlag(a >= b);
  }, { category: "float", stackEffect: "( F: r1 r2 -- ) ( -- flag )", doc: "float greater or equal" });
  vm.definePrimitive("F0<", (vm) => {
    vm.pushFlag(vm.fpop("F0<") < 0);
  }, { category: "float", stackEffect: "( F: r -- ) ( -- flag )", doc: "float is negative" });
  vm.definePrimitive("F0=", (vm) => {
    vm.pushFlag(vm.fpop("F0=") === 0);
  }, { category: "float", stackEffect: "( F: r -- ) ( -- flag )", doc: "float is zero" });
  vm.definePrimitive("F0>", (vm) => {
    vm.pushFlag(vm.fpop("F0>") > 0);
  }, { category: "float", stackEffect: "( F: r -- ) ( -- flag )", doc: "float is positive" });
  vm.definePrimitive("F~", (vm) => {
    const c = vm.fpop("F~"); const [a, b] = vm.fpop2("F~"); vm.pushFlag(Math.abs(a - b) <= Math.abs(c));
  }, { category: "float", stackEffect: "( F: r1 r2 r3 -- ) ( -- flag )", doc: "floats approximately equal within r3" });
  vm.definePrimitive("S>F", (vm) => {
    vm.fpush(vm.popInt("S>F"));
  }, { category: "float", stackEffect: "( n -- ) ( F: -- r )", doc: "single to float" });
  vm.definePrimitive("D>F", (vm) => {
    const hi = vm.popInt("D>F"); const lo = vm.popInt("D>F"); vm.fpush(Number((BigInt(hi) << 32n)|BigInt(lo >>> 0)));
  }, { category: "float", stackEffect: "( d -- ) ( F: -- r )", doc: "double to float" });
  vm.definePrimitive("F>S", (vm) => {
    vm.push(Math.trunc(vm.fpop("F>S")));
  }, { category: "float", stackEffect: "( F: r -- ) ( -- n )", doc: "float to single, truncating" });
  vm.definePrimitive("F>D", (vm) => {
    const value = BigInt(Math.trunc(vm.fpop("F>D"))); vm.push(Number(value & 0xffffffffn)); vm.push(Number(value >> 32n));
  }, { category: "float", stackEffect: "( F: r -- ) ( -- d )", doc: "float to double" });
  vm.definePrimitive("FDUP", (vm) => {
    vm.fpush(vm.fpeek(0, "FDUP"));
  }, { category: "float", stackEffect: "( F: r -- r r )", doc: "duplicate float" });
  vm.definePrimitive("FDROP", (vm) => {
    vm.fpop("FDROP");
  }, { category: "float", stackEffect: "( F: r -- )", doc: "discard float" });
  vm.definePrimitive("FSWAP", (vm) => {
    const [a, b] = vm.fpop2("FSWAP"); vm.fpush(b); vm.fpush(a);
  }, { category: "float", stackEffect: "( F: r1 r2 -- r2 r1 )", doc: "exchange floats" });
  vm.definePrimitive("FOVER", (vm) => {
    vm.fpush(vm.fpeek(1, "FOVER"));
  }, { category: "float", stackEffect: "( F: r1 r2 -- r1 r2 r1 )", doc: "copy second float" });
  vm.definePrimitive("FROT", (vm) => {
    vm.fneed(3, "FROT"); const c = vm.fpop(); const b = vm.fpop(); const a = vm.fpop(); vm.fpush(b); vm.fpush(c); vm.fpush(a);
  }, { category: "float", stackEffect: "( F: r1 r2 r3 -- r2 r3 r1 )", doc: "rotate floats" });
  vm.definePrimitive("FDEPTH", (vm) => {
    vm.push(vm.floatStack.length);
  }, { category: "float", stackEffect: "( -- n )", doc: "floating stack depth" });
  vm.definePrimitive("FCLEAR", (vm) => {
    vm.floatStack.length = 0;
  }, { category: "float", stackEffect: "( F: ... -- )", doc: "empty floating stack" });
  vm.definePrimitive("FPICK", (vm) => {
    const u = vm.popInt("FPICK"); vm.fpush(vm.fpeek(u, "FPICK"));
  }, { category: "float", stackEffect: "( u -- ) ( F: ... -- r )", doc: "copy u-th float" });
  vm.definePrimitive("F.", (vm) => {
    vm.output(`${formatFloat(vm.fpop("F."), { precision: vm.precision })} `);
  }, { category: "float", stackEffect: "( F: r -- )", doc: "print float and a space" });
  vm.definePrimitive("FE.", (vm) => {
    vm.output(`${formatFloat(vm.fpop("FE."), { precision: vm.precision, style: "scientific" })} `);
  }, { category: "float", stackEffect: "( F: r -- )", doc: "print float in scientific notation" });
  vm.definePrimitive("FS.", (vm) => {
    vm.output(`${formatFloat(vm.fpop("FS."), { precision: vm.precision, style: "engineering" })} `);
  }, { category: "float", stackEffect: "( F: r -- )", doc: "print float in engineering notation" });
  vm.definePrimitive("F.S", (vm) => {
    vm.output(printFloatStack(vm));
  }, { category: "float", stackEffect: "( -- )", doc: "print floating stack" });
  vm.definePrimitive("F@", (vm) => {
    vm.fpush(Number(vm.memory.fetch(vm.popInt("F@"))));
  }, { category: "float", stackEffect: "( addr -- ) ( F: -- r )", doc: "fetch float from memory" });
  vm.definePrimitive("F!", (vm) => {
    const addr = vm.popInt("F!"); vm.memory.store(addr, vm.fpop("F!"));
  }, { category: "float", stackEffect: "( addr -- ) ( F: r -- )", doc: "store float to memory" });
  vm.definePrimitive("DF@", (vm) => {
    vm.fpush(Number(vm.memory.fetch(vm.popInt("DF@"))));
  }, { category: "float", stackEffect: "( addr -- ) ( F: -- r )", doc: "fetch double float" });
  vm.definePrimitive("DF!", (vm) => {
    const addr = vm.popInt("DF!"); vm.memory.store(addr, vm.fpop("DF!"));
  }, { category: "float", stackEffect: "( addr -- ) ( F: r -- )", doc: "store double float" });
  vm.definePrimitive("SF@", (vm) => {
    vm.fpush(Number(vm.memory.fetch(vm.popInt("SF@"))));
  }, { category: "float", stackEffect: "( addr -- ) ( F: -- r )", doc: "fetch single float" });
  vm.definePrimitive("SF!", (vm) => {
    const addr = vm.popInt("SF!"); vm.memory.store(addr, vm.fpop("SF!"));
  }, { category: "float", stackEffect: "( addr -- ) ( F: r -- )", doc: "store single float" });
  vm.definePrimitive("FALIGN", (vm) => {
    vm.memory.align();
  }, { category: "float", stackEffect: "( -- )", doc: "align for float" });
  vm.definePrimitive("FALIGNED", (vm) => {
    vm.push(vm.memory.aligned(vm.popInt("FALIGNED")));
  }, { category: "float", stackEffect: "( addr -- addr )", doc: "align address for float" });
  vm.definePrimitive("FLOAT+", (vm) => {
    vm.push(vm.popInt("FLOAT+") + 1);
  }, { category: "float", stackEffect: "( addr -- addr+1 )", doc: "advance one float" });
  vm.definePrimitive("FLOATS", (vm) => {
    vm.push(vm.popInt("FLOATS"));
  }, { category: "float", stackEffect: "( n -- n )", doc: "floats to address units" });
  vm.definePrimitive(">FLOAT", (vm) => {
    const text = vm.popString(">FLOAT").trim(); const value = Number(text.replace(/[dD]/, "e")); if (text !== "" && !Number.isNaN(value)) { vm.fpush(value); vm.push(-1); } else vm.push(0);
  }, { category: "float", stackEffect: "( str -- flag ) ( F: -- r )", doc: "parse float from string" });
  vm.definePrimitive("F>STR", (vm) => {
    vm.push(formatFloat(vm.fpop("F>STR"), { precision: vm.precision }));
  }, { category: "float", stackEffect: "( F: r -- ) ( -- str )", doc: "float to string" });
  vm.definePrimitive("STR>F", (vm) => {
    const text = vm.popString("STR>F").trim(); const value = Number(text); if (text !== "" && !Number.isNaN(value)) { vm.fpush(value); vm.push(-1); } else vm.push(0);
  }, { category: "float", stackEffect: "( str -- flag ) ( F: -- r )", doc: "parse float from string" });
  vm.definePrimitive("REPRESENT", (vm) => {
    const value = vm.fpop("REPRESENT"); const text = Math.abs(value).toExponential(vm.precision); const [mantissa, exponent] = text.split("e"); vm.push(mantissa.replace(".", "").replace("-", "")); vm.push(Number(exponent) + 1); vm.pushFlag(value < 0); vm.push(-1);
  }, { category: "float", stackEffect: "( F: r -- ) ( -- str n flag flag )", doc: "represent float as digits, lite" });
  return vm;
}
