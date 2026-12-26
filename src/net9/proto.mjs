// .proto file parser and codegen-lite.
// Lexes and parses proto2/proto3 sources into descriptor objects
// (messages, enums, services), links type references across scopes,
// renders descriptors back to .proto text and generates JS stub code.

import {
  SCALAR_TYPES,
  defineEnum,
  defineMessage,
  defineMethod,
  defineService,
} from './descriptor.mjs';

export class ProtoParseError extends Error {
  constructor(message, line, column) {
    super(`${message} at line ${line}, column ${column}`);
    this.name = 'ProtoParseError';
    this.line = line;
    this.column = column;
  }
}

export function tokenizeProto(source) {
  const text = String(source);
  const tokens = [];
  let pos = 0;
  let line = 1;
  let column = 1;
  const advance = (count) => {
    for (let i = 0; i < count; i += 1) {
      if (text[pos] === '\n') {
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
      pos += 1;
    }
  };
  while (pos < text.length) {
    const ch = text[pos];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      advance(1);
      continue;
    }
    if (ch === '/' && text[pos + 1] === '/') {
      while (pos < text.length && text[pos] !== '\n') {
        advance(1);
      }
      continue;
    }
    if (ch === '/' && text[pos + 1] === '*') {
      const startLine = line;
      const startColumn = column;
      advance(2);
      let closed = false;
      while (pos < text.length) {
        if (text[pos] === '*' && text[pos + 1] === '/') {
          advance(2);
          closed = true;
          break;
        }
        advance(1);
      }
      if (!closed) {
        throw new ProtoParseError(
          'unterminated block comment',
          startLine,
          startColumn,
        );
      }
      continue;
    }
    const tokenLine = line;
    const tokenColumn = column;
    if (/[A-Za-z_]/.test(ch)) {
      let value = '';
      while (pos < text.length && /[A-Za-z0-9_]/.test(text[pos])) {
        value += text[pos];
        advance(1);
      }
      tokens.push({
        kind: 'ident', value, line: tokenLine, column: tokenColumn,
      });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let value = '';
      if (ch === '0' && (text[pos + 1] === 'x' || text[pos + 1] === 'X')) {
        value += text[pos];
        value += text[pos + 1];
        advance(2);
        while (pos < text.length && /[0-9A-Fa-f]/.test(text[pos])) {
          value += text[pos];
          advance(1);
        }
      } else {
        while (pos < text.length && /[0-9.eE+-]/.test(text[pos])) {
          const current = text[pos];
          if ((current === '+' || current === '-')
            && !/[eE]/.test(value.slice(-1))) {
            break;
          }
          value += current;
          advance(1);
        }
      }
      tokens.push({
        kind: 'number', value, line: tokenLine, column: tokenColumn,
      });
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      advance(1);
      let value = '';
      let closed = false;
      while (pos < text.length) {
        const current = text[pos];
        if (current === quote) {
          advance(1);
          closed = true;
          break;
        }
        if (current === '\\') {
          const next = text[pos + 1];
          const escapes = {
            n: '\n', r: '\r', t: '\t', '\\': '\\',
            "'": "'", '"': '"', '0': '\0',
          };
          if (next === 'x' || next === 'X') {
            const hex = text.slice(pos + 2, pos + 4);
            value += String.fromCharCode(parseInt(hex, 16) || 0);
            advance(2 + hex.length);
          } else if (next === 'u') {
            const hex = text.slice(pos + 2, pos + 6);
            value += String.fromCharCode(parseInt(hex, 16) || 0);
            advance(6);
          } else {
            value += escapes[next] ?? next ?? '';
            advance(2);
          }
          continue;
        }
        value += current;
        advance(1);
      }
      if (!closed) {
        throw new ProtoParseError(
          'unterminated string literal',
          tokenLine,
          tokenColumn,
        );
      }
      tokens.push({
        kind: 'string', value, line: tokenLine, column: tokenColumn,
      });
      continue;
    }
    if ('{}()=;<>.,[]-'.includes(ch)) {
      tokens.push({
        kind: 'symbol', value: ch, line: tokenLine, column: tokenColumn,
      });
      advance(1);
      continue;
    }
    throw new ProtoParseError(
      `unexpected character ${JSON.stringify(ch)}`,
      tokenLine,
      tokenColumn,
    );
  }
  tokens.push({ kind: 'eof', value: '', line, column });
  return tokens;
}

class Parser {
  constructor(source) {
    this.tokens = tokenizeProto(source);
    this.index = 0;
  }

  peek(offset = 0) {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)];
  }

  next() {
    const token = this.tokens[this.index];
    if (this.index < this.tokens.length - 1) {
      this.index += 1;
    }
    return token;
  }

  atEof() {
    return this.peek().kind === 'eof';
  }

  isIdent(value) {
    const token = this.peek();
    return token.kind === 'ident' && token.value === value;
  }

  isSymbol(value) {
    const token = this.peek();
    return token.kind === 'symbol' && token.value === value;
  }

  fail(message) {
    const token = this.peek();
    throw new ProtoParseError(message, token.line, token.column);
  }

  expectSymbol(value) {
    if (!this.isSymbol(value)) {
      this.fail(`expected '${value}', found '${this.peek().value}'`);
    }
    return this.next();
  }

  acceptSymbol(value) {
    if (this.isSymbol(value)) {
      this.next();
      return true;
    }
    return false;
  }

  expectIdent(what = 'identifier') {
    const token = this.peek();
    if (token.kind !== 'ident') {
      this.fail(`expected ${what}, found '${token.value}'`);
    }
    return this.next().value;
  }

  acceptIdent(value) {
    if (this.isIdent(value)) {
      this.next();
      return true;
    }
    return false;
  }

  expectString() {
    const token = this.peek();
    if (token.kind !== 'string') {
      this.fail(`expected string literal, found '${token.value}'`);
    }
    let value = this.next().value;
    while (this.peek().kind === 'string') {
      value += this.next().value;
    }
    return value;
  }

  parseInteger() {
    let sign = 1;
    if (this.acceptSymbol('-')) {
      sign = -1;
    } else {
      this.acceptSymbol('+');
    }
    const token = this.peek();
    if (token.kind !== 'number') {
      this.fail(`expected integer, found '${token.value}'`);
    }
    this.next();
    const value = /^0[xX]/.test(token.value)
      ? parseInt(token.value, 16)
      : parseInt(token.value, 10);
    if (Number.isNaN(value)) {
      this.fail(`bad integer '${token.value}'`);
    }
    return sign * value;
  }

  parseQualifiedName() {
    let name = '';
    if (this.acceptSymbol('.')) {
      name = '.';
    }
    name += this.expectIdent('qualified name');
    while (this.isSymbol('.')) {
      this.next();
      name += `.${this.expectIdent('name after dot')}`;
    }
    return name;
  }

  parseConstant() {
    const token = this.peek();
    if (token.kind === 'string') {
      return this.expectString();
    }
    if (token.kind === 'number' || this.isSymbol('-') || this.isSymbol('+')) {
      let sign = '';
      if (this.isSymbol('-') || this.isSymbol('+')) {
        sign = this.next().value;
      }
      const numberToken = this.next();
      const numeric = Number(sign + numberToken.value);
      return Number.isNaN(numeric) ? sign + numberToken.value : numeric;
    }
    if (this.isSymbol('{')) {
      return this.parseAggregate();
    }
    if (this.isSymbol('[')) {
      this.next();
      const items = [];
      while (!this.isSymbol(']')) {
        items.push(this.parseConstant());
        if (!this.acceptSymbol(',')) {
          break;
        }
      }
      this.expectSymbol(']');
      return items;
    }
    if (token.kind === 'ident') {
      const name = this.parseQualifiedName();
      if (name === 'true') {
        return true;
      }
      if (name === 'false') {
        return false;
      }
      if (name === 'inf') {
        return Infinity;
      }
      if (name === 'nan') {
        return NaN;
      }
      return name;
    }
    this.fail(`expected constant, found '${token.value}'`);
    return null;
  }

  parseAggregate() {
    this.expectSymbol('{');
    const fields = {};
    while (!this.isSymbol('}')) {
      if (this.acceptSymbol(';') || this.acceptSymbol(',')) {
        continue;
      }
      const name = this.parseQualifiedName().replace(/^\./, '');
      let value;
      if (this.acceptSymbol(':')) {
        value = this.parseConstant();
      } else if (this.isSymbol('{')) {
        value = this.parseAggregate();
      } else {
        value = true;
      }
      if (name in fields) {
        const existing = fields[name];
        fields[name] = Array.isArray(existing)
          ? [...existing, value]
          : [existing, value];
      } else {
        fields[name] = value;
      }
      this.acceptSymbol(';');
      this.acceptSymbol(',');
    }
    this.expectSymbol('}');
    return fields;
  }

  parseOption() {
    this.expectIdent();
    let name;
    if (this.acceptSymbol('(')) {
      name = `(${this.parseQualifiedName()})`;
      this.expectSymbol(')');
      while (this.isSymbol('.')) {
        this.next();
        name += `.${this.expectIdent()}`;
      }
    } else {
      name = this.parseQualifiedName();
    }
    this.expectSymbol('=');
    const value = this.parseConstant();
    this.expectSymbol(';');
    return { name, value };
  }

  parseFieldOptions() {
    const options = {};
    if (!this.acceptSymbol('[')) {
      return options;
    }
    while (!this.isSymbol(']')) {
      let name;
      if (this.acceptSymbol('(')) {
        name = `(${this.parseQualifiedName()})`;
        this.expectSymbol(')');
        while (this.isSymbol('.')) {
          this.next();
          name += `.${this.expectIdent()}`;
        }
      } else {
        name = this.parseQualifiedName();
      }
      this.expectSymbol('=');
      options[name] = this.parseConstant();
      if (!this.acceptSymbol(',')) {
        break;
      }
    }
    this.expectSymbol(']');
    return options;
  }

  parseType() {
    if (this.isIdent('map') && this.peek(1).value === '<') {
      this.next();
      this.expectSymbol('<');
      const keyType = this.expectIdent('map key type');
      this.expectSymbol(',');
      const valueTypeName = this.parseQualifiedName();
      this.expectSymbol('>');
      return { map: true, keyType, valueTypeName };
    }
    return { map: false, typeName: this.parseQualifiedName() };
  }

  parseField(oneofName = null) {
    let label = 'singular';
    let proto3Optional = false;
    if (this.acceptIdent('repeated')) {
      label = 'repeated';
    } else if (this.acceptIdent('required')) {
      label = 'required';
    } else if (this.acceptIdent('optional')) {
      label = 'optional';
      proto3Optional = true;
    }
    if (this.isIdent('group')) {
      this.next();
      const groupName = this.expectIdent('group name');
      this.expectSymbol('=');
      const number = this.parseInteger();
      const options = this.parseFieldOptions();
      this.expectSymbol('{');
      const innerFields = [];
      while (!this.isSymbol('}')) {
        if (this.acceptSymbol(';')) {
          continue;
        }
        innerFields.push(this.parseField());
      }
      this.expectSymbol('}');
      this.acceptSymbol(';');
      return {
        name: groupName.toLowerCase(),
        number,
        label,
        typeName: groupName,
        groupFields: innerFields,
        options,
        oneof: oneofName,
      };
    }
    const type = this.parseType();
    const name = this.expectIdent('field name');
    this.expectSymbol('=');
    const number = this.parseInteger();
    const options = this.parseFieldOptions();
    this.expectSymbol(';');
    const field = {
      name,
      number,
      label,
      options,
      oneof: oneofName,
      proto3Optional: proto3Optional && !oneofName,
    };
    if (options.json_name) {
      field.jsonName = options.json_name;
    }
    if (options.packed !== undefined) {
      field.packed = options.packed === true;
    }
    if (options.default !== undefined) {
      field.default = options.default;
    }
    if (type.map) {
      field.mapKeyType = type.keyType;
      field.mapValueTypeName = type.valueTypeName;
    } else {
      field.typeName = type.typeName;
    }
    return field;
  }

  parseReserved() {
    this.next();
    const ranges = [];
    const names = [];
    if (this.peek().kind === 'string') {
      names.push(this.expectString());
      while (this.acceptSymbol(',')) {
        names.push(this.expectString());
      }
    } else if (this.peek().kind === 'ident') {
      names.push(this.expectIdent());
      while (this.acceptSymbol(',')) {
        names.push(this.expectIdent());
      }
    } else {
      for (;;) {
        const start = this.parseInteger();
        let end = start;
        if (this.acceptIdent('to')) {
          if (this.acceptIdent('max')) {
            end = 536870911;
          } else {
            end = this.parseInteger();
          }
        }
        ranges.push([start, end]);
        if (!this.acceptSymbol(',')) {
          break;
        }
      }
    }
    this.expectSymbol(';');
    return { ranges, names };
  }

  parseEnum() {
    this.next();
    const name = this.expectIdent('enum name');
    this.expectSymbol('{');
    const values = [];
    const options = {};
    const reservedRanges = [];
    const reservedNames = [];
    while (!this.isSymbol('}')) {
      if (this.acceptSymbol(';')) {
        continue;
      }
      if (this.isIdent('option')) {
        const option = this.parseOption();
        options[option.name] = option.value;
        continue;
      }
      if (this.isIdent('reserved')) {
        const reserved = this.parseReserved();
        reservedRanges.push(...reserved.ranges);
        reservedNames.push(...reserved.names);
        continue;
      }
      const valueName = this.expectIdent('enum value name');
      this.expectSymbol('=');
      const number = this.parseInteger();
      const valueOptions = this.parseFieldOptions();
      this.expectSymbol(';');
      values.push({ name: valueName, number, options: valueOptions });
    }
    this.expectSymbol('}');
    this.acceptSymbol(';');
    return {
      name, values, options, reservedRanges, reservedNames,
    };
  }

  parseMessage() {
    this.next();
    const name = this.expectIdent('message name');
    this.expectSymbol('{');
    const message = {
      name,
      fields: [],
      nested: [],
      enums: [],
      options: {},
      reservedRanges: [],
      reservedNames: [],
      extensions: [],
    };
    while (!this.isSymbol('}')) {
      if (this.acceptSymbol(';')) {
        continue;
      }
      if (this.isIdent('message')) {
        message.nested.push(this.parseMessage());
        continue;
      }
      if (this.isIdent('enum')) {
        message.enums.push(this.parseEnum());
        continue;
      }
      if (this.isIdent('option')) {
        const option = this.parseOption();
        message.options[option.name] = option.value;
        continue;
      }
      if (this.isIdent('reserved')) {
        const reserved = this.parseReserved();
        message.reservedRanges.push(...reserved.ranges);
        message.reservedNames.push(...reserved.names);
        continue;
      }
      if (this.isIdent('oneof')) {
        this.next();
        const oneofName = this.expectIdent('oneof name');
        this.expectSymbol('{');
        while (!this.isSymbol('}')) {
          if (this.acceptSymbol(';')) {
            continue;
          }
          if (this.isIdent('option')) {
            this.parseOption();
            continue;
          }
          message.fields.push(this.parseField(oneofName));
        }
        this.expectSymbol('}');
        this.acceptSymbol(';');
        continue;
      }
      if (this.isIdent('extend')) {
        this.next();
        const extendee = this.parseQualifiedName();
        this.expectSymbol('{');
        const extensionFields = [];
        while (!this.isSymbol('}')) {
          if (this.acceptSymbol(';')) {
            continue;
          }
          extensionFields.push(this.parseField());
        }
        this.expectSymbol('}');
        this.acceptSymbol(';');
        message.extensions.push({ extendee, fields: extensionFields });
        continue;
      }
      if (this.isIdent('extensions')) {
        this.next();
        this.parseInteger();
        if (this.acceptIdent('to')) {
          if (!this.acceptIdent('max')) {
            this.parseInteger();
          }
        }
        this.parseFieldOptions();
        this.expectSymbol(';');
        continue;
      }
      message.fields.push(this.parseField());
    }
    this.expectSymbol('}');
    this.acceptSymbol(';');
    return message;
  }

  parseService() {
    this.next();
    const name = this.expectIdent('service name');
    this.expectSymbol('{');
    const service = { name, methods: [], options: {} };
    while (!this.isSymbol('}')) {
      if (this.acceptSymbol(';')) {
        continue;
      }
      if (this.isIdent('option')) {
        const option = this.parseOption();
        service.options[option.name] = option.value;
        continue;
      }
      if (!this.isIdent('rpc')) {
        this.fail(`expected rpc in service, found '${this.peek().value}'`);
      }
      this.next();
      const methodName = this.expectIdent('method name');
      this.expectSymbol('(');
      const clientStreaming = this.acceptIdent('stream');
      const inputTypeName = this.parseQualifiedName();
      this.expectSymbol(')');
      if (!this.acceptIdent('returns')) {
        this.fail('expected returns in rpc declaration');
      }
      this.expectSymbol('(');
      const serverStreaming = this.acceptIdent('stream');
      const outputTypeName = this.parseQualifiedName();
      this.expectSymbol(')');
      const options = {};
      if (this.acceptSymbol('{')) {
        while (!this.isSymbol('}')) {
          if (this.acceptSymbol(';')) {
            continue;
          }
          if (this.isIdent('option')) {
            const option = this.parseOption();
            options[option.name] = option.value;
            continue;
          }
          this.fail('only options are allowed in an rpc body');
        }
        this.expectSymbol('}');
        this.acceptSymbol(';');
      } else {
        this.expectSymbol(';');
      }
      service.methods.push({
        name: methodName,
        inputTypeName,
        outputTypeName,
        clientStreaming,
        serverStreaming,
        options,
      });
    }
    this.expectSymbol('}');
    this.acceptSymbol(';');
    return service;
  }

  parseFile() {
    const file = {
      syntax: 'proto2',
      package: '',
      imports: [],
      options: {},
      messages: [],
      enums: [],
      services: [],
    };
    while (!this.atEof()) {
      if (this.acceptSymbol(';')) {
        continue;
      }
      if (this.isIdent('syntax')) {
        this.next();
        this.expectSymbol('=');
        file.syntax = this.expectString();
        this.expectSymbol(';');
        continue;
      }
      if (this.isIdent('package')) {
        this.next();
        file.package = this.parseQualifiedName().replace(/^\./, '');
        this.expectSymbol(';');
        continue;
      }
      if (this.isIdent('import')) {
        this.next();
        let modifier = null;
        if (this.acceptIdent('public')) {
          modifier = 'public';
        } else if (this.acceptIdent('weak')) {
          modifier = 'weak';
        }
        const path = this.expectString();
        this.expectSymbol(';');
        file.imports.push({ path, modifier });
        continue;
      }
      if (this.isIdent('option')) {
        const option = this.parseOption();
        file.options[option.name] = option.value;
        continue;
      }
      if (this.isIdent('message')) {
        file.messages.push(this.parseMessage());
        continue;
      }
      if (this.isIdent('enum')) {
        file.enums.push(this.parseEnum());
        continue;
      }
      if (this.isIdent('service')) {
        file.services.push(this.parseService());
        continue;
      }
      this.fail(`unexpected top-level token '${this.peek().value}'`);
    }
    return file;
  }
}

function fullNameOf(packageName, scope, name) {
  return [packageName, ...scope, name].filter(Boolean).join('.');
}

function buildEnum(raw, packageName, scope) {
  return defineEnum(raw.name, raw.values, {
    fullName: fullNameOf(packageName, scope, raw.name),
    allowAlias: raw.options.allow_alias === true,
  });
}

function rawFieldToDescriptor(raw, syntax) {
  const field = {
    name: raw.name,
    number: raw.number,
    label: raw.label,
    oneof: raw.oneof ?? null,
    proto3Optional: raw.proto3Optional === true
      && syntax === 'proto3',
    options: raw.options ?? {},
  };
  if (raw.jsonName) {
    field.jsonName = raw.jsonName;
  }
  if (raw.packed !== undefined) {
    field.packed = raw.packed;
  }
  if (raw.default !== undefined) {
    field.default = raw.default;
  }
  if (raw.mapKeyType) {
    const valueIsScalar = SCALAR_TYPES.includes(raw.mapValueTypeName);
    field.map = {
      keyType: raw.mapKeyType,
      valueType: valueIsScalar ? raw.mapValueTypeName : 'message',
      valueTypeName: raw.mapValueTypeName,
    };
    field.type = 'message';
    return field;
  }
  if (raw.groupFields) {
    field.type = 'group';
    field.typeName = raw.typeName;
    field.groupFields = raw.groupFields;
    return field;
  }
  if (SCALAR_TYPES.includes(raw.typeName)) {
    field.type = raw.typeName;
  } else {
    field.type = 'message';
    field.typeName = raw.typeName;
  }
  return field;
}

function buildMessage(raw, packageName, scope, syntax) {
  const nestedScope = [...scope, raw.name];
  const nested = raw.nested.map(
    (child) => buildMessage(child, packageName, nestedScope, syntax),
  );
  const enums = raw.enums.map(
    (child) => buildEnum(child, packageName, nestedScope),
  );
  const fields = raw.fields.map(
    (field) => rawFieldToDescriptor(field, syntax),
  );
  for (const field of fields) {
    if (field.groupFields) {
      const groupMessage = defineMessage(
        field.typeName,
        field.groupFields.map(
          (inner) => rawFieldToDescriptor(inner, syntax),
        ),
        {
          syntax,
          fullName: fullNameOf(packageName, nestedScope, field.typeName),
        },
      );
      field.message = groupMessage;
      nested.push(groupMessage);
      delete field.groupFields;
    }
  }
  const desc = defineMessage(raw.name, fields, {
    syntax,
    fullName: fullNameOf(packageName, scope, raw.name),
    nested,
    enums,
    reservedRanges: raw.reservedRanges,
    reservedNames: raw.reservedNames,
    options: raw.options,
    mapEntry: raw.options.map_entry === true,
  });
  desc.scope = scope;
  desc.rawExtensions = raw.extensions;
  return desc;
}

function collectSymbols(file) {
  const messages = new Map();
  const enums = new Map();
  const visitMessage = (desc) => {
    messages.set(desc.fullName, desc);
    for (const nested of desc.nested) {
      visitMessage(nested);
    }
    for (const nestedEnum of desc.enums) {
      enums.set(nestedEnum.fullName, nestedEnum);
    }
  };
  for (const message of file.messages) {
    visitMessage(message);
  }
  for (const enumDesc of file.enums) {
    enums.set(enumDesc.fullName, enumDesc);
  }
  return { messages, enums };
}

function resolveName(typeName, packageName, scope, table) {
  if (!typeName) {
    return null;
  }
  if (typeName.startsWith('.')) {
    return table.get(typeName.slice(1)) ?? null;
  }
  const prefixes = [];
  const parts = [...(packageName ? packageName.split('.') : []), ...scope];
  for (let i = parts.length; i >= 0; i -= 1) {
    prefixes.push(parts.slice(0, i).join('.'));
  }
  for (const prefix of prefixes) {
    const candidate = prefix ? `${prefix}.${typeName}` : typeName;
    if (table.has(candidate)) {
      return table.get(candidate);
    }
  }
  return null;
}

function linkMessage(desc, packageName, symbols, unresolved) {
  const scope = [...(desc.scope ?? []), desc.name];
  for (const field of desc.fields) {
    if (field.map) {
      if (field.map.valueType === 'message') {
        const target = resolveName(
          field.map.valueTypeName,
          packageName,
          scope,
          symbols.messages,
        );
        const enumTarget = target ? null : resolveName(
          field.map.valueTypeName,
          packageName,
          scope,
          symbols.enums,
        );
        if (target) {
          field.map.valueMessage = target;
        } else if (enumTarget) {
          field.map.valueType = 'enum';
          field.map.valueEnum = enumTarget;
        } else {
          unresolved.push(
            `${desc.fullName}.${field.name}: ${field.map.valueTypeName}`,
          );
        }
      }
      continue;
    }
    if (field.type === 'message' && field.typeName && !field.message) {
      const target = resolveName(
        field.typeName,
        packageName,
        scope,
        symbols.messages,
      );
      const enumTarget = target ? null : resolveName(
        field.typeName,
        packageName,
        scope,
        symbols.enums,
      );
      if (target) {
        field.message = target;
      } else if (enumTarget) {
        field.type = 'enum';
        field.enum = enumTarget;
        field.packed = field.repeated
          ? (field.packed ?? desc.syntax !== 'proto2')
          : false;
      } else {
        unresolved.push(`${desc.fullName}.${field.name}: ${field.typeName}`);
      }
    }
  }
  for (const nested of desc.nested) {
    linkMessage(nested, packageName, symbols, unresolved);
  }
}

export function parseProto(source, options = {}) {
  const parser = new Parser(source);
  const raw = parser.parseFile();
  const syntax = raw.syntax === 'proto3' ? 'proto3' : 'proto2';
  const messages = raw.messages.map(
    (message) => buildMessage(message, raw.package, [], syntax),
  );
  const enums = raw.enums.map(
    (enumDesc) => buildEnum(enumDesc, raw.package, []),
  );
  const file = {
    syntax,
    package: raw.package,
    imports: raw.imports,
    options: raw.options,
    messages,
    enums,
    services: [],
    unresolved: [],
  };
  const symbols = collectSymbols(file);
  if (options.pool) {
    for (const [name, desc] of options.pool.messages) {
      if (!symbols.messages.has(name)) {
        symbols.messages.set(name, desc);
      }
    }
    for (const [name, desc] of options.pool.enums) {
      if (!symbols.enums.has(name)) {
        symbols.enums.set(name, desc);
      }
    }
  }
  for (const message of messages) {
    linkMessage(message, raw.package, symbols, file.unresolved);
  }
  file.services = raw.services.map((service) => {
    const methods = service.methods.map((method) => {
      const input = resolveName(
        method.inputTypeName,
        raw.package,
        [],
        symbols.messages,
      );
      const output = resolveName(
        method.outputTypeName,
        raw.package,
        [],
        symbols.messages,
      );
      if (!input) {
        file.unresolved.push(
          `${service.name}.${method.name} input: ${method.inputTypeName}`,
        );
      }
      if (!output) {
        file.unresolved.push(
          `${service.name}.${method.name} output: ${method.outputTypeName}`,
        );
      }
      return defineMethod(method.name, {
        input,
        output,
        inputTypeName: method.inputTypeName,
        outputTypeName: method.outputTypeName,
        clientStreaming: method.clientStreaming,
        serverStreaming: method.serverStreaming,
        options: method.options,
      });
    });
    return defineService(service.name, methods, {
      fullName: fullNameOf(raw.package, [], service.name),
      package: raw.package,
      options: service.options,
    });
  });
  if (options.strict && file.unresolved.length > 0) {
    throw new ProtoParseError(
      `unresolved type references: ${file.unresolved.join(', ')}`,
      1,
      1,
    );
  }
  return file;
}

function renderField(field, indent) {
  const pad = '  '.repeat(indent);
  let typeText;
  if (field.map) {
    const valueText = field.map.valueType === 'message'
      || field.map.valueType === 'enum'
      ? (field.map.valueTypeName ?? field.map.valueType)
      : field.map.valueType;
    typeText = `map<${field.map.keyType}, ${valueText}>`;
  } else if (field.type === 'message' || field.type === 'enum'
    || field.type === 'group') {
    typeText = field.typeName ?? field.message?.fullName
      ?? field.enum?.fullName ?? field.type;
  } else {
    typeText = field.type;
  }
  const label = field.map
    ? ''
    : field.repeated
      ? 'repeated '
      : field.required
        ? 'required '
        : field.proto3Optional
          ? 'optional '
          : '';
  const options = [];
  if (field.packed && field.repeated && !field.map) {
    options.push('packed = true');
  }
  if (field.jsonName && field.jsonName !== undefined
    && field.options?.json_name) {
    options.push(`json_name = "${field.jsonName}"`);
  }
  const optionText = options.length > 0 ? ` [${options.join(', ')}]` : '';
  return `${pad}${label}${typeText} ${field.name} = ${field.number}`
    + `${optionText};`;
}

function renderMessage(desc, indent, lines) {
  const pad = '  '.repeat(indent);
  lines.push(`${pad}message ${desc.name} {`);
  for (const nestedEnum of desc.enums ?? []) {
    renderEnum(nestedEnum, indent + 1, lines);
  }
  for (const nested of desc.nested ?? []) {
    renderMessage(nested, indent + 1, lines);
  }
  const oneofNames = [...desc.oneofs.keys()];
  for (const field of desc.fields) {
    if (!field.oneof) {
      lines.push(renderField(field, indent + 1));
    }
  }
  for (const oneofName of oneofNames) {
    lines.push(`${pad}  oneof ${oneofName} {`);
    for (const field of desc.oneofs.get(oneofName)) {
      lines.push(renderField(field, indent + 2));
    }
    lines.push(`${pad}  }`);
  }
  for (const [start, end] of desc.reservedRanges ?? []) {
    if (start === end) {
      lines.push(`${pad}  reserved ${start};`);
    } else {
      lines.push(`${pad}  reserved ${start} to ${end};`);
    }
  }
  if ((desc.reservedNames ?? []).length > 0) {
    const quoted = desc.reservedNames.map((name) => `"${name}"`).join(', ');
    lines.push(`${pad}  reserved ${quoted};`);
  }
  lines.push(`${pad}}`);
}

function renderEnum(desc, indent, lines) {
  const pad = '  '.repeat(indent);
  lines.push(`${pad}enum ${desc.name} {`);
  const entries = Object.entries(desc.values)
    .sort((a, b) => a[1] - b[1]);
  for (const [name, number] of entries) {
    lines.push(`${pad}  ${name} = ${number};`);
  }
  lines.push(`${pad}}`);
}

export function renderProto(file) {
  const lines = [];
  lines.push(`syntax = "${file.syntax}";`);
  lines.push('');
  if (file.package) {
    lines.push(`package ${file.package};`);
    lines.push('');
  }
  for (const imported of file.imports ?? []) {
    const modifier = imported.modifier ? `${imported.modifier} ` : '';
    lines.push(`import ${modifier}"${imported.path}";`);
  }
  if ((file.imports ?? []).length > 0) {
    lines.push('');
  }
  for (const enumDesc of file.enums ?? []) {
    renderEnum(enumDesc, 0, lines);
    lines.push('');
  }
  for (const message of file.messages ?? []) {
    renderMessage(message, 0, lines);
    lines.push('');
  }
  for (const service of file.services ?? []) {
    lines.push(`service ${service.name} {`);
    for (const method of service.methods) {
      const inputStream = method.clientStreaming ? 'stream ' : '';
      const outputStream = method.serverStreaming ? 'stream ' : '';
      const inputName = method.inputTypeName
        ?? method.input?.fullName ?? 'Unknown';
      const outputName = method.outputTypeName
        ?? method.output?.fullName ?? 'Unknown';
      lines.push(
        `  rpc ${method.name} (${inputStream}${inputName}) `
        + `returns (${outputStream}${outputName});`,
      );
    }
    lines.push('}');
    lines.push('');
  }
  return `${lines.join('\n').trim()}\n`;
}

function jsIdentifier(name) {
  return String(name).replace(/[^A-Za-z0-9_$]/g, '_');
}

export function generateStubSource(file, options = {}) {
  const importPath = options.importPath ?? './index.mjs';
  const lines = [];
  lines.push(`import { createClient } from '${importPath}';`);
  lines.push('');
  for (const service of file.services ?? []) {
    const className = `${jsIdentifier(service.name)}Client`;
    lines.push(`export class ${className} {`);
    lines.push('  constructor(channel, serviceDescriptor) {');
    lines.push('    this.inner = createClient(serviceDescriptor, channel);');
    lines.push('  }');
    for (const method of service.methods) {
      const methodName = jsIdentifier(
        method.name.charAt(0).toLowerCase() + method.name.slice(1),
      );
      const takesStream = method.clientStreaming;
      const argName = takesStream ? 'requests' : 'request';
      lines.push('');
      lines.push(`  ${methodName}(${argName}, options = {}) {`);
      lines.push(
        `    return this.inner.${methodName}(${argName}, options);`,
      );
      lines.push('  }');
    }
    lines.push('}');
    lines.push('');
  }
  if ((file.services ?? []).length === 0) {
    lines.push('export const services = [];');
  }
  return `${lines.join('\n')}\n`;
}

export function generateDescriptorJson(file) {
  const strip = (value) => JSON.parse(JSON.stringify(value, (key, item) => {
    if (item instanceof Map) {
      return [...item.keys()];
    }
    if (item instanceof Set) {
      return [...item];
    }
    if (typeof item === 'bigint') {
      return item.toString();
    }
    if (key === 'message' || key === 'enum' || key === 'input'
      || key === 'output' || key === 'valueMessage' || key === 'valueEnum') {
      return item?.fullName ?? null;
    }
    return item;
  }));
  return strip({
    syntax: file.syntax,
    package: file.package,
    imports: file.imports,
    messages: file.messages.map((message) => ({
      name: message.name,
      fullName: message.fullName,
      fields: message.fields,
    })),
    enums: file.enums,
    services: file.services.map((service) => ({
      name: service.name,
      fullName: service.fullName,
      methods: service.methods,
    })),
  });
}
