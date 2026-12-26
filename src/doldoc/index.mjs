// DolDoc module: parser, terminal (80x30) and HTML renderers, text editor
// (rope + gap buffer, undo/redo), search/replace, PawLang highlighting,
// word wrap, and export/import. See each file for its own documentation.

export {
  PALETTE, DEFAULT_STYLE, HEADING_STYLES, LINK_STYLE, CODE_STYLE, QUOTE_STYLE,
  parseColor, isColorName, colorByName, colorByIndex, colorIndex, colorHex,
  ansiFgCode, ansiBgCode, makeStyle, mergeStyle, styleEquals, isDefaultStyle,
  styleKey, resolveStyle, styleToAnsi, ANSI_RESET, styleToCss, styleClasses,
  paletteCss, luminance, contrastForeground, headingStyle,
} from './colors.mjs';

export {
  parseDolDoc, parseInline, splitArgs, findCommandEnd, splitTableRow,
  mergeInline, inlineText, blockText, documentText, walk, findLinks,
  findAnchors, findSprites, outline, slugify, wordCount, readingTimeMinutes,
} from './parser.mjs';

export {
  charWidth, displayWidth, spansWidth, spansText, splitSpanWords,
  splitSpanToWidth, mergeSpans, wrapSpans, wrapText, alignSpans,
  justifySpans, truncateSpans, truncateText, padText, expandTabs,
  layoutParagraph,
} from './wrap.mjs';

export {
  PAWLANG_KEYWORDS, PAWLANG_TYPES, PAWLANG_BUILTINS, PAWLANG_CONSTANTS,
  PAWLANG_THEME, tokenizePawLang, highlightLines, highlightSpans,
  highlightToAnsi, highlightToHtml, highlightCss, escapeHtml,
  tokenizeGeneric, highlightCode, isPawLang,
} from './highlight.mjs';

export { Rope, GapBuffer } from './rope.mjs';

export { TextEditor, createEditor } from './editor.mjs';

export {
  escapeRegExp, buildSearchRegex, findAll, findNext, findPrevious,
  countMatches, replaceAll, replaceNext, SearchSession, searchDocument,
  snippet, markMatchesInSpans, documentMatches,
} from './search.mjs';

export {
  TERMINAL_WIDTH, TERMINAL_HEIGHT, inlineToSpans, layoutDocument,
  layoutBlock, paginateRows, TerminalScreen, renderTerminal, renderAnsi,
  renderPlain,
} from './render-terminal.mjs';

export {
  safeHref, renderInlineHtml, renderBlockHtml, renderHtml, doldocCss,
  renderHtmlDocument, renderTocHtml,
} from './render-html.mjs';

export {
  styleTransition, inlineToDolDoc, blockToDolDoc, toDolDoc,
  inlineToMarkdown, blockToMarkdown, toMarkdown, toPlainText,
  toJSON, fromJSON, decodeEntities, tokenizeHtml, parseHtmlTree,
  fromHtml, fromMarkdown, EXPORT_FORMATS, exportDocument, importDocument,
} from './serialize.mjs';
