// mvt.js — Mapbox Vector Tile (MVT 2.1) encode/decode, hand-rolled
// protobuf wire format. No dependencies.
//
// Internal tile shape:
//   { layers: [ { name, version=2, extent=4096, features: [
//       { id, type, geometry: rings, properties: {...} } ] } ] }
// where `rings` is an array of rings, each ring an array of [x, y]
// integer pairs in tile-extent coordinates, and `type` is a GeomType.
// Decoded features also carry `geometryCommands` (raw uint32 stream).

import { lonLatToTileFraction, tileToBBox } from './geo.js';

export const GeomType = Object.freeze({
  UNKNOWN: 0,
  POINT: 1,
  LINESTRING: 2,
  POLYGON: 3,
});

export const Command = Object.freeze({
  MOVE_TO: 1,
  LINE_TO: 2,
  CLOSE_PATH: 7,
});

export const DEFAULT_EXTENT = 4096;

// ---------------------------------------------------------------- varints

export function zigzagEncode(value) {
  if (!Number.isInteger(value)) throw new TypeError(`zigzagEncode: ${value}`);
  return value < 0 ? -value * 2 - 1 : value * 2;
}

export function zigzagDecode(value) {
  return value % 2 === 1 ? -(value + 1) / 2 : value / 2;
}

export function encodeVarint(value) {
  // Supports values up to Number.MAX_SAFE_INTEGER via BigInt internally.
  let v = BigInt(value);
  if (v < 0n) v += 1n << 64n; // two's complement, as protobuf int64
  const bytes = [];
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) byte |= 0x80;
    bytes.push(byte);
  } while (v > 0n);
  return Uint8Array.from(bytes);
}

export function decodeVarint(bytes, offset = 0) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  for (;;) {
    if (pos >= bytes.length) throw new RangeError('decodeVarint: truncated input');
    const byte = bytes[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7n;
    if (shift > 70n) throw new RangeError('decodeVarint: varint too long');
  }
  const value = result <= BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(result)
    : result;
  return { value, bytesRead: pos - offset, nextOffset: pos };
}

// ------------------------------------------------------------ proto writer

class Writer {
  constructor() {
    this.chunks = [];
    this.length = 0;
  }

  raw(bytes) {
    this.chunks.push(bytes);
    this.length += bytes.length;
    return this;
  }

  varint(value) {
    return this.raw(encodeVarint(value));
  }

  tag(field, wireType) {
    return this.varint(field * 8 + wireType);
  }

  uint32(field, value) {
    this.tag(field, 0);
    return this.varint(value);
  }

  int64(field, value) {
    this.tag(field, 0);
    return this.varint(value);
  }

  sint64(field, value) {
    this.tag(field, 0);
    return this.varint(zigzagEncode(value));
  }

  bool(field, value) {
    return this.uint32(field, value ? 1 : 0);
  }

  double(field, value) {
    const buf = new Uint8Array(8);
    new DataView(buf.buffer).setFloat64(0, value, true);
    this.tag(field, 1);
    return this.raw(buf);
  }

  float(field, value) {
    const buf = new Uint8Array(4);
    new DataView(buf.buffer).setFloat32(0, value, true);
    this.tag(field, 5);
    return this.raw(buf);
  }

  bytes(field, data) {
    this.tag(field, 2);
    this.varint(data.length);
    return this.raw(data);
  }

  string(field, text) {
    return this.bytes(field, new TextEncoder().encode(text));
  }

  message(field, writer) {
    return this.bytes(field, writer.finish());
  }

  packedUint32(field, values) {
    if (!values.length) return this;
    const inner = new Writer();
    for (const v of values) inner.varint(v);
    return this.bytes(field, inner.finish());
  }

  finish() {
    const out = new Uint8Array(this.length);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}

// ------------------------------------------------------------ proto reader

class Reader {
  constructor(bytes, start = 0, end = bytes.length) {
    this.data = bytes;
    this.pos = start;
    this.end = end;
  }

  get done() {
    return this.pos >= this.end;
  }

  varint() {
    const { value, nextOffset } = decodeVarint(this.data, this.pos);
    if (nextOffset > this.end) throw new RangeError('Reader: varint overruns message');
    this.pos = nextOffset;
    return value;
  }

  tag() {
    const value = Number(this.varint());
    return { field: Math.floor(value / 8), wireType: value % 8 };
  }

  bytes() {
    const length = Number(this.varint());
    if (this.pos + length > this.end) {
      throw new RangeError('Reader: length-delimited field overruns message');
    }
    const slice = this.data.subarray(this.pos, this.pos + length);
    this.pos += length;
    return slice;
  }

  string() {
    return new TextDecoder().decode(this.bytes());
  }

  double() {
    const view = new DataView(
      this.data.buffer, this.data.byteOffset + this.pos, 8,
    );
    this.pos += 8;
    return view.getFloat64(0, true);
  }

  float() {
    const view = new DataView(
      this.data.buffer, this.data.byteOffset + this.pos, 4,
    );
    this.pos += 4;
    return view.getFloat32(0, true);
  }

  packedUint32() {
    const data = this.bytes();
    const inner = new Reader(data);
    const values = [];
    while (!inner.done) values.push(Number(inner.varint()));
    return values;
  }

  skip(wireType) {
    switch (wireType) {
      case 0: this.varint(); break;
      case 1: this.pos += 8; break;
      case 2: this.bytes(); break;
      case 5: this.pos += 4; break;
      default: throw new RangeError(`Reader: unsupported wire type ${wireType}`);
    }
    if (this.pos > this.end) throw new RangeError('Reader: skip overruns message');
  }
}

// ---------------------------------------------------------------- geometry

function commandInteger(id, count) {
  return (count << 3) | id;
}

/**
 * Encode rings (array of [x,y] integer pairs) into the MVT geometry
 * command stream. Polygons get a ClosePath per ring; the duplicated
 * closing vertex of a GeoJSON-style ring is dropped, per spec.
 */
export function encodeGeometry(rings, type) {
  const commands = [];
  let cursorX = 0;
  let cursorY = 0;
  for (const ring of rings) {
    let points = ring;
    if (type === GeomType.POLYGON && points.length > 1) {
      const first = points[0];
      const last = points[points.length - 1];
      if (first[0] === last[0] && first[1] === last[1]) {
        points = points.slice(0, -1);
      }
    }
    if (!points.length) continue;
    commands.push(commandInteger(Command.MOVE_TO, 1));
    commands.push(zigzagEncode(points[0][0] - cursorX));
    commands.push(zigzagEncode(points[0][1] - cursorY));
    cursorX = points[0][0];
    cursorY = points[0][1];
    if (points.length > 1) {
      commands.push(commandInteger(Command.LINE_TO, points.length - 1));
      for (let i = 1; i < points.length; i++) {
        commands.push(zigzagEncode(points[i][0] - cursorX));
        commands.push(zigzagEncode(points[i][1] - cursorY));
        cursorX = points[i][0];
        cursorY = points[i][1];
      }
    }
    if (type === GeomType.POLYGON) {
      commands.push(commandInteger(Command.CLOSE_PATH, 1));
      // Cursor returns to the ring start after ClosePath.
      cursorX = points[0][0];
      cursorY = points[0][1];
    }
  }
  return commands;
}

/** Decode an MVT geometry command stream back into rings of [x,y]. */
export function decodeGeometry(commands) {
  const rings = [];
  let ring = null;
  let x = 0;
  let y = 0;
  let i = 0;
  const readPoint = () => {
    if (i + 1 >= commands.length) throw new RangeError('decodeGeometry: truncated');
    x += zigzagDecode(commands[i++]);
    y += zigzagDecode(commands[i++]);
    return [x, y];
  };
  while (i < commands.length) {
    const cmd = commands[i++];
    const id = cmd & 0x7;
    const count = cmd >> 3;
    if (id === Command.MOVE_TO) {
      for (let c = 0; c < count; c++) {
        ring = [readPoint()];
        rings.push(ring);
      }
    } else if (id === Command.LINE_TO) {
      if (!ring) throw new RangeError('decodeGeometry: LineTo before MoveTo');
      for (let c = 0; c < count; c++) ring.push(readPoint());
    } else if (id === Command.CLOSE_PATH) {
      if (!ring || !ring.length) throw new RangeError('decodeGeometry: stray ClosePath');
      const [sx, sy] = ring[0];
      // Spec: ClosePath connects back to the MoveTo point.
      if (x !== sx || y !== sy) ring.push([sx, sy]);
      else ring.push([sx, sy]);
      x = sx;
      y = sy;
      ring = null;
    } else {
      throw new RangeError(`decodeGeometry: unknown command id ${id}`);
    }
  }
  return rings;
}

// ------------------------------------------------------------------- values

function writeValue(writer, value) {
  if (typeof value === 'string') writer.string(1, value);
  else if (typeof value === 'boolean') writer.bool(7, value);
  else if (typeof value === 'number') {
    if (Number.isInteger(value) && value >= 0) writer.uint32(5, value);
    else if (Number.isInteger(value)) writer.sint64(6, value);
    else writer.double(3, value);
  } else if (value === null || value === undefined) {
    // MVT has no null; encode as empty string is lossy, so callers are
    // expected to drop nulls. We still emit an empty Value message.
  } else {
    writer.string(1, JSON.stringify(value));
  }
}

function readValue(bytes) {
  const reader = new Reader(bytes);
  let value = null;
  while (!reader.done) {
    const { field, wireType } = reader.tag();
    switch (field) {
      case 1: value = reader.string(); break;
      case 2: value = reader.float(); break;
      case 3: value = reader.double(); break;
      case 4: { // int64 (may be negative two's complement)
        const raw = reader.varint();
        value = typeof raw === 'bigint'
          ? Number(BigInt.asIntN(64, raw))
          : raw;
        break;
      }
      case 5: value = Number(reader.varint()); break;
      case 6: value = zigzagDecode(Number(reader.varint())); break;
      case 7: value = Number(reader.varint()) !== 0; break;
      default: reader.skip(wireType);
    }
  }
  return value;
}

// -------------------------------------------------------------------- tile

function encodeFeature(feature, keys, keyIndex, values, valueIndex) {
  const writer = new Writer();
  const type = feature.type ?? GeomType.UNKNOWN;
  writer.uint32(1, type);
  const properties = feature.properties ?? {};
  const tags = [];
  for (const [key, value] of Object.entries(properties)) {
    if (value === null || value === undefined) continue;
    let ki = keyIndex.get(key);
    if (ki === undefined) {
      ki = keys.length;
      keys.push(key);
      keyIndex.set(key, ki);
    }
    const valueKey = `${typeof value}:${String(value)}`;
    let vi = valueIndex.get(valueKey);
    if (vi === undefined) {
      vi = values.length;
      values.push(value);
      valueIndex.set(valueKey, vi);
    }
    tags.push(ki, vi);
  }
  writer.packedUint32(2, tags);
  const geometry = feature.geometryCommands
    ?? encodeGeometry(feature.geometry ?? [], type);
  writer.packedUint32(3, geometry);
  if (feature.id) { // id 0 is the proto default; omitting is equivalent
    writer.uint32(4, feature.id);
  }
  return writer;
}

function encodeLayer(layer) {
  const keys = [];
  const keyIndex = new Map();
  const values = [];
  const valueIndex = new Map();
  const featureWriters = (layer.features ?? []).map((feature) => (
    encodeFeature(feature, keys, keyIndex, values, valueIndex)
  ));
  const writer = new Writer();
  writer.uint32(15, layer.version ?? 2);
  writer.string(1, layer.name ?? '');
  for (const feature of featureWriters) writer.message(2, feature);
  for (const key of keys) writer.string(3, key);
  for (const value of values) {
    const valueWriter = new Writer();
    writeValue(valueWriter, value);
    writer.message(4, valueWriter);
  }
  writer.uint32(5, layer.extent ?? DEFAULT_EXTENT);
  return writer;
}

export function encodeTile(tile) {
  const writer = new Writer();
  for (const layer of tile.layers ?? []) {
    writer.message(3, encodeLayer(layer));
  }
  return writer.finish();
}

function decodeFeature(bytes, keys, values) {
  const reader = new Reader(bytes);
  const feature = {
    id: 0, type: GeomType.UNKNOWN, geometry: [], geometryCommands: [],
    properties: {},
  };
  let tags = [];
  while (!reader.done) {
    const { field, wireType } = reader.tag();
    switch (field) {
      case 1: feature.type = Number(reader.varint()); break;
      case 2:
        tags = wireType === 2 ? reader.packedUint32() : [Number(reader.varint())];
        break;
      case 3:
        feature.geometryCommands = wireType === 2
          ? reader.packedUint32()
          : [Number(reader.varint())];
        break;
      case 4: feature.id = Number(reader.varint()); break;
      default: reader.skip(wireType);
    }
  }
  for (let i = 0; i + 1 < tags.length; i += 2) {
    const key = keys[tags[i]];
    if (key !== undefined) feature.properties[key] = values[tags[i + 1]];
  }
  feature.geometry = decodeGeometry(feature.geometryCommands);
  return feature;
}

function decodeLayer(bytes) {
  const reader = new Reader(bytes);
  const layer = {
    name: '', version: 1, extent: DEFAULT_EXTENT, features: [],
  };
  const keys = [];
  const values = [];
  const featureBlobs = [];
  while (!reader.done) {
    const { field, wireType } = reader.tag();
    switch (field) {
      case 15: layer.version = Number(reader.varint()); break;
      case 1: layer.name = reader.string(); break;
      case 2: featureBlobs.push(reader.bytes()); break;
      case 3: keys.push(reader.string()); break;
      case 4: values.push(readValue(reader.bytes())); break;
      case 5: layer.extent = Number(reader.varint()); break;
      default: reader.skip(wireType);
    }
  }
  // Features reference keys/values by index, so decode them last
  // regardless of field order in the message.
  layer.features = featureBlobs.map((blob) => decodeFeature(blob, keys, values));
  return layer;
}

export function decodeTile(bytes) {
  const input = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  const reader = new Reader(input);
  const tile = { layers: [] };
  while (!reader.done) {
    const { field, wireType } = reader.tag();
    if (field === 3) tile.layers.push(decodeLayer(reader.bytes()));
    else reader.skip(wireType);
  }
  return tile;
}

// --------------------------------------------------------------- validation

export function validateTile(tile) {
  const errors = [];
  if (!tile || !Array.isArray(tile.layers)) {
    return ['tile.layers must be an array'];
  }
  const names = new Set();
  tile.layers.forEach((layer, li) => {
    const where = `layers[${li}]`;
    if (!layer.name) errors.push(`${where}: missing name`);
    if (names.has(layer.name)) errors.push(`${where}: duplicate layer name ${layer.name}`);
    names.add(layer.name);
    if (layer.version !== undefined && ![1, 2].includes(layer.version)) {
      errors.push(`${where}: unsupported version ${layer.version}`);
    }
    const extent = layer.extent ?? DEFAULT_EXTENT;
    if (!Number.isInteger(extent) || extent <= 0) {
      errors.push(`${where}: extent must be a positive integer`);
    }
    (layer.features ?? []).forEach((feature, fi) => {
      const at = `${where}.features[${fi}]`;
      if (![0, 1, 2, 3].includes(feature.type ?? 0)) {
        errors.push(`${at}: invalid geometry type ${feature.type}`);
      }
      if (feature.id !== undefined
        && (!Number.isInteger(feature.id) || feature.id < 0)) {
        errors.push(`${at}: id must be a non-negative integer`);
      }
      for (const ring of feature.geometry ?? []) {
        for (const point of ring) {
          if (!Number.isInteger(point[0]) || !Number.isInteger(point[1])) {
            errors.push(`${at}: geometry coordinates must be integers`);
            return;
          }
        }
        if (feature.type === GeomType.POLYGON && ring.length < 3) {
          errors.push(`${at}: polygon ring needs at least 3 points`);
        }
        if (feature.type === GeomType.LINESTRING && ring.length < 2) {
          errors.push(`${at}: linestring needs at least 2 points`);
        }
      }
    });
  });
  return errors;
}

// ------------------------------------------------------------ GeoJSON bridge

const GEOJSON_TYPES = {
  Point: GeomType.POINT,
  MultiPoint: GeomType.POINT,
  LineString: GeomType.LINESTRING,
  MultiLineString: GeomType.LINESTRING,
  Polygon: GeomType.POLYGON,
  MultiPolygon: GeomType.POLYGON,
};

function projectPoint(lon, lat, tile, extent) {
  const frac = lonLatToTileFraction(lon, lat, tile.z);
  return [
    Math.round((frac.x - tile.x) * extent),
    Math.round((frac.y - tile.y) * extent),
  ];
}

function projectRing(coords, tile, extent) {
  const ring = [];
  for (const [lon, lat] of coords) {
    const point = projectPoint(lon, lat, tile, extent);
    const last = ring[ring.length - 1];
    if (!last || last[0] !== point[0] || last[1] !== point[1]) ring.push(point);
  }
  return ring;
}

/** Convert a GeoJSON Feature into an MVT feature for tile {z,x,y}. */
export function geoJsonToMvtFeature(feature, tile, extent = DEFAULT_EXTENT) {
  const geometry = feature.geometry;
  if (!geometry || !(geometry.type in GEOJSON_TYPES)) return null;
  const type = GEOJSON_TYPES[geometry.type];
  let rings;
  switch (geometry.type) {
    case 'Point':
      rings = [[projectPoint(geometry.coordinates[0], geometry.coordinates[1], tile, extent)]];
      break;
    case 'MultiPoint':
      rings = geometry.coordinates.map(([lon, lat]) => [
        projectPoint(lon, lat, tile, extent),
      ]);
      break;
    case 'LineString':
      rings = [projectRing(geometry.coordinates, tile, extent)];
      break;
    case 'MultiLineString':
    case 'Polygon':
      rings = geometry.coordinates.map((ring) => projectRing(ring, tile, extent));
      break;
    case 'MultiPolygon':
      rings = geometry.coordinates.flatMap(
        (polygon) => polygon.map((ring) => projectRing(ring, tile, extent)),
      );
      break;
    default:
      return null;
  }
  rings = rings.filter((ring) => ring.length > 0);
  return {
    id: Number.isInteger(feature.id) ? feature.id : undefined,
    type,
    geometry: rings,
    properties: { ...(feature.properties ?? {}) },
  };
}

function unprojectPoint(point, tile, extent) {
  const bbox = tileToBBox(tile.z, tile.x, tile.y);
  // Linear interpolation in tile space is exact in x, and in y it is
  // exact in Mercator space; convert through world coordinates.
  const n = 2 ** tile.z;
  const worldX = (tile.x + point[0] / extent) / n;
  const worldY = (tile.y + point[1] / extent) / n;
  const lon = worldX * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * worldY))) * 180 / Math.PI;
  void bbox;
  return [lon, lat];
}

/** Convert a decoded MVT feature back to a GeoJSON Feature. */
export function mvtFeatureToGeoJson(feature, tile, extent = DEFAULT_EXTENT) {
  const rings = (feature.geometry ?? []).map(
    (ring) => ring.map((point) => unprojectPoint(point, tile, extent)),
  );
  let geometry = null;
  if (feature.type === GeomType.POINT) {
    const points = rings.map((ring) => ring[0]).filter(Boolean);
    geometry = points.length === 1
      ? { type: 'Point', coordinates: points[0] }
      : { type: 'MultiPoint', coordinates: points };
  } else if (feature.type === GeomType.LINESTRING) {
    geometry = rings.length === 1
      ? { type: 'LineString', coordinates: rings[0] }
      : { type: 'MultiLineString', coordinates: rings };
  } else if (feature.type === GeomType.POLYGON) {
    geometry = { type: 'Polygon', coordinates: rings };
  }
  return {
    type: 'Feature',
    id: feature.id,
    properties: { ...feature.properties },
    geometry,
  };
}

export function layerToGeoJson(layer, tile) {
  return {
    type: 'FeatureCollection',
    features: (layer.features ?? []).map(
      (feature) => mvtFeatureToGeoJson(feature, tile, layer.extent ?? DEFAULT_EXTENT),
    ),
  };
}

/** Rough encoded-size estimate without actually encoding. */
export function estimateTileBytes(tile) {
  let total = 0;
  for (const layer of tile.layers ?? []) {
    total += (layer.name?.length ?? 0) + 16;
    const seenKeys = new Set();
    for (const feature of layer.features ?? []) {
      total += 8;
      for (const ring of feature.geometry ?? []) total += ring.length * 4 + 4;
      for (const [key, value] of Object.entries(feature.properties ?? {})) {
        if (!seenKeys.has(key)) { seenKeys.add(key); total += key.length + 2; }
        total += String(value).length + 4;
      }
    }
  }
  return total;
}
