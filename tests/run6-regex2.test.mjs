import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  Regex2,
  Regex2LimitError,
  Regex2SyntaxError,
  escapeRegExp,
} from "../src/regex2/index.mjs";

function normalize(match) {
  if (match === null) {
    return null;
  }
  return {
    values: [...match].map((value) => (value === undefined ? "<undef>" : value)),
    index: match.index,
    groups: match.groups ? { ...match.groups } : undefined,
  };
}

function assertSameAsNative(pattern, flags, inputs) {
  for (const input of inputs) {
    const ours = new Regex2(pattern, flags).exec(input);
    const native = new RegExp(pattern, flags).exec(input);
    assert.deepEqual(
      normalize(ours),
      normalize(native),
      `/${pattern}/${flags} on ${JSON.stringify(input)}`,
    );
  }
}

describe("regex2 basics", () => {
  test("literal, dot, anchors", () => {
    assert.equal(new Regex2("abc").exec("xabcy").index, 1);
    assert.equal(new Regex2("a.c").exec("axc")[0], "axc");
    assert.equal(new Regex2("a.c").exec("a\nc"), null);
    assert.equal(new Regex2("^abc$").test("abc"), true);
    assert.equal(new Regex2("^abc$").test("xabc"), false);
    assert.equal(new Regex2("").exec("abc")[0], "");
    assert.equal(new Regex2().source, "(?:)");
    assert.equal(new Regex2("a/b").toString(), "/a/b/");
  });

  test("greedy and lazy quantifiers", () => {
    assert.equal(new Regex2("a+").exec("aaa")[0], "aaa");
    assert.equal(new Regex2("a+?").exec("aaa")[0], "a");
    assert.equal(new Regex2("a*").exec("b")[0], "");
    assert.equal(new Regex2("a?").exec("a")[0], "a");
    assert.equal(new Regex2("a??").exec("a")[0], "");
    assert.equal(new Regex2("a{2,3}").exec("aaaa")[0], "aaa");
    assert.equal(new Regex2("a{2,3}?").exec("aaaa")[0], "aa");
    assert.equal(new Regex2("a{2,}").exec("aaaa")[0], "aaaa");
    assert.equal(new Regex2("a{3}").exec("aa"), null);
    assert.equal(new Regex2("(ab)+").exec("ababab")[0], "ababab");
    assert.equal(new Regex2("colou?r").test("color"), true);
    assert.equal(new Regex2("colou?r").test("colour"), true);
  });

  test("alternation is ordered, leftmost-first", () => {
    assert.deepEqual([...new Regex2("(a|ab)(c|bcd)").exec("abcd")], ["abcd", "a", "bcd"]);
    assert.equal(new Regex2("foo|foobar").exec("foobar")[0], "foo");
    assert.equal(new Regex2("foobar|foo").exec("foobar")[0], "foobar");
    assert.equal(new Regex2("a|").exec("b")[0], "");
    assert.equal(new Regex2("|a").exec("a")[0], "");
  });

  test("captures, non-capturing and named groups", () => {
    const match = new Regex2("(?<year>\\d{4})-(?:0[1-9]|1[0-2])-(?<day>\\d{2})").exec(
      "on 2026-12-26 ok",
    );
    assert.equal(match[0], "2026-12-26");
    assert.equal(match.groups.year, "2026");
    assert.equal(match.groups.day, "26");
    assert.equal(match.index, 3);
    assert.equal(match.input, "on 2026-12-26 ok");
    assert.deepEqual([...new Regex2("((a)(b))").exec("ab")], ["ab", "ab", "a", "b"]);
    assert.deepEqual([...new Regex2("(a)|(b)").exec("b")], ["b", undefined, "b"]);
  });

  test("capture clearing across repetition iterations", () => {
    assert.deepEqual([...new Regex2("(?:(a)|(b))+").exec("ab")], ["ab", undefined, "b"]);
    assert.deepEqual([...new Regex2("((a)|(b)){2}").exec("ab")], ["ab", "b", undefined, "b"]);
    assert.deepEqual([...new Regex2("(a*)*").exec("b")], ["", undefined]);
    assert.deepEqual([...new Regex2("(a*)+").exec("b")], ["", ""]);
  });

  test("character classes", () => {
    assert.equal(new Regex2("[a-c]+").exec("xabcay")[0], "abca");
    assert.equal(new Regex2("[^a-c]+").exec("abcXYZabc")[0], "XYZ");
    assert.equal(new Regex2("[\\d]+").exec("ab123")[0], "123");
    assert.equal(new Regex2("[\\D]+").exec("123abc")[0], "abc");
    assert.equal(new Regex2("[]").exec("]"), null);
    assert.equal(new Regex2("[^]").exec("\n")[0], "\n");
    assert.equal(new Regex2("[a-]+").exec("a-a")[0], "a-a");
    assert.equal(new Regex2("[-a]+").exec("-a-")[0], "-a-");
    assert.equal(new Regex2("[\\]]+").exec("]]")[0], "]]");
    assert.equal(new Regex2("[\\b]").exec("\b")[0], "\b");
    // POSIX classes are an extension beyond native RegExp.
    assert.equal(new Regex2("[[:alpha:]]+").exec("123abc")[0], "abc");
    assert.equal(new Regex2("[[:^digit:]]+").exec("123abc")[0], "abc");
  });

  test("escapes and predefined classes", () => {
    assert.equal(new Regex2("\\w+").exec("  hi_1 ")[0], "hi_1");
    assert.equal(new Regex2("\\s+").exec("a \t\n b")[0], " \t\n ");
    assert.equal(new Regex2("\\S+").exec("  abc ")[0], "abc");
    assert.equal(new Regex2("\\x41\\u0042").exec("AB")[0], "AB");
    assert.equal(new Regex2("a\\.c").test("a.c"), true);
    assert.equal(new Regex2("a\\.c").test("axc"), false);
    assert.equal(new Regex2("\\n\\t\\r").test("\n\t\r"), true);
    assert.equal(new Regex2("\\0").test("\0"), true);
    assert.equal(new Regex2("\\101").test("A"), true);
  });

  test("word boundaries", () => {
    assert.equal(new Regex2("\\bfoo\\b").exec("a foo bar").index, 2);
    assert.equal(new Regex2("\\bfoo\\b").exec("afoobar"), null);
    assert.equal(new Regex2("\\Bfoo").exec("afoo").index, 1);
  });
});

describe("regex2 flags", () => {
  test("i: case-insensitive chars, classes and backreferences", () => {
    assert.equal(new Regex2("abc", "i").exec("AbC")[0], "AbC");
    assert.equal(new Regex2("[a-c]+", "i").exec("AbC")[0], "AbC");
    assert.equal(new Regex2("[^a]", "i").exec("A"), null);
    assert.equal(new Regex2("(\\w)\\1", "i").exec("aA")[0], "aA");
  });

  test("m: multiline anchors", () => {
    assert.equal(new Regex2("^b", "m").exec("a\nb").index, 2);
    assert.equal(new Regex2("a$", "m").exec("a\nb").index, 0);
    assert.equal(new Regex2("^b").exec("a\nb"), null);
    assert.deepEqual(new Regex2("^\\w+", "gm").match("ab\ncd\nef"), ["ab", "cd", "ef"]);
  });

  test("s: dotAll", () => {
    assert.equal(new Regex2("a.b", "s").exec("a\nb")[0], "a\nb");
    assert.equal(new Regex2("a.b").exec("a\nb"), null);
  });

  test("g and y: lastIndex handling", () => {
    const global = new Regex2("\\d+", "g");
    assert.equal(global.exec("a1b22")[0], "1");
    assert.equal(global.lastIndex, 2);
    assert.equal(global.exec("a1b22")[0], "22");
    assert.equal(global.exec("a1b22"), null);
    assert.equal(global.lastIndex, 0);

    const sticky = new Regex2("\\d+", "y");
    assert.equal(sticky.exec("a1"), null);
    sticky.lastIndex = 1;
    assert.equal(sticky.exec("a1")[0], "1");
  });

  test("d: match indices", () => {
    const match = new Regex2("(?<y>\\d{4})-(\\d{2})", "d").exec("x2026-12");
    assert.deepEqual(match.indices[0], [1, 8]);
    assert.deepEqual(match.indices[1], [1, 5]);
    assert.deepEqual(match.indices.groups.y, [1, 5]);
  });

  test("u: code points and unicode properties", () => {
    assert.equal(new Regex2(".", "u").exec("😀")[0], "😀");
    assert.equal(new Regex2(".").exec("😀")[0].length, 1);
    assert.equal(new Regex2("\\p{L}+", "u").exec("123abc")[0], "abc");
    assert.equal(new Regex2("\\p{Letter}+", "u").exec("123abc")[0], "abc");
    assert.equal(new Regex2("\\P{L}+", "u").exec("abc123")[0], "123");
    assert.equal(new Regex2("\\u{1f600}", "u").test("😀"), true);
    assert.equal(new Regex2("[\\u{1f600}-\\u{1f64f}]", "u").test("😀"), true);
  });

  test("invalid and duplicate flags throw", () => {
    assert.throws(() => new Regex2("a", "z"), Regex2SyntaxError);
    assert.throws(() => new Regex2("a", "ii"), Regex2SyntaxError);
    assert.throws(() => new Regex2("a", "v"), Regex2SyntaxError);
  });
});

describe("regex2 backreferences and lookarounds", () => {
  test("numeric and named backreferences", () => {
    assert.equal(new Regex2("(\\w)\\1").exec("abba")[0], "bb");
    assert.equal(new Regex2("(a)(b)\\2\\1").exec("abba")[0], "abba");
    assert.equal(new Regex2("(?<w>[a-z]+)-\\k<w>").exec("abc-abc")[0], "abc-abc");
    assert.equal(new Regex2("(?<w>[a-z]+)-\\k<w>").exec("abc-abd"), null);
    // Backreference to a group that did not participate matches empty.
    assert.equal(new Regex2("(a)?b\\1").exec("b")[0], "b");
    assertSameAsNative("(..)\\1", "", ["abab", "abac", "aaaa"]);
  });

  test("lookahead positive and negative", () => {
    assert.equal(new Regex2("\\d+(?= dollars)").exec("42 dollars")[0], "42");
    assert.equal(new Regex2("\\d+(?! dollars)").exec("42 euros")[0], "42");
    assert.deepEqual([...new Regex2("(?=(a+))a").exec("aaa")], ["a", "aaa"]);
    assert.deepEqual([...new Regex2("(?!x)(.)").exec("ab")], ["a", "a"]);
    assert.equal(new Regex2("q(?!u)").test("iraq"), true);
    assert.equal(new Regex2("q(?!u)").test("quit"), false);
  });

  test("lookbehind positive and negative, with captures", () => {
    assert.equal(new Regex2("(?<=\\$)\\d+").exec("$42")[0], "42");
    assert.equal(new Regex2("(?<!\\$)\\d+").exec("€42")[0], "42");
    assert.deepEqual([...new Regex2("(?<=(a+))b").exec("aab")], ["b", "aa"]);
    // Lazy quantifier inside lookbehind prefers the shortest suffix.
    assert.deepEqual([...new Regex2("(?<=(a+?))b").exec("aab")], ["b", "a"]);
    assert.deepEqual([...new Regex2("(?<=(ab|a))c").exec("abc")], ["c", "ab"]);
    assertSameAsNative("(?<=(a|ab))c", "", ["abc"]);
    assertSameAsNative("(?<=a{2,3})b", "", ["aab", "aaab", "ab"]);
  });

  test("nested lookarounds", () => {
    assertSameAsNative("(?=(a+))(?<=a)a", "", ["aaa", "baa"]);
    assertSameAsNative("(?<=(?=a)a)b", "", ["ab", "cb"]);
    assertSameAsNative("(?!.*b)a+", "", ["aaa", "aaab"]);
  });
});

describe("regex2 string operations", () => {
  test("replace with $ substitutions", () => {
    assert.equal(new Regex2("(\\w+)@(\\w+)").replace("a@b", "$2@$1"), "b@a");
    assert.equal(new Regex2("b").replace("abc", "[$&]"), "a[b]c");
    assert.equal(new Regex2("b").replace("abc", "$$"), "a$c");
    assert.equal(new Regex2("b").replace("abc", "$`-$'"), "aa-cc");
    assert.equal(new Regex2("(?<w>\\w+)").replace("hi", "<$<w>>"), "<hi>");
    assert.equal(new Regex2("\\d", "g").replace("a1b2", "#"), "a#b#");
    assert.equal(new Regex2("x*", "g").replace("ab", "-"), "-a-b-");
    assert.equal(new Regex2("x*").replace("ab", "-"), "-ab");
    assert.equal(new Regex2("z").replace("abc", "q"), "abc");
    assert.equal(new Regex2("(a)").replace("a", "$2"), "$2");
  });

  test("replace with a function", () => {
    const out = new Regex2("(\\d+)", "g").replace("a1b22", (match, group, offset) =>
      `${match}:${group}:${offset}`,
    );
    assert.equal(out, "a1:1:1b22:22:3");
    const named = new Regex2("(?<n>\\d+)").replace("x42", (m, g, offset, input, groups) =>
      String(Number(groups.n) + 1),
    );
    assert.equal(named, "x43");
  });

  test("split, including captures and limits", () => {
    assert.deepEqual(new Regex2(",").split("a,b,c"), ["a", "b", "c"]);
    assert.deepEqual(new Regex2("(\\d)").split("a1b2c"), ["a", "1", "b", "2", "c"]);
    assert.deepEqual(new Regex2("\\s+").split("a b  c"), ["a", "b", "c"]);
    assert.deepEqual(new Regex2("(?:)").split("abc"), ["a", "b", "c"]);
    assert.deepEqual(new Regex2("(?:)").split(""), []);
    assert.deepEqual(new Regex2("x").split(""), [""]);
    assert.deepEqual(new Regex2(",").split("a,b,c", 2), ["a", "b"]);
    assert.deepEqual(new Regex2("(\\d)").split("a1b2c", 3), ["a", "1", "b"]);
    assert.deepEqual(new Regex2(",").split("a,b", 0), []);
    assert.deepEqual(new Regex2("-").split("-a-"), ["", "a", ""]);
  });

  test("match, matchAll, search, findAll, test", () => {
    assert.deepEqual(new Regex2("\\w+", "g").match("ab cd ef"), ["ab", "cd", "ef"]);
    assert.equal(new Regex2("\\w+", "g").match("!!!"), null);
    assert.deepEqual(
      [...new Regex2("\\w+", "g").matchAll("ab cd")].map((m) => m[0]),
      ["ab", "cd"],
    );
    assert.throws(() => [...new Regex2("\\w+").matchAll("ab")], TypeError);
    assert.equal(new Regex2("c").search("abc"), 2);
    assert.equal(new Regex2("z").search("abc"), -1);
    assert.deepEqual(
      new Regex2("\\d+").findAll("a1b22c333").map((m) => m[0]),
      ["1", "22", "333"],
    );
    assert.equal(new Regex2("^a").test("abc"), true);
  });

  test("well-known Symbol methods interop with String", () => {
    assert.equal("a1b2".replace(new Regex2("\\d", "g"), "#"), "a#b#");
    assert.deepEqual("a1b".split(new Regex2("(\\d)")), ["a", "1", "b"]);
    assert.equal("abc".search(new Regex2("b")), 1);
    assert.deepEqual("ab cd".match(new Regex2("\\w+", "g")), ["ab", "cd"]);
  });
});

describe("regex2 errors and limits", () => {
  test("syntax errors", () => {
    const bad = ["(", ")", "[a", "a**", "*a", "a{2,1}", "(?<n>a)(?<n>b)", "(?P<n>a)", "\\", "a\\", "(?<1>a)", "^*", "[z-a]"];
    for (const pattern of bad) {
      assert.throws(() => new Regex2(pattern), Regex2SyntaxError, pattern);
    }
    assert.throws(() => new Regex2("\\k<missing>(?<n>a)"), Regex2SyntaxError);
    const error = (() => {
      try {
        new Regex2("(a");
      } catch (e) {
        return e;
      }
      return null;
    })();
    assert.ok(error instanceof SyntaxError);
    assert.match(error.format(), /\^/);
  });

  test("catastrophic backtracking hits the step limit", () => {
    const evil = new Regex2("(a+)+$", { maxSteps: 20000 });
    assert.throws(
      () => evil.exec("a".repeat(28) + "b"),
      (error) => error instanceof Regex2LimitError && error.maxSteps === 20000,
    );
    const evil2 = new Regex2("(a|aa)+$", { maxSteps: 20000 });
    assert.throws(() => evil2.exec("a".repeat(28) + "b"), Regex2LimitError);
    // The same pattern on matching input finishes well within budget.
    assert.equal(new Regex2("(a+)+$").exec("a".repeat(28))[0].length, 28);
    // A generous budget still finds the (negative) answer for short input.
    assert.equal(new Regex2("(a+)+$", { maxSteps: 1000000 }).exec("aaaaab"), null);
  });

  test("maxSteps validation", () => {
    assert.throws(() => new Regex2("a", { maxSteps: 0 }), TypeError);
    assert.throws(() => new Regex2("a", { maxSteps: 1.5 }), TypeError);
    assert.equal(new Regex2("a", { maxSteps: Infinity }).maxSteps, Infinity);
  });
});

describe("regex2 introspection", () => {
  test("analyze, disassemble, ast, escape", () => {
    const re = new Regex2("(?<w>\\w+)\\s+\\k<w>", "i");
    const info = re.analyze();
    assert.equal(info.captureCount, 1);
    assert.deepEqual(info.groupNames, ["w"]);
    assert.equal(info.backrefs, 1);
    assert.ok(info.instructionCount > 0);
    assert.match(re.disassemble(), /backref/);
    assert.equal(re.ast.type, "seq");
    assert.equal(escapeRegExp("a.b*c"), "a\\.b\\*c");
    assert.equal(Regex2.escape("[x]"), "\\[x\\]");
    assert.equal(new Regex2(escapeRegExp("a.b")).test("a.b"), true);
  });

  test("construction from native RegExp and from Regex2", () => {
    const fromNative = Regex2.fromNative(/ab+c/i);
    assert.equal(fromNative.exec("ABBC")[0], "ABBC");
    const copy = new Regex2(fromNative, "g");
    assert.equal(copy.flags, "g"); // explicit flags replace, as with native RegExp
    assert.equal(copy.source, "ab+c");
  });

  test("literal prefix optimisation does not skip matches", () => {
    const re = new Regex2("needle\\d+");
    assert.equal(re.analyze().literalPrefix, "needle");
    assert.equal(re.exec("hay needle42 hay")[0], "needle42");
    assert.equal(re.exec("hay needl42"), null);
    assert.equal(new Regex2("^needle").exec("xneedle"), null);
  });
});

describe("regex2 differential vs native RegExp", () => {
  const patterns = [
    "a+", "a*?", "a{2,4}", "(ab)+", "(a|b)*abb", "(a+)(a*)", "(a+?)(a*)",
    "[a-c]+", "[^a-c]+", "[\\d]+", "[\\D]+", "[]a]+", "[^]+", "\\w+", "\\s+",
    "\\b\\w+\\b", "^a", "a$", "^.*$", ".+", "a.c", "(.)\\1", "(..)\\1",
    "(a+)+b", "(a|aa)+b", "((a)(b))+", "(?=a)a", "(?!a).", "(?<=a)b",
    "(?<!a)b", "(?<=(a+))b", "(?<=(a+?))b", "(?:abc)+", "(?<word>[a-z]+)-\\k<word>",
    "(a)?b", "colou?r", "\\d{2,3}", "a{0}b", "(a){0}b", "(|a)b", "(a*)*b",
    "(a*)+b", "([a-z]+)@([a-z]+)", "\\b(foo|bar)\\b", "a+?b", "(?<=\\$)\\d+",
    "\\d+(?= dollars)", "(.)(.)\\2\\1", "z*|a+", "(a)|(b)|(c)", "[\\s\\S]+",
    "\\101", "a\\{2\\}", "(a+)(a+)(a+)", "((a+)|(b+))+",
  ];
  const inputs = [
    "", "a", "aa", "aaa", "aab", "abab", "abc", "aabbcc", "foo bar", "123",
    "a1b2", "hello-world", "color colour", "x@y.com", "$42 dollars",
    "42 dollars", "foobar", "a\nb", "AAA", "AbC", "aaaaab", "b", "ba",
    "aa-aa", "word-word", "a.c", "{2}", "A",
  ];

  test("exec agrees across pattern/input/flag matrix", () => {
    for (const pattern of patterns) {
      for (const flags of ["", "i", "m", "s", "im"]) {
        assertSameAsNative(pattern, flags, inputs);
      }
    }
  });

  test("replace and split agree with native", () => {
    for (const pattern of patterns) {
      for (const flags of ["", "g", "gi"]) {
        for (const input of inputs.slice(0, 14)) {
          assert.equal(
            new Regex2(pattern, flags).replace(input, "<$&:$1>"),
            input.replace(new RegExp(pattern, flags), "<$&:$1>"),
            `replace /${pattern}/${flags} on ${JSON.stringify(input)}`,
          );
          assert.deepEqual(
            new Regex2(pattern, flags).split(input),
            input.split(new RegExp(pattern, flags)),
            `split /${pattern}/${flags} on ${JSON.stringify(input)}`,
          );
          assert.deepEqual(
            new Regex2(pattern, flags).split(input, 3),
            input.split(new RegExp(pattern, flags), 3),
            `split limit /${pattern}/${flags} on ${JSON.stringify(input)}`,
          );
        }
      }
    }
  });

  test("seeded generated patterns agree with native", () => {
    let state = 0x2f6e2b1;
    const random = () => {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      return state / 0x7fffffff;
    };
    const pick = (items) => items[Math.floor(random() * items.length)];

    const genAtom = (depth) => {
      const choices = ["a", "b", "c", "0", ".", "[a-c]", "[^b]", "\\d", "\\w", "\\s"];
      if (depth > 0) {
        choices.push(`(${genAlt(depth - 1)})`, `(?:${genAlt(depth - 1)})`);
      }
      return pick(choices);
    };
    const genPiece = (depth) => {
      const atom = genAtom(depth);
      const quantifier = pick(["", "", "*", "+", "?", "*?", "+?", "{1,2}", "{2}", "{0,2}?"]);
      return atom + quantifier;
    };
    const genSeq = (depth) => {
      const count = 1 + Math.floor(random() * 3);
      let out = "";
      for (let i = 0; i < count; i += 1) {
        out += genPiece(depth);
      }
      return out;
    };
    const genAlt = (depth) => {
      const branches = 1 + Math.floor(random() * 3);
      return Array.from({ length: branches }, () => genSeq(depth)).join("|");
    };

    const alphabet = "abc01 ";
    for (let trial = 0; trial < 500; trial += 1) {
      const pattern = genAlt(2);
      const flags = pick(["", "", "i", "s"]);
      for (let sample = 0; sample < 5; sample += 1) {
        const length = Math.floor(random() * 9);
        let input = "";
        for (let i = 0; i < length; i += 1) {
          input += alphabet[Math.floor(random() * alphabet.length)];
        }
        const ours = new Regex2(pattern, { flags, maxSteps: 200000 }).exec(input);
        const native = new RegExp(pattern, flags).exec(input);
        assert.deepEqual(
          normalize(ours),
          normalize(native),
          `generated /${pattern}/${flags} on ${JSON.stringify(input)}`,
        );
      }
    }
  });
});
