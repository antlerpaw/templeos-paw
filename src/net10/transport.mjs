import { GraphQLError, formatError } from "./errors.mjs";
import { parse, getOperationAST } from "./parser.mjs";
import { validate } from "./validate.mjs";
import { execute, subscribe } from "./execute.mjs";
import { analyzeComplexity, PersistedQueryStore, QueryCache } from "./limits.mjs";
export function parseRequestBody(body, contentType) {
  if (body === null || body === undefined || body === "") {
    return null;
  }
  if (typeof body === "object") {
    return body;
  }
  const type = String(contentType ?? "").toLowerCase();
  if (type.includes("application/graphql")) {
    return { query: String(body) };
  }
  try {
    return JSON.parse(String(body));
  } catch {
    throw new GraphQLError("Request body is not valid JSON.", {
      extensions: { code: "BAD_REQUEST" },
    });
  }
}
export function parseQueryParams(url) {
  const parsed = new URL(url, "http://localhost");
  const params = {};
  for (const [key, value] of parsed.searchParams) {
    params[key] = value;
  }
  const request = {};
  if (params.query !== undefined) {
    request.query = params.query;
  }
  if (params.operationName !== undefined) {
    request.operationName = params.operationName || null;
  }
  if (params.variables !== undefined) {
    try {
      request.variables = JSON.parse(params.variables);
    } catch {
      throw new GraphQLError("Variables are invalid JSON.", {
        extensions: { code: "BAD_REQUEST" },
      });
    }
  }
  if (params.extensions !== undefined) {
    try {
      request.extensions = JSON.parse(params.extensions);
    } catch {
      throw new GraphQLError("Extensions are invalid JSON.", {
        extensions: { code: "BAD_REQUEST" },
      });
    }
  }
  return request;
}
export function normalizeRequest(raw) {
  if (!raw || typeof raw !== "object") {
    throw new GraphQLError("GraphQL request must be an object.", {
      extensions: { code: "BAD_REQUEST" },
    });
  }
  const query = raw.query ?? null;
  if (query !== null && typeof query !== "string") {
    throw new GraphQLError("Query must be a string.", {
      extensions: { code: "BAD_REQUEST" },
    });
  }
  let variables = raw.variables ?? null;
  if (typeof variables === "string") {
    try {
      variables = JSON.parse(variables);
    } catch {
      throw new GraphQLError("Variables are invalid JSON.", {
        extensions: { code: "BAD_REQUEST" },
      });
    }
  }
  if (variables !== null && (typeof variables !== "object" || Array.isArray(variables))) {
    throw new GraphQLError("Variables must be an object.", {
      extensions: { code: "BAD_REQUEST" },
    });
  }
  return {
    query,
    variables: variables ?? {},
    operationName: raw.operationName ?? null,
    extensions: raw.extensions ?? {},
  };
}
export function createGraphQLHandler(options) {
  const schema = options.schema;
  if (!schema) {
    throw new Error("createGraphQLHandler requires a schema.");
  }
  const persistedStore =
    options.persistedQueries === true
      ? new PersistedQueryStore()
      : options.persistedQueries instanceof PersistedQueryStore
        ? options.persistedQueries
        : null;
  const queryCache = options.queryCache ?? new QueryCache();
  const allowBatching = options.allowBatching ?? true;
  async function handleSingle(rawRequest, requestContext) {
    let request;
    try {
      request = normalizeRequest(rawRequest);
    } catch (error) {
      return {
        status: 400,
        result: { errors: [formatError(error)] },
      };
    }
    if (persistedStore) {
      try {
        const resolved = persistedStore.resolveRequest(request);
        request = { ...request, query: resolved.query };
      } catch (error) {
        const code = error.extensions ? error.extensions.code : null;
        return {
          status: code === "PERSISTED_QUERY_NOT_FOUND" ? 200 : 400,
          result: { errors: [formatError(error)] },
        };
      }
    }
    if (!request.query) {
      return {
        status: 400,
        result: {
          errors: [
            formatError(
              new GraphQLError("Must provide query string.", {
                extensions: { code: "BAD_REQUEST" },
              }),
            ),
          ],
        },
      };
    }
    let document;
    try {
      document = queryCache.parse(request.query);
    } catch (error) {
      return {
        status: 400,
        result: { errors: [formatError(error)] },
      };
    }
    const validationErrors = validate(schema, document, options.validationOptions);
    if (validationErrors.length > 0) {
      return {
        status: 400,
        result: {
          errors: validationErrors.map((error) => formatError(error)),
        },
      };
    }
    if (options.maxDepth !== undefined || options.maxComplexity !== undefined) {
      const analysis = analyzeComplexity(schema, document, {
        maxDepth: options.maxDepth,
        maxComplexity: options.maxComplexity,
        maxFieldCount: options.maxFieldCount,
        variableValues: request.variables,
        operationName: request.operationName,
        defaultFieldCost: options.defaultFieldCost,
        defaultListSize: options.defaultListSize,
      });
      if (analysis.errors.length > 0) {
        return {
          status: 400,
          result: {
            errors: analysis.errors.map((error) => formatError(error)),
          },
        };
      }
    }
    const operation = getOperationAST(document, request.operationName);
    if (operation && operation.operation === "subscription") {
      return {
        status: 400,
        result: {
          errors: [
            formatError(
              new GraphQLError(
                "Subscriptions are not supported over HTTP transport.",
                { extensions: { code: "BAD_REQUEST" } },
              ),
            ),
          ],
        },
      };
    }
    let contextValue = options.contextValue;
    if (typeof options.context === "function") {
      contextValue = await options.context(requestContext, request);
    } else if (options.context !== undefined) {
      contextValue = options.context;
    }
    let rootValue = options.rootValue;
    if (typeof options.rootValue === "function") {
      rootValue = options.rootValue(requestContext, request);
    }
    const result = await execute({
      schema,
      document,
      rootValue,
      contextValue,
      variableValues: request.variables,
      operationName: request.operationName,
      fieldResolver: options.fieldResolver,
      typeResolver: options.typeResolver,
    });
    let finalResult = result;
    if (typeof options.formatResult === "function") {
      finalResult = options.formatResult(result, requestContext, request);
    }
    const hasErrors = finalResult.errors && finalResult.errors.length > 0;
    const hasData = Object.hasOwn(finalResult, "data");
    return {
      status: hasErrors && !hasData ? 400 : 200,
      result: finalResult,
    };
  }
  async function handler(request) {
    const method = String(request.method ?? "POST").toUpperCase();
    const headers = normalizeHeaders(request.headers ?? {});
    if (method !== "GET" && method !== "POST") {
      return jsonResponse(405, {
        errors: [
          formatError(
            new GraphQLError("GraphQL only supports GET and POST requests.", {
              extensions: { code: "METHOD_NOT_ALLOWED" },
            }),
          ),
        ],
      });
    }
    let payload;
    try {
      if (method === "GET") {
        payload = parseQueryParams(request.url ?? "/graphql");
      } else {
        payload = parseRequestBody(
          request.body,
          headers["content-type"] ?? "application/json",
        );
      }
    } catch (error) {
      return jsonResponse(400, { errors: [formatError(error)] });
    }
    if (payload === null || payload === undefined) {
      return jsonResponse(400, {
        errors: [
          formatError(
            new GraphQLError("Must provide query string.", {
              extensions: { code: "BAD_REQUEST" },
            }),
          ),
        ],
      });
    }
    const requestContext = {
      method,
      url: request.url ?? "/graphql",
      headers,
      raw: request,
    };
    if (Array.isArray(payload)) {
      if (!allowBatching) {
        return jsonResponse(400, {
          errors: [
            formatError(
              new GraphQLError("Batching is not supported.", {
                extensions: { code: "BAD_REQUEST" },
              }),
            ),
          ],
        });
      }
      if (payload.length === 0) {
        return jsonResponse(400, {
          errors: [
            formatError(
              new GraphQLError("Batch must contain at least one operation.", {
                extensions: { code: "BAD_REQUEST" },
              }),
            ),
          ],
        });
      }
      const results = [];
      for (const item of payload) {
        const single = await handleSingle(item, requestContext);
        results.push(single.result);
      }
      return jsonResponse(200, results);
    }
    if (method === "GET") {
      const operationName = payload.operationName ?? null;
      if (payload.query) {
        try {
          const document = parse(payload.query);
          const operation = getOperationAST(document, operationName);
          if (operation && operation.operation !== "query") {
            return jsonResponse(405, {
              errors: [
                formatError(
                  new GraphQLError(
                    "GET supports only query operations.",
                    { extensions: { code: "METHOD_NOT_ALLOWED" } },
                  ),
                ),
              ],
            });
          }
        } catch (error) {
          return jsonResponse(400, { errors: [formatError(error)] });
        }
      }
    }
    const single = await handleSingle(payload, requestContext);
    return jsonResponse(single.status, single.result);
  }
  handler.persistedStore = persistedStore;
  handler.queryCache = queryCache;
  handler.schema = schema;
  return handler;
}
function normalizeHeaders(headers) {
  const out = {};
  if (headers && typeof headers.forEach === "function") {
    headers.forEach((value, key) => {
      out[String(key).toLowerCase()] = value;
    });
    return out;
  }
  for (const [key, value] of Object.entries(headers ?? {})) {
    out[String(key).toLowerCase()] = value;
  }
  return out;
}
export function jsonResponse(status, payload) {
  return {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify(payload),
  };
}
export function createInMemoryTransport(options) {
  const handler = createGraphQLHandler(options);
  return {
    handler,
    async execute(request) {
      const response = await handler({
        method: "POST",
        url: "/graphql",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request),
      });
      return JSON.parse(response.body);
    },
    async query(query, variables, operationName) {
      return this.execute({ query, variables, operationName });
    },
    async mutate(query, variables, operationName) {
      return this.execute({ query, variables, operationName });
    },
    async subscribe(request) {
      const document = parse(request.query);
      const validationErrors = validate(options.schema, document);
      if (validationErrors.length > 0) {
        return {
          errors: validationErrors.map((error) => formatError(error)),
        };
      }
      let contextValue = options.contextValue;
      if (typeof options.context === "function") {
        contextValue = await options.context({}, request);
      } else if (options.context !== undefined) {
        contextValue = options.context;
      }
      return subscribe({
        schema: options.schema,
        document,
        rootValue: options.rootValue,
        contextValue,
        variableValues: request.variables ?? {},
        operationName: request.operationName ?? null,
      });
    },
  };
}
export function createSubscriptionTransport(options) {
  const subscriptions = new Map();
  let nextId = 1;
  return {
    async subscribe(request, onNext, onError, onComplete) {
      const id = String(nextId);
      nextId += 1;
      const document = parse(request.query);
      const validationErrors = validate(options.schema, document);
      if (validationErrors.length > 0) {
        onError(validationErrors.map((error) => formatError(error)));
        return id;
      }
      const iteratorOrError = await subscribe({
        schema: options.schema,
        document,
        rootValue: options.rootValue,
        contextValue: options.contextValue,
        variableValues: request.variables ?? {},
        operationName: request.operationName ?? null,
      });
      if (iteratorOrError.errors) {
        onError(iteratorOrError.errors);
        return id;
      }
      const state = { cancelled: false, iterator: iteratorOrError };
      subscriptions.set(id, state);
      (async () => {
        try {
          for await (const result of iteratorOrError) {
            if (state.cancelled) {
              break;
            }
            onNext(result);
          }
          if (!state.cancelled && onComplete) {
            onComplete();
          }
        } catch (error) {
          if (!state.cancelled) {
            onError([formatError(error)]);
          }
        } finally {
          subscriptions.delete(id);
        }
      })();
      return id;
    },
    async unsubscribe(id) {
      const state = subscriptions.get(id);
      if (!state) {
        return false;
      }
      state.cancelled = true;
      subscriptions.delete(id);
      if (state.iterator && state.iterator.return) {
        await state.iterator.return();
      }
      return true;
    },
    get activeCount() {
      return subscriptions.size;
    },
  };
}
