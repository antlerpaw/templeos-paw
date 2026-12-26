import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Database, Sheet, Calendar, NoteDoc, VectorClock, PNCounter,
  parseRrule, expandRecurrence, formatNumber, DAY_MS,
} from '../src/apps/index.mjs';

function seededDb() {
  const db = new Database();
  db.execute('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, age INTEGER, city TEXT DEFAULT \'Warsaw\')');
  db.execute('CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER, amount REAL, label TEXT)');
  db.execute("INSERT INTO users (id, name, age) VALUES (1, 'Ala', 30), (2, 'Bob', 25), (3, 'Cid', 40)");
  db.execute("INSERT INTO orders (user_id, amount, label) VALUES (1, 10.5, 'tea'), (1, 20, 'cake'), (2, 7, 'tea')");
  return db;
}

test('sql crud, where, order, limit, offset', () => {
  const db = seededDb();
  const rows = db.execute('SELECT name, age FROM users WHERE age >= 25 ORDER BY age DESC LIMIT 2').rows;
  assert.deepEqual(rows, [{ name: 'Cid', age: 40 }, { name: 'Ala', age: 30 }]);
  const page = db.execute('SELECT name FROM users ORDER BY id LIMIT 1 OFFSET 1').rows;
  assert.deepEqual(page, [{ name: 'Bob' }]);
  assert.equal(db.execute("UPDATE users SET age = age + 1 WHERE name = 'Ala'").updated, 1);
  assert.equal(db.execute("SELECT age FROM users WHERE name = 'Ala'").rows[0].age, 31);
  assert.equal(db.execute('DELETE FROM users WHERE age < 26').deleted, 1);
  assert.equal(db.execute('SELECT COUNT(*) AS n FROM users').rows[0].n, 2);
  const auto = db.execute("INSERT INTO users (name, age) VALUES ('Dee', 22)");
  assert.equal(auto.rows[0].id, 4);
  assert.equal(auto.rows[0].city, 'Warsaw');
});

test('sql join, left join, group by, having, aggregates', () => {
  const db = seededDb();
  const joined = db.execute(
    'SELECT u.name AS name, SUM(o.amount) AS total, COUNT(*) AS n ' +
    'FROM users u JOIN orders o ON o.user_id = u.id ' +
    'GROUP BY u.name HAVING SUM(o.amount) > 10 ORDER BY total DESC',
  ).rows;
  assert.deepEqual(joined, [{ name: 'Ala', total: 30.5, n: 2 }]);
  const left = db.execute(
    'SELECT u.name AS name, o.label AS label FROM users u ' +
    'LEFT JOIN orders o ON o.user_id = u.id WHERE u.id = 3',
  ).rows;
  assert.deepEqual(left, [{ name: 'Cid', label: null }]);
  const agg = db.execute(
    'SELECT AVG(age) AS avg_age, MIN(age) AS lo, MAX(age) AS hi FROM users',
  ).rows[0];
  assert.equal(agg.lo, 25);
  assert.equal(agg.hi, 40);
  assert.ok(Math.abs(agg.avg_age - 95 / 3) < 1e-9);
  const byLabel = db.execute(
    'SELECT label, COUNT(*) AS n FROM orders GROUP BY label ORDER BY label',
  ).rows;
  assert.deepEqual(byLabel, [{ label: 'cake', n: 1 }, { label: 'tea', n: 2 }]);
});

test('sql expressions: in, like, between, case, distinct', () => {
  const db = seededDb();
  assert.equal(db.execute("SELECT name FROM users WHERE name IN ('Ala', 'Cid')").rows.length, 2);
  assert.equal(db.execute("SELECT name FROM users WHERE name LIKE 'a%'").rows.length, 1);
  assert.equal(db.execute('SELECT name FROM users WHERE age BETWEEN 26 AND 39').rows.length, 1);
  const cased = db.execute(
    "SELECT name, CASE WHEN age >= 40 THEN 'senior' ELSE 'junior' END AS band FROM users ORDER BY id",
  ).rows;
  assert.equal(cased[2].band, 'senior');
  assert.equal(cased[0].band, 'junior');
  assert.equal(db.execute('SELECT DISTINCT label FROM orders').rows.length, 2);
  assert.equal(db.execute("SELECT UPPER(name) AS u FROM users WHERE id = 1").rows[0].u, 'ALA');
});

test('sql index planner and constraints', () => {
  const db = seededDb();
  db.execute('CREATE INDEX idx_users_name ON users (name)');
  const plan = db.explain("SELECT * FROM users WHERE name = 'Ala'");
  assert.equal(plan.strategy, 'index-scan');
  assert.equal(plan.index, 'idx_users_name');
  assert.equal(db.execute("SELECT id FROM users WHERE name = 'Ala'").rows[0].id, 1);
  assert.throws(() => db.execute("INSERT INTO users (id, name) VALUES (1, 'Eve')"), /unique/);
  assert.throws(() => db.execute('INSERT INTO users (id, name) VALUES (9, NULL)'), /NOT NULL/);
  assert.throws(() => db.execute('SELECT nope FROM users'), /unknown column/);
});

test('sql transaction rollback and commit', () => {
  const db = seededDb();
  db.execute('BEGIN');
  db.execute("INSERT INTO users (id, name, age) VALUES (10, 'Temp', 1)");
  db.execute('DELETE FROM orders');
  db.execute('ROLLBACK');
  assert.equal(db.execute('SELECT COUNT(*) AS n FROM users').rows[0].n, 3);
  assert.equal(db.execute('SELECT COUNT(*) AS n FROM orders').rows[0].n, 3);
  db.transaction((tx) => {
    tx.execute("UPDATE users SET city = 'Krakow' WHERE id = 2");
  });
  assert.equal(db.execute('SELECT city FROM users WHERE id = 2').rows[0].city, 'Krakow');
  assert.throws(() => db.transaction((tx) => {
    tx.execute('DELETE FROM users');
    throw new Error('boom');
  }), /boom/);
  assert.equal(db.execute('SELECT COUNT(*) AS n FROM users').rows[0].n, 3);
});

test('sql persistence roundtrip and checksum', () => {
  const db = seededDb();
  db.execute('CREATE UNIQUE INDEX idx_orders_label_user ON orders (label, user_id)');
  const restored = Database.deserialize(db.serialize());
  assert.deepEqual(restored.tableNames(), ['orders', 'users']);
  assert.equal(restored.execute('SELECT COUNT(*) AS n FROM orders').rows[0].n, 3);
  assert.equal(restored.describe('users').rowCount, 3);
  const tampered = db.serialize().replace('Ala', 'Eve');
  assert.throws(() => Database.deserialize(tampered), /checksum/);
  db.execute('ALTER TABLE users ADD COLUMN score REAL DEFAULT 1.5');
  assert.equal(db.execute('SELECT score FROM users WHERE id = 1').rows[0].score, 1.5);
});

test('sheet formulas, ranges, functions', () => {
  const sheet = new Sheet();
  sheet.setCell('A1', 2);
  sheet.setCell('A2', 3);
  sheet.setCell('A3', 5);
  sheet.setCell('B1', '=SUM(A1:A3)');
  sheet.setCell('B2', '=AVERAGE(A1:A3)');
  sheet.setCell('B3', '=IF(B1>9,"big","small")');
  sheet.setCell('B4', '=A1^3+MAX(A1:A3)');
  assert.equal(sheet.getValue('B1'), 10);
  assert.ok(Math.abs(sheet.getValue('B2') - 10 / 3) < 1e-9);
  assert.equal(sheet.getValue('B3'), 'big');
  assert.equal(sheet.getValue('B4'), 13);
  sheet.setCell('A1', 10);
  assert.equal(sheet.getValue('B1'), 18);
  assert.equal(sheet.getValue('B3'), 'big');
});

test('sheet vlookup, sumif, named ranges, text functions', () => {
  const sheet = new Sheet();
  sheet.setCell('D1', 'tea');
  sheet.setCell('E1', 4);
  sheet.setCell('D2', 'cake');
  sheet.setCell('E2', 9);
  sheet.setCell('A1', '=VLOOKUP("cake",D1:E2,2,FALSE)');
  assert.equal(sheet.getValue('A1'), 9);
  sheet.setCell('A2', '=SUMIF(D1:D2,"tea",E1:E2)');
  assert.equal(sheet.getValue('A2'), 4);
  sheet.setCell('A3', '=COUNTIF(E1:E2,">5")');
  assert.equal(sheet.getValue('A3'), 1);
  sheet.defineName('PRICES', 'E1:E2');
  sheet.setCell('A4', '=SUM(PRICES)');
  assert.equal(sheet.getValue('A4'), 13);
  sheet.setCell('A5', '=UPPER(LEFT("sata",2))&"-"&LEN("andagi")');
  assert.equal(sheet.getValue('A5'), 'SA-6');
  sheet.setCell('A6', '=INDEX(D1:E2,2,1)');
  assert.equal(sheet.getValue('A6'), 'cake');
  sheet.setCell('A7', '=MATCH("cake",D1:D2,0)');
  assert.equal(sheet.getValue('A7'), 2);
});

test('sheet cycle detection and error propagation', () => {
  const sheet = new Sheet();
  sheet.setCell('A1', '=B1+1');
  sheet.setCell('B1', '=A1+1');
  assert.equal(sheet.getValue('A1'), '#CYCLE!');
  assert.equal(sheet.getValue('B1'), '#CYCLE!');
  assert.ok(sheet.findCycles().length >= 1);
  sheet.setCell('C1', '=A1+1');
  assert.equal(sheet.getValue('C1'), '#CYCLE!');
  sheet.setCell('B1', 41);
  assert.equal(sheet.getValue('A1'), 42);
  assert.equal(sheet.getValue('C1'), 43);
  sheet.setCell('D1', '=1/0');
  assert.equal(sheet.getValue('D1'), '#DIV/0!');
  sheet.setCell('D2', '=IFERROR(D1,"oops")');
  assert.equal(sheet.getValue('D2'), 'oops');
});

test('sheet formatting, csv, undo, insert rows', () => {
  const sheet = new Sheet();
  sheet.setCell('A1', 0.125, { format: 'percent' });
  assert.equal(sheet.getDisplay('A1'), '12.5%');
  sheet.setCell('A2', 1234.5, { format: 'currency:$' });
  assert.equal(sheet.getDisplay('A2'), '$1,234.50');
  assert.equal(formatNumber(3.14159, '0.00'), '3.14');
  const imported = Sheet.fromCsv('name,price\ntea,4\ncake,9\n');
  assert.equal(imported.getValue('B3'), 9);
  assert.ok(imported.toCsv().includes('cake'));
  sheet.setCell('B1', 1);
  sheet.setCell('B2', '=B1+1');
  sheet.insertRows(2, 1);
  assert.equal(sheet.getValue('B3'), 2);
  assert.equal(sheet.undo(), true);
  assert.equal(sheet.getValue('B2'), 2);
  const restored = Sheet.deserialize(sheet.serialize());
  assert.equal(restored.getValue('B2'), 2);
});

test('calendar daily and weekly recurrence', () => {
  const cal = new Calendar();
  const monday = Date.UTC(2026, 11, 28, 9, 0);
  cal.addEvent({
    id: 'standup', title: 'Standup', start: monday, end: monday + 1800000,
    rrule: 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4',
  });
  const occ = cal.occurrences(monday - DAY_MS, monday + 30 * DAY_MS);
  assert.deepEqual(occ.map((o) => new Date(o.start).toISOString().slice(0, 10)), [
    '2026-12-28', '2026-12-30', '2027-01-04', '2027-01-06',
  ]);
  const daily = expandRecurrence(
    Date.UTC(2027, 0, 1, 8), parseRrule('FREQ=DAILY;INTERVAL=2;COUNT=3'),
    Date.UTC(2027, 0, 1), Date.UTC(2027, 1, 1),
  );
  assert.deepEqual(daily.map((ms) => new Date(ms).getUTCDate()), [1, 3, 5]);
});

test('calendar monthly ordinal, exdate, until', () => {
  const cal = new Calendar();
  const start = Date.UTC(2027, 0, 12, 18, 0);
  cal.addEvent({
    id: 'club', title: 'Club', start, end: start + 3600000,
    rrule: 'FREQ=MONTHLY;BYDAY=2TU;COUNT=3',
  });
  let occ = cal.occurrences(start - DAY_MS, start + 120 * DAY_MS);
  assert.deepEqual(occ.map((o) => new Date(o.start).toISOString().slice(0, 10)), [
    '2027-01-12', '2027-02-09', '2027-03-09',
  ]);
  cal.addExdate('club', Date.UTC(2027, 1, 9, 18, 0));
  occ = cal.occurrences(start - DAY_MS, start + 120 * DAY_MS);
  assert.equal(occ.length, 2);
  const until = expandRecurrence(
    Date.UTC(2027, 0, 1, 9), parseRrule('FREQ=DAILY;UNTIL=20270103T090000Z'),
    Date.UTC(2027, 0, 1), Date.UTC(2027, 1, 1),
  );
  assert.equal(until.length, 3);
});

test('calendar conflicts, free slots, reminders, views', () => {
  const cal = new Calendar();
  const day = Date.UTC(2027, 0, 4, 0, 0);
  cal.addEvent({ id: 'a', title: 'A', start: day + 9 * 3600000, end: day + 10 * 3600000, reminders: [15] });
  cal.addEvent({ id: 'b', title: 'B', start: day + 9.5 * 3600000, end: day + 11 * 3600000 });
  cal.addEvent({ id: 'c', title: 'C', start: day + 13 * 3600000, end: day + 14 * 3600000 });
  const conflicts = cal.conflicts(day, day + DAY_MS);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].overlapMinutes, 30);
  const free = cal.freeSlots(day, day + DAY_MS, 60);
  assert.ok(free.some((s) => s.start === day + 11 * 3600000 && s.minutes === 120));
  const due = cal.remindersDue(day + 8 * 3600000, 2 * 3600000);
  assert.equal(due.length, 1);
  assert.equal(due[0].fireAt, day + 8.75 * 3600000);
  assert.equal(cal.dayView(day).occurrences.length, 3);
  assert.equal(cal.weekView(day).days.length, 7);
  const month = cal.monthView(2027, 1);
  const flat = month.weeks.flat().filter(Boolean);
  assert.ok(flat.some((cell) => cell.date === '2027-01-04' && cell.occurrences.length === 3));
  assert.equal(cal.busyMinutesByDay(day, day + DAY_MS)['2027-01-04'], 210);
});

test('calendar ical roundtrip', () => {
  const cal = new Calendar();
  const start = Date.UTC(2027, 2, 1, 10, 0);
  cal.addEvent({
    id: 'x1', title: 'Tea, cake; fun', start, end: start + 3600000,
    rrule: 'FREQ=WEEKLY;COUNT=2', location: 'Kitchen', reminders: [30],
  });
  const text = cal.toICalendar();
  assert.ok(text.includes('RRULE:FREQ=WEEKLY;COUNT=2'));
  const restored = Calendar.fromICalendar(text);
  const occ = restored.occurrences(start - DAY_MS, start + 30 * DAY_MS);
  assert.equal(occ.length, 2);
  assert.equal(occ[0].title, 'Tea, cake; fun');
  assert.equal(occ[0].location, 'Kitchen');
  const json = Calendar.deserialize(cal.serialize());
  assert.equal(json.occurrences(start - DAY_MS, start + 30 * DAY_MS).length, 2);
});

test('crdt offline edits converge after sync', () => {
  const alice = new NoteDoc('alice');
  alice.setTitle('Shopping');
  alice.appendText('tea');
  alice.addTag('home');
  const bob = alice.fork('bob');
  alice.appendText(' and cake');
  alice.addTag('sweet');
  bob.appendText('!');
  bob.setTitle('Shopping list');
  bob.addTag('urgent');
  alice.syncWith(bob);
  assert.equal(alice.digest(), bob.digest());
  assert.equal(alice.snapshot().body, bob.snapshot().body);
  assert.ok(alice.snapshot().body.startsWith('tea'));
  assert.ok(alice.snapshot().body.includes('cake'));
  assert.ok(alice.snapshot().body.includes('!'));
  assert.deepEqual(alice.snapshot().tags, ['home', 'sweet', 'urgent']);
});

test('crdt merge is order independent', () => {
  const base = new NoteDoc('base');
  base.appendText('hi');
  const a = base.fork('anna');
  const b = base.fork('boris');
  const c = base.fork('celina');
  a.appendText(' A');
  a.addTag('x');
  b.appendText(' B');
  b.setMeta('color', 'pink');
  c.insertText(0, '>> ');
  c.addTag('y');
  const left = a.fork('anna');
  left.merge(b);
  left.merge(c);
  const right = c.fork('celina');
  right.merge(a);
  right.merge(b);
  assert.equal(left.digest(), right.digest());
  assert.equal(left.snapshot().body, right.snapshot().body);
  const again = left.fork('anna');
  again.merge(right);
  again.merge(left);
  assert.equal(again.digest(), left.digest());
});

test('crdt op delivery in shuffled order converges', () => {
  const source = new NoteDoc('src');
  source.appendText('sata andagi');
  source.deleteText(0, 1);
  source.addTag('food');
  source.setTitle('Snack');
  const replica = new NoteDoc('dst', source.noteId);
  const shuffled = [...source.opLog].reverse();
  replica.applyRemoteBatch(shuffled);
  replica.applyRemoteBatch(shuffled);
  assert.equal(replica.snapshot().body, 'ata andagi');
  assert.equal(replica.snapshot().title, 'Snack');
  assert.deepEqual(replica.snapshot().tags, ['food']);
  assert.equal(replica.digest(), source.digest());
});

test('crdt or-set concurrent re-add survives remove', () => {
  const a = new NoteDoc('a1');
  a.addTag('keep');
  const b = a.fork('b1');
  a.removeTag('keep');
  b.addTag('keep');
  a.syncWith(b);
  assert.deepEqual(a.snapshot().tags, ['keep']);
  a.removeTag('keep');
  a.syncWith(b);
  assert.deepEqual(b.snapshot().tags, []);
});

test('crdt vector clocks and pn counter', () => {
  const c1 = new VectorClock({ a: 2, b: 1 });
  const c2 = new VectorClock({ a: 1, b: 3 });
  assert.equal(c1.compare(c2), 'concurrent');
  assert.ok(c1.concurrentWith(c2));
  const merged = c1.clone().merge(c2);
  assert.deepEqual(merged.toJSON(), { a: 2, b: 3 });
  assert.ok(merged.dominates(c1));
  assert.ok(new VectorClock({ a: 1 }).happensBefore(new VectorClock({ a: 2 })));
  const counter = new PNCounter('n1');
  counter.increment(5);
  counter.decrement(2);
  const other = new PNCounter('n2');
  other.increment(1);
  counter.merge(other);
  assert.equal(counter.value(), 4);
  const doc = new NoteDoc('solo');
  doc.appendText('x');
  const restored = NoteDoc.deserialize(doc.serialize(), 'solo2');
  assert.equal(restored.snapshot().body, 'x');
});
