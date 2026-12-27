import { test } from "node:test";
import assert from "node:assert/strict";
import * as g from "../src/net10/index.mjs";

const SDL = `
  scalar DateTime @specifiedBy(url: "https://example.com/datetime")
  enum Role { ADMIN USER GUEST @deprecated(reason: "old") }
  interface Node { id: ID! }
  type User implements Node {
    id: ID!
    name: String!
    role: Role!
    friends(first: Int = 10): [User!]!
    createdAt: DateTime
    secret: String @deprecated(reason: "nope")
  }
  type Org implements Node { id: ID! title: String! }
  union SearchResult = User | Org
  input UserFilter { role: Role, nameContains: String, limit: Int = 5 }
  input CreateUserInput { name: String!, role: Role = USER }
  type Query {
    hello(name: String = "world"): String!
    user(id: ID!): User
    users(filter: UserFilter): [User!]!
    node(id: ID!): Node
    search: [SearchResult!]!
    boom: String
    boomNN: String!
    count: Int!
  }
  type Mutation {
    createUser(input: CreateUserInput!): User!
    inc(by: Int = 1): Int!
  }
  type Subscription { counter: Int! tick: String! }
`;
function makeSchema() {
  const users = [
    { __typename: "User", id: "1", name: "Ada", role: "ADMIN", createdAt: new Date("2026-01-01T00:00:00Z") },
    { __typename: "User", id: "2", name: "Bob", role: "USER", createdAt: null },
  ];
  let counter = 0;
  const schema = g.buildSchema(SDL, {
    resolvers: {
      DateTime: {
        serialize: (v) => (v instanceof Date ? v.toISOString() : String(v)),
        parseValue: (v) => new Date(v),
        parseLiteral: (node) => new Date(node.value),
      },
      Node: { __resolveType: (v) => v.__typename },
      SearchResult: { __resolveType: (v) => v.__typename },
      User: {
        friends: (parent, args) => users.filter((u) => u.id !== parent.id).slice(0, args.first),
      },
      Query: {
        hello: (_, args) => "hello " + args.name,
        user: (_, args) => users.find((u) => u.id === args.id) ?? null,
        users: (_, args) => {
          let out = users;
          if (args.filter?.role) out = out.filter((u) => u.role === args.filter.role);
          if (args.filter?.nameContains) out = out.filter((u) => u.name.includes(args.filter.nameContains));
          return out.slice(0, args.filter?.limit ?? 5);
        },
        node: (_, args) =>
          args.id === "o1"
            ? { __typename: "Org", id: "o1", title: "Antler" }
            : users.find((u) => u.id === args.id) ?? null,
        search: () => [users[0], { __typename: "Org", id: "o1", title: "Antler" }],
        boom: () => { throw new Error("kaput"); },
        boomNN: () => { throw new Error("kaputNN"); },
        count: () => counter,
      },
      Mutation: {
        createUser: (_, args) => ({ __typename: "User", id: "99", name: args.input.name, role: args.input.role, createdAt: null }),
        inc: (_, args) => { counter += args.by; return counter; },
      },
      Subscription: {
        counter: {
          subscribe: async function* () { yield 1; yield 2; yield 3; },
          resolve: (v) => v,
        },
        tick: {
          subscribe: async function* () { yield { tick: "a" }; yield { tick: "b" }; },
        },
      },
    },
  });
  return { schema, users };
}

test("lexer tokenizes names numbers strings block strings", () => {
  const { tokens } = g.tokenize('{ a(b: -1.5e3, c: "x\\n\\u0041", d: """hi\n  there""") } # comment');
  const kinds = tokens.map((t) => t.kind);
  assert.ok(kinds.includes("Float"));
  const str = tokens.find((t) => t.kind === "String");
  assert.equal(str.value, "x\nA");
  const block = tokens.find((t) => t.kind === "BlockString");
  assert.equal(block.value, "hi\nthere");
});

test("lexer rejects bad number and single quotes with location", () => {
  assert.throws(() => g.tokenize("{ a(b: 01) }"), /Invalid number/);
  assert.throws(() => g.parse("{ a(b: 'x') }"), /single quote/);
  try {
    g.parse("{\n  a(\n}");
    assert.fail("should throw");
  } catch (error) {
    assert.equal(error.locations[0].line, 3);
    assert.equal(error.extensions.code, "GRAPHQL_PARSE_FAILED");
  }
});

test("parser operations fragments variables directives aliases", () => {
  const doc = g.parse("query Q($id: ID! = \"1\") @cached { me: user(id: $id) { ...U } } fragment U on User { id name }");
  const op = g.getOperationAST(doc, "Q");
  assert.equal(op.operation, "query");
  assert.equal(op.variableDefinitions[0].variable.name.value, "id");
  assert.equal(op.selectionSet.selections[0].alias.value, "me");
  assert.equal(g.getFragmentAST(doc, "U").typeCondition.name.value, "User");
  assert.match(g.print(doc), /fragment U on User/);
  assert.equal(g.stripIgnoredCharacters("{  a , b } # hi"), "{a b}");
});

test("parser SDL all definition kinds and print roundtrip", () => {
  const doc = g.parse(SDL + '\n directive @tag(name: String!) repeatable on FIELD_DEFINITION | OBJECT\n extend type Query { extra: Int }');
  const kinds = new Set(doc.definitions.map((d) => d.kind));
  for (const kind of ["ScalarTypeDefinition", "EnumTypeDefinition", "InterfaceTypeDefinition", "ObjectTypeDefinition", "UnionTypeDefinition", "InputObjectTypeDefinition", "DirectiveDefinition", "ObjectTypeExtension"]) {
    assert.ok(kinds.has(kind), kind);
  }
  const printed = g.print(doc);
  assert.match(printed, /union SearchResult = User \| Org/);
  assert.match(printed, /directive @tag\(name: String!\) repeatable on/);
  const reparsed = g.parse(printed);
  assert.equal(reparsed.definitions.length, doc.definitions.length);
});

test("basic query defaults aliases fragments inline", async () => {
  const { schema } = makeSchema();
  const result = await g.graphql({
    schema,
    source: `{ greeting: hello user(id: "1") { id name role createdAt friends { name } ... on User { __typename } } }`,
  });
  assert.equal(result.errors, undefined);
  assert.equal(result.data.greeting, "hello world");
  assert.equal(result.data.user.role, "ADMIN");
  assert.equal(result.data.user.createdAt, "2026-01-01T00:00:00.000Z");
  assert.deepEqual(result.data.user.friends, [{ name: "Bob" }]);
  assert.equal(result.data.user.__typename, "User");
});

test("variables coercion input objects enums lists", async () => {
  const { schema } = makeSchema();
  const result = await g.graphql({
    schema,
    source: "query($f: UserFilter) { users(filter: $f) { name } }",
    variableValues: { f: { role: "USER", limit: 1 } },
  });
  assert.deepEqual(result.data.users, [{ name: "Bob" }]);
  const bad = await g.graphql({
    schema,
    source: "query($id: ID!) { user(id: $id) { id } }",
    variableValues: {},
  });
  assert.match(bad.errors[0].message, /was not provided/);
  const badEnum = await g.graphql({
    schema,
    source: "query($f: UserFilter) { users(filter: $f) { name } }",
    variableValues: { f: { role: "NOPE" } },
  });
  assert.match(badEnum.errors[0].message, /does not exist/);
});

test("mutation serial and input defaults", async () => {
  const { schema } = makeSchema();
  const result = await g.graphql({
    schema,
    source: `mutation { a: inc(by: 2) b: inc createUser(input: { name: "Cid" }) { id name role } }`,
  });
  assert.equal(result.data.a, 2);
  assert.equal(result.data.b, 3);
  assert.deepEqual(result.data.createUser, { id: "99", name: "Cid", role: "USER" });
});

test("interface and union resolveType", async () => {
  const { schema } = makeSchema();
  const node = await g.graphql({
    schema,
    source: `{ node(id: "o1") { id ... on Org { title } ... on User { name } } }`,
  });
  assert.deepEqual(node.data.node, { id: "o1", title: "Antler" });
  const search = await g.graphql({
    schema,
    source: `{ search { __typename ... on User { name } ... on Org { title } } }`,
  });
  assert.deepEqual(search.data.search, [
    { __typename: "User", name: "Ada" },
    { __typename: "Org", title: "Antler" },
  ]);
});

test("skip include directives with variables", async () => {
  const { schema } = makeSchema();
  const source = "query($show: Boolean!) { hello @include(if: $show) count @skip(if: $show) }";
  const shown = await g.graphql({ schema, source, variableValues: { show: true } });
  assert.deepEqual(shown.data, { hello: "hello world" });
  const hidden = await g.graphql({ schema, source, variableValues: { show: false } });
  assert.deepEqual(hidden.data, { count: 0 });
});

test("field errors have path and locations, non-null propagates", async () => {
  const { schema } = makeSchema();
  const nullable = await g.graphql({ schema, source: "{ boom hello }" });
  assert.equal(nullable.data.boom, null);
  assert.equal(nullable.data.hello, "hello world");
  assert.deepEqual(nullable.errors[0].path, ["boom"]);
  assert.ok(nullable.errors[0].locations[0].line >= 1);
  const nonNull = await g.graphql({ schema, source: "{ boomNN hello }" });
  assert.equal(nonNull.data, null);
  assert.match(nonNull.errors[0].message, /kaputNN/);
});

test("validation catches unknown field argument fragment variable", () => {
  const { schema } = makeSchema();
  const cases = [
    ["{ nope }", /Cannot query field "nope"/],
    ['{ user(id: "1", bogus: 2) { id } }', /Unknown argument "bogus"/],
    ["{ user { id } }", /argument "id" .* is required/],
    ["{ ...Missing }", /Unknown fragment "Missing"/],
    ["query($unused: Int) { hello }", /never used/],
    ["{ user(id: $nope) { id } }", /is not defined/],
    ["{ hello { sub } }", /must not have a selection/],
    ["{ user(id: \"1\") }", /must have a selection/],
    ["{ hello @nope }", /Unknown directive "@nope"/],
    ["{ hello @skip }", /argument "if" .* is required/],
    ["query($id: Int) { user(id: $id) { id } }", /used in position expecting/],
    ["{ a: hello a: count }", /conflict/],
    ["fragment F on Query { ...F } query { ...F }", /within itself/],
    ["{ users(filter: { role: NOPE }) { id } }", /does not exist/],
    ["{ user(id: \"1\") { ... on Org { title } } }", /can never be of type/],
    ["subscription { counter tick }", /only one top level field/],
  ];
  for (const [source, pattern] of cases) {
    const errors = g.validate(schema, g.parse(source));
    assert.ok(errors.length > 0, source);
    assert.match(errors.map((e) => e.message).join("\n"), pattern, source);
  }
});

test("validation suggestion for typo field", () => {
  const { schema } = makeSchema();
  const errors = g.validate(schema, g.parse("{ helo }"));
  assert.match(errors[0].message, /Did you mean "hello"/);
});

test("introspection __schema __type __typename and full query", async () => {
  const { schema } = makeSchema();
  const result = await g.graphql({
    schema,
    source: `{ __schema { queryType { name } mutationType { name } directives { name locations } }
               __type(name: "User") { kind name fields { name type { kind name ofType { kind name } } } interfaces { name } }
               roleType: __type(name: "Role") { enumValues { name isDeprecated } } }`,
  });
  assert.equal(result.errors, undefined, JSON.stringify(result.errors));
  assert.equal(result.data.__schema.queryType.name, "Query");
  assert.ok(result.data.__schema.directives.some((d) => d.name === "skip"));
  assert.equal(result.data.__type.kind, "OBJECT");
  assert.ok(result.data.__type.fields.some((f) => f.name === "friends"));
  const full = await g.graphql({ schema, source: g.introspectionQuery });
  assert.equal(full.errors, undefined, JSON.stringify(full.errors));
  const typeNames = full.data.__schema.types.map((t) => t.name);
  assert.ok(typeNames.includes("__Type"));
  assert.ok(typeNames.includes("User"));
});

test("printSchema SDL output", () => {
  const { schema } = makeSchema();
  const sdl = g.printSchema(schema);
  assert.match(sdl, /type User implements Node/);
  assert.match(sdl, /union SearchResult = Org \| User|union SearchResult = User \| Org/);
  assert.match(sdl, /input UserFilter/);
  assert.match(sdl, /scalar DateTime @specifiedBy/);
  assert.match(sdl, /secret: String @deprecated/);
  const rebuilt = g.buildSchema(sdl);
  assert.ok(rebuilt.getType("User"));
});

test("programmatic schema builder types", async () => {
  const builder = new g.SchemaBuilder();
  const Status = builder.enum("Status", { ON: { value: 1 }, OFF: { value: 0 } });
  builder.object("Item", {
    fields: {
      id: { type: "ID!" },
      status: { type: Status },
      tags: { type: "[String!]!" },
    },
  });
  builder.query("Query", {
    fields: {
      item: {
        type: "Item",
        args: { id: { type: "ID!" } },
        resolve: (_, args) => ({ id: args.id, status: 1, tags: ["x"] }),
      },
    },
  });
  const schema = builder.build();
  const result = await g.graphql({ schema, source: '{ item(id: "7") { id status tags } }' });
  assert.deepEqual(result.data.item, { id: "7", status: "ON", tags: ["x"] });
});

test("custom scalar and enum internal values programmatic", async () => {
  const Odd = g.scalarType({
    name: "Odd",
    serialize: (v) => v,
    parseValue: (v) => {
      if (v % 2 === 0) throw new Error("not odd");
      return v;
    },
    parseLiteral: (node) => parseInt(node.value, 10),
  });
  const Query = g.objectType({
    name: "Query",
    fields: { echo: { type: Odd, args: { v: { type: Odd } }, resolve: (_, a) => a.v } },
  });
  const schema = new g.GraphQLSchema({ query: Query });
  assert.equal((await g.graphql({ schema, source: "{ echo(v: 3) }" })).data.echo, 3);
  const bad = await g.graphql({
    schema,
    source: "query($v: Odd) { echo(v: $v) }",
    variableValues: { v: 4 },
  });
  assert.match(bad.errors[0].message, /not odd/);
});

test("subscription async iterator events", async () => {
  const { schema } = makeSchema();
  const stream = await g.graphql({ schema, source: "subscription { counter }" });
  const seen = [];
  for await (const event of stream) seen.push(event.data.counter);
  assert.deepEqual(seen, [1, 2, 3]);
  const ticks = await g.subscribe({ schema, document: g.parse("subscription { tick }") });
  const tickValues = [];
  for await (const event of ticks) tickValues.push(event.data.tick);
  assert.deepEqual(tickValues, ["a", "b"]);
});

test("dataloader batches caches primes clears errors", async () => {
  const batches = [];
  const loader = new g.DataLoader(async (keys) => {
    batches.push([...keys]);
    return keys.map((k) => (k === "bad" ? new Error("nope") : "v" + k));
  });
  const [a, b, a2] = await Promise.all([loader.load("1"), loader.load("2"), loader.load("1")]);
  assert.deepEqual([a, b, a2], ["v1", "v2", "v1"]);
  assert.deepEqual(batches, [["1", "2"]]);
  loader.prime("3", "primed");
  assert.equal(await loader.load("3"), "primed");
  loader.clear("1");
  assert.equal(await loader.load("1"), "v1");
  await assert.rejects(loader.load("bad"), /nope/);
  const many = await loader.loadMany(["1", "bad"]);
  assert.equal(many[0], "v1");
  assert.ok(many[1] instanceof Error);
  const chunked = new g.DataLoader(async (keys) => keys.map((k) => k * 2), { maxBatchSize: 2 });
  assert.deepEqual(await Promise.all([chunked.load(1), chunked.load(2), chunked.load(3)]), [2, 4, 6]);
});

test("dataloader inside resolvers batches N+1", async () => {
  const batches = [];
  const schema = g.buildSchema(
    "type Query { users: [User!]! } type User { id: ID! friendName: String }",
    {
      resolvers: {
        Query: { users: () => [{ id: "1" }, { id: "2" }, { id: "3" }] },
        User: {
          friendName: (parent, args, ctx) => ctx.loader.load(parent.id),
        },
      },
    },
  );
  const loader = new g.DataLoader(async (keys) => {
    batches.push([...keys]);
    return keys.map((k) => "friend" + k);
  });
  const result = await g.graphql({
    schema,
    source: "{ users { friendName } }",
    contextValue: { loader },
  });
  assert.deepEqual(result.data.users.map((u) => u.friendName), ["friend1", "friend2", "friend3"]);
  assert.deepEqual(batches, [["1", "2", "3"]]);
});

test("persisted queries hash register APQ flow", async () => {
  const { schema } = makeSchema();
  const store = new g.PersistedQueryStore();
  const query = "{ hello }";
  const hash = g.hashQuery(query);
  assert.match(hash, /^[0-9a-f]{64}$/);
  const handler = g.createGraphQLHandler({ schema, persistedQueries: store });
  const post = (body) =>
    handler({ method: "POST", url: "/graphql", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const miss = await post({ extensions: { persistedQuery: { version: 1, sha256Hash: hash } } });
  assert.match(miss.body, /PersistedQueryNotFound/);
  const register = await post({ query, extensions: { persistedQuery: { version: 1, sha256Hash: hash } } });
  assert.equal(JSON.parse(register.body).data.hello, "hello world");
  const hit = await post({ extensions: { persistedQuery: { version: 1, sha256Hash: hash } } });
  assert.equal(JSON.parse(hit.body).data.hello, "hello world");
  assert.equal(store.stats().size, 1);
});

test("complexity and depth limiting", async () => {
  const { schema } = makeSchema();
  const deep = "{ user(id: \"1\") { friends { friends { friends { id } } } } }";
  const analysis = g.analyzeComplexity(schema, g.parse(deep), { maxDepth: 3 });
  assert.ok(analysis.depth > 3);
  assert.match(analysis.errors[0].message, /depth/);
  const listed = g.analyzeComplexity(
    schema,
    g.parse("{ users { friends(first: 50) { id name } } }"),
    { maxComplexity: 10 },
  );
  assert.ok(listed.complexity > 10);
  assert.match(listed.errors[0].message, /complexity/);
  const handler = g.createGraphQLHandler({ schema, maxDepth: 2 });
  const response = await handler({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: deep }),
  });
  assert.equal(response.status, 400);
  assert.match(response.body, /QUERY_DEPTH_EXCEEDED/);
});

test("federation-lite entities service key parsing", async () => {
  const schema = g.buildFederatedSchema({
    typeDefs: `
      type Query { me: User }
      type User @key(fields: "id") { id: ID! name: String! }
      type Org @key(fields: "id") { id: ID! title: String! }
    `,
    resolvers: {
      Query: { me: () => ({ __typename: "User", id: "1", name: "Ada" }) },
      User: { __resolveReference: (ref) => ({ id: ref.id, name: "User" + ref.id }) },
      Org: { __resolveReference: async (ref) => ({ id: ref.id, title: "Org" + ref.id }) },
    },
  });
  assert.deepEqual(g.parseFieldSet("id org { id }").map((f) => f.name), ["id", "org"]);
  const result = await g.graphql({
    schema,
    source: `{
      _service { sdl }
      _entities(representations: [{ __typename: "User", id: "5" }, { __typename: "Org", id: "9" }]) {
        __typename
        ... on User { id name }
        ... on Org { id title }
      }
    }`,
  });
  assert.equal(result.errors, undefined, JSON.stringify(result.errors));
  assert.match(result.data._service.sdl, /type User/);
  assert.deepEqual(result.data._entities, [
    { __typename: "User", id: "5", name: "User5" },
    { __typename: "Org", id: "9", title: "Org9" },
  ]);
  assert.equal(schema.federation.entities.length, 2);
});

test("http handler GET POST batch errors method", async () => {
  const { schema } = makeSchema();
  const handler = g.createGraphQLHandler({ schema, context: () => ({ user: "ctx" }) });
  const get = await handler({ method: "GET", url: "/graphql?query=" + encodeURIComponent("{ hello }") });
  assert.equal(get.status, 200);
  assert.equal(JSON.parse(get.body).data.hello, "hello world");
  const post = await handler({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify([
      { query: "{ hello }" },
      { query: "query($n: String) { hello(name: $n) }", variables: { n: "Ivi" } },
    ]),
  });
  const batch = JSON.parse(post.body);
  assert.equal(batch.length, 2);
  assert.equal(batch[1].data.hello, "hello Ivi");
  const badMethod = await handler({ method: "DELETE", url: "/graphql" });
  assert.equal(badMethod.status, 405);
  const parseError = await handler({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "{ hello " }),
  });
  assert.equal(parseError.status, 400);
  assert.match(parseError.body, /GRAPHQL_PARSE_FAILED/);
  const validationError = await handler({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "{ nope }" }),
  });
  assert.equal(validationError.status, 400);
  const getMutation = await handler({
    method: "GET",
    url: "/graphql?query=" + encodeURIComponent("mutation { inc }"),
  });
  assert.equal(getMutation.status, 405);
});

test("in-memory transport query and subscribe", async () => {
  const { schema } = makeSchema();
  const transport = g.createInMemoryTransport({ schema });
  const result = await transport.query("{ hello }");
  assert.equal(result.data.hello, "hello world");
  const stream = await transport.subscribe({ query: "subscription { counter }" });
  const seen = [];
  for await (const event of stream) seen.push(event.data.counter);
  assert.deepEqual(seen, [1, 2, 3]);
});

test("values coerce astFromValue valueFromAST", () => {
  const { schema } = makeSchema();
  const filterType = schema.getType("UserFilter");
  const node = g.parseValue('{ role: ADMIN, limit: 2 }');
  assert.deepEqual(g.valueFromAST(node, filterType), { role: "ADMIN", limit: 2 });
  const ast = g.astFromValue({ role: "USER", limit: 3 }, filterType);
  assert.match(g.print(ast), /role: USER/);
  const bad = g.coerceInputValue({ role: "NOPE", extra: 1 }, filterType);
  assert.ok(bad.errors.length >= 2);
  const good = g.coerceInputValue({ nameContains: "A" }, filterType);
  assert.deepEqual(good.value, { nameContains: "A", limit: 5 });
});

test("extensions SDL merge fields and schema roots", async () => {
  const schema = g.buildSchema(
    `
    schema { query: RootQuery }
    type RootQuery { a: Int }
    extend type RootQuery { b: Int }
    type Extra { x: Int }
    extend type Extra { y: Int }
    `,
    { resolvers: { RootQuery: { a: () => 1, b: () => 2 } } },
  );
  const result = await g.graphql({ schema, source: "{ a b }" });
  assert.deepEqual(result.data, { a: 1, b: 2 });
  assert.ok(schema.getType("Extra").getFields().has("y"));
});

test("error formatting shape", () => {
  const error = new g.GraphQLError("oops", {
    locations: [{ line: 1, column: 2 }],
    path: ["a", 0],
    extensions: { code: "X" },
  });
  assert.deepEqual(g.formatError(error), {
    message: "oops",
    locations: [{ line: 1, column: 2 }],
    path: ["a", 0],
    extensions: { code: "X" },
  });
});
