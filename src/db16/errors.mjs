export class Db16Error extends Error {
  constructor(code, message) {
    super(code === 'ERR' ? message : `${code} ${message}`);
    this.name = new.target.name;
    this.code = code;
    this.rawMessage = message;
  }
  toRespError() {
    return this.code === 'ERR' ? `ERR ${this.rawMessage}` : this.message;
  }
}
export class WrongTypeError extends Db16Error {
  constructor(actual) {
    super('WRONGTYPE', `Operation against a key holding the wrong kind of value (actual: ${actual})`);
    this.actual = actual;
  }
}
export class SyntaxErrorDb extends Db16Error {
  constructor(detail = '') {
    super('ERR', detail ? `syntax error: ${detail}` : 'syntax error');
  }
}
export class ArityError extends Db16Error {
  constructor(command) {
    super('ERR', `wrong number of arguments for '${String(command).toLowerCase()}' command`);
    this.command = command;
  }
}
export class UnknownCommandError extends Db16Error {
  constructor(command, args = []) {
    super('ERR', `unknown command '${command}', with args beginning with: ${args.map((a) => `'${a}'`).join(' ')}`);
    this.command = command;
  }
}
export class NotIntegerError extends Db16Error {
  constructor() { super('ERR', 'value is not an integer or out of range'); }
}
export class NotFloatError extends Db16Error {
  constructor() { super('ERR', 'value is not a valid float'); }
}
export class OverflowError extends Db16Error {
  constructor(what = 'increment or decrement would overflow') { super('ERR', what); }
}
export class OutOfRangeError extends Db16Error {
  constructor(what = 'index out of range') { super('ERR', what); }
}
export class NoSuchKeyError extends Db16Error {
  constructor() { super('ERR', 'no such key'); }
}
export class BusyGroupError extends Db16Error {
  constructor() { super('BUSYGROUP', 'Consumer Group name already exists'); }
}
export class NoGroupError extends Db16Error {
  constructor(key, group) {
    super('NOGROUP', `No such key '${key}' or consumer group '${group}' in XREADGROUP with GROUP option`);
  }
}
export class MovedError extends Db16Error {
  constructor(slot, host, port) {
    super('MOVED', `${slot} ${host}:${port}`);
    this.slot = slot; this.host = host; this.port = port;
  }
}
export class AskError extends Db16Error {
  constructor(slot, host, port) {
    super('ASK', `${slot} ${host}:${port}`);
    this.slot = slot; this.host = host; this.port = port;
  }
}
export class ClusterDownError extends Db16Error {
  constructor(reason = 'Hash slot not served') { super('CLUSTERDOWN', reason); }
}
export class CrossSlotError extends Db16Error {
  constructor() { super('CROSSSLOT', "Keys in request don't hash to the same slot"); }
}
export class ExecAbortError extends Db16Error {
  constructor(reason) { super('EXECABORT', `Transaction discarded because of: ${reason}`); }
}
export class LoadingError extends Db16Error {
  constructor() { super('LOADING', 'Redis is loading the dataset in memory'); }
}
export class OomError extends Db16Error {
  constructor() { super('OOM', "command not allowed when used memory > 'maxmemory'."); }
}
export class ScriptError extends Db16Error {
  constructor(message, line = null) {
    super('ERR', line === null ? message : `script error at line ${line}: ${message}`);
    this.line = line;
  }
}
export class RespParseError extends Db16Error {
  constructor(message, offset = null) {
    super('ERR', offset === null ? `Protocol error: ${message}` : `Protocol error at byte ${offset}: ${message}`);
    this.offset = offset;
  }
}
export class SnapshotCorruptError extends Db16Error {
  constructor(detail) { super('ERR', `corrupt snapshot: ${detail}`); }
}
export function assertArity(command, args, min, max = Infinity) {
  if (args.length < min || args.length > max) throw new ArityError(command);
}
export function parseInteger(value, { min = -Number.MAX_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new NotIntegerError();
    if (value < min || value > max) throw new NotIntegerError();
    return value;
  }
  const text = String(value).trim();
  if (!/^[+-]?(0|[1-9][0-9]*)$/.test(text)) throw new NotIntegerError();
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) throw new NotIntegerError();
  return parsed;
}
export function tryParseInteger(value) {
  try { return parseInteger(value); } catch { return null; }
}
export function parseFloatStrict(value) {
  if (typeof value === 'number') {
    if (Number.isNaN(value)) throw new NotFloatError();
    return value;
  }
  const text = String(value).trim().toLowerCase();
  if (text === 'inf' || text === '+inf' || text === 'infinity') return Infinity;
  if (text === '-inf' || text === '-infinity') return -Infinity;
  if (text === 'nan') throw new NotFloatError();
  if (!/^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$/.test(text)) throw new NotFloatError();
  const parsed = Number(text);
  if (Number.isNaN(parsed)) throw new NotFloatError();
  return parsed;
}
export function formatFloat(value) {
  if (value === Infinity) return 'inf';
  if (value === -Infinity) return '-inf';
  if (Object.is(value, -0)) return '0';
  if (Number.isInteger(value) && Math.abs(value) < 1e17) return String(value);
  const rounded = Number(value.toPrecision(15));
  if (rounded !== 0 && (Math.abs(rounded) >= 1e17 || Math.abs(rounded) < 1e-4)) {
    return rounded.toExponential(14).replace(/\.?0+e/, 'e');
  }
  return String(rounded);
}
export function parseScoreBound(value) {
  const text = String(value).trim();
  let exclusive = false;
  let rest = text;
  if (rest.startsWith('(')) { exclusive = true; rest = rest.slice(1); }
  const score = parseFloatStrict(rest);
  return { score, exclusive };
}
export function inScoreRange(score, minBound, maxBound) {
  if (minBound.exclusive ? score <= minBound.score : score < minBound.score) return false;
  if (maxBound.exclusive ? score >= maxBound.score : score > maxBound.score) return false;
  return true;
}
export function normalizeIndex(index, length) {
  return index < 0 ? length + index : index;
}
export function clampRange(start, stop, length) {
  let from = normalizeIndex(start, length);
  let to = normalizeIndex(stop, length);
  if (from < 0) from = 0;
  if (to >= length) to = length - 1;
  if (from > to || from >= length || to < 0 || length === 0) return null;
  return [from, to];
}
export function toKey(value) {
  if (value === null || value === undefined) throw new SyntaxErrorDb('key must not be null');
  return String(value);
}
export function toValue(value) {
  if (value === null || value === undefined) throw new SyntaxErrorDb('value must not be null');
  return String(value);
}
export function isDb16Error(err) {
  return err instanceof Db16Error;
}
export function errorReply(err) {
  if (err instanceof Db16Error) return { error: err.toRespError(), code: err.code };
  return { error: `ERR ${err && err.message ? err.message : String(err)}`, code: 'ERR' };
}
