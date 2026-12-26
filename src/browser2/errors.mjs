export class PawSyntaxError extends Error {
  constructor(message, line = 1, col = 1, sourceName = '<anonymous>') {
    super(message);
    this.name = 'SyntaxError';
    this.line = line;
    this.col = col;
    this.sourceName = sourceName;
  }
  format() {
    return `${this.sourceName}:${this.line}:${this.col}: SyntaxError: ${this.message}`;
  }
}
export class PawRuntimeError extends Error {
  constructor(errorName, message, line = 0, col = 0) {
    super(message);
    this.name = errorName;
    this.errorName = errorName;
    this.line = line;
    this.col = col;
    this.guestStack = null;
  }
}
export class ThrowSignal {
  constructor(value) {
    this.value = value;
    this.isThrowSignal = true;
  }
}
export class ReturnSignal {
  constructor(value) {
    this.value = value;
    this.isReturnSignal = true;
  }
}
export class BreakSignal {
  constructor(label = null) {
    this.label = label;
    this.isBreakSignal = true;
  }
}
export class ContinueSignal {
  constructor(label = null) {
    this.label = label;
    this.isContinueSignal = true;
  }
}
export function isControlSignal(err) {
  return Boolean(err && (err.isReturnSignal || err.isBreakSignal || err.isContinueSignal));
}
export function positionOf(node) {
  if (!node || typeof node !== 'object') return { line: 0, col: 0 };
  return { line: node.line || 0, col: node.col || 0 };
}
export function hostError(errorName, message, node = null) {
  const pos = positionOf(node);
  return new PawRuntimeError(errorName, message, pos.line, pos.col);
}
export function typeError(message, node = null) {
  return hostError('TypeError', message, node);
}
export function referenceError(message, node = null) {
  return hostError('ReferenceError', message, node);
}
export function rangeError(message, node = null) {
  return hostError('RangeError', message, node);
}
export function syntaxErrorAt(message, node = null, sourceName = '<anonymous>') {
  const pos = positionOf(node);
  return new PawSyntaxError(message, pos.line || 1, pos.col || 1, sourceName);
}
export function formatFrame(frame) {
  const name = frame.name || '<anonymous>';
  const source = frame.sourceName || '<anonymous>';
  const line = frame.line || 0;
  const col = frame.col || 0;
  return `    at ${name} (${source}:${line}:${col})`;
}
export function formatGuestStack(errorName, message, frames) {
  const head = message ? `${errorName}: ${message}` : `${errorName}`;
  if (!frames || frames.length === 0) return head;
  const lines = [head];
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    lines.push(formatFrame(frames[i]));
  }
  return lines.join('\n');
}
export function cloneFrames(frames) {
  const out = [];
  for (const frame of frames || []) {
    out.push({
      name: frame.name || '<anonymous>',
      line: frame.line || 0,
      col: frame.col || 0,
      sourceName: frame.sourceName || '<anonymous>',
    });
  }
  return out;
}
export function describeHostError(err) {
  if (err instanceof PawSyntaxError) return err.format();
  if (err instanceof PawRuntimeError) {
    const where = err.line ? ` at ${err.line}:${err.col}` : '';
    return `${err.errorName}: ${err.message}${where}`;
  }
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}
export function assert(condition, message, node = null) {
  if (!condition) throw hostError('Error', `assertion failed: ${message}`, node);
  return true;
}
export class UnsupportedError extends PawRuntimeError {
  constructor(feature, node = null) {
    const pos = positionOf(node);
    super('SyntaxError', `unsupported feature: ${feature}`, pos.line, pos.col);
    this.feature = feature;
  }
}
export function unsupported(feature, node = null) {
  return new UnsupportedError(feature, node);
}
