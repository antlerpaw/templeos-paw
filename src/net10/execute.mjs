import { GraphQLError, formatError, locatedError } from "./errors.mjs";
import { Kind, collectFragments, getOperationAST, parse } from "./parser.mjs";
import {
  TypeKind,
  getNamedType,
  isAbstractType,
  isCompositeType,
  isEnumType,
  isLeafType,
  isObjectType,
  typeToString,
} from "./types.mjs";
import {
  coerceVariableValues,
  getArgumentValues,
  getDirectiveValues,
} from "./values.mjs";
import { getFieldDef, validate } from "./validate.mjs";
import { GraphQLIncludeDirective, GraphQLSkipDirective } from "./types.mjs";
import { lookupType } from "./introspection.mjs";
export function isAsyncIterable(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value[Symbol.asyncIterator] === "function"
  );
}
export function isPromise(value) {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof value.then === "function"
  );
}
export function defaultFieldResolver(source, args, context, info) {
  if (source === null || source === undefined) {
    return null;
  }
  const property = source[info.fieldName];
  if (typeof property === "function") {
    return property.call(source, args, context, info);
  }
  return property;
}
export function defaultTypeResolver(value, context, info, abstractType) {
  if (value !== null && typeof value === "object") {
    if (typeof value.__typename === "string") {
      return value.__typename;
    }
  }
  const possibleTypes = info.schema.getPossibleTypes(abstractType);
  for (const possibleType of possibleTypes) {
    if (possibleType.isTypeOf) {
      const result = possibleType.isTypeOf(value, context, info);
      if (result) {
        return possibleType;
      }
    }
  }
  return null;
}
export async function execute(args) {
  const document =
    typeof args.document === "string" ? parse(args.document) : args.document;
  const operation = getOperationAST(document, args.operationName);
  if (!operation) {
    const message = args.operationName
      ? 'Unknown operation named "' + args.operationName + '".'
      : "Must provide an operation.";
    return {
      errors: [
        formatError(
          new GraphQLError(message, {
            extensions: { code: "OPERATION_NOT_FOUND" },
          }),
        ),
      ],
    };
  }
  if (operation.operation === "subscription") {
    return subscribe({ ...args, document, operation });
  }
  const context = buildExecutionContext(args, document, operation);
  if (context.errors) {
    return { errors: context.errors.map((error) => formatError(error)) };
  }
  try {
    const data = await executeOperation(context, operation, args.rootValue);
    const result = { data };
    if (context.errorsList.length > 0) {
      result.errors = context.errorsList.map((error) => formatError(error));
    }
    if (args.extensions) {
      result.extensions = args.extensions;
    }
    return result;
  } catch (error) {
    context.errorsList.push(locatedError(error, [operation], null));
    return {
      data: null,
      errors: context.errorsList.map((item) => formatError(item)),
    };
  }
}
export function buildExecutionContext(args, document, operation) {
  const schema = args.schema;
  const fragments = collectFragments(document);
  let rootType = null;
  if (operation.operation === "query") {
    rootType = schema.getQueryType();
  } else if (operation.operation === "mutation") {
    rootType = schema.getMutationType();
  } else if (operation.operation === "subscription") {
    rootType = schema.getSubscriptionType();
  }
  if (!rootType) {
    return {
      errors: [
        new GraphQLError(
          "Schema is not configured for " + operation.operation + " operations.",
          { nodes: [operation] },
        ),
      ],
    };
  }
  const variableResult = coerceVariableValues(
    schema,
    operation,
    args.variableValues ?? {},
  );
  if (variableResult.errors) {
    return { errors: variableResult.errors };
  }
  return {
    schema,
    fragments,
    rootValue: args.rootValue,
    contextValue: args.contextValue,
    operation,
    variableValues: variableResult.coerced,
    fieldResolver: args.fieldResolver ?? defaultFieldResolver,
    typeResolver: args.typeResolver ?? defaultTypeResolver,
    errorsList: [],
    errors: null,
  };
}
async function executeOperation(context, operation, rootValue) {
  const rootType =
    operation.operation === "mutation"
      ? context.schema.getMutationType()
      : operation.operation === "subscription"
        ? context.schema.getSubscriptionType()
        : context.schema.getQueryType();
  const fields = collectFields(
    context,
    rootType,
    operation.selectionSet,
    new Map(),
    new Set(),
  );
  const path = [];
  if (operation.operation === "mutation") {
    return executeFieldsSerially(context, rootType, rootValue, path, fields);
  }
  return executeFields(context, rootType, rootValue, path, fields);
}
export function collectFields(context, runtimeType, selectionSet, fields, visitedFragments) {
  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      if (!shouldIncludeNode(context, selection)) {
        continue;
      }
      const responseKey = getResponseKey(selection);
      if (!fields.has(responseKey)) {
        fields.set(responseKey, []);
      }
      fields.get(responseKey).push(selection);
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      if (!shouldIncludeNode(context, selection)) {
        continue;
      }
      const fragmentType = selection.typeCondition
        ? lookupType(context.schema, selection.typeCondition.name.value)
        : runtimeType;
      if (!fragmentType) {
        continue;
      }
      if (!doesFragmentConditionMatch(context, fragmentType, runtimeType)) {
        continue;
      }
      collectFields(
        context,
        runtimeType,
        selection.selectionSet,
        fields,
        visitedFragments,
      );
    } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
      if (!shouldIncludeNode(context, selection)) {
        continue;
      }
      const fragmentName = selection.name.value;
      if (visitedFragments.has(fragmentName)) {
        continue;
      }
      const fragment = context.fragments.get(fragmentName);
      if (!fragment) {
        continue;
      }
      const fragmentType = lookupType(context.schema, 
        fragment.typeCondition.name.value,
      );
      if (!fragmentType) {
        continue;
      }
      if (!doesFragmentConditionMatch(context, fragmentType, runtimeType)) {
        continue;
      }
      const nextVisited = new Set([...visitedFragments, fragmentName]);
      collectFields(
        context,
        runtimeType,
        fragment.selectionSet,
        fields,
        nextVisited,
      );
    }
  }
  return fields;
}
function getResponseKey(node) {
  return node.alias ? node.alias.value : node.name.value;
}
export function shouldIncludeNode(context, node) {
  const skip = getDirectiveValues(
    GraphQLSkipDirective,
    node,
    context.variableValues,
  );
  if (skip && skip.if === true) {
    return false;
  }
  const include = getDirectiveValues(
    GraphQLIncludeDirective,
    node,
    context.variableValues,
  );
  if (include && include.if === false) {
    return false;
  }
  return true;
}
function doesFragmentConditionMatch(context, fragmentType, runtimeType) {
  if (fragmentType === runtimeType) {
    return true;
  }
  if (isAbstractType(fragmentType)) {
    return context.schema.isPossibleType(fragmentType, runtimeType);
  }
  return false;
}
async function executeFields(context, parentType, source, path, fields) {
  const results = {};
  const promises = [];
  for (const [responseKey, fieldNodes] of fields) {
    const fieldPath = [...path, responseKey];
    const promise = resolveField(
      context,
      parentType,
      source,
      fieldNodes,
      fieldPath,
    ).then((resolved) => {
      results[responseKey] = resolved;
    });
    promises.push(promise);
  }
  await Promise.all(promises);
  const ordered = {};
  for (const responseKey of fields.keys()) {
    ordered[responseKey] = results[responseKey];
  }
  return ordered;
}
async function executeFieldsSerially(context, parentType, source, path, fields) {
  const results = {};
  for (const [responseKey, fieldNodes] of fields) {
    const fieldPath = [...path, responseKey];
    results[responseKey] = await resolveField(
      context,
      parentType,
      source,
      fieldNodes,
      fieldPath,
    );
  }
  return results;
}
async function resolveField(context, parentType, source, fieldNodes, path) {
  const fieldNode = fieldNodes[0];
  const fieldName = fieldNode.name.value;
  const fieldDef = getFieldDef(context.schema, parentType, fieldName);
  if (!fieldDef) {
    return null;
  }
  const info = buildResolveInfo(context, fieldDef, fieldNodes, parentType, path);
  try {
    const args = getArgumentValues(
      fieldDef,
      fieldNode,
      context.variableValues,
    );
    const resolveFn = fieldDef.resolve ?? context.fieldResolver;
    const result = resolveFn(source, args, context.contextValue, info);
    const awaited = isPromise(result) ? await result : result;
    return await completeValue(
      context,
      fieldDef.type,
      fieldNodes,
      info,
      path,
      awaited,
    );
  } catch (error) {
    const located = locatedError(error, fieldNodes, path);
    if (fieldDef.type.kind === TypeKind.NON_NULL) {
      throw located;
    }
    context.errorsList.push(located);
    return null;
  }
}
function buildResolveInfo(context, fieldDef, fieldNodes, parentType, path) {
  return {
    fieldName: fieldNodes[0].name.value,
    fieldNodes,
    returnType: fieldDef.type,
    parentType,
    path: {
      key: path[path.length - 1],
      prev: path.length > 1 ? { key: path[path.length - 2] } : undefined,
      typename: parentType.name,
    },
    schema: context.schema,
    fragments: context.fragments,
    rootValue: context.rootValue,
    operation: context.operation,
    variableValues: context.variableValues,
  };
}
async function completeValue(context, returnType, fieldNodes, info, path, result) {
  if (returnType.kind === TypeKind.NON_NULL) {
    const completed = await completeValue(
      context,
      returnType.ofType,
      fieldNodes,
      info,
      path,
      result,
    );
    if (completed === null) {
      throw new GraphQLError(
        "Cannot return null for non-nullable field " +
          info.parentType.name +
          "." +
          info.fieldName +
          ".",
        { nodes: fieldNodes, path },
      );
    }
    return completed;
  }
  if (result === null || result === undefined) {
    return null;
  }
  if (returnType.kind === TypeKind.LIST) {
    if (!isIterable(result)) {
      throw new GraphQLError(
        "Expected Iterable, but did not find one for field " +
          info.parentType.name +
          "." +
          info.fieldName +
          ".",
        { nodes: fieldNodes, path },
      );
    }
    const items = [];
    let index = 0;
    for (const item of result) {
      const itemPath = [...path, index];
      items.push(
        completeListItem(
          context,
          returnType.ofType,
          fieldNodes,
          info,
          itemPath,
          item,
        ),
      );
      index += 1;
    }
    return Promise.all(items);
  }
  const namedType = getNamedType(returnType);
  if (isLeafType(namedType)) {
    return completeLeafValue(namedType, result, fieldNodes, path);
  }
  if (isAbstractType(namedType)) {
    return completeAbstractValue(
      context,
      namedType,
      fieldNodes,
      info,
      path,
      result,
    );
  }
  if (isObjectType(namedType)) {
    return completeObjectValue(
      context,
      namedType,
      fieldNodes,
      info,
      path,
      result,
    );
  }
  throw new GraphQLError(
    "Cannot complete value of unexpected type " + typeToString(returnType) + ".",
    { nodes: fieldNodes, path },
  );
}
async function completeListItem(context, itemType, fieldNodes, info, path, item) {
  try {
    const awaited = isPromise(item) ? await item : item;
    return await completeValue(
      context,
      itemType,
      fieldNodes,
      info,
      path,
      awaited,
    );
  } catch (error) {
    const located = locatedError(error, fieldNodes, path);
    if (itemType.kind === TypeKind.NON_NULL) {
      throw located;
    }
    context.errorsList.push(located);
    return null;
  }
}
function isIterable(value) {
  return (
    value !== null &&
    value !== undefined &&
    typeof value !== "string" &&
    typeof value[Symbol.iterator] === "function"
  );
}
function completeLeafValue(type, result, fieldNodes, path) {
  if (isEnumType(type)) {
    if (typeof result === "string" && type.values.has(result)) {
      return result;
    }
    for (const [name, enumValue] of type.values) {
      if (enumValue.value === result) {
        return name;
      }
    }
    throw new GraphQLError(
      'Enum "' +
        type.name +
        '" cannot represent value: ' +
        JSON.stringify(result) +
        ".",
      { nodes: fieldNodes, path },
    );
  }
  try {
    const serialized = type.serialize(result);
    if (serialized === undefined) {
      throw new GraphQLError(
        "Expected value of type " +
          type.name +
          " but received: " +
          JSON.stringify(result) +
          ".",
        { nodes: fieldNodes, path },
      );
    }
    return serialized;
  } catch (error) {
    throw locatedError(error, fieldNodes, path);
  }
}
async function completeAbstractValue(context, returnType, fieldNodes, info, path, result) {
  const resolveTypeFn = returnType.resolveType ?? context.typeResolver;
  let runtimeTypeName = null;
  const resolved = resolveTypeFn(
    result,
    context.contextValue,
    info,
    returnType,
  );
  const awaited = isPromise(resolved) ? await resolved : resolved;
  if (typeof awaited === "string") {
    runtimeTypeName = awaited;
  } else if (awaited && typeof awaited === "object" && awaited.name) {
    runtimeTypeName = awaited.name;
  }
  if (!runtimeTypeName) {
    throw new GraphQLError(
      "Abstract type " +
        returnType.name +
        " must resolve to an Object type at runtime for field " +
        info.parentType.name +
        "." +
        info.fieldName +
        ".",
      { nodes: fieldNodes, path },
    );
  }
  const runtimeType = lookupType(context.schema, runtimeTypeName);
  if (!runtimeType || !isObjectType(runtimeType)) {
    throw new GraphQLError(
      "Abstract type " +
        returnType.name +
        " was resolved to a type " +
        JSON.stringify(runtimeTypeName) +
        " that does not exist inside the schema.",
      { nodes: fieldNodes, path },
    );
  }
  if (!context.schema.isPossibleType(returnType, runtimeType)) {
    throw new GraphQLError(
      "Runtime Object type " +
        JSON.stringify(runtimeTypeName) +
        " is not a possible type for " +
        returnType.name +
        ".",
      { nodes: fieldNodes, path },
    );
  }
  return completeObjectValue(
    context,
    runtimeType,
    fieldNodes,
    info,
    path,
    result,
  );
}
async function completeObjectValue(context, returnType, fieldNodes, info, path, result) {
  if (returnType.isTypeOf) {
    const isTypeOf = returnType.isTypeOf(result, context.contextValue, info);
    const awaited = isPromise(isTypeOf) ? await isTypeOf : isTypeOf;
    if (!awaited) {
      throw new GraphQLError(
        "Expected value of type " +
          JSON.stringify(returnType.name) +
          " but got: " +
          JSON.stringify(result) +
          ".",
        { nodes: fieldNodes, path },
      );
    }
  }
  const subSelectionSet = mergeSelectionSets(fieldNodes);
  const fields = collectFields(
    context,
    returnType,
    subSelectionSet,
    new Map(),
    new Set(),
  );
  return executeFields(context, returnType, result, path, fields);
}
function mergeSelectionSets(fieldNodes) {
  const selections = [];
  for (const node of fieldNodes) {
    if (node.selectionSet) {
      for (const selection of node.selectionSet.selections) {
        selections.push(selection);
      }
    }
  }
  return { kind: Kind.SELECTION_SET, selections };
}
export async function subscribe(args) {
  const document =
    typeof args.document === "string" ? parse(args.document) : args.document;
  const operation = args.operation ?? getOperationAST(document, args.operationName);
  if (!operation) {
    return {
      errors: [
        formatError(new GraphQLError("Must provide an operation.")),
      ],
    };
  }
  const context = buildExecutionContext(args, document, operation);
  if (context.errors) {
    return { errors: context.errors.map((error) => formatError(error)) };
  }
  const rootType = context.schema.getSubscriptionType();
  const fields = collectFields(
    context,
    rootType,
    operation.selectionSet,
    new Map(),
    new Set(),
  );
  const entries = [...fields.entries()];
  if (entries.length !== 1) {
    return {
      errors: [
        formatError(
          new GraphQLError(
            "Subscription must select only one top level field.",
            { nodes: [operation] },
          ),
        ),
      ],
    };
  }
  const [responseKey, fieldNodes] = entries[0];
  const fieldNode = fieldNodes[0];
  const fieldDef = getFieldDef(
    context.schema,
    rootType,
    fieldNode.name.value,
  );
  if (!fieldDef) {
    return {
      errors: [
        formatError(
          new GraphQLError(
            'Cannot query field "' + fieldNode.name.value + '".',
            { nodes: [fieldNode] },
          ),
        ),
      ],
    };
  }
  const info = buildResolveInfo(context, fieldDef, fieldNodes, rootType, [
    responseKey,
  ]);
  let sourceStream;
  try {
    const argsValues = getArgumentValues(
      fieldDef,
      fieldNode,
      context.variableValues,
    );
    const subscribeFn = fieldDef.subscribe ?? fieldDef.resolve;
    if (!subscribeFn) {
      throw new GraphQLError(
        "Subscription field " +
          fieldNode.name.value +
          " must define a subscribe function.",
        { nodes: [fieldNode] },
      );
    }
    const result = subscribeFn(
      args.rootValue,
      argsValues,
      context.contextValue,
      info,
    );
    sourceStream = isPromise(result) ? await result : result;
  } catch (error) {
    return { errors: [formatError(locatedError(error, fieldNodes, [responseKey]))] };
  }
  if (!isAsyncIterable(sourceStream) && !isIterable(sourceStream)) {
    return {
      errors: [
        formatError(
          new GraphQLError(
            "Subscription field must return an Async Iterable.",
            { nodes: fieldNodes },
          ),
        ),
      ],
    };
  }
  const iterator = toAsyncIterator(sourceStream);
  async function* generator() {
    try {
      for (;;) {
        const next = await iterator.next();
        if (next.done) {
          break;
        }
        const eventContext = {
          ...context,
          errorsList: [],
        };
        try {
          const payload = await executeSubscriptionEvent(
            eventContext,
            rootType,
            fields,
            next.value,
          );
          const result = { data: payload };
          if (eventContext.errorsList.length > 0) {
            result.errors = eventContext.errorsList.map((error) =>
              formatError(error),
            );
          }
          yield result;
        } catch (error) {
          yield {
            data: null,
            errors: [formatError(locatedError(error, fieldNodes, [responseKey]))],
          };
        }
      }
    } finally {
      if (iterator.return) {
        await iterator.return();
      }
    }
  }
  return generator();
}
async function executeSubscriptionEvent(context, rootType, fields, eventValue) {
  const results = {};
  for (const [responseKey, fieldNodes] of fields) {
    const fieldNode = fieldNodes[0];
    const fieldDef = getFieldDef(
      context.schema,
      rootType,
      fieldNode.name.value,
    );
    const info = buildResolveInfo(context, fieldDef, fieldNodes, rootType, [
      responseKey,
    ]);
    let resolved = eventValue;
    if (
      eventValue !== null &&
      typeof eventValue === "object" &&
      Object.hasOwn(eventValue, fieldNode.name.value) &&
      !fieldDef.resolve
    ) {
      resolved = eventValue[fieldNode.name.value];
    } else if (fieldDef.resolve) {
      const argsValues = getArgumentValues(
        fieldDef,
        fieldNode,
        context.variableValues,
      );
      const result = fieldDef.resolve(
        eventValue,
        argsValues,
        context.contextValue,
        info,
      );
      resolved = isPromise(result) ? await result : result;
    }
    try {
      results[responseKey] = await completeValue(
        context,
        fieldDef.type,
        fieldNodes,
        info,
        [responseKey],
        resolved,
      );
    } catch (error) {
      const located = locatedError(error, fieldNodes, [responseKey]);
      if (fieldDef.type.kind === TypeKind.NON_NULL) {
        throw located;
      }
      context.errorsList.push(located);
      results[responseKey] = null;
    }
  }
  return results;
}
export function toAsyncIterator(iterable) {
  if (isAsyncIterable(iterable)) {
    return iterable[Symbol.asyncIterator]();
  }
  const iterator = iterable[Symbol.iterator]();
  return {
    async next() {
      return iterator.next();
    },
    async return() {
      if (iterator.return) {
        iterator.return();
      }
      return { done: true, value: undefined };
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  };
}
export async function graphql(args) {
  let document;
  try {
    document =
      typeof args.source === "string" ? parse(args.source) : args.document;
  } catch (error) {
    return { errors: [formatError(error)] };
  }
  if (args.validate !== false) {
    const validationErrors = validate(args.schema, document, args.validationOptions);
    if (validationErrors.length > 0) {
      return {
        errors: validationErrors.map((error) => formatError(error)),
      };
    }
  }
  const operation = getOperationAST(document, args.operationName);
  if (operation && operation.operation === "subscription") {
    return subscribe({
      schema: args.schema,
      document,
      rootValue: args.rootValue,
      contextValue: args.contextValue,
      variableValues: args.variableValues,
      operationName: args.operationName,
      fieldResolver: args.fieldResolver,
      typeResolver: args.typeResolver,
    });
  }
  return execute({
    schema: args.schema,
    document,
    rootValue: args.rootValue,
    contextValue: args.contextValue,
    variableValues: args.variableValues,
    operationName: args.operationName,
    fieldResolver: args.fieldResolver,
    typeResolver: args.typeResolver,
  });
}
export function collectReferencedTypes(schema, document) {
  const types = new Set();
  for (const definition of document.definitions) {
    if (definition.typeCondition) {
      const type = schema.getType(definition.typeCondition.name.value);
      if (type) {
        types.add(type);
      }
    }
  }
  return [...types];
}
export { isCompositeType };
