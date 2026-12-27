import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDatabase, Database, ObjectId, DuplicateKeyError, ValidationError,
} from '../src/db9/index.mjs';

function seed() {
  const db = createDatabase('test');
  const users = db.collection('users');
  users.insertMany([
    { _id: 1, name: 'Ala', age: 30, city: 'Gdansk', tags: ['a', 'b'], scores: [{ s: 5 }, { s: 9 }], active: true },
    { _id: 2, name: 'Bob', age: 20, city: 'Krakow', tags: ['b'], scores: [{ s: 3 }], active: false },
    { _id: 3, name: 'Celina', age: 40, city: 'Gdansk', tags: ['c', 'a'], scores: [], active: true },
    { _id: 4, name: 'Dan', age: 25, city: 'Warszawa', tags: [], active: true },
  ]);
  return { db, users };
}

test('CRUD podstawowe + ObjectId auto', () => {
  const db = createDatabase('t');
  const c = db.collection('c');
  const r = c.insertOne({ name: 'x' });
  assert.ok(r.insertedId instanceof ObjectId);
  assert.equal(c.findOne({ name: 'x' })._id.toString(), r.insertedId.toString());
  assert.equal(c.countDocuments({}), 1);
  assert.equal(c.estimatedDocumentCount(), 1);
  assert.throws(() => c.insertOne({ _id: r.insertedId }), DuplicateKeyError);
  assert.equal(c.deleteOne({ name: 'x' }).deletedCount, 1);
  assert.equal(c.findOne({}), null);
});

test('query operatory', () => {
  const { users } = seed();
  const ids = (f) => users.find(f).toArray().map((d) => d._id);
  assert.deepEqual(ids({ age: { $gt: 25 } }), [1, 3]);
  assert.deepEqual(ids({ age: { $gte: 25, $lt: 40 } }), [1, 4]);
  assert.deepEqual(ids({ city: { $in: ['Krakow', 'Warszawa'] } }), [2, 4]);
  assert.deepEqual(ids({ city: { $nin: ['Gdansk'] } }), [2, 4]);
  assert.deepEqual(ids({ $and: [{ city: 'Gdansk' }, { age: { $gt: 35 } }] }), [3]);
  assert.deepEqual(ids({ $or: [{ age: 20 }, { age: 25 }] }), [2, 4]);
  assert.deepEqual(ids({ $nor: [{ city: 'Gdansk' }] }), [2, 4]);
  assert.deepEqual(ids({ name: { $regex: '^a', $options: 'i' } }), [1]);
  assert.deepEqual(ids({ scores: { $exists: false } }), [4]);
  assert.deepEqual(ids({ missing: { $exists: false } }), [1, 2, 3, 4]);
  assert.deepEqual(ids({ tags: 'a' }), [1, 3]);
  assert.deepEqual(ids({ tags: { $all: ['a', 'b'] } }), [1]);
  assert.deepEqual(ids({ tags: { $size: 0 } }), [4]);
  assert.deepEqual(ids({ age: { $mod: [10, 0] } }), [1, 2, 3]);
  assert.deepEqual(ids({ age: { $type: 'int' } }), [1, 2, 3, 4]);
  assert.deepEqual(ids({ name: { $ne: 'Ala' } }), [2, 3, 4]);
  assert.throws(() => users.find({ age: { $bogus: 1 } }).toArray());
});

test('$elemMatch i dot notation', () => {
  const { users } = seed();
  assert.deepEqual(
    users.find({ scores: { $elemMatch: { s: { $gt: 8 } } } }).toArray().map((d) => d._id),
    [1],
  );
  assert.deepEqual(
    users.find({ 'scores.s': 3 }).toArray().map((d) => d._id),
    [2],
  );
  const db = createDatabase('t2');
  const c = db.collection('c');
  c.insertOne({ _id: 1, a: { b: { c: 42 } } });
  assert.equal(c.findOne({ 'a.b.c': 42 })._id, 1);
});

test('projekcje, sort, limit, skip, cursor chaining', () => {
  const { users } = seed();
  const page = users.find({}).sort({ age: -1 }).skip(1).limit(2)
    .project({ name: 1, age: 1, _id: 0 }).toArray();
  assert.deepEqual(page, [{ name: 'Ala', age: 30 }, { name: 'Dan', age: 25 }]);
  const excluded = users.findOne({ _id: 1 }, { projection: { tags: 0, scores: 0 } });
  assert.equal(excluded.tags, undefined);
  assert.equal(excluded.name, 'Ala');
  const sliced = users.findOne({ _id: 1 }, { projection: { tags: { $slice: 1 } } });
  assert.deepEqual(sliced.tags, ['a']);
  assert.throws(() => users.find({}, { projection: { name: 1, age: 0 } }).toArray());
  assert.deepEqual(users.distinct('city').sort(), ['Gdansk', 'Krakow', 'Warszawa']);
});

test('update operatory', () => {
  const { users } = seed();
  users.updateOne({ _id: 1 }, { $inc: { age: 2 }, $set: { vip: true } });
  assert.equal(users.findOne({ _id: 1 }).age, 32);
  users.updateOne({ _id: 1 }, { $push: { tags: 'z' }, $unset: { vip: '' } });
  assert.deepEqual(users.findOne({ _id: 1 }).tags, ['a', 'b', 'z']);
  assert.equal(users.findOne({ _id: 1 }).vip, undefined);
  users.updateOne({ _id: 1 }, { $pull: { tags: 'z' } });
  users.updateOne({ _id: 1 }, { $addToSet: { tags: 'a' } });
  assert.deepEqual(users.findOne({ _id: 1 }).tags, ['a', 'b']);
  users.updateOne({ _id: 1 }, { $min: { age: 10 }, $max: { best: 99 } });
  assert.equal(users.findOne({ _id: 1 }).age, 10);
  assert.equal(users.findOne({ _id: 1 }).best, 99);
  users.updateOne({ _id: 1 }, { $rename: { best: 'top' } });
  assert.equal(users.findOne({ _id: 1 }).top, 99);
  const many = users.updateMany({ city: 'Gdansk' }, { $set: { region: 'pomorskie' } });
  assert.equal(many.matchedCount, 2);
  users.updateOne({ _id: 2 }, { $push: { scores: { $each: [{ s: 7 }, { s: 1 }], $sort: { s: 1 } } } });
  assert.deepEqual(users.findOne({ _id: 2 }).scores.map((x) => x.s), [1, 3, 7]);
  users.updateOne(
    { _id: 1, 'scores.s': 9 },
    { $set: { 'scores.$.s': 10 } },
  );
  assert.equal(users.findOne({ _id: 1 }).scores[1].s, 10);
  users.updateOne(
    { _id: 1 },
    { $inc: { 'scores.$[el].s': 1 } },
    { arrayFilters: [{ 'el.s': { $gte: 10 } }] },
  );
  assert.equal(users.findOne({ _id: 1 }).scores[1].s, 11);
  const replaced = users.replaceOne({ _id: 4 }, { name: 'Daniel', age: 26 });
  assert.equal(replaced.modifiedCount, 1);
  assert.equal(users.findOne({ _id: 4 }).name, 'Daniel');
});

test('upsert + $setOnInsert + findOneAndUpdate', () => {
  const { users } = seed();
  const r = users.updateOne(
    { name: 'Ewa' },
    { $set: { age: 33 }, $setOnInsert: { created: true } },
    { upsert: true },
  );
  assert.equal(r.upsertedCount, 1);
  const ewa = users.findOne({ name: 'Ewa' });
  assert.equal(ewa.age, 33);
  assert.equal(ewa.created, true);
  users.updateOne({ name: 'Ewa' }, { $set: { age: 34 }, $setOnInsert: { created: false } }, { upsert: true });
  assert.equal(users.findOne({ name: 'Ewa' }).created, true);
  const after = users.findOneAndUpdate(
    { name: 'Ewa' }, { $inc: { age: 1 } }, { returnDocument: 'after' },
  );
  assert.equal(after.age, 35);
  const deleted = users.findOneAndDelete({ name: 'Ewa' });
  assert.equal(deleted.name, 'Ewa');
  assert.equal(users.findOne({ name: 'Ewa' }), null);
});

test('indeksy unique/sparse/compound + explain planner', () => {
  const { users } = seed();
  users.createIndex({ name: 1 }, { unique: true });
  assert.throws(() => users.insertOne({ _id: 9, name: 'Ala' }), DuplicateKeyError);
  users.createIndex({ email: 1 }, { unique: true, sparse: true });
  users.insertOne({ _id: 10, name: 'Fela' });
  users.insertOne({ _id: 11, name: 'Gosia' });
  users.insertOne({ _id: 12, name: 'Hania', email: 'h@x.pl' });
  assert.throws(() => users.insertOne({ _id: 13, name: 'Iga', email: 'h@x.pl' }), DuplicateKeyError);
  users.createIndex({ city: 1, age: -1 });
  const plan = users.explain({ city: 'Gdansk', age: { $gt: 20 } });
  assert.equal(plan.stage, 'IXSCAN');
  assert.equal(plan.indexName, 'city_1_age_-1');
  assert.ok(plan.docsExamined <= 3);
  const scan = users.explain({ active: true });
  assert.equal(scan.stage, 'COLLSCAN');
  const names = users.listIndexes().map((i) => i.name);
  assert.ok(names.includes('_id_'));
  users.dropIndex('city_1_age_-1');
  assert.ok(!users.listIndexes().some((i) => i.name === 'city_1_age_-1'));
  assert.throws(() => users.dropIndex('_id_'));
});

test('aggregation pipeline', () => {
  const { db, users } = seed();
  const grouped = users.aggregate([
    { $match: { active: true } },
    { $group: { _id: '$city', n: { $sum: 1 }, avgAge: { $avg: '$age' }, names: { $push: '$name' } } },
    { $sort: { _id: 1 } },
  ]);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0]._id, 'Gdansk');
  assert.equal(grouped[0].n, 2);
  assert.equal(grouped[0].avgAge, 35);
  const projected = users.aggregate([
    { $project: { _id: 0, upper: { $toUpper: '$name' }, nextAge: { $add: ['$age', 1] } } },
    { $sort: { upper: 1 } },
    { $limit: 1 },
  ]);
  assert.deepEqual(projected, [{ upper: 'ALA', nextAge: 31 }]);
  const unwound = users.aggregate([
    { $match: { _id: 1 } },
    { $unwind: '$tags' },
    { $project: { _id: 0, tags: 1 } },
  ]);
  assert.deepEqual(unwound, [{ tags: 'a' }, { tags: 'b' }]);
  const orders = db.collection('orders');
  orders.insertMany([
    { _id: 100, userId: 1, total: 50 },
    { _id: 101, userId: 1, total: 70 },
    { _id: 102, userId: 2, total: 10 },
  ]);
  const joined = users.aggregate([
    { $match: { _id: 1 } },
    { $lookup: { from: 'orders', localField: '_id', foreignField: 'userId', as: 'orders' } },
    { $project: { _id: 0, orderCount: { $size: '$orders' } } },
  ]);
  assert.deepEqual(joined, [{ orderCount: 2 }]);
  const faceted = users.aggregate([
    {
      $facet: {
        byCity: [{ $sortByCount: '$city' }],
        adults: [{ $match: { age: { $gte: 30 } } }, { $count: 'n' }],
      },
    },
  ]);
  assert.equal(faceted[0].adults[0].n, 2);
  assert.equal(faceted[0].byCity[0]._id, 'Gdansk');
  const counted = users.aggregate([{ $match: { city: 'Gdansk' } }, { $count: 'total' }]);
  assert.deepEqual(counted, [{ total: 2 }]);
});

test('walidacja schematu JSON-schema subset', () => {
  const db = createDatabase('v');
  const c = db.createCollection('items', {
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['name', 'price'],
        properties: {
          name: { bsonType: 'string', minLength: 2 },
          price: { bsonType: 'number', minimum: 0 },
          email: { type: 'string', format: 'email' },
          kind: { enum: ['a', 'b'] },
        },
        additionalProperties: true,
      },
    },
  });
  c.insertOne({ name: 'ok', price: 5, kind: 'a' });
  assert.throws(() => c.insertOne({ price: 5 }), ValidationError);
  assert.throws(() => c.insertOne({ name: 'x', price: -1 }), ValidationError);
  assert.throws(() => c.insertOne({ name: 'ok', price: 1, email: 'nie-email' }), ValidationError);
  assert.throws(() => c.insertOne({ name: 'ok', price: 1, kind: 'z' }), ValidationError);
  assert.equal(c.countDocuments({}), 1);
});

test('transakcje-lite snapshot rollback/commit', async () => {
  const { db, users } = seed();
  assert.throws(() => db.transaction(() => {
    users.insertOne({ _id: 50, name: 'Temp' });
    users.deleteOne({ _id: 1 });
    throw new Error('boom');
  }));
  assert.equal(users.findOne({ _id: 50 }), null);
  assert.ok(users.findOne({ _id: 1 }));
  await db.withTransaction(async () => {
    users.insertOne({ _id: 51, name: 'Committed' });
  });
  assert.ok(users.findOne({ _id: 51 }));
  const session = db.startSession();
  session.startTransaction();
  users.insertOne({ _id: 52, name: 'Aborted' });
  session.abortTransaction();
  session.endSession();
  assert.equal(users.findOne({ _id: 52 }), null);
});

test('change streams', async () => {
  const { db, users } = seed();
  const events = [];
  const stream = users.watch((event) => events.push(event.operationType));
  users.insertOne({ _id: 60, name: 'Stream' });
  users.updateOne({ _id: 60 }, { $set: { name: 'Stream2' } });
  users.deleteOne({ _id: 60 });
  stream.close();
  assert.deepEqual(events, ['insert', 'update', 'delete']);
  const dbStream = db.watch();
  users.insertOne({ _id: 61, name: 'DbStream' });
  const event = await dbStream.next();
  assert.equal(event.operationType, 'insert');
  assert.equal(event.ns.coll, 'users');
  dbStream.close();
});

test('TTL indeks i purgeExpired', () => {
  const db = createDatabase('ttl');
  const c = db.collection('sessions');
  c.createIndex({ createdAt: 1 }, { expireAfterSeconds: 60 });
  const now = new Date('2026-01-01T12:00:00Z');
  c.insertOne({ _id: 1, createdAt: new Date(now.getTime() - 120000) });
  c.insertOne({ _id: 2, createdAt: new Date(now.getTime() - 10000) });
  assert.equal(c.purgeExpired(now), 1);
  assert.deepEqual(c.find({}).toArray().map((d) => d._id), [2]);
});

test('bulkWrite ordered/unordered', () => {
  const { users } = seed();
  const result = users.bulkWrite([
    { insertOne: { document: { _id: 70, name: 'Bulk1' } } },
    { updateOne: { filter: { _id: 70 }, update: { $set: { age: 1 } } } },
    { deleteOne: { filter: { _id: 70 } } },
    { updateOne: { filter: { name: 'Bulk2' }, update: { $set: { age: 2 } }, upsert: true } },
  ]);
  assert.equal(result.insertedCount, 1);
  assert.equal(result.deletedCount, 1);
  assert.equal(result.upsertedCount, 1);
  const unordered = users.bulkWrite([
    { insertOne: { document: { _id: 1, name: 'dup' } } },
    { insertOne: { document: { _id: 71, name: 'ok' } } },
  ], { ordered: false });
  assert.equal(unordered.insertedCount, 1);
  assert.equal(unordered.writeErrors.length, 1);
});

test('WAL i snapshot JSON roundtrip + replay', () => {
  const { db, users } = seed();
  users.createIndex({ city: 1 });
  users.insertOne({ _id: 80, name: 'Wal', when: new Date('2026-05-01T00:00:00Z') });
  assert.equal(db.verifyWal().ok, true);
  const snapshot = db.snapshot();
  const restored = Database.fromSnapshot(JSON.stringify(snapshot));
  assert.equal(restored.collection('users').countDocuments({}), 5);
  assert.ok(restored.collection('users').findOne({ _id: 80 }).when instanceof Date);
  assert.ok(restored.collection('users').listIndexes().some((i) => i.name === 'city_1'));
  const replayed = createDatabase('replayed');
  const applied = replayed.replayWal(db.walEntries(0));
  assert.ok(applied >= 5);
  assert.equal(replayed.collection('users').countDocuments({}), 5);
  const compacted = db.compactWal();
  assert.ok(compacted.removedEntries > 0);
  assert.equal(db.walStats().entries, 0);
});

test('indeks tekstowy i $text search', () => {
  const db = createDatabase('text');
  const c = db.collection('posts');
  c.insertMany([
    { _id: 1, title: 'sata andagi recipe', body: 'fried donut from okinawa' },
    { _id: 2, title: 'cloud clock', body: 'time in the sky' },
    { _id: 3, title: 'andagi andagi', body: 'more andagi please' },
  ]);
  c.createIndex({ title: 'text', body: 'text' }, { weights: { title: 5 } });
  const hits = c.find({ $text: { $search: 'andagi' } }).toArray();
  assert.deepEqual(hits.map((d) => d._id).sort(), [1, 3]);
  const scored = c.aggregate([
    { $match: { $text: { $search: 'andagi' } } },
    { $project: { title: 1, score: { $meta: 'textScore' } } },
  ]);
  assert.equal(scored.length, 2);
  assert.ok(scored.every((d) => d.score > 0));
  const phrase = c.find({ $text: { $search: '"cloud clock"' } }).toArray();
  assert.deepEqual(phrase.map((d) => d._id), [2]);
});

test('pipeline update i $out/$merge', () => {
  const { db, users } = seed();
  users.updateOne({ _id: 1 }, [{ $set: { age: { $add: ['$age', 5] }, label: { $concat: ['$name', '!'] } } }]);
  assert.equal(users.findOne({ _id: 1 }).age, 35);
  assert.equal(users.findOne({ _id: 1 }).label, 'Ala!');
  users.aggregate([
    { $group: { _id: '$city', n: { $sum: 1 } } },
    { $out: 'cityStats' },
  ]);
  assert.equal(db.collection('cityStats').countDocuments({}), 3);
  assert.ok(db.listCollectionNames().includes('cityStats'));
  assert.equal(db.command({ ping: 1 }).ok, 1);
  assert.ok(db.stats().objects >= 4);
});
