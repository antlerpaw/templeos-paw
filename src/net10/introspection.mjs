import {
  GraphQLBoolean,
  GraphQLString,
  TypeKind,
  enumType,
  isAbstractType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
  isScalarType,
  isUnionType,
  listOf,
  nonNull,
  objectType,
} from "./types.mjs";
import { astFromValue } from "./values.mjs";
import { print } from "./printer.mjs";
let cachedTypes = null;
export function getIntrospectionTypes() {
  if (cachedTypes) {
    return cachedTypes;
  }
  const TypeKindEnum = enumType({
    name: "__TypeKind",
    description: "An enum describing what kind of type a given __Type is.",
    values: {
      SCALAR: { description: "Indicates this type is a scalar." },
      OBJECT: { description: "Indicates this type is an object." },
      INTERFACE: { description: "Indicates this type is an interface." },
      UNION: { description: "Indicates this type is a union." },
      ENUM: { description: "Indicates this type is an enum." },
      INPUT_OBJECT: {
        description: "Indicates this type is an input object.",
      },
      LIST: { description: "Indicates this type is a list." },
      NON_NULL: { description: "Indicates this type is a non-null." },
    },
  });
  const DirectiveLocationEnum = enumType({
    name: "__DirectiveLocation",
    description: "A Directive can be adjacent to many parts of the language.",
    values: {
      QUERY: {},
      MUTATION: {},
      SUBSCRIPTION: {},
      FIELD: {},
      FRAGMENT_DEFINITION: {},
      FRAGMENT_SPREAD: {},
      INLINE_FRAGMENT: {},
      VARIABLE_DEFINITION: {},
      SCHEMA: {},
      SCALAR: {},
      OBJECT: {},
      FIELD_DEFINITION: {},
      ARGUMENT_DEFINITION: {},
      INTERFACE: {},
      UNION: {},
      ENUM: {},
      ENUM_VALUE: {},
      INPUT_OBJECT: {},
      INPUT_FIELD_DEFINITION: {},
    },
  });
  const __Schema = objectType({
    name: "__Schema",
    description: "A GraphQL Schema defines the capabilities of a server.",
    fields: () => ({
      description: {
        type: GraphQLString,
        resolve: (schema) => schema.description ?? null,
      },
      types: {
        type: nonNull(listOf(nonNull(__Type))),
        resolve: (schema) => {
          const types = [...schema.getTypeMap().values()];
          const names = new Set(types.map((type) => type.name));
          for (const type of Object.values(getIntrospectionTypes())) {
            if (!names.has(type.name)) {
              types.push(type);
            }
          }
          return types;
        },
      },
      queryType: {
        type: nonNull(__Type),
        resolve: (schema) => schema.getQueryType(),
      },
      mutationType: {
        type: __Type,
        resolve: (schema) => schema.getMutationType(),
      },
      subscriptionType: {
        type: __Type,
        resolve: (schema) => schema.getSubscriptionType(),
      },
      directives: {
        type: nonNull(listOf(nonNull(__Directive))),
        resolve: (schema) => schema.getDirectives(),
      },
    }),
  });
  const __Type = objectType({
    name: "__Type",
    description: "The fundamental unit of any GraphQL Schema is the type.",
    fields: () => ({
      kind: {
        type: nonNull(TypeKindEnum),
        resolve: (type) => type.kind,
      },
      name: {
        type: GraphQLString,
        resolve: (type) => type.name ?? null,
      },
      description: {
        type: GraphQLString,
        resolve: (type) => type.description ?? null,
      },
      specifiedByURL: {
        type: GraphQLString,
        resolve: (type) => type.specifiedByURL ?? null,
      },
      fields: {
        type: listOf(nonNull(__Field)),
        args: {
          includeDeprecated: {
            type: GraphQLBoolean,
            defaultValue: false,
          },
        },
        resolve: (type, args) => {
          if (!isObjectType(type) && !isInterfaceType(type)) {
            return null;
          }
          const fields = [...type.getFields().values()];
          if (args.includeDeprecated) {
            return fields;
          }
          return fields.filter((field) => !field.deprecationReason);
        },
      },
      interfaces: {
        type: listOf(nonNull(__Type)),
        resolve: (type) => {
          if (!isObjectType(type) && !isInterfaceType(type)) {
            return null;
          }
          return type.getInterfaces();
        },
      },
      possibleTypes: {
        type: listOf(nonNull(__Type)),
        resolve: (type, args, context, info) => {
          if (!isAbstractType(type)) {
            return null;
          }
          return info.schema.getPossibleTypes(type);
        },
      },
      enumValues: {
        type: listOf(nonNull(__EnumValue)),
        args: {
          includeDeprecated: {
            type: GraphQLBoolean,
            defaultValue: false,
          },
        },
        resolve: (type, args) => {
          if (!isEnumType(type)) {
            return null;
          }
          const values = [...type.values.values()];
          if (args.includeDeprecated) {
            return values;
          }
          return values.filter((value) => !value.deprecationReason);
        },
      },
      inputFields: {
        type: listOf(nonNull(__InputValue)),
        args: {
          includeDeprecated: {
            type: GraphQLBoolean,
            defaultValue: false,
          },
        },
        resolve: (type, args) => {
          if (!isInputObjectType(type)) {
            return null;
          }
          const fields = [...type.getFields().values()];
          if (args.includeDeprecated) {
            return fields;
          }
          return fields.filter((field) => !field.deprecationReason);
        },
      },
      ofType: {
        type: __Type,
        resolve: (type) => type.ofType ?? null,
      },
      isOneOf: {
        type: GraphQLBoolean,
        resolve: (type) => {
          if (!isInputObjectType(type)) {
            return null;
          }
          return !!type.isOneOf;
        },
      },
    }),
  });
  const __Field = objectType({
    name: "__Field",
    description: "Object and Interface types are described by a list of Fields.",
    fields: () => ({
      name: {
        type: nonNull(GraphQLString),
        resolve: (field) => field.name,
      },
      description: {
        type: GraphQLString,
        resolve: (field) => field.description ?? null,
      },
      args: {
        type: nonNull(listOf(nonNull(__InputValue))),
        args: {
          includeDeprecated: {
            type: GraphQLBoolean,
            defaultValue: false,
          },
        },
        resolve: (field, args) => {
          const values = [...field.args.values()];
          if (args.includeDeprecated) {
            return values;
          }
          return values.filter((arg) => !arg.deprecationReason);
        },
      },
      type: {
        type: nonNull(__Type),
        resolve: (field) => field.type,
      },
      isDeprecated: {
        type: nonNull(GraphQLBoolean),
        resolve: (field) => !!field.deprecationReason,
      },
      deprecationReason: {
        type: GraphQLString,
        resolve: (field) => field.deprecationReason ?? null,
      },
    }),
  });
  const __InputValue = objectType({
    name: "__InputValue",
    description: "Arguments and Input Object fields are represented as Input Values.",
    fields: () => ({
      name: {
        type: nonNull(GraphQLString),
        resolve: (value) => value.name,
      },
      description: {
        type: GraphQLString,
        resolve: (value) => value.description ?? null,
      },
      type: {
        type: nonNull(__Type),
        resolve: (value) => value.type,
      },
      defaultValue: {
        type: GraphQLString,
        resolve: (value) => {
          if (value.defaultValue === undefined) {
            return null;
          }
          const ast = astFromValue(value.defaultValue, value.type);
          if (!ast) {
            return null;
          }
          return print(ast);
        },
      },
      isDeprecated: {
        type: nonNull(GraphQLBoolean),
        resolve: (value) => !!value.deprecationReason,
      },
      deprecationReason: {
        type: GraphQLString,
        resolve: (value) => value.deprecationReason ?? null,
      },
    }),
  });
  const __EnumValue = objectType({
    name: "__EnumValue",
    description: "One possible value for a given Enum.",
    fields: () => ({
      name: {
        type: nonNull(GraphQLString),
        resolve: (value) => value.name,
      },
      description: {
        type: GraphQLString,
        resolve: (value) => value.description ?? null,
      },
      isDeprecated: {
        type: nonNull(GraphQLBoolean),
        resolve: (value) => !!value.deprecationReason,
      },
      deprecationReason: {
        type: GraphQLString,
        resolve: (value) => value.deprecationReason ?? null,
      },
    }),
  });
  const __Directive = objectType({
    name: "__Directive",
    description: "A Directive provides a way to describe alternate runtime execution.",
    fields: () => ({
      name: {
        type: nonNull(GraphQLString),
        resolve: (directive) => directive.name,
      },
      description: {
        type: GraphQLString,
        resolve: (directive) => directive.description ?? null,
      },
      locations: {
        type: nonNull(listOf(nonNull(DirectiveLocationEnum))),
        resolve: (directive) => directive.locations,
      },
      args: {
        type: nonNull(listOf(nonNull(__InputValue))),
        args: {
          includeDeprecated: {
            type: GraphQLBoolean,
            defaultValue: false,
          },
        },
        resolve: (directive, args) => {
          const values = [...directive.args.values()];
          if (args.includeDeprecated) {
            return values;
          }
          return values.filter((arg) => !arg.deprecationReason);
        },
      },
      isRepeatable: {
        type: nonNull(GraphQLBoolean),
        resolve: (directive) => !!directive.isRepeatable,
      },
    }),
  });
  cachedTypes = {
    __Schema,
    __Type,
    __Field,
    __InputValue,
    __EnumValue,
    __Directive,
    __TypeKind: TypeKindEnum,
    __DirectiveLocation: DirectiveLocationEnum,
  };
  return cachedTypes;
}
export const SchemaMetaFieldDef = {
  name: "__schema",
  description: "Access the current type schema of this server.",
  type: null,
  args: new Map(),
  resolve: (source, args, context, info) => info.schema,
};
export const TypeMetaFieldDef = {
  name: "__type",
  description: "Request the type information of a single type.",
  type: null,
  args: null,
  resolve: (source, args, context, info) => {
    const found = info.schema.getType(args.name);
    if (found) {
      return found;
    }
    return getIntrospectionTypes()[args.name] ?? null;
  },
};
export const TypeNameMetaFieldDef = {
  name: "__typename",
  description: "The name of the current Object type at runtime.",
  type: null,
  args: new Map(),
  resolve: (source, args, context, info) => info.parentType.name,
};
export function getMetaFieldDef(schema, parentType, fieldName) {
  const types = getIntrospectionTypes();
  if (fieldName === "__typename") {
    return {
      ...TypeNameMetaFieldDef,
      type: nonNull(GraphQLString),
    };
  }
  if (fieldName === "__schema" && parentType === schema.getQueryType()) {
    return {
      ...SchemaMetaFieldDef,
      type: nonNull(types.__Schema),
    };
  }
  if (fieldName === "__type" && parentType === schema.getQueryType()) {
    return {
      ...TypeMetaFieldDef,
      type: types.__Type,
      args: new Map([
        [
          "name",
          {
            name: "name",
            description: null,
            type: nonNull(GraphQLString),
            defaultValue: undefined,
            deprecationReason: null,
          },
        ],
      ]),
    };
  }
  return null;
}
export function isMetaFieldName(name) {
  return name === "__schema" || name === "__type" || name === "__typename";
}
export const introspectionQuery = `
query IntrospectionQuery {
  __schema {
    description
    queryType { name }
    mutationType { name }
    subscriptionType { name }
    types {
      ...FullType
    }
    directives {
      name
      description
      locations
      isRepeatable
      args(includeDeprecated: true) {
        ...InputValue
      }
    }
  }
}
fragment FullType on __Type {
  kind
  name
  description
  specifiedByURL
  fields(includeDeprecated: true) {
    name
    description
    args(includeDeprecated: true) {
      ...InputValue
    }
    type {
      ...TypeRef
    }
    isDeprecated
    deprecationReason
  }
  inputFields(includeDeprecated: true) {
    ...InputValue
  }
  interfaces {
    ...TypeRef
  }
  enumValues(includeDeprecated: true) {
    name
    description
    isDeprecated
    deprecationReason
  }
  possibleTypes {
    ...TypeRef
  }
  isOneOf
}
fragment InputValue on __InputValue {
  name
  description
  type { ...TypeRef }
  defaultValue
  isDeprecated
  deprecationReason
}
fragment TypeRef on __Type {
  kind
  name
  ofType {
    kind
    name
    ofType {
      kind
      name
      ofType {
        kind
        name
        ofType {
          kind
          name
          ofType {
            kind
            name
            ofType {
              kind
              name
              ofType {
                kind
                name
              }
            }
          }
        }
      }
    }
  }
}
`.trim();
export function typeKindOf(type) {
  if (isScalarType(type)) {
    return TypeKind.SCALAR;
  }
  if (isObjectType(type)) {
    return TypeKind.OBJECT;
  }
  if (isInterfaceType(type)) {
    return TypeKind.INTERFACE;
  }
  if (isUnionType(type)) {
    return TypeKind.UNION;
  }
  if (isEnumType(type)) {
    return TypeKind.ENUM;
  }
  if (isInputObjectType(type)) {
    return TypeKind.INPUT_OBJECT;
  }
  return type.kind;
}

export function lookupType(schema, name) {
  const found = schema.getType(name);
  if (found) {
    return found;
  }
  return getIntrospectionTypes()[name] ?? null;
}
