import { ExecAbortError, ScriptError, SyntaxErrorDb, errorReply } from './errors.mjs';
import { RespValue } from './resp.mjs';
import { crc32 } from './util.mjs';

export class ClientSession {
  constructor({ id = null, name = null, db = 0 } = {}) {
    this.id = id;
    this.name = name;
    this.db = db;
    this.protocol = 2;
    this.inMulti = false;
    this.queue = [];
    this.multiErrors = [];
    this.watched = new Map();
    this.dirtyCas = false;
    this.subscribed = false;
    this.authenticated = true;
    this.createdAt = Date.now();
    this.lastCommandAt = Date.now();
    this.commandsProcessed = 0;
  }
  watch(store, keys) {
    for (const key of keys) {
      this.watched.set(`${this.db}:${key}`, store.versionOf(this.db, key));
    }
    return RespValue.simple('OK');
  }
  unwatch() {
    this.watched.clear();
    this.dirtyCas = false;
    return RespValue.simple('OK');
  }
  checkWatch(store) {
    if (this.dirtyCas) return false;
    for (const [compound, version] of this.watched) {
      const separator = compound.indexOf(':');
      const db = Number(compound.slice(0, separator));
      const key = compound.slice(separator + 1);
      if (store.versionOf(db, key) !== version) return false;
    }
    return true;
  }
  beginMulti() {
    if (this.inMulti) throw new SyntaxErrorDb('MULTI calls can not be nested');
    this.inMulti = true;
    this.queue = [];
    this.multiErrors = [];
    return RespValue.simple('OK');
  }
  queueCommand(name, args) {
    if (!this.inMulti) throw new SyntaxErrorDb('not in MULTI');
    this.queue.push({ name: String(name).toUpperCase(), args: [...args] });
    return RespValue.simple('QUEUED');
  }
  noteQueueError(err) {
    this.multiErrors.push(err);
  }
  discard() {
    if (!this.inMulti) throw new SyntaxErrorDb('DISCARD without MULTI');
    this.inMulti = false;
    this.queue = [];
    this.multiErrors = [];
    this.unwatch();
    return RespValue.simple('OK');
  }
  exec(store, executor) {
    if (!this.inMulti) throw new SyntaxErrorDb('EXEC without MULTI');
    const queue = this.queue;
    const errors = this.multiErrors;
    this.inMulti = false;
    this.queue = [];
    this.multiErrors = [];
    if (errors.length > 0) {
      this.unwatch();
      throw new ExecAbortError(errors[0].message || String(errors[0]));
    }
    if (!this.checkWatch(store)) {
      this.unwatch();
      return null;
    }
    this.unwatch();
    const results = [];
    for (const item of queue) {
      try {
        results.push(executor(item.name, item.args, this));
      } catch (err) {
        results.push(RespValue.error(errorReply(err).error));
      }
    }
    return results;
  }
  reset() {
    this.inMulti = false;
    this.queue = [];
    this.multiErrors = [];
    this.unwatch();
    this.db = 0;
    this.subscribed = false;
    return RespValue.simple('RESET');
  }
}
export class TransactionManager {
  constructor(store) {
    this.store = store;
    this.sessions = new Set();
    this.commits = 0;
    this.aborts = 0;
    this.watchAborts = 0;
    store.onChange((event) => {
      if (!event.key) return;
      const compound = `${event.db}:${event.key}`;
      for (const session of this.sessions) {
        if (session.watched.has(compound)) session.dirtyCas = true;
      }
    });
  }
  track(session) {
    this.sessions.add(session);
    return session;
  }
  untrack(session) {
    this.sessions.delete(session);
  }
  execSession(session, executor) {
    try {
      const result = session.exec(this.store, executor);
      if (result === null) this.watchAborts += 1;
      else this.commits += 1;
      return result;
    } catch (err) {
      this.aborts += 1;
      throw err;
    }
  }
  stats() {
    return {
      trackedSessions: this.sessions.size,
      commits: this.commits,
      aborts: this.aborts,
      watchAborts: this.watchAborts,
    };
  }
}
const TOKEN_SPEC = [
  ['whitespace', /^[ \t\r\n]+/],
  ['comment', /^--.*(?:\n|$)/],
  ['number', /^[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/],
  ['string', /^'(?:\\.|[^'\\])*'|^"(?:\\.|[^"\\])*"/],
  ['name', /^[A-Za-z_][A-Za-z0-9_]*/],
  ['operator', /^(==|~=|<=|>=|\.\.|[+\-*\/%<>=(),{}\[\];.#])/],
];
export function tokenizeScript(source) {
  const tokens = [];
  let rest = String(source);
  let line = 1;
  while (rest.length > 0) {
    let matched = false;
    for (const [kind, regex] of TOKEN_SPEC) {
      const match = regex.exec(rest);
      if (!match) continue;
      const text = match[0];
      line += (text.match(/\n/g) || []).length;
      if (kind !== 'whitespace' && kind !== 'comment') {
        tokens.push({ kind, text, line });
      }
      rest = rest.slice(text.length);
      matched = true;
      break;
    }
    if (!matched) throw new ScriptError(`unexpected character '${rest[0]}'`, line);
  }
  tokens.push({ kind: 'eof', text: '', line });
  return tokens;
}
class ScriptParser {
  constructor(tokens) {
    this.tokens = tokens;
    this.pos = 0;
  }
  peek() { return this.tokens[this.pos]; }
  next() { const token = this.tokens[this.pos]; this.pos += 1; return token; }
  expect(text) {
    const token = this.next();
    if (token.text !== text) throw new ScriptError(`expected '${text}', got '${token.text}'`, token.line);
    return token;
  }
  match(text) {
    if (this.peek().text === text) { this.pos += 1; return true; }
    return false;
  }
  matchName(name) {
    const token = this.peek();
    if (token.kind === 'name' && token.text === name) { this.pos += 1; return true; }
    return false;
  }
  parseProgram() {
    const statements = [];
    while (this.peek().kind !== 'eof') {
      statements.push(this.parseStatement());
      this.match(';');
    }
    return { kind: 'program', statements };
  }
  parseBlock(endNames) {
    const statements = [];
    while (this.peek().kind !== 'eof' && !endNames.includes(this.peek().text)) {
      statements.push(this.parseStatement());
      this.match(';');
    }
    return statements;
  }
  parseStatement() {
    const token = this.peek();
    if (token.kind === 'name' && token.text === 'local') {
      this.next();
      const nameToken = this.next();
      if (nameToken.kind !== 'name') throw new ScriptError('expected variable name after local', nameToken.line);
      this.expect('=');
      return { kind: 'assign', name: nameToken.text, value: this.parseExpression(), line: token.line };
    }
    if (token.kind === 'name' && token.text === 'return') {
      this.next();
      if (this.peek().kind === 'eof' || this.peek().text === ';' || this.peek().text === 'end') {
        return { kind: 'return', value: { kind: 'nil' }, line: token.line };
      }
      return { kind: 'return', value: this.parseExpression(), line: token.line };
    }
    if (token.kind === 'name' && token.text === 'if') {
      this.next();
      const condition = this.parseExpression();
      if (!this.matchName('then')) throw new ScriptError('expected then', this.peek().line);
      const thenBody = this.parseBlock(['else', 'elseif', 'end']);
      let elseBody = [];
      if (this.matchName('elseif')) {
        const nestedCondition = this.parseExpression();
        if (!this.matchName('then')) throw new ScriptError('expected then', this.peek().line);
        const nestedThen = this.parseBlock(['else', 'end']);
        if (this.matchName('else')) elseBody = this.parseBlock(['end']);
        this.expectName('end');
        return {
          kind: 'if', condition, thenBody,
          elseBody: [{ kind: 'if', condition: nestedCondition, thenBody: nestedThen, elseBody }],
          line: token.line,
        };
      }
      if (this.matchName('else')) elseBody = this.parseBlock(['end']);
      this.expectName('end');
      return { kind: 'if', condition, thenBody, elseBody, line: token.line };
    }
    if (token.kind === 'name' && token.text === 'for') {
      this.next();
      const nameToken = this.next();
      if (nameToken.kind !== 'name') throw new ScriptError('expected loop variable', nameToken.line);
      this.expect('=');
      const from = this.parseExpression();
      this.expect(',');
      const to = this.parseExpression();
      let step = { kind: 'number', value: 1 };
      if (this.match(',')) step = this.parseExpression();
      if (!this.matchName('do')) throw new ScriptError('expected do', this.peek().line);
      const body = this.parseBlock(['end']);
      this.expectName('end');
      return { kind: 'for', name: nameToken.text, from, to, step, body, line: token.line };
    }
    if (token.kind === 'name' && token.text === 'while') {
      this.next();
      const condition = this.parseExpression();
      if (!this.matchName('do')) throw new ScriptError('expected do', this.peek().line);
      const body = this.parseBlock(['end']);
      this.expectName('end');
      return { kind: 'while', condition, body, line: token.line };
    }
    const expression = this.parseExpression();
    if (this.match('=')) {
      if (expression.kind !== 'variable' && expression.kind !== 'index') {
        throw new ScriptError('invalid assignment target', token.line);
      }
      return { kind: 'assignTarget', target: expression, value: this.parseExpression(), line: token.line };
    }
    return { kind: 'expression', value: expression, line: token.line };
  }
  expectName(name) {
    const token = this.next();
    if (token.kind !== 'name' || token.text !== name) {
      throw new ScriptError(`expected '${name}', got '${token.text}'`, token.line);
    }
  }
  parseExpression() {
    return this.parseOr();
  }
  parseOr() {
    let left = this.parseAnd();
    while (this.peek().kind === 'name' && this.peek().text === 'or') {
      this.next();
      left = { kind: 'binary', op: 'or', left, right: this.parseAnd() };
    }
    return left;
  }
  parseAnd() {
    let left = this.parseComparison();
    while (this.peek().kind === 'name' && this.peek().text === 'and') {
      this.next();
      left = { kind: 'binary', op: 'and', left, right: this.parseComparison() };
    }
    return left;
  }
  parseComparison() {
    let left = this.parseConcat();
    while (['==', '~=', '<', '>', '<=', '>='].includes(this.peek().text)) {
      const op = this.next().text;
      left = { kind: 'binary', op, left, right: this.parseConcat() };
    }
    return left;
  }
  parseConcat() {
    let left = this.parseAddSub();
    if (this.peek().text === '..') {
      this.next();
      left = { kind: 'binary', op: '..', left, right: this.parseConcat() };
    }
    return left;
  }
  parseAddSub() {
    let left = this.parseMulDiv();
    while (this.peek().text === '+' || this.peek().text === '-') {
      const op = this.next().text;
      left = { kind: 'binary', op, left, right: this.parseMulDiv() };
    }
    return left;
  }
  parseMulDiv() {
    let left = this.parseUnary();
    while (['*', '/', '%'].includes(this.peek().text)) {
      const op = this.next().text;
      left = { kind: 'binary', op, left, right: this.parseUnary() };
    }
    return left;
  }
  parseUnary() {
    const token = this.peek();
    if (token.text === '-') {
      this.next();
      return { kind: 'unary', op: '-', value: this.parseUnary() };
    }
    if (token.kind === 'name' && token.text === 'not') {
      this.next();
      return { kind: 'unary', op: 'not', value: this.parseUnary() };
    }
    if (token.text === '#') {
      this.next();
      return { kind: 'unary', op: '#', value: this.parseUnary() };
    }
    return this.parsePostfix();
  }
  parsePostfix() {
    let node = this.parsePrimary();
    for (;;) {
      if (this.match('[')) {
        const index = this.parseExpression();
        this.expect(']');
        node = { kind: 'index', target: node, index };
      } else if (this.match('.')) {
        const field = this.next();
        if (field.kind !== 'name') throw new ScriptError('expected field name after .', field.line);
        node = { kind: 'index', target: node, index: { kind: 'string', value: field.text } };
      } else if (this.peek().text === '(') {
        this.next();
        const args = [];
        if (this.peek().text !== ')') {
          args.push(this.parseExpression());
          while (this.match(',')) args.push(this.parseExpression());
        }
        this.expect(')');
        node = { kind: 'call', target: node, args };
      } else {
        break;
      }
    }
    return node;
  }
  parsePrimary() {
    const token = this.next();
    if (token.kind === 'number') return { kind: 'number', value: Number(token.text) };
    if (token.kind === 'string') return { kind: 'string', value: decodeScriptString(token.text) };
    if (token.text === '(') {
      const inner = this.parseExpression();
      this.expect(')');
      return inner;
    }
    if (token.text === '{') {
      const items = [];
      if (this.peek().text !== '}') {
        items.push(this.parseTableItem());
        while (this.match(',') || this.match(';')) {
          if (this.peek().text === '}') break;
          items.push(this.parseTableItem());
        }
      }
      this.expect('}');
      return { kind: 'table', items };
    }
    if (token.kind === 'name') {
      if (token.text === 'true') return { kind: 'boolean', value: true };
      if (token.text === 'false') return { kind: 'boolean', value: false };
      if (token.text === 'nil') return { kind: 'nil' };
      return { kind: 'variable', name: token.text };
    }
    throw new ScriptError(`unexpected token '${token.text}'`, token.line);
  }
  parseTableItem() {
    if (this.peek().kind === 'name' && this.tokens[this.pos + 1]?.text === '=') {
      const name = this.next().text;
      this.expect('=');
      return { key: { kind: 'string', value: name }, value: this.parseExpression() };
    }
    if (this.peek().text === '[') {
      const saved = this.pos;
      this.next();
      const key = this.parseExpression();
      if (this.match(']') && this.match('=')) {
        return { key, value: this.parseExpression() };
      }
      this.pos = saved;
    }
    return { key: null, value: this.parseExpression() };
  }
}
function decodeScriptString(text) {
  const quote = text[0];
  const inner = text.slice(1, -1);
  let out = '';
  for (let i = 0; i < inner.length; i += 1) {
    if (inner[i] === '\\' && i + 1 < inner.length) {
      const next = inner[i + 1];
      const escapes = { n: '\n', r: '\r', t: '\t', '\\': '\\', "'": "'", '"': '"' };
      out += escapes[next] ?? next;
      i += 1;
    } else {
      out += inner[i];
    }
  }
  void quote;
  return out;
}
class ReturnSignal {
  constructor(value) { this.value = value; }
}
export class ScriptEngine {
  constructor({ maxSteps = 100000 } = {}) {
    this.cache = new Map();
    this.maxSteps = maxSteps;
    this.runs = 0;
    this.errors = 0;
  }
  sha1Like(source) {
    const hash = crc32(String(source));
    const second = crc32(`db16:${source}`, hash);
    const third = crc32(`${source}:script`, second);
    return [hash, second, third, crc32(String(source.length), third), crc32(source.split('').reverse().join(''), hash)]
      .map((part) => part.toString(16).padStart(8, '0')).join('');
  }
  load(source) {
    const sha = this.sha1Like(source);
    if (!this.cache.has(sha)) {
      const ast = new ScriptParser(tokenizeScript(source)).parseProgram();
      this.cache.set(sha, { source: String(source), ast });
    }
    return sha;
  }
  exists(sha) { return this.cache.has(sha); }
  flush() {
    const count = this.cache.size;
    this.cache.clear();
    return count;
  }
  run(source, { keys = [], argv = [], callCommand } = {}) {
    const sha = this.load(source);
    return this.runBySha(sha, { keys, argv, callCommand });
  }
  runBySha(sha, { keys = [], argv = [], callCommand } = {}) {
    const cached = this.cache.get(sha);
    if (!cached) throw new ScriptError(`NOSCRIPT No matching script. Please use EVAL.`);
    this.runs += 1;
    const env = new Map();
    env.set('KEYS', [...keys]);
    env.set('ARGV', [...argv]);
    let steps = 0;
    const step = () => {
      steps += 1;
      if (steps > this.maxSteps) throw new ScriptError('script exceeded maximum steps (possible infinite loop)');
    };
    const redisObject = {
      call: (...args) => {
        if (!callCommand) throw new ScriptError('redis.call is not available in this context');
        return convertReplyToScript(callCommand(String(args[0]), args.slice(1).map(scriptToArg)));
      },
      pcall: (...args) => {
        try {
          return redisObject.call(...args);
        } catch (err) {
          return { err: err.message || String(err) };
        }
      },
      status_reply: (text) => ({ ok: String(text) }),
      error_reply: (text) => ({ err: String(text) }),
      log: () => null,
      replicate_commands: () => true,
    };
    env.set('redis', redisObject);
    env.set('tonumber', (value) => {
      const number = Number(value);
      return Number.isNaN(number) ? null : number;
    });
    env.set('tostring', (value) => scriptToString(value));
    env.set('type', (value) => scriptType(value));
    const evaluate = (node) => {
      step();
      switch (node.kind) {
        case 'number': return node.value;
        case 'string': return node.value;
        case 'boolean': return node.value;
        case 'nil': return null;
        case 'variable': return env.has(node.name) ? env.get(node.name) : null;
        case 'table': {
          const hasKeys = node.items.some((item) => item.key !== null);
          if (!hasKeys) return node.items.map((item) => evaluate(item.value));
          const out = {};
          let arrayIndex = 1;
          for (const item of node.items) {
            const key = item.key ? evaluate(item.key) : arrayIndex++;
            out[String(key)] = evaluate(item.value);
          }
          return out;
        }
        case 'index': {
          const target = evaluate(node.target);
          const index = evaluate(node.index);
          if (target === null || target === undefined) {
            throw new ScriptError(`attempt to index a nil value`);
          }
          if (Array.isArray(target)) {
            const idx = Number(index) - 1;
            return idx >= 0 && idx < target.length ? target[idx] : null;
          }
          if (typeof target === 'string') {
            if (index === 'len') return () => target.length;
            return null;
          }
          const value = target[String(index)];
          return value === undefined ? null : value;
        }
        case 'call': {
          const target = evaluate(node.target);
          if (typeof target !== 'function') throw new ScriptError('attempt to call a non-function value');
          const args = node.args.map(evaluate);
          return target(...args);
        }
        case 'unary': {
          const value = evaluate(node.value);
          if (node.op === '-') return -Number(value);
          if (node.op === 'not') return !isTruthy(value);
          if (node.op === '#') {
            if (Array.isArray(value) || typeof value === 'string') return value.length;
            if (value && typeof value === 'object') return Object.keys(value).length;
            throw new ScriptError('attempt to get length of a non-table value');
          }
          throw new ScriptError(`unknown unary operator ${node.op}`);
        }
        case 'binary': return evaluateBinary(node, evaluate);
        default: throw new ScriptError(`unknown expression kind ${node.kind}`);
      }
    };
    const executeBlock = (statements) => {
      for (const statement of statements) executeStatement(statement);
    };
    const executeStatement = (node) => {
      step();
      switch (node.kind) {
        case 'assign':
          env.set(node.name, evaluate(node.value));
          return;
        case 'assignTarget': {
          const value = evaluate(node.value);
          if (node.target.kind === 'variable') {
            env.set(node.target.name, value);
          } else {
            const target = evaluate(node.target.target);
            const index = evaluate(node.target.index);
            if (Array.isArray(target)) target[Number(index) - 1] = value;
            else if (target && typeof target === 'object') target[String(index)] = value;
            else throw new ScriptError('invalid assignment target');
          }
          return;
        }
        case 'return':
          throw new ReturnSignal(evaluate(node.value));
        case 'if':
          if (isTruthy(evaluate(node.condition))) executeBlock(node.thenBody);
          else executeBlock(node.elseBody);
          return;
        case 'for': {
          const from = Number(evaluate(node.from));
          const to = Number(evaluate(node.to));
          const stepValue = Number(evaluate(node.step)) || 1;
          if (stepValue > 0) {
            for (let value = from; value <= to; value += stepValue) {
              step();
              env.set(node.name, value);
              executeBlock(node.body);
            }
          } else {
            for (let value = from; value >= to; value += stepValue) {
              step();
              env.set(node.name, value);
              executeBlock(node.body);
            }
          }
          return;
        }
        case 'while':
          while (isTruthy(evaluate(node.condition))) {
            step();
            executeBlock(node.body);
          }
          return;
        case 'expression':
          evaluate(node.value);
          return;
        default:
          throw new ScriptError(`unknown statement kind ${node.kind}`);
      }
    };
    try {
      executeBlock(cached.ast.statements);
      return null;
    } catch (err) {
      if (err instanceof ReturnSignal) return convertScriptToReply(err.value);
      this.errors += 1;
      throw err;
    }
  }
}
function evaluateBinary(node, evaluate) {
  if (node.op === 'and') {
    const left = evaluate(node.left);
    return isTruthy(left) ? evaluate(node.right) : left;
  }
  if (node.op === 'or') {
    const left = evaluate(node.left);
    return isTruthy(left) ? left : evaluate(node.right);
  }
  const left = evaluate(node.left);
  const right = evaluate(node.right);
  switch (node.op) {
    case '+': return Number(left) + Number(right);
    case '-': return Number(left) - Number(right);
    case '*': return Number(left) * Number(right);
    case '/': return Number(left) / Number(right);
    case '%': return Number(left) % Number(right);
    case '..': return scriptToString(left) + scriptToString(right);
    case '==': return looseEquals(left, right);
    case '~=': return !looseEquals(left, right);
    case '<': return compareScript(left, right) < 0;
    case '>': return compareScript(left, right) > 0;
    case '<=': return compareScript(left, right) <= 0;
    case '>=': return compareScript(left, right) >= 0;
    default: throw new ScriptError(`unknown operator ${node.op}`);
  }
}
function isTruthy(value) {
  return value !== null && value !== undefined && value !== false;
}
function looseEquals(a, b) {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (typeof a === 'number' && typeof b === 'string') return a === Number(b);
  if (typeof a === 'string' && typeof b === 'number') return Number(a) === b;
  return a === b;
}
function compareScript(a, b) {
  if (typeof a === 'number' || typeof b === 'number') {
    const diff = Number(a) - Number(b);
    return diff < 0 ? -1 : diff > 0 ? 1 : 0;
  }
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
function scriptToString(value) {
  if (value === null || value === undefined) return 'nil';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}
function scriptType(value) {
  if (value === null || value === undefined) return 'nil';
  if (Array.isArray(value)) return 'table';
  return typeof value;
}
function scriptToArg(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(value);
  return String(value);
}
function convertReplyToScript(reply) {
  if (reply instanceof RespValue) {
    if (reply.type === 'simple') return { ok: reply.value };
    if (reply.type === 'error') throw new ScriptError(reply.value);
    return convertReplyToScript(reply.unwrap());
  }
  if (reply instanceof Map) {
    const out = [];
    for (const [k, v] of reply) { out.push(k); out.push(convertReplyToScript(v)); }
    return out;
  }
  if (reply instanceof Set) return [...reply];
  if (Array.isArray(reply)) return reply.map(convertReplyToScript);
  return reply;
}
function convertScriptToReply(value) {
  if (value === null || value === undefined || value === false) return null;
  if (value === true) return 1;
  if (typeof value === 'number') return Number.isInteger(value) ? value : String(value);
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(convertScriptToReply);
  if (value && typeof value === 'object') {
    if (typeof value.ok === 'string') return RespValue.simple(value.ok);
    if (typeof value.err === 'string') return RespValue.error(value.err);
    const out = [];
    for (const [k, v] of Object.entries(value)) { out.push(k); out.push(convertScriptToReply(v)); }
    return out;
  }
  return String(value);
}
