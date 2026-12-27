export { Database, Session, createDatabase } from './database.mjs';
export { Collection, Cursor, ChangeStream } from './collection.mjs';
export { ObjectId, isObjectIdLike } from './objectid.mjs';
export {
  Db9Error, DuplicateKeyError, ValidationError, QueryError,
  UpdateError, AggregationError, IndexError, TransactionError, BulkWriteError,
} from './errors.mjs';
export {
  clone, deepEqual, compareValues, encodeKey, getPath, setPath,
  unsetPath, hasPath, typeOfValue, estimateSize,
  serializeValue, deserializeValue, MISSING,
} from './values.mjs';
export {
  matches, validateFilter, sortDocuments, tokenizeText, textScore,
} from './query.mjs';
export { applyProjection, analyzeProjection } from './projection.mjs';
export { applyUpdate, buildUpsertDocument, validateUpdate } from './update.mjs';
export { Index, IndexManager, planQuery } from './indexes.mjs';
export { runPipeline, evaluateExpression } from './aggregation.mjs';
export { validateDocument, compileValidator } from './schema.mjs';
export {
  WriteAheadLog, crc32, makeSnapshot, verifySnapshot,
  snapshotToJson, snapshotFromJson,
} from './wal.mjs';
import { Database, createDatabase } from './database.mjs';
export function connect(name, options) {
  return createDatabase(name, options);
}
export const version = '1.0.0';
export default Database;
