import test from "node:test";
import assert from "node:assert/strict";
import {
  createPawForth,
  createRepl,
  runForth,
  formatForth,
  lintForth,
  PawForthError,
  THROW_CODES,
  VERSION,
} from "../src/compiler13/index.mjs";

function fresh(options) {
  return createPawForth(options);
}
function stackOf(source, options) {
  const vm = fresh(options);
  vm.run(source);
  return [...vm.dataStack];
}
function outputOf(source, options) {
  const vm = fresh(options);
  return vm.run(source).output;
}

test("api surface and dictionary size", () => {
  assert.equal(VERSION, "1.0.0");
  const vm = fresh();
  assert.ok(vm.dictionary.words().length > 500);
  assert.equal(vm.lookup("DUP").category, "stack");
  assert.ok(vm.lookup("FACTORIAL"));
  assert.ok(vm.dictionary.search("factorial").length >= 1);
  const result = runForth("2 3 + .");
  assert.equal(result.output, "5 ");
  assert.deepEqual(result.stack, []);
});

test("stack and arithmetic words", () => {
  assert.deepEqual(stackOf("1 2 SWAP"), [2, 1]);
  assert.deepEqual(stackOf("1 2 3 ROT"), [2, 3, 1]);
  assert.deepEqual(stackOf("1 2 OVER"), [1, 2, 1]);
  assert.deepEqual(stackOf("5 DUP *"), [25]);
  assert.deepEqual(stackOf("10 3 / 10 3 MOD"), [3, 1]);
  assert.deepEqual(stackOf("10 3 /MOD"), [1, 3]);
  assert.deepEqual(stackOf("-7 2 / -7 2 MOD"), [-3, -1]);
  assert.deepEqual(stackOf("6 7 * 100 7 -"), [42, 93]);
  assert.deepEqual(stackOf("3 4 MAX 3 4 MIN"), [4, 3]);
  assert.deepEqual(stackOf("5 NEGATE ABS"), [5]);
  assert.deepEqual(stackOf("1 2 3 2 PICK"), [1, 2, 3, 1]);
  assert.deepEqual(stackOf("1 2 3 2 ROLL"), [2, 3, 1]);
  assert.deepEqual(stackOf("12 10 AND 12 10 OR 12 10 XOR"), [8, 14, 6]);
  assert.deepEqual(stackOf("1 4 LSHIFT 256 4 RSHIFT"), [16, 16]);
  assert.deepEqual(stackOf("3 5 < 3 5 > 5 5 = 5 6 <>"), [-1, 0, -1, -1]);
  assert.deepEqual(stackOf("TRUE FALSE"), [-1, 0]);
  assert.deepEqual(stackOf("1 2 3 DEPTH"), [1, 2, 3, 3]);
});

test("number literals and bases", () => {
  assert.deepEqual(stackOf("$FF %1010 #42 0x10 'A'"), [255, 10, 42, 16, 65]);
  assert.equal(outputOf("HEX FF . DECIMAL 255 ."), "FF 255 ");
  assert.equal(outputOf("255 .HEX 10 .BIN"), "FF 1010 ");
  assert.deepEqual(stackOf("HEX #42 DECIMAL"), [42]);
});

test("colon definitions, recursion and redefinition", () => {
  assert.equal(outputOf(": SQ DUP * ; 7 SQ ."), "49 ");
  assert.deepEqual(stackOf(": FACT DUP 1 > IF DUP 1- FACT * ELSE DROP 1 THEN ; 6 FACT"), [720]);
  assert.deepEqual(stackOf(": FACT2 DUP 1 > IF DUP 1- RECURSE * ELSE DROP 1 THEN ; 5 FACT2"), [120]);
  assert.deepEqual(stackOf(": GREET 1 ; : GREET 2 ; GREET"), [2]);
  assert.deepEqual(stackOf(":NONAME DUP * ; 9 SWAP EXECUTE"), [81]);
  assert.deepEqual(stackOf("[: DUP * ;] 6 SWAP EXECUTE"), [36]);
});

test("compile mode, literals, tick, char and postpone", () => {
  assert.deepEqual(stackOf(": TEN [ 3 4 + ] LITERAL ; TEN"), [7]);
  assert.deepEqual(stackOf("CHAR A"), [65]);
  assert.deepEqual(stackOf(": CH [CHAR] Z ; CH"), [90]);
  assert.deepEqual(stackOf("5 ' DUP EXECUTE"), [5, 5]);
  assert.deepEqual(stackOf(": GET-DUP ['] DUP ; 5 GET-DUP EXECUTE"), [5, 5]);
  assert.equal(
    outputOf(": MAKE-DUP POSTPONE DUP ; IMMEDIATE : USE-DUP MAKE-DUP + ; 21 USE-DUP ."),
    "42 ",
  );
  assert.equal(
    outputOf(': HELLO-IMM ." hi " ; IMMEDIATE : TEST HELLO-IMM 42 ; TEST .'),
    "hi 42 ",
  );
});

test("structured control flow", () => {
  assert.equal(outputOf(": TEN 10 0 DO I . LOOP ; TEN"), "0 1 2 3 4 5 6 7 8 9 ");
  assert.equal(outputOf(": CD BEGIN DUP . 1- DUP 0< UNTIL DROP ; 3 CD"), "3 2 1 0 ");
  assert.equal(outputOf(": W BEGIN DUP 0> WHILE DUP . 1- REPEAT DROP ; 3 W"), "3 2 1 ");
  assert.equal(
    outputOf(": C3 0 BEGIN DUP . 1+ DUP 3 = IF DROP EXIT THEN AGAIN ; C3"),
    "0 1 2 ",
  );
  assert.equal(outputOf(": DOWN 0 10 DO I . -3 +LOOP ; DOWN"), "10 7 4 1 ");
  assert.equal(outputOf(': MAYBE 5 5 ?DO I . LOOP ." done" ; MAYBE'), "done");
  assert.equal(outputOf(": FIND5 10 0 DO I 5 = IF I . LEAVE THEN LOOP ; FIND5"), "5 ");
  assert.equal(
    outputOf(": GRID 3 0 DO 3 0 DO J . I . LOOP LOOP ; GRID"),
    "0 0 0 1 0 2 1 0 1 1 1 2 2 0 2 1 2 2 ",
  );
  assert.equal(outputOf("7 DAY-NAME TYPE"), "Sunday");
  assert.equal(outputOf("99 DAY-NAME TYPE"), "?");
  assert.deepEqual(stackOf("[DEFINED] DUP [IF] 111 [ELSE] 222 [THEN]"), [111]);
  assert.deepEqual(stackOf("[UNDEFINED] DUP [IF] 111 [ELSE] 222 [THEN]"), [222]);
});

test("locals", () => {
  assert.deepEqual(stackOf(": ADD2 { a b } a b + ; 30 12 ADD2"), [42]);
  assert.deepEqual(stackOf(": ADD-TO { a b } a b + TO a a ; 3 4 ADD-TO"), [7]);
  assert.deepEqual(stackOf(": HYP2 { a b } a SQUARE b SQUARE + ; 3 4 HYP2"), [25]);
});

test("variables constants values arrays buffers", () => {
  assert.deepEqual(stackOf("VARIABLE X 42 X ! X @"), [42]);
  assert.deepEqual(stackOf("VARIABLE X 5 X ! 3 X +! X @"), [8]);
  assert.deepEqual(stackOf("99 CONSTANT NINETY-NINE NINETY-NINE"), [99]);
  assert.deepEqual(stackOf("1 2 2CONSTANT PAIR PAIR"), [1, 2]);
  assert.deepEqual(stackOf("10 VALUE V 20 TO V V"), [20]);
  assert.deepEqual(stackOf("10 VALUE V : SETV 99 TO V ; SETV V"), [99]);
  assert.deepEqual(stackOf("3 4 2VALUE VP 5 6 TO VP VP"), [5, 6]);
  assert.deepEqual(stackOf("10 ARRAY A 77 3 A A! 3 A A@"), [77]);
  assert.deepEqual(stackOf("16 BUFFER: BUF 65 BUF C! BUF C@"), [65]);
  assert.deepEqual(stackOf("CREATE CELL1 123 , CELL1 @"), [123]);
});

test("create does>, defer, marker, forget, synonym, vocabulary", () => {
  assert.deepEqual(stackOf("42 KONST ANSWER ANSWER"), [42]);
  assert.deepEqual(stackOf("5 ARRAY-OF TBL 77 2 TBL ! 2 TBL @"), [77]);
  assert.deepEqual(stackOf("COUNTER-OF CNT CNT CNT CNT"), [1, 2, 3]);
  assert.deepEqual(stackOf("DEFER ACT : ONE 1 ; ' ONE IS ACT ACT ACTION-OF ACT EXECUTE"), [1, 1]);
  assert.deepEqual(stackOf("SYNONYM PLUS + 2 3 PLUS"), [5]);
  const vm = fresh();
  vm.run("MARKER M : FOO 1 ;");
  assert.deepEqual(vm.run("FOO").stack, [1]);
  vm.run("DROP M");
  assert.throws(() => vm.run("FOO"), (e) => e.code === THROW_CODES.UNDEFINED_WORD);
  const vm2 = fresh();
  vm2.run(": BAR 2 ; FORGET BAR");
  assert.throws(() => vm2.run("BAR"), (e) => e.code === THROW_CODES.UNDEFINED_WORD);
  const vm3 = fresh();
  vm3.run("VOCABULARY PAW PAW DEFINITIONS : MEOW 42 ; FORTH");
  assert.throws(() => vm3.run("MEOW"), (e) => e.code === THROW_CODES.UNDEFINED_WORD);
  assert.deepEqual(vm3.run("PAW MEOW").stack, [42]);
});

test("strings", () => {
  assert.equal(outputOf('S" hello" TYPE'), "hello");
  assert.equal(outputOf('." hello world"'), "hello world");
  assert.deepEqual(stackOf('S" abc" S" def" STR+'), ["abcdef"]);
  assert.deepEqual(stackOf('S" hello" LENGTH'), [5]);
  assert.deepEqual(stackOf('S" Hello" UPPER'), ["HELLO"]);
  assert.deepEqual(stackOf('S" hello" S" ell" SEARCH'), ["ello", -1]);
  assert.deepEqual(stackOf('S" abc" S" abd" COMPARE'), [-1]);
  assert.equal(outputOf('C" hi" COUNT TYPE'), "hi");
  assert.equal(outputOf('CREATE MSG S" hi" STRING, MSG COUNT TYPE'), "hi");
  assert.deepEqual(stackOf('S\\" a\\nb" LENGTH'), [3]);
  assert.deepEqual(stackOf("65 CHAR>STR"), ["A"]);
  assert.deepEqual(stackOf('S" 42" STR>NUM'), [42, -1]);
  assert.deepEqual(stackOf('S" racecar" PALINDROME-STR?'), [-1]);
  assert.deepEqual(stackOf('S" banana" COUNT-VOWELS'), [3]);
});

test("floating point stack", () => {
  const vm = fresh();
  vm.run("1.5 2.25 F+");
  assert.deepEqual(vm.floatStack, [3.75]);
  assert.deepEqual(stackOf("1.5 2.25 F+ F>S"), [3]);
  assert.equal(outputOf("3.5 2.0 F+ F."), "5.5 ");
  assert.ok(outputOf("PI F.").startsWith("3.141593"));
  assert.deepEqual(stackOf("2.0 FSQRT F>S"), [1]);
  assert.deepEqual(stackOf("9.0 FSQRT F>S"), [3]);
  assert.deepEqual(stackOf("1.0 2.0 F<"), [-1]);
  assert.equal(outputOf("2.5 FCONSTANT TWO-HALF TWO-HALF F."), "2.5 ");
  assert.equal(outputOf("FVARIABLE FV 1.25 FV F! FV F@ F."), "1.25 ");
  assert.deepEqual(stackOf("5 S>F F>S"), [5]);
  assert.deepEqual(stackOf("3.0 4.0 FHYPOT F>S"), [5]);
  assert.deepEqual(stackOf("100.0 CELSIUS>FAHRENHEIT F>S"), [212]);
  assert.deepEqual(stackOf("FDEPTH 1.0 FDEPTH"), [0, 1]);
});

test("exceptions catch throw abort", () => {
  assert.deepEqual(stackOf(": BOOM 1 0 / ; ' BOOM CATCH"), [-10]);
  assert.deepEqual(stackOf(": OK 42 ; ' OK CATCH"), [42, 0]);
  assert.deepEqual(stackOf(": T 123 THROW ; ' T CATCH"), [123]);
  assert.deepEqual(stackOf("0 THROW 7"), [7]);
  assert.deepEqual(stackOf("10 2 TRY-DIV"), [5, -1]);
  assert.deepEqual(stackOf("1 0 TRY-DIV"), [0, -10]);
  const vm = fresh();
  assert.throws(
    () => vm.run(': CHECK DUP 0< ABORT" negative" ; -1 CHECK'),
    (e) => e instanceof PawForthError && e.code === -2 && e.message === "negative",
  );
  assert.deepEqual(vm.dataStack, []);
});

test("virtual files", () => {
  const vm = fresh();
  vm.run('S" hello file" S" a.txt" SPIT-FILE');
  assert.equal(vm.getFile("a.txt"), "hello file");
  assert.deepEqual(vm.run('S" a.txt" SLURP-FILE').stack, ["hello file"]);
  vm.run("DROP");
  const vm2 = fresh();
  vm2.setFile("lib.fth", ": DOUBLE-IT DUP + ;");
  assert.deepEqual(vm2.run("INCLUDE lib.fth 21 DOUBLE-IT").stack, [42]);
  assert.deepEqual(vm2.run('S" lib.fth" INCLUDED 10 DOUBLE-IT').stack, [42, 20]);
  const vm3 = fresh();
  const out = vm3.run(
    'VARIABLE FH S" f.txt" W/O CREATE-FILE DROP FH ! '
      + 'S" abc" FH @ WRITE-STR-FILE . FH @ CLOSE-FILE . S" f.txt" SLURP-FILE TYPE',
  ).output;
  assert.equal(out, "0 0 abc");
  assert.deepEqual(stackOf('S" missing.txt" R/O OPEN-FILE'), [0, -69]);
  assert.deepEqual(stackOf('S" x.txt" FILE-EXISTS?'), [0]);
});

test("memory, pictured output, input and misc io", () => {
  assert.deepEqual(stackOf("10 ALLOCATE DROP 42 OVER ! @"), [42]);
  assert.equal(outputOf(": PIC 255 S>D <# #S #> TYPE ; HEX PIC DECIMAL"), "FF");
  assert.equal(
    outputOf(": PICN DUP >R ABS S>D <# #S R> SIGN #> TYPE ; -42 PICN"),
    "-42",
  );
  assert.equal(outputOf("1 2 .S"), "<2> 1 2 ");
  const vm = fresh();
  vm.setInput("Az");
  assert.deepEqual(vm.run("KEY KEY").stack, [65, 122]);
  const vm2 = fresh();
  vm2.setInput("hello\n");
  const result = vm2.run("PAD DUP 20 ACCEPT");
  assert.equal(result.stack[1], 5);
  assert.equal(vm2.memory.rangeToString(result.stack[0], 5), "hello");
  assert.deepEqual(stackOf('S" PAW-FORTH" ENVIRONMENT?'), [-1, -1]);
  assert.equal(stackOf("TIME&DATE").length, 6);
  assert.deepEqual(stackOf("42 RANDOMIZE 100 RANDOM 42 RANDOMIZE 100 RANDOM ="), [-1]);
  assert.ok(outputOf("WORDS").includes("FACTORIAL"));
  assert.ok(outputOf("SEE SQUARE").includes("DUP"));
});

test("return stack and evaluate", () => {
  assert.deepEqual(stackOf(": ROTR >R SWAP R> ; 1 2 3 ROTR"), [2, 1, 3]);
  assert.deepEqual(stackOf('S" 2 3 +" EVALUATE'), [5]);
  assert.deepEqual(stackOf(": INNER 10 ; : OUTER INNER 5 + ; OUTER"), [15]);
});

test("standard library", () => {
  assert.deepEqual(stackOf("5 FACTORIAL 10 FIB 12 18 GCD 4 6 LCM"), [120, 55, 6, 12]);
  assert.deepEqual(stackOf("97 PRIME? 91 PRIME? 28 PERFECT?"), [-1, 0, -1]);
  assert.deepEqual(stackOf("2024 LEAP-YEAR? 1900 LEAP-YEAR?"), [-1, 0]);
  assert.deepEqual(stackOf("123 SUM-DIGITS 123 REVERSE-NUM 121 PALINDROME-NUM?"), [6, 321, -1]);
  assert.deepEqual(stackOf("27 COLLATZ-STEPS"), [111]);
  assert.ok(outputOf("5 FIZZBUZZ").includes("Fizz"));
  assert.ok(outputOf("5 FIZZBUZZ").includes("Buzz"));
  assert.equal(outputOf("S\" Osaka\" GREET"), "Hello, Osaka!\n");
  const vm = fresh();
  vm.run("5 ARRAY A 5 A 0 A! 4 A 1 A! 3 A 2 A! 2 A 3 A! 1 A 4 A! A 5 BUBBLE-SORT");
  assert.deepEqual(vm.run("A 0 A@ A 4 A@ A 5 ARRAY-SUM").stack, [1, 5, 15]);
  assert.deepEqual(stackOf("BUMP BUMP BUMP"), [1, 2, 3]);
  assert.equal(outputOf("GREETER"), "hello\n");
});

test("decompiler and disassembler", () => {
  const vm = fresh();
  vm.run(": ABSX DUP 0< IF NEGATE ELSE 1+ THEN ;");
  const source = vm.decompile("ABSX");
  assert.ok(source.includes(": ABSX"));
  assert.ok(source.includes("IF"));
  assert.ok(source.includes("ELSE"));
  assert.ok(source.includes("THEN"));
  vm.run(": TEN 10 0 DO I . LOOP ;");
  const ten = vm.decompile("TEN");
  assert.ok(ten.includes("DO"));
  assert.ok(ten.includes("LOOP"));
  vm.run(": CD BEGIN DUP . 1- DUP 0< UNTIL DROP ;");
  const cd = vm.decompile("CD");
  assert.ok(cd.includes("BEGIN"));
  assert.ok(cd.includes("UNTIL"));
  const day = vm.decompile("DAY-NAME");
  assert.ok(day.includes("CASE"));
  assert.ok(day.includes("OF"));
  assert.equal(day.match(/ENDCASE/g).length, 1);
  const rows = vm.disassemble("TEN");
  assert.ok(rows.some((row) => row.op === "do"));
  assert.ok(vm.disassembleText("TEN").includes("DO"));
  assert.equal(vm.wordInfo("DUP").category, "stack");
});

test("formatter and linter", () => {
  const formatted = formatForth(": sq dup * ;");
  assert.ok(formatted.includes(": SQ"));
  assert.ok(formatted.includes("DUP *"));
  const loop = formatForth(": ten 10 0 do i . loop ;");
  assert.ok(loop.includes("DO"));
  assert.ok(loop.includes("LOOP"));
  assert.deepEqual(lintForth(": SQ DUP * ;"), []);
  assert.ok(lintForth(": BAD IF ;").length > 0);
  assert.ok(lintForth(": BAD DO ;").length > 0);
});

test("repl multiline, commands and errors", () => {
  const repl = createRepl();
  assert.ok(repl.banner().includes("PawForth"));
  const first = repl.feed(": SQ");
  assert.equal(first.complete, false);
  const second = repl.feed("DUP * ;");
  assert.equal(second.complete, true);
  assert.equal(repl.feed("6 SQ .").output, "36 ");
  assert.ok(repl.feed(".stack").output.includes("<0>"));
  assert.ok(repl.feed(".help").output.includes(".words"));
  const bad = repl.feed("NOSUCHWORD");
  assert.ok(bad.error instanceof PawForthError);
  assert.ok(bad.output.includes("undefined word"));
  const bye = repl.feed(".bye");
  assert.equal(bye.done, true);
});

test("errors carry throw codes", () => {
  const vm = fresh();
  assert.throws(() => vm.run("DROP"), (e) => e.code === THROW_CODES.STACK_UNDERFLOW);
  assert.throws(() => vm.run("NOSUCHWORD"), (e) => e.code === THROW_CODES.UNDEFINED_WORD);
  assert.throws(() => fresh().run("1 0 /"), (e) => e.code === THROW_CODES.DIVISION_BY_ZERO);
  assert.throws(() => fresh().run("IF"), (e) => e.code === THROW_CODES.INTERPRETING_COMPILE_ONLY);
  assert.throws(
    () => fresh().run(": BAD IF ;"),
    (e) => e.code === THROW_CODES.CONTROL_STRUCTURE_MISMATCH,
  );
  assert.throws(
    () => fresh({ maxSteps: 1000 }).run(": FOREVER BEGIN AGAIN ; FOREVER"),
    (e) => e.code === THROW_CODES.USER_INTERRUPT,
  );
});
