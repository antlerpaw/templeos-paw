import { parseExpression, parseMethodSource } from './parser.mjs';
import { describeValue, selectorKind } from './values.mjs';
export class Formatter {
  constructor(options = {}) {
    this.indentSize = options.indentSize ?? 2;
    this.maxLineLength = options.maxLineLength ?? 80;
  }
  indent(level) {
    return ' '.repeat(level * this.indentSize);
  }
  formatSource(source) {
    return this.formatSequence(parseExpression(source), 0);
  }
  formatMethodSource(source) {
    return this.formatMethod(parseMethodSource(source));
  }
  formatMethod(node) {
    const header = this.formatMethodHeader(node);
    const body = this.formatSequence(node.body, 1);
    if (body.length === 0) {
      return header;
    }
    return `${header}\n${body}`;
  }
  formatMethodHeader(node) {
    const kind = selectorKind(node.selector);
    if (kind === 'unary') {
      return node.selector;
    }
    if (kind === 'binary') {
      return `${node.selector} ${node.params[0]}`;
    }
    const keywords = node.selector.split(':').filter(Boolean);
    return keywords.map((keyword, index) => `${keyword}: ${node.params[index]}`).join(' ');
  }
  formatSequence(node, level) {
    const lines = [];
    if (node.temps.length > 0) {
      lines.push(`${this.indent(level)}| ${node.temps.join(' ')} |`);
    }
    node.statements.forEach((statement, index) => {
      const text = this.formatNode(statement, level, 0);
      const suffix = index < node.statements.length - 1 ? '.' : '';
      const statementLines = text.split('\n');
      statementLines[0] = `${this.indent(level)}${statementLines[0]}`;
      statementLines[statementLines.length - 1] += suffix;
      lines.push(...statementLines);
    });
    return lines.join('\n');
  }
  formatNode(node, level = 0, parentPrecedence = 0) {
    switch (node.type) {
      case 'Literal':
        return describeValue(node.value);
      case 'Variable':
        return node.name;
      case 'Self':
        return 'self';
      case 'Super':
        return 'super';
      case 'ArrayLiteral':
        return `#(${node.elements.map((element) => this.formatLiteralElement(element)).join(' ')})`;
      case 'ByteArrayLiteral':
        return `#[${node.bytes.join(' ')}]`;
      case 'DynamicArray':
        return `{${node.elements.map((element) => this.formatNode(element, level, 0)).join('. ')}}`;
      case 'Assignment':
        return `${node.name} := ${this.formatNode(node.value, level, 0)}`;
      case 'Return':
        return `^${this.formatNode(node.value, level, 0)}`;
      case 'Block':
        return this.formatBlock(node, level);
      case 'Message':
        return this.formatMessage(node, level, parentPrecedence);
      case 'Cascade':
        return this.formatCascade(node, level);
      case 'Sequence':
        return this.formatSequence(node, level);
      case 'Method':
        return this.formatMethod(node);
      default:
        return `<${node.type}>`;
    }
  }
  formatLiteralElement(element) {
    if (element && element.type === 'ArrayLiteral') {
      return `#(${element.elements.map((nested) => this.formatLiteralElement(nested)).join(' ')})`;
    }
    if (element && element.type === 'ByteArrayLiteral') {
      return `#[${element.bytes.join(' ')}]`;
    }
    if (typeof element === 'string') {
      return `'${element.replaceAll("'", "''")}'`;
    }
    return describeValue(element);
  }
  formatBlock(node, level) {
    const params = node.params.length > 0
      ? `${node.params.map((param) => `:${param}`).join(' ')} | `
      : '';
    const statements = node.body.statements;
    if (statements.length === 0) {
      return `[${params}]`;
    }
    if (statements.length === 1 && node.body.temps.length === 0) {
      const inner = this.formatNode(statements[0], level, 0);
      if (!inner.includes('\n') && inner.length + params.length < this.maxLineLength) {
        return `[${params}${inner}]`;
      }
    }
    const body = this.formatSequence(node.body, level + 1);
    return `[${params}\n${body}\n${this.indent(level)}]`;
  }
  precedenceOf(node) {
    if (node.type !== 'Message') return 4;
    if (node.kind === 'unary') return 3;
    if (node.kind === 'binary') return 2;
    return 1;
  }
  formatReceiver(node, level, neededPrecedence) {
    const text = this.formatNode(node, level, neededPrecedence);
    if (this.precedenceOf(node) < neededPrecedence) {
      return `(${text})`;
    }
    return text;
  }
  formatMessage(node, level, parentPrecedence) {
    const precedence = this.precedenceOf(node);
    let text;
    if (node.kind === 'unary') {
      text = `${this.formatReceiver(node.receiver, level, 3)} ${node.selector}`;
    } else if (node.kind === 'binary') {
      const receiver = this.formatReceiver(node.receiver, level, 2);
      const arg = this.formatReceiver(node.args[0], level, 3);
      text = `${receiver} ${node.selector} ${arg}`;
    } else {
      const receiver = this.formatReceiver(node.receiver, level, 2);
      const keywords = node.selector.split(':').filter(Boolean);
      const parts = keywords.map((keyword, index) => (
        `${keyword}: ${this.formatReceiver(node.args[index], level, 2)}`
      ));
      const joined = `${receiver} ${parts.join(' ')}`;
      if (joined.length <= this.maxLineLength || parts.length === 1) {
        text = joined;
      } else {
        text = `${receiver}\n${parts.map((part) => `${this.indent(level + 1)}${part}`).join('\n')}`;
      }
    }
    if (precedence < parentPrecedence) {
      return `(${text})`;
    }
    return text;
  }
  formatCascade(node, level) {
    const receiver = this.formatReceiver(node.receiver, level, 2);
    const messages = node.messages.map((message) => {
      if (message.kind === 'unary') return message.selector;
      if (message.kind === 'binary') {
        return `${message.selector} ${this.formatReceiver(message.args[0], level, 3)}`;
      }
      const keywords = message.selector.split(':').filter(Boolean);
      return keywords.map((keyword, index) => (
        `${keyword}: ${this.formatReceiver(message.args[index], level, 2)}`
      )).join(' ');
    });
    const joined = `${receiver} ${messages.join('; ')}`;
    if (joined.length <= this.maxLineLength) {
      return joined;
    }
    return `${receiver} ${messages[0]}\n${messages.slice(1).map((message) => `${this.indent(level + 1)}; ${message}`).join('\n')}`;
  }
}
export function formatSource(source, options = {}) {
  return new Formatter(options).formatSource(source);
}
export function formatMethodSource(source, options = {}) {
  return new Formatter(options).formatMethodSource(source);
}
export function formatNode(node, options = {}) {
  return new Formatter(options).formatNode(node);
}
export function formatSequence(node, options = {}) {
  return new Formatter(options).formatSequence(node, 0);
}
