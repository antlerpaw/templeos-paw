import { countByType, findAll, findByType, plainText } from "./ast.mjs";
import { parseMarkdown } from "./block.mjs";
import { Slugger, average, countSyllables, median, roundTo, splitSentences, splitWords } from "./util.mjs";
export function buildOutline(doc, options = {}) {
  const maxDepth = options.maxDepth ?? 6;
  const minDepth = options.minDepth ?? 1;
  const slugger = new Slugger();
  const flat = [];
  for (const heading of findByType(doc, "heading")) {
    const text = plainText(heading).trim();
    const id = slugger.slug(text);
    if (heading.depth < minDepth || heading.depth > maxDepth) continue;
    flat.push({ depth: heading.depth, text, id, children: [] });
  }
  const roots = [];
  const stack = [];
  for (const item of flat) {
    while (stack.length > 0 && stack[stack.length - 1].depth >= item.depth) stack.pop();
    if (stack.length === 0) roots.push(item);
    else stack[stack.length - 1].children.push(item);
    stack.push(item);
  }
  return { flat, tree: roots };
}
export function outlineToMarkdown(outline, options = {}) {
  const items = Array.isArray(outline) ? outline : outline.flat;
  if (!items || items.length === 0) return "";
  const minDepth = Math.min(...items.map((item) => item.depth));
  const lines = [];
  if (options.title) lines.push(`**${options.title}**`, "");
  for (const item of items) {
    const indent = "  ".repeat(Math.max(0, item.depth - minDepth));
    const marker = options.ordered ? "1." : "-";
    if (options.links === false) lines.push(`${indent}${marker} ${item.text}`);
    else lines.push(`${indent}${marker} [${item.text}](#${item.id})`);
  }
  return lines.join("\n");
}
export function outlineToHtml(outline, options = {}) {
  const tree = Array.isArray(outline) ? buildOutlineTreeFromFlat(outline) : outline.tree;
  if (!tree || tree.length === 0) return "";
  const tag = options.ordered ? "ol" : "ul";
  const renderItems = (items) => {
    const parts = [`<${tag} class="toc-list">`];
    for (const item of items) {
      const link = `<a href="#${escapeAttr(item.id)}">${escapeText(item.text)}</a>`;
      if (item.children && item.children.length > 0) parts.push(`<li>${link}\n${renderItems(item.children)}</li>`);
      else parts.push(`<li>${link}</li>`);
    }
    parts.push(`</${tag}>`);
    return parts.join("\n");
  };
  const title = options.title ? `<h2 class="toc-title">${escapeText(options.title)}</h2>\n` : "";
  return `<nav class="toc">\n${title}${renderItems(tree)}\n</nav>`;
}
function buildOutlineTreeFromFlat(flat) {
  const roots = [];
  const stack = [];
  for (const source of flat) {
    const item = { ...source, children: [] };
    while (stack.length > 0 && stack[stack.length - 1].depth >= item.depth) stack.pop();
    if (stack.length === 0) roots.push(item);
    else stack[stack.length - 1].children.push(item);
    stack.push(item);
  }
  return roots;
}
function escapeText(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
function escapeAttr(value) {
  return escapeText(value).replaceAll('"', "&quot;");
}
export function extractTextForStats(doc) {
  const parts = [];
  const visit = (node) => {
    if (!node) return;
    if (node.type === "codeBlock" || node.type === "frontmatter" || node.type === "htmlBlock") return;
    if (node.type === "heading" || node.type === "paragraph") {
      parts.push(plainText(node));
      return;
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(doc);
  return parts.join("\n\n");
}
export function wordCount(input) {
  const doc = typeof input === "string" ? parseMarkdown(input) : input;
  const text = extractTextForStats(doc);
  const words = splitWords(text);
  const characters = text.length;
  const charactersNoSpaces = text.replace(/\s/g, "").length;
  const sentences = splitSentences(text);
  const paragraphs = findByType(doc, "paragraph").length;
  const headings = findByType(doc, "heading").length;
  const codeBlocks = findByType(doc, "codeBlock");
  const codeLines = codeBlocks.reduce((total, block) => total + (block.value === "" ? 0 : block.value.split("\n").length), 0);
  const links = findByType(doc, "link").length + findByType(doc, "autolink").length;
  const images = findByType(doc, "image").length;
  const uniqueWords = new Set(words.map((word) => word.toLowerCase()));
  return {
    words: words.length,
    uniqueWords: uniqueWords.size,
    characters,
    charactersNoSpaces,
    sentences: sentences.length,
    paragraphs,
    headings,
    links,
    images,
    codeBlocks: codeBlocks.length,
    codeLines,
    averageWordLength: words.length === 0 ? 0 : roundTo(average(words.map((word) => word.length))),
    averageSentenceLength: sentences.length === 0 ? 0 : roundTo(words.length / sentences.length),
    lexicalDiversity: words.length === 0 ? 0 : roundTo(uniqueWords.size / words.length, 4),
    readingTimeMinutes: roundTo(words.length / 200),
    speakingTimeMinutes: roundTo(words.length / 130),
  };
}
export function readability(input) {
  const doc = typeof input === "string" ? parseMarkdown(input) : input;
  const text = extractTextForStats(doc);
  const words = splitWords(text);
  const sentences = splitSentences(text);
  if (words.length === 0 || sentences.length === 0) {
    return {
      fleschReadingEase: 0,
      fleschKincaidGrade: 0,
      gunningFog: 0,
      smog: 0,
      colemanLiau: 0,
      automatedReadabilityIndex: 0,
      averageGrade: 0,
      level: "empty",
      words: 0,
      sentences: 0,
      syllables: 0,
      complexWords: 0,
    };
  }
  const syllablesPerWord = words.map((word) => countSyllables(word));
  const syllables = syllablesPerWord.reduce((total, count) => total + count, 0);
  const complexWords = syllablesPerWord.filter((count) => count >= 3).length;
  const characters = words.reduce((total, word) => total + word.length, 0);
  const wordsPerSentence = words.length / sentences.length;
  const syllablesPerWordAvg = syllables / words.length;
  const flesch = 206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWordAvg;
  const fkGrade = 0.39 * wordsPerSentence + 11.8 * syllablesPerWordAvg - 15.59;
  const fog = 0.4 * (wordsPerSentence + 100 * (complexWords / words.length));
  const smog = 1.043 * Math.sqrt(complexWords * (30 / sentences.length)) + 3.1291;
  const lettersPer100 = (characters / words.length) * 100;
  const sentencesPer100 = (sentences.length / words.length) * 100;
  const coleman = 0.0588 * lettersPer100 - 0.296 * sentencesPer100 - 15.8;
  const ari = 4.71 * (characters / words.length) + 0.5 * wordsPerSentence - 21.43;
  const grades = [fkGrade, fog, smog, coleman, ari].filter((grade) => Number.isFinite(grade));
  const averageGrade = average(grades);
  return {
    fleschReadingEase: roundTo(flesch),
    fleschKincaidGrade: roundTo(fkGrade),
    gunningFog: roundTo(fog),
    smog: roundTo(smog),
    colemanLiau: roundTo(coleman),
    automatedReadabilityIndex: roundTo(ari),
    averageGrade: roundTo(averageGrade),
    level: readingLevel(flesch),
    words: words.length,
    sentences: sentences.length,
    syllables,
    complexWords,
    wordsPerSentence: roundTo(wordsPerSentence),
    syllablesPerWord: roundTo(syllablesPerWordAvg),
  };
}
export function readingLevel(flesch) {
  if (flesch >= 90) return "very easy";
  if (flesch >= 80) return "easy";
  if (flesch >= 70) return "fairly easy";
  if (flesch >= 60) return "standard";
  if (flesch >= 50) return "fairly difficult";
  if (flesch >= 30) return "difficult";
  return "very difficult";
}
export function documentStats(input) {
  const doc = typeof input === "string" ? parseMarkdown(input) : input;
  const counts = countByType(doc);
  const tasks = findByType(doc, "listItem").filter((item) => item.checked !== null && item.checked !== undefined);
  const doneTasks = tasks.filter((item) => item.checked === true);
  const tables = findByType(doc, "table");
  const tableRows = tables.reduce((total, table) => total + (table.children ?? []).length, 0);
  const languages = {};
  for (const block of findByType(doc, "codeBlock")) {
    const lang = block.lang ?? "plain";
    languages[lang] = (languages[lang] ?? 0) + 1;
  }
  return {
    counts,
    tasks: { total: tasks.length, done: doneTasks.length, open: tasks.length - doneTasks.length },
    tables: { total: tables.length, rows: tableRows },
    codeLanguages: languages,
    footnotes: findByType(doc, "footnoteDefinition").length,
    footnoteReferences: findByType(doc, "footnoteReference").length,
    words: wordCount(doc),
    readability: readability(doc),
  };
}
export function extractLinks(doc) {
  const links = [];
  for (const node of findAll(doc, (current) => current.type === "link" || current.type === "autolink")) {
    links.push({ url: node.url, title: node.title ?? null, text: plainText(node), kind: node.type });
  }
  return links;
}
export function extractImages(doc) {
  return findByType(doc, "image").map((node) => ({ url: node.url, title: node.title ?? null, alt: node.alt }));
}
export function extractCodeBlocks(doc) {
  return findByType(doc, "codeBlock").map((node) => ({
    lang: node.lang,
    meta: node.meta,
    value: node.value,
    lines: node.value === "" ? 0 : node.value.split("\n").length,
  }));
}
export function findDuplicateHeadings(doc) {
  const seen = new Map();
  const duplicates = [];
  for (const heading of findByType(doc, "heading")) {
    const text = plainText(heading).trim().toLowerCase();
    if (seen.has(text)) duplicates.push({ text: plainText(heading), depth: heading.depth });
    else seen.set(text, heading);
  }
  return duplicates;
}
export function lintMarkdown(source, options = {}) {
  const text = String(source ?? "");
  const lines = text.split("\n");
  const doc = parseMarkdown(text, options);
  const issues = [];
  const maxLineLength = options.maxLineLength ?? 120;
  let previousHeadingDepth = 0;
  let inFence = false;
  lines.forEach((line, index) => {
    const lineNumber = index + 1;
    if (/^```|^~~~/.test(line.trim())) inFence = !inFence;
    if (!inFence && line.length > maxLineLength) {
      issues.push({ line: lineNumber, rule: "line-length", severity: "warning", message: `line is ${line.length} characters (max ${maxLineLength})` });
    }
    if (/[ \t]+$/.test(line) && !/ {2}$/.test(line)) {
      issues.push({ line: lineNumber, rule: "trailing-whitespace", severity: "warning", message: "trailing whitespace" });
    }
    if (/\t/.test(line) && !inFence) {
      issues.push({ line: lineNumber, rule: "hard-tabs", severity: "info", message: "hard tab character" });
    }
    if (/\b(TODO|FIXME|XXX)\b/.test(line)) {
      issues.push({ line: lineNumber, rule: "todo", severity: "info", message: "unresolved TODO/FIXME marker" });
    }
    if (!inFence && /!\[\s*\]\(/.test(line)) {
      issues.push({ line: lineNumber, rule: "image-alt", severity: "warning", message: "image without alt text" });
    }
    if (!inFence && /\[\s*\]\(/.test(line)) {
      issues.push({ line: lineNumber, rule: "empty-link-text", severity: "warning", message: "link without text" });
    }
    if (!inFence && /\]\(\s*\)/.test(line)) {
      issues.push({ line: lineNumber, rule: "empty-link-url", severity: "error", message: "link without URL" });
    }
    if (!inFence && /javascript:/i.test(line)) {
      issues.push({ line: lineNumber, rule: "unsafe-url", severity: "error", message: "javascript: URL is unsafe" });
    }
  });
  for (const heading of findByType(doc, "heading")) {
    if (previousHeadingDepth > 0 && heading.depth > previousHeadingDepth + 1) {
      issues.push({
        line: null,
        rule: "heading-increment",
        severity: "warning",
        message: `heading level jumps from ${previousHeadingDepth} to ${heading.depth}: ${plainText(heading)}`,
      });
    }
    if (plainText(heading).trim() === "") {
      issues.push({ line: null, rule: "empty-heading", severity: "warning", message: "empty heading" });
    }
    previousHeadingDepth = heading.depth;
  }
  for (const duplicate of findDuplicateHeadings(doc)) {
    issues.push({ line: null, rule: "duplicate-heading", severity: "info", message: `duplicate heading: ${duplicate.text}` });
  }
  const definedFootnotes = new Set(findByType(doc, "footnoteDefinition").map((node) => node.identifier));
  for (const reference of findByType(doc, "footnoteReference")) {
    if (!definedFootnotes.has(reference.identifier)) {
      issues.push({ line: null, rule: "undefined-footnote", severity: "error", message: `footnote [^${reference.identifier}] is not defined` });
    }
  }
  const referencedFootnotes = new Set(findByType(doc, "footnoteReference").map((node) => node.identifier));
  for (const definition of findByType(doc, "footnoteDefinition")) {
    if (!referencedFootnotes.has(definition.identifier)) {
      issues.push({ line: null, rule: "unused-footnote", severity: "info", message: `footnote [^${definition.identifier}] is never referenced` });
    }
  }
  if (text.length > 0 && !text.endsWith("\n")) {
    issues.push({ line: lines.length, rule: "final-newline", severity: "info", message: "file does not end with a newline" });
  }
  if (inFence) {
    issues.push({ line: lines.length, rule: "unclosed-fence", severity: "error", message: "code fence is not closed" });
  }
  return issues;
}
export function topWords(input, limit = 20) {
  const doc = typeof input === "string" ? parseMarkdown(input) : input;
  const words = splitWords(extractTextForStats(doc)).map((word) => word.toLowerCase());
  const counts = new Map();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, limit);
}
export function sentenceStats(input) {
  const doc = typeof input === "string" ? parseMarkdown(input) : input;
  const sentences = splitSentences(extractTextForStats(doc));
  const lengths = sentences.map((sentence) => splitWords(sentence).length);
  return {
    count: sentences.length,
    averageLength: lengths.length === 0 ? 0 : roundTo(average(lengths)),
    medianLength: median(lengths),
    longest: lengths.length === 0 ? 0 : Math.max(...lengths),
    shortest: lengths.length === 0 ? 0 : Math.min(...lengths),
    longSentences: sentences.filter((sentence) => splitWords(sentence).length > 30),
  };
}
