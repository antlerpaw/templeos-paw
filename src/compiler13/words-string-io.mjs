
// String, character, terminal I/O and virtual-file words. Strings may be
// JavaScript strings on the data stack or classic addr/u pairs in memory;
// most words accept either form.
import { PawForthError, THROW_CODES } from "./errors.mjs";
import { formatInteger, formatUnsigned, formatFloat, parseNumberToken } from "./lexer.mjs";
import { CELL_BASE, CELL_STATE, CELL_TO_IN, CELL_PRECISION, CELL_SOURCE_ID } from "./vm.mjs";

export function printStack(vm) {
  const items = vm.dataStack.map((value) => {
    if (typeof value === "string") return `S" ${value}"`;
    if (value && typeof value === "object" && value.name) return `'${value.name}`;
    return formatInteger(Number(value), vm.base);
  });
  return `<${vm.dataStack.length}> ${items.join(" ")}${items.length ? " " : ""}`;
}
function fileContent(vm, handle) {
  return vm.files.get(handle.path) ?? "";
}
function setFileContent(vm, handle, content) {
  vm.files.set(handle.path, content);
}

export function installStringWords(vm) {
  vm.definePrimitive("TYPE", (vm) => {
    vm.output(vm.popString("TYPE"));
  }, { category: "string", stackEffect: "( addr u | str -- )", doc: "print string" });
  vm.definePrimitive("STRLEN", (vm) => {
    const s = vm.peek(0, "STRLEN"); vm.push(typeof s === "string" ? s.length : String(s).length);
  }, { category: "string", stackEffect: "( str -- str u )", doc: "length of string, keeping it" });
  vm.definePrimitive("LENGTH", (vm) => {
    vm.push(vm.popString("LENGTH").length);
  }, { category: "string", stackEffect: "( str -- u )", doc: "length of string" });
  vm.definePrimitive("STR+", (vm) => {
    const b = vm.popString("STR+"); const a = vm.popString("STR+"); vm.push(a + b);
  }, { category: "string", stackEffect: "( str1 str2 -- str )", doc: "concatenate strings" });
  vm.definePrimitive("CONCAT", (vm) => {
    const b = vm.popString("CONCAT"); const a = vm.popString("CONCAT"); vm.push(a + b);
  }, { category: "string", stackEffect: "( str1 str2 -- str )", doc: "concatenate strings" });
  vm.definePrimitive("STR=", (vm) => {
    const b = vm.popString("STR="); const a = vm.popString("STR="); vm.pushFlag(a === b);
  }, { category: "string", stackEffect: "( str1 str2 -- flag )", doc: "strings equal" });
  vm.definePrimitive("STR<>", (vm) => {
    const b = vm.popString("STR<>"); const a = vm.popString("STR<>"); vm.pushFlag(a !== b);
  }, { category: "string", stackEffect: "( str1 str2 -- flag )", doc: "strings not equal" });
  vm.definePrimitive("STR<", (vm) => {
    const b = vm.popString("STR<"); const a = vm.popString("STR<"); vm.pushFlag(a < b);
  }, { category: "string", stackEffect: "( str1 str2 -- flag )", doc: "string less than" });
  vm.definePrimitive("STR>", (vm) => {
    const b = vm.popString("STR>"); const a = vm.popString("STR>"); vm.pushFlag(a > b);
  }, { category: "string", stackEffect: "( str1 str2 -- flag )", doc: "string greater than" });
  vm.definePrimitive("COMPARE", (vm) => {
    const b = vm.popString("COMPARE"); const a = vm.popString("COMPARE"); vm.push(a === b ? 0 : a < b ? -1 : 1);
  }, { category: "string", stackEffect: "( addr1 u1 addr2 u2 -- n )", doc: "compare strings, -1 0 or 1" });
  vm.definePrimitive("SEARCH", (vm) => {
    const needle = vm.popString("SEARCH"); const hay = vm.popString("SEARCH"); const index = hay.indexOf(needle); if (index === -1) { vm.push(hay); vm.push(0); } else { vm.push(hay.slice(index)); vm.push(-1); }
  }, { category: "string", stackEffect: "( str needle -- str flag )", doc: "search needle in string" });
  vm.definePrimitive("-TRAILING", (vm) => {
    vm.push(vm.popString("-TRAILING").replace(/ +$/, ""));
  }, { category: "string", stackEffect: "( str -- str )", doc: "strip trailing blanks" });
  vm.definePrimitive("TRIM", (vm) => {
    vm.push(vm.popString("TRIM").trim());
  }, { category: "string", stackEffect: "( str -- str )", doc: "strip surrounding whitespace" });
  vm.definePrimitive("LTRIM", (vm) => {
    vm.push(vm.popString("LTRIM").trimStart());
  }, { category: "string", stackEffect: "( str -- str )", doc: "strip leading whitespace" });
  vm.definePrimitive("RTRIM", (vm) => {
    vm.push(vm.popString("RTRIM").trimEnd());
  }, { category: "string", stackEffect: "( str -- str )", doc: "strip trailing whitespace" });
  vm.definePrimitive("UPPER", (vm) => {
    vm.push(vm.popString("UPPER").toUpperCase());
  }, { category: "string", stackEffect: "( str -- str )", doc: "convert string to upper case" });
  vm.definePrimitive("LOWER", (vm) => {
    vm.push(vm.popString("LOWER").toLowerCase());
  }, { category: "string", stackEffect: "( str -- str )", doc: "convert string to lower case" });
  vm.definePrimitive("REVERSE-STR", (vm) => {
    vm.push([...vm.popString("REVERSE-STR")].reverse().join(""));
  }, { category: "string", stackEffect: "( str -- str )", doc: "reverse string" });
  vm.definePrimitive("REPEAT-STR", (vm) => {
    const n = vm.popInt("REPEAT-STR"); const s = vm.popString("REPEAT-STR"); vm.push(s.repeat(Math.max(0, n)));
  }, { category: "string", stackEffect: "( str n -- str )", doc: "repeat string n times" });
  vm.definePrimitive("SUBSTR", (vm) => {
    const len = vm.popInt("SUBSTR"); const start = vm.popInt("SUBSTR"); const s = vm.popString("SUBSTR"); vm.push(s.slice(start, start + len));
  }, { category: "string", stackEffect: "( str start len -- str )", doc: "substring" });
  vm.definePrimitive("LEFT$", (vm) => {
    const n = vm.popInt("LEFT$"); vm.push(vm.popString("LEFT$").slice(0, n));
  }, { category: "string", stackEffect: "( str n -- str )", doc: "first n characters" });
  vm.definePrimitive("RIGHT$", (vm) => {
    const n = vm.popInt("RIGHT$"); const s = vm.popString("RIGHT$"); vm.push(n <= 0 ? "" : s.slice(-n));
  }, { category: "string", stackEffect: "( str n -- str )", doc: "last n characters" });
  vm.definePrimitive("INDEX-OF", (vm) => {
    const needle = vm.popString("INDEX-OF"); vm.push(vm.popString("INDEX-OF").indexOf(needle));
  }, { category: "string", stackEffect: "( str needle -- n )", doc: "index of needle or -1" });
  vm.definePrimitive("STARTS-WITH?", (vm) => {
    const p = vm.popString("STARTS-WITH?"); vm.pushFlag(vm.popString("STARTS-WITH?").startsWith(p));
  }, { category: "string", stackEffect: "( str prefix -- flag )", doc: "string starts with prefix" });
  vm.definePrimitive("ENDS-WITH?", (vm) => {
    const p = vm.popString("ENDS-WITH?"); vm.pushFlag(vm.popString("ENDS-WITH?").endsWith(p));
  }, { category: "string", stackEffect: "( str suffix -- flag )", doc: "string ends with suffix" });
  vm.definePrimitive("CONTAINS?", (vm) => {
    const p = vm.popString("CONTAINS?"); vm.pushFlag(vm.popString("CONTAINS?").includes(p));
  }, { category: "string", stackEffect: "( str needle -- flag )", doc: "string contains needle" });
  vm.definePrimitive("REPLACE-STR", (vm) => {
    const to = vm.popString("REPLACE-STR"); const from = vm.popString("REPLACE-STR"); vm.push(vm.popString("REPLACE-STR").split(from).join(to));
  }, { category: "string", stackEffect: "( str from to -- str )", doc: "replace all occurrences" });
  vm.definePrimitive("SPLIT-COUNT", (vm) => {
    const sep = vm.popString("SPLIT-COUNT"); vm.push(vm.popString("SPLIT-COUNT").split(sep).length);
  }, { category: "string", stackEffect: "( str sep -- n )", doc: "number of fields when split" });
  vm.definePrimitive(">STR", (vm) => {
    vm.push(formatInteger(vm.popInt(">STR"), vm.base));
  }, { category: "string", stackEffect: "( n -- str )", doc: "number to string in current base" });
  vm.definePrimitive("NUM>STR", (vm) => {
    vm.push(formatInteger(vm.popInt("NUM>STR"), vm.base));
  }, { category: "string", stackEffect: "( n -- str )", doc: "number to string" });
  vm.definePrimitive("STR>NUM", (vm) => {
    const parsed = parseNumberToken(vm.popString("STR>NUM").trim(), vm.base); if (parsed && parsed.kind === "int") { vm.push(parsed.value); vm.push(-1); } else { vm.push(0); vm.push(0); }
  }, { category: "string", stackEffect: "( str -- n flag )", doc: "parse number from string" });
  vm.definePrimitive(">NUMBER", (vm) => {
    const s = vm.popString(">NUMBER"); const hi = vm.popInt(">NUMBER"); const lo = vm.popInt(">NUMBER"); const parsed = parseNumberToken(s.trim(), vm.base); const value = ((BigInt(hi >>> 0) << 32n)|BigInt(lo >>> 0)) + BigInt(parsed && parsed.kind === "int" ? parsed.value : 0); vm.push(Number(value & 0xffffffffn)); vm.push(Number(value >> 32n)); vm.push(""); vm.push(0);
  }, { category: "string", stackEffect: "( ud addr u -- ud addr u )", doc: "convert string to number" });
  vm.definePrimitive("CHAR>STR", (vm) => {
    vm.push(String.fromCodePoint(vm.popInt("CHAR>STR")));
  }, { category: "string", stackEffect: "( char -- str )", doc: "character code to one-char string" });
  vm.definePrimitive("STR>CHAR", (vm) => {
    const s = vm.popString("STR>CHAR"); vm.push(s.length ? s.codePointAt(0) : 0);
  }, { category: "string", stackEffect: "( str -- char )", doc: "first character code of string" });
  vm.definePrimitive(">COUNTED", (vm) => {
    const addr = vm.popInt(">COUNTED"); const s = vm.popString(">COUNTED"); vm.memory.writeCounted(addr, s); vm.push(addr);
  }, { category: "string", stackEffect: "( str addr -- addr )", doc: "store string as counted string" });
  vm.definePrimitive("COUNTED>STR", (vm) => {
    vm.push(vm.memory.countedToString(vm.popInt("COUNTED>STR")));
  }, { category: "string", stackEffect: "( c-addr -- str )", doc: "counted string to string" });
  vm.definePrimitive("ADDR>STR", (vm) => {
    const u = vm.popInt("ADDR>STR"); const addr = vm.popInt("ADDR>STR"); vm.push(vm.memory.rangeToString(addr, u));
  }, { category: "string", stackEffect: "( addr u -- str )", doc: "memory range to string" });
  vm.definePrimitive("STR>ADDR", (vm) => {
    const addr = vm.popInt("STR>ADDR"); const s = vm.popString("STR>ADDR"); vm.memory.writeString(addr, s); vm.push(addr); vm.push(s.length);
  }, { category: "string", stackEffect: "( str addr -- addr u )", doc: "copy string to memory" });
  vm.definePrimitive("/STRING", (vm) => {
    const n = vm.popInt("/STRING"); vm.push(vm.popString("/STRING").slice(Math.max(0, n)));
  }, { category: "string", stackEffect: "( str n -- str )", doc: "drop first n characters" });
  vm.definePrimitive("STRING,", (vm) => {
    vm.memory.stringComma(vm.popString("STRING,"));
  }, { category: "string", stackEffect: "( str -- )", doc: "compile counted string into dictionary" });
  vm.definePrimitive("CSTR,", (vm) => {
    vm.memory.stringComma(vm.popString("CSTR,"));
  }, { category: "string", stackEffect: "( str -- )", doc: "compile counted string into dictionary" });
  vm.definePrimitive("IS-DIGIT?", (vm) => {
    const c = vm.popInt("IS-DIGIT?"); vm.pushFlag(c >= 48 && c <= 57);
  }, { category: "string", stackEffect: "( char -- flag )", doc: "character is a digit" });
  vm.definePrimitive("IS-ALPHA?", (vm) => {
    const c = vm.popInt("IS-ALPHA?"); vm.pushFlag((c >= 65 && c <= 90)||(c >= 97 && c <= 122));
  }, { category: "string", stackEffect: "( char -- flag )", doc: "character is a letter" });
  vm.definePrimitive("IS-ALNUM?", (vm) => {
    const c = vm.popInt("IS-ALNUM?"); vm.pushFlag((c >= 48 && c <= 57)||(c >= 65 && c <= 90)||(c >= 97 && c <= 122));
  }, { category: "string", stackEffect: "( char -- flag )", doc: "character is alphanumeric" });
  vm.definePrimitive("IS-SPACE?", (vm) => {
    vm.pushFlag([9, 10, 13, 32].includes(vm.popInt("IS-SPACE?")));
  }, { category: "string", stackEffect: "( char -- flag )", doc: "character is whitespace" });
  vm.definePrimitive("IS-UPPER?", (vm) => {
    const c = vm.popInt("IS-UPPER?"); vm.pushFlag(c >= 65 && c <= 90);
  }, { category: "string", stackEffect: "( char -- flag )", doc: "character is upper case" });
  vm.definePrimitive("IS-LOWER?", (vm) => {
    const c = vm.popInt("IS-LOWER?"); vm.pushFlag(c >= 97 && c <= 122);
  }, { category: "string", stackEffect: "( char -- flag )", doc: "character is lower case" });
  vm.definePrimitive("TO-UPPER", (vm) => {
    vm.push(String.fromCodePoint(vm.popInt("TO-UPPER")).toUpperCase().codePointAt(0));
  }, { category: "string", stackEffect: "( char -- char )", doc: "convert character to upper case" });
  vm.definePrimitive("TO-LOWER", (vm) => {
    vm.push(String.fromCodePoint(vm.popInt("TO-LOWER")).toLowerCase().codePointAt(0));
  }, { category: "string", stackEffect: "( char -- char )", doc: "convert character to lower case" });
  vm.definePrimitive("DIGIT?", (vm) => {
    const c = String.fromCodePoint(vm.popInt("DIGIT?")).toLowerCase(); const digits = "0123456789abcdefghijklmnopqrstuvwxyz"; const value = digits.indexOf(c); if (value >= 0 && value < vm.base) { vm.push(value); vm.push(-1); } else { vm.push(0); vm.push(0); }
  }, { category: "string", stackEffect: "( char -- n flag )", doc: "digit value in current base" });
  vm.definePrimitive(">DIGIT", (vm) => {
    vm.push("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"[Math.abs(vm.popInt(">DIGIT")) % 36].codePointAt(0));
  }, { category: "string", stackEffect: "( n -- char )", doc: "digit value to character" });
  vm.definePrimitive("WORD", (vm) => {
    vm.pop("WORD"); const token = vm.nextToken("WORD"); const addr = vm.memory.scratchAddress(256); vm.memory.writeCounted(addr, token.text); vm.push(addr);
  }, { category: "string", stackEffect: "( char -- c-addr )", doc: "parse next word as counted string" });
  vm.definePrimitive("PARSE", (vm) => {
    vm.pop("PARSE"); const token = vm.nextToken("PARSE"); const addr = vm.memory.scratchAddress(256); vm.memory.writeString(addr, token.text); vm.push(addr); vm.push(token.text.length);
  }, { category: "string", stackEffect: "( char -- addr u )", doc: "parse next token as addr and length" });
  vm.definePrimitive("PARSE-NAME", (vm) => {
    vm.push(vm.nextToken("PARSE-NAME").text);
  }, { category: "string", stackEffect: "( -- str )", doc: "parse next name as string" });
  vm.definePrimitive("SOURCE", (vm) => {
    const context = vm.tokenContexts[vm.tokenContexts.length - 1]; vm.push(context ? context.source : "");
  }, { category: "string", stackEffect: "( -- str )", doc: "current source text" });
  vm.definePrimitive("EVALUATE", (vm) => {
    vm.evaluate(vm.popString("EVALUATE"));
  }, { category: "string", stackEffect: "( str -- )", doc: "interpret string as Forth source" });
  vm.definePrimitive("REFILL", (vm) => {
    vm.pushFlag(vm.inputPosition < vm.inputText.length);
  }, { category: "string", stackEffect: "( -- flag )", doc: "refill input buffer, lite" });
  return vm;
}

export function installIoWords(vm) {
  vm.definePrimitive(".", (vm) => {
    vm.output(`${formatInteger(vm.popInt("."), vm.base)} `);
  }, { category: "io", stackEffect: "( n -- )", doc: "print number and a space" });
  vm.definePrimitive("U.", (vm) => {
    vm.output(`${formatUnsigned(vm.popInt("U."), vm.base)} `);
  }, { category: "io", stackEffect: "( u -- )", doc: "print unsigned number and a space" });
  vm.definePrimitive(".R", (vm) => {
    const width = vm.popInt(".R"); vm.output(formatInteger(vm.popInt(".R"), vm.base, width));
  }, { category: "io", stackEffect: "( n width -- )", doc: "print number right-aligned" });
  vm.definePrimitive("U.R", (vm) => {
    const width = vm.popInt("U.R"); vm.output(formatUnsigned(vm.popInt("U.R"), vm.base, width));
  }, { category: "io", stackEffect: "( u width -- )", doc: "print unsigned right-aligned" });
  vm.definePrimitive("0.R", (vm) => {
    const width = vm.popInt("0.R"); vm.output(formatInteger(vm.popInt("0.R"), vm.base, width, "0"));
  }, { category: "io", stackEffect: "( n width -- )", doc: "print number zero-padded" });
  vm.definePrimitive("D.", (vm) => {
    const hi = vm.popInt("D."); const lo = vm.popInt("D."); vm.output(`${(BigInt(hi) << 32n)|BigInt(lo >>> 0)} `);
  }, { category: "io", stackEffect: "( d -- )", doc: "print double and a space" });
  vm.definePrimitive("UD.", (vm) => {
    const hi = vm.popInt("UD."); const lo = vm.popInt("UD."); vm.output(`${(BigInt(hi >>> 0) << 32n)|BigInt(lo >>> 0)} `);
  }, { category: "io", stackEffect: "( ud -- )", doc: "print unsigned double and a space" });
  vm.definePrimitive("D.R", (vm) => {
    const width = vm.popInt("D.R"); const hi = vm.popInt("D.R"); const lo = vm.popInt("D.R"); vm.output(String((BigInt(hi) << 32n)|BigInt(lo >>> 0)).padStart(width));
  }, { category: "io", stackEffect: "( d width -- )", doc: "print double right-aligned" });
  vm.definePrimitive(".S", (vm) => {
    vm.output(printStack(vm));
  }, { category: "io", stackEffect: "( -- )", doc: "print data stack non-destructively" });
  vm.definePrimitive("DEPTH.", (vm) => {
    vm.output(`<${vm.dataStack.length}> `);
  }, { category: "io", stackEffect: "( -- )", doc: "print stack depth" });
  vm.definePrimitive("CR", (vm) => {
    vm.output("\n");
  }, { category: "io", stackEffect: "( -- )", doc: "print newline" });
  vm.definePrimitive("SPACE", (vm) => {
    vm.output(" ");
  }, { category: "io", stackEffect: "( -- )", doc: "print one space" });
  vm.definePrimitive("SPACES", (vm) => {
    vm.output(" ".repeat(Math.max(0, vm.popInt("SPACES"))));
  }, { category: "io", stackEffect: "( n -- )", doc: "print n spaces" });
  vm.definePrimitive("EMIT", (vm) => {
    vm.output(String.fromCodePoint(vm.popInt("EMIT")));
  }, { category: "io", stackEffect: "( char -- )", doc: "print character" });
  vm.definePrimitive("KEY", (vm) => {
    vm.push(vm.readKey());
  }, { category: "io", stackEffect: "( -- char )", doc: "read one character from input queue" });
  vm.definePrimitive("KEY?", (vm) => {
    vm.pushFlag(vm.peekKey() !== -1);
  }, { category: "io", stackEffect: "( -- flag )", doc: "character available in input queue" });
  vm.definePrimitive("EKEY", (vm) => {
    vm.push(vm.readKey());
  }, { category: "io", stackEffect: "( -- char )", doc: "read one character, extended" });
  vm.definePrimitive("EKEY?", (vm) => {
    vm.pushFlag(vm.peekKey() !== -1);
  }, { category: "io", stackEffect: "( -- flag )", doc: "character available, extended" });
  vm.definePrimitive("ACCEPT", (vm) => {
    const u = vm.popInt("ACCEPT"); const addr = vm.popInt("ACCEPT"); const line = vm.readLineInput() ?? ""; const text = line.slice(0, Math.max(0, u)); vm.memory.writeString(addr, text); vm.push(text.length);
  }, { category: "io", stackEffect: "( addr u -- u2 )", doc: "read a line into memory" });
  vm.definePrimitive("PAGE", (vm) => {
    vm.terminal.pageCount += 1; vm.terminal.column = 0; vm.terminal.row = 0; vm.output("\x1b[2J\x1b[H");
  }, { category: "io", stackEffect: "( -- )", doc: "clear page, lite terminal" });
  vm.definePrimitive("CLS", (vm) => {
    vm.terminal.pageCount += 1; vm.output("\x1b[2J\x1b[H");
  }, { category: "io", stackEffect: "( -- )", doc: "clear page" });
  vm.definePrimitive("AT-XY", (vm) => {
    const y = vm.popInt("AT-XY"); const x = vm.popInt("AT-XY"); vm.terminal.column = x; vm.terminal.row = y; vm.output(`\x1b[${y + 1};${x + 1}H`);
  }, { category: "io", stackEffect: "( x y -- )", doc: "set cursor position, lite" });
  vm.definePrimitive("XY?", (vm) => {
    vm.push(vm.terminal.column); vm.push(vm.terminal.row);
  }, { category: "io", stackEffect: "( -- x y )", doc: "current cursor position" });
  vm.definePrimitive("BEEP", (vm) => {
    vm.output("\x07");
  }, { category: "io", stackEffect: "( -- )", doc: "sound bell" });
  vm.definePrimitive("HEX", (vm) => {
    vm.base = 16;
  }, { category: "io", stackEffect: "( -- )", doc: "set base to hexadecimal" });
  vm.definePrimitive("DECIMAL", (vm) => {
    vm.base = 10;
  }, { category: "io", stackEffect: "( -- )", doc: "set base to decimal" });
  vm.definePrimitive("BINARY", (vm) => {
    vm.base = 2;
  }, { category: "io", stackEffect: "( -- )", doc: "set base to binary" });
  vm.definePrimitive("OCTAL", (vm) => {
    vm.base = 8;
  }, { category: "io", stackEffect: "( -- )", doc: "set base to octal" });
  vm.definePrimitive(".HEX", (vm) => {
    vm.output(`${formatInteger(vm.popInt(".HEX"), 16)} `);
  }, { category: "io", stackEffect: "( n -- )", doc: "print number in hex, keeping base" });
  vm.definePrimitive(".BIN", (vm) => {
    vm.output(`${formatInteger(vm.popInt(".BIN"), 2)} `);
  }, { category: "io", stackEffect: "( n -- )", doc: "print number in binary, keeping base" });
  vm.definePrimitive(".OCT", (vm) => {
    vm.output(`${formatInteger(vm.popInt(".OCT"), 8)} `);
  }, { category: "io", stackEffect: "( n -- )", doc: "print number in octal, keeping base" });
  vm.definePrimitive("BASE", (vm) => {
    vm.push(CELL_BASE);
  }, { category: "io", stackEffect: "( -- addr )", doc: "address of BASE cell" });
  vm.definePrimitive("STATE", (vm) => {
    vm.push(CELL_STATE);
  }, { category: "io", stackEffect: "( -- addr )", doc: "address of STATE cell" });
  vm.definePrimitive(">IN", (vm) => {
    vm.push(CELL_TO_IN);
  }, { category: "io", stackEffect: "( -- addr )", doc: "address of input offset cell" });
  vm.definePrimitive("PRECISION", (vm) => {
    vm.push(CELL_PRECISION);
  }, { category: "io", stackEffect: "( -- addr )", doc: "address of float precision cell" });
  vm.definePrimitive("SOURCE-ID", (vm) => {
    vm.push(CELL_SOURCE_ID);
  }, { category: "io", stackEffect: "( -- addr )", doc: "address of source id cell" });
  vm.definePrimitive("<#", (vm) => {
    vm.pictured = { text: "", value: null };
  }, { category: "io", stackEffect: "( -- )", doc: "begin pictured numeric output" });
  vm.definePrimitive("SIGN", (vm) => {
    if (!vm.pictured) vm.pictured = { text: "" }; if (vm.popInt("SIGN") < 0) vm.pictured.text = "-" + vm.pictured.text;
  }, { category: "io", stackEffect: "( n -- )", doc: "add minus sign to pictured number if negative" });
  vm.definePrimitive("HOLD", (vm) => {
    if (!vm.pictured) vm.pictured = { text: "" }; vm.pictured.text = String.fromCodePoint(vm.popInt("HOLD")) + vm.pictured.text;
  }, { category: "io", stackEffect: "( char -- )", doc: "add character to pictured number" });
  vm.definePrimitive("HOLDS", (vm) => {
    if (!vm.pictured) vm.pictured = { text: "" }; vm.pictured.text = vm.popString("HOLDS") + vm.pictured.text;
  }, { category: "io", stackEffect: "( addr u | str -- )", doc: "add string to pictured number" });
  vm.definePrimitive("SET-PRECISION", (vm) => {
    vm.precision = vm.popInt("SET-PRECISION");
  }, { category: "io", stackEffect: "( n -- )", doc: "set float printing precision" });
  vm.definePrimitive("GET-PRECISION", (vm) => {
    vm.push(vm.precision);
  }, { category: "io", stackEffect: "( -- n )", doc: "get float printing precision" });
  vm.definePrimitive(".TAB", (vm) => {
    const n = vm.popInt(".TAB"); if (vm.terminal.column < n) vm.output(" ".repeat(n - vm.terminal.column));
  }, { category: "io", stackEffect: "( n -- )", doc: "advance output to column n" });
  vm.definePrimitive("CENTER", (vm) => {
    const width = vm.popInt("CENTER"); const s = vm.popString("CENTER"); const pad = Math.max(0, width - s.length); vm.output(" ".repeat(Math.floor(pad / 2)) + s + " ".repeat(Math.ceil(pad / 2)));
  }, { category: "io", stackEffect: "( str width -- )", doc: "print string centered in width" });
  vm.definePrimitive("#", (vm) => {
    if (!vm.pictured) vm.pictured = { text: "" };
    const hi = vm.popInt("#");
    const lo = vm.popInt("#");
    let value = (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0);
    const base = BigInt(vm.base);
    const digit = Number(value % base);
    value /= base;
    vm.pictured.text = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"[digit] + vm.pictured.text;
    vm.push(Number(value & 0xffffffffn));
    vm.push(Number(value >> 32n));
  }, { category: "io", stackEffect: "( ud -- ud )", doc: "convert one digit of pictured number" });
  vm.definePrimitive("#S", (vm) => {
    if (!vm.pictured) vm.pictured = { text: "" };
    const hi = vm.popInt("#S");
    const lo = vm.popInt("#S");
    let value = (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0);
    const base = BigInt(vm.base);
    if (value === 0n) vm.pictured.text = "0" + vm.pictured.text;
    while (value > 0n) {
      const digit = Number(value % base);
      vm.pictured.text = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"[digit] + vm.pictured.text;
      value /= base;
    }
    vm.push(0);
    vm.push(0);
  }, { category: "io", stackEffect: "( ud -- 0 0 )", doc: "convert all digits of pictured number" });
  vm.definePrimitive("#>", (vm) => {
    vm.pop2("#>");
    const text = vm.pictured ? vm.pictured.text : "";
    vm.pictured = null;
    const addr = vm.memory.scratchAddress(512);
    vm.memory.writeString(addr, text);
    vm.push(addr);
    vm.push(text.length);
  }, { category: "io", stackEffect: "( xd -- addr u )", doc: "finish pictured numeric output" });
  return vm;
}

export function installFileWords(vm) {
  vm.definePrimitive("R/O", (vm) => {
    vm.push(0);
  }, { category: "file", stackEffect: "( -- 0 )", doc: "read-only file access mode" });
  vm.definePrimitive("W/O", (vm) => {
    vm.push(1);
  }, { category: "file", stackEffect: "( -- 1 )", doc: "write-only file access mode" });
  vm.definePrimitive("R/W", (vm) => {
    vm.push(2);
  }, { category: "file", stackEffect: "( -- 2 )", doc: "read-write file access mode" });
  vm.definePrimitive("BIN", (vm) => {
    vm.push(vm.popInt("BIN")|4);
  }, { category: "file", stackEffect: "( mode -- mode )", doc: "binary file access modifier" });
  vm.definePrimitive("CREATE-FILE", (vm) => {
    const mode = vm.popInt("CREATE-FILE"); const path = vm.popString("CREATE-FILE"); vm.files.set(path, ""); vm.push(vm.openHandle(path, mode)); vm.push(0);
  }, { category: "file", stackEffect: "( str mode -- fileid ior )", doc: "create or truncate virtual file" });
  vm.definePrimitive("OPEN-FILE", (vm) => {
    const mode = vm.popInt("OPEN-FILE"); const path = vm.popString("OPEN-FILE"); if (!vm.files.has(path)) { vm.push(0); vm.push(-69); } else { vm.push(vm.openHandle(path, mode)); vm.push(0); }
  }, { category: "file", stackEffect: "( str mode -- fileid ior )", doc: "open virtual file" });
  vm.definePrimitive("CLOSE-FILE", (vm) => {
    const id = vm.popInt("CLOSE-FILE"); vm.push(vm.fileHandles.delete(id) ? 0 : -62);
  }, { category: "file", stackEffect: "( fileid -- ior )", doc: "close virtual file" });
  vm.definePrimitive("READ-FILE", (vm) => {
    const handle = vm.handle(vm.popInt("READ-FILE"), "READ-FILE"); const u = vm.popInt("READ-FILE"); const addr = vm.popInt("READ-FILE"); const content = fileContent(vm, handle); const text = content.slice(handle.position, handle.position + Math.max(0, u)); vm.memory.writeString(addr, text); handle.position += text.length; vm.push(text.length); vm.push(0);
  }, { category: "file", stackEffect: "( addr u fileid -- u2 ior )", doc: "read bytes into memory" });
  vm.definePrimitive("WRITE-FILE", (vm) => {
    const handle = vm.handle(vm.popInt("WRITE-FILE"), "WRITE-FILE"); const u = vm.popInt("WRITE-FILE"); const addr = vm.popInt("WRITE-FILE"); const text = vm.memory.rangeToString(addr, u); const content = fileContent(vm, handle); const next = content.slice(0, handle.position) + text + content.slice(handle.position + text.length); setFileContent(vm, handle, next); handle.position += text.length; vm.push(0);
  }, { category: "file", stackEffect: "( addr u fileid -- ior )", doc: "write bytes from memory" });
  vm.definePrimitive("READ-LINE", (vm) => {
    const handle = vm.handle(vm.popInt("READ-LINE"), "READ-LINE"); const u = vm.popInt("READ-LINE"); const addr = vm.popInt("READ-LINE"); const content = fileContent(vm, handle); if (handle.position >= content.length) { vm.push(0); vm.push(0); vm.push(0); } else { const end = content.indexOf("\n", handle.position); const stop = end === -1 ? content.length : end; const text = content.slice(handle.position, stop).slice(0, Math.max(0, u)); vm.memory.writeString(addr, text); handle.position = end === -1 ? content.length : end + 1; vm.push(text.length); vm.push(-1); vm.push(0); }
  }, { category: "file", stackEffect: "( addr u fileid -- u2 flag ior )", doc: "read one line into memory" });
  vm.definePrimitive("WRITE-LINE", (vm) => {
    const handle = vm.handle(vm.popInt("WRITE-LINE"), "WRITE-LINE"); const u = vm.popInt("WRITE-LINE"); const addr = vm.popInt("WRITE-LINE"); const text = vm.memory.rangeToString(addr, u) + "\n"; const content = fileContent(vm, handle); setFileContent(vm, handle, content.slice(0, handle.position) + text + content.slice(handle.position + text.length)); handle.position += text.length; vm.push(0);
  }, { category: "file", stackEffect: "( addr u fileid -- ior )", doc: "write line from memory" });
  vm.definePrimitive("WRITE-STR-FILE", (vm) => {
    const handle = vm.handle(vm.popInt("WRITE-STR-FILE"), "WRITE-STR-FILE"); const text = vm.popString("WRITE-STR-FILE"); const content = fileContent(vm, handle); setFileContent(vm, handle, content.slice(0, handle.position) + text + content.slice(handle.position + text.length)); handle.position += text.length; vm.push(0);
  }, { category: "file", stackEffect: "( str fileid -- ior )", doc: "write string to virtual file" });
  vm.definePrimitive("READ-STR-FILE", (vm) => {
    const handle = vm.handle(vm.popInt("READ-STR-FILE"), "READ-STR-FILE"); const content = fileContent(vm, handle); vm.push(content.slice(handle.position)); handle.position = content.length; vm.push(0);
  }, { category: "file", stackEffect: "( fileid -- str ior )", doc: "read rest of virtual file as string" });
  vm.definePrimitive("FILE-POSITION", (vm) => {
    const handle = vm.handle(vm.popInt("FILE-POSITION"), "FILE-POSITION"); vm.push(handle.position); vm.push(0); vm.push(0);
  }, { category: "file", stackEffect: "( fileid -- ud ior )", doc: "current file position" });
  vm.definePrimitive("REPOSITION-FILE", (vm) => {
    const handle = vm.handle(vm.popInt("REPOSITION-FILE"), "REPOSITION-FILE"); const hi = vm.popInt("REPOSITION-FILE"); const lo = vm.popInt("REPOSITION-FILE"); handle.position = Math.max(0, lo + hi * 4294967296); vm.push(0);
  }, { category: "file", stackEffect: "( ud fileid -- ior )", doc: "set file position" });
  vm.definePrimitive("FILE-SIZE", (vm) => {
    const handle = vm.handle(vm.popInt("FILE-SIZE"), "FILE-SIZE"); vm.push(fileContent(vm, handle).length); vm.push(0); vm.push(0);
  }, { category: "file", stackEffect: "( fileid -- ud ior )", doc: "size of virtual file" });
  vm.definePrimitive("RESIZE-FILE", (vm) => {
    const handle = vm.handle(vm.popInt("RESIZE-FILE"), "RESIZE-FILE"); const hi = vm.popInt("RESIZE-FILE"); const lo = vm.popInt("RESIZE-FILE"); const size = Math.max(0, lo + hi * 4294967296); const content = fileContent(vm, handle); setFileContent(vm, handle, content.length >= size ? content.slice(0, size) : content + "\0".repeat(size - content.length)); vm.push(0);
  }, { category: "file", stackEffect: "( ud fileid -- ior )", doc: "resize virtual file" });
  vm.definePrimitive("DELETE-FILE", (vm) => {
    vm.push(vm.files.delete(vm.popString("DELETE-FILE")) ? 0 : -64);
  }, { category: "file", stackEffect: "( str -- ior )", doc: "delete virtual file" });
  vm.definePrimitive("RENAME-FILE", (vm) => {
    const to = vm.popString("RENAME-FILE"); const from = vm.popString("RENAME-FILE"); if (!vm.files.has(from)) vm.push(-72); else { vm.files.set(to, vm.files.get(from)); vm.files.delete(from); vm.push(0); }
  }, { category: "file", stackEffect: "( str1 str2 -- ior )", doc: "rename virtual file" });
  vm.definePrimitive("FLUSH-FILE", (vm) => {
    vm.handle(vm.popInt("FLUSH-FILE"), "FLUSH-FILE"); vm.push(0);
  }, { category: "file", stackEffect: "( fileid -- ior )", doc: "flush virtual file" });
  vm.definePrimitive("FILE-EXISTS?", (vm) => {
    vm.pushFlag(vm.files.has(vm.popString("FILE-EXISTS?")));
  }, { category: "file", stackEffect: "( str -- flag )", doc: "virtual file exists" });
  vm.definePrimitive("FILE-STATUS", (vm) => {
    const path = vm.popString("FILE-STATUS"); if (vm.files.has(path)) { vm.push(vm.files.get(path).length); vm.push(0); } else { vm.push(0); vm.push(-67); }
  }, { category: "file", stackEffect: "( str -- x ior )", doc: "status of virtual file" });
  vm.definePrimitive("INCLUDED", (vm) => {
    vm.evaluateFile(vm.popString("INCLUDED"));
  }, { category: "file", stackEffect: "( str -- )", doc: "interpret virtual file" });
  vm.definePrimitive("SLURP-FILE", (vm) => {
    const path = vm.popString("SLURP-FILE"); const content = vm.getFile(path); if (content === null) throw new PawForthError(THROW_CODES.NON_EXISTENT_FILE, `no such file ${path}`); vm.push(content);
  }, { category: "file", stackEffect: "( str -- str )", doc: "read whole virtual file as string" });
  vm.definePrimitive("SPIT-FILE", (vm) => {
    const path = vm.popString("SPIT-FILE"); const text = vm.popString("SPIT-FILE"); vm.setFile(path, text);
  }, { category: "file", stackEffect: "( str path -- )", doc: "write string to virtual file" });
  vm.definePrimitive("APPEND-FILE", (vm) => {
    const path = vm.popString("APPEND-FILE"); const text = vm.popString("APPEND-FILE"); vm.setFile(path, (vm.getFile(path) ?? "") + text);
  }, { category: "file", stackEffect: "( str path -- )", doc: "append string to virtual file" });
  vm.definePrimitive("LIST-FILES", (vm) => {
    for (const path of vm.listFiles()) vm.outputLine(path);
  }, { category: "file", stackEffect: "( -- )", doc: "print virtual file names" });
  return vm;
}
