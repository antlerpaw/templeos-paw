import test from "node:test";
import assert from "node:assert/strict";
import {
  runPawRuby,
  tryRunPawRuby,
  evalPawRuby,
  parsePawRuby,
  tokenizePawRuby,
  formatPawRuby,
  createRepl,
  createInterpreter,
  PawRubyError,
} from "../src/compiler10/index.mjs";
function value(source, host) {
  return runPawRuby(source, host).value;
}
function output(source, host) {
  return runPawRuby(source, host).output;
}
test("arithmetic, precedence and literals", () => {
  assert.equal(value("1 + 2 * 3"), 7);
  assert.equal(value("(1 + 2) * 3"), 9);
  assert.equal(value("2 ** 3 ** 2"), 512);
  assert.equal(value("7 / 2"), 3);
  assert.equal(value("7.0 / 2"), 3.5);
  assert.equal(value("-7 % 3"), 2);
  assert.equal(value("0x10 + 0b101 + 1_000"), 1021);
  assert.equal(value("1 <=> 2"), -1);
  assert.equal(value("nil.nil?"), true);
  assert.equal(value("true && false || true"), true);
  assert.equal(value("not false"), true);
  assert.equal(value("1 < 2 ? 'yes' : 'no'"), "yes");
});
test("strings, interpolation, symbols and percent literals", () => {
  assert.equal(value('name = "paw"; "hi #{name.upcase} #{1 + 2}"'), "hi PAW 3");
  assert.equal(value("'a\\nb'"), "a\\nb");
  assert.equal(value(":hello.to_s"), "hello");
  assert.deepEqual(value("%w[a b c]"), ["a", "b", "c"]);
  assert.deepEqual(value("%i[a b]"), ["a", "b"]);
  assert.equal(value('"abc" * 3'), "abcabcabc");
  assert.equal(value('s = "a"; s << "b"; s'), "ab");
  assert.equal(value('"  hello world ".strip.split.length'), 2);
  assert.equal(value('"hello".gsub("l", "L")'), "heLLo");
  assert.equal(value('"hello".gsub(/[aeiou]/) { |m| m.upcase }'), "hEllO");
  assert.equal(value('"a,b,c".split(",").join("-")'), "a-b-c");
  assert.equal(value('"abc"[1]'), "b");
  assert.equal(value('"abcdef"[1..3]'), "bcd");
  assert.equal(value('"%05d-%s" % [42, "x"]'), "00042-x");
  assert.equal(value('sprintf("%.2f", 3.14159)'), "3.14");
});
test("heredoc and string methods", () => {
  const source = "text = <<~EOS\n  hello\n  world\nEOS\ntext";
  assert.equal(value(source), "hello\nworld\n");
  assert.equal(value('"hello".reverse.upcase'), "OLLEH");
  assert.equal(value('"Hello World".downcase.include?("world")'), true);
  assert.equal(value('"abc".chars.map(&:upcase).join'), "ABC");
  assert.equal(value('"aabbcc".squeeze'), "abc");
  assert.equal(value('"hello".tr("el", "ip")'), "hippo");
  assert.equal(value('"x".center(5, "-")'), "--x--");
  assert.equal(value('"42".to_i + 1'), 43);
  assert.equal(value('"3.5".to_f * 2'), 7);
});
test("arrays and enumerable methods", () => {
  assert.deepEqual(value("[1, 2, 3].map { |x| x * x }"), [1, 4, 9]);
  assert.deepEqual(value("[1, 2, 3, 4].select(&:even?)"), [2, 4]);
  assert.deepEqual(value("[1, 2, 3, 4].reject(&:even?)"), [1, 3]);
  assert.equal(value("[1, 2, 3].inject(:+)"), 6);
  assert.equal(value("[1, 2, 3].inject(10) { |sum, x| sum + x }"), 16);
  assert.equal(value("[1, 2, 3].sum"), 6);
  assert.deepEqual(value("[[1, [2]], 3].flatten"), [1, 2, 3]);
  assert.deepEqual(value("[3, 1, 2].sort"), [1, 2, 3]);
  assert.deepEqual(value("%w[ccc a bb].sort_by(&:length)"), ["a", "bb", "ccc"]);
  assert.deepEqual(value("[1, 2, 2, 3, nil].compact.uniq"), [1, 2, 3]);
  assert.deepEqual(value("[1, 2, 3].zip([4, 5, 6])"), [[1, 4], [2, 5], [3, 6]]);
  assert.equal(value("[1, 2, 3].each_with_index.map { |x, i| x + i }.sum"), 9);
  assert.deepEqual(value("(1..10).select(&:odd?)"), [1, 3, 5, 7, 9]);
  assert.deepEqual(value("(1...4).to_a"), [1, 2, 3]);
  assert.equal(value("(1..100).inject(:+)"), 5050);
  assert.deepEqual(value("[1, 2, 3].group_by { |x| x % 2 }.keys.sort"), [0, 1]);
});
test("hashes", () => {
  assert.equal(value("h = {a: 1, 'b' => 2}; h[:a] + h['b']"), 3);
  assert.deepEqual(value("{a: 1, b: 2}.keys"), ["a", "b"]);
  assert.deepEqual(value("{a: 1}.merge(b: 2).values"), [1, 2]);
  assert.equal(value("{a: 1}.fetch(:missing) { 42 }"), 42);
  assert.equal(value("h = Hash.new(0); h[:x] += 5; h[:x]"), 5);
  assert.equal(value("h = Hash.new { |hash, key| hash[key] = [] }; h[:a] << 1; h[:a].first"), 1);
  assert.deepEqual(value("{a: 1, b: 2}.transform_values { |v| v * 10 }.values"), [10, 20]);
  assert.deepEqual(value("{a: 1, b: 2}.transform_keys(&:to_s).keys"), ["a", "b"]);
  assert.equal(value("{a: {b: {c: 7}}}.dig(:a, :b, :c)"), 7);
  assert.deepEqual(value("{a: 1, b: 2, c: 3}.slice(:a, :c).keys"), ["a", "c"]);
  assert.deepEqual(value("{a: 1, b: nil}.compact.keys"), ["a"]);
});
test("control flow", () => {
  assert.equal(value("x = 0; 5.times { |i| x += i }; x"), 10);
  assert.equal(value("x = 0; while x < 5; x += 1; end; x"), 5);
  assert.equal(value("x = 0; until x >= 3; x += 1; end; x"), 3);
  assert.equal(value("total = 0; for i in 1..4; total += i; end; total"), 10);
  assert.equal(value("case 3; when 1 then 'one'; when 2, 3 then 'few'; else 'many'; end"), "few");
  assert.equal(value("case 'hello'; when /ell/ then 'match'; else 'no'; end"), "match");
  assert.equal(value("case 5; when Integer then 'int'; else 'other'; end"), "int");
  assert.equal(value("if false; 1; elsif true; 2; else; 3; end"), 2);
  assert.equal(value("unless false; 'yes'; end"), "yes");
  assert.equal(value("x = nil; x ||= 5; x"), 5);
  assert.deepEqual(value("a, b = 1, 2; a, b = b, a; [a, b]"), [2, 1]);
  assert.deepEqual(value("first, *rest = [1, 2, 3]; [first, rest]"), [1, [2, 3]]);
});
test("classes, inheritance, mixins and visibility", () => {
  const source = `
    module Greetable
      def greet
        "hello #{name}"
      end
    end
    class Animal
      attr_reader :name
      def initialize(name)
        @name = name
      end
      def speak
        "..."
      end
    end
    class Dog < Animal
      include Greetable
      def speak
        "woof"
      end
      def describe
        "#{greet}: #{speak}"
      end
    end
    Dog.new("rex").describe
  `;
  assert.equal(value(source), "hello rex: woof");
  assert.equal(value("class A; def hi; 'a'; end; end; class B < A; def hi; super + 'b'; end; end; B.new.hi"), "ab");
  assert.equal(value("class A; def self.make; new; end; def hi; 1; end; end; A.make.hi"), 1);
  assert.equal(value("class A; private def secret; 42; end; def reveal; secret; end; end; A.new.reveal"), 42);
  assert.throws(() => runPawRuby("class A; private def secret; 42; end; end; A.new.secret"), /private method/);
  assert.equal(value("class A; @@count = 0; def initialize; @@count += 1; end; def self.count; @@count; end; end; A.new; A.new; A.count"), 2);
  assert.equal(value("class A; CONST = 7; end; A::CONST"), 7);
});
test("blocks, procs, lambdas and yield", () => {
  assert.equal(value("def twice; yield 1; yield 2; end; total = 0; twice { |x| total += x }; total"), 3);
  assert.equal(value("def with_block(&block); block.call(21); end; with_block { |x| x * 2 }"), 42);
  assert.equal(value("double = ->(x) { x * 2 }; double.call(21)"), 42);
  assert.equal(value("add = proc { |a, b| a + b }; add.call(1, 2, 3)"), 3);
  assert.throws(() => runPawRuby("->(a, b) { a + b }.call(1)"), /wrong number of arguments/);
  assert.deepEqual(value("['a', 'bb'].map(&:length)"), [1, 2]);
  assert.equal(value("def maybe; block_given? ? yield : 'none'; end; maybe"), "none");
  assert.equal(value("counter = 0; inc = -> { counter += 1 }; inc.call; inc.call; counter"), 2);
  assert.equal(value("[1, 2, 3].map.with_index { |x, i| x * i }.sum"), 8);
  assert.equal(value("add = ->(a, b) { a + b }.curry; add.call(1).call(2)"), 3);
});
test("exceptions", () => {
  const source = `
    begin
      raise ArgumentError, "bad"
    rescue ArgumentError => e
      e.message
    ensure
      @done = true
    end
  `;
  assert.equal(value(source), "bad");
  assert.equal(value("x = 1 / 0 rescue 42; x"), 42);
  assert.equal(value("begin; raise 'oops'; rescue => e; e.class.name; end"), "RuntimeError");
  assert.equal(value("attempts = 0; begin; attempts += 1; raise 'x' if attempts < 3; attempts; rescue; retry; end"), 3);
  assert.throws(() => runPawRuby("raise TypeError, 'nope'"), (error) => {
    assert.equal(error.rubyClass, "TypeError");
    assert.equal(error.line, 1);
    return true;
  });
  assert.equal(value("class MyError < StandardError; end; begin; raise MyError, 'mine'; rescue MyError => e; e.message; end"), "mine");
});
test("metaprogramming and duck typing", () => {
  const source = `
    class Dynamic
      define_method(:greet) { |name| "hi #{name}" }
      def method_missing(name, *args)
        return "missing:#{name}" if name.to_s.start_with?("find_")
        super
      end
      def respond_to_missing?(name, include_private = false)
        name.to_s.start_with?("find_") || super
      end
    end
    d = Dynamic.new
    [d.greet("paw"), d.find_cat, d.respond_to?(:find_dog)]
  `;
  assert.deepEqual(value(source), ["hi paw", "missing:find_cat", true]);
  assert.equal(value("class A; attr_accessor :x; end; a = A.new; a.send(:x=, 5); a.x"), 5);
  assert.equal(value("obj = Object.new; obj.define_singleton_method(:hi) { 'singleton' }; obj.hi"), "singleton");
  assert.equal(value("class A; def hi; 'hi'; end; end; A.new.method(:hi).call"), "hi");
  assert.equal(value("class A; def hi; 'hi'; end; end; A.instance_method(:hi).bind(A.new).call"), "hi");
  assert.equal(value("eval('1 + 2')"), 3);
  assert.equal(value("x = 10; eval('x + 5')"), 15);
  assert.equal(value("class A; end; A.class_eval { def hi; 'evaled'; end }; A.new.hi"), "evaled");
  assert.equal(value("obj = Object.new; obj.instance_eval { @x = 3 }; obj.instance_variable_get(:@x)"), 3);
  assert.equal(value("defined?(x)"), null);
  assert.equal(value("x = 1; defined?(x)"), "local-variable");
});
test("regex subset and match data", () => {
  assert.equal(value("'hello 123' =~ /(\\d+)/; $1"), "123");
  assert.deepEqual(value("m = /(\\w+)@(\\w+)/.match('a@b'); [m[1], m[2]]"), ["a", "b"]);
  assert.equal(value("m = /(?<word>\\w+)/.match('paw'); m[:word]"), "paw");
  assert.deepEqual(value("'a1 b2'.scan(/\\w\\d/)"), ["a1", "b2"]);
  assert.equal(value("/^h.llo$/i.match?('HELLO')"), true);
  assert.equal(value("'abc123'.sub(/\\d+/, 'X')"), "abcX");
  assert.equal(value("Regexp.escape('a.b')"), "a\\.b");
});
test("comparable, enumerable custom class and struct/set", () => {
  const source = `
    class Box
      include Comparable
      include Enumerable
      attr_reader :items
      def initialize(items); @items = items; end
      def each(&block); @items.each(&block); end
      def <=>(other); @items.length <=> other.items.length; end
    end
    box = Box.new([3, 1, 2])
    [box.map { |x| x * 2 }, box > Box.new([1]), box.sort]
  `;
  assert.deepEqual(value(source), [[6, 2, 4], true, [1, 2, 3]]);
  assert.equal(value("Point = Struct.new(:x, :y); p = Point.new(1, 2); p.x + p.y"), 3);
  assert.deepEqual(value("Point = Struct.new(:x, :y, keyword_init: true); Point.new(y: 2, x: 1).to_h"), { x: 1, y: 2 });
  assert.deepEqual(value("require 'set'; s = Set.new([1, 2, 2, 3]); s.to_a.sort"), [1, 2, 3]);
  assert.equal(value("require 'ostruct'; o = OpenStruct.new; o.name = 'paw'; o.name"), "paw");
});
test("stdlib modules", () => {
  assert.equal(value("Math.sqrt(16)"), 4);
  assert.equal(value("require 'json'; JSON.generate({a: [1, 2]})"), '{"a":[1,2]}');
  assert.deepEqual(value("require 'json'; JSON.parse('{\"a\":1}', symbolize_names: true)"), { a: 1 });
  assert.equal(value("require 'base64'; Base64.strict_encode64('paw')"), "cGF3");
  assert.equal(value("require 'base64'; Base64.decode64('cGF3')"), "paw");
  assert.equal(
    value("require 'digest'; Digest::SHA256.hexdigest('abc')"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  assert.equal(value("Time.utc(2026, 12, 27, 1, 2, 3).strftime('%Y-%m-%d %H:%M:%S')"), "2026-12-27 01:02:03");
  assert.equal(value("(Rational(1, 2) + Rational(1, 3)).to_s"), "5/6");
  assert.equal(value("(Complex(1, 2) + Complex(3, 4)).to_s"), "4+6i");
  assert.equal(value("srand(42); rand(100)"), value("srand(42); rand(100)"));
});
test("output, input and host interop", () => {
  assert.equal(output("puts 'a'; print 'b'; p [1, 2]"), "a\nb[1, 2]\n");
  assert.equal(value("gets.chomp", { input: ["hello"] }), "hello");
  assert.equal(value("host_add(2, 3)", { methods: { host_add: (a, b) => a + b } }), 5);
  assert.equal(value("$answer", { globals: { answer: 42 } }), 42);
  assert.equal(value("seed_value + 1", { locals: { seed_value: 41 } }), 42);
  const seen = [];
  runPawRuby("puts 'streamed'", { output: (chunk) => seen.push(chunk) });
  assert.deepEqual(seen, ["streamed\n"]);
});
test("formatter round-trips and indents", () => {
  const source = "class Dog\ndef bark\n'woof'\nend\nend\n";
  const formatted = formatPawRuby(source);
  assert.match(formatted, /class Dog\n {2}def bark\n {4}"woof"\n {2}end\nend\n/);
  assert.equal(value(`${formatted}; Dog.new.bark`), "woof");
  const formattedIf = formatPawRuby("if true\nputs 1\nelse\nputs 2\nend\n");
  assert.match(formattedIf, /if true/);
  assert.equal(formatPawRuby(formattedIf), formattedIf);
});
test("REPL API keeps state and handles continuation", () => {
  const repl = createRepl();
  assert.equal(repl.evalLine("x = 40").complete, true);
  assert.equal(repl.evalLine("x + 2").value, 42);
  const partial = repl.evalLine("def add(a, b)");
  assert.equal(partial.complete, false);
  assert.equal(repl.evalLine("a + b").complete, false);
  assert.equal(repl.evalLine("end").complete, true);
  assert.equal(repl.evalLine("add(1, 2)").value, 3);
  const failed = repl.evalLine("raise 'boom'");
  assert.equal(failed.ok, false);
  assert.match(failed.errorMessage, /boom/);
});
test("parser, lexer and errors carry locations", () => {
  const tokens = tokenizePawRuby("x = 1 # comment");
  assert.equal(tokens[0].type, "ident");
  const ast = parsePawRuby("1 + 2");
  assert.equal(ast.type, "program");
  assert.equal(ast.body[0].type, "binary");
  const failed = tryRunPawRuby("x = 1\ny = unknown_method_xyz\n");
  assert.equal(failed.ok, false);
  assert.equal(failed.error.line, 2);
  assert.ok(failed.error instanceof PawRubyError);
  assert.match(failed.error.format(), /\(pawruby\):2/);
  assert.throws(() => runPawRuby("def broken("), PawRubyError);
});
test("safe navigation, freeze, dup and object identity", () => {
  assert.equal(value("x = nil; x&.length"), null);
  assert.equal(value("s = 'paw'; s.freeze; s.frozen?"), true);
  assert.throws(() => runPawRuby("s = 'paw'.freeze; s << '!'"), /frozen/);
  assert.equal(value("a = [1, 2]; b = a.dup; b << 3; a.length"), 2);
  assert.equal(value("obj = Object.new; obj.equal?(obj)"), true);
  assert.equal(value("1.is_a?(Integer) && 'x'.is_a?(String) && [].is_a?(Enumerable)"), true);
  assert.equal(value("'paw'.respond_to?(:upcase)"), true);
});
test("keyword arguments, splats and endless methods", () => {
  assert.equal(value("def greet(name:, punct: '!'); \"hi #{name}#{punct}\"; end; greet(name: 'paw')"), "hi paw!");
  assert.throws(() => runPawRuby("def f(a:); a; end; f"), /missing keyword/);
  assert.deepEqual(value("def collect(*args, **kwargs); [args, kwargs]; end; collect(1, 2, a: 3)"), [[1, 2], { a: 3 }]);
  assert.equal(value("def double(x) = x * 2; double(21)"), 42);
  assert.deepEqual(value("a = [1, 2]; [*a, 3]"), [1, 2, 3]);
  assert.deepEqual(value("h = {a: 1}; {**h, b: 2}"), { a: 1, b: 2 });
});
test("enumerator and lazy", () => {
  assert.deepEqual(value("[1, 2, 3].each.map { |x| x + 1 }"), [2, 3, 4]);
  assert.deepEqual(value("(1..).lazy.map { |x| x * x }.select(&:even?).first(3)"), [4, 16, 36]);
  assert.equal(value("enum = [10, 20].each; enum.next + enum.next"), 30);
  assert.deepEqual(value("[1, 2, 3, 4].each_slice(2).to_a"), [[1, 2], [3, 4]]);
});
test("interpreter instances are isolated", () => {
  const first = createInterpreter();
  const second = createInterpreter();
  first.run("class OnlyHere; end");
  assert.throws(() => second.run("OnlyHere"), /uninitialized constant/);
  assert.equal(evalPawRuby("[1, 2].sum"), 3);
});
test("pattern matching, numbered params and forwarding", () => {
  assert.equal(value("case [1, 2]; in [a, b] then a + b; end"), 3);
  assert.equal(value("case {a: 1, b: 2}; in {a:} then a; end"), 1);
  assert.equal(value("case [1, 2, 3]; in [first, *rest] then rest.sum; end"), 5);
  assert.equal(value("x = [1, 2]; x in [a, b]; a + b"), 3);
  assert.deepEqual(value("[1, 2].map { _1 * 2 }"), [2, 4]);
  assert.deepEqual(value("[1, 2].map { it * 2 }"), [2, 4]);
  assert.equal(value("def g(a:, &b); [a, b.call]; end; def f(...); g(...); end; f(a: 1) { 2 }.sum"), 3);
  assert.equal(value("class A; class << self; attr_accessor :x; end; end; A.x = 5; A.x"), 5);
  assert.equal(
    value("begin; begin; raise 'inner'; rescue; raise 'outer'; end; rescue => e; e.cause.message; end"),
    "inner",
  );
});
