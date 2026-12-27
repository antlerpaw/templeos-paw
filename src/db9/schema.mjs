import { isPlainObject, deepEqual, typeOfValue } from './values.mjs';
import { ValidationError } from './errors.mjs';

const BSON_TYPE_MAP = {
  double: ['double', 'int'],
  int: ['int'],
  long: ['long', 'int'],
  number: ['int', 'double', 'long'],
  string: ['string'],
  object: ['object'],
  array: ['array'],
  bool: ['bool'],
  boolean: ['bool'],
  date: ['date'],
  objectId: ['objectId'],
  null: ['null'],
  regex: ['regex'],
  binData: ['object'],
};
export function validateDocument(doc, schema, options) {
  const opts = options || {};
  const errors = [];
  const rootSchema = schema;
  validateValue(doc, schema, '', errors, rootSchema);
  if (errors.length > 0 && opts.throwOnError !== false) {
    const summary = errors.map((e) => (e.path || '(root)') + ': ' + e.message).join('; ');
    throw new ValidationError('Document failed validation: ' + summary, errors);
  }
  return { valid: errors.length === 0, errors };
}
function resolveRef(schema, rootSchema) {
  let current = schema;
  let guard = 0;
  while (isPlainObject(current) && typeof current.$ref === 'string' && guard < 32) {
    const ref = current.$ref;
    guard += 1;
    if (ref === '#') {
      current = rootSchema;
      continue;
    }
    if (!ref.startsWith('#/')) {
      return { __unresolvableRef: ref };
    }
    const segments = ref.slice(2).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
    let target = rootSchema;
    for (const segment of segments) {
      if (!isPlainObject(target) && !Array.isArray(target)) {
        target = undefined;
        break;
      }
      target = target[segment];
    }
    if (target === undefined) {
      return { __unresolvableRef: ref };
    }
    const siblings = {};
    for (const key of Object.keys(current)) {
      if (key !== '$ref') siblings[key] = current[key];
    }
    current = Object.assign({}, target, siblings);
  }
  return current;
}
function addError(errors, path, keyword, message, value) {
  errors.push({ path, keyword, message, value: summarizeValue(value) });
}
function summarizeValue(value) {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && value.length > 80) {
    return value.slice(0, 80) + '...';
  }
  if (Array.isArray(value)) return '[array length ' + value.length + ']';
  if (isPlainObject(value)) return '[object]';
  if (value instanceof Date) return value.toISOString();
  return value;
}
function checkType(value, expected) {
  const actual = typeOfValue(value);
  const allowed = BSON_TYPE_MAP[expected];
  if (!allowed) {
    return false;
  }
  if (expected === 'object' && actual === 'object') return true;
  return allowed.includes(actual);
}
function validateValue(value, rawSchema, path, errors, rootSchema) {
  if (rawSchema === true || rawSchema === undefined || rawSchema === null) {
    return;
  }
  if (rawSchema === false) {
    addError(errors, path, 'falseSchema', 'value is not allowed', value);
    return;
  }
  const schema = resolveRef(rawSchema, rootSchema);
  if (schema.__unresolvableRef) {
    addError(errors, path, '$ref', 'unresolvable reference ' + schema.__unresolvableRef, value);
    return;
  }
  if (schema.const !== undefined) {
    if (!deepEqual(value, schema.const)) {
      addError(errors, path, 'const', 'must equal ' + JSON.stringify(schema.const), value);
    }
  }
  if (Array.isArray(schema.enum)) {
    const found = schema.enum.some((item) => deepEqual(value, item));
    if (!found) {
      addError(errors, path, 'enum', 'must be one of ' + JSON.stringify(schema.enum), value);
    }
  }
  const typeSpec = schema.bsonType !== undefined ? schema.bsonType : schema.type;
  if (typeSpec !== undefined) {
    const types = Array.isArray(typeSpec) ? typeSpec : [typeSpec];
    const ok = types.some((t) => checkType(value, t));
    if (!ok) {
      addError(
        errors, path, 'type',
        'expected type ' + types.join('|') + ' but got ' + typeOfValue(value),
        value,
      );
      return;
    }
  }
  if (typeof value === 'number') {
    validateNumber(value, schema, path, errors);
  }
  if (typeof value === 'string') {
    validateString(value, schema, path, errors);
  }
  if (Array.isArray(value)) {
    validateArray(value, schema, path, errors, rootSchema);
  }
  if (isPlainObject(value)) {
    validateObject(value, schema, path, errors, rootSchema);
  }
  if (Array.isArray(schema.allOf)) {
    for (const sub of schema.allOf) {
      validateValue(value, sub, path, errors, rootSchema);
    }
  }
  if (Array.isArray(schema.anyOf)) {
    const anyOk = schema.anyOf.some((sub) => {
      const subErrors = [];
      validateValue(value, sub, path, subErrors, rootSchema);
      return subErrors.length === 0;
    });
    if (!anyOk) {
      addError(errors, path, 'anyOf', 'does not match any allowed schema', value);
    }
  }
  if (Array.isArray(schema.oneOf)) {
    let count = 0;
    for (const sub of schema.oneOf) {
      const subErrors = [];
      validateValue(value, sub, path, subErrors, rootSchema);
      if (subErrors.length === 0) count += 1;
    }
    if (count !== 1) {
      addError(errors, path, 'oneOf', 'must match exactly one schema, matched ' + count, value);
    }
  }
  if (schema.not !== undefined) {
    const subErrors = [];
    validateValue(value, schema.not, path, subErrors, rootSchema);
    if (subErrors.length === 0) {
      addError(errors, path, 'not', 'must not match the forbidden schema', value);
    }
  }
  if (schema.if !== undefined) {
    const ifErrors = [];
    validateValue(value, schema.if, path, ifErrors, rootSchema);
    if (ifErrors.length === 0 && schema.then !== undefined) {
      validateValue(value, schema.then, path, errors, rootSchema);
    }
    if (ifErrors.length > 0 && schema.else !== undefined) {
      validateValue(value, schema.else, path, errors, rootSchema);
    }
  }
}
function validateNumber(value, schema, path, errors) {
  if (schema.minimum !== undefined && value < schema.minimum) {
    addError(errors, path, 'minimum', 'must be >= ' + schema.minimum, value);
  }
  if (schema.maximum !== undefined && value > schema.maximum) {
    addError(errors, path, 'maximum', 'must be <= ' + schema.maximum, value);
  }
  if (schema.exclusiveMinimum !== undefined) {
    const bound = typeof schema.exclusiveMinimum === 'number'
      ? schema.exclusiveMinimum
      : schema.minimum;
    if (bound !== undefined && value <= bound) {
      addError(errors, path, 'exclusiveMinimum', 'must be > ' + bound, value);
    }
  }
  if (schema.exclusiveMaximum !== undefined) {
    const bound = typeof schema.exclusiveMaximum === 'number'
      ? schema.exclusiveMaximum
      : schema.maximum;
    if (bound !== undefined && value >= bound) {
      addError(errors, path, 'exclusiveMaximum', 'must be < ' + bound, value);
    }
  }
  if (schema.multipleOf !== undefined) {
    if (schema.multipleOf === 0) {
      addError(errors, path, 'multipleOf', 'multipleOf cannot be zero in schema', value);
    } else {
      const quotient = value / schema.multipleOf;
      if (Math.abs(quotient - Math.round(quotient)) > 1e-9) {
        addError(errors, path, 'multipleOf', 'must be a multiple of ' + schema.multipleOf, value);
      }
    }
  }
}
const FORMAT_CHECKS = {
  email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
  uuid: (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v),
  'date-time': (v) => !Number.isNaN(Date.parse(v)) && /T/.test(v),
  date: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)),
  time: (v) => /^\d{2}:\d{2}(:\d{2})?/.test(v),
  uri: (v) => {
    try {
      const url = new URL(v);
      return Boolean(url.protocol);
    } catch {
      return false;
    }
  },
  hostname: (v) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(v),
  ipv4: (v) => {
    const parts = v.split('.');
    return parts.length === 4 && parts.every((p) => /^\d+$/.test(p) && Number(p) <= 255);
  },
  ipv6: (v) => /^[0-9a-f:]+$/i.test(v) && v.includes(':'),
  regex: (v) => {
    try {
      new RegExp(v);
      return true;
    } catch {
      return false;
    }
  },
};
function validateString(value, schema, path, errors) {
  if (schema.minLength !== undefined && value.length < schema.minLength) {
    addError(errors, path, 'minLength', 'length must be >= ' + schema.minLength, value);
  }
  if (schema.maxLength !== undefined && value.length > schema.maxLength) {
    addError(errors, path, 'maxLength', 'length must be <= ' + schema.maxLength, value);
  }
  if (schema.pattern !== undefined) {
    let regex;
    try {
      regex = new RegExp(schema.pattern);
    } catch {
      addError(errors, path, 'pattern', 'invalid pattern in schema', value);
      return;
    }
    if (!regex.test(value)) {
      addError(errors, path, 'pattern', 'must match pattern ' + schema.pattern, value);
    }
  }
  if (schema.format !== undefined) {
    const check = FORMAT_CHECKS[schema.format];
    if (check && !check(value)) {
      addError(errors, path, 'format', 'must be a valid ' + schema.format, value);
    }
  }
}
function validateArray(value, schema, path, errors, rootSchema) {
  if (schema.minItems !== undefined && value.length < schema.minItems) {
    addError(errors, path, 'minItems', 'must contain at least ' + schema.minItems + ' items', value);
  }
  if (schema.maxItems !== undefined && value.length > schema.maxItems) {
    addError(errors, path, 'maxItems', 'must contain at most ' + schema.maxItems + ' items', value);
  }
  if (schema.uniqueItems) {
    for (let i = 0; i < value.length; i++) {
      for (let j = i + 1; j < value.length; j++) {
        if (deepEqual(value[i], value[j])) {
          addError(errors, path, 'uniqueItems', 'items must be unique', value);
          i = value.length;
          break;
        }
      }
    }
  }
  if (Array.isArray(schema.prefixItems)) {
    for (let i = 0; i < Math.min(value.length, schema.prefixItems.length); i++) {
      validateValue(value[i], schema.prefixItems[i], path + '[' + i + ']', errors, rootSchema);
    }
  }
  if (schema.items !== undefined) {
    const start = Array.isArray(schema.prefixItems) ? schema.prefixItems.length : 0;
    for (let i = start; i < value.length; i++) {
      validateValue(value[i], schema.items, path + '[' + i + ']', errors, rootSchema);
    }
  }
  if (schema.contains !== undefined) {
    const found = value.some((item) => {
      const subErrors = [];
      validateValue(item, schema.contains, path, subErrors, rootSchema);
      return subErrors.length === 0;
    });
    if (!found) {
      addError(errors, path, 'contains', 'must contain an item matching the schema', value);
    }
  }
}
function validateObject(value, schema, path, errors, rootSchema) {
  const keys = Object.keys(value);
  if (schema.minProperties !== undefined && keys.length < schema.minProperties) {
    addError(errors, path, 'minProperties', 'must have at least ' + schema.minProperties + ' properties', value);
  }
  if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) {
    addError(errors, path, 'maxProperties', 'must have at most ' + schema.maxProperties + ' properties', value);
  }
  if (Array.isArray(schema.required)) {
    for (const field of schema.required) {
      if (!(field in value) || value[field] === undefined) {
        const fieldPath = path ? path + '.' + field : field;
        addError(errors, fieldPath, 'required', 'missing required property ' + field, undefined);
      }
    }
  }
  const properties = isPlainObject(schema.properties) ? schema.properties : {};
  const patternProperties = isPlainObject(schema.patternProperties)
    ? schema.patternProperties
    : {};
  const patternRegexes = Object.keys(patternProperties).map((pattern) => ({
    pattern,
    regex: new RegExp(pattern),
    schema: patternProperties[pattern],
  }));
  for (const key of keys) {
    const fieldPath = path ? path + '.' + key : key;
    let matched = false;
    if (key in properties) {
      matched = true;
      validateValue(value[key], properties[key], fieldPath, errors, rootSchema);
    }
    for (const entry of patternRegexes) {
      if (entry.regex.test(key)) {
        matched = true;
        validateValue(value[key], entry.schema, fieldPath, errors, rootSchema);
      }
    }
    if (!matched) {
      if (schema.additionalProperties === false) {
        addError(errors, fieldPath, 'additionalProperties', 'additional property not allowed: ' + key, value[key]);
      } else if (isPlainObject(schema.additionalProperties)) {
        validateValue(value[key], schema.additionalProperties, fieldPath, errors, rootSchema);
      }
    }
  }
  if (isPlainObject(schema.dependentRequired)) {
    for (const trigger of Object.keys(schema.dependentRequired)) {
      if (trigger in value) {
        for (const needed of schema.dependentRequired[trigger]) {
          if (!(needed in value)) {
            addError(
              errors, path ? path + '.' + needed : needed,
              'dependentRequired',
              needed + ' is required when ' + trigger + ' is present',
              undefined,
            );
          }
        }
      }
    }
  }
  if (isPlainObject(schema.propertyNames)) {
    for (const key of keys) {
      const subErrors = [];
      validateValue(key, schema.propertyNames, path, subErrors, rootSchema);
      if (subErrors.length > 0) {
        addError(errors, path, 'propertyNames', 'invalid property name: ' + key, key);
      }
    }
  }
}
export function compileValidator(schema) {
  if (!isPlainObject(schema)) {
    throw new ValidationError('Validator schema must be an object', []);
  }
  return {
    schema,
    validate(doc) {
      return validateDocument(doc, schema, { throwOnError: false });
    },
    assertValid(doc) {
      return validateDocument(doc, schema, { throwOnError: true });
    },
  };
}
export function extractJsonSchema(validator) {
  if (!validator) return null;
  if (isPlainObject(validator.$jsonSchema)) return validator.$jsonSchema;
  if (isPlainObject(validator)) return validator;
  return null;
}
