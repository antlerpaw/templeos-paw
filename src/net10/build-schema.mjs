import { GraphQLError } from "./errors.mjs";
import { Kind, parse } from "./parser.mjs";
import {
  GraphQLBoolean,
  GraphQLFloat,
  GraphQLID,
  GraphQLInt,
  GraphQLSchema,
  GraphQLString,
  directiveDefinition,
  enumType,
  inputObjectType,
  interfaceType,
  listOf,
  nonNull,
  objectType,
  scalarType,
  specifiedDirectives,
  unionType,
} from "./types.mjs";
import { valueFromAST } from "./values.mjs";
const BUILTIN_SCALARS = new Map([
  ["String", GraphQLString],
  ["Int", GraphQLInt],
  ["Float", GraphQLFloat],
  ["Boolean", GraphQLBoolean],
  ["ID", GraphQLID],
]);
export function buildSchema(source, options = {}) {
  const document = typeof source === "string" ? parse(source) : source;
  return buildASTSchema(document, options);
}
export function buildASTSchema(document, options = {}) {
  const typeDefinitions = new Map();
  const typeExtensions = new Map();
  const directiveDefinitions = new Map();
  let schemaDefinition = null;
  const schemaExtensions = [];
  for (const definition of document.definitions) {
    switch (definition.kind) {
      case Kind.SCHEMA_DEFINITION:
        if (schemaDefinition) {
          throw new GraphQLError("Must provide only one schema definition.", {
            nodes: [definition],
          });
        }
        schemaDefinition = definition;
        break;
      case Kind.SCHEMA_EXTENSION:
        schemaExtensions.push(definition);
        break;
      case Kind.SCALAR_TYPE_DEFINITION:
      case Kind.OBJECT_TYPE_DEFINITION:
      case Kind.INTERFACE_TYPE_DEFINITION:
      case Kind.UNION_TYPE_DEFINITION:
      case Kind.ENUM_TYPE_DEFINITION:
      case Kind.INPUT_OBJECT_TYPE_DEFINITION: {
        const name = definition.name.value;
        if (typeDefinitions.has(name)) {
          throw new GraphQLError(
            'Type "' + name + '" was defined more than once.',
            { nodes: [definition] },
          );
        }
        typeDefinitions.set(name, definition);
        break;
      }
      case Kind.SCALAR_TYPE_EXTENSION:
      case Kind.OBJECT_TYPE_EXTENSION:
      case Kind.INTERFACE_TYPE_EXTENSION:
      case Kind.UNION_TYPE_EXTENSION:
      case Kind.ENUM_TYPE_EXTENSION:
      case Kind.INPUT_OBJECT_TYPE_EXTENSION: {
        const name = definition.name.value;
        if (!typeExtensions.has(name)) {
          typeExtensions.set(name, []);
        }
        typeExtensions.get(name).push(definition);
        break;
      }
      case Kind.DIRECTIVE_DEFINITION:
        directiveDefinitions.set(definition.name.value, definition);
        break;
      default:
        break;
    }
  }
  const typeCache = new Map();
  for (const [name, scalar] of BUILTIN_SCALARS) {
    if (!typeDefinitions.has(name)) {
      typeCache.set(name, scalar);
    }
  }
  const resolvers = options.resolvers ?? {};
  function getNamedType(name) {
    if (typeCache.has(name)) {
      return typeCache.get(name);
    }
    const definition = typeDefinitions.get(name);
    if (!definition) {
      throw new GraphQLError('Unknown type: "' + name + '".');
    }
    const extensions = typeExtensions.get(name) ?? [];
    const type = buildType(definition, extensions);
    typeCache.set(name, type);
    return type;
  }
  function resolveTypeNode(node) {
    if (node.kind === Kind.NON_NULL_TYPE) {
      return nonNull(resolveTypeNode(node.type));
    }
    if (node.kind === Kind.LIST_TYPE) {
      return listOf(resolveTypeNode(node.type));
    }
    return getNamedType(node.name.value);
  }
  function descriptionOf(node) {
    return node.description ? node.description.value : null;
  }
  function deprecationOf(directives) {
    const directive = (directives ?? []).find(
      (d) => d.name.value === "deprecated",
    );
    if (!directive) {
      return null;
    }
    const reasonArg = directive.arguments.find(
      (arg) => arg.name.value === "reason",
    );
    if (!reasonArg || reasonArg.value.kind !== Kind.STRING) {
      return "No longer supported";
    }
    return reasonArg.value.value;
  }
  function specifiedByOf(directives) {
    const directive = (directives ?? []).find(
      (d) => d.name.value === "specifiedBy",
    );
    if (!directive) {
      return null;
    }
    const urlArg = directive.arguments.find(
      (arg) => arg.name.value === "url",
    );
    if (!urlArg || urlArg.value.kind !== Kind.STRING) {
      return null;
    }
    return urlArg.value.value;
  }
  function keyFieldsOf(directives) {
    const keys = [];
    for (const directive of directives ?? []) {
      if (directive.name.value !== "key") {
        continue;
      }
      const fieldsArg = directive.arguments.find(
        (arg) => arg.name.value === "fields",
      );
      if (fieldsArg && fieldsArg.value.kind === Kind.STRING) {
        keys.push(fieldsArg.value.value);
      }
    }
    return keys.length > 0 ? keys : null;
  }
  function buildInputFields(fieldNodes) {
    const fields = {};
    for (const fieldNode of fieldNodes) {
      const fieldType = resolveTypeNode(fieldNode.type);
      let defaultValue = undefined;
      if (fieldNode.defaultValue !== undefined) {
        defaultValue = valueFromAST(fieldNode.defaultValue, fieldType);
      }
      fields[fieldNode.name.value] = {
        type: fieldType,
        description: descriptionOf(fieldNode),
        defaultValue,
        deprecationReason: deprecationOf(fieldNode.directives),
        astNode: fieldNode,
      };
    }
    return fields;
  }
  function buildFieldMap(typeName, fieldNodes) {
    const fields = {};
    const typeResolvers = resolvers[typeName] ?? {};
    for (const fieldNode of fieldNodes) {
      const fieldName = fieldNode.name.value;
      const args = {};
      for (const argNode of fieldNode.arguments ?? []) {
        const argType = resolveTypeNode(argNode.type);
        let defaultValue = undefined;
        if (argNode.defaultValue !== undefined) {
          defaultValue = valueFromAST(argNode.defaultValue, argType);
        }
        args[argNode.name.value] = {
          type: argType,
          description: descriptionOf(argNode),
          defaultValue,
          deprecationReason: deprecationOf(argNode.directives),
          astNode: argNode,
        };
      }
      const resolverEntry = typeResolvers[fieldName];
      let resolve = null;
      let subscribe = null;
      if (typeof resolverEntry === "function") {
        resolve = resolverEntry;
      } else if (resolverEntry && typeof resolverEntry === "object") {
        resolve = resolverEntry.resolve ?? null;
        subscribe = resolverEntry.subscribe ?? null;
      }
      fields[fieldName] = {
        type: resolveTypeNode(fieldNode.type),
        description: descriptionOf(fieldNode),
        args,
        resolve,
        subscribe,
        deprecationReason: deprecationOf(fieldNode.directives),
        astNode: fieldNode,
      };
    }
    return fields;
  }
  function collectFieldNodes(definition, extensions) {
    const nodes = [...(definition.fields ?? [])];
    for (const extension of extensions) {
      for (const field of extension.fields ?? []) {
        nodes.push(field);
      }
    }
    return nodes;
  }
  function collectInterfaceNodes(definition, extensions) {
    const seen = new Set();
    const nodes = [];
    const all = [definition, ...extensions];
    for (const node of all) {
      for (const iface of node.interfaces ?? []) {
        if (!seen.has(iface.name.value)) {
          seen.add(iface.name.value);
          nodes.push(iface);
        }
      }
    }
    return nodes;
  }
  function buildType(definition, extensions) {
    const name = definition.name.value;
    switch (definition.kind) {
      case Kind.SCALAR_TYPE_DEFINITION: {
        const scalarResolvers = resolvers[name] ?? {};
        return scalarType({
          name,
          description: descriptionOf(definition),
          specifiedByURL: specifiedByOf(definition.directives),
          serialize: scalarResolvers.serialize,
          parseValue: scalarResolvers.parseValue,
          parseLiteral: scalarResolvers.parseLiteral,
          astNode: definition,
          extensionASTNodes: extensions,
        });
      }
      case Kind.OBJECT_TYPE_DEFINITION: {
        const interfaceNodes = collectInterfaceNodes(definition, extensions);
        const fieldNodes = collectFieldNodes(definition, extensions);
        const typeResolvers = resolvers[name] ?? {};
        return objectType({
          name,
          description: descriptionOf(definition),
          interfaces: () =>
            interfaceNodes.map((node) => getNamedType(node.name.value)),
          fields: () => buildFieldMap(name, fieldNodes),
          isTypeOf: typeResolvers.__isTypeOf ?? null,
          resolveReference: typeResolvers.__resolveReference ?? null,
          keyFields: keyFieldsOf(definition.directives),
          astNode: definition,
          extensionASTNodes: extensions,
        });
      }
      case Kind.INTERFACE_TYPE_DEFINITION: {
        const interfaceNodes = collectInterfaceNodes(definition, extensions);
        const fieldNodes = collectFieldNodes(definition, extensions);
        const typeResolvers = resolvers[name] ?? {};
        return interfaceType({
          name,
          description: descriptionOf(definition),
          interfaces: () =>
            interfaceNodes.map((node) => getNamedType(node.name.value)),
          fields: () => buildFieldMap(name, fieldNodes),
          resolveType: typeResolvers.__resolveType ?? null,
          astNode: definition,
          extensionASTNodes: extensions,
        });
      }
      case Kind.UNION_TYPE_DEFINITION: {
        const memberNames = new Set();
        for (const member of definition.types ?? []) {
          memberNames.add(member.name.value);
        }
        for (const extension of extensions) {
          for (const member of extension.types ?? []) {
            memberNames.add(member.name.value);
          }
        }
        const typeResolvers = resolvers[name] ?? {};
        return unionType({
          name,
          description: descriptionOf(definition),
          types: () => [...memberNames].map((member) => getNamedType(member)),
          resolveType: typeResolvers.__resolveType ?? null,
          astNode: definition,
          extensionASTNodes: extensions,
        });
      }
      case Kind.ENUM_TYPE_DEFINITION: {
        const values = {};
        const enumResolvers = resolvers[name] ?? {};
        const valueNodes = [...(definition.values ?? [])];
        for (const extension of extensions) {
          for (const value of extension.values ?? []) {
            valueNodes.push(value);
          }
        }
        for (const valueNode of valueNodes) {
          const valueName = valueNode.name.value;
          values[valueName] = {
            value: Object.hasOwn(enumResolvers, valueName)
              ? enumResolvers[valueName]
              : valueName,
            description: descriptionOf(valueNode),
            deprecationReason: deprecationOf(valueNode.directives),
            astNode: valueNode,
          };
        }
        return enumType({
          name,
          description: descriptionOf(definition),
          values,
          astNode: definition,
          extensionASTNodes: extensions,
        });
      }
      case Kind.INPUT_OBJECT_TYPE_DEFINITION: {
        const fieldNodes = collectFieldNodes(definition, extensions);
        const isOneOf = (definition.directives ?? []).some(
          (directive) => directive.name.value === "oneOf",
        );
        return inputObjectType({
          name,
          description: descriptionOf(definition),
          fields: () => buildInputFields(fieldNodes),
          isOneOf,
          astNode: definition,
          extensionASTNodes: extensions,
        });
      }
      default:
        throw new GraphQLError(
          "Unsupported type definition: " + definition.kind,
        );
    }
  }
  const directives = [];
  const seenDirectives = new Set();
  for (const definition of directiveDefinitions.values()) {
    const args = {};
    for (const argNode of definition.arguments ?? []) {
      const argType = resolveTypeNode(argNode.type);
      let defaultValue = undefined;
      if (argNode.defaultValue !== undefined) {
        defaultValue = valueFromAST(argNode.defaultValue, argType);
      }
      args[argNode.name.value] = {
        type: argType,
        description: descriptionOf(argNode),
        defaultValue,
        deprecationReason: deprecationOf(argNode.directives),
      };
    }
    directives.push(
      directiveDefinition({
        name: definition.name.value,
        description: descriptionOf(definition),
        locations: definition.locations.map((loc) => loc.value),
        args,
        isRepeatable: definition.repeatable,
        astNode: definition,
      }),
    );
    seenDirectives.add(definition.name.value);
  }
  for (const specified of specifiedDirectives) {
    if (!seenDirectives.has(specified.name)) {
      directives.push(specified);
    }
  }
  let queryType = null;
  let mutationType = null;
  let subscriptionType = null;
  const operationTypes = new Map();
  if (schemaDefinition) {
    for (const op of schemaDefinition.operationTypes) {
      operationTypes.set(op.operation, op.type.name.value);
    }
  }
  for (const extension of schemaExtensions) {
    for (const op of extension.operationTypes) {
      operationTypes.set(op.operation, op.type.name.value);
    }
  }
  if (operationTypes.size > 0) {
    if (operationTypes.has("query")) {
      queryType = getNamedType(operationTypes.get("query"));
    }
    if (operationTypes.has("mutation")) {
      mutationType = getNamedType(operationTypes.get("mutation"));
    }
    if (operationTypes.has("subscription")) {
      subscriptionType = getNamedType(operationTypes.get("subscription"));
    }
  } else {
    if (typeDefinitions.has("Query")) {
      queryType = getNamedType("Query");
    }
    if (typeDefinitions.has("Mutation")) {
      mutationType = getNamedType("Mutation");
    }
    if (typeDefinitions.has("Subscription")) {
      subscriptionType = getNamedType("Subscription");
    }
  }
  if (!queryType && !options.allowMissingQuery) {
    throw new GraphQLError("Query root type must be provided.");
  }
  const extraTypes = [];
  for (const name of typeDefinitions.keys()) {
    extraTypes.push(getNamedType(name));
  }
  const description = schemaDefinition
    ? descriptionOf(schemaDefinition)
    : null;
  return new GraphQLSchema({
    query: queryType,
    mutation: mutationType,
    subscription: subscriptionType,
    types: extraTypes,
    directives,
    description,
    astNode: schemaDefinition,
    extensionASTNodes: schemaExtensions,
  });
}
export function extendSchema(schema, document, options = {}) {
  const doc = typeof document === "string" ? parse(document) : document;
  const hasExtension = doc.definitions.some((definition) => {
    return definition.kind.endsWith("Extension");
  });
  const hasDefinition = doc.definitions.some((definition) => {
    return (
      definition.kind.endsWith("Definition") &&
      definition.kind !== Kind.OPERATION_DEFINITION &&
      definition.kind !== Kind.FRAGMENT_DEFINITION
    );
  });
  if (!hasExtension && !hasDefinition) {
    return schema;
  }
  throw new GraphQLError(
    "extendSchema is not supported in net10; rebuild the schema from combined SDL instead.",
  );
}
export function assertValidSDL(document) {
  const doc = typeof document === "string" ? parse(document) : document;
  const errors = validateSDL(doc);
  if (errors.length > 0) {
    throw errors[0];
  }
  return doc;
}
export function validateSDL(document) {
  const doc = typeof document === "string" ? parse(document) : document;
  const errors = [];
  const defined = new Map();
  const directiveNames = new Set([
    "skip",
    "include",
    "deprecated",
    "specifiedBy",
    "oneOf",
    "key",
  ]);
  for (const definition of doc.definitions) {
    if (definition.name && definition.kind.endsWith("TypeDefinition")) {
      const name = definition.name.value;
      if (defined.has(name)) {
        errors.push(
          new GraphQLError('Type "' + name + '" was defined more than once.', {
            nodes: [definition],
          }),
        );
      }
      defined.set(name, definition);
    }
    if (definition.kind === Kind.DIRECTIVE_DEFINITION) {
      directiveNames.add(definition.name.value);
    }
  }
  const knownTypes = new Set([
    ...defined.keys(),
    "String",
    "Int",
    "Float",
    "Boolean",
    "ID",
  ]);
  function checkTypeNode(node, owner) {
    if (node.kind === Kind.NAMED_TYPE) {
      if (!knownTypes.has(node.name.value)) {
        errors.push(
          new GraphQLError(
            'Unknown type "' + node.name.value + '" referenced by ' + owner + ".",
            { nodes: [node] },
          ),
        );
      }
      return;
    }
    checkTypeNode(node.type, owner);
  }
  for (const definition of doc.definitions) {
    if (definition.fields) {
      for (const field of definition.fields) {
        checkTypeNode(
          field.type,
          (definition.name ? definition.name.value : "?") +
            "." +
            field.name.value,
        );
        for (const arg of field.arguments ?? []) {
          checkTypeNode(arg.type, field.name.value + "(" + arg.name.value + ")");
        }
      }
    }
    if (definition.interfaces) {
      for (const iface of definition.interfaces) {
        checkTypeNode(iface, definition.name.value);
      }
    }
    if (definition.types) {
      for (const member of definition.types) {
        checkTypeNode(member, definition.name.value);
      }
    }
    if (definition.operationTypes) {
      for (const op of definition.operationTypes) {
        checkTypeNode(op.type, "schema." + op.operation);
      }
    }
  }
  return errors;
}
