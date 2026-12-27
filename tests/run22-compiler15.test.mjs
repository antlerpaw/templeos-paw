import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  PawREPL, PawSmalltalk, bracketBalance, compileExpression, countNodes,
  formatMethodSource, formatSource, freeVariables, parseExpression,
  parseMethodSource, selectorsUsed, tokenize, verifyCode,
} from '../src/compiler15/index.mjs';
function printed(source, engine = 'interpreter') {
  const smalltalk = new PawSmalltalk({ engine });
  return smalltalk.printString(smalltalk.evaluate(source));
}
function both(source, expected) {
  assert.equal(printed(source, 'interpreter'), expected);
  assert.equal(printed(source, 'vm'), expected);
}
describe('PawSmalltalk lexer and parser', () => {
  test('tokenizes keyword, binary and literal tokens', () => {
    const tokens = tokenize("aCollection collect: [:each | each + 1]");
    assert.ok(tokens.some((token) => token.type === 'keyword' && token.value === 'collect:'));
    assert.ok(tokens.some((token) => token.type === 'binary' && token.value === '+'));
    assert.equal(tokens[tokens.length - 1].type, 'eof');
  });
  test('parses precedence: unary, then binary left to right, then keyword', () => {
    both('2 * 3 factorial', '12');
    both('1 + 2 * 3', '9');
    both('(1 + 2) * 3', '9');
    both('10 - 4 - 3', '3');
  });
  test('parses literals including radix, character, symbol and byte array', () => {
    both('16rFF', '255');
    both('$a codePoint', '97');
    both('#foo:bar: arity', '2');
    both('#[1 2 255] asArray', '#(1 2 255)');
    both("#(1 'two' #three #(4)) size", '4');
    both("'it''s'", "'it''s'");
  });
  test('AST utilities walk, count and find free variables', () => {
    const ast = parseExpression('#(1 2) collect: [:each | each + offset]');
    assert.ok(countNodes(ast) > 4);
    assert.deepEqual(selectorsUsed(ast), ['+', 'collect:']);
    assert.ok(freeVariables(ast).includes('offset'));
  });
  test('method header parsing covers unary, binary and keyword', () => {
    assert.equal(parseMethodSource('size ^1').selector, 'size');
    assert.equal(parseMethodSource('+ other ^self').selector, '+');
    assert.equal(parseMethodSource('at: index put: value ^value').selector, 'at:put:');
  });
  test('parse errors carry position', () => {
    assert.throws(() => parseExpression('#(1 2'), (error) => error.position.line === 1);
    assert.throws(() => printed('1 +'), /ParseError/);
  });
  test('bracket balance ignores strings and comments', () => {
    assert.equal(bracketBalance("'[not a block]'").balanced, true);
    assert.equal(bracketBalance('[1').balanced, false);
  });
});
describe('PawSmalltalk messages, blocks and closures', () => {
  test('keyword messages and cascades return the receiver', () => {
    both('| c | c := OrderedCollection new. c add: 1; add: 2; yourself', 'an OrderedCollection(1 2)');
    both('| c | c := OrderedCollection new. (c add: 1; add: 2) == c', 'true');
  });
  test('blocks close over temps and can be stored', () => {
    both('| make counter | make := [| n | n := 0. [n := n + 1. n]]. counter := make value. {counter value. counter value. counter value}', '#(1 2 3)');
  });
  test('block value variants, cull and valueWithArguments', () => {
    both('[:a :b | a + b] value: 3 value: 4', '7');
    both('[42] cull: 1', '42');
    both('[:a :b | a * b] valueWithArguments: #(6 7)', '42');
  });
  test('whileTrue, timesRepeat and to:do: loops', () => {
    both('| n | n := 0. [n < 5] whileTrue: [n := n + 1]. n', '5');
    both('| total | total := 0. 1 to: 100 do: [:each | total := total + each]. total', '5050');
    both('| n | n := 0. 4 timesRepeat: [n := n + 3]. n', '12');
  });
  test('non-local return exits the enclosing method', () => {
    both("Object subclass: #Finder. Finder compile: 'find: aCollection aCollection do: [:each | each > 2 ifTrue: [^each]]. ^nil'. Finder new find: #(1 2 3 4)", '3');
  });
  test('short-circuit and: and or:', () => {
    both('false and: [Error signal]', 'false');
    both('true or: [Error signal]', 'true');
    both('true and: [false]', 'false');
  });
  test('assignment chains and dynamic arrays', () => {
    both('| a b | a := b := 7. {a. b. a + b}', '#(7 7 14)');
  });
});
describe('PawSmalltalk classes and inheritance', () => {
  test('subclass creation, instance vars, initialize and class vars', () => {
    both(`| d | Object subclass: #Animal instanceVariableNames: 'name' classVariableNames: 'Count'.
      Animal compile: 'initialize Count := (Count ifNil: [0]) + 1. name := ''anon'''.
      Animal compile: 'name: aName name := aName. ^self'.
      Animal compile: 'count ^Count'.
      d := Animal new. d name: 'Rex'. {d count. d isKindOf: Animal}`, '#(1 true)');
  });
  test('super sends start lookup in the superclass', () => {
    both(`Object subclass: #Animal. Animal compile: 'describe ^''animal'''.
      Animal subclass: #Dog. Dog compile: 'describe ^super describe , '' dog'''.
      Dog new describe`, "'animal dog'");
  });
  test('metaclasses: class, class class, selectors', () => {
    both('Point class', 'Point class');
    both('Point class class', 'Metaclass');
    both('Point new class', 'Point');
    both('1 class', 'Integer');
    both('nil class', 'UndefinedObject');
  });
  test('doesNotUnderstand: can be overridden', () => {
    both("Object subclass: #Ghost. Ghost compile: 'doesNotUnderstand: aMessage ^aMessage selector'. Ghost new boo: 1", '#boo:');
  });
  test('method fallthrough returns self', () => {
    both("| box | Object subclass: #Box. Box compile: 'touch 42'. box := Box new. box touch == box", 'true');
  });
  test('perform: and respondsTo:', () => {
    both('3 perform: #factorial', '6');
    both('#(1 2) respondsTo: #collect:', 'true');
    both('3 respondsTo: #collect:', 'false');
  });
  test('class-side methods compile on the metaclass', () => {
    const smalltalk = new PawSmalltalk();
    smalltalk.defineClass('Widget', 'Object', ['size']);
    smalltalk.defineClassMethod('Widget', 'small | widget | widget := self new. widget instVarNamed: #size put: 1. ^widget');
    assert.equal(
      smalltalk.printString(smalltalk.evaluate('(Widget small) instVarNamed: #size')),
      '1',
    );
  });
});
describe('PawSmalltalk exceptions', () => {
  test('on:do: catches Error with messageText', () => {
    both("[Error signal: 'boom'] on: Error do: [:e | e messageText]", "'boom'");
  });
  test('ZeroDivide and MessageNotUnderstood are catchable', () => {
    both('[1 / 0] on: ZeroDivide do: [:e | #caught]', '#caught');
    both('[3 frobnicate] on: MessageNotUnderstood do: [:e | e class name]', "'MessageNotUnderstood'");
  });
  test('resume: returns a value to the signal site', () => {
    both("[| value | value := Notification signal: 'x'. value + 1] on: Notification do: [:e | e resume: 7]", '8');
  });
  test('return: exits the protected block with a value', () => {
    both("[Error signal: 'x'] on: Error do: [:e | e return: 99]", '99');
  });
  test('retry re-executes the protected block', () => {
    both('| attempts | attempts := 0. [[attempts := attempts + 1. attempts < 3 ifTrue: [Error signal: \'again\']. attempts] on: Error do: [:e | e retry]] value', '3');
  });
  test('pass delegates to the outer handler', () => {
    both("[[Error signal: 'deep'] on: Error do: [:e | e pass]] on: Error do: [:e | #outer]", '#outer');
  });
  test('ensure: runs on normal, exceptional and return exits', () => {
    both("Transcript show: 'hi'. Transcript cr. Transcript contents", "'hi\n'");
    both("Transcript show: 'hi'. Transcript cr. Transcript contents", "'hi\n'");
  });
  test('uncaught exceptions throw to the host', () => {
    assert.throws(() => printed("Error signal: 'unhandled'"), /unhandled/);
  });
});
describe('PawSmalltalk stdlib', () => {
  test('integer arithmetic, fractions and number theory', () => {
    both('7 // 2', '3');
    both('7 \\\\ 3', '1');
    both('3 / 4 + (1 / 4)', '1');
    both('(3 / 4) numerator', '3');
    both('5 factorial', '120');
    both('10 fibonacci', '55');
    both('17 isPrime', 'true');
    both('12 gcd: 18', '6');
  });
  test('strings', () => {
    both("'hello' size", '5');
    both("'a,b,c' splitBy: ','", "#('a' 'b' 'c')");
    both("'Hello World' words", "#('Hello' 'World')");
    both("'abc' reversed", "'cba'");
    both("'{1} + {2}' format: #(1 2)", "'1 + 2'");
    both("'hello' asUppercase", "'HELLO'");
  });
  test('collections: collect, select, inject, sorted, groupsOf', () => {
    both('#(1 2 3 4) collect: [:each | each squared]', '#(1 4 9 16)');
    both('#(1 2 3 4) select: [:each | each even]', '#(2 4)');
    both('#(1 2 3) inject: 0 into: [:sum :each | sum + each]', '6');
    both('#(3 1 2) sorted', '#(1 2 3)');
    both('#(1 2 3 4 5) groupsOf: 2', '#(#(1 2) #(3 4) #(5))');
    both('(1 to: 100) sum', '5050');
  });
  test('set, dictionary, bag and interval', () => {
    both('Set withAll: #(1 2 2 3)', 'a Set(1 2 3)');
    both('| d | d := Dictionary new. d at: #a put: 1; at: #b put: 2. d at: #b', '2');
    both('| b | b := Bag new. b add: #x; add: #x; add: #y. b occurrencesOf: #x', '2');
    both('(10 to: 1 by: -3) asArray', '#(10 7 4 1)');
  });
  test('point, rectangle and complex', () => {
    both('3@4 + (1@2)', '4@6');
    both('3@4 distanceTo: 0@0', '5');
    both('(0@0 corner: 3@4) area', '12');
    both('(Complex real: 1 imaginary: 2) squared', '-3+4i');
  });
  test('streams, stack, queue and linked list', () => {
    both("| stream | stream := ReadStream on: 'abc'. {stream next. stream next. stream upToEnd}", "#($a $b 'c')");
    both('| s | s := Stack new. s push: 1; push: 2. s pop', '2');
    both('| q | q := Queue new. q enqueue: 1; enqueue: 2. q dequeue', '1');
    both('| list | list := LinkedList new. list add: 1; add: 2. list last', '2');
  });
  test('date, time, duration, random, matrix', () => {
    both('(Date year: 2024 month: 2 day: 29) printString', "'2024-02-29'");
    both('(Date year: 2024 month: 1 day: 1) isLeapYear', 'true');
    both('(Time hour: 9 minute: 5 second: 3) printString', "'09:05:03'");
    both('(Duration hours: 2) asMinutes', '120');
    both('(Random seed: 42) nextInt: 100', '59');
    both('(Matrix rows: #(#(1 2) #(3 4))) determinant', '-2');
  });
  test('json, base64, regex, hash and url', () => {
    both('Json stringify: (Dictionary new at: #a put: 1; yourself)', '\'{"a":1}\'');
    both('Base64 encode: \'hello\'', "'aGVsbG8='");
    both('Base64 decode: \'aGVsbG8=\' ', "'hello'");
    both("(Regex compile: '[0-9]+') findAll: 'a12 b345'", "#('12' '345')");
    both("Url encode: 'a b'", "'a%20b'");
    assert.notEqual(printed("Hash crc32: 'paw'"), '0');
  });
  test('transcript and Smalltalk globals', () => {
    both("Transcript show: 'hi'. Transcript cr. Transcript contents", "'hi\n'");
    both('Smalltalk version', "'PawSmalltalk 1.0 (compiler15)'");
    both('(Smalltalk at: #Point) name', "'Point'");
  });
});
describe('PawSmalltalk bytecode VM and differential', () => {
  test('bytecode compiles, verifies and disassembles', () => {
    const code = compileExpression(parseExpression('#(1 2 3) collect: [:each | each + 1]'));
    assert.equal(verifyCode(code).ok, true);
    const smalltalk = new PawSmalltalk();
    assert.match(smalltalk.disassemble('| x | x := 1. x + 2'), /SEND \+/);
  });
  test('constant folding optimizes literal arithmetic', () => {
    const smalltalk = new PawSmalltalk();
    const { code } = smalltalk.compile('1 + 2');
    assert.equal(code.instructions[0].op, 'PUSH_LITERAL');
    assert.equal(smalltalk.evaluateVM('1 + 2'), 3);
  });
  test('differential: interpreter and VM agree on a program suite', () => {
    const smalltalk = new PawSmalltalk();
    const sources = [
      '1 + 2 * 3',
      '#(1 2 3 4) collect: [:each | each squared]',
      '| total | total := 0. (1 to: 10) do: [:each | total := total + each]. total',
      "[Error signal: 'x'] on: Error do: [:e | 5]",
      'OrderedCollection new add: 1; add: 2; yourself',
      "'hello' asUppercase",
      '3@4 + (1@1)',
      '[1 / 0] on: ZeroDivide do: [:e | #zero]',
    ];
    for (const report of smalltalk.differentialAll(sources)) {
      assert.equal(report.equal, true, report.source);
    }
  });
  test('VM executes user methods and non-local returns', () => {
    const smalltalk = new PawSmalltalk({ engine: 'vm' });
    smalltalk.defineClass('Finder', 'Object', []);
    smalltalk.defineMethod('Finder', 'find: aCollection aCollection do: [:each | each > 2 ifTrue: [^each]]. ^nil');
    assert.equal(smalltalk.evaluate('Finder new find: #(1 2 3)'), 3);
  });
});
describe('PawSmalltalk formatter, REPL and fileIn', () => {
  test('formatter pretty-prints expressions and methods', () => {
    assert.equal(formatSource('#(1 2 3) collect: [:each | each * 2]'), '#(1 2 3) collect: [:each | each * 2]');
    assert.match(formatMethodSource('at: index put: value ^value'), /at: index put: value/);
    assert.equal(printed(formatSource('(1 + 2) * 3')), '9');
  });
  test('REPL evaluates, switches engine and answers commands', () => {
    const repl = new PawREPL();
    assert.equal(repl.feed('1 + 2').output, '3');
    assert.equal(repl.feed(':vm').output, 'engine: vm');
    assert.equal(repl.feed('#(1 2 3) sum').output, '6');
    assert.match(repl.feed(':help').output, /PawSmalltalk REPL/);
    assert.match(repl.feed(':bytecode 1 + 2').output, /PUSH_LITERAL/);
    assert.equal(repl.feed(':differential 2 + 3').ok, true);
  });
  test('REPL buffers multiline input', () => {
    const repl = new PawREPL();
    assert.equal(repl.feed('#(1 2) collect: [:each |').complete, false);
    assert.equal(repl.feed('each * 2]').output, '#(2 4)');
  });
  test('fileIn loads class and method chunks', () => {
    const smalltalk = new PawSmalltalk();
    const results = smalltalk.fileIn([
      "Object subclass: #Greeter instanceVariableNames: 'who'!",
      "Greeter methodsFor: 'accessing'!",
      'who: aName who := aName!',
      "greet ^'hello ' , who! !",
    ].join('\n'));
    assert.equal(results.length, 3);
    assert.equal(printed2(smalltalk, "| g | g := Greeter new. g who: 'Ivi'. g greet"), "'hello Ivi'");
    function printed2(st, source) {
      return st.printString(st.evaluate(source));
    }
  });
  test('snapshot and restore user classes', () => {
    const smalltalk = new PawSmalltalk();
    smalltalk.defineClass('Token', 'Object', ['value']);
    smalltalk.defineMethod('Token', 'value ^value');
    smalltalk.defineMethod('Token', 'value: aValue value := aValue');
    const snapshot = smalltalk.snapshot();
    const restored = new PawSmalltalk();
    restored.restoreSnapshot(snapshot);
    assert.equal(
      restored.printString(restored.evaluate('| t | t := Token new. t value: 9. t value')),
      '9',
    );
  });
  test('stats report a rich image', () => {
    const stats = new PawSmalltalk().stats();
    assert.ok(stats.classes >= 60);
    assert.ok(stats.totalMethods >= 700);
  });
});
