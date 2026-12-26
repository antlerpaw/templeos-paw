import { parseSource } from "./parser.mjs";
import { analyze, BUILTINS, declarationAt, describeDeclaration, scopeAt } from "./analysis.mjs";
import { lintProgram } from "./linter.mjs";
import { formatSource } from "./formatter.mjs";
import { KEYWORDS, positionToOffset } from "./lexer.mjs";
import { walk } from "./ast.mjs";
export const LSP_SEVERITY = {
  error: 1,
  warning: 2,
  information: 3,
  hint: 4,
};
export const SYMBOL_KIND = {
  function: 12,
  struct: 23,
  enum: 10,
  variant: 22,
  const: 14,
  let: 13,
  var: 13,
  param: 13,
  import: 2,
};
export const COMPLETION_KIND = {
  function: 3,
  struct: 22,
  enum: 13,
  variant: 20,
  const: 21,
  let: 6,
  var: 6,
  param: 6,
  import: 9,
  keyword: 14,
  snippet: 15,
};
export function locToRange(loc) {
  return {
    start: { line: loc.line - 1, character: loc.col - 1 },
    end: { line: loc.endLine - 1, character: Math.max(loc.col - 1, loc.endCol - 1) },
  };
}
export function positionToLineCol(position) {
  return {
    line: position.line + 1,
    col: position.character + 1,
  };
}
export function encodeMessage(message) {
  const body = JSON.stringify(message);
  const length = Buffer.byteLength(body, "utf8");
  return `Content-Length: ${length}\r\n\r\n${body}`;
}
export class MessageReader {
  constructor() {
    this.buffer = Buffer.alloc(0);
  }
  push(chunk) {
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
    this.buffer = Buffer.concat([this.buffer, incoming]);
    const messages = [];
    for (;;) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) {
        break;
      }
      const header = this.buffer.slice(0, headerEnd).toString("utf8");
      const match = header.match(/Content-Length:\s*(\d+)/i);
      if (!match) {
        throw new Error("missing Content-Length header");
      }
      const length = Number(match[1]);
      const bodyStart = headerEnd + 4;
      if (this.buffer.length < bodyStart + length) {
        break;
      }
      const body = this.buffer.slice(bodyStart, bodyStart + length).toString("utf8");
      messages.push(JSON.parse(body));
      this.buffer = this.buffer.slice(bodyStart + length);
    }
    return messages;
  }
}
export class PawDocument {
  constructor(uri, text, version = 0, languageId = "paw") {
    this.uri = uri;
    this.text = text;
    this.version = version;
    this.languageId = languageId;
    this.reparse();
  }
  reparse() {
    try {
      const parsed = parseSource(this.text);
      this.program = parsed.program;
      this.comments = parsed.comments;
      this.parseError = null;
      this.analysis = analyze(this.program);
    } catch (error) {
      const recovered = parseSource(this.text, { recover: true });
      this.program = recovered.program;
      this.comments = recovered.comments;
      this.parseError = error;
      this.analysis = analyze(this.program);
    }
  }
  update(text, version) {
    this.text = text;
    this.version = version ?? this.version + 1;
    this.reparse();
  }
  applyChange(change) {
    if (!change.range) {
      this.update(change.text, this.version + 1);
      return;
    }
    const start = positionToOffset(this.text, change.range.start.line + 1, change.range.start.character + 1);
    const end = positionToOffset(this.text, change.range.end.line + 1, change.range.end.character + 1);
    const text = this.text.slice(0, start) + change.text + this.text.slice(end);
    this.update(text, this.version + 1);
  }
  wordAt(position) {
    const lines = this.text.split("\n");
    const line = lines[position.line] ?? "";
    let start = position.character;
    let end = position.character;
    while (start > 0 && /[\p{L}\p{N}_$]/u.test(line[start - 1])) {
      start -= 1;
    }
    while (end < line.length && /[\p{L}\p{N}_$]/u.test(line[end])) {
      end += 1;
    }
    return {
      word: line.slice(start, end),
      range: {
        start: { line: position.line, character: start },
        end: { line: position.line, character: end },
      },
    };
  }
  diagnostics(config = {}) {
    const out = [];
    if (this.parseError) {
      out.push({
        range: this.parseError.loc ? locToRange(this.parseError.loc) : locToRange({ line: 1, col: 1, endLine: 1, endCol: 2 }),
        severity: 1,
        code: "parse-error",
        source: "paw",
        message: this.parseError.message,
      });
      return out;
    }
    for (const diagnostic of lintProgram(this.program, this.comments, undefined)) {
      if (config.rules && config.rules[diagnostic.rule] === "off") {
        continue;
      }
      out.push({
        range: locToRange(diagnostic.loc),
        severity: LSP_SEVERITY[diagnostic.severity] ?? 2,
        code: diagnostic.rule,
        source: "paw-lint",
        message: diagnostic.message,
      });
    }
    return out;
  }
}
export class PawLspServer {
  constructor(options = {}) {
    this.documents = new Map();
    this.initialized = false;
    this.shutdownRequested = false;
    this.exited = false;
    this.clientCapabilities = null;
    this.rootUri = null;
    this.lintConfig = options.lintConfig ?? {};
    this.formatOptions = options.formatOptions ?? {};
    this.nextRequestId = 1;
  }
  capabilities() {
    return {
      textDocumentSync: 2,
      hoverProvider: true,
      completionProvider: {
        triggerCharacters: ["."],
        resolveProvider: false,
      },
      definitionProvider: true,
      referencesProvider: true,
      renameProvider: {
        prepareProvider: true,
      },
      documentSymbolProvider: true,
      workspaceSymbolProvider: true,
      documentFormattingProvider: true,
      documentRangeFormattingProvider: true,
      signatureHelpProvider: {
        triggerCharacters: ["(", ","],
      },
      foldingRangeProvider: true,
      documentHighlightProvider: true,
      codeActionProvider: true,
    };
  }
  handle(message) {
    const out = [];
    if (!message || typeof message.method !== "string") {
      return out;
    }
    const isRequest = message.id !== undefined && message.id !== null;
    try {
      const result = this.dispatch(message.method, message.params ?? {}, out);
      if (isRequest) {
        out.push({
          jsonrpc: "2.0",
          id: message.id,
          result: result ?? null,
        });
      }
    } catch (error) {
      if (isRequest) {
        out.push({
          jsonrpc: "2.0",
          id: message.id,
          error: {
            code: error.code ?? -32603,
            message: error.message,
          },
        });
      }
    }
    return out;
  }
  dispatch(method, params, out) {
    switch (method) {
      case "initialize":
        return this.initialize(params);
      case "initialized":
        this.initialized = true;
        return null;
      case "shutdown":
        this.shutdownRequested = true;
        return null;
      case "exit":
        this.exited = true;
        return null;
      case "textDocument/didOpen":
        return this.didOpen(params, out);
      case "textDocument/didChange":
        return this.didChange(params, out);
      case "textDocument/didClose":
        return this.didClose(params, out);
      case "textDocument/didSave":
        return this.didSave(params, out);
      case "textDocument/hover":
        return this.hover(params);
      case "textDocument/completion":
        return this.completion(params);
      case "textDocument/definition":
        return this.definition(params);
      case "textDocument/references":
        return this.references(params);
      case "textDocument/prepareRename":
        return this.prepareRename(params);
      case "textDocument/rename":
        return this.rename(params);
      case "textDocument/documentSymbol":
        return this.documentSymbols(params);
      case "workspace/symbol":
        return this.workspaceSymbols(params);
      case "textDocument/formatting":
        return this.formatting(params);
      case "textDocument/rangeFormatting":
        return this.rangeFormatting(params);
      case "textDocument/signatureHelp":
        return this.signatureHelp(params);
      case "textDocument/foldingRange":
        return this.foldingRanges(params);
      case "textDocument/documentHighlight":
        return this.documentHighlight(params);
      case "textDocument/codeAction":
        return this.codeActions(params);
      case "$/cancelRequest":
        return null;
      default: {
        const error = new Error(`method not found: ${method}`);
        error.code = -32601;
        throw error;
      }
    }
  }
  initialize(params) {
    this.clientCapabilities = params.capabilities ?? {};
    this.rootUri = params.rootUri ?? null;
    return {
      capabilities: this.capabilities(),
      serverInfo: {
        name: "paw-lsp",
        version: "0.1.0",
      },
    };
  }
  publishDiagnostics(uri, out) {
    const document = this.documents.get(uri);
    if (!document) {
      return;
    }
    out.push({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: {
        uri,
        version: document.version,
        diagnostics: document.diagnostics(this.lintConfig),
      },
    });
  }
  didOpen(params, out) {
    const item = params.textDocument;
    const document = new PawDocument(item.uri, item.text, item.version ?? 0, item.languageId);
    this.documents.set(item.uri, document);
    this.publishDiagnostics(item.uri, out);
    return null;
  }
  didChange(params, out) {
    const uri = params.textDocument.uri;
    let document = this.documents.get(uri);
    if (!document) {
      document = new PawDocument(uri, "", params.textDocument.version ?? 0);
      this.documents.set(uri, document);
    }
    for (const change of params.contentChanges ?? []) {
      document.applyChange(change);
    }
    if (params.textDocument.version !== undefined) {
      document.version = params.textDocument.version;
    }
    this.publishDiagnostics(uri, out);
    return null;
  }
  didClose(params, out) {
    const uri = params.textDocument.uri;
    this.documents.delete(uri);
    out.push({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: {
        uri,
        diagnostics: [],
      },
    });
    return null;
  }
  didSave(params, out) {
    const uri = params.textDocument.uri;
    if (typeof params.text === "string" && this.documents.has(uri)) {
      this.documents.get(uri).update(params.text);
    }
    this.publishDiagnostics(uri, out);
    return null;
  }
  documentFor(params) {
    const uri = params.textDocument.uri;
    const document = this.documents.get(uri);
    if (!document) {
      const error = new Error(`document not open: ${uri}`);
      error.code = -32602;
      throw error;
    }
    return document;
  }
  hover(params) {
    const document = this.documentFor(params);
    const { line, col } = positionToLineCol(params.position);
    const decl = declarationAt(document.analysis, line, col);
    if (decl) {
      const docComment = this.docCommentFor(document, decl);
      const lines = ["```paw", describeDeclaration(decl), "```"];
      if (docComment) {
        lines.push("", docComment);
      }
      return {
        contents: {
          kind: "markdown",
          value: lines.join("\n"),
        },
        range: locToRange(decl.nameLoc),
      };
    }
    const { word, range } = document.wordAt(params.position);
    if (BUILTINS.has(word)) {
      return {
        contents: {
          kind: "markdown",
          value: "```paw\n" + BUILTINS.get(word) + "\n```",
        },
        range,
      };
    }
    if (KEYWORDS.has(word)) {
      return {
        contents: {
          kind: "markdown",
          value: `keyword \`${word}\``,
        },
        range,
      };
    }
    return null;
  }
  docCommentFor(document, decl) {
    if (!decl.node || !decl.node.loc) {
      return null;
    }
    const candidates = document.comments.filter((comment) => {
      return (comment.kind === "docLine" || comment.kind === "docBlock") && comment.loc.endLine < decl.node.loc.line;
    });
    const docs = [];
    let expectedLine = decl.node.loc.line - 1;
    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      const comment = candidates[i];
      if (comment.loc.endLine !== expectedLine) {
        break;
      }
      docs.unshift(comment);
      expectedLine = comment.loc.line - 1;
    }
    if (docs.length === 0) {
      return null;
    }
    return docs.map((comment) => comment.text).join("\n");
  }
  completion(params) {
    const document = this.documentFor(params);
    const { line, col } = positionToLineCol(params.position);
    const lines = document.text.split("\n");
    const before = (lines[params.position.line] ?? "").slice(0, params.position.character);
    const prefixMatch = before.match(/[\p{L}\p{N}_$]+$/u);
    const word = prefixMatch ? prefixMatch[0] : "";
    const items = [];
    const memberMatch = before.match(/([\p{L}_$][\p{L}\p{N}_$]*)\.([\p{L}\p{N}_$]*)$/u);
    if (memberMatch) {
      return this.memberCompletions(document, memberMatch[1], memberMatch[2]);
    }
    const scope = scopeAt(document.analysis, line, col);
    for (const [name, decl] of scope.visibleNames()) {
      items.push({
        label: name,
        kind: COMPLETION_KIND[decl.kind] ?? 6,
        detail: describeDeclaration(decl),
        filterText: name,
      });
    }
    for (const [name, detail] of BUILTINS) {
      if (!items.some((item) => item.label === name)) {
        items.push({
          label: name,
          kind: COMPLETION_KIND.function,
          detail,
          filterText: name,
        });
      }
    }
    for (const keyword of KEYWORDS) {
      items.push({
        label: keyword,
        kind: COMPLETION_KIND.keyword,
        detail: "keyword",
        filterText: keyword,
      });
    }
    items.push(
      {
        label: "fn snippet",
        kind: COMPLETION_KIND.snippet,
        detail: "function template",
        insertText: "fn ${1:name}(${2:params}) {\n\t$0\n}",
        insertTextFormat: 2,
        filterText: "fn",
      },
      {
        label: "for snippet",
        kind: COMPLETION_KIND.snippet,
        detail: "for-in template",
        insertText: "for ${1:item} in ${2:items} {\n\t$0\n}",
        insertTextFormat: 2,
        filterText: "for",
      },
      {
        label: "if snippet",
        kind: COMPLETION_KIND.snippet,
        detail: "if template",
        insertText: "if ${1:cond} {\n\t$0\n}",
        insertTextFormat: 2,
        filterText: "if",
      },
    );
    const filtered = word ? items.filter((item) => item.filterText.startsWith(word)) : items;
    filtered.sort((a, b) => a.label.localeCompare(b.label));
    return {
      isIncomplete: false,
      items: filtered,
    };
  }
  memberCompletions(document, objectName, prefix) {
    const decl = document.analysis.declarations.find((item) => item.name === objectName);
    const items = [];
    if (decl && decl.kind === "enum") {
      for (const variant of decl.variants ?? []) {
        items.push({
          label: variant,
          kind: COMPLETION_KIND.variant,
          detail: `variant of ${objectName}`,
          filterText: variant,
        });
      }
    }
    if (decl && decl.kind === "struct") {
      for (const field of decl.fields ?? []) {
        items.push({
          label: field,
          kind: 5,
          detail: `field of ${objectName}`,
          filterText: field,
        });
      }
    }
    for (const method of ["len", "push", "pop", "keys", "values"]) {
      items.push({
        label: method,
        kind: COMPLETION_KIND.function,
        detail: BUILTINS.get(method),
        filterText: method,
      });
    }
    return {
      isIncomplete: false,
      items: items.filter((item) => !prefix || item.label.startsWith(prefix)),
    };
  }
  definition(params) {
    const document = this.documentFor(params);
    const { line, col } = positionToLineCol(params.position);
    const decl = declarationAt(document.analysis, line, col);
    if (!decl) {
      return null;
    }
    return {
      uri: document.uri,
      range: locToRange(decl.nameLoc),
    };
  }
  references(params) {
    const document = this.documentFor(params);
    const { line, col } = positionToLineCol(params.position);
    const decl = declarationAt(document.analysis, line, col);
    if (!decl) {
      return [];
    }
    const locations = decl.references.map((ref) => ({
      uri: document.uri,
      range: locToRange(ref.nameLoc),
    }));
    if (params.context && params.context.includeDeclaration) {
      locations.unshift({
        uri: document.uri,
        range: locToRange(decl.nameLoc),
      });
    }
    return locations;
  }
  prepareRename(params) {
    const document = this.documentFor(params);
    const { line, col } = positionToLineCol(params.position);
    const decl = declarationAt(document.analysis, line, col);
    if (!decl) {
      const error = new Error("nothing to rename here");
      error.code = -32602;
      throw error;
    }
    const { range } = document.wordAt(params.position);
    return {
      range,
      placeholder: decl.name,
    };
  }
  rename(params) {
    const document = this.documentFor(params);
    const { line, col } = positionToLineCol(params.position);
    const decl = declarationAt(document.analysis, line, col);
    if (!decl) {
      return null;
    }
    const newName = params.newName;
    if (!/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(newName) || KEYWORDS.has(newName)) {
      const error = new Error(`invalid name '${newName}'`);
      error.code = -32602;
      throw error;
    }
    const edits = [
      {
        range: locToRange(decl.nameLoc),
        newText: newName,
      },
    ];
    for (const ref of decl.references) {
      edits.push({
        range: locToRange(ref.nameLoc),
        newText: newName,
      });
    }
    edits.sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character);
    return {
      changes: {
        [document.uri]: edits,
      },
    };
  }
  documentSymbols(params) {
    const document = this.documentFor(params);
    const symbols = [];
    const visitBody = (body, container) => {
      for (const stmt of body) {
        const target = stmt.kind === "export" && stmt.declaration ? stmt.declaration : stmt;
        if (target.kind === "fnDecl") {
          const symbol = {
            name: target.name,
            detail: `fn(${target.params.map((param) => param.name).join(", ")})`,
            kind: SYMBOL_KIND.function,
            range: locToRange(target.loc),
            selectionRange: locToRange(target.nameLoc),
            children: [],
          };
          visitBody(target.body.body, symbol.children);
          container.push(symbol);
        } else if (target.kind === "struct" || target.kind === "enum") {
          const children = (target.fields ?? target.variants).map((field) => ({
            name: field.name,
            detail: target.kind === "struct" ? "field" : "variant",
            kind: target.kind === "struct" ? 8 : SYMBOL_KIND.variant,
            range: locToRange(field.loc),
            selectionRange: locToRange(field.nameLoc),
            children: [],
          }));
          container.push({
            name: target.name,
            detail: target.kind,
            kind: SYMBOL_KIND[target.kind],
            range: locToRange(target.loc),
            selectionRange: locToRange(target.nameLoc),
            children,
          });
        } else if (target.kind === "decl") {
          for (const decl of target.decls) {
            container.push({
              name: decl.name,
              detail: target.declKind,
              kind: SYMBOL_KIND[target.declKind] ?? 13,
              range: locToRange(decl.loc),
              selectionRange: locToRange(decl.nameLoc),
              children: [],
            });
          }
        }
      }
    };
    visitBody(document.program.body, symbols);
    return symbols;
  }
  workspaceSymbols(params) {
    const query = String(params.query ?? "").toLowerCase();
    const out = [];
    for (const document of this.documents.values()) {
      for (const decl of document.analysis.declarations) {
        if (decl.scope.kind !== "module") {
          continue;
        }
        if (query && !decl.name.toLowerCase().includes(query)) {
          continue;
        }
        out.push({
          name: decl.name,
          kind: SYMBOL_KIND[decl.kind] ?? 13,
          location: {
            uri: document.uri,
            range: locToRange(decl.nameLoc),
          },
        });
      }
    }
    return out;
  }
  formatting(params) {
    const document = this.documentFor(params);
    const options = { ...this.formatOptions };
    if (params.options) {
      if (params.options.tabSize) {
        options.indent = params.options.tabSize;
      }
      if (params.options.insertSpaces === false) {
        options.indent = 1;
      }
    }
    let formatted;
    try {
      formatted = formatSource(document.text, options);
    } catch {
      return [];
    }
    if (formatted === document.text) {
      return [];
    }
    const lines = document.text.split("\n");
    return [
      {
        range: {
          start: { line: 0, character: 0 },
          end: { line: lines.length - 1, character: lines[lines.length - 1].length },
        },
        newText: formatted,
      },
    ];
  }
  rangeFormatting(params) {
    const document = this.documentFor(params);
    const lines = document.text.split("\n");
    const startLine = params.range.start.line;
    const endLine = params.range.end.line;
    const slice = lines.slice(startLine, endLine + 1).join("\n");
    let formatted;
    try {
      formatted = formatSource(slice, this.formatOptions).replace(/\n$/, "");
    } catch {
      return [];
    }
    if (formatted === slice) {
      return [];
    }
    return [
      {
        range: {
          start: { line: startLine, character: 0 },
          end: { line: endLine, character: lines[endLine].length },
        },
        newText: formatted,
      },
    ];
  }
  signatureHelp(params) {
    const document = this.documentFor(params);
    const offset = positionToOffset(document.text, params.position.line + 1, params.position.character + 1);
    const before = document.text.slice(0, offset);
    let depth = 0;
    let callStart = -1;
    for (let i = before.length - 1; i >= 0; i -= 1) {
      const ch = before[i];
      if (ch === ")") {
        depth += 1;
      } else if (ch === "(") {
        if (depth === 0) {
          callStart = i;
          break;
        }
        depth -= 1;
      }
    }
    if (callStart === -1) {
      return null;
    }
    const nameMatch = before.slice(0, callStart).match(/([\p{L}_$][\p{L}\p{N}_$]*)\s*$/u);
    if (!nameMatch) {
      return null;
    }
    const name = nameMatch[1];
    const argsText = before.slice(callStart + 1);
    let activeParameter = 0;
    let nested = 0;
    for (const ch of argsText) {
      if ("([{".includes(ch)) {
        nested += 1;
      } else if (")]}".includes(ch)) {
        nested -= 1;
      } else if (ch === "," && nested === 0) {
        activeParameter += 1;
      }
    }
    const decl = document.analysis.declarations.find((item) => item.name === name && item.kind === "function");
    if (decl) {
      const params = decl.node.params.map((param) => ({
        label: param.rest ? `...${param.name}` : param.name,
      }));
      return {
        signatures: [
          {
            label: describeDeclaration(decl),
            parameters: params,
          },
        ],
        activeSignature: 0,
        activeParameter: Math.min(activeParameter, Math.max(0, params.length - 1)),
      };
    }
    if (BUILTINS.has(name)) {
      return {
        signatures: [
          {
            label: BUILTINS.get(name),
            parameters: [],
          },
        ],
        activeSignature: 0,
        activeParameter: 0,
      };
    }
    return null;
  }
  foldingRanges(params) {
    const document = this.documentFor(params);
    const ranges = [];
    walk(document.program, (node) => {
      if (node.loc && node.loc.endLine > node.loc.line) {
        if (["block", "fnDecl", "if", "while", "for", "forIn", "match", "struct", "enum", "try"].includes(node.kind)) {
          ranges.push({
            startLine: node.loc.line - 1,
            endLine: node.loc.endLine - 2,
          });
        }
      }
    });
    return ranges.filter((range) => range.endLine > range.startLine);
  }
  documentHighlight(params) {
    const document = this.documentFor(params);
    const { line, col } = positionToLineCol(params.position);
    const decl = declarationAt(document.analysis, line, col);
    if (!decl) {
      return [];
    }
    const highlights = [
      {
        range: locToRange(decl.nameLoc),
        kind: 3,
      },
    ];
    for (const ref of decl.references) {
      highlights.push({
        range: locToRange(ref.nameLoc),
        kind: ref.access === "write" ? 3 : 2,
      });
    }
    return highlights;
  }
  codeActions(params) {
    const document = this.documentFor(params);
    const actions = [];
    for (const diagnostic of params.context?.diagnostics ?? []) {
      if (diagnostic.code === "no-var") {
        actions.push({
          title: "Replace var with let",
          kind: "quickfix",
          diagnostics: [diagnostic],
          edit: {
            changes: {
              [document.uri]: [
                {
                  range: {
                    start: diagnostic.range.start,
                    end: {
                      line: diagnostic.range.start.line,
                      character: diagnostic.range.start.character + 3,
                    },
                  },
                  newText: "let",
                },
              ],
            },
          },
        });
      }
      if (diagnostic.code === "unused-var" || diagnostic.code === "unused-param") {
        actions.push({
          title: "Prefix with underscore",
          kind: "quickfix",
          diagnostics: [diagnostic],
          edit: {
            changes: {
              [document.uri]: [
                {
                  range: {
                    start: diagnostic.range.start,
                    end: diagnostic.range.start,
                  },
                  newText: "_",
                },
              ],
            },
          },
        });
      }
    }
    actions.push({
      title: "Format document",
      kind: "source.format",
      edit: {
        changes: {
          [document.uri]: this.formatting({ textDocument: params.textDocument, options: {} }),
        },
      },
    });
    return actions;
  }
}
export function applyTextEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => {
    return b.range.start.line - a.range.start.line || b.range.start.character - a.range.start.character;
  });
  let result = text;
  for (const edit of sorted) {
    const start = positionToOffset(result, edit.range.start.line + 1, edit.range.start.character + 1);
    const end = positionToOffset(result, edit.range.end.line + 1, edit.range.end.character + 1);
    result = result.slice(0, start) + edit.newText + result.slice(end);
  }
  return result;
}
