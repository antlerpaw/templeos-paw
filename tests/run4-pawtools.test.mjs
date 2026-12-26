import { test } from "node:test";
import assert from "node:assert/strict";
import {
  tokenize,
  tokenizeWithTrivia,
  parseSource,
  parseExpressionSource,
  formatSource,
  isFormatted,
  lintSource,
  applyFixes,
  analyze,
  walk,
  countNodes,
  astEquals,
  nodeAtPosition,
  PawLspServer,
  MessageReader,
  encodeMessage,
  applyTextEdits,
  Registry,
  parseSemver,
  compareSemver,
  bumpSemver,
  satisfiesRange,
  maxSatisfying,
  checksum,
  verifyChecksum,
  validateManifest,
  parseManifest,
  serializeLockfile,
  parseLockfile,
  verifyLockfile,
  diffLockfiles,
  generateDocs,
  parseDocComment,
  checkDocs,
  Repl,
  History,
  Interpreter,
  isCompleteInput,
} from "../src/pawtools/index.mjs";

test("lexer tokenizes with positions", () => {
  const tokens = tokenize("let x = 0x10 + 1.5e2\nprint(x)");
  assert.equal(tokens[0].value, "let");
  assert.equal(tokens[0].type, "kw");
  const num = tokens.find((t) => t.value === 16);
  assert.equal(num.loc.line, 1);
  assert.ok(num.loc.col > 1);
  assert.equal(tokens.at(-1).type, "eof");
  assert.equal(tokenize("let y = 0").find((t) => t.type === "num").value, 0);
  assert.equal(tokenize("let z = 0b101").find((t) => t.type === "num").value, 5);
});

test("lexer collects comments and doc comments", () => {
  const { comments } = tokenizeWithTrivia("// hi\n/// doc\n/* block */\n/** docblock */\nlet x = 1");
  assert.deepEqual(comments.map((c) => c.kind), ["line", "docLine", "block", "docBlock"]);
});

test("lexer string interpolation and escapes", () => {
  const tokens = tokenize('let s = "a\\n${x + 1}b"');
  const str = tokens.find((t) => t.type === "str");
  assert.ok(str.parts.some((p) => p.expr === "x + 1"));
  assert.throws(() => tokenize('let s = "unterminated'), /unterminated/);
  assert.throws(() => tokenize("let x = @"), /unexpected/);
});

test("parser builds AST with locations for all constructs", () => {
  const src = [
    "import { a as b } from \"mod\"",
    "export fn f(x, y = 2, ...rest) { return x + y }",
    "struct Point { x, y = 0 }",
    "enum Shape { Circle(r), Square }",
    "let xs = [1, ...[2]]",
    "for i in 0..<3 { print(i) }",
    "for let j = 0; j < 3; j++ { print(j) }",
    "while false { break }",
    "match xs { [a, b] => print(a), _ => print(0) }",
    "try { throw \"e\" } catch (e) { print(e) } finally { print(1) }",
    "let g = (a, b) => a * b",
    "let h = x => x + 1",
    "if let v = xs[0] { print(v) } else if true { print(1) } else { print(2) }",
  ].join("\n");
  const { program } = parseSource(src);
  const kinds = program.body.map((s) => s.kind);
  assert.ok(kinds.includes("import"));
  assert.ok(kinds.includes("struct"));
  assert.ok(kinds.includes("enum"));
  assert.ok(kinds.includes("match"));
  assert.ok(kinds.includes("try"));
  assert.ok(countNodes(program) > 40);
  for (const stmt of program.body) {
    assert.ok(stmt.loc.line >= 1 && stmt.loc.endOffset >= stmt.loc.offset);
  }
});

test("parser precedence and associativity", () => {
  const expr = parseExpressionSource("1 + 2 * 3 == 7 and not false");
  assert.equal(expr.kind, "binary");
  assert.equal(expr.op, "and");
  const range = parseExpressionSource("0..10");
  assert.equal(range.kind, "range");
  assert.equal(range.inclusive, true);
  const excl = parseExpressionSource("0..<10");
  assert.equal(excl.inclusive, false);
  assert.throws(() => parseSource("let = 3"), /expected/);
  assert.throws(() => parseSource("fn f( { }"), /expected/);
});

test("parser recover mode collects errors", () => {
  const { program, errors } = parseSource("let = 3\nlet ok = 1", { recover: true });
  assert.ok(errors.length >= 1);
  assert.ok(program.body.length >= 1);
});

test("ast utilities", () => {
  const a = parseSource("let x = 1 + 2").program;
  const b = parseSource("let x=1+2").program;
  assert.ok(astEquals(a, b));
  const node = nodeAtPosition(a, 1, 9);
  assert.ok(node);
  let seen = 0;
  walk(a, () => { seen += 1; });
  assert.equal(seen, countNodes(a));
});

test("analysis resolves scopes, shadowing targets and undefined", () => {
  const src = "let x = 1\nfn f(x) { return x + y }\nprint(f(x))";
  const analysis = analyze(parseSource(src).program);
  assert.equal(analysis.undefinedReferences.length, 1);
  assert.equal(analysis.undefinedReferences[0].name, "y");
  const param = analysis.declarations.find((d) => d.kind === "param");
  assert.equal(param.references.length, 1);
  const outer = analysis.declarations.find((d) => d.name === "x" && d.kind === "let");
  assert.equal(outer.references.length, 1);
});

test("formatter is idempotent and preserves comments", () => {
  const samples = [
    "fn add(a,b){return a+b}\nlet total=add(2,3)\n",
    "// hello\nlet x=1\n\n\nlet y = [1,2,3]\nif x>0{print(x)}else{print(y)}\n",
    "/// doc\nfn f(){match 1{1=>print(1),_=>print(0)}}\n",
    "struct P{x,y=0}\nenum E{A,B(c)}\nlet o={a:1,b:{c:2}}\n",
    "let s=\"hi ${1+2}\"\nfor i in 0..<3{print(i)}\ntry{throw 1}catch(e){print(e)}\n",
    "import {a as b} from \"m\"\nexport {b}\nlet f=x=>x*2\nlet g=(a,b)=>{return a+b}\n",
    "let a=1+2*3\nlet b=(1+2)*3\nlet c=a>b?1:0\nx+=1\ny++\n",
  ];
  for (const sample of samples) {
    const once = formatSource(sample);
    assert.equal(formatSource(once), once, sample);
  }
  assert.ok(formatSource(samples[1]).includes("// hello"));
  assert.ok(isFormatted(formatSource(samples[0])));
});

test("linter rules fire", () => {
  const src = [
    "var old = 1",
    "let unused = 2",
    "let used = 3",
    "fn Bad_Name(unusedParam, x) {",
    "  let used = x",
    "  return used",
    "  print(used)",
    "}",
    "print(used + missing)",
  ].join("\n");
  const rules = lintSource(src).map((d) => d.rule);
  for (const rule of ["no-var", "unused-var", "unused-param", "shadowing", "unreachable", "undefined-var", "naming-fn"]) {
    assert.ok(rules.includes(rule), rule + " in " + rules.join(","));
  }
});

test("linter complexity, naming type, duplicate, config and directives", () => {
  let body = "fn complex(x) {\n";
  for (let i = 0; i < 12; i++) body += `  if x == ${i} { print(${i}) }\n`;
  body += "  return x\n}\nprint(complex(1))\n";
  assert.ok(lintSource(body).some((d) => d.rule === "complexity"));
  assert.ok(lintSource("struct point { x }\nprint(point)").some((d) => d.rule === "naming-type"));
  assert.ok(lintSource("let a = 1\nlet a = 2\nprint(a)").some((d) => d.rule === "duplicate-decl"));
  assert.ok(!lintSource("var a = 1\nprint(a)", { rules: { "no-var": "off" } }).some((d) => d.rule === "no-var"));
  const suppressed = "// paw-lint-disable-next-line no-var\nvar a = 1\nprint(a)";
  assert.ok(!lintSource(suppressed).some((d) => d.rule === "no-var"));
  const fixed = applyFixes("var a = 1\nprint(a)", lintSource("var a = 1\nprint(a)"));
  assert.ok(fixed.source.startsWith("let a"));
});

test("semver parse, compare, bump, ranges", () => {
  assert.deepEqual(parseSemver("1.2.3-alpha.1+build").prerelease, ["alpha", "1"]);
  assert.ok(compareSemver("1.0.0-alpha", "1.0.0") < 0);
  assert.ok(compareSemver("2.0.0", "1.9.9") > 0);
  assert.equal(bumpSemver("1.2.3", "minor"), "1.3.0");
  assert.equal(bumpSemver("1.2.3", "major"), "2.0.0");
  assert.ok(satisfiesRange("1.5.0", "^1.2.0"));
  assert.ok(!satisfiesRange("2.0.0", "^1.2.0"));
  assert.ok(satisfiesRange("1.2.9", "~1.2.0"));
  assert.ok(!satisfiesRange("1.3.0", "~1.2.0"));
  assert.ok(satisfiesRange("1.5.0", ">=1.0.0 <2.0.0"));
  assert.ok(satisfiesRange("3.0.0", "^1.0.0 || ^3.0.0"));
  assert.ok(satisfiesRange("1.2.3", "1.2.x"));
  assert.ok(satisfiesRange("1.5.0", "1.2.0 - 1.8.0"));
  assert.ok(satisfiesRange("0.2.5", "^0.2.3"));
  assert.ok(!satisfiesRange("0.3.0", "^0.2.3"));
  assert.equal(maxSatisfying(["1.0.0", "1.4.0", "2.0.0"], "^1.0.0"), "1.4.0");
  assert.throws(() => parseSemver("1.2"), /invalid semver/);
});

test("manifest validation", () => {
  assert.deepEqual(validateManifest({ name: "ok-pkg", version: "1.0.0" }), []);
  assert.ok(validateManifest({ name: "Bad Name", version: "x" }).length >= 2);
  assert.equal(parseManifest('{"name":"a","version":"1.0.0"}').main, "index.paw");
  assert.throws(() => parseManifest("not json"), /not valid JSON/);
});

test("registry publish, resolve with backtracking, conflict, install, lockfile", () => {
  const reg = new Registry();
  reg.publish({ name: "b", version: "1.0.0" }, { "index.paw": "fn b() {}" });
  reg.publish({ name: "b", version: "1.5.0" }, { "index.paw": "fn b() { return 2 }" });
  reg.publish({ name: "b", version: "2.0.0" }, { "index.paw": "fn b() { return 3 }" });
  reg.publish({ name: "a", version: "1.0.0", dependencies: { b: "^1.0.0" } }, { "index.paw": "fn a() {}" });
  reg.publish({ name: "a", version: "1.1.0", dependencies: { b: "^2.0.0" } }, { "index.paw": "fn a() { return 2 }" });
  assert.throws(() => reg.publish({ name: "a", version: "1.0.0" }), /already exists/);
  assert.equal(reg.latest("b"), "2.0.0");
  assert.deepEqual(reg.resolve({ a: "^1.0.0", b: "^1.0.0" }), { a: "1.0.0", b: "1.5.0" });
  assert.throws(() => reg.resolve({ a: "=1.1.0", b: "^1.0.0" }), /conflict/);
  assert.throws(() => reg.resolve({ nope: "^1.0.0" }), /conflict/);
  const root = { name: "root", version: "0.1.0", dependencies: { a: "^1.0.0", b: "^1.0.0" } };
  const installed = reg.install(root);
  assert.ok(installed.files.has("paw_modules/a/index.paw"));
  assert.ok(installed.files.has("paw_modules/b/paw.json"));
  const lock = parseLockfile(serializeLockfile(installed.lockfile));
  assert.deepEqual(verifyLockfile(lock, reg), []);
  const tampered = structuredClone(lock);
  tampered.packages.b.integrity = "sha256-bad";
  assert.ok(verifyLockfile(tampered, reg).length > 0);
  const diff = diffLockfiles(lock, { packages: { a: { version: "1.1.0" }, c: { version: "1.0.0" } } });
  assert.equal(diff.added[0].name, "c");
  assert.equal(diff.removed[0].name, "b");
  assert.equal(diff.changed[0].name, "a");
  assert.ok(verifyChecksum("hello", checksum("hello")));
  reg.yank("b", "2.0.0");
  assert.equal(reg.latest("b"), "1.5.0");
  assert.equal(reg.search("b")[0].name, "b");
  const restored = Registry.fromJSON(JSON.parse(JSON.stringify(reg.toJSON())));
  assert.equal(restored.latest("a"), "1.1.0");
});

test("docgen extracts tags and renders markdown/html/json", () => {
  const src = [
    "/// Adds two numbers.",
    "/// More detail here.",
    "/// @param {num} a first operand",
    "/// @param b second operand",
    "/// @returns {num} the sum",
    "/// @example add(1, 2)",
    "fn add(a, b) { return a + b }",
    "/** A point. */",
    "struct Point { x, y }",
  ].join("\n");
  const docs = generateDocs(src);
  assert.equal(docs.entries.length, 2);
  assert.equal(docs.entries[0].doc.summary, "Adds two numbers.");
  assert.equal(docs.entries[0].params[0].type, "num");
  assert.ok(docs.markdown.includes("### add"));
  assert.ok(docs.markdown.includes("the sum"));
  assert.ok(JSON.parse(docs.json).length === 2);
  assert.deepEqual(checkDocs(src), []);
  assert.ok(checkDocs("fn f(x) { return x }").length >= 2);
  const parsed = parseDocComment("Hi\n@deprecated use other\n@since 1.0.0");
  assert.equal(parsed.deprecated, "use other");
  assert.equal(parsed.since, "1.0.0");
});

function openServer(src) {
  const server = new PawLspServer();
  const init = server.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { capabilities: {} } });
  assert.ok(init[0].result.capabilities.hoverProvider);
  const opened = server.handle({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: { textDocument: { uri: "file:///t.paw", text: src, version: 1 } },
  });
  return { server, opened };
}
function request(server, id, method, params) {
  const out = server.handle({ jsonrpc: "2.0", id, method, params });
  return out.find((m) => m.id === id);
}

test("lsp lifecycle, diagnostics, hover, definition, references, rename", () => {
  const src = "/// Adds.\nfn add(a, b) { return a + b }\nlet total = add(1, 2)\nprint(total + missing)\n";
  const { server, opened } = openServer(src);
  assert.equal(opened[0].method, "textDocument/publishDiagnostics");
  assert.ok(opened[0].params.diagnostics.some((d) => d.code === "undefined-var"));
  const uri = "file:///t.paw";
  const hover = request(server, 2, "textDocument/hover", { textDocument: { uri }, position: { line: 2, character: 13 } });
  assert.ok(hover.result.contents.value.includes("fn add(a, b)"));
  assert.ok(hover.result.contents.value.includes("Adds."));
  const def = request(server, 3, "textDocument/definition", { textDocument: { uri }, position: { line: 2, character: 13 } });
  assert.equal(def.result.range.start.line, 1);
  const refs = request(server, 4, "textDocument/references", {
    textDocument: { uri },
    position: { line: 2, character: 5 },
    context: { includeDeclaration: true },
  });
  assert.equal(refs.result.length, 2);
  const rename = request(server, 5, "textDocument/rename", {
    textDocument: { uri },
    position: { line: 2, character: 5 },
    newName: "sum",
  });
  const edited = applyTextEdits(src, rename.result.changes[uri]);
  assert.ok(edited.includes("let sum = add(1, 2)"));
  assert.ok(edited.includes("print(sum + missing)"));
  const bad = request(server, 6, "textDocument/rename", {
    textDocument: { uri },
    position: { line: 2, character: 5 },
    newName: "let",
  });
  assert.ok(bad.error);
});

test("lsp completion, symbols, formatting, signature, folding, highlight", () => {
  const src = "fn add(a, b) { return a + b }\nlet total = add(1, 2)\nprint(total)\n";
  const { server } = openServer(src);
  const uri = "file:///t.paw";
  const completion = request(server, 2, "textDocument/completion", { textDocument: { uri }, position: { line: 2, character: 0 } });
  const labels = completion.result.items.map((i) => i.label);
  assert.ok(labels.includes("add") && labels.includes("total") && labels.includes("print") && labels.includes("let"));
  const symbols = request(server, 3, "textDocument/documentSymbol", { textDocument: { uri } });
  assert.deepEqual(symbols.result.map((s) => s.name), ["add", "total"]);
  const workspace = request(server, 4, "workspace/symbol", { query: "add" });
  assert.equal(workspace.result[0].name, "add");
  const signature = request(server, 5, "textDocument/signatureHelp", { textDocument: { uri }, position: { line: 1, character: 19 } });
  assert.ok(signature.result.signatures[0].label.includes("add"));
  assert.equal(signature.result.activeParameter, 1);
  const folding = request(server, 6, "textDocument/foldingRange", { textDocument: { uri } });
  assert.ok(Array.isArray(folding.result));
  const highlight = request(server, 7, "textDocument/documentHighlight", { textDocument: { uri }, position: { line: 1, character: 5 } });
  assert.equal(highlight.result.length, 2);
  server.handle({
    jsonrpc: "2.0",
    method: "textDocument/didChange",
    params: { textDocument: { uri, version: 2 }, contentChanges: [{ text: "let   x=1\nprint(x)\n" }] },
  });
  const formatting = request(server, 8, "textDocument/formatting", { textDocument: { uri }, options: { tabSize: 2 } });
  assert.ok(formatting.result[0].newText.includes("let x = 1"));
  const unknown = request(server, 9, "textDocument/nope", {});
  assert.equal(unknown.error.code, -32601);
  server.handle({ jsonrpc: "2.0", id: 10, method: "shutdown", params: {} });
  assert.ok(server.shutdownRequested);
});

test("lsp framing reader handles split chunks", () => {
  const reader = new MessageReader();
  const wire = encodeMessage({ jsonrpc: "2.0", id: 1, method: "initialize" }) + encodeMessage({ jsonrpc: "2.0", method: "initialized" });
  assert.deepEqual(reader.push(wire.slice(0, 10)), []);
  const messages = reader.push(wire.slice(10));
  assert.equal(messages.length, 2);
  assert.equal(messages[0].method, "initialize");
});

test("interpreter evaluates programs", () => {
  const interp = new Interpreter();
  const value = interp.run([
    "fn fib(n) { if n < 2 { return n } return fib(n - 1) + fib(n - 2) }",
    "let xs = []",
    "for i in 0..<5 { push(xs, fib(i)) }",
    "let total = 0",
    "for x in xs { total += x }",
    "total",
  ].join("\n"));
  assert.equal(value, 7);
  const interp2 = new Interpreter();
  assert.equal(interp2.run('let s = "a${1 + 2}b"\ns'), "a3b");
  assert.equal(new Interpreter().run("enum E { Some(v), None }\nmatch Some(4) { Some(v) => v * 2, _ => 0 }"), 8);
  assert.equal(new Interpreter().run("try { throw \"x\" } catch (e) { e }"), "x");
  assert.throws(() => new Interpreter().run("const x = 1\nx = 2"), /const/);
});

test("repl multiline, history, commands, completions", () => {
  const repl = new Repl();
  assert.equal(repl.feed("let x = 20").complete, true);
  assert.equal(repl.feed("x + 22").display, "42");
  const partial = repl.feed("fn f(a) {");
  assert.equal(partial.complete, false);
  assert.equal(repl.feed("return a * 2").complete, false);
  assert.equal(repl.feed("}").complete, true);
  assert.equal(repl.feed("f(21)").display, "42");
  assert.ok(repl.feed(".help").output.length > 3);
  assert.ok(repl.feed(".vars").output.some((line) => line.startsWith("x:")));
  assert.ok(repl.feed(".search f(21)").output.length >= 1);
  assert.ok(repl.feed("missing + 1").error.includes("missing"));
  assert.ok(repl.completions("f").includes("f"));
  assert.equal(isCompleteInput("let x = (1"), false);
  assert.equal(isCompleteInput("let x = 1"), true);
  const history = new History(3);
  history.add("a");
  history.add("b");
  history.add("a");
  assert.equal(history.previous(), "a");
  assert.equal(history.previous(), "b");
  assert.equal(history.next(), "a");
  assert.deepEqual(History.deserialize(history.serialize()).entries, history.entries);
});
