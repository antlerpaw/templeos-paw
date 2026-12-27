import { randomBytes } from 'node:crypto';
import { Db9Error } from './errors.mjs';

let counter = Math.floor(Math.random() * 0xffffff);
const processUnique = randomBytes(5);

export class ObjectId {
  constructor(value) {
    if (value === undefined || value === null) {
      this._bytes = ObjectId.generateBytes();
    } else if (value instanceof ObjectId) {
      this._bytes = Buffer.from(value._bytes);
    } else if (typeof value === 'string') {
      if (!ObjectId.isValid(value)) {
        throw new Db9Error('Invalid ObjectId hex string: ' + value, 'INVALID_OBJECT_ID');
      }
      this._bytes = Buffer.from(value, 'hex');
    } else if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
      if (value.length !== 12) {
        throw new Db9Error('ObjectId byte length must be 12', 'INVALID_OBJECT_ID');
      }
      this._bytes = Buffer.from(value);
    } else if (typeof value === 'number') {
      this._bytes = Buffer.alloc(12);
      this._bytes.writeUInt32BE(Math.floor(value), 0);
    } else {
      throw new Db9Error('Unsupported ObjectId input', 'INVALID_OBJECT_ID');
    }
  }
  static generateBytes() {
    const bytes = Buffer.alloc(12);
    const seconds = Math.floor(Date.now() / 1000);
    bytes.writeUInt32BE(seconds >>> 0, 0);
    processUnique.copy(bytes, 4, 0, 5);
    counter = (counter + 1) % 0x1000000;
    bytes[9] = (counter >> 16) & 0xff;
    bytes[10] = (counter >> 8) & 0xff;
    bytes[11] = counter & 0xff;
    return bytes;
  }
  static isValid(value) {
    if (value instanceof ObjectId) {
      return true;
    }
    if (typeof value === 'string') {
      return /^[0-9a-fA-F]{24}$/.test(value);
    }
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
      return value.length === 12;
    }
    return false;
  }
  static createFromHexString(hex) {
    return new ObjectId(hex);
  }
  static createFromTime(seconds) {
    return new ObjectId(seconds);
  }
  toHexString() {
    return this._bytes.toString('hex');
  }
  toString() {
    return this.toHexString();
  }
  toJSON() {
    return { $oid: this.toHexString() };
  }
  equals(other) {
    if (other === null || other === undefined) {
      return false;
    }
    const otherId = other instanceof ObjectId ? other : null;
    if (!otherId) {
      if (typeof other === 'string' && ObjectId.isValid(other)) {
        return this.toHexString() === other.toLowerCase();
      }
      return false;
    }
    return this._bytes.equals(otherId._bytes);
  }
  getTimestamp() {
    const seconds = this._bytes.readUInt32BE(0);
    return new Date(seconds * 1000);
  }
  compareTo(other) {
    const otherBytes = other instanceof ObjectId ? other._bytes : new ObjectId(other)._bytes;
    return Buffer.compare(this._bytes, otherBytes);
  }
  clone() {
    return new ObjectId(this);
  }
  inspect() {
    return 'ObjectId("' + this.toHexString() + '")';
  }
}
export function isObjectIdLike(value) {
  if (value instanceof ObjectId) {
    return true;
  }
  if (value && typeof value === 'object' && typeof value.$oid === 'string') {
    return ObjectId.isValid(value.$oid);
  }
  return false;
}
export function reviveObjectId(value) {
  if (value instanceof ObjectId) {
    return value.clone();
  }
  if (isObjectIdLike(value)) {
    return new ObjectId(value.$oid);
  }
  return null;
}
