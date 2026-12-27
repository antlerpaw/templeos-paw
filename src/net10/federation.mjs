import { GraphQLError } from "./errors.mjs";
import { buildSchema } from "./build-schema.mjs";
import { printSchema } from "./printer.mjs";
import {
  GraphQLString,
  directiveDefinition,
  inputObjectType,
  interfaceType,
  listOf,
  nonNull,
  objectType,
  scalarType,
  unionType,
} from "./types.mjs";
import { GraphQLSchema } from "./types.mjs";
export const AnyScalar = scalarType({
  name: "_Any",
  description: "Federation entity representation.",
  serialize: (value) => value,
  parseValue: (value) => value,
  parseLiteral(node) {
    if (node.kind === "ObjectValue") {
      const out = {};
      for (const field of node.fields) {
        out[field.name.value] = literalToJS(field.value);
      }
      return out;
    }
    return literalToJS(node);
  },
});
function literalToJS(node) {
  switch (node.kind) {
    case "StringValue":
    case "EnumValue":
      return node.value;
    case "IntValue":
      return parseInt(node.value, 10);
    case "FloatValue":
      return parseFloat(node.value);
    case "BooleanValue":
      return node.value;
    case "NullValue":
      return null;
    case "ListValue":
      return node.values.map(literalToJS);
    case "ObjectValue": {
      const out = {};
      for (const field of node.fields) {
        out[field.name.value] = literalToJS(field.value);
      }
      return out;
    }
    default:
      return null;
  }
}
export const FieldSetScalar = scalarType({
  name: "FieldSet",
  description: "Federation field set.",
  serialize: (value) => String(value),
  parseValue: (value) => String(value),
  parseLiteral: (node) => node.value,
});
export const KeyDirective = directiveDefinition({
  name: "key",
  description: "Designates an object type as a federation entity.",
  locations: ["OBJECT", "INTERFACE"],
  isRepeatable: true,
  args: {
    fields: { type: nonNull(FieldSetScalar) },
    resolvable: { type: scalarType({ name: "_FedBool", serialize: Boolean, parseValue: Boolean, parseLiteral: (n) => n.value }) },
  },
});
export function parseFieldSet(fieldSet) {
  const text = String(fieldSet);
  let position = 0;
  function skipSpaces() {
    while (position < text.length && /\s/.test(text[position])) {
      position += 1;
    }
  }
  function parseFields() {
    const fields = [];
    for (;;) {
      skipSpaces();
      if (position >= text.length || text[position] === "}") {
        break;
      }
      const nameMatch = /^[_A-Za-z][_0-9A-Za-z]*/.exec(text.slice(position));
      if (!nameMatch) {
        throw new GraphQLError(
          "Invalid FieldSet at position " + position + ": " + fieldSet,
        );
      }
      const name = nameMatch[0];
      position += name.length;
      skipSpaces();
      let subFields = [];
      if (text[position] === "{") {
        position += 1;
        subFields = parseFields();
        skipSpaces();
        if (text[position] !== "}") {
          throw new GraphQLError("Invalid FieldSet, expected }: " + fieldSet);
        }
        position += 1;
      }
      fields.push({ name, subFields });
    }
    return fields;
  }
  const fields = parseFields();
  skipSpaces();
  if (position < text.length) {
    throw new GraphQLError("Invalid FieldSet: " + fieldSet);
  }
  return fields;
}
export function extractKey(entity, keyFields) {
  const key = {};
  for (const fieldSet of keyFields ?? []) {
    for (const field of parseFieldSet(fieldSet)) {
      key[field.name] = entity ? entity[field.name] : undefined;
    }
  }
  return key;
}
export function getEntityTypes(schema) {
  const entities = [];
  for (const type of schema.getTypeMap().values()) {
    if (type.kind === "OBJECT" && type.keyFields && type.keyFields.length > 0) {
      entities.push(type);
    }
  }
  return entities;
}
export function buildFederatedSchema(options) {
  const baseSchema =
    typeof options.typeDefs === "string"
      ? buildSchema(options.typeDefs, { resolvers: options.resolvers })
      : options.schema;
  if (!baseSchema) {
    throw new Error("buildFederatedSchema requires typeDefs or schema.");
  }
  const entities = getEntityTypes(baseSchema);
  const entityResolvers = options.entityResolvers ?? {};
  for (const entity of entities) {
    if (!entity.resolveReference && entityResolvers[entity.name]) {
      entity.resolveReference = entityResolvers[entity.name];
    }
  }
  const queryType = baseSchema.getQueryType();
  const originalFields = queryType ? queryType.getFields() : new Map();
  const ServiceType = objectType({
    name: "_Service",
    description: "Federation service metadata.",
    fields: {
      sdl: {
        type: GraphQLString,
        resolve: () => printSchema(baseSchema),
      },
    },
  });
  let EntityUnion = null;
  if (entities.length > 0) {
    EntityUnion = unionType({
      name: "_Entity",
      types: entities,
      resolveType(value) {
        if (value && typeof value.__typename === "string") {
          return value.__typename;
        }
        return null;
      },
    });
  }
  const fields = {};
  for (const [name, field] of originalFields) {
    const args = {};
    for (const [argName, arg] of field.args) {
      args[argName] = {
        type: arg.type,
        description: arg.description,
        defaultValue: arg.defaultValue,
      };
    }
    fields[name] = {
      type: field.type,
      description: field.description,
      args,
      resolve: field.resolve,
      subscribe: field.subscribe,
      deprecationReason: field.deprecationReason,
      complexity: field.complexity,
    };
  }
  fields._service = {
    type: ServiceType,
    resolve: () => ({}),
  };
  if (EntityUnion) {
    fields._entities = {
      type: nonNull(listOf(EntityUnion)),
      args: {
        representations: {
          type: nonNull(listOf(nonNull(AnyScalar))),
        },
      },
      resolve: async (source, args, context, info) => {
        return resolveEntities(
          baseSchema,
          args.representations,
          context,
          info,
        );
      },
    };
  }
  const federatedQuery = objectType({
    name: queryType ? queryType.name : "Query",
    description: queryType ? queryType.description : null,
    fields,
  });
  const extraTypes = [ServiceType];
  if (EntityUnion) {
    extraTypes.push(EntityUnion);
  }
  for (const type of baseSchema.getTypeMap().values()) {
    if (type !== queryType) {
      extraTypes.push(type);
    }
  }
  const directives = [...baseSchema.getDirectives()];
  if (!directives.some((directive) => directive.name === "key")) {
    directives.push(
      directiveDefinition({
        name: "key",
        locations: ["OBJECT", "INTERFACE"],
        isRepeatable: true,
        args: {
          fields: { type: nonNull(FieldSetScalar) },
        },
      }),
    );
  }
  const schema = new GraphQLSchema({
    query: federatedQuery,
    mutation: baseSchema.getMutationType(),
    subscription: baseSchema.getSubscriptionType(),
    types: extraTypes,
    directives,
    description: baseSchema.description,
  });
  schema.federation = {
    entities: entities.map((entity) => ({
      name: entity.name,
      keyFields: entity.keyFields,
    })),
    sdl: printSchema(baseSchema),
  };
  return schema;
}
export async function resolveEntities(schema, representations, context, info) {
  const results = [];
  for (const representation of representations) {
    const typename = representation ? representation.__typename : null;
    if (!typename) {
      throw new GraphQLError(
        "Entity representation must include __typename.",
        { extensions: { code: "BAD_USER_INPUT" } },
      );
    }
    const type = schema.getType(typename);
    if (!type) {
      throw new GraphQLError(
        'Unknown entity type "' + typename + '".',
        { extensions: { code: "BAD_USER_INPUT" } },
      );
    }
    if (!type.resolveReference) {
      const fallback = { ...representation };
      results.push(fallback);
      continue;
    }
    const resolved = type.resolveReference(representation, context, info);
    const awaited =
      resolved && typeof resolved.then === "function"
        ? await resolved
        : resolved;
    if (awaited === null || awaited === undefined) {
      results.push(null);
      continue;
    }
    if (typeof awaited === "object" && !awaited.__typename) {
      results.push({ ...awaited, __typename: typename });
    } else {
      results.push(awaited);
    }
  }
  return results;
}
export function createEntityResolver(lookup) {
  return async (representation, context) => {
    const result = lookup(representation, context);
    return result && typeof result.then === "function" ? await result : result;
  };
}
export function entityReference(typename, key) {
  return { __typename: typename, ...key };
}
export class FederationGatewayLite {
  constructor(subgraphs) {
    this.subgraphs = new Map();
    for (const subgraph of subgraphs ?? []) {
      this.addSubgraph(subgraph);
    }
  }
  addSubgraph(subgraph) {
    if (!subgraph.name || !subgraph.schema) {
      throw new Error("Subgraph requires name and schema.");
    }
    this.subgraphs.set(subgraph.name, subgraph);
    return this;
  }
  getSubgraph(name) {
    return this.subgraphs.get(name) ?? null;
  }
  listEntities() {
    const out = [];
    for (const subgraph of this.subgraphs.values()) {
      for (const entity of getEntityTypes(subgraph.schema)) {
        out.push({
          subgraph: subgraph.name,
          type: entity.name,
          keyFields: entity.keyFields,
        });
      }
    }
    return out;
  }
  async resolveEntity(typename, representation, context) {
    for (const subgraph of this.subgraphs.values()) {
      const type = subgraph.schema.getType(typename);
      if (type && type.resolveReference) {
        const result = type.resolveReference(
          { __typename: typename, ...representation },
          context,
          null,
        );
        const awaited =
          result && typeof result.then === "function" ? await result : result;
        if (awaited) {
          return { subgraph: subgraph.name, entity: awaited };
        }
      }
    }
    return null;
  }
  serviceSDL(name) {
    const subgraph = this.getSubgraph(name);
    if (!subgraph) {
      return null;
    }
    return printSchema(subgraph.schema);
  }
}
export { interfaceType, inputObjectType };
