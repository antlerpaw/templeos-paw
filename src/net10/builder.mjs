import {
  GraphQLBoolean,
  GraphQLFloat,
  GraphQLID,
  GraphQLInt,
  GraphQLSchema,
  GraphQLString,
  directiveDefinition,
  enumType,
  inputObjectType,
  interfaceType,
  listOf,
  nonNull,
  objectType,
  scalarType,
  specifiedDirectives,
  unionType,
} from "./types.mjs";
import { buildSchema } from "./build-schema.mjs";
const BUILTINS = {
  String: GraphQLString,
  Int: GraphQLInt,
  Float: GraphQLFloat,
  Boolean: GraphQLBoolean,
  ID: GraphQLID,
};
export class SchemaBuilder {
  constructor() {
    this._types = new Map(Object.entries(BUILTINS));
    this._pending = new Map();
    this._directives = [];
    this._query = null;
    this._mutation = null;
    this._subscription = null;
    this._description = null;
  }
  description(text) {
    this._description = text;
    return this;
  }
  scalar(name, config = {}) {
    const type = scalarType({ name, ...config });
    this._types.set(name, type);
    return type;
  }
  enum(name, values, config = {}) {
    const type = enumType({ name, values, ...config });
    this._types.set(name, type);
    return type;
  }
  object(name, config = {}) {
    const builder = this;
    const type = objectType({
      name,
      description: config.description,
      interfaces: () => {
        return (config.interfaces ?? []).map((iface) => {
          return typeof iface === "string" ? builder.type(iface) : iface;
        });
      },
      fields: () => builder._resolveFields(config.fields ?? {}),
      isTypeOf: config.isTypeOf,
      resolveReference: config.resolveReference,
      keyFields: config.keyFields,
    });
    this._types.set(name, type);
    return type;
  }
  interface(name, config = {}) {
    const builder = this;
    const type = interfaceType({
      name,
      description: config.description,
      interfaces: () => {
        return (config.interfaces ?? []).map((iface) => {
          return typeof iface === "string" ? builder.type(iface) : iface;
        });
      },
      fields: () => builder._resolveFields(config.fields ?? {}),
      resolveType: config.resolveType,
    });
    this._types.set(name, type);
    return type;
  }
  union(name, config = {}) {
    const builder = this;
    const type = unionType({
      name,
      description: config.description,
      types: () => {
        return (config.types ?? []).map((member) => {
          return typeof member === "string" ? builder.type(member) : member;
        });
      },
      resolveType: config.resolveType,
    });
    this._types.set(name, type);
    return type;
  }
  input(name, config = {}) {
    const builder = this;
    const type = inputObjectType({
      name,
      description: config.description,
      isOneOf: config.isOneOf,
      fields: () => builder._resolveInputFields(config.fields ?? {}),
    });
    this._types.set(name, type);
    return type;
  }
  directive(name, config = {}) {
    const args = {};
    for (const [argName, argConfig] of Object.entries(config.args ?? {})) {
      args[argName] = {
        ...argConfig,
        type: this._resolveTypeRef(argConfig.type),
      };
    }
    const directive = directiveDefinition({
      name,
      description: config.description,
      locations: config.locations ?? ["FIELD"],
      args,
      isRepeatable: config.isRepeatable,
    });
    this._directives.push(directive);
    return directive;
  }
  query(nameOrType, config) {
    if (config !== undefined) {
      this._query = this.object(nameOrType, config);
    } else {
      this._query =
        typeof nameOrType === "string" ? this.type(nameOrType) : nameOrType;
    }
    return this;
  }
  mutation(nameOrType, config) {
    if (config !== undefined) {
      this._mutation = this.object(nameOrType, config);
    } else {
      this._mutation =
        typeof nameOrType === "string" ? this.type(nameOrType) : nameOrType;
    }
    return this;
  }
  subscription(nameOrType, config) {
    if (config !== undefined) {
      this._subscription = this.object(nameOrType, config);
    } else {
      this._subscription =
        typeof nameOrType === "string" ? this.type(nameOrType) : nameOrType;
    }
    return this;
  }
  type(name) {
    const type = this._types.get(name);
    if (!type) {
      throw new Error('Unknown type "' + name + '" in SchemaBuilder.');
    }
    return type;
  }
  hasType(name) {
    return this._types.has(name);
  }
  list(inner) {
    return listOf(this._resolveTypeRef(inner));
  }
  nonNull(inner) {
    return nonNull(this._resolveTypeRef(inner));
  }
  build() {
    if (!this._query) {
      if (this._types.has("Query")) {
        this._query = this._types.get("Query");
      } else {
        throw new Error("SchemaBuilder requires a query root type.");
      }
    }
    if (!this._mutation && this._types.has("Mutation")) {
      this._mutation = this._types.get("Mutation");
    }
    if (!this._subscription && this._types.has("Subscription")) {
      this._subscription = this._types.get("Subscription");
    }
    const extraTypes = [];
    for (const type of this._types.values()) {
      if (
        type !== this._query &&
        type !== this._mutation &&
        type !== this._subscription &&
        !Object.values(BUILTINS).includes(type)
      ) {
        extraTypes.push(type);
      }
    }
    const config = {
      query: this._query,
      mutation: this._mutation,
      subscription: this._subscription,
      types: extraTypes,
      description: this._description,
    };
    if (this._directives.length > 0) {
      config.directives = [...specifiedDirectives, ...this._directives];
    }
    return new GraphQLSchema(config);
  }
  _resolveTypeRef(ref) {
    if (typeof ref === "string") {
      return parseTypeRefString(ref, (name) => this.type(name));
    }
    return ref;
  }
  _resolveFields(fields) {
    const raw = typeof fields === "function" ? fields(this) : fields;
    const out = {};
    for (const [fieldName, fieldConfig] of Object.entries(raw)) {
      const args = {};
      for (const [argName, argConfig] of Object.entries(fieldConfig.args ?? {})) {
        args[argName] = {
          ...argConfig,
          type: this._resolveTypeRef(argConfig.type),
        };
      }
      out[fieldName] = {
        ...fieldConfig,
        type: this._resolveTypeRef(fieldConfig.type),
        args,
      };
    }
    return out;
  }
  _resolveInputFields(fields) {
    const raw = typeof fields === "function" ? fields(this) : fields;
    const out = {};
    for (const [fieldName, fieldConfig] of Object.entries(raw)) {
      out[fieldName] = {
        ...fieldConfig,
        type: this._resolveTypeRef(fieldConfig.type),
      };
    }
    return out;
  }
}
export function parseTypeRefString(ref, lookup) {
  const text = String(ref).trim();
  if (text.endsWith("!")) {
    return nonNull(parseTypeRefString(text.slice(0, -1), lookup));
  }
  if (text.startsWith("[") && text.endsWith("]")) {
    return listOf(parseTypeRefString(text.slice(1, -1), lookup));
  }
  return lookup(text);
}
export function makeExecutableSchema(options) {
  if (options.typeDefs) {
    return buildSchema(options.typeDefs, {
      resolvers: options.resolvers,
    });
  }
  if (options.schema) {
    return options.schema;
  }
  throw new Error("makeExecutableSchema requires typeDefs or schema.");
}
export function defineField(type, config = {}) {
  return { type, ...config };
}
export function defineArg(type, config = {}) {
  return { type, ...config };
}
export const t = Object.freeze({
  string: GraphQLString,
  int: GraphQLInt,
  float: GraphQLFloat,
  boolean: GraphQLBoolean,
  id: GraphQLID,
  list: listOf,
  nonNull,
  required: nonNull,
});
