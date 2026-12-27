
// Stack, arithmetic, logic, comparison and double-cell words.
import { PawForthError, THROW_CODES } from "./errors.mjs";

export function toDouble(lo, hi) {
  return (BigInt(Math.trunc(hi)) << 32n) | BigInt(Math.trunc(lo) >>> 0);
}
export function pushDouble(vm, value) {
  const big = BigInt(value);
  vm.push(Number(big & 0xffffffffn));
  vm.push(Number(big >> 32n));
}
export function popDouble(vm, word) {
  const hi = vm.popInt(word);
  const lo = vm.popInt(word);
  return toDouble(lo, hi);
}
function divZero(word) {
  throw new PawForthError(THROW_CODES.DIVISION_BY_ZERO, `division by zero in ${word}`, { word });
}
export { divZero };

export function installStackWords(vm) {
  vm.definePrimitive("DUP", (vm) => {
    vm.push(vm.peek(0, "DUP"));
  }, { category: "stack", stackEffect: "( x -- x x )", doc: "duplicate top item" });
  vm.definePrimitive("DROP", (vm) => {
    vm.pop("DROP");
  }, { category: "stack", stackEffect: "( x -- )", doc: "discard top item" });
  vm.definePrimitive("SWAP", (vm) => {
    const [a, b] = vm.pop2("SWAP"); vm.push(b); vm.push(a);
  }, { category: "stack", stackEffect: "( x1 x2 -- x2 x1 )", doc: "exchange top two items" });
  vm.definePrimitive("OVER", (vm) => {
    vm.push(vm.peek(1, "OVER"));
  }, { category: "stack", stackEffect: "( x1 x2 -- x1 x2 x1 )", doc: "copy second item to top" });
  vm.definePrimitive("ROT", (vm) => {
    const [a, b, c] = vm.pop3("ROT"); vm.push(b); vm.push(c); vm.push(a);
  }, { category: "stack", stackEffect: "( x1 x2 x3 -- x2 x3 x1 )", doc: "rotate top three items" });
  vm.definePrimitive("-ROT", (vm) => {
    const [a, b, c] = vm.pop3("-ROT"); vm.push(c); vm.push(a); vm.push(b);
  }, { category: "stack", stackEffect: "( x1 x2 x3 -- x3 x1 x2 )", doc: "rotate top three items backwards" });
  vm.definePrimitive("NIP", (vm) => {
    const b = vm.pop("NIP"); vm.pop("NIP"); vm.push(b);
  }, { category: "stack", stackEffect: "( x1 x2 -- x2 )", doc: "discard second item" });
  vm.definePrimitive("TUCK", (vm) => {
    const [a, b] = vm.pop2("TUCK"); vm.push(b); vm.push(a); vm.push(b);
  }, { category: "stack", stackEffect: "( x1 x2 -- x2 x1 x2 )", doc: "copy top item below second" });
  vm.definePrimitive("?DUP", (vm) => {
    const a = vm.peek(0, "?DUP"); if (a !== 0 && a !== false) vm.push(a);
  }, { category: "stack", stackEffect: "( x -- 0 | x x )", doc: "duplicate top item if non-zero" });
  vm.definePrimitive("PICK", (vm) => {
    const u = vm.popInt("PICK"); vm.push(vm.peek(u, "PICK"));
  }, { category: "stack", stackEffect: "( xu ... x0 u -- xu ... x0 xu )", doc: "copy u-th item to top" });
  vm.definePrimitive("ROLL", (vm) => {
    const u = vm.popInt("ROLL"); vm.need(u + 1, "ROLL"); const item = vm.dataStack.splice(vm.dataStack.length - 1 - u, 1)[0]; vm.push(item);
  }, { category: "stack", stackEffect: "( xu ... x0 u -- xu-1 ... x0 xu )", doc: "move u-th item to top" });
  vm.definePrimitive("2DUP", (vm) => {
    vm.need(2, "2DUP"); vm.push(vm.peek(1)); vm.push(vm.peek(1));
  }, { category: "stack", stackEffect: "( x1 x2 -- x1 x2 x1 x2 )", doc: "duplicate top pair" });
  vm.definePrimitive("2DROP", (vm) => {
    vm.pop2("2DROP");
  }, { category: "stack", stackEffect: "( x1 x2 -- )", doc: "discard top pair" });
  vm.definePrimitive("2SWAP", (vm) => {
    vm.need(4, "2SWAP"); const d = vm.pop(); const c = vm.pop(); const b = vm.pop(); const a = vm.pop(); vm.push(c); vm.push(d); vm.push(a); vm.push(b);
  }, { category: "stack", stackEffect: "( x1 x2 x3 x4 -- x3 x4 x1 x2 )", doc: "exchange top two pairs" });
  vm.definePrimitive("2OVER", (vm) => {
    vm.need(4, "2OVER"); vm.push(vm.peek(3)); vm.push(vm.peek(3));
  }, { category: "stack", stackEffect: "( x1 x2 x3 x4 -- x1 x2 x3 x4 x1 x2 )", doc: "copy second pair to top" });
  vm.definePrimitive("2ROT", (vm) => {
    vm.need(6, "2ROT"); const items = vm.dataStack.splice(vm.dataStack.length - 6, 6); vm.dataStack.push(items[2], items[3], items[4], items[5], items[0], items[1]);
  }, { category: "stack", stackEffect: "( x1..x6 -- x3 x4 x5 x6 x1 x2 )", doc: "rotate top three pairs" });
  vm.definePrimitive("DEPTH", (vm) => {
    vm.push(vm.dataStack.length);
  }, { category: "stack", stackEffect: "( -- n )", doc: "number of items on data stack" });
  vm.definePrimitive("CLEAR", (vm) => {
    vm.dataStack.length = 0;
  }, { category: "stack", stackEffect: "( ... -- )", doc: "empty the data stack" });
  vm.definePrimitive("CLEARSTACK", (vm) => {
    vm.dataStack.length = 0;
  }, { category: "stack", stackEffect: "( ... -- )", doc: "empty the data stack" });
  vm.definePrimitive("SP@", (vm) => {
    vm.push(vm.dataStack.length);
  }, { category: "stack", stackEffect: "( -- addr )", doc: "data stack depth as pseudo address" });
  vm.definePrimitive("SP!", (vm) => {
    const n = Math.max(0, vm.popInt("SP!")); while (vm.dataStack.length < n) vm.push(0); vm.dataStack.length = n;
  }, { category: "stack", stackEffect: "( n -- )", doc: "set data stack depth, padding with zeros" });
  vm.definePrimitive(">R", (vm) => {
    vm.rpush(vm.pop(">R"));
  }, { category: "stack", stackEffect: "( x -- ) ( R: -- x )", doc: "move top item to return stack" });
  vm.definePrimitive("R>", (vm) => {
    vm.push(vm.rpop("R>"));
  }, { category: "stack", stackEffect: "( -- x ) ( R: x -- )", doc: "move return stack top to data stack" });
  vm.definePrimitive("R@", (vm) => {
    vm.push(vm.rpeek(0, "R@"));
  }, { category: "stack", stackEffect: "( -- x ) ( R: x -- x )", doc: "copy return stack top" });
  vm.definePrimitive("RDROP", (vm) => {
    vm.rpop("RDROP");
  }, { category: "stack", stackEffect: "( R: x -- )", doc: "discard return stack top" });
  vm.definePrimitive("2>R", (vm) => {
    const [a, b] = vm.pop2("2>R"); vm.rpush(a); vm.rpush(b);
  }, { category: "stack", stackEffect: "( x1 x2 -- ) ( R: -- x1 x2 )", doc: "move pair to return stack" });
  vm.definePrimitive("2R>", (vm) => {
    const b = vm.rpop("2R>"); const a = vm.rpop("2R>"); vm.push(a); vm.push(b);
  }, { category: "stack", stackEffect: "( -- x1 x2 ) ( R: x1 x2 -- )", doc: "move pair from return stack" });
  vm.definePrimitive("2R@", (vm) => {
    vm.push(vm.rpeek(1, "2R@")); vm.push(vm.rpeek(0, "2R@"));
  }, { category: "stack", stackEffect: "( -- x1 x2 ) ( R: x1 x2 -- x1 x2 )", doc: "copy pair from return stack" });
  vm.definePrimitive("RP@", (vm) => {
    vm.push(vm.returnStack.length);
  }, { category: "stack", stackEffect: "( -- n )", doc: "return stack depth" });
  vm.definePrimitive("N>R", (vm) => {
    const n = vm.popInt("N>R"); vm.need(n, "N>R"); const items = vm.dataStack.splice(vm.dataStack.length - n, n); for (const item of items) vm.rpush(item); vm.rpush(n);
  }, { category: "stack", stackEffect: "( xn..x1 n -- ) ( R: -- xn..x1 n )", doc: "move n items to return stack" });
  vm.definePrimitive("NR>", (vm) => {
    const n = vm.rpop("NR>"); const items = []; for (let i = 0; i < n; i += 1) items.unshift(vm.rpop("NR>")); for (const item of items) vm.push(item); vm.push(n);
  }, { category: "stack", stackEffect: "( -- xn..x1 n ) ( R: xn..x1 n -- )", doc: "move n items from return stack" });
  vm.definePrimitive("DUP?", (vm) => {
    vm.pushFlag(vm.peek(0, "DUP?") !== 0);
  }, { category: "stack", stackEffect: "( x -- x flag )", doc: "test top item without consuming it" });
  vm.definePrimitive("3DUP", (vm) => {
    vm.need(3, "3DUP"); vm.push(vm.peek(2)); vm.push(vm.peek(2)); vm.push(vm.peek(2));
  }, { category: "stack", stackEffect: "( x1 x2 x3 -- x1 x2 x3 x1 x2 x3 )", doc: "duplicate top three items" });
  vm.definePrimitive("3DROP", (vm) => {
    vm.pop3("3DROP");
  }, { category: "stack", stackEffect: "( x1 x2 x3 -- )", doc: "discard top three items" });
  vm.definePrimitive("4DUP", (vm) => {
    vm.need(4, "4DUP"); for (let i = 3; i >= 0; i -= 1) vm.push(vm.peek(3));
  }, { category: "stack", stackEffect: "( x1..x4 -- x1..x4 x1..x4 )", doc: "duplicate top four items" });
  vm.definePrimitive("UNDER", (vm) => {
    const [a, b] = vm.pop2("UNDER"); vm.push(a); vm.push(a); vm.push(b);
  }, { category: "stack", stackEffect: "( x1 x2 -- x1 x1 x2 )", doc: "copy second item below top pair" });
  return vm;
}

export function installArithmeticWords(vm) {
  vm.definePrimitive("+", (vm) => {
    const [a, b] = vm.pop2("+"); vm.push(a + b);
  }, { category: "arithmetic", stackEffect: "( n1 n2 -- n )", doc: "add" });
  vm.definePrimitive("-", (vm) => {
    const [a, b] = vm.pop2("-"); vm.push(a - b);
  }, { category: "arithmetic", stackEffect: "( n1 n2 -- n )", doc: "subtract" });
  vm.definePrimitive("*", (vm) => {
    const [a, b] = vm.pop2("*"); vm.push(a * b);
  }, { category: "arithmetic", stackEffect: "( n1 n2 -- n )", doc: "multiply" });
  vm.definePrimitive("/", (vm) => {
    const [a, b] = vm.pop2("/"); if (b === 0) divZero("/"); vm.push(Math.trunc(a / b));
  }, { category: "arithmetic", stackEffect: "( n1 n2 -- n )", doc: "divide, truncating toward zero" });
  vm.definePrimitive("MOD", (vm) => {
    const [a, b] = vm.pop2("MOD"); if (b === 0) divZero("MOD"); vm.push(a % b);
  }, { category: "arithmetic", stackEffect: "( n1 n2 -- n )", doc: "remainder, sign of dividend" });
  vm.definePrimitive("/MOD", (vm) => {
    const [a, b] = vm.pop2("/MOD"); if (b === 0) divZero("/MOD"); vm.push(a % b); vm.push(Math.trunc(a / b));
  }, { category: "arithmetic", stackEffect: "( n1 n2 -- rem quot )", doc: "remainder and quotient" });
  vm.definePrimitive("*/", (vm) => {
    const [a, b, c] = vm.pop3("*/"); if (c === 0) divZero("*/"); vm.push(Number((BigInt(Math.trunc(a)) * BigInt(Math.trunc(b))) / BigInt(Math.trunc(c))));
  }, { category: "arithmetic", stackEffect: "( n1 n2 n3 -- n )", doc: "multiply then divide with wide intermediate" });
  vm.definePrimitive("*/MOD", (vm) => {
    const [a, b, c] = vm.pop3("*/MOD"); if (c === 0) divZero("*/MOD"); const wide = BigInt(Math.trunc(a)) * BigInt(Math.trunc(b)); vm.push(Number(wide % BigInt(Math.trunc(c)))); vm.push(Number(wide / BigInt(Math.trunc(c))));
  }, { category: "arithmetic", stackEffect: "( n1 n2 n3 -- rem quot )", doc: "multiply divide remainder and quotient" });
  vm.definePrimitive("NEGATE", (vm) => {
    vm.push(-vm.popNumber("NEGATE"));
  }, { category: "arithmetic", stackEffect: "( n -- -n )", doc: "arithmetic negation" });
  vm.definePrimitive("ABS", (vm) => {
    vm.push(Math.abs(vm.popNumber("ABS")));
  }, { category: "arithmetic", stackEffect: "( n -- u )", doc: "absolute value" });
  vm.definePrimitive("MIN", (vm) => {
    const [a, b] = vm.pop2("MIN"); vm.push(Math.min(a, b));
  }, { category: "arithmetic", stackEffect: "( n1 n2 -- n )", doc: "smaller of two numbers" });
  vm.definePrimitive("MAX", (vm) => {
    const [a, b] = vm.pop2("MAX"); vm.push(Math.max(a, b));
  }, { category: "arithmetic", stackEffect: "( n1 n2 -- n )", doc: "larger of two numbers" });
  vm.definePrimitive("1+", (vm) => {
    vm.push(vm.popNumber("1+") + 1);
  }, { category: "arithmetic", stackEffect: "( n -- n+1 )", doc: "increment" });
  vm.definePrimitive("1-", (vm) => {
    vm.push(vm.popNumber("1-") - 1);
  }, { category: "arithmetic", stackEffect: "( n -- n-1 )", doc: "decrement" });
  vm.definePrimitive("2+", (vm) => {
    vm.push(vm.popNumber("2+") + 2);
  }, { category: "arithmetic", stackEffect: "( n -- n+2 )", doc: "add two" });
  vm.definePrimitive("2-", (vm) => {
    vm.push(vm.popNumber("2-") - 2);
  }, { category: "arithmetic", stackEffect: "( n -- n-2 )", doc: "subtract two" });
  vm.definePrimitive("2*", (vm) => {
    vm.push(vm.popNumber("2*") * 2);
  }, { category: "arithmetic", stackEffect: "( n -- n*2 )", doc: "double" });
  vm.definePrimitive("2/", (vm) => {
    vm.push(Math.trunc(vm.popNumber("2/") / 2));
  }, { category: "arithmetic", stackEffect: "( n -- n/2 )", doc: "halve, truncating" });
  vm.definePrimitive("LSHIFT", (vm) => {
    const [a, b] = vm.pop2("LSHIFT"); vm.push(Math.trunc(a) << (Math.trunc(b) & 31));
  }, { category: "arithmetic", stackEffect: "( x u -- x<<u )", doc: "logical shift left" });
  vm.definePrimitive("RSHIFT", (vm) => {
    const [a, b] = vm.pop2("RSHIFT"); vm.push((Math.trunc(a) >>> 0) >>> (Math.trunc(b) & 31));
  }, { category: "arithmetic", stackEffect: "( x u -- x>>u )", doc: "logical shift right" });
  vm.definePrimitive("ARSHIFT", (vm) => {
    const [a, b] = vm.pop2("ARSHIFT"); vm.push(Math.trunc(a) >> (Math.trunc(b) & 31));
  }, { category: "arithmetic", stackEffect: "( x u -- x>>u )", doc: "arithmetic shift right" });
  vm.definePrimitive("AND", (vm) => {
    const [a, b] = vm.pop2("AND"); vm.push(Math.trunc(a) & Math.trunc(b));
  }, { category: "arithmetic", stackEffect: "( x1 x2 -- x )", doc: "bitwise and" });
  vm.definePrimitive("OR", (vm) => {
    const [a, b] = vm.pop2("OR"); vm.push(Math.trunc(a)|Math.trunc(b));
  }, { category: "arithmetic", stackEffect: "( x1 x2 -- x )", doc: "bitwise or" });
  vm.definePrimitive("XOR", (vm) => {
    const [a, b] = vm.pop2("XOR"); vm.push(Math.trunc(a) ^ Math.trunc(b));
  }, { category: "arithmetic", stackEffect: "( x1 x2 -- x )", doc: "bitwise exclusive or" });
  vm.definePrimitive("INVERT", (vm) => {
    vm.push(~Math.trunc(vm.popNumber("INVERT")));
  }, { category: "arithmetic", stackEffect: "( x -- ~x )", doc: "bitwise inversion" });
  vm.definePrimitive("NOT", (vm) => {
    vm.push(~Math.trunc(vm.popNumber("NOT")));
  }, { category: "arithmetic", stackEffect: "( x -- ~x )", doc: "bitwise inversion, alias of INVERT" });
  vm.definePrimitive("SM/REM", (vm) => {
    const n = vm.popInt("SM/REM"); const d = popDouble(vm, "SM/REM"); if (n === 0) divZero("SM/REM"); vm.push(Number(d % BigInt(n))); vm.push(Number(d / BigInt(n)));
  }, { category: "arithmetic", stackEffect: "( d n -- rem quot )", doc: "symmetric signed division of double" });
  vm.definePrimitive("FM/MOD", (vm) => {
    const n = vm.popInt("FM/MOD"); const d = popDouble(vm, "FM/MOD"); if (n === 0) divZero("FM/MOD"); let q = d / BigInt(n); let r = d % BigInt(n); if (r !== 0n && ((r < 0n) !== (n < 0))) { q -= 1n; r += BigInt(n); } vm.push(Number(r)); vm.push(Number(q));
  }, { category: "arithmetic", stackEffect: "( d n -- rem quot )", doc: "floored signed division of double" });
  vm.definePrimitive("M*", (vm) => {
    const [a, b] = vm.pop2("M*"); pushDouble(vm, BigInt(Math.trunc(a)) * BigInt(Math.trunc(b)));
  }, { category: "arithmetic", stackEffect: "( n1 n2 -- d )", doc: "signed multiply to double" });
  vm.definePrimitive("UM*", (vm) => {
    const [a, b] = vm.pop2("UM*"); pushDouble(vm, BigInt(a >>> 0) * BigInt(b >>> 0));
  }, { category: "arithmetic", stackEffect: "( u1 u2 -- ud )", doc: "unsigned multiply to double" });
  vm.definePrimitive("UM/MOD", (vm) => {
    const u = vm.popInt("UM/MOD") >>> 0; const d = popDouble(vm, "UM/MOD") & ((1n << 64n) - 1n); if (u === 0) divZero("UM/MOD"); vm.push(Number(d % BigInt(u))); vm.push(Number(d / BigInt(u)));
  }, { category: "arithmetic", stackEffect: "( ud u -- rem quot )", doc: "unsigned double division" });
  vm.definePrimitive("M+", (vm) => {
    const n = vm.popInt("M+"); const d = popDouble(vm, "M+"); pushDouble(vm, d + BigInt(n));
  }, { category: "arithmetic", stackEffect: "( d n -- d )", doc: "add single to double" });
  vm.definePrimitive("D+", (vm) => {
    const b = popDouble(vm, "D+"); const a = popDouble(vm, "D+"); pushDouble(vm, a + b);
  }, { category: "arithmetic", stackEffect: "( d1 d2 -- d )", doc: "add doubles" });
  vm.definePrimitive("D-", (vm) => {
    const b = popDouble(vm, "D-"); const a = popDouble(vm, "D-"); pushDouble(vm, a - b);
  }, { category: "arithmetic", stackEffect: "( d1 d2 -- d )", doc: "subtract doubles" });
  vm.definePrimitive("DNEGATE", (vm) => {
    pushDouble(vm, -popDouble(vm, "DNEGATE"));
  }, { category: "arithmetic", stackEffect: "( d -- -d )", doc: "negate double" });
  vm.definePrimitive("DABS", (vm) => {
    const d = popDouble(vm, "DABS"); pushDouble(vm, d < 0n ? -d : d);
  }, { category: "arithmetic", stackEffect: "( d -- ud )", doc: "absolute value of double" });
  vm.definePrimitive("DMAX", (vm) => {
    const b = popDouble(vm, "DMAX"); const a = popDouble(vm, "DMAX"); pushDouble(vm, a > b ? a : b);
  }, { category: "arithmetic", stackEffect: "( d1 d2 -- d )", doc: "larger double" });
  vm.definePrimitive("DMIN", (vm) => {
    const b = popDouble(vm, "DMIN"); const a = popDouble(vm, "DMIN"); pushDouble(vm, a < b ? a : b);
  }, { category: "arithmetic", stackEffect: "( d1 d2 -- d )", doc: "smaller double" });
  vm.definePrimitive("D2*", (vm) => {
    pushDouble(vm, popDouble(vm, "D2*") * 2n);
  }, { category: "arithmetic", stackEffect: "( d -- d*2 )", doc: "double a double" });
  vm.definePrimitive("D2/", (vm) => {
    pushDouble(vm, popDouble(vm, "D2/") / 2n);
  }, { category: "arithmetic", stackEffect: "( d -- d/2 )", doc: "halve a double" });
  vm.definePrimitive("S>D", (vm) => {
    const n = vm.popInt("S>D"); pushDouble(vm, BigInt(n));
  }, { category: "arithmetic", stackEffect: "( n -- d )", doc: "sign-extend single to double" });
  vm.definePrimitive("D>S", (vm) => {
    vm.push(Number(popDouble(vm, "D>S")));
  }, { category: "arithmetic", stackEffect: "( d -- n )", doc: "truncate double to single" });
  vm.definePrimitive("D=", (vm) => {
    const b = popDouble(vm, "D="); const a = popDouble(vm, "D="); vm.pushFlag(a === b);
  }, { category: "arithmetic", stackEffect: "( d1 d2 -- flag )", doc: "doubles equal" });
  vm.definePrimitive("D<", (vm) => {
    const b = popDouble(vm, "D<"); const a = popDouble(vm, "D<"); vm.pushFlag(a < b);
  }, { category: "arithmetic", stackEffect: "( d1 d2 -- flag )", doc: "double less than" });
  vm.definePrimitive("D0=", (vm) => {
    vm.pushFlag(popDouble(vm, "D0=") === 0n);
  }, { category: "arithmetic", stackEffect: "( d -- flag )", doc: "double is zero" });
  vm.definePrimitive("D0<", (vm) => {
    vm.pushFlag(popDouble(vm, "D0<") < 0n);
  }, { category: "arithmetic", stackEffect: "( d -- flag )", doc: "double is negative" });
  vm.definePrimitive("DU<", (vm) => {
    const mask = (1n << 64n) - 1n; const b = popDouble(vm, "DU<") & mask; const a = popDouble(vm, "DU<") & mask; vm.pushFlag(a < b);
  }, { category: "arithmetic", stackEffect: "( ud1 ud2 -- flag )", doc: "unsigned doubles less than" });
  vm.definePrimitive("**", (vm) => {
    const [a, b] = vm.pop2("**"); vm.push(Math.trunc(a ** b));
  }, { category: "arithmetic", stackEffect: "( n1 n2 -- n )", doc: "integer power" });
  vm.definePrimitive("POW", (vm) => {
    const [a, b] = vm.pop2("POW"); vm.push(Math.trunc(a ** b));
  }, { category: "arithmetic", stackEffect: "( n1 n2 -- n )", doc: "integer power" });
  vm.definePrimitive("ISQRT", (vm) => {
    const a = vm.popNumber("ISQRT"); vm.push(Math.floor(Math.sqrt(Math.max(0, a))));
  }, { category: "arithmetic", stackEffect: "( u -- n )", doc: "integer square root" });
  vm.definePrimitive("SQRT", (vm) => {
    const a = vm.popNumber("SQRT"); vm.push(Math.floor(Math.sqrt(Math.max(0, a))));
  }, { category: "arithmetic", stackEffect: "( n -- n )", doc: "integer square root" });
  vm.definePrimitive("SGN", (vm) => {
    vm.push(Math.sign(vm.popNumber("SIGN")));
  }, { category: "arithmetic", stackEffect: "( n -- -1 | 0 | 1 )", doc: "sign of number" });
  vm.definePrimitive("CLAMP", (vm) => {
    const [n, lo, hi] = vm.pop3("CLAMP"); vm.push(Math.min(hi, Math.max(lo, n)));
  }, { category: "arithmetic", stackEffect: "( n lo hi -- n )", doc: "clamp n into range" });
  vm.definePrimitive("BETWEEN?", (vm) => {
    const [n, lo, hi] = vm.pop3("BETWEEN?"); vm.pushFlag(n >= lo && n <= hi);
  }, { category: "arithmetic", stackEffect: "( n lo hi -- flag )", doc: "n inside inclusive range" });
  vm.definePrimitive("WITHIN", (vm) => {
    const [n, lo, hi] = vm.pop3("WITHIN"); vm.pushFlag(n >= lo && n < hi);
  }, { category: "arithmetic", stackEffect: "( n lo hi -- flag )", doc: "lo <= n < hi" });
  vm.definePrimitive("EVEN?", (vm) => {
    vm.pushFlag(Math.trunc(vm.popNumber("EVEN?")) % 2 === 0);
  }, { category: "arithmetic", stackEffect: "( n -- flag )", doc: "number is even" });
  vm.definePrimitive("ODD?", (vm) => {
    vm.pushFlag(Math.abs(Math.trunc(vm.popNumber("ODD?")) % 2) === 1);
  }, { category: "arithmetic", stackEffect: "( n -- flag )", doc: "number is odd" });
  vm.definePrimitive("POPCOUNT", (vm) => {
    let a = Math.trunc(vm.popNumber("POPCOUNT")) >>> 0; let n = 0; while (a) { a &= a - 1; n += 1; } vm.push(n);
  }, { category: "arithmetic", stackEffect: "( x -- n )", doc: "count set bits" });
  vm.definePrimitive("BIT?", (vm) => {
    const [a, b] = vm.pop2("BIT?"); vm.pushFlag((Math.trunc(a) & (1 << (Math.trunc(b) & 31))) !== 0);
  }, { category: "arithmetic", stackEffect: "( x u -- flag )", doc: "test bit u of x" });
  vm.definePrimitive("SET-BIT", (vm) => {
    const [a, b] = vm.pop2("SET-BIT"); vm.push(Math.trunc(a)|(1 << (Math.trunc(b) & 31)));
  }, { category: "arithmetic", stackEffect: "( x u -- x )", doc: "set bit u of x" });
  vm.definePrimitive("CLEAR-BIT", (vm) => {
    const [a, b] = vm.pop2("CLEAR-BIT"); vm.push(Math.trunc(a) & ~(1 << (Math.trunc(b) & 31)));
  }, { category: "arithmetic", stackEffect: "( x u -- x )", doc: "clear bit u of x" });
  vm.definePrimitive("TOGGLE-BIT", (vm) => {
    const [a, b] = vm.pop2("TOGGLE-BIT"); vm.push(Math.trunc(a) ^ (1 << (Math.trunc(b) & 31)));
  }, { category: "arithmetic", stackEffect: "( x u -- x )", doc: "toggle bit u of x" });
  vm.definePrimitive("BYTE-SWAP", (vm) => {
    const a = Math.trunc(vm.popNumber("BYTE-SWAP")) >>> 0; vm.push(((a & 0xff) << 24)|((a & 0xff00) << 8)|((a >>> 8) & 0xff00)|(a >>> 24));
  }, { category: "arithmetic", stackEffect: "( x -- x )", doc: "swap bytes of a 32-bit cell" });
  vm.definePrimitive("LO-BYTE", (vm) => {
    vm.push(Math.trunc(vm.popNumber("LO-BYTE")) & 0xff);
  }, { category: "arithmetic", stackEffect: "( x -- u )", doc: "low byte" });
  vm.definePrimitive("HI-BYTE", (vm) => {
    vm.push((Math.trunc(vm.popNumber("HI-BYTE")) >>> 8) & 0xff);
  }, { category: "arithmetic", stackEffect: "( x -- u )", doc: "second byte" });
  vm.definePrimitive("MAKE-WORD", (vm) => {
    const [a, b] = vm.pop2("MAKE-WORD"); vm.push((Math.trunc(a) & 0xff)|((Math.trunc(b) & 0xff) << 8));
  }, { category: "arithmetic", stackEffect: "( lo hi -- x )", doc: "combine two bytes" });
  vm.definePrimitive("TRUE", (vm) => {
    vm.push(-1);
  }, { category: "arithmetic", stackEffect: "( -- -1 )", doc: "true flag" });
  vm.definePrimitive("FALSE", (vm) => {
    vm.push(0);
  }, { category: "arithmetic", stackEffect: "( -- 0 )", doc: "false flag" });
  vm.definePrimitive("BL", (vm) => {
    vm.push(32);
  }, { category: "arithmetic", stackEffect: "( -- 32 )", doc: "blank character code" });
  return vm;
}

export function installComparisonWords(vm) {
  vm.definePrimitive("=", (vm) => {
    const [a, b] = vm.pop2("="); vm.pushFlag(a === b);
  }, { category: "comparison", stackEffect: "( x1 x2 -- flag )", doc: "equal" });
  vm.definePrimitive("<>", (vm) => {
    const [a, b] = vm.pop2("<>"); vm.pushFlag(a !== b);
  }, { category: "comparison", stackEffect: "( x1 x2 -- flag )", doc: "not equal" });
  vm.definePrimitive("<", (vm) => {
    const [a, b] = vm.pop2("<"); vm.pushFlag(a < b);
  }, { category: "comparison", stackEffect: "( n1 n2 -- flag )", doc: "less than" });
  vm.definePrimitive(">", (vm) => {
    const [a, b] = vm.pop2(">"); vm.pushFlag(a > b);
  }, { category: "comparison", stackEffect: "( n1 n2 -- flag )", doc: "greater than" });
  vm.definePrimitive("<=", (vm) => {
    const [a, b] = vm.pop2("<="); vm.pushFlag(a <= b);
  }, { category: "comparison", stackEffect: "( n1 n2 -- flag )", doc: "less than or equal" });
  vm.definePrimitive(">=", (vm) => {
    const [a, b] = vm.pop2(">="); vm.pushFlag(a >= b);
  }, { category: "comparison", stackEffect: "( n1 n2 -- flag )", doc: "greater than or equal" });
  vm.definePrimitive("U<", (vm) => {
    const [a, b] = vm.pop2("U<"); vm.pushFlag((a >>> 0) < (b >>> 0));
  }, { category: "comparison", stackEffect: "( u1 u2 -- flag )", doc: "unsigned less than" });
  vm.definePrimitive("U>", (vm) => {
    const [a, b] = vm.pop2("U>"); vm.pushFlag((a >>> 0) > (b >>> 0));
  }, { category: "comparison", stackEffect: "( u1 u2 -- flag )", doc: "unsigned greater than" });
  vm.definePrimitive("U<=", (vm) => {
    const [a, b] = vm.pop2("U<="); vm.pushFlag((a >>> 0) <= (b >>> 0));
  }, { category: "comparison", stackEffect: "( u1 u2 -- flag )", doc: "unsigned less or equal" });
  vm.definePrimitive("U>=", (vm) => {
    const [a, b] = vm.pop2("U>="); vm.pushFlag((a >>> 0) >= (b >>> 0));
  }, { category: "comparison", stackEffect: "( u1 u2 -- flag )", doc: "unsigned greater or equal" });
  vm.definePrimitive("0=", (vm) => {
    vm.pushFlag(vm.pop("0=") === 0);
  }, { category: "comparison", stackEffect: "( x -- flag )", doc: "equal to zero" });
  vm.definePrimitive("0<>", (vm) => {
    vm.pushFlag(vm.pop("0<>") !== 0);
  }, { category: "comparison", stackEffect: "( x -- flag )", doc: "not equal to zero" });
  vm.definePrimitive("0<", (vm) => {
    vm.pushFlag(vm.popNumber("0<") < 0);
  }, { category: "comparison", stackEffect: "( n -- flag )", doc: "negative" });
  vm.definePrimitive("0>", (vm) => {
    vm.pushFlag(vm.popNumber("0>") > 0);
  }, { category: "comparison", stackEffect: "( n -- flag )", doc: "positive" });
  vm.definePrimitive("0<=", (vm) => {
    vm.pushFlag(vm.popNumber("0<=") <= 0);
  }, { category: "comparison", stackEffect: "( n -- flag )", doc: "zero or negative" });
  vm.definePrimitive("0>=", (vm) => {
    vm.pushFlag(vm.popNumber("0>=") >= 0);
  }, { category: "comparison", stackEffect: "( n -- flag )", doc: "zero or positive" });
  vm.definePrimitive("AND?", (vm) => {
    const [a, b] = vm.pop2("AND?"); vm.pushFlag(a !== 0 && b !== 0);
  }, { category: "comparison", stackEffect: "( flag1 flag2 -- flag )", doc: "logical and of flags" });
  vm.definePrimitive("OR?", (vm) => {
    const [a, b] = vm.pop2("OR?"); vm.pushFlag(a !== 0||b !== 0);
  }, { category: "comparison", stackEffect: "( flag1 flag2 -- flag )", doc: "logical or of flags" });
  vm.definePrimitive("NOT?", (vm) => {
    vm.pushFlag(vm.pop("NOT?") === 0);
  }, { category: "comparison", stackEffect: "( flag -- flag )", doc: "logical negation of flag" });
  return vm;
}

export function installMemoryWords(vm) {
  vm.definePrimitive("@", (vm) => {
    vm.push(vm.memory.fetch(vm.popInt("@")));
  }, { category: "memory", stackEffect: "( addr -- x )", doc: "fetch cell" });
  vm.definePrimitive("!", (vm) => {
    const addr = vm.popInt("!"); const value = vm.pop("!"); vm.memory.store(addr, value);
  }, { category: "memory", stackEffect: "( x addr -- )", doc: "store cell" });
  vm.definePrimitive("C@", (vm) => {
    vm.push(vm.memory.fetchChar(vm.popInt("C@")));
  }, { category: "memory", stackEffect: "( addr -- char )", doc: "fetch character" });
  vm.definePrimitive("C!", (vm) => {
    const addr = vm.popInt("C!"); const value = vm.popInt("C!"); vm.memory.storeChar(addr, value);
  }, { category: "memory", stackEffect: "( char addr -- )", doc: "store character" });
  vm.definePrimitive("+!", (vm) => {
    const addr = vm.popInt("+!"); const value = vm.popNumber("+!"); vm.memory.store(addr, vm.memory.fetch(addr) + value);
  }, { category: "memory", stackEffect: "( n addr -- )", doc: "add n to cell at addr" });
  vm.definePrimitive("-!", (vm) => {
    const addr = vm.popInt("-!"); const value = vm.popNumber("-!"); vm.memory.store(addr, vm.memory.fetch(addr) - value);
  }, { category: "memory", stackEffect: "( n addr -- )", doc: "subtract n from cell at addr" });
  vm.definePrimitive("1+!", (vm) => {
    const addr = vm.popInt("1+!"); vm.memory.store(addr, vm.memory.fetch(addr) + 1);
  }, { category: "memory", stackEffect: "( addr -- )", doc: "increment cell at addr" });
  vm.definePrimitive("1-!", (vm) => {
    const addr = vm.popInt("1-!"); vm.memory.store(addr, vm.memory.fetch(addr) - 1);
  }, { category: "memory", stackEffect: "( addr -- )", doc: "decrement cell at addr" });
  vm.definePrimitive("2@", (vm) => {
    const addr = vm.popInt("2@"); vm.push(vm.memory.fetch(addr)); vm.push(vm.memory.fetch(addr + 1));
  }, { category: "memory", stackEffect: "( addr -- x1 x2 )", doc: "fetch pair" });
  vm.definePrimitive("2!", (vm) => {
    const addr = vm.popInt("2!"); const b = vm.pop("2!"); const a = vm.pop("2!"); vm.memory.store(addr, a); vm.memory.store(addr + 1, b);
  }, { category: "memory", stackEffect: "( x1 x2 addr -- )", doc: "store pair" });
  vm.definePrimitive("HERE", (vm) => {
    vm.push(vm.memory.here);
  }, { category: "memory", stackEffect: "( -- addr )", doc: "next free dictionary address" });
  vm.definePrimitive("ALLOT", (vm) => {
    vm.memory.allot(vm.popInt("ALLOT"));
  }, { category: "memory", stackEffect: "( n -- )", doc: "reserve n cells" });
  vm.definePrimitive(",", (vm) => {
    vm.memory.comma(vm.pop(","));
  }, { category: "memory", stackEffect: "( x -- )", doc: "compile cell into dictionary" });
  vm.definePrimitive("C,", (vm) => {
    vm.memory.charComma(vm.popInt("C,"));
  }, { category: "memory", stackEffect: "( char -- )", doc: "compile character into dictionary" });
  vm.definePrimitive("ALIGN", (vm) => {
    vm.memory.align();
  }, { category: "memory", stackEffect: "( -- )", doc: "align dictionary pointer" });
  vm.definePrimitive("ALIGNED", (vm) => {
    vm.push(vm.memory.aligned(vm.popInt("ALIGNED")));
  }, { category: "memory", stackEffect: "( addr -- addr )", doc: "align address" });
  vm.definePrimitive("CELL+", (vm) => {
    vm.push(vm.popInt("CELL+") + 1);
  }, { category: "memory", stackEffect: "( addr -- addr+1 )", doc: "advance one cell" });
  vm.definePrimitive("CELLS", (vm) => {
    vm.push(vm.popInt("CELLS"));
  }, { category: "memory", stackEffect: "( n -- n )", doc: "cells to address units" });
  vm.definePrimitive("CELL", (vm) => {
    vm.push(1);
  }, { category: "memory", stackEffect: "( -- 1 )", doc: "size of one cell" });
  vm.definePrimitive("CHAR+", (vm) => {
    vm.push(vm.popInt("CHAR+") + 1);
  }, { category: "memory", stackEffect: "( addr -- addr+1 )", doc: "advance one character" });
  vm.definePrimitive("CHARS", (vm) => {
    vm.push(vm.popInt("CHARS"));
  }, { category: "memory", stackEffect: "( n -- n )", doc: "characters to address units" });
  vm.definePrimitive("ERASE", (vm) => {
    const [addr, u] = vm.pop2("ERASE"); vm.memory.erase(Math.trunc(addr), Math.trunc(u));
  }, { category: "memory", stackEffect: "( addr u -- )", doc: "zero u cells" });
  vm.definePrimitive("FILL", (vm) => {
    const [addr, u, ch] = vm.pop3("FILL"); vm.memory.fill(Math.trunc(addr), Math.trunc(u), Math.trunc(ch));
  }, { category: "memory", stackEffect: "( addr u char -- )", doc: "fill u cells with char" });
  vm.definePrimitive("BLANK", (vm) => {
    const [addr, u] = vm.pop2("BLANK"); vm.memory.blank(Math.trunc(addr), Math.trunc(u));
  }, { category: "memory", stackEffect: "( addr u -- )", doc: "fill u cells with blanks" });
  vm.definePrimitive("MOVE", (vm) => {
    const [src, dst, u] = vm.pop3("MOVE"); vm.memory.move(Math.trunc(src), Math.trunc(dst), Math.trunc(u));
  }, { category: "memory", stackEffect: "( addr1 addr2 u -- )", doc: "copy u cells" });
  vm.definePrimitive("CMOVE", (vm) => {
    const [src, dst, u] = vm.pop3("CMOVE"); for (let i = 0; i < u; i += 1) vm.memory.storeChar(dst + i, vm.memory.fetchChar(src + i));
  }, { category: "memory", stackEffect: "( addr1 addr2 u -- )", doc: "copy u characters forward" });
  vm.definePrimitive("CMOVE>", (vm) => {
    const [src, dst, u] = vm.pop3("CMOVE>"); for (let i = u - 1; i >= 0; i -= 1) vm.memory.storeChar(dst + i, vm.memory.fetchChar(src + i));
  }, { category: "memory", stackEffect: "( addr1 addr2 u -- )", doc: "copy u characters backward" });
  vm.definePrimitive("COUNT", (vm) => {
    const addr = vm.popInt("COUNT"); vm.push(addr + 1); vm.push(vm.memory.fetchChar(addr));
  }, { category: "memory", stackEffect: "( c-addr -- addr u )", doc: "counted string to addr and length" });
  vm.definePrimitive("PAD", (vm) => {
    vm.push(vm.memory.padAddress());
  }, { category: "memory", stackEffect: "( -- addr )", doc: "scratch pad address" });
  vm.definePrimitive("UNUSED", (vm) => {
    vm.push(vm.memory.freeCells());
  }, { category: "memory", stackEffect: "( -- u )", doc: "free dictionary cells" });
  vm.definePrimitive("ALLOCATE", (vm) => {
    try { vm.push(vm.memory.allocate(vm.popInt("ALLOCATE"))); vm.push(0); } catch { vm.push(0); vm.push(-59); }
  }, { category: "memory", stackEffect: "( u -- addr ior )", doc: "allocate u cells" });
  vm.definePrimitive("FREE", (vm) => {
    try { vm.memory.free(vm.popInt("FREE")); vm.push(0); } catch { vm.push(-60); }
  }, { category: "memory", stackEffect: "( addr -- ior )", doc: "free allocated block" });
  vm.definePrimitive("RESIZE", (vm) => {
    const u = vm.popInt("RESIZE"); const addr = vm.popInt("RESIZE"); try { vm.push(vm.memory.resize(addr, u)); vm.push(0); } catch { vm.push(addr); vm.push(-61); }
  }, { category: "memory", stackEffect: "( addr u -- addr ior )", doc: "resize allocated block" });
  vm.definePrimitive(">BODY", (vm) => {
    const xt = vm.pop(">BODY"); if (!xt||xt.address === null||xt.address === undefined) throw new PawForthError(THROW_CODES.BODY_NOT_DEFINED, ">BODY on non-CREATEd word"); vm.push(xt.address);
  }, { category: "memory", stackEffect: "( xt -- addr )", doc: "data address of created word" });
  vm.definePrimitive("DUMP", (vm) => {
    const [addr, u] = vm.pop2("DUMP"); for (const row of vm.memory.dump(Math.trunc(addr), Math.trunc(u))) vm.outputLine(`${row.address}: ${row.cells.join(" ")}`);
  }, { category: "memory", stackEffect: "( addr u -- )", doc: "dump memory cells" });
  vm.definePrimitive("?", (vm) => {
    const value = vm.memory.fetch(vm.popInt("?")); vm.output(`${value} `);
  }, { category: "memory", stackEffect: "( addr -- )", doc: "fetch and print cell" });
  vm.definePrimitive("OFF", (vm) => {
    vm.memory.store(vm.popInt("OFF"), 0);
  }, { category: "memory", stackEffect: "( addr -- )", doc: "store zero at addr" });
  vm.definePrimitive("ON", (vm) => {
    vm.memory.store(vm.popInt("ON"), -1);
  }, { category: "memory", stackEffect: "( addr -- )", doc: "store true at addr" });
  vm.definePrimitive("TOGGLE", (vm) => {
    const addr = vm.popInt("TOGGLE"); vm.memory.store(addr, vm.memory.fetch(addr) === 0 ? -1 : 0);
  }, { category: "memory", stackEffect: "( addr -- )", doc: "toggle flag at addr" });
  vm.definePrimitive("EXCHANGE", (vm) => {
    const [a, b] = vm.pop2("EXCHANGE"); const va = vm.memory.fetch(a); vm.memory.store(a, vm.memory.fetch(b)); vm.memory.store(b, va);
  }, { category: "memory", stackEffect: "( addr1 addr2 -- )", doc: "swap cells at two addresses" });
  return vm;
}
