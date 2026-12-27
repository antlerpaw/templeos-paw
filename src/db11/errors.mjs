export class QueueError extends Error {
  constructor(message, code = "QUEUE_ERROR", details = {}) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.details = details;
    this.retriable = false;
    this.timestamp = Date.now();
  }
  toJSON() {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      details: this.details,
      retriable: this.retriable,
      timestamp: this.timestamp,
    };
  }
}
export class ValidationError extends QueueError {
  constructor(message, details = {}) {
    super(message, "VALIDATION_ERROR", details);
  }
}
export class TopicNotFoundError extends QueueError {
  constructor(topic) {
    super(`topic not found: ${topic}`, "TOPIC_NOT_FOUND", { topic });
  }
}
export class TopicExistsError extends QueueError {
  constructor(topic) {
    super(`topic already exists: ${topic}`, "TOPIC_EXISTS", { topic });
  }
}
export class PartitionNotFoundError extends QueueError {
  constructor(topic, partition) {
    super(`partition not found: ${topic}/${partition}`, "PARTITION_NOT_FOUND", { topic, partition });
  }
}
export class OffsetOutOfRangeError extends QueueError {
  constructor(topic, partition, offset, logStart, logEnd) {
    super(`offset ${offset} out of range [${logStart}, ${logEnd}] for ${topic}/${partition}`, "OFFSET_OUT_OF_RANGE", { topic, partition, offset, logStart, logEnd });
    this.retriable = true;
  }
}
export class ProducerFencedError extends QueueError {
  constructor(producerId, epoch) {
    super(`producer ${producerId} fenced at epoch ${epoch}`, "PRODUCER_FENCED", { producerId, epoch });
  }
}
export class OutOfOrderSequenceError extends QueueError {
  constructor(producerId, partition, expected, actual) {
    super(`out of order sequence for ${producerId} partition ${partition}: expected ${expected}, got ${actual}`, "OUT_OF_ORDER_SEQUENCE", { producerId, partition, expected, actual });
    this.retriable = true;
  }
}
export class DuplicateSequenceError extends QueueError {
  constructor(producerId, partition, sequence) {
    super(`duplicate sequence ${sequence} for ${producerId} partition ${partition}`, "DUPLICATE_SEQUENCE", { producerId, partition, sequence });
  }
}
export class SchemaValidationError extends QueueError {
  constructor(subject, errors) {
    super(`schema validation failed for ${subject}: ${errors.map((e) => e.path + " " + e.message).join("; ")}`, "SCHEMA_VALIDATION_ERROR", { subject, errors });
    this.errors = errors;
  }
}
export class SchemaNotFoundError extends QueueError {
  constructor(subject, version) {
    super(`schema not found: ${subject}@${version}`, "SCHEMA_NOT_FOUND", { subject, version });
  }
}
export class IncompatibleSchemaError extends QueueError {
  constructor(subject, reasons) {
    super(`incompatible schema for ${subject}: ${reasons.join("; ")}`, "INCOMPATIBLE_SCHEMA", { subject, reasons });
    this.reasons = reasons;
  }
}
export class GroupNotFoundError extends QueueError {
  constructor(groupId) {
    super(`consumer group not found: ${groupId}`, "GROUP_NOT_FOUND", { groupId });
  }
}
export class MemberNotFoundError extends QueueError {
  constructor(groupId, memberId) {
    super(`member ${memberId} not found in group ${groupId}`, "MEMBER_NOT_FOUND", { groupId, memberId });
  }
}
export class IllegalGenerationError extends QueueError {
  constructor(groupId, expected, actual) {
    super(`illegal generation for ${groupId}: expected ${expected}, got ${actual}`, "ILLEGAL_GENERATION", { groupId, expected, actual });
    this.retriable = true;
  }
}
export class RebalanceInProgressError extends QueueError {
  constructor(groupId) {
    super(`rebalance in progress for group ${groupId}`, "REBALANCE_IN_PROGRESS", { groupId });
    this.retriable = true;
  }
}
export class QueueNotFoundError extends QueueError {
  constructor(queue) {
    super(`queue not found: ${queue}`, "QUEUE_NOT_FOUND", { queue });
  }
}
export class QueueExistsError extends QueueError {
  constructor(queue) {
    super(`queue already exists: ${queue}`, "QUEUE_EXISTS", { queue });
  }
}
export class ReceiptHandleInvalidError extends QueueError {
  constructor(receipt) {
    super(`invalid receipt handle: ${receipt}`, "RECEIPT_INVALID", { receipt });
  }
}
export class MessageTooLargeError extends QueueError {
  constructor(size, limit) {
    super(`message size ${size} exceeds limit ${limit}`, "MESSAGE_TOO_LARGE", { size, limit });
  }
}
export class TransactionError extends QueueError {
  constructor(message, details = {}) {
    super(message, "TRANSACTION_ERROR", details);
  }
}
export class TransactionAbortedError extends QueueError {
  constructor(txId) {
    super(`transaction aborted: ${txId}`, "TRANSACTION_ABORTED", { txId });
  }
}
export class BrokerUnavailableError extends QueueError {
  constructor(brokerId) {
    super(`broker unavailable: ${brokerId}`, "BROKER_UNAVAILABLE", { brokerId });
    this.retriable = true;
  }
}
export class NotLeaderError extends QueueError {
  constructor(topic, partition, leader) {
    super(`not leader for ${topic}/${partition}, leader is ${leader}`, "NOT_LEADER", { topic, partition, leader });
    this.retriable = true;
  }
}
export class NotEnoughReplicasError extends QueueError {
  constructor(topic, partition, isrSize, required) {
    super(`not enough replicas in ISR for ${topic}/${partition}: ${isrSize} < ${required}`, "NOT_ENOUGH_REPLICAS", { topic, partition, isrSize, required });
    this.retriable = true;
  }
}
export class CorruptionError extends QueueError {
  constructor(message, details = {}) {
    super(message, "CORRUPTION", details);
  }
}
export class QuotaExceededError extends QueueError {
  constructor(quota, limit, used) {
    super(`quota ${quota} exceeded: ${used} > ${limit}`, "QUOTA_EXCEEDED", { quota, limit, used });
    this.retriable = true;
  }
}
export class AuthorizationError extends QueueError {
  constructor(principal, action, resource) {
    super(`${principal} not authorized to ${action} ${resource}`, "AUTHORIZATION_ERROR", { principal, action, resource });
  }
}
export const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: "VALIDATION_ERROR",
  TOPIC_NOT_FOUND: "TOPIC_NOT_FOUND",
  TOPIC_EXISTS: "TOPIC_EXISTS",
  PARTITION_NOT_FOUND: "PARTITION_NOT_FOUND",
  OFFSET_OUT_OF_RANGE: "OFFSET_OUT_OF_RANGE",
  PRODUCER_FENCED: "PRODUCER_FENCED",
  OUT_OF_ORDER_SEQUENCE: "OUT_OF_ORDER_SEQUENCE",
  DUPLICATE_SEQUENCE: "DUPLICATE_SEQUENCE",
  SCHEMA_VALIDATION_ERROR: "SCHEMA_VALIDATION_ERROR",
  SCHEMA_NOT_FOUND: "SCHEMA_NOT_FOUND",
  INCOMPATIBLE_SCHEMA: "INCOMPATIBLE_SCHEMA",
  GROUP_NOT_FOUND: "GROUP_NOT_FOUND",
  MEMBER_NOT_FOUND: "MEMBER_NOT_FOUND",
  ILLEGAL_GENERATION: "ILLEGAL_GENERATION",
  REBALANCE_IN_PROGRESS: "REBALANCE_IN_PROGRESS",
  QUEUE_NOT_FOUND: "QUEUE_NOT_FOUND",
  QUEUE_EXISTS: "QUEUE_EXISTS",
  RECEIPT_INVALID: "RECEIPT_INVALID",
  MESSAGE_TOO_LARGE: "MESSAGE_TOO_LARGE",
  TRANSACTION_ERROR: "TRANSACTION_ERROR",
  TRANSACTION_ABORTED: "TRANSACTION_ABORTED",
  BROKER_UNAVAILABLE: "BROKER_UNAVAILABLE",
  NOT_LEADER: "NOT_LEADER",
  NOT_ENOUGH_REPLICAS: "NOT_ENOUGH_REPLICAS",
  CORRUPTION: "CORRUPTION",
  QUOTA_EXCEEDED: "QUOTA_EXCEEDED",
  AUTHORIZATION_ERROR: "AUTHORIZATION_ERROR",
});
export function isRetriable(error) {
  if (!error) return false;
  if (error.retriable === true) return true;
  const retriableCodes = new Set(["OFFSET_OUT_OF_RANGE", "OUT_OF_ORDER_SEQUENCE", "ILLEGAL_GENERATION", "REBALANCE_IN_PROGRESS", "BROKER_UNAVAILABLE", "NOT_LEADER", "NOT_ENOUGH_REPLICAS", "QUOTA_EXCEEDED"]);
  return retriableCodes.has(error.code);
}
export function wrapError(error, context) {
  if (error instanceof QueueError) {
    error.details = { ...error.details, context };
    return error;
  }
  const wrapped = new QueueError(`${context}: ${error?.message ?? String(error)}`, "INTERNAL_ERROR", { context });
  wrapped.cause = error;
  return wrapped;
}
