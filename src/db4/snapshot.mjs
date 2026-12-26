import { ByteReader, ByteWriter, crc32 } from './bitstream.mjs';
import { decodeChunkPoints, encodeChunkPoints } from './chunk.mjs';
export const SNAPSHOT_MAGIC = 'PWSN';
export const SNAPSHOT_VERSION = 1;
export function exportSnapshot(db) {
  const writer = new ByteWriter();
  writer.raw(Buffer.from(SNAPSHOT_MAGIC, 'ascii'));
  writer.u8(SNAPSHOT_VERSION);
  writer.svarint(Date.now());
  writer.uvarint(db.store.windowMs);
  const series = [...db.seriesMeta.entries()];
  writer.uvarint(series.length);
  for (const [key, meta] of series) {
    writer.string(key);
    writer.string(meta.metric);
    const tagEntries = Object.entries(meta.tags);
    writer.uvarint(tagEntries.length);
    for (const [tagKey, tagValue] of tagEntries) {
      writer.string(tagKey);
      writer.string(tagValue);
    }
    const fields = db.store.fieldsFor(key);
    writer.uvarint(fields.length);
    for (const field of fields) {
      writer.string(field);
      const points = db.store.points(key, field, null, null);
      writer.bytes(encodeChunkPoints(points));
    }
    const extra = db.nonNumeric.get(key) ?? [];
    writer.uvarint(extra.length);
    for (const item of extra) {
      writer.svarint(item.ts);
      writer.string(item.field);
      writer.string(JSON.stringify(item.value));
    }
  }
  const body = writer.toBuffer();
  const trailer = new ByteWriter();
  trailer.u32(crc32(body));
  return Buffer.concat([body, trailer.toBuffer()]);
}
export function parseSnapshot(buffer) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (b.length < 5) {
    throw new RangeError('snapshot too small');
  }
  const body = b.subarray(0, b.length - 4);
  const expected = b.readUInt32BE(b.length - 4);
  if (crc32(body) !== expected) {
    throw new RangeError('snapshot crc mismatch');
  }
  const reader = new ByteReader(body);
  const magic = reader.raw(4).toString('ascii');
  if (magic !== SNAPSHOT_MAGIC) {
    throw new RangeError(`bad snapshot magic ${magic}`);
  }
  const version = reader.u8();
  if (version !== SNAPSHOT_VERSION) {
    throw new RangeError(`unsupported snapshot version ${version}`);
  }
  const createdAt = Number(reader.svarint());
  const windowMs = Number(reader.uvarint());
  const seriesCount = Number(reader.uvarint());
  const series = [];
  for (let i = 0; i < seriesCount; i += 1) {
    const key = reader.string();
    const metric = reader.string();
    const tagCount = Number(reader.uvarint());
    const tags = {};
    for (let j = 0; j < tagCount; j += 1) {
      const tagKey = reader.string();
      tags[tagKey] = reader.string();
    }
    const fieldCount = Number(reader.uvarint());
    const fields = {};
    for (let j = 0; j < fieldCount; j += 1) {
      const field = reader.string();
      const chunkBuffer = reader.bytes();
      fields[field] = decodeChunkPoints(chunkBuffer);
    }
    const extraCount = Number(reader.uvarint());
    const extra = [];
    for (let j = 0; j < extraCount; j += 1) {
      const ts = Number(reader.svarint());
      const field = reader.string();
      const value = JSON.parse(reader.string());
      extra.push({ ts, field, value });
    }
    series.push({ key, metric, tags, fields, extra });
  }
  return { createdAt, windowMs, series };
}
export function importSnapshot(db, buffer, options = {}) {
  const parsed = parseSnapshot(buffer);
  if (options.clear !== false) {
    db.clear();
  }
  let points = 0;
  for (const entry of parsed.series) {
    const byTs = new Map();
    for (const [field, fieldPoints] of Object.entries(entry.fields)) {
      for (const point of fieldPoints) {
        let fields = byTs.get(point.ts);
        if (!fields) {
          fields = {};
          byTs.set(point.ts, fields);
        }
        fields[field] = point.value;
      }
    }
    for (const item of entry.extra) {
      let fields = byTs.get(item.ts);
      if (!fields) {
        fields = {};
        byTs.set(item.ts, fields);
      }
      fields[item.field] = item.value;
    }
    for (const [ts, fields] of [...byTs.entries()].sort((a, b) => a[0] - b[0])) {
      db.writeInternal({
        metric: entry.metric,
        tags: entry.tags,
        fields,
        ts,
      });
      points += 1;
    }
  }
  return {
    series: parsed.series.length,
    points,
    createdAt: parsed.createdAt,
    windowMs: parsed.windowMs,
  };
}
export function snapshotInfo(buffer) {
  const parsed = parseSnapshot(buffer);
  let points = 0;
  for (const entry of parsed.series) {
    for (const fieldPoints of Object.values(entry.fields)) {
      points += fieldPoints.length;
    }
  }
  return {
    bytes: buffer.length,
    createdAt: parsed.createdAt,
    windowMs: parsed.windowMs,
    series: parsed.series.length,
    fieldPoints: points,
  };
}
