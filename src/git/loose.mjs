import { deflateSync, inflateSync } from 'node:zlib';
import { assertOid, frameObject, hashObject, isOid, parseObjectFrame, toBuffer } from './hash.mjs';
import { joinPath } from './fs.mjs';
import { PackReader } from './pack.mjs';
import { parseObject, referencedOids, serializeObject } from './objects.mjs';

export class ObjectNotFoundError extends Error {
  constructor(oid) {
    super(`object not found: ${oid}`);
    this.name = 'ObjectNotFoundError';
    this.oid = oid;
  }
}

export class ObjectStore {
  constructor(fs, gitDir) {
    this.fs = fs;
    this.gitDir = gitDir;
    this.objectsDir = joinPath(gitDir, 'objects');
    this.packDir = joinPath(this.objectsDir, 'pack');
    this.infoDir = joinPath(this.objectsDir, 'info');
    this.packs = [];
    this.cache = new Map();
    this.compressionLevel = 6;
  }

  init() {
    this.fs.mkdirp(this.objectsDir);
    this.fs.mkdirp(this.packDir);
    this.fs.mkdirp(this.infoDir);
    for (const prefix of ['00', '01', '02']) void prefix;
    return this;
  }

  loosePath(oid) {
    assertOid(oid);
    return joinPath(this.objectsDir, oid.slice(0, 2), oid.slice(2));
  }

  hasLoose(oid) {
    return isOid(oid) && this.fs.exists(this.loosePath(oid));
  }

  has(oid) {
    if (!isOid(oid)) return false;
    if (this.cache.has(oid) || this.hasLoose(oid)) return true;
    return this.packs.some((pack) => pack.has(oid));
  }

  write(type, payload) {
    const data = serializeObject(type, payload);
    const oid = hashObject(type, data);
    this.writeRaw(type, data, oid);
    return oid;
  }

  writeRaw(type, payload, oid = undefined) {
    const data = toBuffer(payload);
    const resolvedOid = oid ?? hashObject(type, data);
    assertOid(resolvedOid);
    const recomputed = hashObject(type, data);
    if (recomputed !== resolvedOid) throw new Error(`refusing to write object with mismatched oid ${resolvedOid} != ${recomputed}`);
    this.cache.set(resolvedOid, { oid: resolvedOid, type, payload: Buffer.from(data) });
    if (this.hasLoose(resolvedOid)) return resolvedOid;
    if (this.packs.some((pack) => pack.has(resolvedOid))) return resolvedOid;
    const path = this.loosePath(resolvedOid);
    this.fs.mkdirp(joinPath(this.objectsDir, resolvedOid.slice(0, 2)));
    const compressed = deflateSync(frameObject(type, data), { level: this.compressionLevel });
    const temporary = `${path}.tmp-${resolvedOid.slice(0, 8)}`;
    this.fs.writeFile(temporary, compressed, { mode: 0o100444 });
    this.fs.rename(temporary, path);
    return resolvedOid;
  }

  writeBlob(content) {
    return this.write('blob', toBuffer(content));
  }

  writeTree(entries) {
    return this.write('tree', entries);
  }

  writeCommit(commit) {
    return this.write('commit', commit);
  }

  writeTag(tag) {
    return this.write('tag', tag);
  }

  readLoose(oid) {
    assertOid(oid);
    const path = this.loosePath(oid);
    if (!this.fs.exists(path)) throw new ObjectNotFoundError(oid);
    const compressed = this.fs.readFile(path);
    let framed;
    try {
      framed = inflateSync(compressed);
    } catch (error) {
      throw new Error(`corrupt loose object ${oid}: ${error.message}`);
    }
    const parsed = parseObjectFrame(framed);
    const recomputed = hashObject(parsed.type, parsed.payload);
    if (recomputed !== oid) throw new Error(`loose object hash mismatch: ${oid} != ${recomputed}`);
    return { oid, type: parsed.type, payload: parsed.payload };
  }

  read(oid) {
    assertOid(oid);
    if (this.cache.has(oid)) {
      const cached = this.cache.get(oid);
      return { oid, type: cached.type, payload: Buffer.from(cached.payload) };
    }
    if (this.hasLoose(oid)) {
      const object = this.readLoose(oid);
      this.cache.set(oid, object);
      return { ...object, payload: Buffer.from(object.payload) };
    }
    for (const pack of this.packs) {
      const object = pack.get(oid);
      if (object) {
        this.cache.set(oid, object);
        return { oid, type: object.type, payload: Buffer.from(object.payload) };
      }
    }
    throw new ObjectNotFoundError(oid);
  }

  readParsed(oid) {
    const object = this.read(oid);
    return { ...object, parsed: parseObject(object.type, object.payload) };
  }

  typeOf(oid) {
    return this.read(oid).type;
  }

  sizeOf(oid) {
    return this.read(oid).payload.length;
  }

  listLoose() {
    const oids = [];
    if (!this.fs.exists(this.objectsDir)) return oids;
    for (const prefix of this.fs.readdir(this.objectsDir)) {
      if (!/^[0-9a-f]{2}$/.test(prefix)) continue;
      const dir = joinPath(this.objectsDir, prefix);
      if (!this.fs.isDirectory(dir)) continue;
      for (const rest of this.fs.readdir(dir)) {
        if (/^[0-9a-f]{38}$/.test(rest)) oids.push(`${prefix}${rest}`);
      }
    }
    return oids.sort();
  }

  listPacked() {
    const oids = new Set();
    for (const pack of this.packs) for (const oid of pack.oids()) oids.add(oid);
    return [...oids].sort();
  }

  listAll() {
    return [...new Set([...this.listLoose(), ...this.listPacked(), ...this.cache.keys()])].sort();
  }

  findByPrefix(prefix) {
    const matches = this.listAll().filter((oid) => oid.startsWith(prefix));
    if (matches.length === 0) throw new ObjectNotFoundError(prefix);
    if (matches.length > 1 && prefix.length < 40) throw new Error(`short object ID ${prefix} is ambiguous`);
    return matches[0];
  }

  addPack(buffer) {
    const reader = buffer instanceof PackReader ? buffer : new PackReader(buffer);
    if (!this.packs.some((pack) => pack.checksum === reader.checksum)) this.packs.push(reader);
    return reader;
  }

  loadPacks() {
    const loaded = [];
    if (!this.fs.exists(this.packDir)) return loaded;
    for (const name of this.fs.readdir(this.packDir)) {
      if (!name.endsWith('.pack')) continue;
      const reader = this.addPack(this.fs.readFile(joinPath(this.packDir, name)));
      loaded.push(reader);
    }
    return loaded;
  }

  storePack(packResult) {
    this.fs.mkdirp(this.packDir);
    const base = `pack-${packResult.checksum}`;
    const packPath = joinPath(this.packDir, `${base}.pack`);
    const indexPath = joinPath(this.packDir, `${base}.idx`);
    if (!this.fs.exists(packPath)) this.fs.writeFile(packPath, packResult.pack, { mode: 0o100444 });
    if (packResult.index && !this.fs.exists(indexPath)) this.fs.writeFile(indexPath, packResult.index, { mode: 0o100444 });
    this.addPack(packResult.pack);
    return { packPath, indexPath, checksum: packResult.checksum };
  }

  deleteLoose(oid) {
    assertOid(oid);
    const path = this.loosePath(oid);
    if (!this.fs.exists(path)) return false;
    this.fs.unlink(path);
    this.cache.delete(oid);
    return true;
  }

  pruneLoose(keepOids) {
    const keep = new Set(keepOids);
    let removed = 0;
    for (const oid of this.listLoose()) {
      if (!keep.has(oid)) {
        this.deleteLoose(oid);
        removed += 1;
      }
    }
    return removed;
  }

  reachableFrom(roots, options = {}) {
    const seen = new Set();
    const queue = [...roots];
    while (queue.length > 0) {
      const oid = queue.shift();
      if (seen.has(oid)) continue;
      if (!this.has(oid)) {
        if (options.allowMissing) continue;
        throw new ObjectNotFoundError(oid);
      }
      seen.add(oid);
      const object = this.read(oid);
      for (const referenced of referencedOids(object.type, object.payload)) {
        if (!seen.has(referenced)) queue.push(referenced);
      }
    }
    return seen;
  }

  collectObjects(oids) {
    return [...oids].map((oid) => this.read(oid));
  }

  fsck(roots = []) {
    const problems = [];
    const checked = new Set();
    const queue = roots.length > 0 ? [...roots] : this.listAll();
    while (queue.length > 0) {
      const oid = queue.shift();
      if (checked.has(oid)) continue;
      checked.add(oid);
      if (!this.has(oid)) {
        problems.push({ oid, problem: 'missing' });
        continue;
      }
      try {
        const object = this.read(oid);
        const recomputed = hashObject(object.type, object.payload);
        if (recomputed !== oid) problems.push({ oid, problem: `hash mismatch ${recomputed}` });
        for (const referenced of referencedOids(object.type, object.payload)) {
          if (!checked.has(referenced)) queue.push(referenced);
        }
      } catch (error) {
        problems.push({ oid, problem: error.message });
      }
    }
    const dangling = this.listAll().filter((oid) => roots.length > 0 && !checked.has(oid));
    return { ok: problems.length === 0, problems, checked: [...checked].sort(), dangling };
  }

  clearCache() {
    this.cache.clear();
  }
}
