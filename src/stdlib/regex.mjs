export class RegexSyntaxError extends SyntaxError {
  constructor(message, position, pattern) {
    super(`${message} at position ${position} in /${pattern}/`);
    this.name = 'RegexSyntaxError';
    this.position = position;
    this.pattern = pattern;
  }
}
const isDigit = (ch) => ch >= '0' && ch <= '9';
const isWord = (ch) => /[A-Za-z0-9_]/.test(ch);
const isSpace = (ch) => /\s/.test(ch);
const SET_TESTS = {
  digit: isDigit,
  word: isWord,
  space: isSpace,
};
class Parser {
  #pattern;
  #pos = 0;
  #flags;
  groupCount = 0;
  groupNames = new Map();
  constructor(pattern, flags) {
    this.#pattern = pattern;
    this.#flags = flags;
  }
  get pos() { return this.#pos; }
  peek() { return this.#pattern[this.#pos]; }
  next() { return this.#pattern[this.#pos++]; }
  eof() { return this.#pos >= this.#pattern.length; }
  fail(message, at = this.#pos) { throw new RegexSyntaxError(message, at, this.#pattern); }
  expect(ch) {
    if (this.next() !== ch) this.fail(`expected "${ch}"`);
  }
  skipExtended() {
    if (!this.#flags.includes('x')) return;
    for (;;) {
      while (!this.eof() && /\s/.test(this.peek())) this.#pos++;
      if (this.peek() === '#') {
        while (!this.eof() && this.peek() !== '\n') this.#pos++;
        continue;
      }
      break;
    }
  }
  parse() {
    const node = this.parseAlternation();
    this.skipExtended();
    if (!this.eof()) this.fail(`unexpected "${this.peek()}"`);
    return node;
  }
  parseAlternation() {
    const branches = [this.parseConcat()];
    for (;;) {
      this.skipExtended();
      if (this.peek() !== '|') break;
      this.#pos++;
      branches.push(this.parseConcat());
    }
    return branches.length === 1 ? branches[0] : { type: 'alt', branches };
  }
  parseConcat() {
    const items = [];
    for (;;) {
      this.skipExtended();
      if (this.eof() || this.peek() === '|' || this.peek() === ')') break;
      items.push(this.parseQuantified());
    }
    if (!items.length) return { type: 'empty' };
    return items.length === 1 ? items[0] : { type: 'concat', items };
  }
  parseQuantified() {
    let atom = this.parseAtom();
    for (;;) {
      this.skipExtended();
      const ch = this.peek();
      let min;
      let max;
      if (ch === '*') { min = 0; max = Infinity; this.#pos++; }
      else if (ch === '+') { min = 1; max = Infinity; this.#pos++; }
      else if (ch === '?') { min = 0; max = 1; this.#pos++; }
      else if (ch === '{') {
        const match = /^\{(\d+)(?:,(\d*))?\}/.exec(this.#pattern.slice(this.#pos));
        if (!match) break;
        min = Number(match[1]);
        max = match[2] === undefined ? min : match[2] === '' ? Infinity : Number(match[2]);
        if (max < min) this.fail('quantifier range is inverted');
        if (min > 1000 || (max !== Infinity && max > 1000)) this.fail('quantifier too large (max 1000)');
        this.#pos += match[0].length;
      } else break;
      if (atom.type === 'anchor') this.fail('quantifier cannot follow an anchor');
      let greedy = true;
      if (this.peek() === '?') { greedy = false; this.#pos++; }
      else if (this.peek() === '+') this.fail('possessive quantifiers are not supported by the NFA engine');
      atom = { type: 'repeat', node: atom, min, max, greedy };
    }
    return atom;
  }
  parseAtom() {
    const ch = this.next();
    if (ch === '(') return this.parseGroup();
    if (ch === '[') return this.parseClass();
    if (ch === '.') return { type: 'any' };
    if (ch === '^') return { type: 'anchor', kind: 'start' };
    if (ch === '$') return { type: 'anchor', kind: 'end' };
    if (ch === '\\') return this.parseEscape(false);
    if (ch === '*' || ch === '+' || ch === '?') this.fail(`quantifier "${ch}" has nothing to repeat`, this.#pos - 1);
    return { type: 'char', ch };
  }
  parseGroup() {
    let captureIndex = null;
    let name = null;
    if (this.peek() === '?') {
      this.#pos++;
      const kind = this.peek();
      if (kind === ':') {
        this.#pos++;
      } else if (kind === '<') {
        this.#pos++;
        if (this.peek() === '=' || this.peek() === '!') this.fail('lookbehind is not supported by the NFA engine');
        const start = this.#pos;
        while (!this.eof() && this.peek() !== '>') this.#pos++;
        if (this.eof()) this.fail('unterminated group name');
        name = this.#pattern.slice(start, this.#pos);
        if (!/^[A-Za-z_$][\w$]*$/.test(name)) this.fail(`invalid group name "${name}"`, start);
        this.#pos++;
        captureIndex = ++this.groupCount;
        if (this.groupNames.has(name)) this.fail(`duplicate group name "${name}"`, start);
        this.groupNames.set(name, captureIndex);
      } else if (kind === 'P') {
        this.#pos++;
        this.expect('<');
        const start = this.#pos;
        while (!this.eof() && this.peek() !== '>') this.#pos++;
        name = this.#pattern.slice(start, this.#pos);
        this.expect('>');
        captureIndex = ++this.groupCount;
        this.groupNames.set(name, captureIndex);
      } else if (kind === '=' || kind === '!') {
        this.fail('lookahead is not supported by the NFA engine');
      } else {
        this.fail(`unsupported group construct "(?${kind ?? ''}"`);
      }
    } else {
      captureIndex = ++this.groupCount;
    }
    const inner = this.parseAlternation();
    this.skipExtended();
    if (this.eof()) this.fail('unterminated group');
    this.expect(')');
    return { type: 'group', index: captureIndex, name, node: inner };
  }
  parseEscape(inClass) {
    if (this.eof()) this.fail('trailing backslash');
    const ch = this.next();
    const setMap = { d: ['digit', false], D: ['digit', true], w: ['word', false], W: ['word', true], s: ['space', false], S: ['space', true] };
    if (setMap[ch]) {
      const [set, negated] = setMap[ch];
      return inClass ? { set, negated } : { type: 'class', ranges: [], sets: [{ set, negated }], negated: false };
    }
    if (!inClass && ch === 'b') return { type: 'anchor', kind: 'wordBoundary' };
    if (!inClass && ch === 'B') return { type: 'anchor', kind: 'notWordBoundary' };
    if (!inClass && ch === 'A') return { type: 'anchor', kind: 'textStart' };
    if (!inClass && ch === 'z') return { type: 'anchor', kind: 'textEnd' };
    if (ch >= '1' && ch <= '9') this.fail('backreferences are not supported by the NFA engine');
    const simple = { n: '\n', r: '\r', t: '\t', f: '\f', v: '\v', 0: '\0', b: '\b' };
    if (simple[ch] !== undefined) return inClass ? { ch: simple[ch] } : { type: 'char', ch: simple[ch] };
    if (ch === 'x') {
      const hex = this.#pattern.slice(this.#pos, this.#pos + 2);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) this.fail('invalid \\x escape');
      this.#pos += 2;
      const decoded = String.fromCharCode(parseInt(hex, 16));
      return inClass ? { ch: decoded } : { type: 'char', ch: decoded };
    }
    if (ch === 'u') {
      let decoded;
      if (this.peek() === '{') {
        const close = this.#pattern.indexOf('}', this.#pos);
        if (close === -1) this.fail('unterminated \\u{...} escape');
        const hex = this.#pattern.slice(this.#pos + 1, close);
        if (!/^[0-9a-fA-F]+$/.test(hex)) this.fail('invalid \\u{...} escape');
        decoded = String.fromCodePoint(parseInt(hex, 16));
        this.#pos = close + 1;
      } else {
        const hex = this.#pattern.slice(this.#pos, this.#pos + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail('invalid \\u escape');
        decoded = String.fromCharCode(parseInt(hex, 16));
        this.#pos += 4;
      }
      if (decoded.length > 1 && !inClass) {
        return { type: 'concat', items: [...decoded].map((c) => ({ type: 'char', ch: c })) };
      }
      return inClass ? { ch: decoded[0] } : { type: 'char', ch: decoded };
    }
    if (ch === 'c') {
      if (this.eof()) this.fail('invalid \\c escape');
      const decoded = String.fromCharCode(this.next().toUpperCase().charCodeAt(0) & 31);
      return inClass ? { ch: decoded } : { type: 'char', ch: decoded };
    }
    return inClass ? { ch } : { type: 'char', ch };
  }
  parseClass() {
    let negated = false;
    if (this.peek() === '^') { negated = true; this.#pos++; }
    const ranges = [];
    const sets = [];
    let first = true;
    const readItem = () => {
      if (this.peek() === '\\') {
        this.#pos++;
        return this.parseEscape(true);
      }
      return { ch: this.next() };
    };
    while (!this.eof() && (this.peek() !== ']' || first)) {
      first = false;
      if (this.#pattern.startsWith('[:', this.#pos)) {
        const close = this.#pattern.indexOf(':]', this.#pos);
        if (close !== -1) {
          const name = this.#pattern.slice(this.#pos + 2, close);
          const posix = {
            alpha: [[65, 90], [97, 122]],
            digit: [[48, 57]],
            alnum: [[48, 57], [65, 90], [97, 122]],
            space: [[9, 13], [32, 32]],
            upper: [[65, 90]],
            lower: [[97, 122]],
            xdigit: [[48, 57], [65, 70], [97, 102]],
          };
          if (posix[name]) {
            ranges.push(...posix[name]);
            this.#pos = close + 2;
            continue;
          }
        }
      }
      const item = readItem();
      if (item.set) { sets.push(item); continue; }
      if (this.peek() === '-' && this.#pattern[this.#pos + 1] !== ']' && this.#pattern[this.#pos + 1] !== undefined) {
        this.#pos++;
        const endItem = readItem();
        if (endItem.set) this.fail('character class range endpoint cannot be a class escape');
        const lo = item.ch.codePointAt(0);
        const hi = endItem.ch.codePointAt(0);
        if (hi < lo) this.fail('character class range is inverted');
        ranges.push([lo, hi]);
      } else {
        const code = item.ch.codePointAt(0);
        ranges.push([code, code]);
      }
    }
    if (this.eof()) this.fail('unterminated character class');
    this.expect(']');
    return { type: 'class', ranges, sets, negated };
  }
}
function makeCharTest(node, flags) {
  const insensitive = flags.includes('i');
  if (node.type === 'any') {
    const dotAll = flags.includes('s');
    return (ch) => dotAll || ch !== '\n';
  }
  if (node.type === 'char') {
    const target = insensitive ? node.ch.toLowerCase() : node.ch;
    return (ch) => (insensitive ? ch.toLowerCase() : ch) === target;
  }
  if (node.type === 'class') {
    return (ch) => {
      const code = ch.codePointAt(0);
      let matched = node.ranges.some(([lo, hi]) => code >= lo && code <= hi);
      if (!matched && insensitive) {
        const lower = ch.toLowerCase().codePointAt(0);
        const upper = ch.toUpperCase().codePointAt(0);
        matched = node.ranges.some(([lo, hi]) =>
          (lower >= lo && lower <= hi) || (upper >= lo && upper <= hi));
      }
      if (!matched) {
        matched = node.sets.some(({ set, negated }) => SET_TESTS[set](ch) !== negated);
      }
      return node.negated ? !matched : matched;
    };
  }
  throw new Error(`cannot make char test for ${node.type}`);
}
class Compiler {
  #flags;
  program = [];
  constructor(flags) { this.#flags = flags; }
  emit(inst) {
    this.program.push(inst);
    return this.program.length - 1;
  }
  compile(node) {
    switch (node.type) {
      case 'empty':
        return;
      case 'char':
      case 'any':
      case 'class':
        this.emit({ op: 'char', test: makeCharTest(node, this.#flags) });
        return;
      case 'anchor':
        this.emit({ op: 'assert', kind: node.kind });
        return;
      case 'concat':
        for (const item of node.items) this.compile(item);
        return;
      case 'group': {
        if (node.index === null) { this.compile(node.node); return; }
        this.emit({ op: 'save', slot: node.index * 2 });
        this.compile(node.node);
        this.emit({ op: 'save', slot: node.index * 2 + 1 });
        return;
      }
      case 'alt': {
        const jumps = [];
        node.branches.forEach((branch, i) => {
          if (i === node.branches.length - 1) {
            this.compile(branch);
          } else {
            const splitAt = this.emit({ op: 'split', x: this.program.length + 1, y: -1 });
            this.compile(branch);
            jumps.push(this.emit({ op: 'jmp', x: -1 }));
            this.program[splitAt].y = this.program.length;
          }
        });
        for (const jump of jumps) this.program[jump].x = this.program.length;
        return;
      }
      case 'repeat':
        this.compileRepeat(node);
        return;
      default:
        throw new Error(`unknown AST node ${node.type}`);
    }
  }
  compileRepeat({ node, min, max, greedy }) {
    for (let i = 0; i < min; i++) this.compile(node);
    if (max === Infinity) {
      if (min === 0) {
        const splitAt = this.emit({ op: 'split', x: -1, y: -1 });
        const bodyStart = this.program.length;
        this.compile(node);
        this.emit({ op: 'jmp', x: splitAt });
        const after = this.program.length;
        this.program[splitAt].x = greedy ? bodyStart : after;
        this.program[splitAt].y = greedy ? after : bodyStart;
      } else {
        const splitAt = this.emit({ op: 'split', x: -1, y: -1 });
        const bodyStart = this.program.length;
        this.compile(node);
        this.emit({ op: 'jmp', x: splitAt });
        const after = this.program.length;
        this.program[splitAt].x = greedy ? bodyStart : after;
        this.program[splitAt].y = greedy ? after : bodyStart;
      }
      return;
    }
    const optional = max - min;
    const splits = [];
    for (let i = 0; i < optional; i++) {
      const splitAt = this.emit({ op: 'split', x: -1, y: -1 });
      splits.push({ splitAt, bodyStart: this.program.length });
      this.compile(node);
    }
    const after = this.program.length;
    for (const { splitAt, bodyStart } of splits) {
      this.program[splitAt].x = greedy ? bodyStart : after;
      this.program[splitAt].y = greedy ? after : bodyStart;
    }
  }
}
export class PawRegex {
  #program;
  #ast;
  source;
  flags;
  groupCount;
  groupNames;
  constructor(pattern, flags = '') {
    if (pattern instanceof PawRegex) {
      pattern = pattern.source;
      if (!flags) flags = pattern.flags;
    }
    this.source = String(pattern);
    this.flags = [...new Set(String(flags))].join('');
    for (const flag of this.flags) {
      if (!'gimsuyx'.includes(flag)) throw new RegexSyntaxError(`unsupported flag "${flag}"`, 0, this.source);
    }
    const parser = new Parser(this.source, this.flags);
    this.#ast = parser.parse();
    this.groupCount = parser.groupCount;
    this.groupNames = parser.groupNames;
    const compiler = new Compiler(this.flags);
    compiler.emit({ op: 'save', slot: 0 });
    compiler.compile(this.#ast);
    compiler.emit({ op: 'save', slot: 1 });
    compiler.emit({ op: 'match' });
    this.#program = compiler.program;
  }
  get programSize() { return this.#program.length; }
  get ast() { return this.#ast; }
  #assertionHolds(kind, text, pos) {
    const multiline = this.flags.includes('m');
    switch (kind) {
      case 'start':
        return pos === 0 || (multiline && text[pos - 1] === '\n');
      case 'end':
        return pos === text.length || (multiline && text[pos] === '\n');
      case 'textStart':
        return pos === 0;
      case 'textEnd':
        return pos === text.length;
      case 'wordBoundary':
      case 'notWordBoundary': {
        const before = pos > 0 && isWord(text[pos - 1]);
        const after = pos < text.length && isWord(text[pos]);
        const boundary = before !== after;
        return kind === 'wordBoundary' ? boundary : !boundary;
      }
      default:
        return false;
    }
  }
  #addThread(list, seen, pc, text, pos, captures) {
    if (seen.has(pc)) return;
    seen.add(pc);
    const inst = this.#program[pc];
    if (!inst) return;
    if (inst.op === 'jmp') {
      this.#addThread(list, seen, inst.x, text, pos, captures);
    } else if (inst.op === 'split') {
      this.#addThread(list, seen, inst.x, text, pos, captures);
      this.#addThread(list, seen, inst.y, text, pos, captures);
    } else if (inst.op === 'save') {
      const next = [...captures];
      next[inst.slot] = pos;
      this.#addThread(list, seen, pc + 1, text, pos, next);
    } else if (inst.op === 'assert') {
      if (this.#assertionHolds(inst.kind, text, pos)) {
        this.#addThread(list, seen, pc + 1, text, pos, captures);
      }
    } else {
      list.push({ pc, captures });
    }
  }
  #runAnchored(text, start) {
    let clist = [];
    this.#addThread(clist, new Set(), 0, text, start, new Array((this.groupCount + 1) * 2).fill(undefined));
    let matched = null;
    for (let pos = start; pos <= text.length; pos++) {
      const nlist = [];
      const seen = new Set();
      for (const thread of clist) {
        const inst = this.#program[thread.pc];
        if (inst.op === 'match') {
          matched = thread.captures;
          break;
        }
        if (inst.op === 'char' && pos < text.length && inst.test(text[pos])) {
          this.#addThread(nlist, seen, thread.pc + 1, text, pos + 1, thread.captures);
        }
      }
      if (pos === text.length) break;
      clist = nlist;
      if (!clist.length) break;
    }
    return matched;
  }
  exec(input, startIndex = 0) {
    const text = String(input);
    const from = Math.max(0, startIndex);
    for (let start = from; start <= text.length; start++) {
      const captures = this.#runAnchored(text, start);
      if (!captures) continue;
      const groups = [];
      for (let i = 0; i <= this.groupCount; i++) {
        const a = captures[i * 2];
        const b = captures[i * 2 + 1];
        groups.push(a === undefined || b === undefined ? undefined : text.slice(a, b));
      }
      const named = {};
      for (const [name, index] of this.groupNames) named[name] = groups[index];
      return {
        match: groups[0],
        index: captures[0],
        end: captures[1],
        groups: groups.slice(1),
        named,
        input: text,
      };
    }
    return null;
  }
  test(input) { return this.exec(input) !== null; }
  matchAll(input) {
    const text = String(input);
    const out = [];
    let pos = 0;
    while (pos <= text.length) {
      const result = this.exec(text, pos);
      if (!result) break;
      out.push(result);
      pos = result.end === result.index ? result.end + 1 : result.end;
    }
    return out;
  }
  replace(input, replacement) {
    const text = String(input);
    const matches = this.flags.includes('g') ? this.matchAll(text) : [this.exec(text)].filter(Boolean);
    if (!matches.length) return text;
    let out = '';
    let last = 0;
    for (const result of matches) {
      out += text.slice(last, result.index);
      if (typeof replacement === 'function') {
        out += replacement(result.match, ...result.groups, result.index, text, result.named);
      } else {
        out += String(replacement).replace(/\$(\$|&|\d+|<([^>]+)>)/g, (whole, token, name) => {
          if (token === '$') return '$';
          if (token === '&') return result.match;
          if (name !== undefined) return result.named[name] ?? '';
          const group = result.groups[Number(token) - 1];
          return group ?? '';
        });
      }
      last = result.end;
    }
    return out + text.slice(last);
  }
  split(input, limit = Infinity) {
    const text = String(input);
    const parts = [];
    let last = 0;
    for (const result of this.matchAll(text)) {
      if (parts.length >= limit) break;
      parts.push(text.slice(last, result.index));
      for (const group of result.groups) {
        if (parts.length < limit) parts.push(group);
      }
      last = result.end;
      if (result.end === text.length && result.index === result.end) break;
    }
    if (parts.length < limit) parts.push(text.slice(last));
    return parts.slice(0, limit);
  }
  toString() { return `/${this.source}/${this.flags}`; }
}
export function compileRegex(pattern, flags = '') {
  return new PawRegex(pattern, flags);
}
export function regexTest(pattern, text, flags = '') {
  return new PawRegex(pattern, flags).test(text);
}
export function regexMatch(pattern, text, flags = '') {
  return new PawRegex(pattern, flags).exec(text);
}
export function regexReplace(pattern, text, replacement, flags = 'g') {
  return new PawRegex(pattern, flags).replace(text, replacement);
}
