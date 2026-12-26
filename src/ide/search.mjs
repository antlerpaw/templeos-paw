function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
export function buildSearchRegex(query, options = {}) {
  const raw = String(query ?? "");
  if (raw === "") throw new Error("search query must not be empty");
  let pattern = options.regex ? raw : escapeRegExp(raw);
  if (options.wholeWord) pattern = `(?<![\\p{L}\\p{N}_$])(?:${pattern})(?![\\p{L}\\p{N}_$])`;
  const flags = options.caseSensitive ? "gu" : "giu";
  try {
    return new RegExp(pattern, flags);
  } catch (error) {
    throw new Error(`invalid search pattern: ${error.message}`);
  }
}
export function findInText(text, query, options = {}) {
  const source = String(text ?? "");
  const regex = buildSearchRegex(query, options);
  const lines = source.split("\n");
  const lineStarts = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }
  const matches = [];
  let match;
  while ((match = regex.exec(source)) !== null) {
    if (match[0] === "") {
      regex.lastIndex++;
      continue;
    }
    let lineIndex = lineStarts.findIndex((start, i) => {
      const next = lineStarts[i + 1] ?? source.length + 1;
      return match.index >= start && match.index < next;
    });
    if (lineIndex === -1) lineIndex = lines.length - 1;
    matches.push({
      start: match.index,
      end: match.index + match[0].length,
      text: match[0],
      groups: match.slice(1),
      line: lineIndex + 1,
      column: match.index - lineStarts[lineIndex] + 1,
      lineText: lines[lineIndex] ?? "",
    });
    if (options.limit && matches.length >= options.limit) break;
  }
  return matches;
}
export function replaceInText(text, query, replacement, options = {}) {
  const source = String(text ?? "");
  const matches = findInText(source, query, options);
  if (matches.length === 0) return { text: source, count: 0, matches };
  const regex = buildSearchRegex(query, options);
  const expand = (matchText, groups) => String(replacement ?? "").replace(/\$(\$|&|\d+)/g, (whole, token) => {
    if (token === "$") return "$";
    if (token === "&") return matchText;
    return groups[Number(token) - 1] ?? "";
  });
  let result = "";
  let last = 0;
  for (const match of matches) {
    result += source.slice(last, match.start) + expand(match.text, match.groups);
    last = match.end;
  }
  result += source.slice(last);
  void regex;
  return { text: result, count: matches.length, matches };
}
export class ProjectSearch {
  constructor(project) {
    this.project = project;
    this.lastQuery = null;
    this.lastResults = [];
    this.history = [];
  }
  filesToSearch(options = {}) {
    let files = this.project.listFiles();
    if (options.pawOnly) files = files.filter((f) => f.language === "pawlang");
    if (options.include) {
      const include = new RegExp(options.include);
      files = files.filter((f) => include.test(f.path));
    }
    if (options.exclude) {
      const exclude = new RegExp(options.exclude);
      files = files.filter((f) => !exclude.test(f.path));
    }
    if (options.paths) {
      const wanted = new Set(options.paths);
      files = files.filter((f) => wanted.has(f.path));
    }
    return files;
  }
  find(query, options = {}) {
    const results = [];
    for (const file of this.filesToSearch(options)) {
      const matches = findInText(file.content, query, options);
      if (matches.length > 0) {
        results.push({ path: file.path, language: file.language, matches, count: matches.length });
      }
    }
    const total = results.reduce((sum, r) => sum + r.count, 0);
    this.lastQuery = { query, options: { ...options } };
    this.lastResults = results;
    this.history.unshift({ query, total, at: Date.now() });
    this.history = this.history.slice(0, 20);
    return { query, total, files: results.length, results };
  }
  previewReplace(query, replacement, options = {}) {
    const found = this.find(query, options);
    const previews = found.results.map((result) => {
      const file = this.project.getFile(result.path);
      const replaced = replaceInText(file.content, query, replacement, options);
      return {
        path: result.path,
        count: replaced.count,
        before: file.content,
        after: replaced.text,
        matches: result.matches,
      };
    });
    return { query, replacement, total: found.total, files: previews.length, previews };
  }
  replaceAll(query, replacement, options = {}) {
    const preview = this.previewReplace(query, replacement, options);
    const snapshots = preview.previews.map((p) => ({ path: p.path, content: p.before }));
    const changed = [];
    for (const item of preview.previews) {
      this.project.writeFile(item.path, item.after);
      changed.push({ path: item.path, count: item.count });
    }
    const undo = () => {
      for (const snapshot of snapshots) this.project.writeFile(snapshot.path, snapshot.content);
      return snapshots.length;
    };
    return { query, replacement, total: preview.total, files: changed, undo };
  }
  replaceInFile(path, query, replacement, options = {}) {
    const file = this.project.getFile(path);
    const replaced = replaceInText(file.content, query, replacement, options);
    if (replaced.count > 0) this.project.writeFile(path, replaced.text);
    return { path, count: replaced.count, matches: replaced.matches };
  }
  nextMatch(fromPath = null, fromLine = 1, fromColumn = 1) {
    const flat = this.lastResults.flatMap((r) => r.matches.map((m) => ({ path: r.path, ...m })));
    if (flat.length === 0) return null;
    const after = flat.find((m) => {
      if (!fromPath) return true;
      if (m.path !== fromPath) return m.path > fromPath;
      return m.line > fromLine || (m.line === fromLine && m.column > fromColumn);
    });
    return after ?? flat[0];
  }
  formatResults(searchResult = { results: this.lastResults, total: 0 }) {
    const lines = [];
    for (const result of searchResult.results) {
      lines.push(`${result.path} (${result.count})`);
      for (const match of result.matches) {
        lines.push(`  ${match.line}:${match.column} ${match.lineText.trim()}`);
      }
    }
    return lines.join("\n");
  }
}
export function createProjectSearch(project) {
  return new ProjectSearch(project);
}
