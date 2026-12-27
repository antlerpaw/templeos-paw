import { Kind } from "./parser.mjs";
import { printValueNode } from "./values.mjs";
import {
  TypeKind,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isIntrospectionType,
  isObjectType,
  isScalarType,
  isSpecifiedScalarType,
  isUnionType,
  typeToString,
} from "./types.mjs";
export function print(node) {
  if (Array.isArray(node)) {
    return node.map((item) => print(item)).join("\n\n");
  }
  switch (node.kind) {
    case Kind.DOCUMENT:
      return joinBlocks(node.definitions.map((def) => print(def)));
    case Kind.OPERATION_DEFINITION:
      return printOperation(node);
    case Kind.FRAGMENT_DEFINITION:
      return (
        "fragment " +
        node.name.value +
        " on " +
        print(node.typeCondition) +
        printDirectives(node.directives) +
        " " +
        print(node.selectionSet)
      );
    case Kind.VARIABLE_DEFINITION:
      return printVariableDefinition(node);
    case Kind.SELECTION_SET:
      return printSelectionSet(node);
    case Kind.FIELD:
      return printField(node);
    case Kind.ARGUMENT:
      return node.name.value + ": " + print(node.value);
    case Kind.FRAGMENT_SPREAD:
      return "..." + node.name.value + printDirectives(node.directives);
    case Kind.INLINE_FRAGMENT: {
      let out = "...";
      if (node.typeCondition) {
        out += " on " + print(node.typeCondition);
      }
      out += printDirectives(node.directives);
      out += " " + print(node.selectionSet);
      return out;
    }
    case Kind.DIRECTIVE:
      return printDirective(node);
    case Kind.NAMED_TYPE:
      return node.name.value;
    case Kind.LIST_TYPE:
      return "[" + print(node.type) + "]";
    case Kind.NON_NULL_TYPE:
      return print(node.type) + "!";
    case Kind.NAME:
      return node.value;
    case Kind.SCHEMA_DEFINITION:
      return printSchemaDefinition(node);
    case Kind.OPERATION_TYPE_DEFINITION:
      return node.operation + ": " + print(node.type);
    case Kind.SCALAR_TYPE_DEFINITION:
      return (
        printDescription(node.description) +
        "scalar " +
        node.name.value +
        printDirectives(node.directives)
      );
    case Kind.OBJECT_TYPE_DEFINITION:
      return printObjectDefinition(node, "type");
    case Kind.INTERFACE_TYPE_DEFINITION:
      return printObjectDefinition(node, "interface");
    case Kind.UNION_TYPE_DEFINITION:
      return printUnionDefinition(node);
    case Kind.ENUM_TYPE_DEFINITION:
      return printEnumDefinition(node);
    case Kind.INPUT_OBJECT_TYPE_DEFINITION:
      return printInputDefinition(node);
    case Kind.DIRECTIVE_DEFINITION:
      return printDirectiveDefinition(node);
    case Kind.FIELD_DEFINITION:
      return printFieldDefinition(node);
    case Kind.INPUT_VALUE_DEFINITION:
      return printInputValueDefinition(node);
    case Kind.ENUM_VALUE_DEFINITION:
      return (
        printDescription(node.description) +
        node.name.value +
        printDirectives(node.directives)
      );
    case Kind.SCHEMA_EXTENSION:
      return (
        "extend schema" +
        printDirectives(node.directives) +
        printOperationTypes(node.operationTypes)
      );
    case Kind.SCALAR_TYPE_EXTENSION:
      return "extend scalar " + node.name.value + printDirectives(node.directives);
    case Kind.OBJECT_TYPE_EXTENSION:
      return printObjectExtension(node, "type");
    case Kind.INTERFACE_TYPE_EXTENSION:
      return printObjectExtension(node, "interface");
    case Kind.UNION_TYPE_EXTENSION:
      return (
        "extend union " +
        node.name.value +
        printDirectives(node.directives) +
        printUnionMembers(node.types)
      );
    case Kind.ENUM_TYPE_EXTENSION:
      return (
        "extend enum " +
        node.name.value +
        printDirectives(node.directives) +
        printEnumValues(node.values)
      );
    case Kind.INPUT_OBJECT_TYPE_EXTENSION:
      return (
        "extend input " +
        node.name.value +
        printDirectives(node.directives) +
        printInputFields(node.fields)
      );
    default:
      if (
        node.kind === Kind.INT ||
        node.kind === Kind.FLOAT ||
        node.kind === Kind.STRING ||
        node.kind === Kind.BOOLEAN ||
        node.kind === Kind.NULL ||
        node.kind === Kind.ENUM ||
        node.kind === Kind.VARIABLE ||
        node.kind === Kind.LIST ||
        node.kind === Kind.OBJECT
      ) {
        return printValueNode(node);
      }
      throw new Error("Unknown AST node kind: " + String(node.kind));
  }
}
function joinBlocks(blocks) {
  return blocks.filter((block) => block.length > 0).join("\n\n") + "\n";
}
function indent(text) {
  return text
    .split("\n")
    .map((line) => (line.length > 0 ? "  " + line : line))
    .join("\n");
}
function printOperation(node) {
  const variableDefinitions = node.variableDefinitions ?? [];
  const directives = node.directives ?? [];
  if (
    !node.name &&
    variableDefinitions.length === 0 &&
    directives.length === 0 &&
    node.operation === "query"
  ) {
    return print(node.selectionSet);
  }
  let out = node.operation;
  if (node.name) {
    out += " " + node.name.value;
  }
  if (variableDefinitions.length > 0) {
    out +=
      "(" +
      variableDefinitions.map((def) => print(def)).join(", ") +
      ")";
  }
  out += printDirectives(directives);
  out += " " + print(node.selectionSet);
  return out;
}
function printVariableDefinition(node) {
  let out = "$" + node.variable.name.value + ": " + print(node.type);
  if (node.defaultValue !== undefined) {
    out += " = " + print(node.defaultValue);
  }
  out += printDirectives(node.directives);
  return out;
}
function printSelectionSet(node) {
  const selections = node.selections.map((selection) => print(selection));
  return "{\n" + indent(selections.join("\n")) + "\n}";
}
function printField(node) {
  let out = "";
  if (node.alias) {
    out += node.alias.value + ": ";
  }
  out += node.name.value;
  if (node.arguments && node.arguments.length > 0) {
    out += "(" + node.arguments.map((arg) => print(arg)).join(", ") + ")";
  }
  out += printDirectives(node.directives);
  if (node.selectionSet) {
    out += " " + print(node.selectionSet);
  }
  return out;
}
function printDirective(node) {
  let out = "@" + node.name.value;
  if (node.arguments && node.arguments.length > 0) {
    out += "(" + node.arguments.map((arg) => print(arg)).join(", ") + ")";
  }
  return out;
}
function printDirectives(directives) {
  if (!directives || directives.length === 0) {
    return "";
  }
  return " " + directives.map((directive) => print(directive)).join(" ");
}
export function printDescription(description) {
  if (!description) {
    return "";
  }
  const text = typeof description === "string" ? description : description.value;
  return printBlockString(text) + "\n";
}
export function printBlockString(value) {
  const escaped = value.replace(/"""/g, '\\"""');
  if (!value.includes("\n") && value.length <= 70 && !value.startsWith('"')) {
    return JSON.stringify(value);
  }
  const lines = escaped.split("\n");
  return '"""\n' + lines.join("\n") + '\n"""';
}
function printSchemaDefinition(node) {
  let out = printDescription(node.description);
  out += "schema" + printDirectives(node.directives);
  out += printOperationTypes(node.operationTypes);
  return out;
}
function printOperationTypes(operationTypes) {
  if (!operationTypes || operationTypes.length === 0) {
    return "";
  }
  const lines = operationTypes.map((op) => print(op));
  return " {\n" + indent(lines.join("\n")) + "\n}";
}
function printObjectDefinition(node, keyword) {
  let out = printDescription(node.description);
  out += keyword + " " + node.name.value;
  if (node.interfaces && node.interfaces.length > 0) {
    out +=
      " implements " +
      node.interfaces.map((iface) => print(iface)).join(" & ");
  }
  out += printDirectives(node.directives);
  out += printFieldDefinitions(node.fields);
  return out;
}
function printObjectExtension(node, keyword) {
  let out = "extend " + keyword + " " + node.name.value;
  if (node.interfaces && node.interfaces.length > 0) {
    out +=
      " implements " +
      node.interfaces.map((iface) => print(iface)).join(" & ");
  }
  out += printDirectives(node.directives);
  out += printFieldDefinitions(node.fields);
  return out;
}
function printFieldDefinitions(fields) {
  if (!fields || fields.length === 0) {
    return "";
  }
  const lines = fields.map((field) => print(field));
  return " {\n" + indent(lines.join("\n")) + "\n}";
}
function printFieldDefinition(node) {
  let out = printDescription(node.description);
  out += node.name.value;
  if (node.arguments && node.arguments.length > 0) {
    out += printArgumentDefinitions(node.arguments);
  }
  out += ": " + print(node.type);
  out += printDirectives(node.directives);
  return out;
}
function printArgumentDefinitions(args) {
  const hasDescriptions = args.some((arg) => arg.description);
  if (!hasDescriptions) {
    return "(" + args.map((arg) => print(arg)).join(", ") + ")";
  }
  const lines = args.map((arg) => print(arg));
  return "(\n" + indent(lines.join("\n")) + "\n)";
}
function printInputValueDefinition(node) {
  let out = printDescription(node.description);
  out += node.name.value + ": " + print(node.type);
  if (node.defaultValue !== undefined) {
    out += " = " + print(node.defaultValue);
  }
  out += printDirectives(node.directives);
  return out;
}
function printUnionDefinition(node) {
  let out = printDescription(node.description);
  out += "union " + node.name.value;
  out += printDirectives(node.directives);
  out += printUnionMembers(node.types);
  return out;
}
function printUnionMembers(types) {
  if (!types || types.length === 0) {
    return "";
  }
  return " = " + types.map((type) => print(type)).join(" | ");
}
function printEnumDefinition(node) {
  let out = printDescription(node.description);
  out += "enum " + node.name.value;
  out += printDirectives(node.directives);
  out += printEnumValues(node.values);
  return out;
}
function printEnumValues(values) {
  if (!values || values.length === 0) {
    return "";
  }
  const lines = values.map((value) => print(value));
  return " {\n" + indent(lines.join("\n")) + "\n}";
}
function printInputDefinition(node) {
  let out = printDescription(node.description);
  out += "input " + node.name.value;
  out += printDirectives(node.directives);
  out += printInputFields(node.fields);
  return out;
}
function printInputFields(fields) {
  if (!fields || fields.length === 0) {
    return "";
  }
  const lines = fields.map((field) => print(field));
  return " {\n" + indent(lines.join("\n")) + "\n}";
}
function printDirectiveDefinition(node) {
  let out = printDescription(node.description);
  out += "directive @" + node.name.value;
  if (node.arguments && node.arguments.length > 0) {
    out += printArgumentDefinitions(node.arguments);
  }
  if (node.repeatable) {
    out += " repeatable";
  }
  out +=
    " on " + node.locations.map((location) => location.value).join(" | ");
  return out;
}
export function printSchema(schema, options = {}) {
  const blocks = [];
  const query = schema.getQueryType();
  const mutation = schema.getMutationType();
  const subscription = schema.getSubscriptionType();
  const hasDefaultRoots =
    (!query || query.name === "Query") &&
    (!mutation || mutation.name === "Mutation") &&
    (!subscription || subscription.name === "Subscription");
  if (!hasDefaultRoots || schema.description) {
    const lines = [];
    if (query) {
      lines.push("  query: " + query.name);
    }
    if (mutation) {
      lines.push("  mutation: " + mutation.name);
    }
    if (subscription) {
      lines.push("  subscription: " + subscription.name);
    }
    let block = "";
    if (schema.description) {
      block += printBlockString(schema.description) + "\n";
    }
    block += "schema {\n" + lines.join("\n") + "\n}";
    blocks.push(block);
  }
  const directives = schema
    .getDirectives()
    .filter((directive) => {
      if (options.includeSpecifiedDirectives) {
        return true;
      }
      return ![
        "skip",
        "include",
        "deprecated",
        "specifiedBy",
        "oneOf",
      ].includes(directive.name);
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const directive of directives) {
    blocks.push(printDirectiveFromSchema(directive));
  }
  const types = [...schema.getTypeMap().values()]
    .filter((type) => {
      if (isIntrospectionType(type) && !options.includeIntrospection) {
        return false;
      }
      if (isSpecifiedScalarType(type)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const type of types) {
    blocks.push(printType(type));
  }
  return blocks.join("\n\n") + "\n";
}
export function printType(type) {
  if (isScalarType(type)) {
    let out = "";
    if (type.description) {
      out += printBlockString(type.description) + "\n";
    }
    out += "scalar " + type.name;
    if (type.specifiedByURL) {
      out += " @specifiedBy(url: " + JSON.stringify(type.specifiedByURL) + ")";
    }
    return out;
  }
  if (isObjectType(type) || isInterfaceType(type)) {
    let out = "";
    if (type.description) {
      out += printBlockString(type.description) + "\n";
    }
    out += (isObjectType(type) ? "type " : "interface ") + type.name;
    const interfaces = type.getInterfaces();
    if (interfaces.length > 0) {
      out +=
        " implements " + interfaces.map((iface) => iface.name).join(" & ");
    }
    const fields = [...type.getFields().values()];
    if (fields.length > 0) {
      out += " {\n";
      out += indent(fields.map((field) => printFieldFromSchema(field)).join("\n"));
      out += "\n}";
    }
    return out;
  }
  if (isUnionType(type)) {
    let out = "";
    if (type.description) {
      out += printBlockString(type.description) + "\n";
    }
    out += "union " + type.name;
    const members = type.getTypes();
    if (members.length > 0) {
      out += " = " + members.map((member) => member.name).join(" | ");
    }
    return out;
  }
  if (isEnumType(type)) {
    let out = "";
    if (type.description) {
      out += printBlockString(type.description) + "\n";
    }
    out += "enum " + type.name + " {\n";
    const lines = [];
    for (const value of type.values.values()) {
      let line = "";
      if (value.description) {
        line += printBlockString(value.description) + "\n";
      }
      line += value.name;
      if (value.deprecationReason) {
        line +=
          " @deprecated(reason: " +
          JSON.stringify(value.deprecationReason) +
          ")";
      }
      lines.push(line);
    }
    out += indent(lines.join("\n"));
    out += "\n}";
    return out;
  }
  if (isInputObjectType(type)) {
    let out = "";
    if (type.description) {
      out += printBlockString(type.description) + "\n";
    }
    out += "input " + type.name;
    if (type.isOneOf) {
      out += " @oneOf";
    }
    const fields = [...type.getFields().values()];
    if (fields.length > 0) {
      out += " {\n";
      out += indent(
        fields.map((field) => printInputFieldFromSchema(field)).join("\n"),
      );
      out += "\n}";
    }
    return out;
  }
  throw new Error("Cannot print type: " + typeToString(type));
}
function printFieldFromSchema(field) {
  let out = "";
  if (field.description) {
    out += printBlockString(field.description) + "\n";
  }
  out += field.name;
  const args = [...field.args.values()];
  if (args.length > 0) {
    out +=
      "(" +
      args.map((arg) => printInputFieldFromSchema(arg)).join(", ") +
      ")";
  }
  out += ": " + typeToString(field.type);
  if (field.deprecationReason) {
    out +=
      " @deprecated(reason: " + JSON.stringify(field.deprecationReason) + ")";
  }
  return out;
}
function printInputFieldFromSchema(field) {
  let out = "";
  if (field.description) {
    out += printBlockString(field.description) + "\n";
  }
  out += field.name + ": " + typeToString(field.type);
  if (field.defaultValue !== undefined) {
    out += " = " + printDefaultValue(field.defaultValue);
  }
  if (field.deprecationReason) {
    out +=
      " @deprecated(reason: " + JSON.stringify(field.deprecationReason) + ")";
  }
  return out;
}
function printDefaultValue(value) {
  if (value === null) {
    return "null";
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => printDefaultValue(item)).join(", ") + "]";
  }
  if (typeof value === "object") {
    const parts = Object.entries(value).map(([key, item]) => {
      return key + ": " + printDefaultValue(item);
    });
    return "{" + parts.join(", ") + "}";
  }
  return JSON.stringify(String(value));
}
function printDirectiveFromSchema(directive) {
  let out = "";
  if (directive.description) {
    out += printBlockString(directive.description) + "\n";
  }
  out += "directive @" + directive.name;
  const args = [...directive.args.values()];
  if (args.length > 0) {
    out +=
      "(" +
      args.map((arg) => printInputFieldFromSchema(arg)).join(", ") +
      ")";
  }
  if (directive.isRepeatable) {
    out += " repeatable";
  }
  out += " on " + directive.locations.join(" | ");
  return out;
}
export { TypeKind };
