import { IncompatibleSchemaError, SchemaNotFoundError, SchemaValidationError, ValidationError } from "./errors.mjs";
import { deepClone, deepEqual } from "./util.mjs";
import { assertCompatibilityMode, assertSchemaSubject } from "./validators.mjs";
export function jsonTypeOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (Number.isInteger(value)) return "integer";
  return typeof value;
}
export function matchesType(value, type) {
  if (type === "integer") return Number.isInteger(value);
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "string") return typeof value === "string";
  if (type === "boolean") return typeof value === "boolean";
  if (type === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
  if (type === "array") return Array.isArray(value);
  if (type === "null") return value === null;
  return false;
}
const FORMAT_CHECKS = {
  email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
  uuid: (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
  "date-time": (v) => !Number.isNaN(Date.parse(v)) && /T/.test(v),
  date: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)),
  time: (v) => /^\d{2}:\d{2}(:\d{2})?$/.test(v),
  uri: (v) => {
    try {
      new URL(v);
      return true;
    } catch {
      return false;
    }
  },
  ipv4: (v) => /^(\d{1,3}\.){3}\d{1,3}$/.test(v) && v.split(".").every((p) => Number(p) <= 255),
  ipv6: (v) => /^[0-9a-f:]+$/i.test(v) && v.includes(":"),
  hostname: (v) => /^[a-z0-9.-]+$/i.test(v) && v.includes("."),
  regex: (v) => {
    try {
      new RegExp(v);
      return true;
    } catch {
      return false;
    }
  },
};
export function checkFormat(format, value) {
  const fn = FORMAT_CHECKS[format];
  if (!fn) return true;
  return typeof value === "string" && fn(value);
}
export function validateAgainstSchema(schema, value, path = "$", rootSchema = schema) {
  const errors = [];
  const fail = (message, keyword) => errors.push({ path, message, keyword, value: deepClone(value) });
  if (schema === true || schema === undefined || schema === null) return errors;
  if (schema === false) {
    fail("value is not allowed", "falseSchema");
    return errors;
  }
  if (typeof schema !== "object") {
    fail("schema must be an object", "schema");
    return errors;
  }
  if (schema.$ref) {
    const resolved = resolveRef(schema.$ref, rootSchema);
    if (!resolved) {
      fail(`unresolvable $ref ${schema.$ref}`, "$ref");
      return errors;
    }
    return validateAgainstSchema(resolved, value, path, rootSchema);
  }
  if (schema.const !== undefined && !deepEqual(value, schema.const)) fail(`must equal ${JSON.stringify(schema.const)}`, "const");
  if (Array.isArray(schema.enum) && !schema.enum.some((option) => deepEqual(option, value))) fail(`must be one of ${JSON.stringify(schema.enum)}`, "enum");
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => matchesType(value, type))) {
      fail(`expected type ${types.join("|")}, got ${jsonTypeOf(value)}`, "type");
      return errors;
    }
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) fail(`must be >= ${schema.minimum}`, "minimum");
    if (schema.maximum !== undefined && value > schema.maximum) fail(`must be <= ${schema.maximum}`, "maximum");
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) fail(`must be > ${schema.exclusiveMinimum}`, "exclusiveMinimum");
    if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) fail(`must be < ${schema.exclusiveMaximum}`, "exclusiveMaximum");
    if (schema.multipleOf !== undefined && value % schema.multipleOf !== 0) fail(`must be multiple of ${schema.multipleOf}`, "multipleOf");
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) fail(`length must be >= ${schema.minLength}`, "minLength");
    if (schema.maxLength !== undefined && value.length > schema.maxLength) fail(`length must be <= ${schema.maxLength}`, "maxLength");
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) fail(`must match pattern ${schema.pattern}`, "pattern");
    if (schema.format !== undefined && !checkFormat(schema.format, value)) fail(`must match format ${schema.format}`, "format");
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail(`must contain at least ${schema.minItems} items`, "minItems");
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`must contain at most ${schema.maxItems} items`, "maxItems");
    if (schema.uniqueItems) {
      const seen = new Set(value.map((item) => JSON.stringify(item)));
      if (seen.size !== value.length) fail("items must be unique", "uniqueItems");
    }
    if (schema.items) {
      value.forEach((item, index) => errors.push(...validateAgainstSchema(schema.items, item, `${path}[${index}]`, rootSchema)));
    }
    if (Array.isArray(schema.prefixItems)) {
      schema.prefixItems.forEach((itemSchema, index) => {
        if (index < value.length) errors.push(...validateAgainstSchema(itemSchema, value[index], `${path}[${index}]`, rootSchema));
      });
    }
    if (schema.contains) {
      const anyMatch = value.some((item) => validateAgainstSchema(schema.contains, item, path, rootSchema).length === 0);
      if (!anyMatch) fail("no item matches contains schema", "contains");
    }
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    if (Array.isArray(schema.required)) {
      for (const field of schema.required) {
        if (!Object.hasOwn(value, field)) errors.push({ path: `${path}.${field}`, message: "is required", keyword: "required", value: undefined });
      }
    }
    if (schema.minProperties !== undefined && Object.keys(value).length < schema.minProperties) fail(`must have at least ${schema.minProperties} properties`, "minProperties");
    if (schema.maxProperties !== undefined && Object.keys(value).length > schema.maxProperties) fail(`must have at most ${schema.maxProperties} properties`, "maxProperties");
    const properties = schema.properties ?? {};
    for (const [field, fieldSchema] of Object.entries(properties)) {
      if (Object.hasOwn(value, field)) errors.push(...validateAgainstSchema(fieldSchema, value[field], `${path}.${field}`, rootSchema));
    }
    if (schema.patternProperties) {
      for (const [pattern, fieldSchema] of Object.entries(schema.patternProperties)) {
        const regex = new RegExp(pattern);
        for (const field of Object.keys(value)) {
          if (regex.test(field)) errors.push(...validateAgainstSchema(fieldSchema, value[field], `${path}.${field}`, rootSchema));
        }
      }
    }
    if (schema.additionalProperties === false) {
      for (const field of Object.keys(value)) {
        if (!Object.hasOwn(properties, field)) errors.push({ path: `${path}.${field}`, message: "additional property not allowed", keyword: "additionalProperties", value: value[field] });
      }
    } else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
      for (const field of Object.keys(value)) {
        if (!Object.hasOwn(properties, field)) errors.push(...validateAgainstSchema(schema.additionalProperties, value[field], `${path}.${field}`, rootSchema));
      }
    }
    if (schema.propertyNames) {
      for (const field of Object.keys(value)) {
        const nameErrors = validateAgainstSchema(schema.propertyNames, field, `${path} (property name)`, rootSchema);
        errors.push(...nameErrors);
      }
    }
    if (schema.dependentRequired) {
      for (const [field, deps] of Object.entries(schema.dependentRequired)) {
        if (Object.hasOwn(value, field)) {
          for (const dep of deps) {
            if (!Object.hasOwn(value, dep)) errors.push({ path: `${path}.${dep}`, message: `required when ${field} present`, keyword: "dependentRequired", value: undefined });
          }
        }
      }
    }
  }
  if (Array.isArray(schema.allOf)) {
    schema.allOf.forEach((sub) => errors.push(...validateAgainstSchema(sub, value, path, rootSchema)));
  }
  if (Array.isArray(schema.anyOf)) {
    const ok = schema.anyOf.some((sub) => validateAgainstSchema(sub, value, path, rootSchema).length === 0);
    if (!ok) fail("must match at least one anyOf schema", "anyOf");
  }
  if (Array.isArray(schema.oneOf)) {
    const matches = schema.oneOf.filter((sub) => validateAgainstSchema(sub, value, path, rootSchema).length === 0).length;
    if (matches !== 1) fail(`must match exactly one oneOf schema, matched ${matches}`, "oneOf");
  }
  if (schema.not) {
    const matches = validateAgainstSchema(schema.not, value, path, rootSchema).length === 0;
    if (matches) fail("must not match the not schema", "not");
  }
  if (schema.if) {
    const conditionMatches = validateAgainstSchema(schema.if, value, path, rootSchema).length === 0;
    if (conditionMatches && schema.then) errors.push(...validateAgainstSchema(schema.then, value, path, rootSchema));
    if (!conditionMatches && schema.else) errors.push(...validateAgainstSchema(schema.else, value, path, rootSchema));
  }
  return errors;
}
export function resolveRef(ref, rootSchema) {
  if (!ref.startsWith("#/")) return null;
  const parts = ref.slice(2).split("/").map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current = rootSchema;
  for (const part of parts) {
    if (current === null || typeof current !== "object") return null;
    current = current[part];
  }
  return current ?? null;
}
export function isValidAgainstSchema(schema, value) {
  return validateAgainstSchema(schema, value).length === 0;
}
export function assertValidAgainstSchema(schema, value, subject = "value") {
  const errors = validateAgainstSchema(schema, value);
  if (errors.length > 0) throw new SchemaValidationError(subject, errors);
  return value;
}
export function checkBackwardCompatibility(oldSchema, newSchema) {
  const reasons = [];
  const oldRequired = new Set(oldSchema?.required ?? []);
  const newRequired = new Set(newSchema?.required ?? []);
  for (const field of newRequired) {
    if (!oldRequired.has(field)) {
      const hasDefault = newSchema?.properties?.[field]?.default !== undefined;
      if (!hasDefault) reasons.push(`new required field ${field} without default breaks backward compatibility`);
    }
  }
  const oldProps = oldSchema?.properties ?? {};
  const newProps = newSchema?.properties ?? {};
  for (const [field, oldFieldSchema] of Object.entries(oldProps)) {
    const newFieldSchema = newProps[field];
    if (!newFieldSchema) continue;
    if (oldFieldSchema.type && newFieldSchema.type && oldFieldSchema.type !== newFieldSchema.type) {
      const widening = oldFieldSchema.type === "integer" && newFieldSchema.type === "number";
      if (!widening) reasons.push(`field ${field} changed type ${oldFieldSchema.type} -> ${newFieldSchema.type}`);
    }
    if (Array.isArray(oldFieldSchema.enum) && Array.isArray(newFieldSchema.enum)) {
      for (const option of oldFieldSchema.enum) {
        if (!newFieldSchema.enum.includes(option)) reasons.push(`field ${field} removed enum value ${JSON.stringify(option)}`);
      }
    }
  }
  return reasons;
}
export function checkForwardCompatibility(oldSchema, newSchema) {
  return checkBackwardCompatibility(newSchema, oldSchema);
}
export function checkCompatibility(oldSchema, newSchema, mode = "BACKWARD") {
  assertCompatibilityMode(mode);
  if (mode === "NONE") return [];
  if (mode.startsWith("BACKWARD")) return checkBackwardCompatibility(oldSchema, newSchema);
  if (mode === "FORWARD") return checkForwardCompatibility(oldSchema, newSchema);
  return [...checkBackwardCompatibility(oldSchema, newSchema), ...checkForwardCompatibility(oldSchema, newSchema)];
}
export class SchemaRegistry {
  constructor({ defaultCompatibility = "BACKWARD" } = {}) {
    assertCompatibilityMode(defaultCompatibility);
    this.defaultCompatibility = defaultCompatibility;
    this.subjects = new Map();
    this.nextId = 1;
  }
  register(subject, schema, { compatibility = null } = {}) {
    assertSchemaSubject(subject);
    if (!schema || typeof schema !== "object") throw new ValidationError("schema must be an object");
    const mode = compatibility ?? this.defaultCompatibility;
    assertCompatibilityMode(mode);
    if (!this.subjects.has(subject)) this.subjects.set(subject, { versions: [], compatibility: mode });
    const entry = this.subjects.get(subject);
    const latest = entry.versions[entry.versions.length - 1];
    if (latest) {
      const reasons = checkCompatibility(latest.schema, schema, entry.compatibility);
      if (reasons.length > 0) throw new IncompatibleSchemaError(subject, reasons);
      if (deepEqual(latest.schema, schema)) return { subject, version: latest.version, id: latest.id, duplicate: true };
    }
    const record = { subject, version: entry.versions.length + 1, id: this.nextId, schema: deepClone(schema), registeredAt: Date.now() };
    this.nextId += 1;
    entry.versions.push(record);
    return { subject, version: record.version, id: record.id, duplicate: false };
  }
  get(subject, version = "latest") {
    const entry = this.subjects.get(subject);
    if (!entry || entry.versions.length === 0) throw new SchemaNotFoundError(subject, version);
    if (version === "latest") return deepClone(entry.versions[entry.versions.length - 1]);
    const record = entry.versions.find((item) => item.version === version);
    if (!record) throw new SchemaNotFoundError(subject, version);
    return deepClone(record);
  }
  getById(id) {
    for (const entry of this.subjects.values()) {
      const record = entry.versions.find((item) => item.id === id);
      if (record) return deepClone(record);
    }
    throw new SchemaNotFoundError(`id:${id}`, id);
  }
  listSubjects() {
    return [...this.subjects.keys()].sort();
  }
  listVersions(subject) {
    const entry = this.subjects.get(subject);
    if (!entry) throw new SchemaNotFoundError(subject, "latest");
    return entry.versions.map((item) => item.version);
  }
  setCompatibility(subject, mode) {
    assertCompatibilityMode(mode);
    if (!this.subjects.has(subject)) this.subjects.set(subject, { versions: [], compatibility: mode });
    this.subjects.get(subject).compatibility = mode;
    return mode;
  }
  getCompatibility(subject) {
    return this.subjects.get(subject)?.compatibility ?? this.defaultCompatibility;
  }
  testCompatibility(subject, schema) {
    const entry = this.subjects.get(subject);
    if (!entry || entry.versions.length === 0) return { compatible: true, reasons: [] };
    const latest = entry.versions[entry.versions.length - 1];
    const reasons = checkCompatibility(latest.schema, schema, entry.compatibility);
    return { compatible: reasons.length === 0, reasons };
  }
  validate(subject, value, version = "latest") {
    const record = this.get(subject, version);
    const errors = validateAgainstSchema(record.schema, value);
    return { valid: errors.length === 0, errors, version: record.version, id: record.id };
  }
  assertValid(subject, value, version = "latest") {
    const result = this.validate(subject, value, version);
    if (!result.valid) throw new SchemaValidationError(subject, result.errors);
    return result;
  }
  deleteSubject(subject) {
    const existed = this.subjects.delete(subject);
    if (!existed) throw new SchemaNotFoundError(subject, "latest");
    return true;
  }
  deleteVersion(subject, version) {
    const entry = this.subjects.get(subject);
    if (!entry) throw new SchemaNotFoundError(subject, version);
    const index = entry.versions.findIndex((item) => item.version === version);
    if (index < 0) throw new SchemaNotFoundError(subject, version);
    entry.versions.splice(index, 1);
    return true;
  }
  snapshot() {
    const subjects = {};
    for (const [subject, entry] of this.subjects.entries()) {
      subjects[subject] = { compatibility: entry.compatibility, versions: deepClone(entry.versions) };
    }
    return { defaultCompatibility: this.defaultCompatibility, nextId: this.nextId, subjects };
  }
  static restore(snapshot) {
    const registry = new SchemaRegistry({ defaultCompatibility: snapshot.defaultCompatibility });
    registry.nextId = snapshot.nextId;
    for (const [subject, entry] of Object.entries(snapshot.subjects)) {
      registry.subjects.set(subject, { compatibility: entry.compatibility, versions: deepClone(entry.versions) });
    }
    return registry;
  }
}
