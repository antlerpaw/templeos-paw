import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  GapBuffer, Rope, SearchSession, TERMINAL_HEIGHT, TERMINAL_WIDTH, TextEditor,
  buildSearchRegex, colorHex, countMatches, displayWidth, documentText,
  exportDocument, findAll, findAnchors, findLinks, findNext, findPrevious,
  findSprites, fromHtml, fromJSON, headingStyle, highlightLines,
  highlightToAnsi, highlightToHtml, importDocument, inlineText,
  layoutDocument, markMatchesInSpans, outline, paginateRows, parseColor,
  parseDolDoc, parseInline, renderAnsi, renderHtml, renderHtmlDocument,
  renderPlain, renderTerminal, replaceAll, replaceNext, safeHref,
  searchDocument, slugify, styleToAnsi, toDolDoc, toJSON, toMarkdown,
  toPlainText, tokenizePawLang, truncateText, wordCount, wrapSpans, wrapText,
} from '../src/doldoc/index.mjs';

const SAMPLE = [
  '# Sata Andagi',
  '',
  '$FG,YELLOW$Golden$FG$ and $BD$warm$BD$, see $LK,"the recipe","recipe.DD"$',
  'and [the clouds](https://example.com/clouds).',
  '',
  '## Ingredients',
  '',
  '- flour',
  '- sugar',
  '  - brown sugar',
  '- [x] oil',
  '- [ ] patience',
  '',
  '| Thing | Count |',
  '| :--- | ---: |',
  '| andagi | 12 |',
  '| clouds | 3 |',
  '',
  '```pawlang',
  'fn snack(n: i32) -> i32 {',
  '  // warm and round',
  '  return n * 2 + 0x10;',
  '}',
  '```',
  '',
  '> drifting slowly...',
  '',
  '$SP,"osaka",32,32$',
  '',
  '$TR,"Secret",ON$',
  'hidden *treasure*',
  '$/TR$',
].join('\n');

test('parser: headings, title meta, outline', () => {
  const doc = parseDolDoc(SAMPLE);
  assert.equal(doc.meta.title, 'Sata Andagi');
  assert.deepEqual(outline(doc).map((o) => [o.level, o.text]), [
    [1, 'Sata Andagi'],
    [2, 'Ingredients'],
  ]);
  assert.equal(slugify('Sata Andagi!'), 'sata-andagi');
});

test('parser: colours, flags, links, sprites, folds', () => {
  const doc = parseDolDoc(SAMPLE);
  const para = doc.children.find((b) => b.type === 'paragraph');
  const golden = para.children.find((c) => c.text === 'Golden');
  assert.equal(golden.style.fg, 'YELLOW');
  const warm = para.children.find((c) => c.text === 'warm');
  assert.equal(warm.style.bold, true);
  const links = findLinks(doc);
  assert.equal(links.length, 2);
  assert.equal(links[0].target, 'recipe.DD');
  assert.equal(links[1].target, 'https://example.com/clouds');
  assert.equal(findSprites(doc)[0].name, 'osaka');
  const fold = doc.children.find((b) => b.type === 'fold');
  assert.equal(fold.title, 'Secret');
  assert.equal(fold.expanded, true);
  assert.match(documentText(doc), /treasure/);
});

test('parser: nested lists and checkboxes', () => {
  const doc = parseDolDoc(SAMPLE);
  const list = doc.children.find((b) => b.type === 'list');
  assert.equal(list.ordered, false);
  assert.equal(list.items.length, 4);
  const nested = list.items[1].children.find((c) => c.type === 'list');
  assert.ok(nested);
  assert.equal(inlineText(nested.items[0].children), 'brown sugar');
  assert.equal(list.items[2].checked, true);
  assert.equal(list.items[3].checked, false);
});

test('parser: table alignments and cells', () => {
  const doc = parseDolDoc(SAMPLE);
  const table = doc.children.find((b) => b.type === 'table');
  assert.deepEqual(table.aligns, ['left', 'right']);
  assert.equal(inlineText(table.header[0]), 'Thing');
  assert.equal(inlineText(table.rows[0][1]), '12');
});

test('parser: setext headings, hr, quote, code, pagebreak', () => {
  const doc = parseDolDoc('Title\n=====\n\n---\n\n> hi\n> there\n\n$PB$\n\nafter\n');
  assert.deepEqual(doc.children.map((b) => b.type),
    ['heading', 'hr', 'quote', 'pagebreak', 'paragraph']);
  assert.equal(doc.children[0].level, 1);
});

test('parser: warnings for bad colour, unknown command, unclosed fence', () => {
  const doc = parseDolDoc('$FG,NOPE$x $ZZ,1$\n\n```pawlang\nnever closed');
  const codes = doc.warnings.map((w) => w.code);
  assert.ok(codes.includes('bad-color'));
  assert.ok(codes.includes('unknown-command'));
  assert.ok(codes.includes('unclosed-fence'));
});

test('parser: escapes, literal dollars, anchors, alignment', () => {
  const doc = parseDolDoc('$CE$$AN,"top"$price: $$5 \\$FG$ not a command');
  const para = doc.children[0];
  assert.equal(para.align, 'center');
  assert.match(inlineText(para.children), /price: \$5 \$FG\$ not a command/);
  assert.equal(findAnchors(doc)[0].name, 'top');
});

test('parser: chained commands and markdown emphasis', () => {
  const { children } = parseInline('$FG,RED+BG,BLUE+BD$hot$RESET$ **bold** *soft* `code` ~~gone~~');
  assert.equal(children[0].style.fg, 'RED');
  assert.equal(children[0].style.bg, 'BLUE');
  assert.equal(children[0].style.bold, true);
  assert.equal(children.find((c) => c.text === 'bold').style.bold, true);
  assert.equal(children.find((c) => c.text === 'soft').style.italic, true);
  assert.equal(children.find((c) => c.text === 'code').type, 'code');
  assert.equal(children.find((c) => c.text === 'gone').style.strike, true);
});

test('parser: ordered list, definition list, dol heading', () => {
  const doc = parseDolDoc('$H2$Steps\n\n3. one\n4. two\n\nTerm\n: the meaning\n');
  assert.equal(doc.children[0].type, 'heading');
  assert.equal(doc.children[0].level, 2);
  assert.equal(doc.children[1].ordered, true);
  assert.equal(doc.children[1].start, 3);
  assert.equal(doc.children[2].type, 'definitionList');
  assert.equal(inlineText(doc.children[2].items[0].definitions[0]), 'the meaning');
});

test('colours: aliases, indices, ansi, heading styles', () => {
  assert.equal(parseColor('light blue'), 'LTBLUE');
  assert.equal(parseColor(14), 'YELLOW');
  assert.equal(parseColor('nope'), null);
  assert.equal(colorHex('YELLOW'), '#ffff55');
  assert.match(styleToAnsi({ fg: 'RED', bold: true }), /\x1b\[0;1;31m/);
  assert.equal(headingStyle(1).bg, 'BLUE');
  assert.equal(headingStyle(99).fg, headingStyle(6).fg);
});

test('wrap: words, long words, indent, wide chars', () => {
  assert.deepEqual(wrapText('one two three four', 7), ['one two', 'three', 'four']);
  assert.deepEqual(wrapText('abcdefghij', 4), ['abcd', 'efgh', 'ij']);
  assert.equal(displayWidth('あいう'), 6);
  assert.equal(truncateText('abcdefgh', 5), 'abcd…');
  const lines = wrapSpans(
    [{ text: 'alpha beta gamma', style: {} }],
    { width: 12, indent: 2, hangingIndent: 2 },
  );
  assert.ok(lines.every((l) => l.map((s) => s.text).join('').length <= 12));
});

test('terminal: 80x30 grid, links hit-test, pagination', () => {
  const doc = parseDolDoc(SAMPLE);
  const view = renderTerminal(doc);
  assert.equal(view.width, TERMINAL_WIDTH);
  assert.equal(view.height, TERMINAL_HEIGHT);
  assert.equal(view.cells.length, 30);
  assert.equal(view.cells[0].length, 80);
  assert.match(view.text, /Sata Andagi/);
  assert.match(view.text, /│ andagi/);
  assert.ok(view.links.some((l) => l.target === 'recipe.DD'));
  const link = view.links[0];
  assert.equal(view.screen.linkAt(link.row, link.col).target, link.target);
  assert.ok(view.ansi.includes('\x1b['));

  const long = parseDolDoc(Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n\n'));
  const pages = paginateRows(layoutDocument(long, { width: 80 }), 30);
  assert.ok(pages.length >= 3);
  const page2 = renderTerminal(long, { page: 1 });
  assert.equal(page2.page, 1);
  assert.match(page2.text, /line 15/);
  const scrolled = renderTerminal(long, { scroll: 10 });
  assert.match(scrolled.text, /line 5/);
});

test('terminal: plain and ansi renderers, table borders, sprite box', () => {
  const doc = parseDolDoc(SAMPLE);
  const plain = renderPlain(doc, { width: 60 });
  assert.match(plain, /┌/);
  assert.match(plain, /sprite/);
  assert.match(plain, /\[x\] oil/);
  assert.ok(plain.split('\n').every((line) => displayWidth(line) <= 60));
  assert.match(renderAnsi(doc), /\x1b\[0/);
  assert.ok(wordCount(doc) > 20);
});

test('html: semantic markup, escaping, safe hrefs, standalone doc', () => {
  const doc = parseDolDoc('# A <b> & "c"\n\n[x](javascript:alert(1)) and $LK,"y","ok.DD"$\n\n- [x] done\n');
  const html = renderHtml(doc);
  assert.match(html, /<h1 id="a-b-c">A &lt;b&gt; &amp; &quot;c&quot;<\/h1>/);
  assert.match(html, /href="#blocked"/);
  assert.match(html, /href="ok\.DD"/);
  assert.match(html, /type="checkbox" disabled checked/);
  assert.equal(safeHref('https://example.com'), 'https://example.com');
  const full = renderHtmlDocument(parseDolDoc(SAMPLE));
  assert.match(full, /<!DOCTYPE html>/);
  assert.match(full, /<title>Sata Andagi<\/title>/);
  assert.match(full, /tok-keyword/);
  assert.match(full, /<table class="doldoc-table">/);
});

test('highlight: token kinds cover the source exactly', () => {
  const source = 'fn bake(n: i32) -> string { // hi\n  return "sata" + \'x\';\n}';
  const tokens = tokenizePawLang(source);
  assert.equal(tokens.map((t) => t.text).join(''), source);
  const kinds = new Map(tokens.map((t) => [t.text, t.kind]));
  assert.equal(kinds.get('fn'), 'keyword');
  assert.equal(kinds.get('i32'), 'type');
  assert.equal(kinds.get('bake'), 'function');
  assert.equal(kinds.get('"sata"'), 'string');
  assert.ok(tokens.some((t) => t.kind === 'comment'));
  assert.match(highlightToHtml(source), /tok-keyword/);
  assert.ok(highlightToAnsi(source).includes('\x1b['));
  const lines = highlightLines(source);
  assert.equal(lines.length, 3);
});

test('rope: insert/delete/slice/lines/positions', () => {
  const rope = Rope.fromText('hello\nworld');
  rope.insert(5, ' big');
  assert.equal(rope.toString(), 'hello big\nworld');
  rope.delete(0, 6);
  assert.equal(rope.toString(), 'big\nworld');
  assert.equal(rope.slice(4, 9), 'world');
  assert.equal(rope.lineCount, 2);
  assert.equal(rope.lineAt(1), 'world');
  assert.deepEqual(rope.positionAt(4), { line: 1, col: 0 });
  assert.equal(rope.offsetAt(1, 3), 7);
  const big = Rope.fromText('x'.repeat(5000));
  big.insert(2500, 'YY');
  assert.equal(big.length, 5002);
  assert.equal(big.slice(2499, 2503), 'xYYx');
  assert.ok(big.depth < 100);
});

test('gap buffer: edits around a moving gap', () => {
  const gap = new GapBuffer('abc');
  gap.insert(1, 'XY');
  assert.equal(gap.toString(), 'aXYbc');
  gap.delete(0, 2);
  assert.equal(gap.toString(), 'Ybc');
  gap.append('\nline2');
  assert.equal(gap.lineAt(1), 'line2');
  assert.equal(gap.charAt(0), 'Y');
  assert.equal(gap.toRope().toString(), gap.toString());
  const grown = new GapBuffer('', 8);
  grown.insert(0, 'z'.repeat(100));
  assert.equal(grown.length, 100);
});

test('editor: typing coalesces, undo/redo, selection', () => {
  const editor = new TextEditor('');
  for (const ch of 'hello') editor.handleKey(ch);
  assert.equal(editor.text, 'hello');
  assert.equal(editor.undoStack.length, 1);
  editor.undo();
  assert.equal(editor.text, '');
  editor.redo();
  assert.equal(editor.text, 'hello');
  editor.select(0, 5);
  assert.equal(editor.selectedText(), 'hello');
  editor.insert('bye');
  assert.equal(editor.text, 'bye');
  editor.undo();
  assert.equal(editor.text, 'hello');
});

test('editor: movement, home/end, word ops, keys', () => {
  const editor = new TextEditor('  alpha beta\ngamma delta');
  editor.moveDocumentEnd();
  editor.handleKey('ctrl+ArrowLeft');
  assert.equal(editor.wordAt().text, 'delta');
  editor.moveHome();
  assert.equal(editor.cursorCol, 0);
  editor.moveHome();
  editor.moveUp();
  editor.moveHome();
  assert.equal(editor.cursorCol, 2);
  editor.moveEnd();
  assert.equal(editor.cursorCol, '  alpha beta'.length);
  editor.handleKey('shift+ArrowLeft');
  assert.equal(editor.selectedText(), 'a');
  editor.handleKey('ctrl+a');
  assert.equal(editor.selectedText(), editor.text);
  editor.handleKey('Escape');
  assert.equal(editor.hasSelection, false);
});

test('editor: newline auto-indent, backspace indent, duplicate/move line', () => {
  const editor = new TextEditor('fn x() {');
  editor.moveDocumentEnd();
  editor.insertNewline();
  assert.equal(editor.text, 'fn x() {\n    ');
  editor.backspace();
  assert.equal(editor.text, 'fn x() {\n');
  const braced = new TextEditor('fn x() {}');
  braced.moveTo(8);
  braced.insertNewline();
  assert.equal(braced.text, 'fn x() {\n    \n}');
  const lines = new TextEditor('one\ntwo\nthree');
  lines.goToLine(1);
  lines.duplicateLine();
  assert.equal(lines.text, 'one\ntwo\ntwo\nthree');
  lines.moveLine(1);
  assert.equal(lines.text, 'one\ntwo\nthree\ntwo');
  lines.undo();
  assert.equal(lines.text, 'one\ntwo\ntwo\nthree');
});

test('editor: indent/outdent, comment toggle, clipboard, delete line', () => {
  const editor = new TextEditor('a\nb\nc');
  editor.selectAll();
  editor.indentSelection();
  assert.equal(editor.text, '    a\n    b\n    c');
  editor.indentSelection(true);
  assert.equal(editor.text, 'a\nb\nc');
  editor.goToLine(0);
  editor.toggleComment();
  assert.equal(editor.lineAt(0), '// a');
  editor.toggleComment();
  assert.equal(editor.lineAt(0), 'a');
  editor.goToLine(1);
  assert.equal(editor.copy(), 'b\n');
  editor.cut();
  assert.equal(editor.text, 'a\nc');
  editor.paste();
  assert.match(editor.text, /b/);
});

test('editor: find/replace integration and view', () => {
  const editor = new TextEditor('cat dog cat');
  const match = editor.findAndSelect('cat');
  assert.equal(match.start, 0);
  assert.equal(editor.selectedText(), 'cat');
  assert.equal(editor.replaceSelectionOrNext('cat', 'fox'), 1);
  assert.equal(editor.text, 'fox dog cat');
  assert.equal(editor.replaceAllInDocument('cat|dog', 'pet', { regex: true }), 2);
  assert.equal(editor.text, 'fox pet pet');
  editor.undo();
  assert.equal(editor.text, 'fox dog cat');
  const view = editor.view(2);
  assert.equal(view.rows.length, 1);
  assert.match(editor.statusLine(), /Ln 1/);
});

test('search: literal, regex groups, whole word, wrap-around', () => {
  assert.equal(countMatches('Cat cat CAT', 'cat'), 3);
  assert.equal(countMatches('Cat cat', 'cat', { caseSensitive: true }), 1);
  assert.equal(countMatches('cat scatter cat', 'cat', { wholeWord: true }), 2);
  const matches = findAll('a1 b22', '([a-z])(\\d+)', { regex: true });
  assert.deepEqual(matches.map((m) => m.groups), [['a', '1'], ['b', '22']]);
  assert.equal(findNext('x x', 'x', 3).wrapped, true);
  assert.equal(findPrevious('x x', 'x', 0).start, 2);
  assert.throws(() => buildSearchRegex('(', { regex: true }), SyntaxError);
});

test('search: replace all/next with group expansion', () => {
  const swapped = replaceAll('2026-12-26', '(\\d+)-(\\d+)-(\\d+)', '$3/$2/$1', { regex: true });
  assert.equal(swapped.text, '26/12/2026');
  assert.equal(swapped.count, 1);
  const literal = replaceAll('a.b a.b', 'a.b', '$1');
  assert.equal(literal.text, '$1 $1');
  const next = replaceNext('one one', 'one', 'two', 1);
  assert.equal(next.text, 'one two');
});

test('search: session and document search', () => {
  const session = new SearchSession('paw paw paw');
  session.setQuery('paw');
  assert.equal(session.count, 3);
  assert.equal(session.status(), '1/3');
  session.next();
  assert.equal(session.current().start, 4);
  session.previous();
  session.previous();
  assert.equal(session.current().start, 8);
  session.setQuery('(', { regex: true });
  assert.ok(session.error);

  const doc = parseDolDoc(SAMPLE);
  const results = searchDocument(doc, 'andagi', { caseSensitive: false });
  assert.ok(results.length >= 2);
  const spans = markMatchesInSpans([{ text: 'a cat here', style: {} }], 'cat');
  assert.equal(spans.find((s) => s.match).text, 'cat');
});

test('serialize: DolDoc round-trip preserves structure', () => {
  const doc = parseDolDoc(SAMPLE);
  const source = toDolDoc(doc);
  const again = parseDolDoc(source);
  assert.equal(again.meta.title, 'Sata Andagi');
  assert.deepEqual(again.children.map((b) => b.type), doc.children.map((b) => b.type));
  assert.equal(findLinks(again).length, 2);
  assert.match(documentText(again), /brown sugar/);
  assert.match(source, /\$LK,"the recipe","recipe\.DD"\$/);
});

test('serialize: markdown, plain text, JSON round-trip and validation', () => {
  const doc = parseDolDoc(SAMPLE);
  const md = toMarkdown(doc);
  assert.match(md, /^# Sata Andagi/m);
  assert.match(md, /\[the clouds\]\(https:\/\/example\.com\/clouds\)/);
  assert.match(md, /\| Thing \| Count \|/);
  assert.match(toPlainText(doc), /Ingredients/);
  const revived = fromJSON(toJSON(doc));
  assert.deepEqual(revived.children.map((b) => b.type), doc.children.map((b) => b.type));
  assert.equal(inlineText(revived.children.find((b) => b.type === 'table').rows[0][0]), 'andagi');
  assert.throws(() => fromJSON('{"format":"nope","children":[]}'), TypeError);
  assert.throws(
    () => fromJSON({ format: 'doldoc-ast', children: [{ type: 'banana' }] }),
    TypeError,
  );
});

test('serialize: HTML import and format dispatch', () => {
  const doc = parseDolDoc(SAMPLE);
  const html = exportDocument(doc, 'html');
  assert.equal(html.extension, '.html');
  const imported = importDocument(html.content, 'page.html');
  assert.equal(imported.meta.title, 'Sata Andagi');
  assert.ok(imported.children.some((b) => b.type === 'table'));
  assert.ok(imported.children.some((b) => b.type === 'list'));
  assert.ok(findLinks(imported).some((l) => l.target === 'recipe.DD'));
  const fromMd = importDocument('# Hi\n\ntext\n', 'note.md');
  assert.equal(fromMd.meta.title, 'Hi');
  assert.throws(() => exportDocument(doc, 'pdf'), RangeError);
  const manual = fromHtml('<h1>T</h1><p>a <strong>b</strong> <a href="x.DD">c</a></p>');
  assert.equal(inlineText(manual.children[1].children), 'a b c');
  assert.equal(manual.children[1].children.find((c) => c.text === 'b').style.bold, true);
});
