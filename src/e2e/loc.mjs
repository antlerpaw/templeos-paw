import { readdir, readFile, stat } from "node:fs/promises";
import { join, extname, relative, basename } from "node:path";
import { fnv1a } from "./rng.mjs";
const CODE_EXTENSIONS = new Set([".mjs", ".js", ".cjs", ".ts", ".mts", ".cts", ".jsx", ".tsx", ".py", ".c", ".h", ".cpp", ".hpp", ".rs", ".go", ".paw", ".holyc", ".hc", ".wat", ".css", ".html", ".sh"]);
const HASH_COMMENT_EXTENSIONS = new Set([".py", ".sh"]);
const EXCLUDED_DIRS = new Set([".git", "node_modules", "__pycache__", "dist", "build", "target", ".cache", "coverage", "vendor"]);
export function classifySource(text, extension = ".mjs") {
  const lines = String(text).split("\n");
  const hashComments = HASH_COMMENT_EXTENSIONS.has(extension);
  let inBlockComment = false;
  let inTemplate = false;
  let codeLines = 0;
  let commentLines = 0;
  let blankLines = 0;
  let mixedLines = 0;
  const codeLineTexts = [];
  for (const rawLine of lines) {
    let line = rawLine;
    let hasCode = false;
    let hasComment = false;
    let i = 0;
    while (i < line.length) {
      if (inBlockComment) {
        const end = line.indexOf("*/", i);
        hasComment = true;
        if (end === -1) {
          i = line.length;
          break;
        }
        inBlockComment = false;
        i = end + 2;
        continue;
      }
      if (inTemplate) {
        hasCode = true;
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (line[i] === "`") inTemplate = false;
        i += 1;
        continue;
      }
      const ch = line[i];
      const next = line[i + 1] ?? "";
      if (ch === "/" && next === "/" && !hashComments) {
        hasComment = true;
        break;
      }
      if (ch === "/" && next === "*" && !hashComments) {
        hasComment = true;
        inBlockComment = true;
        i += 2;
        continue;
      }
      if (ch === "#" && hashComments) {
        hasComment = true;
        break;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        hasCode = true;
        const quote = ch;
        i += 1;
        while (i < line.length) {
          if (line[i] === "\\") {
            i += 2;
            continue;
          }
          if (line[i] === quote) {
            i += 1;
            break;
          }
          i += 1;
        }
        if (quote === "`" && (i > line.length || line[line.length - 1] !== "`")) {
          const closed = line.slice(1).includes("`");
          if (!closed) inTemplate = true;
        }
        continue;
      }
      if (!/\s/.test(ch)) hasCode = true;
      i += 1;
    }
    if (hasCode) {
      codeLines += 1;
      codeLineTexts.push(rawLine.trim());
      if (hasComment) mixedLines += 1;
    } else if (hasComment) commentLines += 1;
    else blankLines += 1;
  }
  const seen = new Set();
  let repeatedCodeLines = 0;
  for (const textLine of codeLineTexts) {
    if (seen.has(textLine)) repeatedCodeLines += 1;
    else seen.add(textLine);
  }
  return {
    totalLines: lines.length,
    codeLines,
    commentLines,
    blankLines,
    mixedLines,
    repeatedCodeLines,
    repeatRatio: codeLines === 0 ? 0 : repeatedCodeLines / codeLines,
    codeLineTexts,
  };
}
export function countRealLoc(text, extension = ".mjs") {
  return classifySource(text, extension).codeLines;
}
export async function auditFile(filePath, root = null) {
  const text = await readFile(filePath, "utf8");
  const extension = extname(filePath).toLowerCase();
  const classified = classifySource(text, extension);
  return {
    path: root ? relative(root, filePath) : filePath,
    absolutePath: filePath,
    extension,
    bytes: Buffer.byteLength(text, "utf8"),
    totalLines: classified.totalLines,
    codeLines: classified.codeLines,
    commentLines: classified.commentLines,
    blankLines: classified.blankLines,
    mixedLines: classified.mixedLines,
    repeatedCodeLines: classified.repeatedCodeLines,
    repeatRatio: classified.repeatRatio,
    longestLine: Math.max(0, ...text.split("\n").map((line) => line.length)),
    codeLineTexts: classified.codeLineTexts,
  };
}
export async function collectCodeFiles(root, options = {}) {
  const extensions = options.extensions ? new Set(options.extensions) : CODE_EXTENSIONS;
  const excluded = new Set([...EXCLUDED_DIRS, ...(options.excludeDirs ?? [])]);
  const files = [];
  async function walk(directory) {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!excluded.has(entry.name)) await walk(full);
      } else if (entry.isFile() && extensions.has(extname(entry.name).toLowerCase())) {
        if (!entry.name.endsWith(".min.js")) files.push(full);
      }
    }
  }
  const info = await stat(root).catch(() => null);
  if (info?.isFile()) return [root];
  await walk(root);
  return files;
}
export function findDuplicateBlocks(fileReports, options = {}) {
  const windowSize = options.windowSize ?? 6;
  const minOccurrences = options.minOccurrences ?? 2;
  const windows = new Map();
  for (const report of fileReports) {
    const lines = report.codeLineTexts ?? [];
    for (let start = 0; start + windowSize <= lines.length; start++) {
      const block = lines.slice(start, start + windowSize);
      if (block.every((line) => /^[{}()[\];,]+$/.test(line))) continue;
      const hash = fnv1a(block.join("\n"));
      if (!windows.has(hash)) windows.set(hash, { hash, block, occurrences: [] });
      windows.get(hash).occurrences.push({ path: report.path, codeLineIndex: start });
    }
  }
  const duplicates = [...windows.values()]
    .filter((window) => {
      const distinctFiles = new Set(window.occurrences.map((occurrence) => occurrence.path));
      return window.occurrences.length >= minOccurrences && (distinctFiles.size > 1 || options.includeSameFile);
    })
    .sort((a, b) => b.occurrences.length - a.occurrences.length);
  const covered = new Set();
  const maximal = [];
  for (const duplicate of duplicates) {
    const key = duplicate.occurrences.map((occurrence) => `${occurrence.path}:${occurrence.codeLineIndex}`).sort().join("|");
    if (covered.has(key)) continue;
    covered.add(key);
    maximal.push(duplicate);
    if (maximal.length >= (options.limit ?? 50)) break;
  }
  return maximal.map((duplicate) => ({
    hash: duplicate.hash,
    windowSize,
    occurrences: duplicate.occurrences,
    preview: duplicate.block.slice(0, 3),
  }));
}
export function findDuplicateLines(fileReports, options = {}) {
  const minLength = options.minLength ?? 24;
  const byLine = new Map();
  for (const report of fileReports) {
    const seenInFile = new Set();
    for (const line of report.codeLineTexts ?? []) {
      if (line.length < minLength || seenInFile.has(line)) continue;
      seenInFile.add(line);
      if (!byLine.has(line)) byLine.set(line, []);
      byLine.get(line).push(report.path);
    }
  }
  return [...byLine.entries()]
    .filter(([, paths]) => paths.length >= 2)
    .map(([line, paths]) => ({ line, files: paths, count: paths.length }))
    .sort((a, b) => b.count - a.count || b.line.length - a.line.length)
    .slice(0, options.limit ?? 50);
}
export async function auditLoc(root, options = {}) {
  const files = await collectCodeFiles(root, options);
  const reports = [];
  for (const file of files) reports.push(await auditFile(file, root));
  const totalCode = reports.reduce((acc, report) => acc + report.codeLines, 0);
  const totalLines = reports.reduce((acc, report) => acc + report.totalLines, 0);
  const byModule = new Map();
  for (const report of reports) {
    const parts = report.path.split(/[\\/]/);
    const moduleName = parts.length > 1 ? parts[0] : "(root)";
    if (!byModule.has(moduleName)) byModule.set(moduleName, { module: moduleName, files: 0, codeLines: 0, totalLines: 0, repeatedCodeLines: 0 });
    const bucket = byModule.get(moduleName);
    bucket.files += 1;
    bucket.codeLines += report.codeLines;
    bucket.totalLines += report.totalLines;
    bucket.repeatedCodeLines += report.repeatedCodeLines;
  }
  const duplicateBlocks = findDuplicateBlocks(reports, options);
  const duplicateLines = findDuplicateLines(reports, options);
  const strippedReports = reports.map(({ codeLineTexts, ...rest }) => rest);
  return {
    root,
    files: strippedReports,
    fileCount: reports.length,
    totalCodeLines: totalCode,
    totalLines,
    commentLines: reports.reduce((acc, report) => acc + report.commentLines, 0),
    blankLines: reports.reduce((acc, report) => acc + report.blankLines, 0),
    repeatedCodeLines: reports.reduce((acc, report) => acc + report.repeatedCodeLines, 0),
    byModule: [...byModule.values()].sort((a, b) => b.codeLines - a.codeLines),
    duplicateBlocks,
    duplicateLines,
    largestFiles: [...strippedReports].sort((a, b) => b.codeLines - a.codeLines).slice(0, 10),
  };
}
export function formatLocReport(audit, options = {}) {
  const lines = [`LOC audit: ${audit.totalCodeLines} real LOC in ${audit.fileCount} files (${audit.totalLines} total lines)`];
  lines.push(`comments=${audit.commentLines} blank=${audit.blankLines} repeated=${audit.repeatedCodeLines}`);
  for (const moduleReport of audit.byModule) {
    lines.push(`  ${moduleReport.module}: ${moduleReport.codeLines} LOC, ${moduleReport.files} files, repeated=${moduleReport.repeatedCodeLines}`);
  }
  if (options.showFiles) {
    for (const file of audit.files) lines.push(`    ${file.path}: ${file.codeLines} LOC (repeat ${(file.repeatRatio * 100).toFixed(1)}%)`);
  }
  lines.push(`duplicate blocks (${audit.duplicateBlocks.length}):`);
  for (const block of audit.duplicateBlocks.slice(0, 10)) {
    lines.push(`  ${block.hash} x${block.occurrences.length} in ${[...new Set(block.occurrences.map((o) => o.path))].join(", ")}`);
  }
  lines.push(`duplicate long lines across files: ${audit.duplicateLines.length}`);
  return lines.join("\n");
}
export function checkLocGate(audit, requiredLoc) {
  return {
    required: requiredLoc,
    actual: audit.totalCodeLines,
    ok: audit.totalCodeLines >= requiredLoc,
    missing: Math.max(0, requiredLoc - audit.totalCodeLines),
    ratio: requiredLoc === 0 ? 1 : audit.totalCodeLines / requiredLoc,
  };
}
export function suspiciousFileSignals(report) {
  const signals = [];
  if (report.codeLines > 0 && report.repeatRatio > 0.35) signals.push(`high repeat ratio ${(report.repeatRatio * 100).toFixed(1)}%`);
  if (report.longestLine > 500) signals.push(`very long line ${report.longestLine} chars`);
  if (report.codeLines > 0 && report.commentLines / Math.max(1, report.totalLines) > 0.6) signals.push("mostly comments");
  if (basename(report.path).includes(".min.")) signals.push("minified file name");
  return signals;
}
