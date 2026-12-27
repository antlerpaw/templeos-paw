import { GraphQLError, inspectValue } from "./errors.mjs";
import { Kind } from "./parser.mjs";
import {
  TypeKind,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isLeafType,
  isRequiredArgument,
  typeToString,
} from "./types.mjs";
export function valueFromAST(node, type, variableValues = null) {
  if (!node) {
    return undefined;
  }
  if (type.kind === TypeKind.NON_NULL) {
    const inner = valueFromAST(node, type.ofType, variableValues);
    if (inner === null || inner === undefined) {
      return undefined;
    }
    return inner;
  }
  if (node.kind === Kind.NULL) {
    return null;
  }
  if (node.kind === Kind.VARIABLE) {
    const name = node.name.value;
    if (!variableValues || !Object.hasOwn(variableValues, name)) {
      return undefined;
    }
    const value = variableValues[name];
    if (value === undefined) {
      return undefined;
    }
    return value;
  }
  if (type.kind === TypeKind.LIST) {
    if (node.kind === Kind.LIST) {
      const out = [];
      for (const item of node.values) {
        const coerced = valueFromAST(item, type.ofType, variableValues);
        if (coerced === undefined) {
          return undefined;
        }
        out.push(coerced);
      }
      return out;
    }
    const single = valueFromAST(node, type.ofType, variableValues);
    if (single === undefined) {
      return undefined;
    }
    return [single];
  }
  if (isInputObjectType(type)) {
    if (node.kind !== Kind.OBJECT) {
      return undefined;
    }
    const fields = type.getFields();
    const out = {};
    const seen = new Set();
    for (const fieldNode of node.fields) {
      const fieldName = fieldNode.name.value;
      seen.add(fieldName);
      const fieldDef = fields.get(fieldName);
      if (!fieldDef) {
        continue;
      }
      const fieldValue = valueFromAST(
        fieldNode.value,
        fieldDef.type,
        variableValues,
      );
      if (fieldValue === undefined) {
        if (fieldNode.value.kind === Kind.VARIABLE) {
          continue;
        }
        return undefined;
      }
      out[fieldName] = fieldValue;
    }
    for (const [fieldName, fieldDef] of fields) {
      if (!seen.has(fieldName)) {
        if (fieldDef.defaultValue !== undefined) {
          out[fieldName] = fieldDef.defaultValue;
        } else if (fieldDef.type.kind === TypeKind.NON_NULL) {
          return undefined;
        }
      }
    }
    return out;
  }
  if (isEnumType(type)) {
    if (node.kind !== Kind.ENUM) {
      return undefined;
    }
    const enumValue = type.values.get(node.value);
    if (!enumValue) {
      return undefined;
    }
    return enumValue.value;
  }
  if (isLeafType(type)) {
    try {
      const parsed = type.parseLiteral(node, variableValues ?? {});
      if (parsed === undefined) {
        return undefined;
      }
      return parsed;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
export function coerceInputValue(inputValue, type, onError) {
  const errors = [];
  const report =
    onError ??
    ((path, invalidValue, error) => {
      errors.push({ path, invalidValue, error });
    });
  const result = coerceInputValueImpl(inputValue, type, [], report);
  if (onError) {
    return result;
  }
  if (errors.length > 0) {
    return { errors, value: undefined };
  }
  return { errors, value: result };
}
function coerceInputValueImpl(inputValue, type, path, onError) {
  if (type.kind === TypeKind.NON_NULL) {
    if (inputValue === null || inputValue === undefined) {
      onError(
        path,
        inputValue,
        new GraphQLError(
          "Expected value of type " +
            typeToString(type) +
            " not to be null.",
        ),
      );
      return undefined;
    }
    return coerceInputValueImpl(inputValue, type.ofType, path, onError);
  }
  if (inputValue === null || inputValue === undefined) {
    return null;
  }
  if (type.kind === TypeKind.LIST) {
    if (Array.isArray(inputValue)) {
      const out = [];
      let hasError = false;
      for (let i = 0; i < inputValue.length; i++) {
        const item = coerceInputValueImpl(
          inputValue[i],
          type.ofType,
          [...path, i],
          onError,
        );
        if (item === undefined && inputValue[i] !== undefined) {
          hasError = true;
        }
        out.push(item);
      }
      return hasError ? undefined : out;
    }
    const single = coerceInputValueImpl(
      inputValue,
      type.ofType,
      path,
      onError,
    );
    if (single === undefined) {
      return undefined;
    }
    return [single];
  }
  if (isInputObjectType(type)) {
    if (typeof inputValue !== "object" || Array.isArray(inputValue)) {
      onError(
        path,
        inputValue,
        new GraphQLError(
          "Expected value of type " +
            type.name +
            " to be an object, found: " +
            inspectValue(inputValue) +
            ".",
        ),
      );
      return undefined;
    }
    const fields = type.getFields();
    const out = {};
    let hasError = false;
    for (const key of Object.keys(inputValue)) {
      if (!fields.has(key)) {
        onError(
          [...path, key],
          inputValue[key],
          new GraphQLError(
            'Field "' +
              key +
              '" is not defined by type "' +
              type.name +
              '".',
          ),
        );
        hasError = true;
      }
    }
    for (const [fieldName, fieldDef] of fields) {
      const fieldValue = inputValue[fieldName];
      if (fieldValue === undefined) {
        if (fieldDef.defaultValue !== undefined) {
          out[fieldName] = fieldDef.defaultValue;
        } else if (fieldDef.type.kind === TypeKind.NON_NULL) {
          onError(
            [...path, fieldName],
            undefined,
            new GraphQLError(
              "Field " +
                type.name +
                "." +
                fieldName +
                " of required type " +
                typeToString(fieldDef.type) +
                " was not provided.",
            ),
          );
          hasError = true;
        }
        continue;
      }
      const coerced = coerceInputValueImpl(
        fieldValue,
        fieldDef.type,
        [...path, fieldName],
        onError,
      );
      if (coerced === undefined && fieldValue !== undefined) {
        hasError = true;
        continue;
      }
      out[fieldName] = coerced;
    }
    if (type.isOneOf) {
      const provided = Object.keys(out).filter(
        (key) => out[key] !== null && out[key] !== undefined,
      );
      if (provided.length !== 1) {
        onError(
          path,
          inputValue,
          new GraphQLError(
            "OneOf Input Object " +
              type.name +
              " must specify exactly one field.",
          ),
        );
        hasError = true;
      }
    }
    return hasError ? undefined : out;
  }
  if (isEnumType(type)) {
    if (typeof inputValue === "string" && type.values.has(inputValue)) {
      return type.values.get(inputValue).value;
    }
    for (const enumValue of type.values.values()) {
      if (enumValue.value === inputValue) {
        return enumValue.value;
      }
    }
    onError(
      path,
      inputValue,
      new GraphQLError(
        'Value "' +
          String(inputValue) +
          '" does not exist in "' +
          type.name +
          '" enum.',
      ),
    );
    return undefined;
  }
  if (isLeafType(type)) {
    try {
      const parsed = type.parseValue(inputValue);
      if (parsed === undefined) {
        throw new GraphQLError(
          "Expected value of type " +
            type.name +
            ", found: " +
            inspectValue(inputValue) +
            ".",
        );
      }
      return parsed;
    } catch (error) {
      onError(
        path,
        inputValue,
        error instanceof GraphQLError
          ? error
          : new GraphQLError(
              "Expected value of type " +
                type.name +
                ", found: " +
                inspectValue(inputValue) +
                "; " +
                (error instanceof Error ? error.message : String(error)),
            ),
      );
      return undefined;
    }
  }
  onError(
    path,
    inputValue,
    new GraphQLError(
      "Type " + typeToString(type) + " is not an input type.",
    ),
  );
  return undefined;
}
export function getArgumentValues(definition, node, variableValues = {}) {
  const coerced = {};
  const argNodes = new Map();
  for (const argNode of node.arguments ?? []) {
    argNodes.set(argNode.name.value, argNode);
  }
  for (const [argName, argDef] of definition.args) {
    const argNode = argNodes.get(argName);
    if (!argNode) {
      if (argDef.defaultValue !== undefined) {
        coerced[argName] = argDef.defaultValue;
      } else if (argDef.type.kind === TypeKind.NON_NULL) {
        throw new GraphQLError(
          'Argument "' +
            argName +
            '" of required type "' +
            typeToString(argDef.type) +
            '" was not provided.',
          { nodes: [node], extensions: { code: "BAD_USER_INPUT" } },
        );
      }
      continue;
    }
    const valueNode = argNode.value;
    if (valueNode.kind === Kind.VARIABLE) {
      const variableName = valueNode.name.value;
      if (!variableValues || !Object.hasOwn(variableValues, variableName)) {
        if (argDef.defaultValue !== undefined) {
          coerced[argName] = argDef.defaultValue;
        } else if (argDef.type.kind === TypeKind.NON_NULL) {
          throw new GraphQLError(
            'Argument "' +
              argName +
              '" of required type "' +
              typeToString(argDef.type) +
              '" was provided the variable "$' +
              variableName +
              '" which was not provided a runtime value.',
            { nodes: [valueNode], extensions: { code: "BAD_USER_INPUT" } },
          );
        }
        continue;
      }
      const runtimeValue = variableValues[variableName];
      if (runtimeValue === null && argDef.type.kind === TypeKind.NON_NULL) {
        throw new GraphQLError(
          'Argument "' +
            argName +
            '" of non-null type "' +
            typeToString(argDef.type) +
            '" must not be null.',
          { nodes: [valueNode], extensions: { code: "BAD_USER_INPUT" } },
        );
      }
      coerced[argName] = runtimeValue;
      continue;
    }
    const coercedValue = valueFromAST(valueNode, argDef.type, variableValues);
    if (coercedValue === undefined) {
      throw new GraphQLError(
        'Argument "' +
          argName +
          '" has invalid value ' +
          printValueNode(valueNode) +
          ".",
        { nodes: [valueNode], extensions: { code: "BAD_USER_INPUT" } },
      );
    }
    coerced[argName] = coercedValue;
  }
  return coerced;
}
export function getDirectiveValues(directiveDef, node, variableValues = {}) {
  const directiveNode = (node.directives ?? []).find(
    (directive) => directive.name.value === directiveDef.name,
  );
  if (!directiveNode) {
    return null;
  }
  return getArgumentValues(directiveDef, directiveNode, variableValues);
}
export function coerceVariableValues(schema, operation, inputs) {
  const errors = [];
  const coerced = {};
  const variableDefinitions = operation.variableDefinitions ?? [];
  const inputValues = inputs ?? {};
  for (const varDef of variableDefinitions) {
    const varName = varDef.variable.name.value;
    const varType = typeFromAST(schema, varDef.type);
    if (!varType) {
      errors.push(
        new GraphQLError(
          'Variable "$' +
            varName +
            '" has unknown type "' +
            printTypeNode(varDef.type) +
            '".',
          { nodes: [varDef], extensions: { code: "BAD_USER_INPUT" } },
        ),
      );
      continue;
    }
    if (!Object.hasOwn(inputValues, varName) || inputValues[varName] === undefined) {
      if (varDef.defaultValue !== undefined) {
        const defaultValue = valueFromAST(varDef.defaultValue, varType);
        if (defaultValue === undefined) {
          errors.push(
            new GraphQLError(
              'Variable "$' + varName + '" has invalid default value.',
              { nodes: [varDef.defaultValue] },
            ),
          );
        } else {
          coerced[varName] = defaultValue;
        }
      } else if (varType.kind === TypeKind.NON_NULL) {
        errors.push(
          new GraphQLError(
            'Variable "$' +
              varName +
              '" of required type "' +
              typeToString(varType) +
              '" was not provided.',
            {
              nodes: [varDef],
              extensions: { code: "VARIABLE_COERCION_FAILED" },
            },
          ),
        );
      }
      continue;
    }
    const value = inputValues[varName];
    if (value === null && varType.kind === TypeKind.NON_NULL) {
      errors.push(
        new GraphQLError(
          'Variable "$' +
            varName +
            '" of non-null type "' +
            typeToString(varType) +
            '" must not be null.',
          { nodes: [varDef], extensions: { code: "BAD_USER_INPUT" } },
        ),
      );
      continue;
    }
    const result = coerceInputValue(value, varType, (path, invalidValue, error) => {
      let message =
        'Variable "$' + varName + '" got invalid value ' + inspectValue(invalidValue);
      if (path.length > 0) {
        message += " at " + varName + printPath(path);
      }
      message += "; " + error.message;
      errors.push(
        new GraphQLError(message, {
          nodes: [varDef],
          extensions: { code: "BAD_USER_INPUT" },
        }),
      );
    });
    if (result !== undefined || value === null) {
      coerced[varName] = result;
    }
  }
  if (errors.length > 0) {
    return { errors, coerced: null };
  }
  return { errors: null, coerced };
}
function printPath(path) {
  let out = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      out += "[" + segment + "]";
    } else {
      out += "." + segment;
    }
  }
  return out;
}
export function typeFromAST(schema, typeNode) {
  if (typeNode.kind === Kind.LIST_TYPE) {
    const inner = typeFromAST(schema, typeNode.type);
    if (!inner) {
      return null;
    }
    return { kind: TypeKind.LIST, ofType: inner };
  }
  if (typeNode.kind === Kind.NON_NULL_TYPE) {
    const inner = typeFromAST(schema, typeNode.type);
    if (!inner) {
      return null;
    }
    return { kind: TypeKind.NON_NULL, ofType: inner };
  }
  if (typeNode.kind === Kind.NAMED_TYPE) {
    return schema.getType(typeNode.name.value);
  }
  return null;
}
export function printTypeNode(typeNode) {
  if (typeNode.kind === Kind.NON_NULL_TYPE) {
    return printTypeNode(typeNode.type) + "!";
  }
  if (typeNode.kind === Kind.LIST_TYPE) {
    return "[" + printTypeNode(typeNode.type) + "]";
  }
  return typeNode.name.value;
}
export function printValueNode(node) {
  switch (node.kind) {
    case Kind.INT:
    case Kind.FLOAT:
      return node.value;
    case Kind.STRING:
      return JSON.stringify(node.value);
    case Kind.BOOLEAN:
      return node.value ? "true" : "false";
    case Kind.NULL:
      return "null";
    case Kind.ENUM:
      return node.value;
    case Kind.VARIABLE:
      return "$" + node.name.value;
    case Kind.LIST:
      return "[" + node.values.map((v) => printValueNode(v)).join(", ") + "]";
    case Kind.OBJECT:
      return (
        "{" +
        node.fields
          .map((f) => f.name.value + ": " + printValueNode(f.value))
          .join(", ") +
        "}"
      );
    default:
      return String(node.kind);
  }
}
export function astFromValue(value, type) {
  if (value === null || value === undefined) {
    return { kind: Kind.NULL, value: null };
  }
  if (type.kind === TypeKind.NON_NULL) {
    return astFromValue(value, type.ofType);
  }
  if (type.kind === TypeKind.LIST) {
    if (Array.isArray(value)) {
      const values = [];
      for (const item of value) {
        const node = astFromValue(item, type.ofType);
        if (node) {
          values.push(node);
        }
      }
      return { kind: Kind.LIST, values };
    }
    return astFromValue(value, type.ofType);
  }
  if (isInputObjectType(type)) {
    if (typeof value !== "object") {
      return null;
    }
    const fields = [];
    for (const [fieldName, fieldDef] of type.getFields()) {
      if (Object.hasOwn(value, fieldName) && value[fieldName] !== undefined) {
        const fieldNode = astFromValue(value[fieldName], fieldDef.type);
        if (fieldNode) {
          fields.push({
            kind: Kind.OBJECT_FIELD,
            name: { kind: Kind.NAME, value: fieldName },
            value: fieldNode,
          });
        }
      }
    }
    return { kind: Kind.OBJECT, fields };
  }
  if (isEnumType(type)) {
    for (const enumValue of type.values.values()) {
      if (enumValue.value === value || enumValue.name === value) {
        return { kind: Kind.ENUM, value: enumValue.name };
      }
    }
    return null;
  }
  if (isLeafType(type)) {
    let serialized;
    try {
      serialized = type.serialize(value);
    } catch {
      return null;
    }
    if (typeof serialized === "string") {
      if (type.name === "ID") {
        return { kind: Kind.STRING, value: serialized, block: false };
      }
      return { kind: Kind.STRING, value: serialized, block: false };
    }
    if (typeof serialized === "boolean") {
      return { kind: Kind.BOOLEAN, value: serialized };
    }
    if (typeof serialized === "number") {
      if (Number.isInteger(serialized)) {
        return { kind: Kind.INT, value: String(serialized) };
      }
      return { kind: Kind.FLOAT, value: String(serialized) };
    }
    return { kind: Kind.STRING, value: String(serialized), block: false };
  }
  return null;
}
export function isValidLiteralValue(type, node, variableValues = null) {
  const errors = [];
  collectLiteralErrors(type, node, variableValues, errors);
  return errors;
}
function collectLiteralErrors(type, node, variableValues, errors) {
  if (type.kind === TypeKind.NON_NULL) {
    if (node.kind === Kind.NULL) {
      errors.push(
        new GraphQLError(
          "Expected value of type " +
            typeToString(type) +
            ", found null.",
          { nodes: [node] },
        ),
      );
      return;
    }
    collectLiteralErrors(type.ofType, node, variableValues, errors);
    return;
  }
  if (node.kind === Kind.NULL || node.kind === Kind.VARIABLE) {
    return;
  }
  if (type.kind === TypeKind.LIST) {
    if (node.kind === Kind.LIST) {
      for (const item of node.values) {
        collectLiteralErrors(type.ofType, item, variableValues, errors);
      }
    } else {
      collectLiteralErrors(type.ofType, node, variableValues, errors);
    }
    return;
  }
  if (isInputObjectType(type)) {
    if (node.kind !== Kind.OBJECT) {
      errors.push(
        new GraphQLError(
          "Expected value of type " +
            type.name +
            ", found " +
            printValueNode(node) +
            ".",
          { nodes: [node] },
        ),
      );
      return;
    }
    const fields = type.getFields();
    const seen = new Set();
    for (const fieldNode of node.fields) {
      const fieldName = fieldNode.name.value;
      if (seen.has(fieldName)) {
        errors.push(
          new GraphQLError(
            'There can be only one input field named "' + fieldName + '".',
            { nodes: [fieldNode] },
          ),
        );
      }
      seen.add(fieldName);
      const fieldDef = fields.get(fieldName);
      if (!fieldDef) {
        errors.push(
          new GraphQLError(
            'Field "' +
              fieldName +
              '" is not defined by type "' +
              type.name +
              '".',
            { nodes: [fieldNode] },
          ),
        );
        continue;
      }
      collectLiteralErrors(fieldDef.type, fieldNode.value, variableValues, errors);
    }
    for (const [fieldName, fieldDef] of fields) {
      if (
        !seen.has(fieldName) &&
        fieldDef.type.kind === TypeKind.NON_NULL &&
        fieldDef.defaultValue === undefined
      ) {
        errors.push(
          new GraphQLError(
            "Field " +
              type.name +
              "." +
              fieldName +
              " of required type " +
              typeToString(fieldDef.type) +
              " was not provided.",
            { nodes: [node] },
          ),
        );
      }
    }
    return;
  }
  if (isEnumType(type)) {
    if (node.kind !== Kind.ENUM) {
      errors.push(
        new GraphQLError(
          "Enum " +
            type.name +
            " cannot represent non-enum value: " +
            printValueNode(node) +
            ".",
          { nodes: [node] },
        ),
      );
      return;
    }
    if (!type.values.has(node.value)) {
      errors.push(
        new GraphQLError(
          'Value "' + node.value + '" does not exist in "' + type.name + '" enum.',
          { nodes: [node] },
        ),
      );
    }
    return;
  }
  if (isLeafType(type)) {
    try {
      const parsed = type.parseLiteral(node, variableValues ?? {});
      if (parsed === undefined) {
        errors.push(
          new GraphQLError(
            "Expected value of type " +
              type.name +
              ", found " +
              printValueNode(node) +
              ".",
            { nodes: [node] },
          ),
        );
      }
    } catch (error) {
      errors.push(
        error instanceof GraphQLError
          ? error
          : new GraphQLError(
              "Expected value of type " +
                type.name +
                ", found " +
                printValueNode(node) +
                ".",
              { nodes: [node] },
            ),
      );
    }
    return;
  }
  errors.push(
    new GraphQLError(
      "Type " + typeToString(type) + " is not an input type.",
      { nodes: [node] },
    ),
  );
}
export function namedTypeOf(type) {
  return getNamedType(type);
}
export { isRequiredArgument };
