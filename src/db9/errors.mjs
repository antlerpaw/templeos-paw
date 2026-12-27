export class Db9Error extends Error {
  constructor(message, code) {
    super(message);
    this.name = this.constructor.name;
    this.code = code || 'DB9_ERROR';
  }
}
export class DuplicateKeyError extends Db9Error {
  constructor(message, keyValue, indexName) {
    super(message, 'DUPLICATE_KEY');
    this.keyValue = keyValue;
    this.indexName = indexName;
  }
}
export class ValidationError extends Db9Error {
  constructor(message, errors) {
    super(message, 'VALIDATION_FAILED');
    this.errors = errors || [];
  }
}
export class QueryError extends Db9Error {
  constructor(message) {
    super(message, 'QUERY_ERROR');
  }
}
export class UpdateError extends Db9Error {
  constructor(message) {
    super(message, 'UPDATE_ERROR');
  }
}
export class AggregationError extends Db9Error {
  constructor(message) {
    super(message, 'AGGREGATION_ERROR');
  }
}
export class IndexError extends Db9Error {
  constructor(message) {
    super(message, 'INDEX_ERROR');
  }
}
export class TransactionError extends Db9Error {
  constructor(message) {
    super(message, 'TRANSACTION_ERROR');
  }
}
export class BulkWriteError extends Db9Error {
  constructor(message, result, writeErrors) {
    super(message, 'BULK_WRITE_ERROR');
    this.result = result;
    this.writeErrors = writeErrors || [];
  }
}
export function assert(condition, ErrorClass, message) {
  if (!condition) {
    throw new ErrorClass(message);
  }
  return true;
}
