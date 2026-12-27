import { GraphQLError, inspectValue } from "./errors.mjs";
import { assertValidName } from "./lexer.mjs";
export const TypeKind = Object.freeze({
  SCALAR: "SCALAR",
  OBJECT: "OBJECT",
  INTERFACE: "INTERFACE",
  UNION: "UNION",
  ENUM: "ENUM",
  INPUT_OBJECT: "INPUT_OBJECT",
  LIST: "LIST",
  NON_NULL: "NON_NULL",
});
export function listOf(ofType) {
  if (!ofType) {
    throw new Error("listOf requires an inner type.");
  }
  return { kind: TypeKind.LIST, ofType };
}
export function nonNull(ofType) {
  if (!ofType) {
    throw new Error("nonNull requires an inner type.");
  }
  if (ofType.kind === TypeKind.NON_NULL) {
    throw new Error("Cannot wrap NonNull inside NonNull.");
  }
  return { kind: TypeKind.NON_NULL, ofType };
}
export const List = listOf;
export const NonNull = nonNull;
export function isWrappingType(type) {
  return (
    !!type &&
    (type.kind === TypeKind.LIST || type.kind === TypeKind.NON_NULL)
  );
}
export function isNamedType(type) {
  return !!type && !isWrappingType(type) && typeof type.name === "string";
}
export function isScalarType(type) {
  return !!type && type.kind === TypeKind.SCALAR;
}
export function isObjectType(type) {
  return !!type && type.kind === TypeKind.OBJECT;
}
export function isInterfaceType(type) {
  return !!type && type.kind === TypeKind.INTERFACE;
}
export function isUnionType(type) {
  return !!type && type.kind === TypeKind.UNION;
}
export function isEnumType(type) {
  return !!type && type.kind === TypeKind.ENUM;
}
export function isInputObjectType(type) {
  return !!type && type.kind === TypeKind.INPUT_OBJECT;
}
export function isAbstractType(type) {
  return isInterfaceType(type) || isUnionType(type);
}
export function isCompositeType(type) {
  return isObjectType(type) || isAbstractType(type);
}
export function isLeafType(type) {
  return isScalarType(type) || isEnumType(type);
}
export function isInputType(type) {
  if (isWrappingType(type)) {
    return isInputType(type.ofType);
  }
  return (
    isScalarType(type) || isEnumType(type) || isInputObjectType(type)
  );
}
export function isOutputType(type) {
  if (isWrappingType(type)) {
    return isOutputType(type.ofType);
  }
  return (
    isScalarType(type) ||
    isObjectType(type) ||
    isInterfaceType(type) ||
    isUnionType(type) ||
    isEnumType(type)
  );
}
export function isRequiredArgument(argDef) {
  return (
    argDef.type.kind === TypeKind.NON_NULL &&
    argDef.defaultValue === undefined
  );
}
export function isRequiredInputField(fieldDef) {
  return (
    fieldDef.type.kind === TypeKind.NON_NULL &&
    fieldDef.defaultValue === undefined
  );
}
export function getNamedType(type) {
  let current = type;
  while (isWrappingType(current)) {
    current = current.ofType;
  }
  return current;
}
export function getNullableType(type) {
  if (type && type.kind === TypeKind.NON_NULL) {
    return type.ofType;
  }
  return type;
}
export function typeToString(type) {
  if (!type) {
    return "null";
  }
  if (type.kind === TypeKind.NON_NULL) {
    return typeToString(type.ofType) + "!";
  }
  if (type.kind === TypeKind.LIST) {
    return "[" + typeToString(type.ofType) + "]";
  }
  return type.name;
}
export function scalarType(config) {
  assertValidName(config.name, "Scalar type name");
  return {
    kind: TypeKind.SCALAR,
    name: config.name,
    description: config.description ?? null,
    specifiedByURL: config.specifiedByURL ?? null,
    serialize: config.serialize ?? ((value) => value),
    parseValue: config.parseValue ?? ((value) => value),
    parseLiteral:
      config.parseLiteral ??
      ((node) => {
        if (node.kind === "StringValue" || node.kind === "EnumValue") {
          return node.value;
        }
        if (node.kind === "IntValue") {
          return parseInt(node.value, 10);
        }
        if (node.kind === "FloatValue") {
          return parseFloat(node.value);
        }
        if (node.kind === "BooleanValue") {
          return node.value;
        }
        return null;
      }),
    astNode: config.astNode ?? null,
    extensionASTNodes: config.extensionASTNodes ?? [],
    extensions: config.extensions ?? {},
  };
}
export function enumType(config) {
  assertValidName(config.name, "Enum type name");
  const values = new Map();
  const rawValues = config.values ?? {};
  const entries = Array.isArray(rawValues)
    ? rawValues.map((name) => [name, {}])
    : Object.entries(rawValues);
  for (const [name, raw] of entries) {
    assertValidName(name, "Enum value name");
    if (name === "true" || name === "false" || name === "null") {
      throw new Error('Enum value "' + name + '" is reserved.');
    }
    const valueConfig = raw ?? {};
    values.set(name, {
      name,
      value: Object.hasOwn(valueConfig, "value") ? valueConfig.value : name,
      description: valueConfig.description ?? null,
      deprecationReason: valueConfig.deprecationReason ?? null,
      astNode: valueConfig.astNode ?? null,
    });
  }
  if (values.size === 0) {
    throw new Error("Enum type " + config.name + " must define values.");
  }
  return {
    kind: TypeKind.ENUM,
    name: config.name,
    description: config.description ?? null,
    values,
    astNode: config.astNode ?? null,
    extensionASTNodes: config.extensionASTNodes ?? [],
    extensions: config.extensions ?? {},
  };
}
export function normalizeFieldMap(ownerName, rawFields, isInput = false) {
  const thunk = typeof rawFields === "function" ? rawFields : () => rawFields;
  let cached = null;
  return () => {
    if (cached !== null) {
      return cached;
    }
    const fields = thunk() ?? {};
    cached = new Map();
    for (const [fieldName, raw] of Object.entries(fields)) {
      assertValidName(fieldName, "Field name");
      if (!raw || !raw.type) {
        throw new Error(
          ownerName + "." + fieldName + " must define a type.",
        );
      }
      if (isInput) {
        cached.set(fieldName, {
          name: fieldName,
          description: raw.description ?? null,
          type: raw.type,
          defaultValue: raw.defaultValue,
          deprecationReason: raw.deprecationReason ?? null,
          astNode: raw.astNode ?? null,
          extensions: raw.extensions ?? {},
        });
      } else {
        const args = new Map();
        for (const [argName, argRaw] of Object.entries(raw.args ?? {})) {
          assertValidName(argName, "Argument name");
          if (!argRaw || !argRaw.type) {
            throw new Error(
              ownerName +
                "." +
                fieldName +
                "(" +
                argName +
                ") must define a type.",
            );
          }
          args.set(argName, {
            name: argName,
            description: argRaw.description ?? null,
            type: argRaw.type,
            defaultValue: argRaw.defaultValue,
            deprecationReason: argRaw.deprecationReason ?? null,
            astNode: argRaw.astNode ?? null,
            extensions: argRaw.extensions ?? {},
          });
        }
        cached.set(fieldName, {
          name: fieldName,
          description: raw.description ?? null,
          type: raw.type,
          args,
          resolve: raw.resolve ?? null,
          subscribe: raw.subscribe ?? null,
          deprecationReason: raw.deprecationReason ?? null,
          complexity: raw.complexity ?? null,
          astNode: raw.astNode ?? null,
          extensions: raw.extensions ?? {},
        });
      }
    }
    return cached;
  };
}
export function objectType(config) {
  assertValidName(config.name, "Object type name");
  const getFields = normalizeFieldMap(config.name, config.fields ?? {});
  const interfacesThunk =
    typeof config.interfaces === "function"
      ? config.interfaces
      : () => config.interfaces ?? [];
  let cachedInterfaces = null;
  const type = {
    kind: TypeKind.OBJECT,
    name: config.name,
    description: config.description ?? null,
    isTypeOf: config.isTypeOf ?? null,
    resolveReference: config.resolveReference ?? null,
    keyFields: config.keyFields ?? null,
    astNode: config.astNode ?? null,
    extensionASTNodes: config.extensionASTNodes ?? [],
    extensions: config.extensions ?? {},
    getFields,
    getInterfaces() {
      if (cachedInterfaces === null) {
        cachedInterfaces = interfacesThunk() ?? [];
      }
      return cachedInterfaces;
    },
  };
  return type;
}
export function interfaceType(config) {
  assertValidName(config.name, "Interface type name");
  const getFields = normalizeFieldMap(config.name, config.fields ?? {});
  const interfacesThunk =
    typeof config.interfaces === "function"
      ? config.interfaces
      : () => config.interfaces ?? [];
  let cachedInterfaces = null;
  return {
    kind: TypeKind.INTERFACE,
    name: config.name,
    description: config.description ?? null,
    resolveType: config.resolveType ?? null,
    astNode: config.astNode ?? null,
    extensionASTNodes: config.extensionASTNodes ?? [],
    extensions: config.extensions ?? {},
    getFields,
    getInterfaces() {
      if (cachedInterfaces === null) {
        cachedInterfaces = interfacesThunk() ?? [];
      }
      return cachedInterfaces;
    },
  };
}
export function unionType(config) {
  assertValidName(config.name, "Union type name");
  const typesThunk =
    typeof config.types === "function"
      ? config.types
      : () => config.types ?? [];
  let cached = null;
  return {
    kind: TypeKind.UNION,
    name: config.name,
    description: config.description ?? null,
    resolveType: config.resolveType ?? null,
    astNode: config.astNode ?? null,
    extensionASTNodes: config.extensionASTNodes ?? [],
    extensions: config.extensions ?? {},
    getTypes() {
      if (cached === null) {
        cached = typesThunk() ?? [];
        for (const member of cached) {
          if (!isObjectType(member)) {
            throw new Error(
              "Union " +
                config.name +
                " member " +
                typeToString(member) +
                " is not an object type.",
            );
          }
        }
      }
      return cached;
    },
  };
}
export function inputObjectType(config) {
  assertValidName(config.name, "Input object type name");
  const getFields = normalizeFieldMap(
    config.name,
    config.fields ?? {},
    true,
  );
  return {
    kind: TypeKind.INPUT_OBJECT,
    name: config.name,
    description: config.description ?? null,
    isOneOf: config.isOneOf ?? false,
    astNode: config.astNode ?? null,
    extensionASTNodes: config.extensionASTNodes ?? [],
    extensions: config.extensions ?? {},
    getFields,
  };
}
export function directiveDefinition(config) {
  assertValidName(config.name, "Directive name");
  const args = new Map();
  for (const [argName, argRaw] of Object.entries(config.args ?? {})) {
    args.set(argName, {
      name: argName,
      description: argRaw.description ?? null,
      type: argRaw.type,
      defaultValue: argRaw.defaultValue,
      deprecationReason: argRaw.deprecationReason ?? null,
      astNode: argRaw.astNode ?? null,
    });
  }
  return {
    name: config.name,
    description: config.description ?? null,
    locations: [...(config.locations ?? [])],
    args,
    isRepeatable: config.isRepeatable ?? false,
    astNode: config.astNode ?? null,
    extensions: config.extensions ?? {},
  };
}
function serializeString(value) {
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    return String(value);
  }
  throw new GraphQLError(
    "String cannot represent value: " + inspectValue(value),
  );
}
function parseStringValue(value) {
  if (typeof value !== "string") {
    throw new GraphQLError(
      "String cannot represent a non string value: " + inspectValue(value),
    );
  }
  return value;
}
function parseStringLiteral(node) {
  if (node.kind !== "StringValue") {
    throw new GraphQLError(
      "String cannot represent a non string value: " + inspectValue(node),
      { nodes: [node] },
    );
  }
  return node.value;
}
export const GraphQLString = scalarType({
  name: "String",
  description: "The `String` scalar type represents textual data.",
  serialize: serializeString,
  parseValue: parseStringValue,
  parseLiteral: parseStringLiteral,
});
export const GraphQLID = scalarType({
  name: "ID",
  description: "The `ID` scalar type represents a unique identifier.",
  serialize(value) {
    if (typeof value === "string") {
      return value;
    }
    if (typeof value === "number" && Number.isInteger(value)) {
      return String(value);
    }
    if (typeof value === "bigint") {
      return String(value);
    }
    throw new GraphQLError(
      "ID cannot represent value: " + inspectValue(value),
    );
  },
  parseValue(value) {
    if (typeof value === "string") {
      return value;
    }
    if (typeof value === "number" && Number.isInteger(value)) {
      return String(value);
    }
    throw new GraphQLError(
      "ID cannot represent value: " + inspectValue(value),
    );
  },
  parseLiteral(node) {
    if (node.kind === "StringValue" || node.kind === "IntValue") {
      return node.value;
    }
    throw new GraphQLError(
      "ID cannot represent a non-string and non-integer value: " +
        inspectValue(node),
      { nodes: [node] },
    );
  },
});
const MAX_INT = 2147483647;
const MIN_INT = -2147483648;
function coerceInt(value, label) {
  let num = value;
  if (typeof value === "string" && value.trim() !== "") {
    num = Number(value);
  }
  if (typeof num === "bigint") {
    if (num > BigInt(MAX_INT) || num < BigInt(MIN_INT)) {
      throw new GraphQLError(
        label + " cannot represent value outside 32-bit range: " + value,
      );
    }
    return Number(num);
  }
  if (typeof num !== "number" || !Number.isInteger(num)) {
    throw new GraphQLError(
      label + " cannot represent non-integer value: " + inspectValue(value),
    );
  }
  if (num > MAX_INT || num < MIN_INT) {
    throw new GraphQLError(
      label +
        " cannot represent value outside 32-bit range: " +
        inspectValue(value),
    );
  }
  return num;
}
export const GraphQLInt = scalarType({
  name: "Int",
  description: "The `Int` scalar type represents a signed 32-bit integer.",
  serialize: (value) => coerceInt(value, "Int"),
  parseValue: (value) => coerceInt(value, "Int"),
  parseLiteral(node) {
    if (node.kind !== "IntValue") {
      throw new GraphQLError(
        "Int cannot represent non-integer value: " + inspectValue(node),
        { nodes: [node] },
      );
    }
    return coerceInt(parseInt(node.value, 10), "Int");
  },
});
function coerceFloat(value) {
  let num = value;
  if (typeof value === "string" && value.trim() !== "") {
    num = Number(value);
  }
  if (typeof num === "bigint") {
    return Number(num);
  }
  if (typeof num !== "number" || !Number.isFinite(num)) {
    throw new GraphQLError(
      "Float cannot represent non numeric value: " + inspectValue(value),
    );
  }
  return num;
}
export const GraphQLFloat = scalarType({
  name: "Float",
  description: "The `Float` scalar type represents signed double-precision values.",
  serialize: coerceFloat,
  parseValue: coerceFloat,
  parseLiteral(node) {
    if (node.kind !== "FloatValue" && node.kind !== "IntValue") {
      throw new GraphQLError(
        "Float cannot represent non numeric value: " + inspectValue(node),
        { nodes: [node] },
      );
    }
    return parseFloat(node.value);
  },
});
export const GraphQLBoolean = scalarType({
  name: "Boolean",
  description: "The `Boolean` scalar type represents `true` or `false`.",
  serialize(value) {
    if (typeof value !== "boolean") {
      throw new GraphQLError(
        "Boolean cannot represent a non boolean value: " +
          inspectValue(value),
      );
    }
    return value;
  },
  parseValue(value) {
    if (typeof value !== "boolean") {
      throw new GraphQLError(
        "Boolean cannot represent a non boolean value: " +
          inspectValue(value),
      );
    }
    return value;
  },
  parseLiteral(node) {
    if (node.kind !== "BooleanValue") {
      throw new GraphQLError(
        "Boolean cannot represent a non boolean value: " +
          inspectValue(node),
        { nodes: [node] },
      );
    }
    return node.value;
  },
});
export const specifiedScalarTypes = [
  GraphQLString,
  GraphQLInt,
  GraphQLFloat,
  GraphQLBoolean,
  GraphQLID,
];
export const GraphQLSkipDirective = directiveDefinition({
  name: "skip",
  description: "Directs the executor to skip this field or fragment.",
  locations: ["FIELD", "FRAGMENT_SPREAD", "INLINE_FRAGMENT"],
  args: {
    if: {
      type: nonNull(GraphQLBoolean),
      description: "Skipped when true.",
    },
  },
});
export const GraphQLIncludeDirective = directiveDefinition({
  name: "include",
  description: "Directs the executor to include this field or fragment.",
  locations: ["FIELD", "FRAGMENT_SPREAD", "INLINE_FRAGMENT"],
  args: {
    if: {
      type: nonNull(GraphQLBoolean),
      description: "Included when true.",
    },
  },
});
export const GraphQLDeprecatedDirective = directiveDefinition({
  name: "deprecated",
  description: "Marks an element of a GraphQL schema as deprecated.",
  locations: [
    "FIELD_DEFINITION",
    "ARGUMENT_DEFINITION",
    "INPUT_FIELD_DEFINITION",
    "ENUM_VALUE",
  ],
  args: {
    reason: {
      type: GraphQLString,
      defaultValue: "No longer supported",
      description: "Explanation for the deprecation.",
    },
  },
});
export const GraphQLSpecifiedByDirective = directiveDefinition({
  name: "specifiedBy",
  description: "Exposes a URL that specifies the behaviour of a scalar.",
  locations: ["SCALAR"],
  args: {
    url: {
      type: nonNull(GraphQLString),
      description: "The URL that specifies the behaviour of this scalar.",
    },
  },
});
export const GraphQLOneOfDirective = directiveDefinition({
  name: "oneOf",
  description: "Indicates an Input Object is a OneOf Input Object.",
  locations: ["INPUT_OBJECT"],
  args: {},
});
export const specifiedDirectives = [
  GraphQLSkipDirective,
  GraphQLIncludeDirective,
  GraphQLDeprecatedDirective,
  GraphQLSpecifiedByDirective,
  GraphQLOneOfDirective,
];
export function isSpecifiedScalarType(type) {
  return specifiedScalarTypes.some((scalar) => scalar.name === type.name);
}
export function isIntrospectionType(type) {
  return !!type && typeof type.name === "string" && type.name.startsWith("__");
}
export class GraphQLSchema {
  constructor(config) {
    this.query = config.query ?? null;
    this.mutation = config.mutation ?? null;
    this.subscription = config.subscription ?? null;
    this.description = config.description ?? null;
    this.astNode = config.astNode ?? null;
    this.extensionASTNodes = config.extensionASTNodes ?? [];
    this.extensions = config.extensions ?? {};
    this.types = new Map();
    this.directives = new Map();
    this._possibleTypes = new Map();
    this._implementations = new Map();
    const directiveList = config.directives ?? specifiedDirectives;
    for (const directive of directiveList) {
      this.directives.set(directive.name, directive);
    }
    const roots = [this.query, this.mutation, this.subscription];
    for (const root of roots) {
      if (root) {
        this.collectType(root);
      }
    }
    for (const extra of config.types ?? []) {
      this.collectType(extra);
    }
    for (const directive of this.directives.values()) {
      for (const arg of directive.args.values()) {
        this.collectType(arg.type);
      }
    }
    this.buildPossibleTypes();
  }
  collectType(type) {
    const named = getNamedType(type);
    if (!named) {
      return;
    }
    const existing = this.types.get(named.name);
    if (existing) {
      if (existing !== named) {
        throw new Error(
          "Schema must contain uniquely named types but contains multiple types named \"" +
            named.name +
            '".',
        );
      }
      return;
    }
    this.types.set(named.name, named);
    if (isObjectType(named) || isInterfaceType(named)) {
      for (const iface of named.getInterfaces()) {
        this.collectType(iface);
      }
      for (const field of named.getFields().values()) {
        this.collectType(field.type);
        for (const arg of field.args.values()) {
          this.collectType(arg.type);
        }
      }
    } else if (isUnionType(named)) {
      for (const member of named.getTypes()) {
        this.collectType(member);
      }
    } else if (isInputObjectType(named)) {
      for (const field of named.getFields().values()) {
        this.collectType(field.type);
      }
    }
  }
  buildPossibleTypes() {
    for (const type of this.types.values()) {
      if (isObjectType(type)) {
        for (const iface of type.getInterfaces()) {
          this.addPossibleType(iface, type);
          for (const parentIface of iface.getInterfaces()) {
            this.addPossibleType(parentIface, type);
          }
        }
      } else if (isUnionType(type)) {
        for (const member of type.getTypes()) {
          this.addPossibleType(type, member);
        }
      }
    }
  }
  addPossibleType(abstract, object) {
    if (!this._possibleTypes.has(abstract.name)) {
      this._possibleTypes.set(abstract.name, new Map());
    }
    this._possibleTypes.get(abstract.name).set(object.name, object);
    if (!this._implementations.has(object.name)) {
      this._implementations.set(object.name, new Set());
    }
    this._implementations.get(object.name).add(abstract.name);
  }
  getType(name) {
    return this.types.get(name) ?? null;
  }
  getTypeMap() {
    return this.types;
  }
  getQueryType() {
    return this.query;
  }
  getMutationType() {
    return this.mutation;
  }
  getSubscriptionType() {
    return this.subscription;
  }
  getDirective(name) {
    return this.directives.get(name) ?? null;
  }
  getDirectives() {
    return [...this.directives.values()];
  }
  getPossibleTypes(abstractType) {
    const map = this._possibleTypes.get(abstractType.name);
    if (!map) {
      return [];
    }
    return [...map.values()];
  }
  isPossibleType(abstractType, objectType) {
    const map = this._possibleTypes.get(abstractType.name);
    return !!map && map.has(objectType.name);
  }
  getImplementations(interfaceType) {
    return this.getPossibleTypes(interfaceType);
  }
  toString() {
    return "GraphQLSchema";
  }
}
export function assertSchema(schema) {
  if (!(schema instanceof GraphQLSchema)) {
    throw new Error("Expected a GraphQLSchema instance.");
  }
  return schema;
}
export function assertObjectType(type) {
  if (!isObjectType(type)) {
    throw new Error("Expected object type, found: " + typeToString(type));
  }
  return type;
}
export function doTypesOverlap(schema, typeA, typeB) {
  if (typeA === typeB) {
    return true;
  }
  if (isAbstractType(typeA) && isAbstractType(typeB)) {
    const possibleA = schema.getPossibleTypes(typeA);
    const possibleB = new Set(
      schema.getPossibleTypes(typeB).map((t) => t.name),
    );
    return possibleA.some((t) => possibleB.has(t.name));
  }
  if (isAbstractType(typeA) && isObjectType(typeB)) {
    return schema.isPossibleType(typeA, typeB);
  }
  if (isObjectType(typeA) && isAbstractType(typeB)) {
    return schema.isPossibleType(typeB, typeA);
  }
  return false;
}
export function isSubType(schema, abstractType, maybeSubType) {
  if (abstractType === maybeSubType) {
    return true;
  }
  if (isAbstractType(abstractType) && isObjectType(maybeSubType)) {
    return schema.isPossibleType(abstractType, maybeSubType);
  }
  if (isInterfaceType(abstractType) && isInterfaceType(maybeSubType)) {
    return maybeSubType
      .getInterfaces()
      .some((iface) => iface.name === abstractType.name);
  }
  return false;
}
