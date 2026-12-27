import { GraphQLError, didYouMean, suggestionList } from "./errors.mjs";
import { Kind, collectFragments } from "./parser.mjs";
import {
  TypeKind,
  doTypesOverlap,
  getNamedType,
  isAbstractType,
  isCompositeType,
  isInputType,
  isInterfaceType,
  isLeafType,
  isObjectType,
  isRequiredArgument,
  isSubType,
  typeToString,
} from "./types.mjs";
import {
  isValidLiteralValue,
  printTypeNode,
  printValueNode,
  typeFromAST,
} from "./values.mjs";
import { getMetaFieldDef, lookupType } from "./introspection.mjs";
const EXECUTABLE_DEFINITIONS = new Set([
  Kind.OPERATION_DEFINITION,
  Kind.FRAGMENT_DEFINITION,
]);
export function validate(schema, document, options = {}) {
  const errors = [];
  const fragments = collectFragments(document);
  const operations = [];
  for (const definition of document.definitions) {
    if (definition.kind === Kind.OPERATION_DEFINITION) {
      operations.push(definition);
    }
  }
  checkExecutableDefinitions(document, errors);
  checkUniqueOperationNames(operations, errors);
  checkLoneAnonymousOperation(operations, errors);
  checkUniqueFragmentNames(document, errors);
  checkKnownTypeNames(schema, document, errors);
  checkFragmentsOnCompositeTypes(schema, document, errors);
  checkVariablesAreInputTypes(schema, operations, errors);
  checkUniqueVariableNames(operations, errors);
  const fragmentSpreadsUsed = new Set();
  for (const operation of operations) {
    const rootType = getRootType(schema, operation);
    if (!rootType) {
      errors.push(
        new GraphQLError(
          "Schema is not configured for " + operation.operation + " operations.",
          { nodes: [operation] },
        ),
      );
      continue;
    }
    const variableDefinitions = new Map();
    for (const varDef of operation.variableDefinitions ?? []) {
      variableDefinitions.set(varDef.variable.name.value, varDef);
    }
    const usedVariables = new Map();
    const ctx = {
      schema,
      fragments,
      errors,
      operation,
      variableDefinitions,
      usedVariables,
      fragmentSpreadsUsed,
      visitedFragments: new Set(),
    };
    validateSelectionSet(ctx, rootType, operation.selectionSet, []);
    validateDirectivesOnNode(
      ctx,
      operation,
      operation.operation.toUpperCase(),
      rootType,
    );
    for (const varDef of operation.variableDefinitions ?? []) {
      validateDirectivesOnNode(ctx, varDef, "VARIABLE_DEFINITION", rootType);
      if (varDef.defaultValue !== undefined) {
        const varType = typeFromAST(schema, varDef.type);
        if (varType) {
          for (const error of isValidLiteralValue(varType, varDef.defaultValue)) {
            errors.push(error);
          }
        }
      }
    }
    checkNoUndefinedVariables(ctx);
    checkNoUnusedVariables(ctx);
    checkVariableUsageTypes(ctx);
    if (operation.operation === "subscription") {
      checkSingleRootField(ctx, operation);
    }
  }
  for (const fragment of fragments.values()) {
    if (!fragmentSpreadsUsed.has(fragment.name.value)) {
      const typeCondition = fragment.typeCondition.name.value;
      const parentType = lookupType(schema, typeCondition);
      if (parentType && isCompositeType(parentType)) {
        const ctx = {
          schema,
          fragments,
          errors,
          operation: null,
          variableDefinitions: new Map(),
          usedVariables: new Map(),
          fragmentSpreadsUsed,
          visitedFragments: new Set([fragment.name.value]),
          inFragmentOnly: true,
        };
        validateSelectionSet(ctx, parentType, fragment.selectionSet, []);
      }
      if (options.noUnusedFragments !== false) {
        errors.push(
          new GraphQLError(
            'Fragment "' + fragment.name.value + '" is never used.',
            { nodes: [fragment] },
          ),
        );
      }
    }
  }
  checkFragmentCycles(fragments, errors);
  checkOverlappingFields(schema, document, fragments, operations, errors);
  return errors;
}
function getRootType(schema, operation) {
  if (operation.operation === "query") {
    return schema.getQueryType();
  }
  if (operation.operation === "mutation") {
    return schema.getMutationType();
  }
  if (operation.operation === "subscription") {
    return schema.getSubscriptionType();
  }
  return null;
}
function checkExecutableDefinitions(document, errors) {
  for (const definition of document.definitions) {
    if (!EXECUTABLE_DEFINITIONS.has(definition.kind)) {
      errors.push(
        new GraphQLError(
          "The " +
            definition.kind +
            " definition is not executable.",
          { nodes: [definition] },
        ),
      );
    }
  }
}
function checkUniqueOperationNames(operations, errors) {
  const seen = new Map();
  for (const operation of operations) {
    if (!operation.name) {
      continue;
    }
    const name = operation.name.value;
    if (seen.has(name)) {
      errors.push(
        new GraphQLError(
          'There can be only one operation named "' + name + '".',
          { nodes: [seen.get(name), operation] },
        ),
      );
    } else {
      seen.set(name, operation);
    }
  }
}
function checkLoneAnonymousOperation(operations, errors) {
  if (operations.length <= 1) {
    return;
  }
  for (const operation of operations) {
    if (!operation.name) {
      errors.push(
        new GraphQLError(
          "This anonymous operation must be the only defined operation.",
          { nodes: [operation] },
        ),
      );
    }
  }
}
function checkUniqueFragmentNames(document, errors) {
  const seen = new Map();
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.FRAGMENT_DEFINITION) {
      continue;
    }
    const name = definition.name.value;
    if (seen.has(name)) {
      errors.push(
        new GraphQLError(
          'There can be only one fragment named "' + name + '".',
          { nodes: [seen.get(name), definition] },
        ),
      );
    } else {
      seen.set(name, definition);
    }
  }
}
function checkKnownTypeNames(schema, document, errors) {
  const known = new Set(schema.getTypeMap().keys());
  known.add("__Schema");
  known.add("__Type");
  known.add("__Field");
  known.add("__InputValue");
  known.add("__EnumValue");
  known.add("__Directive");
  known.add("__TypeKind");
  known.add("__DirectiveLocation");
  function checkNamed(node) {
    const name = node.name.value;
    if (!known.has(name)) {
      const suggestions = suggestionList(name, [...known]);
      errors.push(
        new GraphQLError(
          'Unknown type "' + name + '".' + didYouMean(suggestions),
          { nodes: [node] },
        ),
      );
    }
  }
  function checkTypeNode(node) {
    if (node.kind === Kind.NAMED_TYPE) {
      checkNamed(node);
    } else {
      checkTypeNode(node.type);
    }
  }
  for (const definition of document.definitions) {
    if (definition.kind === Kind.OPERATION_DEFINITION) {
      for (const varDef of definition.variableDefinitions ?? []) {
        checkTypeNode(varDef.type);
      }
    }
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      checkNamed(definition.typeCondition);
    }
    walkSelections(definition.selectionSet, (selection) => {
      if (selection.kind === Kind.INLINE_FRAGMENT && selection.typeCondition) {
        checkNamed(selection.typeCondition);
      }
    });
  }
}
function walkSelections(selectionSet, fn) {
  if (!selectionSet) {
    return;
  }
  for (const selection of selectionSet.selections) {
    fn(selection);
    if (selection.selectionSet) {
      walkSelections(selection.selectionSet, fn);
    }
  }
}
function checkFragmentsOnCompositeTypes(schema, document, errors) {
  for (const definition of document.definitions) {
    if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      const type = lookupType(schema, definition.typeCondition.name.value);
      if (type && !isCompositeType(type)) {
        errors.push(
          new GraphQLError(
            'Fragment "' +
              definition.name.value +
              '" cannot condition on non composite type "' +
              type.name +
              '".',
            { nodes: [definition.typeCondition] },
          ),
        );
      }
    }
    walkSelections(definition.selectionSet, (selection) => {
      if (selection.kind === Kind.INLINE_FRAGMENT && selection.typeCondition) {
        const type = lookupType(schema, selection.typeCondition.name.value);
        if (type && !isCompositeType(type)) {
          errors.push(
            new GraphQLError(
              'Fragment cannot condition on non composite type "' +
                type.name +
                '".',
              { nodes: [selection.typeCondition] },
            ),
          );
        }
      }
    });
  }
}
function checkVariablesAreInputTypes(schema, operations, errors) {
  for (const operation of operations) {
    for (const varDef of operation.variableDefinitions ?? []) {
      const type = typeFromAST(schema, varDef.type);
      if (type && !isInputType(type)) {
        errors.push(
          new GraphQLError(
            'Variable "$' +
              varDef.variable.name.value +
              '" cannot be non-input type "' +
              printTypeNode(varDef.type) +
              '".',
            { nodes: [varDef] },
          ),
        );
      }
    }
  }
}
function checkUniqueVariableNames(operations, errors) {
  for (const operation of operations) {
    const seen = new Map();
    for (const varDef of operation.variableDefinitions ?? []) {
      const name = varDef.variable.name.value;
      if (seen.has(name)) {
        errors.push(
          new GraphQLError(
            'There can be only one variable named "$' + name + '".',
            { nodes: [seen.get(name), varDef] },
          ),
        );
      } else {
        seen.set(name, varDef);
      }
    }
  }
}
function validateSelectionSet(ctx, parentType, selectionSet, path) {
  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      validateField(ctx, parentType, selection, path);
    } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
      validateFragmentSpread(ctx, parentType, selection, path);
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      validateInlineFragment(ctx, parentType, selection, path);
    }
  }
}
function validateField(ctx, parentType, node, path) {
  const fieldName = node.name.value;
  validateDirectivesOnNode(ctx, node, "FIELD", parentType);
  recordVariablesInArguments(ctx, node.arguments, null);
  recordVariablesInDirectives(ctx, node.directives);
  const fieldDef = getFieldDef(ctx.schema, parentType, fieldName);
  if (!fieldDef) {
    const suggestions = suggestionList(fieldName, fieldNamesOf(parentType));
    ctx.errors.push(
      new GraphQLError(
        'Cannot query field "' +
          fieldName +
          '" on type "' +
          parentType.name +
          '".' +
          didYouMean(suggestions),
        { nodes: [node] },
      ),
    );
    if (node.selectionSet) {
      validateSelectionSet(ctx, parentType, node.selectionSet, [
        ...path,
        fieldName,
      ]);
    }
    return;
  }
  validateArguments(ctx, fieldDef, node, parentType.name + "." + fieldName);
  const namedType = getNamedType(fieldDef.type);
  if (isLeafType(namedType)) {
    if (node.selectionSet) {
      ctx.errors.push(
        new GraphQLError(
          'Field "' +
            fieldName +
            '" must not have a selection since type "' +
            typeToString(fieldDef.type) +
            '" has no subfields.',
          { nodes: [node.selectionSet] },
        ),
      );
    }
    return;
  }
  if (isCompositeType(namedType)) {
    if (!node.selectionSet) {
      ctx.errors.push(
        new GraphQLError(
          'Field "' +
            fieldName +
            '" of type "' +
            typeToString(fieldDef.type) +
            '" must have a selection of subfields. Did you mean "' +
            fieldName +
            ' { ... }"?',
          { nodes: [node] },
        ),
      );
      return;
    }
    validateSelectionSet(ctx, namedType, node.selectionSet, [
      ...path,
      node.alias ? node.alias.value : fieldName,
    ]);
    return;
  }
  ctx.errors.push(
    new GraphQLError(
      'Field "' + fieldName + '" has invalid type "' + namedType.name + '".',
      { nodes: [node] },
    ),
  );
}
function fieldNamesOf(parentType) {
  if (isObjectType(parentType) || isInterfaceType(parentType)) {
    return [...parentType.getFields().keys(), "__typename"];
  }
  return ["__typename"];
}
export function getFieldDef(schema, parentType, fieldName) {
  const meta = getMetaFieldDef(schema, parentType, fieldName);
  if (meta) {
    return meta;
  }
  if (isObjectType(parentType) || isInterfaceType(parentType)) {
    return parentType.getFields().get(fieldName) ?? null;
  }
  return null;
}
function validateFragmentSpread(ctx, parentType, node, path) {
  validateDirectivesOnNode(ctx, node, "FRAGMENT_SPREAD", parentType);
  recordVariablesInDirectives(ctx, node.directives);
  const fragmentName = node.name.value;
  ctx.fragmentSpreadsUsed.add(fragmentName);
  const fragment = ctx.fragments.get(fragmentName);
  if (!fragment) {
    const suggestions = suggestionList(
      fragmentName,
      [...ctx.fragments.keys()],
    );
    ctx.errors.push(
      new GraphQLError(
        'Unknown fragment "' + fragmentName + '".' + didYouMean(suggestions),
        { nodes: [node] },
      ),
    );
    return;
  }
  const fragmentType = lookupType(ctx.schema, fragment.typeCondition.name.value);
  if (!fragmentType || !isCompositeType(fragmentType)) {
    return;
  }
  if (!doTypesOverlap(ctx.schema, parentType, fragmentType)) {
    ctx.errors.push(
      new GraphQLError(
        'Fragment "' +
          fragmentName +
          '" cannot be spread here as objects of type "' +
          parentType.name +
          '" can never be of type "' +
          fragmentType.name +
          '".',
        { nodes: [node, fragment] },
      ),
    );
    return;
  }
  if (ctx.visitedFragments.has(fragmentName)) {
    return;
  }
  const childCtx = {
    ...ctx,
    visitedFragments: new Set([...ctx.visitedFragments, fragmentName]),
  };
  validateDirectivesOnNode(childCtx, fragment, "FRAGMENT_DEFINITION", fragmentType);
  validateSelectionSet(childCtx, fragmentType, fragment.selectionSet, path);
  for (const [name, usages] of childCtx.usedVariables) {
    if (!ctx.usedVariables.has(name)) {
      ctx.usedVariables.set(name, []);
    }
    ctx.usedVariables.get(name).push(...usages);
  }
}
function validateInlineFragment(ctx, parentType, node, path) {
  validateDirectivesOnNode(ctx, node, "INLINE_FRAGMENT", parentType);
  recordVariablesInDirectives(ctx, node.directives);
  let fragmentType = parentType;
  if (node.typeCondition) {
    fragmentType = lookupType(ctx.schema, node.typeCondition.name.value);
    if (!fragmentType || !isCompositeType(fragmentType)) {
      return;
    }
    if (!doTypesOverlap(ctx.schema, parentType, fragmentType)) {
      ctx.errors.push(
        new GraphQLError(
          'Fragment cannot be spread here as objects of type "' +
            parentType.name +
            '" can never be of type "' +
            fragmentType.name +
            '".',
          { nodes: [node] },
        ),
      );
      return;
    }
  }
  validateSelectionSet(ctx, fragmentType, node.selectionSet, path);
}
function validateArguments(ctx, definition, node, ownerLabel) {
  const argNodes = new Map();
  for (const argNode of node.arguments ?? []) {
    const argName = argNode.name.value;
    if (argNodes.has(argName)) {
      ctx.errors.push(
        new GraphQLError(
          'There can be only one argument named "' + argName + '".',
          { nodes: [argNodes.get(argName), argNode] },
        ),
      );
    }
    argNodes.set(argName, argNode);
    const argDef = definition.args.get(argName);
    if (!argDef) {
      const suggestions = suggestionList(argName, [
        ...definition.args.keys(),
      ]);
      ctx.errors.push(
        new GraphQLError(
          'Unknown argument "' +
            argName +
            '" on field "' +
            ownerLabel +
            '".' +
            didYouMean(suggestions),
          { nodes: [argNode] },
        ),
      );
      continue;
    }
    for (const error of isValidLiteralValue(argDef.type, argNode.value)) {
      ctx.errors.push(
        new GraphQLError(
          'Argument "' +
            ownerLabel +
            "(" +
            argName +
            ':)" has invalid value ' +
            printValueNode(argNode.value) +
            "; " +
            error.message,
          { nodes: error.nodes ?? [argNode.value] },
        ),
      );
    }
    recordVariableUsages(ctx, argNode.value, argDef.type);
  }
  for (const [argName, argDef] of definition.args) {
    if (!argNodes.has(argName) && isRequiredArgument(argDef)) {
      ctx.errors.push(
        new GraphQLError(
          'Field "' +
            ownerLabel +
            '" argument "' +
            argName +
            '" of type "' +
            typeToString(argDef.type) +
            '" is required, but it was not provided.',
          { nodes: [node] },
        ),
      );
    }
  }
}
function validateDirectivesOnNode(ctx, node, location, parentType) {
  const seen = new Map();
  for (const directiveNode of node.directives ?? []) {
    const directiveName = directiveNode.name.value;
    const directiveDef = ctx.schema.getDirective(directiveName);
    if (!directiveDef) {
      const suggestions = suggestionList(directiveName, [
        ...ctx.schema.directives.keys(),
      ]);
      ctx.errors.push(
        new GraphQLError(
          'Unknown directive "@' +
            directiveName +
            '".' +
            didYouMean(suggestions),
          { nodes: [directiveNode] },
        ),
      );
      continue;
    }
    if (!directiveDef.locations.includes(location)) {
      ctx.errors.push(
        new GraphQLError(
          'Directive "@' +
            directiveName +
            '" may not be used on ' +
            location +
            ".",
          { nodes: [directiveNode] },
        ),
      );
    }
    if (!directiveDef.isRepeatable) {
      if (seen.has(directiveName)) {
        ctx.errors.push(
          new GraphQLError(
            'The directive "@' +
              directiveName +
              '" can only be used once at this location.',
            { nodes: [seen.get(directiveName), directiveNode] },
          ),
        );
      }
      seen.set(directiveName, directiveNode);
    }
    validateArguments(
      ctx,
      directiveDef,
      directiveNode,
      "@" + directiveName,
    );
  }
}
function recordVariablesInArguments(ctx, args, _ignored) {
  for (const arg of args ?? []) {
    recordVariableUsages(ctx, arg.value, null);
  }
}
function recordVariablesInDirectives(ctx, directives) {
  for (const directive of directives ?? []) {
    for (const arg of directive.arguments ?? []) {
      recordVariableUsages(ctx, arg.value, null);
    }
  }
}
function recordVariableUsages(ctx, valueNode, expectedType) {
  if (!valueNode) {
    return;
  }
  if (valueNode.kind === Kind.VARIABLE) {
    const name = valueNode.name.value;
    if (!ctx.usedVariables.has(name)) {
      ctx.usedVariables.set(name, []);
    }
    const usages = ctx.usedVariables.get(name);
    const already = usages.some((usage) => usage.node === valueNode);
    if (!already) {
      usages.push({ node: valueNode, type: expectedType });
    } else if (expectedType) {
      const existing = usages.find((usage) => usage.node === valueNode);
      if (!existing.type) {
        existing.type = expectedType;
      }
    }
    return;
  }
  if (valueNode.kind === Kind.LIST) {
    const innerType =
      expectedType && expectedType.kind === TypeKind.LIST
        ? expectedType.ofType
        : expectedType && expectedType.kind === TypeKind.NON_NULL
          ? expectedType.ofType
          : expectedType;
    for (const item of valueNode.values) {
      recordVariableUsages(ctx, item, innerType);
    }
    return;
  }
  if (valueNode.kind === Kind.OBJECT) {
    const named = expectedType ? getNamedType(expectedType) : null;
    for (const field of valueNode.fields) {
      let fieldType = null;
      if (named && named.getFields) {
        const fieldDef = named.getFields().get(field.name.value);
        if (fieldDef) {
          fieldType = fieldDef.type;
        }
      }
      recordVariableUsages(ctx, field.value, fieldType);
    }
  }
}
function checkNoUndefinedVariables(ctx) {
  for (const [name, usages] of ctx.usedVariables) {
    if (!ctx.variableDefinitions.has(name)) {
      const operationName = ctx.operation.name
        ? ' in operation "' + ctx.operation.name.value + '"'
        : "";
      ctx.errors.push(
        new GraphQLError(
          'Variable "$' + name + '" is not defined' + operationName + ".",
          { nodes: usages.map((usage) => usage.node) },
        ),
      );
    }
  }
}
function checkNoUnusedVariables(ctx) {
  for (const [name, varDef] of ctx.variableDefinitions) {
    if (!ctx.usedVariables.has(name)) {
      const operationName = ctx.operation.name
        ? ' in operation "' + ctx.operation.name.value + '"'
        : "";
      ctx.errors.push(
        new GraphQLError(
          'Variable "$' + name + '" is never used' + operationName + ".",
          { nodes: [varDef] },
        ),
      );
    }
  }
}
function checkVariableUsageTypes(ctx) {
  for (const [name, usages] of ctx.usedVariables) {
    const varDef = ctx.variableDefinitions.get(name);
    if (!varDef) {
      continue;
    }
    const varType = typeFromAST(ctx.schema, varDef.type);
    if (!varType) {
      continue;
    }
    for (const usage of usages) {
      if (!usage.type) {
        continue;
      }
      const hasDefault =
        varDef.defaultValue !== undefined &&
        varDef.defaultValue.kind !== Kind.NULL;
      if (!isTypeSubTypeOf(ctx.schema, varType, usage.type, hasDefault)) {
        const operationName = ctx.operation.name
          ? ' in operation "' + ctx.operation.name.value + '"'
          : "";
        ctx.errors.push(
          new GraphQLError(
            'Variable "$' +
              name +
              '" of type "' +
              typeToString(varType) +
              '" used in position expecting type "' +
              typeToString(usage.type) +
              '"' +
              operationName +
              ".",
            { nodes: [varDef, usage.node] },
          ),
        );
      }
    }
  }
}
export function isTypeSubTypeOf(schema, maybeSubType, superType, hasDefault = false) {
  if (superType.kind === TypeKind.NON_NULL) {
    if (maybeSubType.kind === TypeKind.NON_NULL) {
      return isTypeSubTypeOf(
        schema,
        maybeSubType.ofType,
        superType.ofType,
        false,
      );
    }
    if (hasDefault) {
      return isTypeSubTypeOf(schema, maybeSubType, superType.ofType, false);
    }
    return false;
  }
  if (maybeSubType.kind === TypeKind.NON_NULL) {
    return isTypeSubTypeOf(schema, maybeSubType.ofType, superType, false);
  }
  if (superType.kind === TypeKind.LIST) {
    if (maybeSubType.kind !== TypeKind.LIST) {
      return false;
    }
    return isTypeSubTypeOf(
      schema,
      maybeSubType.ofType,
      superType.ofType,
      false,
    );
  }
  if (maybeSubType.kind === TypeKind.LIST) {
    return false;
  }
  if (isAbstractType(superType)) {
    return isSubType(schema, superType, maybeSubType);
  }
  return maybeSubType.name === superType.name;
}
function checkSingleRootField(ctx, operation) {
  const rootFields = collectRootFieldNames(ctx, operation.selectionSet);
  if (rootFields.length !== 1) {
    ctx.errors.push(
      new GraphQLError(
        'Subscription "' +
          (operation.name ? operation.name.value : "anonymous") +
          '" must select only one top level field.',
        { nodes: [operation] },
      ),
    );
  }
  for (const selection of operation.selectionSet.selections) {
    if (selection.kind === Kind.FIELD && selection.name.value.startsWith("__")) {
      ctx.errors.push(
        new GraphQLError(
          'Subscription "' +
            (operation.name ? operation.name.value : "anonymous") +
            '" must not select an introspection top level field.',
          { nodes: [selection] },
        ),
      );
    }
  }
}
function collectRootFieldNames(ctx, selectionSet, visited = new Set()) {
  const names = [];
  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      const responseKey = selection.alias
        ? selection.alias.value
        : selection.name.value;
      if (!names.includes(responseKey)) {
        names.push(responseKey);
      }
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      for (const name of collectRootFieldNames(
        ctx,
        selection.selectionSet,
        visited,
      )) {
        if (!names.includes(name)) {
          names.push(name);
        }
      }
    } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
      if (visited.has(selection.name.value)) {
        continue;
      }
      visited.add(selection.name.value);
      const fragment = ctx.fragments.get(selection.name.value);
      if (fragment) {
        for (const name of collectRootFieldNames(
          ctx,
          fragment.selectionSet,
          visited,
        )) {
          if (!names.includes(name)) {
            names.push(name);
          }
        }
      }
    }
  }
  return names;
}
function checkFragmentCycles(fragments, errors) {
  const visited = new Set();
  const stack = [];
  function visit(fragmentName) {
    if (visited.has(fragmentName)) {
      return;
    }
    const index = stack.indexOf(fragmentName);
    if (index !== -1) {
      const cycle = stack.slice(index);
      const nodes = cycle
        .map((name) => fragments.get(name))
        .filter(Boolean);
      errors.push(
        new GraphQLError(
          "Cannot spread fragment " +
            JSON.stringify(cycle[0]) +
            " within itself" +
            (cycle.length > 1
              ? " via " + cycle.slice(1).map((n) => JSON.stringify(n)).join(", ")
              : "") +
            ".",
          { nodes },
        ),
      );
      return;
    }
    const fragment = fragments.get(fragmentName);
    if (!fragment) {
      return;
    }
    stack.push(fragmentName);
    walkSelections(fragment.selectionSet, (selection) => {
      if (selection.kind === Kind.FRAGMENT_SPREAD) {
        visit(selection.name.value);
      }
    });
    stack.pop();
    visited.add(fragmentName);
  }
  for (const name of fragments.keys()) {
    visit(name);
  }
}
function checkOverlappingFields(schema, document, fragments, operations, errors) {
  for (const operation of operations) {
    const rootType = getRootType(schema, operation);
    if (!rootType) {
      continue;
    }
    const grouped = new Map();
    collectFieldsForOverlap(
      schema,
      fragments,
      rootType,
      operation.selectionSet,
      grouped,
      new Set(),
    );
    for (const [responseKey, fields] of grouped) {
      for (let i = 0; i < fields.length; i++) {
        for (let j = i + 1; j < fields.length; j++) {
          const a = fields[i];
          const b = fields[j];
          if (a.node.name.value !== b.node.name.value) {
            errors.push(
              new GraphQLError(
                'Fields "' +
                  responseKey +
                  '" conflict because "' +
                  a.node.name.value +
                  '" and "' +
                  b.node.name.value +
                  '" are different fields. Use different aliases on the fields to fetch both if this was intentional.',
                { nodes: [a.node, b.node] },
              ),
            );
          } else if (!argumentsEqual(a.node, b.node)) {
            errors.push(
              new GraphQLError(
                'Fields "' +
                  responseKey +
                  '" conflict because they have differing arguments. Use different aliases on the fields to fetch both if this was intentional.',
                { nodes: [a.node, b.node] },
              ),
            );
          }
        }
      }
    }
  }
}
function collectFieldsForOverlap(schema, fragments, parentType, selectionSet, grouped, visited) {
  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      const responseKey = selection.alias
        ? selection.alias.value
        : selection.name.value;
      if (!grouped.has(responseKey)) {
        grouped.set(responseKey, []);
      }
      grouped.get(responseKey).push({ node: selection, parentType });
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      const fragmentType = selection.typeCondition
        ? lookupType(schema, selection.typeCondition.name.value)
        : parentType;
      if (fragmentType && isCompositeType(fragmentType)) {
        collectFieldsForOverlap(
          schema,
          fragments,
          fragmentType,
          selection.selectionSet,
          grouped,
          visited,
        );
      }
    } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
      if (visited.has(selection.name.value)) {
        continue;
      }
      const fragment = fragments.get(selection.name.value);
      if (!fragment) {
        continue;
      }
      const fragmentType = lookupType(schema, 
        fragment.typeCondition.name.value,
      );
      if (!fragmentType || !isCompositeType(fragmentType)) {
        continue;
      }
      const nextVisited = new Set([...visited, selection.name.value]);
      collectFieldsForOverlap(
        schema,
        fragments,
        fragmentType,
        fragment.selectionSet,
        grouped,
        nextVisited,
      );
    }
  }
}
function argumentsEqual(a, b) {
  const aArgs = a.arguments ?? [];
  const bArgs = b.arguments ?? [];
  if (aArgs.length !== bArgs.length) {
    return false;
  }
  const bMap = new Map(bArgs.map((arg) => [arg.name.value, arg.value]));
  for (const arg of aArgs) {
    const other = bMap.get(arg.name.value);
    if (!other || !valuesEqual(arg.value, other)) {
      return false;
    }
  }
  return true;
}
function valuesEqual(a, b) {
  if (a.kind !== b.kind) {
    return false;
  }
  if (a.kind === Kind.LIST) {
    if (a.values.length !== b.values.length) {
      return false;
    }
    return a.values.every((value, index) => valuesEqual(value, b.values[index]));
  }
  if (a.kind === Kind.OBJECT) {
    if (a.fields.length !== b.fields.length) {
      return false;
    }
    const bMap = new Map(b.fields.map((field) => [field.name.value, field.value]));
    return a.fields.every((field) => {
      const other = bMap.get(field.name.value);
      return other && valuesEqual(field.value, other);
    });
  }
  if (a.kind === Kind.VARIABLE) {
    return a.name.value === b.name.value;
  }
  return a.value === b.value;
}
export function assertValid(schema, document) {
  const errors = validate(schema, document);
  if (errors.length > 0) {
    throw errors[0];
  }
  return document;
}
