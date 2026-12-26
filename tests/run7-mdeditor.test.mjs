import test from "node:test";
import assert from "node:assert/strict";
import {
  EditorBuffer,
  MarkdownEditor,
  Rope,
  Selection,
  buildOutline,
  countSyllables,
  createEditor,
  decodeEntities,
  documentStats,
  escapeHtml,
  exportHtmlDocument,
  exportText,
  extractLinks,
  findByType,
  formatMarkdown,
  highlightCode,
  lintMarkdown,
  markdownToHtml,
  markdownToText,
  outlineToHtml,
  outlineToMarkdown,
  parseMarkdown,
  plainText,
  readability,
  sanitizeHtml,
  sanitizeUrl,
  serializeMarkdown,
  slugify,
  tokenizeCode,
  validateNode,
  wordCount,
} from "../src/mdeditor/index.mjs";

test("headings atx setext and ids dedup", () => {
  const html = markdownToHtml("# Hello World\n\n## Hello World\n\nSetext\n======\n\nSub\n---\n");
  assert.match(html, /<h1 id="hello-world">Hello World<\/h1>/);
  assert.match(html, /<h2 id="hello-world-1">/);
  assert.match(html, /<h1 id="setext">Setext<\/h1>/);
  assert.match(html, /<h2 id="sub">Sub<\/h2>/);
});

test("inline formatting", () => {
  const html = markdownToHtml("**bold** *em* ***both*** ~~gone~~ ==mark== H~2~O x^2^ `code`");
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>em<\/em>/);
  assert.match(html, /<strong><em>both<\/em><\/strong>/);
  assert.match(html, /<del>gone<\/del>/);
  assert.match(html, /<mark>mark<\/mark>/);
  assert.match(html, /H<sub>2<\/sub>O/);
  assert.match(html, /x<sup>2<\/sup>/);
  assert.match(html, /<code>code<\/code>/);
});

test("underscore emphasis not intraword", () => {
  assert.equal(markdownToHtml("snake_case_name"), "<p>snake_case_name</p>");
  assert.match(markdownToHtml("_em_ and __strong__"), /<em>em<\/em> and <strong>strong<\/strong>/);
});

test("links images references autolinks bare urls", () => {
  const md = '[a](https://x.test "T") ![alt](img.png) [ref][r] [shortcut] <https://auto.test> <me@example.com> visit https://bare.test/path.\n\n[r]: https://ref.test\n[shortcut]: https://s.test\n';
  const html = markdownToHtml(md);
  assert.match(html, /href="https:\/\/x\.test" title="T"/);
  assert.match(html, /<img src="img\.png" alt="alt">/);
  assert.match(html, /href="https:\/\/ref\.test"/);
  assert.match(html, /href="https:\/\/s\.test"/);
  assert.match(html, /href="https:\/\/auto\.test"/);
  assert.match(html, /href="mailto:me@example\.com"/);
  assert.match(html, /href="https:\/\/bare\.test\/path"/);
  assert.doesNotMatch(html, /bare\.test\/path\./);
});

test("escapes entities code span", () => {
  const html = markdownToHtml("\\*not em\\* &amp; &copy; &#65; `a < b`");
  assert.match(html, /\*not em\*/);
  assert.match(html, /&amp; \u00a9 A/);
  assert.match(html, /<code>a &lt; b<\/code>/);
  assert.equal(decodeEntities("&lt;x&gt;"), "<x>");
});

test("lists nested ordered task", () => {
  const html = markdownToHtml("- one\n- [x] done\n- [ ] open\n  - nested\n\n3. three\n4. four\n");
  assert.match(html, /contains-task-list/);
  assert.match(html, /type="checkbox" disabled checked/);
  assert.match(html, /type="checkbox" disabled>/);
  assert.match(html, /nested/);
  assert.match(html, /<ol start="3">/);
});

test("blockquote thematic break hard break", () => {
  const html = markdownToHtml("> quoted **text**\n> more\n\n---\n\nline one  \nline two\n");
  assert.match(html, /<blockquote>/);
  assert.match(html, /<hr>/);
  assert.match(html, /line one<br>/);
});

test("fenced and indented code with highlight", () => {
  const html = markdownToHtml("```js\nconst x = \"hi\"; // note\n```\n\n    indented <code>\n");
  assert.match(html, /language-javascript/);
  assert.match(html, /tok-keyword">const</);
  assert.match(html, /tok-string">&quot;hi&quot;</);
  assert.match(html, /tok-comment">\/\/ note</);
  assert.match(html, /indented &lt;code&gt;/);
  const tokens = tokenizeCode("def f(x):\n    return x + 1 # hi", "python");
  assert.ok(tokens.some((t) => t.type === "keyword" && t.value === "def"));
  assert.ok(tokens.some((t) => t.type === "comment"));
  assert.match(highlightCode('{"a": 1}', "json"), /tok-property/);
});

test("tables alignment escaped pipe inline", () => {
  const html = markdownToHtml("| Name | Score | Mid |\n|:-----|------:|:---:|\n| **a\\|b** | 42 | x |\n| c | 7 |\n");
  assert.match(html, /<th align="left">Name<\/th>/);
  assert.match(html, /<th align="right">Score<\/th>/);
  assert.match(html, /<th align="center">Mid<\/th>/);
  assert.match(html, /<strong>a\|b<\/strong>/);
  assert.match(html, /<td align="center"><\/td>/);
});

test("footnotes defined undefined ordering", () => {
  const html = markdownToHtml("b[^b] a[^a] missing[^no]\n\n[^a]: Alpha\n[^b]: Beta\n");
  assert.match(html, /id="fn-b"/);
  assert.ok(html.indexOf('id="fn-b"') < html.indexOf('id="fn-a"'));
  assert.match(html, /\[\^no\]/);
  assert.match(html, /footnote-backref/);
});

test("frontmatter parsed and not rendered", () => {
  const doc = parseMarkdown("---\ntitle: My Doc\ntags: [a, b]\ndraft: false\ncount: 3\n---\n\n# Hi\n");
  assert.equal(doc.frontmatter.title, "My Doc");
  assert.deepEqual(doc.frontmatter.tags, ["a", "b"]);
  assert.equal(doc.frontmatter.draft, false);
  assert.equal(doc.frontmatter.count, 3);
  assert.doesNotMatch(markdownToHtml("---\ntitle: X\n---\n\n# Hi"), /title: X/);
});

test("sanitization blocks script javascript handlers", () => {
  const html = markdownToHtml('[x](javascript:alert(1)) <script>alert(1)</script> <b onclick="evil()">bold</b> <a href="javascript:evil()">link</a>');
  assert.doesNotMatch(html, /javascript:/);
  assert.doesNotMatch(html, /<script/);
  assert.doesNotMatch(html, /onclick/);
  assert.match(html, /<b>bold<\/b>/);
  assert.equal(sanitizeUrl("javascript:alert(1)"), "");
  assert.equal(sanitizeUrl("https://ok.test"), "https://ok.test");
  assert.equal(sanitizeUrl("#anchor"), "#anchor");
  assert.match(sanitizeHtml('<div class="ok" style="x"><script>bad</script>hi</div>'), /<div class="ok">hi<\/div>/);
  assert.equal(escapeHtml("<a>"), "&lt;a&gt;");
});

test("html block sanitized allowed kept", () => {
  const html = markdownToHtml("<div>\n<p>raw</p>\n</div>\n\n<script>\nalert(1)\n</script>\n");
  assert.match(html, /<div>/);
  assert.match(html, /raw/);
  assert.doesNotMatch(html, /alert/);
});

test("definition list and math block", () => {
  const html = markdownToHtml("Term\n: Definition here\n\n$$\nx^2 + y^2\n$$\n");
  assert.match(html, /<dl>/);
  assert.match(html, /<dt>Term<\/dt>/);
  assert.match(html, /<dd>Definition here<\/dd>/);
  assert.match(html, /math-display/);
});

test("ast walk validate plain text", () => {
  const doc = parseMarkdown("# T\n\npara [l](https://x.test)\n\n- a\n- b\n");
  assert.deepEqual(validateNode(doc), []);
  assert.equal(findByType(doc, "heading").length, 1);
  assert.equal(findByType(doc, "listItem").length, 2);
  assert.match(plainText(doc), /para l/);
  assert.deepEqual(extractLinks(doc).map((l) => l.url), ["https://x.test"]);
});

test("outline toc markdown html", () => {
  const doc = parseMarkdown("# A\n\n## B\n\n### C\n\n## D\n");
  const outline = buildOutline(doc);
  assert.equal(outline.flat.length, 4);
  assert.equal(outline.tree[0].children.length, 2);
  assert.equal(outline.tree[0].children[0].children[0].text, "C");
  assert.match(outlineToMarkdown(outline), /- \[A\]\(#a\)\n {2}- \[B\]\(#b\)/);
  assert.match(outlineToHtml(outline), /<nav class="toc">/);
  assert.equal(slugify("Héllo, World!"), "hello-world");
});

test("word count readability stats", () => {
  const md = "# Title\n\nThe cat sat on the mat. The dog ran fast.\n\n- [x] done\n- [ ] open\n\n```js\nlet x = 1;\n```\n";
  const words = wordCount(md);
  assert.ok(words.words >= 10);
  assert.equal(words.headings, 1);
  assert.equal(words.codeBlocks, 1);
  assert.ok(words.readingTimeMinutes > 0);
  const read = readability(md);
  assert.ok(read.fleschReadingEase > 50);
  assert.equal(read.words, words.words);
  assert.ok(countSyllables("beautiful") >= 3);
  const stats = documentStats(md);
  assert.deepEqual(stats.tasks, { total: 2, done: 1, open: 1 });
  assert.equal(stats.codeLanguages.js, 1);
});

test("lint catches problems", () => {
  const issues = lintMarkdown("# A\n\n### Skip\n\n![](x.png) [x](javascript:evil) TODO fix\n\nnote[^missing]\n");
  const rules = issues.map((i) => i.rule);
  assert.ok(rules.includes("heading-increment"));
  assert.ok(rules.includes("image-alt"));
  assert.ok(rules.includes("unsafe-url"));
  assert.ok(rules.includes("todo"));
  assert.ok(rules.includes("undefined-footnote"));
});

test("rope operations lines positions", () => {
  const rope = new Rope("hello\nworld\n");
  assert.equal(rope.length, 12);
  assert.equal(rope.lineCount, 3);
  assert.equal(rope.getLine(1), "world");
  rope.insert(5, "!");
  assert.equal(rope.toString(), "hello!\nworld\n");
  rope.delete(0, 6);
  assert.equal(rope.toString(), "\nworld\n");
  rope.replace(1, 6, "there");
  assert.equal(rope.toString(), "\nthere\n");
  assert.deepEqual(rope.offsetToPosition(3), { line: 1, column: 2, offset: 3 });
  assert.equal(rope.positionToOffset(1, 2), 3);
  const big = new Rope("x".repeat(5000));
  big.insert(2500, "Y");
  assert.equal(big.charAt(2500), "Y");
  assert.equal(big.length, 5001);
  assert.ok(big.leafCount() > 1);
});

test("editor insert selection undo redo", () => {
  const buf = new EditorBuffer("hello world");
  buf.setSelection(6, 11);
  assert.equal(buf.selectedText(), "world");
  buf.insert("there");
  assert.equal(buf.text, "hello there");
  assert.equal(buf.cursor, 11);
  assert.equal(buf.undo(), true);
  assert.equal(buf.text, "hello world");
  assert.equal(buf.redo(), true);
  assert.equal(buf.text, "hello there");
  buf.selectAll();
  buf.backspace();
  assert.equal(buf.text, "");
  buf.undo();
  assert.equal(buf.text, "hello there");
});

test("editor typing coalesces undo", () => {
  const buf = new EditorBuffer("");
  buf.type("h");
  buf.type("i");
  assert.equal(buf.text, "hi");
  buf.undo();
  assert.equal(buf.text, "");
  buf.redo();
  assert.equal(buf.text, "hi");
});

test("editor movement word line home end", () => {
  const buf = new EditorBuffer("  foo bar\nsecond line");
  buf.setCursor(2);
  buf.moveWordRight();
  assert.equal(buf.cursor, 5);
  buf.moveWordLeft();
  assert.equal(buf.cursor, 2);
  buf.moveDown();
  assert.equal(buf.cursorPosition().line, 1);
  buf.moveHome();
  assert.equal(buf.cursorPosition().column, 0);
  buf.moveEnd();
  assert.equal(buf.cursorPosition().column, 11);
  buf.selectWordAt(3);
  assert.equal(buf.selectedText(), "foo");
});

test("editor find replace regex whole word", () => {
  const buf = new EditorBuffer("cat cats cat CAT");
  assert.equal(buf.countMatches("cat"), 4);
  assert.equal(buf.countMatches("cat", { wholeWord: true }), 3);
  assert.equal(buf.countMatches("cat", { caseSensitive: true }), 3);
  const first = buf.find("cat", { from: 0 });
  assert.equal(first.start, 0);
  assert.equal(buf.selectedText(), "cat");
  assert.equal(buf.replaceAll("cat", "dog", { wholeWord: true }), 3);
  assert.equal(buf.text, "dog cats dog dog");
  buf.undo();
  assert.equal(buf.text, "cat cats cat CAT");
  const buf2 = new EditorBuffer("a1 b22 c333");
  assert.equal(buf2.replaceAll("(\\d+)", "[$1]", { regex: true }), 3);
  assert.equal(buf2.text, "a[1] b[22] c[333]");
});

test("editor indent outdent line ops wrap", () => {
  const buf = new EditorBuffer("one\ntwo\nthree");
  buf.setSelection(0, 7);
  buf.indentSelection();
  assert.equal(buf.text, "  one\n  two\nthree");
  buf.outdentSelection();
  assert.equal(buf.text, "one\ntwo\nthree");
  buf.setCursor(1);
  buf.duplicateLine();
  assert.equal(buf.text, "one\none\ntwo\nthree");
  buf.moveLineDown();
  assert.equal(buf.text, "one\ntwo\none\nthree");
  buf.deleteLine();
  assert.equal(buf.text, "one\ntwo\nthree");
  buf.setSelection(0, 3);
  assert.equal(buf.toggleWrap("**"), true);
  assert.equal(buf.text, "**one**\ntwo\nthree");
  assert.equal(buf.toggleWrap("**"), false);
  assert.equal(buf.text, "one\ntwo\nthree");
});

test("editor newline continues list and quote", () => {
  const buf = new EditorBuffer("- item");
  buf.setCursor(6);
  buf.insertNewline();
  assert.equal(buf.text, "- item\n- ");
  const buf2 = new EditorBuffer("1. first");
  buf2.setCursor(8);
  buf2.insertNewline();
  assert.equal(buf2.text, "1. first\n2. ");
  const buf3 = new EditorBuffer("- [x] done");
  buf3.setCursor(10);
  buf3.insertNewline();
  assert.equal(buf3.text, "- [x] done\n- [ ] ");
  const buf4 = new EditorBuffer("- ");
  buf4.setCursor(2);
  buf4.insertNewline();
  assert.equal(buf4.text, "");
});

test("editor bookmarks dirty snapshot transaction", () => {
  const buf = new EditorBuffer("alpha beta");
  assert.equal(buf.isDirty, false);
  const id = buf.addBookmark(6, "beta");
  buf.setCursor(0);
  buf.insert("X ");
  assert.equal(buf.isDirty, true);
  assert.equal(buf.listBookmarks()[0].offset, 8);
  assert.equal(buf.goToBookmark(id), true);
  assert.equal(buf.cursor, 8);
  buf.markSaved();
  assert.equal(buf.isDirty, false);
  const snap = buf.snapshot();
  buf.transact(() => {
    buf.setCursor(0);
    buf.insert("A");
    buf.insert("B");
  });
  buf.undo();
  assert.equal(buf.text, snap.text);
  buf.setText("changed");
  buf.restore(snap);
  assert.equal(buf.text, snap.text);
});

test("selection class", () => {
  const sel = new Selection(10, 4);
  assert.equal(sel.start, 4);
  assert.equal(sel.end, 10);
  assert.equal(sel.length, 6);
  assert.equal(sel.direction, "backward");
  assert.equal(sel.isEmpty, false);
});

test("export html document text json-ish", () => {
  const md = "---\ntitle: Doc Title\nauthor: Osaka\n---\n\n# Head\n\nBody **text**.\n";
  const html = exportHtmlDocument(md, { toc: true, theme: "dark" });
  assert.match(html, /<!DOCTYPE html>/);
  assert.match(html, /<title>Doc Title<\/title>/);
  assert.match(html, /name="author" content="Osaka"/);
  assert.match(html, /class="toc"/);
  assert.match(html, /--md-bg: #16161e/);
  const text = exportText("# Head\n\nBody [link](https://x.test) and ![alt](i.png).\n\n- a\n- [x] b\n");
  assert.match(text, /Head/);
  assert.match(text, /link \(https:\/\/x\.test\)/);
  assert.match(text, /\[Image: alt\]/);
  assert.match(text, /- \[x\] b/);
  assert.equal(markdownToText("**bold** plain"), "bold plain");
});

test("markdown serialize roundtrip", () => {
  const md = "# Title\n\nPara **bold** and [link](https://x.test).\n\n- one\n- [x] done\n\n| A | B |\n|---|---:|\n| 1 | 2 |\n\n```js\nlet x = 1;\n```\n";
  const serialized = serializeMarkdown(parseMarkdown(md));
  assert.match(serialized, /# Title/);
  assert.match(serialized, /\*\*bold\*\*/);
  assert.match(serialized, /- \[x\] done/);
  assert.match(serialized, /\| A \| B \|/);
  assert.match(serialized, /```js/);
  const again = serializeMarkdown(parseMarkdown(serialized));
  assert.equal(again, serialized);
  assert.equal(formatMarkdown("#   Hi\n\n\ntext"), "# Hi\n\ntext\n");
});

test("MarkdownEditor facade", () => {
  const editor = createEditor("# Hi\n\n- [ ] task\n\nhello world hello");
  assert.ok(editor instanceof MarkdownEditor);
  assert.match(editor.html(), /<h1 id="hi">Hi<\/h1>/);
  assert.match(editor.tocMarkdown(), /\[Hi\]\(#hi\)/);
  assert.ok(editor.words().words > 3);
  assert.ok(editor.readability().words > 0);
  assert.equal(editor.replaceAll("hello", "bye"), 2);
  assert.match(editor.source, /bye world bye/);
  editor.undo();
  assert.match(editor.source, /hello world hello/);
  editor.buffer.setCursor(editor.source.indexOf("- [ ]") + 3);
  assert.equal(editor.toggleTask(), true);
  assert.match(editor.source, /- \[x\] task/);
  editor.buffer.setSelection(2, 4);
  editor.toggleBold();
  assert.match(editor.source, /# \*\*Hi\*\*/);
  const editor2 = createEditor("");
  editor2.insertTable(2, 1);
  assert.match(editor2.source, /\| Column 1 \| Column 2 \|/);
  assert.match(editor2.html(), /<table>/);
});
