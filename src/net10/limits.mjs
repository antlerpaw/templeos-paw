import { createHash } from "node:crypto";
import { GraphQLError } from "./errors.mjs";
import { Kind, collectFragments, getOperationAST, parse } from "./parser.mjs";
import { TypeKind, getNamedType, isCompositeType } from "./types.mjs";
import { getFieldDef } from "./validate.mjs";
import { getArgumentValues } from "./values.mjs";
import { lookupType } from "./introspection.mjs";
export function hashQuery(query) {
  return createHash("sha256").update(String(query), "utf8").digest("hex");
}
export function hashDocument(document) {
  return hashQuery(JSON.stringify(document.definitions.map(stripLoc)));
}
function stripLoc(value) {
  if (Array.isArray(value)) {
    return value.map(stripLoc);
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === "loc") {
        continue;
      }
      out[key] = stripLoc(item);
    }
    return out;
  }
  return value;
}
export class PersistedQueryStore {
  constructor(options = {}) {
    this._store = new Map();
    this._maxEntries = options.maxEntries ?? 1000;
    this._ttlMs = options.ttlMs ?? null;
    this._hits = 0;
    this._misses = 0;
  }
  register(query, hash = null) {
    const digest = hash ?? hashQuery(query);
    if (this._store.size >= this._maxEntries && !this._store.has(digest)) {
      const oldest = this._store.keys().next().value;
      this._store.delete(oldest);
    }
    this._store.set(digest, {
      query: String(query),
      registeredAt: Date.now(),
    });
    return digest;
  }
  get(hash) {
    const entry = this._store.get(hash);
    if (!entry) {
      this._misses += 1;
      return null;
    }
    if (this._ttlMs !== null && Date.now() - entry.registeredAt > this._ttlMs) {
      this._store.delete(hash);
      this._misses += 1;
      return null;
    }
    this._hits += 1;
    this._store.delete(hash);
    this._store.set(hash, entry);
    return entry.query;
  }
  has(hash) {
    return this.get(hash) !== null;
  }
  delete(hash) {
    return this._store.delete(hash);
  }
  clear() {
    this._store.clear();
  }
  get size() {
    return this._store.size;
  }
  stats() {
    return {
      size: this._store.size,
      hits: this._hits,
      misses: this._misses,
      maxEntries: this._maxEntries,
    };
  }
  resolveRequest(request) {
    const extensions = request.extensions ?? {};
    const persisted = extensions.persistedQuery ?? null;
    const query = request.query ?? null;
    if (!persisted) {
      return { query, persisted: false, hash: query ? hashQuery(query) : null };
    }
    const hash = persisted.sha256Hash ?? persisted.hash ?? null;
    if (!hash) {
      throw new GraphQLError("Persisted query hash is required.", {
        extensions: { code: "BAD_REQUEST" },
      });
    }
    if (query) {
      const computed = hashQuery(query);
      if (computed !== hash) {
        throw new GraphQLError(
          "Provided sha256Hash does not match the query.",
          { extensions: { code: "BAD_REQUEST" } },
        );
      }
      this.register(query, hash);
      return { query, persisted: true, hash, registered: true };
    }
    const stored = this.get(hash);
    if (!stored) {
      throw new GraphQLError("PersistedQueryNotFound", {
        extensions: { code: "PERSISTED_QUERY_NOT_FOUND" },
      });
    }
    return { query: stored, persisted: true, hash, registered: false };
  }
}
export function analyzeComplexity(schema, document, options = {}) {
  const doc = typeof document === "string" ? parse(document) : document;
  const operation = getOperationAST(doc, options.operationName);
  if (!operation) {
    return { complexity: 0, depth: 0, fieldCount: 0, errors: [] };
  }
  const fragments = collectFragments(doc);
  const variableValues = options.variableValues ?? {};
  const defaultCost = options.defaultFieldCost ?? 1;
  const listMultiplierArgs = options.listMultiplierArgs ?? [
    "first",
    "last",
    "limit",
    "count",
    "pageSize",
  ];
  const maxListMultiplier = options.maxListMultiplier ?? 100;
  let rootType = schema.getQueryType();
  if (operation.operation === "mutation") {
    rootType = schema.getMutationType();
  } else if (operation.operation === "subscription") {
    rootType = schema.getSubscriptionType();
  }
  const state = { complexity: 0, depth: 0, fieldCount: 0 };
  function visitSelectionSet(parentType, selectionSet, depth, multiplier, visited) {
    if (depth > state.depth) {
      state.depth = depth;
    }
    for (const selection of selectionSet.selections) {
      if (selection.kind === Kind.FIELD) {
        visitField(parentType, selection, depth, multiplier, visited);
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        const fragmentType = selection.typeCondition
          ? lookupType(schema, selection.typeCondition.name.value)
          : parentType;
        if (fragmentType && isCompositeType(fragmentType)) {
          visitSelectionSet(
            fragmentType,
            selection.selectionSet,
            depth,
            multiplier,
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
        visitSelectionSet(
          fragmentType,
          fragment.selectionSet,
          depth,
          multiplier,
          nextVisited,
        );
      }
    }
  }
  function visitField(parentType, node, depth, multiplier, visited) {
    state.fieldCount += 1;
    const fieldDef = parentType
      ? getFieldDef(schema, parentType, node.name.value)
      : null;
    let cost = defaultCost;
    if (fieldDef && fieldDef.complexity !== null && fieldDef.complexity !== undefined) {
      if (typeof fieldDef.complexity === "function") {
        let args = {};
        try {
          args = getArgumentValues(fieldDef, node, variableValues);
        } catch {
          args = {};
        }
        cost = fieldDef.complexity({ args, childComplexity: 0, field: fieldDef });
      } else {
        cost = Number(fieldDef.complexity);
      }
    }
    if (options.fieldCosts && fieldDef) {
      const key = parentType.name + "." + node.name.value;
      if (Object.hasOwn(options.fieldCosts, key)) {
        cost = options.fieldCosts[key];
      }
    }
    let childMultiplier = multiplier;
    const namedType = fieldDef ? getNamedType(fieldDef.type) : null;
    const isList = fieldDef ? containsList(fieldDef.type) : false;
    if (isList) {
      let listSize = options.defaultListSize ?? 10;
      let args = {};
      try {
        args = fieldDef ? getArgumentValues(fieldDef, node, variableValues) : {};
      } catch {
        args = {};
      }
      for (const argName of listMultiplierArgs) {
        if (typeof args[argName] === "number") {
          listSize = args[argName];
          break;
        }
      }
      listSize = Math.max(1, Math.min(listSize, maxListMultiplier));
      childMultiplier = multiplier * listSize;
    }
    state.complexity += cost * multiplier;
    if (node.selectionSet && namedType && isCompositeType(namedType)) {
      visitSelectionSet(
        namedType,
        node.selectionSet,
        depth + 1,
        childMultiplier,
        visited,
      );
    }
  }
  if (rootType) {
    visitSelectionSet(rootType, operation.selectionSet, 1, 1, new Set());
  }
  const errors = [];
  if (options.maxDepth !== undefined && state.depth > options.maxDepth) {
    errors.push(
      new GraphQLError(
        "Query depth " +
          state.depth +
          " exceeds maximum depth " +
          options.maxDepth +
          ".",
        { extensions: { code: "QUERY_DEPTH_EXCEEDED" } },
      ),
    );
  }
  if (
    options.maxComplexity !== undefined &&
    state.complexity > options.maxComplexity
  ) {
    errors.push(
      new GraphQLError(
        "Query complexity " +
          state.complexity +
          " exceeds maximum complexity " +
          options.maxComplexity +
          ".",
        { extensions: { code: "QUERY_COMPLEXITY_EXCEEDED" } },
      ),
    );
  }
  if (
    options.maxFieldCount !== undefined &&
    state.fieldCount > options.maxFieldCount
  ) {
    errors.push(
      new GraphQLError(
        "Query field count " +
          state.fieldCount +
          " exceeds maximum " +
          options.maxFieldCount +
          ".",
        { extensions: { code: "QUERY_COMPLEXITY_EXCEEDED" } },
      ),
    );
  }
  return {
    complexity: state.complexity,
    depth: state.depth,
    fieldCount: state.fieldCount,
    errors,
  };
}
function containsList(type) {
  if (type.kind === TypeKind.LIST) {
    return true;
  }
  if (type.kind === TypeKind.NON_NULL) {
    return containsList(type.ofType);
  }
  return false;
}
export function createComplexityRule(options = {}) {
  return (schema, document, variableValues, operationName) => {
    const result = analyzeComplexity(schema, document, {
      ...options,
      variableValues,
      operationName,
    });
    return result.errors;
  };
}
export function depthLimit(maxDepth) {
  return createComplexityRule({ maxDepth });
}
export function complexityLimit(maxComplexity, options = {}) {
  return createComplexityRule({ ...options, maxComplexity });
}
export class RateLimiter {
  constructor(options = {}) {
    this._windowMs = options.windowMs ?? 60000;
    this._maxRequests = options.maxRequests ?? 100;
    this._maxComplexityPerWindow = options.maxComplexityPerWindow ?? Infinity;
    this._buckets = new Map();
  }
  check(key, complexity = 1) {
    const now = Date.now();
    let bucket = this._buckets.get(key);
    if (!bucket || now - bucket.windowStart >= this._windowMs) {
      bucket = { windowStart: now, requests: 0, complexity: 0 };
      this._buckets.set(key, bucket);
    }
    bucket.requests += 1;
    bucket.complexity += complexity;
    if (bucket.requests > this._maxRequests) {
      return {
        allowed: false,
        reason: "Too many requests.",
        retryAfterMs: this._windowMs - (now - bucket.windowStart),
      };
    }
    if (bucket.complexity > this._maxComplexityPerWindow) {
      return {
        allowed: false,
        reason: "Complexity budget exceeded.",
        retryAfterMs: this._windowMs - (now - bucket.windowStart),
      };
    }
    return {
      allowed: true,
      remaining: this._maxRequests - bucket.requests,
      remainingComplexity:
        this._maxComplexityPerWindow - bucket.complexity,
    };
  }
  reset(key) {
    if (key === undefined) {
      this._buckets.clear();
    } else {
      this._buckets.delete(key);
    }
  }
}
export class QueryCache {
  constructor(options = {}) {
    this._cache = new Map();
    this._maxEntries = options.maxEntries ?? 500;
  }
  get(query) {
    const hash = hashQuery(query);
    const entry = this._cache.get(hash);
    if (!entry) {
      return null;
    }
    this._cache.delete(hash);
    this._cache.set(hash, entry);
    return entry;
  }
  set(query, document) {
    const hash = hashQuery(query);
    if (this._cache.size >= this._maxEntries && !this._cache.has(hash)) {
      const oldest = this._cache.keys().next().value;
      this._cache.delete(oldest);
    }
    this._cache.set(hash, document);
    return document;
  }
  parse(query) {
    const cached = this.get(query);
    if (cached) {
      return cached;
    }
    const document = parse(query);
    return this.set(query, document);
  }
  clear() {
    this._cache.clear();
  }
  get size() {
    return this._cache.size;
  }
}
