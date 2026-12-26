import { parseSource } from "./parser.mjs";
export function parseDocComment(text) {
  const doc = {
    summary: "",
    description: "",
    params: [],
    returns: null,
    throws: [],
    examples: [],
    see: [],
    deprecated: null,
    since: null,
    tags: {},
  };
  const lines = text.split("\n");
  const prose = [];
  let currentExample = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const tagMatch = line.match(/^@(\w+)\s*(.*)$/);
    if (tagMatch) {
      currentExample = null;
      const tag = tagMatch[1];
      const rest = tagMatch[2].trim();
      if (tag === "param" || tag === "arg") {
        const paramMatch = rest.match(/^(?:\{([^}]+)\}\s*)?(\S+)(?:\s+-\s+|\s+)?(.*)$/);
        if (paramMatch) {
          doc.params.push({
            type: paramMatch[1] ?? null,
            name: paramMatch[2],
            description: paramMatch[3] ?? "",
          });
        }
      } else if (tag === "returns" || tag === "return") {
        const returnMatch = rest.match(/^(?:\{([^}]+)\}\s*)?(.*)$/);
        doc.returns = {
          type: returnMatch[1] ?? null,
          description: returnMatch[2] ?? "",
        };
      } else if (tag === "throws" || tag === "throw") {
        const throwMatch = rest.match(/^(?:\{([^}]+)\}\s*)?(.*)$/);
        doc.throws.push({
          type: throwMatch[1] ?? null,
          description: throwMatch[2] ?? "",
        });
      } else if (tag === "example") {
        currentExample = rest ? [rest] : [];
        doc.examples.push(currentExample);
      } else if (tag === "see") {
        doc.see.push(rest);
      } else if (tag === "deprecated") {
        doc.deprecated = rest || "deprecated";
      } else if (tag === "since") {
        doc.since = rest;
      } else {
        if (!doc.tags[tag]) {
          doc.tags[tag] = [];
        }
        doc.tags[tag].push(rest);
      }
      continue;
    }
    if (currentExample) {
      currentExample.push(rawLine.replace(/^\s+/, ""));
      continue;
    }
    prose.push(line);
  }
  const proseLines = prose.filter((line, index) => line !== "" || index > 0);
  const firstNonEmpty = proseLines.findIndex((line) => line !== "");
  if (firstNonEmpty === -1) {
    doc.summary = "";
    doc.description = "";
  } else {
    doc.summary = proseLines[firstNonEmpty].trim();
    doc.description = proseLines
      .slice(firstNonEmpty + 1)
      .join("\n")
      .trim()
      .replace(/\n{3,}/g, "\n\n");
  }
  doc.examples = doc.examples.map((example) => example.join("\n").trim()).filter(Boolean);
  return doc;
}
function docCommentsBefore(comments, offset) {
  const docs = [];
  for (const comment of comments) {
    if (comment.loc.endOffset <= offset && (comment.kind === "docLine" || comment.kind === "docBlock")) {
      docs.push(comment);
    }
  }
  return docs;
}
function attachedDoc(stmt, comments, previousEndOffset) {
  const candidates = docCommentsBefore(comments, stmt.loc.offset).filter((comment) => {
    return comment.loc.offset >= previousEndOffset;
  });
  if (candidates.length === 0) {
    return null;
  }
  const adjacent = [];
  let expectedLine = stmt.loc.line - 1;
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const comment = candidates[i];
    if (comment.loc.endLine === expectedLine || adjacent.length === 0 && stmt.loc.line - comment.loc.endLine <= 1) {
      adjacent.unshift(comment);
      expectedLine = comment.loc.line - 1;
    } else if (adjacent.length > 0) {
      break;
    }
  }
  if (adjacent.length === 0) {
    return null;
  }
  const text = adjacent.map((comment) => comment.text).join("\n");
  return parseDocComment(text);
}
export function signatureOf(stmt) {
  if (stmt.kind === "fnDecl") {
    const params = stmt.params
      .map((param) => {
        let text = param.rest ? "..." : "";
        text += param.name;
        if (param.def) {
          text += " = ...";
        }
        return text;
      })
      .join(", ");
    const asyncText = stmt.async ? "async " : "";
    return `${asyncText}fn ${stmt.name}(${params})`;
  }
  if (stmt.kind === "decl") {
    return stmt.decls.map((decl) => `${stmt.declKind} ${decl.name}`).join(", ");
  }
  if (stmt.kind === "struct") {
    return `struct ${stmt.name} { ${stmt.fields.map((field) => field.name).join(", ")} }`;
  }
  if (stmt.kind === "enum") {
    return `enum ${stmt.name} { ${stmt.variants.map((variant) => variant.name).join(", ")} }`;
  }
  if (stmt.kind === "import") {
    return `import from ${JSON.stringify(stmt.source)}`;
  }
  return stmt.kind;
}
export function extractDocs(source, options = {}) {
  const { program, comments } = parseSource(source);
  const entries = [];
  let previousEnd = 0;
  const visitBody = (body, namespace) => {
    let prev = previousEnd;
    for (const stmt of body) {
      const target = stmt.kind === "export" && stmt.declaration ? stmt.declaration : stmt;
      const doc = attachedDoc(target, comments, prev);
      const documentable = ["fnDecl", "decl", "struct", "enum"].includes(target.kind);
      if (documentable && (doc || options.includeUndocumented || target.exported)) {
        entries.push(makeEntry(target, doc, namespace));
      }
      prev = stmt.loc.endOffset;
    }
  };
  visitBody(program.body, options.module ?? null);
  return entries;
}
function makeEntry(stmt, doc, namespace) {
  const entry = {
    name: stmt.name ?? (stmt.decls ? stmt.decls[0].name : stmt.kind),
    kind: stmt.kind === "fnDecl" ? "function" : stmt.kind === "decl" ? stmt.declKind : stmt.kind,
    signature: signatureOf(stmt),
    exported: Boolean(stmt.exported),
    namespace,
    line: stmt.loc.line,
    doc: doc ?? parseDocComment(""),
  };
  if (stmt.kind === "fnDecl") {
    entry.params = stmt.params.map((param) => {
      const documented = entry.doc.params.find((item) => item.name === param.name);
      return {
        name: param.name,
        rest: param.rest,
        hasDefault: Boolean(param.def),
        type: documented ? documented.type : null,
        description: documented ? documented.description : "",
      };
    });
  }
  if (stmt.kind === "struct") {
    entry.fields = stmt.fields.map((field) => field.name);
  }
  if (stmt.kind === "enum") {
    entry.variants = stmt.variants.map((variant) => ({
      name: variant.name,
      params: variant.params.map((param) => param.name),
    }));
  }
  return entry;
}
export function docsToMarkdown(entries, options = {}) {
  const title = options.title ?? "PawLang API";
  const lines = [`# ${title}`, ""];
  if (options.intro) {
    lines.push(options.intro, "");
  }
  const groups = new Map();
  for (const entry of entries) {
    if (!groups.has(entry.kind)) {
      groups.set(entry.kind, []);
    }
    groups.get(entry.kind).push(entry);
  }
  const order = ["function", "struct", "enum", "const", "let", "var"];
  const kinds = [...groups.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  for (const kind of kinds) {
    lines.push(`## ${kind}s`, "");
    for (const entry of groups.get(kind)) {
      lines.push(`### ${entry.name}`, "");
      lines.push("```paw");
      lines.push(entry.signature);
      lines.push("```", "");
      if (entry.doc.deprecated) {
        lines.push(`> Deprecated: ${entry.doc.deprecated}`, "");
      }
      if (entry.doc.summary) {
        lines.push(entry.doc.summary, "");
      }
      if (entry.doc.description) {
        lines.push(entry.doc.description, "");
      }
      if (entry.params && entry.params.length > 0) {
        lines.push("Parameters:", "");
        for (const param of entry.params) {
          const type = param.type ? ` (${param.type})` : "";
          const rest = param.rest ? "..." : "";
          const def = param.hasDefault ? ", optional" : "";
          lines.push(`- \`${rest}${param.name}\`${type}${def} — ${param.description}`);
        }
        lines.push("");
      }
      if (entry.fields) {
        lines.push(`Fields: ${entry.fields.map((field) => `\`${field}\``).join(", ")}`, "");
      }
      if (entry.variants) {
        lines.push("Variants:", "");
        for (const variant of entry.variants) {
          const params = variant.params.length > 0 ? `(${variant.params.join(", ")})` : "";
          lines.push(`- \`${variant.name}${params}\``);
        }
        lines.push("");
      }
      if (entry.doc.returns) {
        const type = entry.doc.returns.type ? ` (${entry.doc.returns.type})` : "";
        lines.push(`Returns${type}: ${entry.doc.returns.description}`, "");
      }
      for (const thrown of entry.doc.throws) {
        const type = thrown.type ? ` (${thrown.type})` : "";
        lines.push(`Throws${type}: ${thrown.description}`, "");
      }
      for (const example of entry.doc.examples) {
        lines.push("Example:", "", "```paw", example, "```", "");
      }
      if (entry.doc.since) {
        lines.push(`Since ${entry.doc.since}.`, "");
      }
      for (const see of entry.doc.see) {
        lines.push(`See also: ${see}`, "");
      }
    }
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}
export function docsToJson(entries) {
  return JSON.stringify(entries, null, 2) + "\n";
}
export function docsIndex(entries) {
  return entries.map((entry) => ({
    name: entry.name,
    kind: entry.kind,
    summary: entry.doc.summary,
    anchor: entry.name.toLowerCase(),
  }));
}
export function checkDocs(source) {
  const entries = extractDocs(source, { includeUndocumented: true });
  const problems = [];
  for (const entry of entries) {
    if (!entry.doc.summary) {
      problems.push({
        name: entry.name,
        problem: "missing documentation summary",
        line: entry.line,
      });
    }
    if (entry.params) {
      for (const param of entry.params) {
        if (!param.description) {
          problems.push({
            name: entry.name,
            problem: `parameter '${param.name}' is not documented`,
            line: entry.line,
          });
        }
      }
      const documentedNames = new Set(entry.doc.params.map((param) => param.name));
      for (const name of documentedNames) {
        if (!entry.params.some((param) => param.name === name)) {
          problems.push({
            name: entry.name,
            problem: `documented parameter '${name}' does not exist`,
            line: entry.line,
          });
        }
      }
    }
  }
  return problems;
}
export function generateDocs(source, options = {}) {
  const entries = extractDocs(source, options);
  return {
    entries,
    markdown: docsToMarkdown(entries, options),
    json: docsToJson(entries),
    index: docsIndex(entries),
    problems: checkDocs(source),
  };
}
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
export function docsToHtml(entries, options = {}) {
  const title = escapeHtml(options.title ?? "PawLang API");
  const sections = entries.map((entry) => {
    const params = (entry.params ?? [])
      .map((param) => `<li><code>${escapeHtml(param.name)}</code> — ${escapeHtml(param.description)}</li>`)
      .join("");
    const deprecated = entry.doc.deprecated ? `<p class="deprecated">Deprecated: ${escapeHtml(entry.doc.deprecated)}</p>` : "";
    return [
      `<section id="${escapeHtml(entry.name.toLowerCase())}">`,
      `<h2>${escapeHtml(entry.name)}</h2>`,
      `<pre><code>${escapeHtml(entry.signature)}</code></pre>`,
      deprecated,
      `<p>${escapeHtml(entry.doc.summary)}</p>`,
      params ? `<ul>${params}</ul>` : "",
      "</section>",
    ]
      .filter(Boolean)
      .join("\n");
  });
  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    `<head><meta charset="utf-8"><title>${title}</title></head>`,
    "<body>",
    `<h1>${title}</h1>`,
    ...sections,
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
