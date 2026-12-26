import { ValidationError } from "./errors.mjs";
export function isEmail(value) {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
export function isUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
export function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}
export function coerceValue(value, type) {
  if (value === undefined || value === null) return value;
  if (type === "string") return String(value);
  if (type === "number" || type === "integer") {
    const number = Number(value);
    return type === "integer" ? Math.trunc(number) : number;
  }
  if (type === "boolean") {
    if (typeof value === "boolean") return value;
    return ["true", "1", "yes", "on"].includes(String(value).toLowerCase());
  }
  if (type === "array") return Array.isArray(value) ? value : [value];
  if (type === "date") return value instanceof Date ? value : new Date(value);
  return value;
}
export function validateValue(value, rules, field = "value") {
  const errors = [];
  if (rules.required && (value === undefined || value === null || value === "")) {
    errors.push(`${field} is required`);
    return errors;
  }
  if (value === undefined || value === null || value === "") return errors;
  if (rules.type) {
    if (rules.type === "string" && typeof value !== "string") errors.push(`${field} must be a string`);
    if (rules.type === "number" && (typeof value !== "number" || Number.isNaN(value))) errors.push(`${field} must be a number`);
    if (rules.type === "integer" && !Number.isInteger(value)) errors.push(`${field} must be an integer`);
    if (rules.type === "boolean" && typeof value !== "boolean") errors.push(`${field} must be a boolean`);
    if (rules.type === "array" && !Array.isArray(value)) errors.push(`${field} must be an array`);
    if (rules.type === "object" && (typeof value !== "object" || Array.isArray(value))) errors.push(`${field} must be an object`);
    if (rules.type === "email" && !isEmail(value)) errors.push(`${field} must be a valid email`);
    if (rules.type === "url" && !isUrl(value)) errors.push(`${field} must be a valid URL`);
    if (rules.type === "uuid" && !isUuid(value)) errors.push(`${field} must be a valid UUID`);
  }
  if (rules.minLength !== undefined && String(value).length < rules.minLength) {
    errors.push(`${field} must be at least ${rules.minLength} characters`);
  }
  if (rules.maxLength !== undefined && String(value).length > rules.maxLength) {
    errors.push(`${field} must be at most ${rules.maxLength} characters`);
  }
  if (rules.min !== undefined && Number(value) < rules.min) errors.push(`${field} must be at least ${rules.min}`);
  if (rules.max !== undefined && Number(value) > rules.max) errors.push(`${field} must be at most ${rules.max}`);
  if (rules.pattern && !new RegExp(rules.pattern).test(String(value))) errors.push(`${field} has an invalid format`);
  if (rules.enum && !rules.enum.includes(value)) errors.push(`${field} must be one of: ${rules.enum.join(", ")}`);
  if (rules.items && Array.isArray(value)) {
    value.forEach((item, index) => {
      errors.push(...validateValue(item, rules.items, `${field}[${index}]`));
    });
  }
  if (rules.custom) {
    const result = rules.custom(value);
    if (result !== true) errors.push(typeof result === "string" ? result : `${field} is invalid`);
  }
  return errors;
}
export function validateObject(data, schema, options = {}) {
  const input = data && typeof data === "object" ? data : {};
  const fields = {};
  const value = {};
  for (const [field, rules] of Object.entries(schema)) {
    let fieldValue = input[field];
    if (fieldValue === undefined && rules.default !== undefined) {
      fieldValue = typeof rules.default === "function" ? rules.default() : rules.default;
    }
    if (rules.coerce && fieldValue !== undefined) fieldValue = coerceValue(fieldValue, rules.type);
    if (rules.trim && typeof fieldValue === "string") fieldValue = fieldValue.trim();
    if (rules.lowercase && typeof fieldValue === "string") fieldValue = fieldValue.toLowerCase();
    const errors = validateValue(fieldValue, rules, field);
    if (errors.length) fields[field] = errors;
    if (fieldValue !== undefined) value[field] = fieldValue;
  }
  if (options.allowUnknown) {
    for (const key of Object.keys(input)) {
      if (!(key in schema)) value[key] = input[key];
    }
  } else if (options.stripUnknown === false) {
    const unknown = Object.keys(input).filter((key) => !(key in schema));
    if (unknown.length) fields._unknown = unknown.map((key) => `${key} is not allowed`);
  }
  return {
    valid: Object.keys(fields).length === 0,
    fields,
    value,
  };
}
export function validate(schema, options = {}) {
  const source = options.source || "body";
  return async function validateMiddleware(ctx, next) {
    const data = source === "query" ? ctx.req.query : source === "params" ? ctx.params : ctx.req.body;
    const result = validateObject(data || {}, schema, options);
    if (!result.valid) throw new ValidationError("Validation failed", result.fields);
    if (source === "body") {
      ctx.req.body = result.value;
      ctx.requestBody = result.value;
    } else if (source === "query") {
      ctx.req.query = result.value;
      ctx.query = result.value;
    } else if (source === "params") {
      ctx.params = result.value;
      ctx.req.params = result.value;
    }
    ctx.state.validated = result.value;
    await next();
  };
}
export function paginationParams(query = {}, options = {}) {
  const defaultLimit = options.defaultLimit || 20;
  const maxLimit = options.maxLimit || 100;
  let page = Number.parseInt(query.page || "1", 10);
  let limit = Number.parseInt(query.limit || query.perPage || String(defaultLimit), 10);
  if (Number.isNaN(page) || page < 1) page = 1;
  if (Number.isNaN(limit) || limit < 1) limit = defaultLimit;
  limit = Math.min(limit, maxLimit);
  const offset = query.offset !== undefined ? Math.max(0, Number.parseInt(query.offset, 10) || 0) : (page - 1) * limit;
  return { page, limit, offset };
}
export function paginate(items, query = {}, options = {}) {
  const { page, limit, offset } = paginationParams(query, options);
  const total = items.length;
  const data = items.slice(offset, offset + limit);
  return {
    data,
    pagination: {
      page,
      limit,
      offset,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
      hasNext: offset + limit < total,
      hasPrev: page > 1,
    },
  };
}
export function sortParams(query = {}, allowed = []) {
  const raw = String(query.sort || "");
  if (!raw) return [];
  return raw.split(",").map((part) => {
    const trimmed = part.trim();
    const descending = trimmed.startsWith("-");
    const field = descending ? trimmed.slice(1) : trimmed;
    return { field, direction: descending ? "desc" : "asc" };
  }).filter((entry) => !allowed.length || allowed.includes(entry.field));
}
export function applySort(items, query = {}, allowed = []) {
  const sorts = sortParams(query, allowed);
  if (!sorts.length) return [...items];
  return [...items].sort((a, b) => {
    for (const sort of sorts) {
      const left = a[sort.field];
      const right = b[sort.field];
      if (left < right) return sort.direction === "asc" ? -1 : 1;
      if (left > right) return sort.direction === "asc" ? 1 : -1;
    }
    return 0;
  });
}
