export const ANY = Object.freeze({ typeKind: "any" });
export const UNKNOWN = Object.freeze({ typeKind: "unknown" });
export const NUMBER = Object.freeze({ typeKind: "number" });
export const STRING = Object.freeze({ typeKind: "string" });
export const BOOL = Object.freeze({ typeKind: "bool" });
export const VOID = Object.freeze({ typeKind: "void" });
export const NULL_TYPE = Object.freeze({ typeKind: "null" });
export const OBJECT_TYPE = Object.freeze({ typeKind: "object", fields: [] });
const PRIMITIVES = new Map([
  ["number", NUMBER],
  ["string", STRING],
  ["bool", BOOL],
  ["boolean", BOOL],
  ["void", VOID],
  ["null", NULL_TYPE],
  ["any", ANY],
  ["unknown", UNKNOWN],
  ["object", OBJECT_TYPE],
]);
export function namedType(name, typeArgs = []) {
  return { typeKind: "named", name, typeArgs };
}
export function arrayType(element) {
  return { typeKind: "array", element };
}
export function promiseType(inner) {
  return { typeKind: "promise", inner };
}
export function nullableType(inner) {
  if (inner.typeKind === "nullable" || inner.typeKind === "any") {
    return inner;
  }
  return { typeKind: "nullable", inner };
}
export function unionType(members) {
  const flat = [];
  for (const member of members) {
    if (member.typeKind === "union") {
      flat.push(...member.members);
    } else if (member.typeKind === "nullable") {
      flat.push(member.inner);
      flat.push(NULL_TYPE);
    } else {
      flat.push(member);
    }
  }
  const unique = [];
  for (const member of flat) {
    if (!unique.some((existing) => typesEqual(existing, member))) {
      unique.push(member);
    }
  }
  if (unique.length === 0) {
    return VOID;
  }
  if (unique.length === 1) {
    return unique[0];
  }
  if (unique.some((member) => member.typeKind === "any")) {
    return ANY;
  }
  return { typeKind: "union", members: unique };
}
export function fnType(params, returnType, options = {}) {
  return {
    typeKind: "fn",
    params,
    returnType: returnType ?? VOID,
    typeParams: options.typeParams ?? [],
    isAsync: options.isAsync ?? false,
    restType: options.restType ?? null,
  };
}
export function classType(name, typeArgs = [], declaration = null) {
  return { typeKind: "class", name, typeArgs, declaration };
}
export function typeParamType(name, constraint = null) {
  return { typeKind: "typeParam", name, constraint };
}
export function tupleType(members) {
  return { typeKind: "tuple", members };
}
export function literalType(value) {
  return { typeKind: "literal", value };
}
export function resolveTypeAnnotation(annotation, typeParams = new Map()) {
  if (!annotation) {
    return UNKNOWN;
  }
  switch (annotation.typeKind) {
    case "named": {
      if (typeParams.has(annotation.name) && annotation.typeArgs.length === 0) {
        return typeParamType(annotation.name, typeParams.get(annotation.name));
      }
      const primitive = PRIMITIVES.get(annotation.name);
      if (primitive && annotation.typeArgs.length === 0) {
        return primitive;
      }
      const args = annotation.typeArgs.map((arg) =>
        resolveTypeAnnotation(arg, typeParams),
      );
      return namedType(annotation.name, args);
    }
    case "array":
      return arrayType(resolveTypeAnnotation(annotation.element, typeParams));
    case "promise":
      return promiseType(resolveTypeAnnotation(annotation.inner, typeParams));
    case "nullable":
      return nullableType(resolveTypeAnnotation(annotation.inner, typeParams));
    case "union":
      return unionType(
        annotation.members.map((member) => resolveTypeAnnotation(member, typeParams)),
      );
    case "tuple":
      return tupleType(
        annotation.members.map((member) => resolveTypeAnnotation(member, typeParams)),
      );
    case "literal":
      return literalType(annotation.value);
    case "object":
      return {
        typeKind: "object",
        fields: annotation.fields.map((field) => ({
          name: field.name,
          type: resolveTypeAnnotation(field.type, typeParams),
          optional: field.optional ?? false,
        })),
      };
    case "fn": {
      const innerParams = new Map(typeParams);
      for (const param of annotation.typeParams ?? []) {
        innerParams.set(
          param.name,
          param.constraint
            ? resolveTypeAnnotation(param.constraint, typeParams)
            : null,
        );
      }
      return fnType(
        annotation.params.map((param) => resolveTypeAnnotation(param, innerParams)),
        annotation.returnType
          ? resolveTypeAnnotation(annotation.returnType, innerParams)
          : VOID,
        { typeParams: annotation.typeParams ?? [] },
      );
    }
    default:
      return UNKNOWN;
  }
}
export function formatType(type) {
  if (!type) {
    return "unknown";
  }
  switch (type.typeKind) {
    case "any":
      return "any";
    case "unknown":
      return "unknown";
    case "number":
      return "number";
    case "string":
      return "string";
    case "bool":
      return "bool";
    case "void":
      return "void";
    case "null":
      return "null";
    case "literal":
      return JSON.stringify(type.value);
    case "array":
      return `${formatType(type.element)}[]`;
    case "promise":
      return `Promise<${formatType(type.inner)}>`;
    case "nullable":
      return `${formatType(type.inner)}?`;
    case "union":
      return type.members.map((member) => formatType(member)).join(" | ");
    case "tuple":
      return `[${type.members.map((member) => formatType(member)).join(", ")}]`;
    case "named":
    case "class": {
      if (!type.typeArgs || type.typeArgs.length === 0) {
        return type.name;
      }
      const args = type.typeArgs.map((arg) => formatType(arg)).join(", ");
      return `${type.name}<${args}>`;
    }
    case "typeParam":
      return type.name;
    case "fn": {
      const params = type.params.map((param) => formatType(param)).join(", ");
      const prefix = type.isAsync ? "async fn" : "fn";
      return `${prefix}(${params}) -> ${formatType(type.returnType)}`;
    }
    case "object": {
      if (!type.fields || type.fields.length === 0) {
        return "object";
      }
      const fields = type.fields
        .map((field) => `${field.name}: ${formatType(field.type)}`)
        .join(", ");
      return `{ ${fields} }`;
    }
    default:
      return type.typeKind;
  }
}
export function typesEqual(a, b) {
  if (a === b) {
    return true;
  }
  if (!a || !b || a.typeKind !== b.typeKind) {
    return false;
  }
  switch (a.typeKind) {
    case "array":
      return typesEqual(a.element, b.element);
    case "promise":
    case "nullable":
      return typesEqual(a.inner, b.inner);
    case "union":
      return (
        a.members.length === b.members.length &&
        a.members.every((member) =>
          b.members.some((other) => typesEqual(member, other)),
        )
      );
    case "tuple":
      return (
        a.members.length === b.members.length &&
        a.members.every((member, index) => typesEqual(member, b.members[index]))
      );
    case "named":
    case "class":
      return (
        a.name === b.name &&
        a.typeArgs.length === b.typeArgs.length &&
        a.typeArgs.every((arg, index) => typesEqual(arg, b.typeArgs[index]))
      );
    case "typeParam":
      return a.name === b.name;
    case "literal":
      return a.value === b.value;
    case "fn":
      return (
        a.params.length === b.params.length &&
        a.params.every((param, index) => typesEqual(param, b.params[index])) &&
        typesEqual(a.returnType, b.returnType)
      );
    case "object":
      return (
        a.fields.length === b.fields.length &&
        a.fields.every((field) => {
          const other = b.fields.find((candidate) => candidate.name === field.name);
          return other !== undefined && typesEqual(field.type, other.type);
        })
      );
    default:
      return true;
  }
}
export function isAssignable(source, target, classHierarchy = new Map()) {
  if (!source || !target) {
    return true;
  }
  if (target.typeKind === "any" || source.typeKind === "any") {
    return true;
  }
  if (target.typeKind === "unknown" || source.typeKind === "unknown") {
    return true;
  }
  if (typesEqual(source, target)) {
    return true;
  }
  if (source.typeKind === "union") {
    return source.members.every((member) =>
      isAssignable(member, target, classHierarchy),
    );
  }
  if (target.typeKind === "union") {
    return target.members.some((member) =>
      isAssignable(source, member, classHierarchy),
    );
  }
  if (target.typeKind === "nullable") {
    if (source.typeKind === "null") {
      return true;
    }
    return isAssignable(source, target.inner, classHierarchy);
  }
  if (source.typeKind === "nullable") {
    return false;
  }
  if (source.typeKind === "literal") {
    if (typeof source.value === "string") {
      return target.typeKind === "string";
    }
    if (typeof source.value === "number") {
      return target.typeKind === "number";
    }
    if (typeof source.value === "boolean") {
      return target.typeKind === "bool";
    }
  }
  if (source.typeKind === "typeParam") {
    if (target.typeKind === "typeParam") {
      return source.name === target.name;
    }
    if (source.constraint) {
      return isAssignable(source.constraint, target, classHierarchy);
    }
    return true;
  }
  if (target.typeKind === "typeParam") {
    return true;
  }
  if (source.typeKind === "array" && target.typeKind === "array") {
    return isAssignable(source.element, target.element, classHierarchy);
  }
  if (source.typeKind === "tuple" && target.typeKind === "array") {
    return source.members.every((member) =>
      isAssignable(member, target.element, classHierarchy),
    );
  }
  if (source.typeKind === "tuple" && target.typeKind === "tuple") {
    return (
      source.members.length === target.members.length &&
      source.members.every((member, index) =>
        isAssignable(member, target.members[index], classHierarchy),
      )
    );
  }
  if (source.typeKind === "promise" && target.typeKind === "promise") {
    return isAssignable(source.inner, target.inner, classHierarchy);
  }
  if (target.typeKind === "object" && target.fields.length === 0) {
    return ["object", "array", "class", "named", "fn", "tuple"].includes(
      source.typeKind,
    );
  }
  if (source.typeKind === "object" && target.typeKind === "object") {
    return target.fields.every((field) => {
      const provided = source.fields.find(
        (candidate) => candidate.name === field.name,
      );
      if (!provided) {
        return field.optional;
      }
      return isAssignable(provided.type, field.type, classHierarchy);
    });
  }
  if (
    (source.typeKind === "class" || source.typeKind === "named") &&
    (target.typeKind === "class" || target.typeKind === "named")
  ) {
    if (source.name === target.name) {
      if (source.typeArgs.length !== target.typeArgs.length) {
        return source.typeArgs.length === 0 || target.typeArgs.length === 0;
      }
      return source.typeArgs.every((arg, index) =>
        isAssignable(arg, target.typeArgs[index], classHierarchy),
      );
    }
    let current = classHierarchy.get(source.name);
    const seen = new Set();
    while (current && !seen.has(current)) {
      if (current === target.name) {
        return true;
      }
      seen.add(current);
      current = classHierarchy.get(current);
    }
    return false;
  }
  if (source.typeKind === "fn" && target.typeKind === "fn") {
    if (source.params.length !== target.params.length) {
      return false;
    }
    const paramsOk = source.params.every((param, index) =>
      isAssignable(target.params[index], param, classHierarchy),
    );
    return paramsOk && isAssignable(source.returnType, target.returnType, classHierarchy);
  }
  if (source.typeKind === "void" && target.typeKind === "null") {
    return true;
  }
  return false;
}
export function substituteType(type, substitution) {
  if (!type) {
    return type;
  }
  switch (type.typeKind) {
    case "typeParam":
      return substitution.get(type.name) ?? type;
    case "array":
      return arrayType(substituteType(type.element, substitution));
    case "promise":
      return promiseType(substituteType(type.inner, substitution));
    case "nullable":
      return nullableType(substituteType(type.inner, substitution));
    case "union":
      return unionType(
        type.members.map((member) => substituteType(member, substitution)),
      );
    case "tuple":
      return tupleType(
        type.members.map((member) => substituteType(member, substitution)),
      );
    case "named":
    case "class": {
      const args = type.typeArgs.map((arg) => substituteType(arg, substitution));
      return type.typeKind === "class"
        ? classType(type.name, args, type.declaration)
        : namedType(type.name, args);
    }
    case "fn":
      return fnType(
        type.params.map((param) => substituteType(param, substitution)),
        substituteType(type.returnType, substitution),
        { typeParams: type.typeParams, isAsync: type.isAsync },
      );
    case "object":
      return {
        typeKind: "object",
        fields: type.fields.map((field) => ({
          ...field,
          type: substituteType(field.type, substitution),
        })),
      };
    default:
      return type;
  }
}
export function unifyTypeParam(pattern, actual, substitution, conflicts) {
  if (!pattern || !actual) {
    return;
  }
  if (pattern.typeKind === "typeParam") {
    const existing = substitution.get(pattern.name);
    if (existing === undefined) {
      substitution.set(pattern.name, actual);
    } else if (!typesEqual(existing, actual)) {
      conflicts.push({
        name: pattern.name,
        existing,
        actual,
      });
    }
    return;
  }
  if (pattern.typeKind === "array" && actual.typeKind === "array") {
    unifyTypeParam(pattern.element, actual.element, substitution, conflicts);
    return;
  }
  if (pattern.typeKind === "promise" && actual.typeKind === "promise") {
    unifyTypeParam(pattern.inner, actual.inner, substitution, conflicts);
    return;
  }
  if (pattern.typeKind === "nullable") {
    const unwrapped = actual.typeKind === "nullable" ? actual.inner : actual;
    unifyTypeParam(pattern.inner, unwrapped, substitution, conflicts);
    return;
  }
  if (
    (pattern.typeKind === "named" || pattern.typeKind === "class") &&
    (actual.typeKind === "named" || actual.typeKind === "class") &&
    pattern.name === actual.name
  ) {
    pattern.typeArgs.forEach((arg, index) => {
      if (actual.typeArgs[index]) {
        unifyTypeParam(arg, actual.typeArgs[index], substitution, conflicts);
      }
    });
    return;
  }
  if (pattern.typeKind === "tuple" && actual.typeKind === "tuple") {
    pattern.members.forEach((member, index) => {
      if (actual.members[index]) {
        unifyTypeParam(member, actual.members[index], substitution, conflicts);
      }
    });
    return;
  }
  if (pattern.typeKind === "fn" && actual.typeKind === "fn") {
    pattern.params.forEach((param, index) => {
      if (actual.params[index]) {
        unifyTypeParam(param, actual.params[index], substitution, conflicts);
      }
    });
    unifyTypeParam(pattern.returnType, actual.returnType, substitution, conflicts);
  }
}
export function widenLiteral(type) {
  if (type.typeKind !== "literal") {
    return type;
  }
  if (typeof type.value === "string") {
    return STRING;
  }
  if (typeof type.value === "number") {
    return NUMBER;
  }
  if (typeof type.value === "boolean") {
    return BOOL;
  }
  return UNKNOWN;
}
export function commonType(a, b) {
  if (typesEqual(a, b)) {
    return widenLiteral(a);
  }
  if (a.typeKind === "any" || b.typeKind === "any") {
    return ANY;
  }
  if (a.typeKind === "unknown") {
    return b;
  }
  if (b.typeKind === "unknown") {
    return a;
  }
  if (a.typeKind === "null") {
    return nullableType(b);
  }
  if (b.typeKind === "null") {
    return nullableType(a);
  }
  if (a.typeKind === "array" && b.typeKind === "array") {
    return arrayType(commonType(a.element, b.element));
  }
  return unionType([widenLiteral(a), widenLiteral(b)]);
}
export function removeNull(type) {
  if (type.typeKind === "nullable") {
    return type.inner;
  }
  if (type.typeKind === "union") {
    return unionType(type.members.filter((member) => member.typeKind !== "null"));
  }
  return type;
}
export function narrowByTypeof(type, typeName) {
  const wanted = {
    number: NUMBER,
    string: STRING,
    boolean: BOOL,
    bool: BOOL,
    function: fnType([], ANY),
    object: OBJECT_TYPE,
    undefined: NULL_TYPE,
  }[typeName];
  if (!wanted) {
    return type;
  }
  if (type.typeKind === "union") {
    const kept = type.members.filter((member) =>
      isAssignable(member, wanted),
    );
    return kept.length > 0 ? unionType(kept) : wanted;
  }
  if (type.typeKind === "nullable") {
    return typeName === "object" ? type : wanted;
  }
  return wanted;
}
export function excludeByTypeof(type, typeName) {
  if (type.typeKind !== "union") {
    return type;
  }
  const wantedKind = {
    number: "number",
    string: "string",
    boolean: "bool",
    bool: "bool",
    function: "fn",
    object: "object",
  }[typeName];
  if (!wantedKind) {
    return type;
  }
  const kept = type.members.filter((member) => member.typeKind !== wantedKind);
  return kept.length > 0 ? unionType(kept) : type;
}
