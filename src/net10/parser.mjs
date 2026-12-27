import { Lexer, Source, TokenKind } from "./lexer.mjs";
import { syntaxError } from "./errors.mjs";
export const Kind = Object.freeze({
  DOCUMENT: "Document",
  OPERATION_DEFINITION: "OperationDefinition",
  VARIABLE_DEFINITION: "VariableDefinition",
  VARIABLE: "Variable",
  SELECTION_SET: "SelectionSet",
  FIELD: "Field",
  ARGUMENT: "Argument",
  FRAGMENT_SPREAD: "FragmentSpread",
  INLINE_FRAGMENT: "InlineFragment",
  FRAGMENT_DEFINITION: "FragmentDefinition",
  INT: "IntValue",
  FLOAT: "FloatValue",
  STRING: "StringValue",
  BOOLEAN: "BooleanValue",
  NULL: "NullValue",
  ENUM: "EnumValue",
  LIST: "ListValue",
  OBJECT: "ObjectValue",
  OBJECT_FIELD: "ObjectField",
  DIRECTIVE: "Directive",
  NAMED_TYPE: "NamedType",
  LIST_TYPE: "ListType",
  NON_NULL_TYPE: "NonNullType",
  SCHEMA_DEFINITION: "SchemaDefinition",
  OPERATION_TYPE_DEFINITION: "OperationTypeDefinition",
  SCALAR_TYPE_DEFINITION: "ScalarTypeDefinition",
  OBJECT_TYPE_DEFINITION: "ObjectTypeDefinition",
  FIELD_DEFINITION: "FieldDefinition",
  INPUT_VALUE_DEFINITION: "InputValueDefinition",
  INTERFACE_TYPE_DEFINITION: "InterfaceTypeDefinition",
  UNION_TYPE_DEFINITION: "UnionTypeDefinition",
  ENUM_TYPE_DEFINITION: "EnumTypeDefinition",
  ENUM_VALUE_DEFINITION: "EnumValueDefinition",
  INPUT_OBJECT_TYPE_DEFINITION: "InputObjectTypeDefinition",
  DIRECTIVE_DEFINITION: "DirectiveDefinition",
  SCHEMA_EXTENSION: "SchemaExtension",
  SCALAR_TYPE_EXTENSION: "ScalarTypeExtension",
  OBJECT_TYPE_EXTENSION: "ObjectTypeExtension",
  INTERFACE_TYPE_EXTENSION: "InterfaceTypeExtension",
  UNION_TYPE_EXTENSION: "UnionTypeExtension",
  ENUM_TYPE_EXTENSION: "EnumTypeExtension",
  INPUT_OBJECT_TYPE_EXTENSION: "InputObjectTypeExtension",
  NAME: "Name",
});
export const DirectiveLocation = Object.freeze({
  QUERY: "QUERY",
  MUTATION: "MUTATION",
  SUBSCRIPTION: "SUBSCRIPTION",
  FIELD: "FIELD",
  FRAGMENT_DEFINITION: "FRAGMENT_DEFINITION",
  FRAGMENT_SPREAD: "FRAGMENT_SPREAD",
  INLINE_FRAGMENT: "INLINE_FRAGMENT",
  VARIABLE_DEFINITION: "VARIABLE_DEFINITION",
  SCHEMA: "SCHEMA",
  SCALAR: "SCALAR",
  OBJECT: "OBJECT",
  FIELD_DEFINITION: "FIELD_DEFINITION",
  ARGUMENT_DEFINITION: "ARGUMENT_DEFINITION",
  INTERFACE: "INTERFACE",
  UNION: "UNION",
  ENUM: "ENUM",
  ENUM_VALUE: "ENUM_VALUE",
  INPUT_OBJECT: "INPUT_OBJECT",
  INPUT_FIELD_DEFINITION: "INPUT_FIELD_DEFINITION",
});
const DIRECTIVE_LOCATIONS = new Set(Object.values(DirectiveLocation));
export function parse(source, options = {}) {
  const src = source instanceof Source ? source : new Source(source);
  const parser = new Parser(src, options);
  return parser.parseDocument();
}
export function parseValue(source, options = {}) {
  const src = source instanceof Source ? source : new Source(source);
  const parser = new Parser(src, options);
  parser.advance();
  const value = parser.parseValueLiteral(false);
  parser.expect(TokenKind.EOF);
  return value;
}
export function parseType(source, options = {}) {
  const src = source instanceof Source ? source : new Source(source);
  const parser = new Parser(src, options);
  parser.advance();
  const type = parser.parseTypeReference();
  parser.expect(TokenKind.EOF);
  return type;
}
export class Parser {
  constructor(source, options = {}) {
    this.source = source instanceof Source ? source : new Source(source);
    this.lexer = new Lexer(this.source);
    this.options = options;
    this.token = null;
  }
  advance() {
    this.token = this.lexer.advance();
    return this.token;
  }
  peek(kind) {
    return this.token !== null && this.token.kind === kind;
  }
  peekName(value) {
    return (
      this.token !== null &&
      this.token.kind === TokenKind.NAME &&
      this.token.value === value
    );
  }
  expect(kind) {
    const token = this.token;
    if (token.kind !== kind) {
      throw syntaxError(
        this.source.body,
        token.line,
        token.column,
        "Expected " +
          describeKind(kind) +
          ", found " +
          describeToken(token) +
          ".",
      );
    }
    this.advance();
    return token;
  }
  expectName(value) {
    const token = this.token;
    if (token.kind !== TokenKind.NAME || token.value !== value) {
      throw syntaxError(
        this.source.body,
        token.line,
        token.column,
        'Expected "' + value + '", found ' + describeToken(token) + ".",
      );
    }
    this.advance();
    return token;
  }
  skip(kind) {
    if (this.peek(kind)) {
      this.advance();
      return true;
    }
    return false;
  }
  skipName(value) {
    if (this.peekName(value)) {
      this.advance();
      return true;
    }
    return false;
  }
  unexpected() {
    const token = this.token;
    throw syntaxError(
      this.source.body,
      token.line,
      token.column,
      "Unexpected " + describeToken(token) + ".",
    );
  }
  loc(startToken) {
    return {
      start: startToken.start,
      end: this.lexer.lastToken.end,
      line: startToken.line,
      column: startToken.column,
      source: this.options.noLocation ? undefined : this.source,
    };
  }
  parseDocument() {
    this.advance();
    const start = this.token;
    const definitions = [];
    while (!this.peek(TokenKind.EOF)) {
      definitions.push(this.parseDefinition());
    }
    if (definitions.length === 0) {
      this.unexpected();
    }
    return {
      kind: Kind.DOCUMENT,
      definitions,
      loc: this.loc(start),
    };
  }
  parseDefinition() {
    if (this.peek(TokenKind.BRACE_L)) {
      return this.parseOperationDefinition();
    }
    if (this.peek(TokenKind.NAME)) {
      switch (this.token.value) {
        case "query":
        case "mutation":
        case "subscription":
          return this.parseOperationDefinition();
        case "fragment":
          return this.parseFragmentDefinition();
        case "schema":
        case "scalar":
        case "type":
        case "interface":
        case "union":
        case "enum":
        case "input":
        case "directive":
        case "extend":
          return this.parseTypeSystemDefinition();
        default:
          break;
      }
    }
    if (
      this.peek(TokenKind.STRING) ||
      this.peek(TokenKind.BLOCK_STRING)
    ) {
      return this.parseTypeSystemDefinition();
    }
    this.unexpected();
  }
  parseOperationDefinition() {
    const start = this.token;
    if (this.peek(TokenKind.BRACE_L)) {
      const selectionSet = this.parseSelectionSet();
      return {
        kind: Kind.OPERATION_DEFINITION,
        operation: "query",
        name: undefined,
        variableDefinitions: [],
        directives: [],
        selectionSet,
        loc: this.loc(start),
      };
    }
    const operationToken = this.expect(TokenKind.NAME);
    const operation = operationToken.value;
    let name = undefined;
    if (this.peek(TokenKind.NAME)) {
      name = this.parseName();
    }
    const variableDefinitions = this.peek(TokenKind.PAREN_L)
      ? this.parseVariableDefinitions()
      : [];
    const directives = this.parseDirectives(false);
    const selectionSet = this.parseSelectionSet();
    return {
      kind: Kind.OPERATION_DEFINITION,
      operation,
      name,
      variableDefinitions,
      directives,
      selectionSet,
      loc: this.loc(start),
    };
  }
  parseVariableDefinitions() {
    this.expect(TokenKind.PAREN_L);
    const definitions = [];
    while (!this.skip(TokenKind.PAREN_R)) {
      definitions.push(this.parseVariableDefinition());
    }
    return definitions;
  }
  parseVariableDefinition() {
    const start = this.token;
    const variable = this.parseVariable();
    this.expect(TokenKind.COLON);
    const type = this.parseTypeReference();
    let defaultValue = undefined;
    if (this.skip(TokenKind.EQUALS)) {
      defaultValue = this.parseValueLiteral(true);
    }
    const directives = this.parseDirectives(true);
    return {
      kind: Kind.VARIABLE_DEFINITION,
      variable,
      type,
      defaultValue,
      directives,
      loc: this.loc(start),
    };
  }
  parseVariable() {
    const start = this.token;
    this.expect(TokenKind.DOLLAR);
    const name = this.parseName();
    return {
      kind: Kind.VARIABLE,
      name,
      loc: this.loc(start),
    };
  }
  parseSelectionSet() {
    const start = this.token;
    this.expect(TokenKind.BRACE_L);
    const selections = [];
    while (!this.skip(TokenKind.BRACE_R)) {
      selections.push(this.parseSelection());
    }
    if (selections.length === 0) {
      throw syntaxError(
        this.source.body,
        start.line,
        start.column,
        "Expected Name, found }.",
      );
    }
    return {
      kind: Kind.SELECTION_SET,
      selections,
      loc: this.loc(start),
    };
  }
  parseSelection() {
    if (this.peek(TokenKind.SPREAD)) {
      return this.parseFragmentSelection();
    }
    return this.parseField();
  }
  parseField() {
    const start = this.token;
    const nameOrAlias = this.parseName();
    let alias = undefined;
    let name = nameOrAlias;
    if (this.skip(TokenKind.COLON)) {
      alias = nameOrAlias;
      name = this.parseName();
    }
    const args = this.peek(TokenKind.PAREN_L) ? this.parseArguments(false) : [];
    const directives = this.parseDirectives(false);
    let selectionSet = undefined;
    if (this.peek(TokenKind.BRACE_L)) {
      selectionSet = this.parseSelectionSet();
    }
    return {
      kind: Kind.FIELD,
      alias,
      name,
      arguments: args,
      directives,
      selectionSet,
      loc: this.loc(start),
    };
  }
  parseArguments(isConst) {
    const start = this.token;
    this.expect(TokenKind.PAREN_L);
    const args = [];
    while (!this.skip(TokenKind.PAREN_R)) {
      args.push(this.parseArgument(isConst));
    }
    if (args.length === 0) {
      throw syntaxError(
        this.source.body,
        start.line,
        start.column,
        "Expected Name, found ).",
      );
    }
    return args;
  }
  parseArgument(isConst) {
    const start = this.token;
    const name = this.parseName();
    this.expect(TokenKind.COLON);
    const value = this.parseValueLiteral(isConst);
    return {
      kind: Kind.ARGUMENT,
      name,
      value,
      loc: this.loc(start),
    };
  }
  parseFragmentSelection() {
    const start = this.token;
    this.expect(TokenKind.SPREAD);
    if (this.peekName("on")) {
      this.advance();
      const typeCondition = this.parseNamedType();
      const directives = this.parseDirectives(false);
      const selectionSet = this.parseSelectionSet();
      return {
        kind: Kind.INLINE_FRAGMENT,
        typeCondition,
        directives,
        selectionSet,
        loc: this.loc(start),
      };
    }
    if (this.peek(TokenKind.NAME)) {
      const name = this.parseFragmentName();
      const directives = this.parseDirectives(false);
      return {
        kind: Kind.FRAGMENT_SPREAD,
        name,
        directives,
        loc: this.loc(start),
      };
    }
    const directives = this.parseDirectives(false);
    const selectionSet = this.parseSelectionSet();
    return {
      kind: Kind.INLINE_FRAGMENT,
      typeCondition: undefined,
      directives,
      selectionSet,
      loc: this.loc(start),
    };
  }
  parseFragmentDefinition() {
    const start = this.token;
    this.expectName("fragment");
    const name = this.parseFragmentName();
    this.expectName("on");
    const typeCondition = this.parseNamedType();
    const directives = this.parseDirectives(false);
    const selectionSet = this.parseSelectionSet();
    return {
      kind: Kind.FRAGMENT_DEFINITION,
      name,
      typeCondition,
      directives,
      selectionSet,
      loc: this.loc(start),
    };
  }
  parseFragmentName() {
    if (this.peekName("on")) {
      this.unexpected();
    }
    return this.parseName();
  }
  parseValueLiteral(isConst) {
    const token = this.token;
    switch (token.kind) {
      case TokenKind.BRACKET_L:
        return this.parseListValue(isConst);
      case TokenKind.BRACE_L:
        return this.parseObjectValue(isConst);
      case TokenKind.INT:
        this.advance();
        return {
          kind: Kind.INT,
          value: token.value,
          loc: this.loc(token),
        };
      case TokenKind.FLOAT:
        this.advance();
        return {
          kind: Kind.FLOAT,
          value: token.value,
          loc: this.loc(token),
        };
      case TokenKind.STRING:
      case TokenKind.BLOCK_STRING:
        return this.parseStringValue();
      case TokenKind.NAME: {
        this.advance();
        if (token.value === "true" || token.value === "false") {
          return {
            kind: Kind.BOOLEAN,
            value: token.value === "true",
            loc: this.loc(token),
          };
        }
        if (token.value === "null") {
          return {
            kind: Kind.NULL,
            value: null,
            loc: this.loc(token),
          };
        }
        return {
          kind: Kind.ENUM,
          value: token.value,
          loc: this.loc(token),
        };
      }
      case TokenKind.DOLLAR: {
        if (isConst) {
          this.unexpected();
        }
        return this.parseVariable();
      }
      default:
        this.unexpected();
    }
  }
  parseStringValue() {
    const token = this.token;
    this.advance();
    return {
      kind: Kind.STRING,
      value: token.value,
      block: token.kind === TokenKind.BLOCK_STRING,
      loc: this.loc(token),
    };
  }
  parseListValue(isConst) {
    const start = this.token;
    this.expect(TokenKind.BRACKET_L);
    const values = [];
    while (!this.skip(TokenKind.BRACKET_R)) {
      values.push(this.parseValueLiteral(isConst));
    }
    return {
      kind: Kind.LIST,
      values,
      loc: this.loc(start),
    };
  }
  parseObjectValue(isConst) {
    const start = this.token;
    this.expect(TokenKind.BRACE_L);
    const fields = [];
    while (!this.skip(TokenKind.BRACE_R)) {
      fields.push(this.parseObjectField(isConst));
    }
    return {
      kind: Kind.OBJECT,
      fields,
      loc: this.loc(start),
    };
  }
  parseObjectField(isConst) {
    const start = this.token;
    const name = this.parseName();
    this.expect(TokenKind.COLON);
    const value = this.parseValueLiteral(isConst);
    return {
      kind: Kind.OBJECT_FIELD,
      name,
      value,
      loc: this.loc(start),
    };
  }
  parseDirectives(isConst) {
    const directives = [];
    while (this.peek(TokenKind.AT)) {
      directives.push(this.parseDirective(isConst));
    }
    return directives;
  }
  parseDirective(isConst) {
    const start = this.token;
    this.expect(TokenKind.AT);
    const name = this.parseName();
    const args = this.peek(TokenKind.PAREN_L)
      ? this.parseArguments(isConst)
      : [];
    return {
      kind: Kind.DIRECTIVE,
      name,
      arguments: args,
      loc: this.loc(start),
    };
  }
  parseTypeReference() {
    const start = this.token;
    let type;
    if (this.skip(TokenKind.BRACKET_L)) {
      const inner = this.parseTypeReference();
      this.expect(TokenKind.BRACKET_R);
      type = {
        kind: Kind.LIST_TYPE,
        type: inner,
        loc: this.loc(start),
      };
    } else {
      type = this.parseNamedType();
    }
    if (this.skip(TokenKind.BANG)) {
      return {
        kind: Kind.NON_NULL_TYPE,
        type,
        loc: this.loc(start),
      };
    }
    return type;
  }
  parseNamedType() {
    const start = this.token;
    const name = this.parseName();
    return {
      kind: Kind.NAMED_TYPE,
      name,
      loc: this.loc(start),
    };
  }
  parseName() {
    const token = this.token;
    if (token.kind !== TokenKind.NAME) {
      throw syntaxError(
        this.source.body,
        token.line,
        token.column,
        "Expected Name, found " + describeToken(token) + ".",
      );
    }
    this.advance();
    return {
      kind: Kind.NAME,
      value: token.value,
      loc: {
        start: token.start,
        end: token.end,
        line: token.line,
        column: token.column,
        source: this.options.noLocation ? undefined : this.source,
      },
    };
  }
  parseDescription() {
    if (
      this.peek(TokenKind.STRING) ||
      this.peek(TokenKind.BLOCK_STRING)
    ) {
      return this.parseStringValue();
    }
    return undefined;
  }
  parseTypeSystemDefinition() {
    const description = this.parseDescription();
    if (this.peekName("schema")) {
      return this.parseSchemaDefinition(description);
    }
    if (this.peekName("scalar")) {
      return this.parseScalarDefinition(description);
    }
    if (this.peekName("type")) {
      return this.parseObjectDefinition(description);
    }
    if (this.peekName("interface")) {
      return this.parseInterfaceDefinition(description);
    }
    if (this.peekName("union")) {
      return this.parseUnionDefinition(description);
    }
    if (this.peekName("enum")) {
      return this.parseEnumDefinition(description);
    }
    if (this.peekName("input")) {
      return this.parseInputDefinition(description);
    }
    if (this.peekName("directive")) {
      return this.parseDirectiveDefinition(description);
    }
    if (this.peekName("extend")) {
      if (description !== undefined) {
        this.unexpected();
      }
      return this.parseTypeSystemExtension();
    }
    this.unexpected();
  }
  parseTypeSystemExtension() {
    const start = this.token;
    this.expectName("extend");
    if (this.peekName("schema")) {
      this.advance();
      const directives = this.parseDirectives(true);
      const operationTypes = this.peek(TokenKind.BRACE_L)
        ? this.parseOperationTypeDefinitions()
        : [];
      if (directives.length === 0 && operationTypes.length === 0) {
        this.unexpected();
      }
      return {
        kind: Kind.SCHEMA_EXTENSION,
        directives,
        operationTypes,
        loc: this.loc(start),
      };
    }
    if (this.peekName("scalar")) {
      this.advance();
      const name = this.parseName();
      const directives = this.parseDirectives(true);
      if (directives.length === 0) {
        this.unexpected();
      }
      return {
        kind: Kind.SCALAR_TYPE_EXTENSION,
        name,
        directives,
        loc: this.loc(start),
      };
    }
    if (this.peekName("type")) {
      this.advance();
      const name = this.parseName();
      const interfaces = this.parseImplementsInterfaces();
      const directives = this.parseDirectives(true);
      const fields = this.peek(TokenKind.BRACE_L)
        ? this.parseFieldsDefinition()
        : [];
      if (
        interfaces.length === 0 &&
        directives.length === 0 &&
        fields.length === 0
      ) {
        this.unexpected();
      }
      return {
        kind: Kind.OBJECT_TYPE_EXTENSION,
        name,
        interfaces,
        directives,
        fields,
        loc: this.loc(start),
      };
    }
    if (this.peekName("interface")) {
      this.advance();
      const name = this.parseName();
      const interfaces = this.parseImplementsInterfaces();
      const directives = this.parseDirectives(true);
      const fields = this.peek(TokenKind.BRACE_L)
        ? this.parseFieldsDefinition()
        : [];
      if (
        interfaces.length === 0 &&
        directives.length === 0 &&
        fields.length === 0
      ) {
        this.unexpected();
      }
      return {
        kind: Kind.INTERFACE_TYPE_EXTENSION,
        name,
        interfaces,
        directives,
        fields,
        loc: this.loc(start),
      };
    }
    if (this.peekName("union")) {
      this.advance();
      const name = this.parseName();
      const directives = this.parseDirectives(true);
      const types = this.parseUnionMemberTypes();
      if (directives.length === 0 && types.length === 0) {
        this.unexpected();
      }
      return {
        kind: Kind.UNION_TYPE_EXTENSION,
        name,
        directives,
        types,
        loc: this.loc(start),
      };
    }
    if (this.peekName("enum")) {
      this.advance();
      const name = this.parseName();
      const directives = this.parseDirectives(true);
      const values = this.peek(TokenKind.BRACE_L)
        ? this.parseEnumValuesDefinition()
        : [];
      if (directives.length === 0 && values.length === 0) {
        this.unexpected();
      }
      return {
        kind: Kind.ENUM_TYPE_EXTENSION,
        name,
        directives,
        values,
        loc: this.loc(start),
      };
    }
    if (this.peekName("input")) {
      this.advance();
      const name = this.parseName();
      const directives = this.parseDirectives(true);
      const fields = this.peek(TokenKind.BRACE_L)
        ? this.parseInputFieldsDefinition()
        : [];
      if (directives.length === 0 && fields.length === 0) {
        this.unexpected();
      }
      return {
        kind: Kind.INPUT_OBJECT_TYPE_EXTENSION,
        name,
        directives,
        fields,
        loc: this.loc(start),
      };
    }
    this.unexpected();
  }
  parseSchemaDefinition(description) {
    const start = description ? { start: description.loc.start, line: description.loc.line, column: description.loc.column } : this.token;
    this.expectName("schema");
    const directives = this.parseDirectives(true);
    const operationTypes = this.parseOperationTypeDefinitions();
    return {
      kind: Kind.SCHEMA_DEFINITION,
      description,
      directives,
      operationTypes,
      loc: this.loc(start),
    };
  }
  parseOperationTypeDefinitions() {
    this.expect(TokenKind.BRACE_L);
    const operationTypes = [];
    while (!this.skip(TokenKind.BRACE_R)) {
      operationTypes.push(this.parseOperationTypeDefinition());
    }
    return operationTypes;
  }
  parseOperationTypeDefinition() {
    const start = this.token;
    const operationToken = this.expect(TokenKind.NAME);
    if (
      operationToken.value !== "query" &&
      operationToken.value !== "mutation" &&
      operationToken.value !== "subscription"
    ) {
      throw syntaxError(
        this.source.body,
        operationToken.line,
        operationToken.column,
        "Unexpected Name " + JSON.stringify(operationToken.value) + ".",
      );
    }
    this.expect(TokenKind.COLON);
    const type = this.parseNamedType();
    return {
      kind: Kind.OPERATION_TYPE_DEFINITION,
      operation: operationToken.value,
      type,
      loc: this.loc(start),
    };
  }
  parseScalarDefinition(description) {
    const start = this.token;
    this.expectName("scalar");
    const name = this.parseName();
    const directives = this.parseDirectives(true);
    return {
      kind: Kind.SCALAR_TYPE_DEFINITION,
      description,
      name,
      directives,
      loc: this.loc(start),
    };
  }
  parseObjectDefinition(description) {
    const start = this.token;
    this.expectName("type");
    const name = this.parseName();
    const interfaces = this.parseImplementsInterfaces();
    const directives = this.parseDirectives(true);
    const fields = this.peek(TokenKind.BRACE_L)
      ? this.parseFieldsDefinition()
      : [];
    return {
      kind: Kind.OBJECT_TYPE_DEFINITION,
      description,
      name,
      interfaces,
      directives,
      fields,
      loc: this.loc(start),
    };
  }
  parseInterfaceDefinition(description) {
    const start = this.token;
    this.expectName("interface");
    const name = this.parseName();
    const interfaces = this.parseImplementsInterfaces();
    const directives = this.parseDirectives(true);
    const fields = this.peek(TokenKind.BRACE_L)
      ? this.parseFieldsDefinition()
      : [];
    return {
      kind: Kind.INTERFACE_TYPE_DEFINITION,
      description,
      name,
      interfaces,
      directives,
      fields,
      loc: this.loc(start),
    };
  }
  parseImplementsInterfaces() {
    const interfaces = [];
    if (this.skipName("implements")) {
      this.skip(TokenKind.AMP);
      interfaces.push(this.parseNamedType());
      while (this.skip(TokenKind.AMP)) {
        interfaces.push(this.parseNamedType());
      }
    }
    return interfaces;
  }
  parseFieldsDefinition() {
    this.expect(TokenKind.BRACE_L);
    const fields = [];
    while (!this.skip(TokenKind.BRACE_R)) {
      fields.push(this.parseFieldDefinition());
    }
    return fields;
  }
  parseFieldDefinition() {
    const description = this.parseDescription();
    const start = this.token;
    const name = this.parseName();
    const args = this.peek(TokenKind.PAREN_L)
      ? this.parseArgumentDefinitions()
      : [];
    this.expect(TokenKind.COLON);
    const type = this.parseTypeReference();
    const directives = this.parseDirectives(true);
    return {
      kind: Kind.FIELD_DEFINITION,
      description,
      name,
      arguments: args,
      type,
      directives,
      loc: this.loc(start),
    };
  }
  parseArgumentDefinitions() {
    this.expect(TokenKind.PAREN_L);
    const args = [];
    while (!this.skip(TokenKind.PAREN_R)) {
      args.push(this.parseInputValueDefinition());
    }
    return args;
  }
  parseInputValueDefinition() {
    const description = this.parseDescription();
    const start = this.token;
    const name = this.parseName();
    this.expect(TokenKind.COLON);
    const type = this.parseTypeReference();
    let defaultValue = undefined;
    if (this.skip(TokenKind.EQUALS)) {
      defaultValue = this.parseValueLiteral(true);
    }
    const directives = this.parseDirectives(true);
    return {
      kind: Kind.INPUT_VALUE_DEFINITION,
      description,
      name,
      type,
      defaultValue,
      directives,
      loc: this.loc(start),
    };
  }
  parseUnionDefinition(description) {
    const start = this.token;
    this.expectName("union");
    const name = this.parseName();
    const directives = this.parseDirectives(true);
    const types = this.parseUnionMemberTypes();
    return {
      kind: Kind.UNION_TYPE_DEFINITION,
      description,
      name,
      directives,
      types,
      loc: this.loc(start),
    };
  }
  parseUnionMemberTypes() {
    const types = [];
    if (this.skip(TokenKind.EQUALS)) {
      this.skip(TokenKind.PIPE);
      types.push(this.parseNamedType());
      while (this.skip(TokenKind.PIPE)) {
        types.push(this.parseNamedType());
      }
    }
    return types;
  }
  parseEnumDefinition(description) {
    const start = this.token;
    this.expectName("enum");
    const name = this.parseName();
    const directives = this.parseDirectives(true);
    const values = this.peek(TokenKind.BRACE_L)
      ? this.parseEnumValuesDefinition()
      : [];
    return {
      kind: Kind.ENUM_TYPE_DEFINITION,
      description,
      name,
      directives,
      values,
      loc: this.loc(start),
    };
  }
  parseEnumValuesDefinition() {
    this.expect(TokenKind.BRACE_L);
    const values = [];
    while (!this.skip(TokenKind.BRACE_R)) {
      values.push(this.parseEnumValueDefinition());
    }
    return values;
  }
  parseEnumValueDefinition() {
    const description = this.parseDescription();
    const start = this.token;
    const name = this.parseName();
    if (name.value === "true" || name.value === "false" || name.value === "null") {
      throw syntaxError(
        this.source.body,
        start.line,
        start.column,
        'Unexpected Name "' + name.value + '".',
      );
    }
    const directives = this.parseDirectives(true);
    return {
      kind: Kind.ENUM_VALUE_DEFINITION,
      description,
      name,
      directives,
      loc: this.loc(start),
    };
  }
  parseInputDefinition(description) {
    const start = this.token;
    this.expectName("input");
    const name = this.parseName();
    const directives = this.parseDirectives(true);
    const fields = this.peek(TokenKind.BRACE_L)
      ? this.parseInputFieldsDefinition()
      : [];
    return {
      kind: Kind.INPUT_OBJECT_TYPE_DEFINITION,
      description,
      name,
      directives,
      fields,
      loc: this.loc(start),
    };
  }
  parseInputFieldsDefinition() {
    this.expect(TokenKind.BRACE_L);
    const fields = [];
    while (!this.skip(TokenKind.BRACE_R)) {
      fields.push(this.parseInputValueDefinition());
    }
    return fields;
  }
  parseDirectiveDefinition(description) {
    const start = this.token;
    this.expectName("directive");
    this.expect(TokenKind.AT);
    const name = this.parseName();
    const args = this.peek(TokenKind.PAREN_L)
      ? this.parseArgumentDefinitions()
      : [];
    const repeatable = this.skipName("repeatable");
    this.expectName("on");
    const locations = this.parseDirectiveLocations();
    return {
      kind: Kind.DIRECTIVE_DEFINITION,
      description,
      name,
      arguments: args,
      repeatable,
      locations,
      loc: this.loc(start),
    };
  }
  parseDirectiveLocations() {
    this.skip(TokenKind.PIPE);
    const locations = [this.parseDirectiveLocation()];
    while (this.skip(TokenKind.PIPE)) {
      locations.push(this.parseDirectiveLocation());
    }
    return locations;
  }
  parseDirectiveLocation() {
    const start = this.token;
    const name = this.parseName();
    if (!DIRECTIVE_LOCATIONS.has(name.value)) {
      throw syntaxError(
        this.source.body,
        start.line,
        start.column,
        "Unexpected Name " + JSON.stringify(name.value) + ".",
      );
    }
    return name;
  }
}
function describeKind(kind) {
  if (kind === TokenKind.NAME) {
    return "Name";
  }
  if (kind === TokenKind.EOF) {
    return "<EOF>";
  }
  return '"' + kind + '"';
}
function describeToken(token) {
  if (token.kind === TokenKind.EOF) {
    return "<EOF>";
  }
  if (token.kind === TokenKind.NAME) {
    return 'Name "' + token.value + '"';
  }
  if (token.kind === TokenKind.INT) {
    return 'Int "' + token.value + '"';
  }
  if (token.kind === TokenKind.FLOAT) {
    return 'Float "' + token.value + '"';
  }
  if (token.kind === TokenKind.STRING || token.kind === TokenKind.BLOCK_STRING) {
    return "String " + JSON.stringify(token.value);
  }
  return '"' + token.kind + '"';
}
export function getOperationAST(document, operationName) {
  if (!document || !Array.isArray(document.definitions)) {
    return null;
  }
  let operation = null;
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.OPERATION_DEFINITION) {
      continue;
    }
    if (!operationName) {
      if (operation) {
        return null;
      }
      operation = definition;
    } else if (definition.name && definition.name.value === operationName) {
      return definition;
    }
  }
  return operation;
}
export function getFragmentAST(document, fragmentName) {
  for (const definition of document.definitions) {
    if (
      definition.kind === Kind.FRAGMENT_DEFINITION &&
      definition.name.value === fragmentName
    ) {
      return definition;
    }
  }
  return null;
}
export function collectFragments(document) {
  const fragments = new Map();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(definition.name.value, definition);
    }
  }
  return fragments;
}
export function visit(node, visitor) {
  if (Array.isArray(node)) {
    const out = [];
    for (const item of node) {
      out.push(visit(item, visitor));
    }
    return out;
  }
  if (!node || typeof node !== "object" || typeof node.kind !== "string") {
    return node;
  }
  const enter = visitor[node.kind] ?? visitor.enter;
  let result = node;
  if (enter) {
    const replaced = enter(node);
    if (replaced === false) {
      return node;
    }
    if (replaced !== undefined && replaced !== null) {
      result = replaced;
    }
  }
  const copy = { ...result };
  for (const key of Object.keys(copy)) {
    if (key === "loc") {
      continue;
    }
    const value = copy[key];
    if (Array.isArray(value)) {
      copy[key] = value.map((item) => visit(item, visitor));
    } else if (value && typeof value === "object" && value.kind) {
      copy[key] = visit(value, visitor);
    }
  }
  const leave = visitor.leave;
  if (leave) {
    const replaced = leave(copy);
    if (replaced !== undefined && replaced !== null) {
      return replaced;
    }
  }
  return copy;
}
export function stripIgnoredCharacters(source) {
  const lexer = new Lexer(source);
  const parts = [];
  let token = lexer.advance();
  let previous = null;
  while (token.kind !== TokenKind.EOF) {
    if (previous && needsSpace(previous, token)) {
      parts.push(" ");
    }
    if (token.kind === TokenKind.STRING) {
      parts.push(JSON.stringify(token.value));
    } else if (token.kind === TokenKind.BLOCK_STRING) {
      parts.push('"""' + token.value.replace(/"""/g, '\\"""') + '"""');
    } else {
      parts.push(token.value);
    }
    previous = token;
    token = lexer.advance();
  }
  return parts.join("");
}
function needsSpace(a, b) {
  const aWord = a.kind === TokenKind.NAME || a.kind === TokenKind.INT || a.kind === TokenKind.FLOAT;
  const bWord = b.kind === TokenKind.NAME || b.kind === TokenKind.INT || b.kind === TokenKind.FLOAT;
  if (aWord && bWord) {
    return true;
  }
  if (a.kind === TokenKind.SPREAD && b.kind === TokenKind.NAME) {
    return false;
  }
  return false;
}
