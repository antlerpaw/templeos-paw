import { ValidationError } from "./errors.mjs";
export function isValidTopicName(v) {
  return typeof v==='string' && /^[A-Za-z0-9._-]{1,249}$/.test(v) && v!=='.' && v!=='..';
}
export function assertTopicName(v, field = "topic name") {
  if (!isValidTopicName(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidQueueName(v) {
  return typeof v==='string' && /^[A-Za-z0-9_-]{1,80}(\.fifo)?$/.test(v);
}
export function assertQueueName(v, field = "queue name") {
  if (!isValidQueueName(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidGroupId(v) {
  return typeof v==='string' && v.length>=1 && v.length<=255 && !/\s/.test(v);
}
export function assertGroupId(v, field = "group id") {
  if (!isValidGroupId(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidMemberId(v) {
  return typeof v==='string' && v.length>=1 && v.length<=255;
}
export function assertMemberId(v, field = "member id") {
  if (!isValidMemberId(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidProducerId(v) {
  return typeof v==='string' && v.length>=1 && v.length<=255;
}
export function assertProducerId(v, field = "producer id") {
  if (!isValidProducerId(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidTransactionalId(v) {
  return typeof v==='string' && v.length>=1 && v.length<=255;
}
export function assertTransactionalId(v, field = "transactional id") {
  if (!isValidTransactionalId(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidPartitionCount(v) {
  return Number.isInteger(v) && v>=1 && v<=10000;
}
export function assertPartitionCount(v, field = "partition count") {
  if (!isValidPartitionCount(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidReplicationFactor(v) {
  return Number.isInteger(v) && v>=1 && v<=100;
}
export function assertReplicationFactor(v, field = "replication factor") {
  if (!isValidReplicationFactor(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidOffset(v) {
  return Number.isInteger(v) && v>=-2;
}
export function assertOffset(v, field = "offset") {
  if (!isValidOffset(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidSequence(v) {
  return Number.isInteger(v) && v>=0;
}
export function assertSequence(v, field = "sequence") {
  if (!isValidSequence(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidEpoch(v) {
  return Number.isInteger(v) && v>=0;
}
export function assertEpoch(v, field = "epoch") {
  if (!isValidEpoch(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidGeneration(v) {
  return Number.isInteger(v) && v>=0;
}
export function assertGeneration(v, field = "generation") {
  if (!isValidGeneration(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidPriority(v) {
  return Number.isInteger(v) && v>=-100 && v<=100;
}
export function assertPriority(v, field = "priority") {
  if (!isValidPriority(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidDelayMs(v) {
  return Number.isFinite(v) && v>=0 && v<=900000;
}
export function assertDelayMs(v, field = "delay ms") {
  if (!isValidDelayMs(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidVisibilityMs(v) {
  return Number.isFinite(v) && v>=0 && v<=43200000;
}
export function assertVisibilityMs(v, field = "visibility ms") {
  if (!isValidVisibilityMs(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidRetentionMs(v) {
  return Number.isFinite(v) && (v===-1 || v>=0);
}
export function assertRetentionMs(v, field = "retention ms") {
  if (!isValidRetentionMs(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidRetentionBytes(v) {
  return Number.isFinite(v) && (v===-1 || v>=0);
}
export function assertRetentionBytes(v, field = "retention bytes") {
  if (!isValidRetentionBytes(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidSegmentBytes(v) {
  return Number.isInteger(v) && v>=1024;
}
export function assertSegmentBytes(v, field = "segment bytes") {
  if (!isValidSegmentBytes(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidMaxMessageBytes(v) {
  return Number.isInteger(v) && v>=1 && v<=104857600;
}
export function assertMaxMessageBytes(v, field = "max message bytes") {
  if (!isValidMaxMessageBytes(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidBatchSize(v) {
  return Number.isInteger(v) && v>=1 && v<=100000;
}
export function assertBatchSize(v, field = "batch size") {
  if (!isValidBatchSize(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidFetchMaxBytes(v) {
  return Number.isInteger(v) && v>=1;
}
export function assertFetchMaxBytes(v, field = "fetch max bytes") {
  if (!isValidFetchMaxBytes(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidSessionTimeoutMs(v) {
  return Number.isFinite(v) && v>=1000 && v<=3600000;
}
export function assertSessionTimeoutMs(v, field = "session timeout ms") {
  if (!isValidSessionTimeoutMs(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidHeartbeatMs(v) {
  return Number.isFinite(v) && v>=100 && v<=3600000;
}
export function assertHeartbeatMs(v, field = "heartbeat ms") {
  if (!isValidHeartbeatMs(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidMaxReceiveCount(v) {
  return Number.isInteger(v) && v>=1 && v<=1000;
}
export function assertMaxReceiveCount(v, field = "max receive count") {
  if (!isValidMaxReceiveCount(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidDedupWindowMs(v) {
  return Number.isFinite(v) && v>=0 && v<=86400000;
}
export function assertDedupWindowMs(v, field = "dedup window ms") {
  if (!isValidDedupWindowMs(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidAcks(v) {
  return v===0||v===1||v===-1||v==='all'||v==='0'||v==='1';
}
export function assertAcks(v, field = "acks") {
  if (!isValidAcks(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidCleanupPolicy(v) {
  return v==='delete'||v==='compact'||v==='compact,delete';
}
export function assertCleanupPolicy(v, field = "cleanup policy") {
  if (!isValidCleanupPolicy(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidAssignorName(v) {
  return ['range','roundrobin','sticky','cooperative-sticky'].includes(v);
}
export function assertAssignorName(v, field = "assignor name") {
  if (!isValidAssignorName(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidPartitionerName(v) {
  return ['key-hash','round-robin','sticky','random','explicit'].includes(v);
}
export function assertPartitionerName(v, field = "partitioner name") {
  if (!isValidPartitionerName(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidIsolationLevel(v) {
  return v==='read_uncommitted'||v==='read_committed';
}
export function assertIsolationLevel(v, field = "isolation level") {
  if (!isValidIsolationLevel(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidAutoOffsetReset(v) {
  return ['earliest','latest','none'].includes(v);
}
export function assertAutoOffsetReset(v, field = "auto offset reset") {
  if (!isValidAutoOffsetReset(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidSchemaSubject(v) {
  return typeof v==='string' && /^[A-Za-z0-9._-]{1,255}$/.test(v);
}
export function assertSchemaSubject(v, field = "schema subject") {
  if (!isValidSchemaSubject(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidSchemaVersion(v) {
  return Number.isInteger(v) && v>=1;
}
export function assertSchemaVersion(v, field = "schema version") {
  if (!isValidSchemaVersion(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidCompatibilityMode(v) {
  return ['BACKWARD','FORWARD','FULL','NONE','BACKWARD_TRANSITIVE','FULL_TRANSITIVE'].includes(v);
}
export function assertCompatibilityMode(v, field = "compatibility mode") {
  if (!isValidCompatibilityMode(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidHeaderName(v) {
  return typeof v==='string' && /^[A-Za-z0-9-]+$/.test(v);
}
export function assertHeaderName(v, field = "header name") {
  if (!isValidHeaderName(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidMessageKey(v) {
  return v===null||typeof v==='string'||typeof v==='number';
}
export function assertMessageKey(v, field = "message key") {
  if (!isValidMessageKey(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidTimestampMs(v) {
  return Number.isFinite(v) && v>=0;
}
export function assertTimestampMs(v, field = "timestamp ms") {
  if (!isValidTimestampMs(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidBrokerId(v) {
  return Number.isInteger(v) && v>=0;
}
export function assertBrokerId(v, field = "broker id") {
  if (!isValidBrokerId(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidRackId(v) {
  return typeof v==='string' && v.length>=1 && v.length<=64;
}
export function assertRackId(v, field = "rack id") {
  if (!isValidRackId(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidPrincipal(v) {
  return typeof v==='string' && v.length>=1 && v.length<=255;
}
export function assertPrincipal(v, field = "principal") {
  if (!isValidPrincipal(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidReceiptHandle(v) {
  return typeof v==='string' && v.length>=8;
}
export function assertReceiptHandle(v, field = "receipt handle") {
  if (!isValidReceiptHandle(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidDedupId(v) {
  return typeof v==='string' && v.length>=1 && v.length<=128;
}
export function assertDedupId(v, field = "dedup id") {
  if (!isValidDedupId(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidMessageGroupId(v) {
  return typeof v==='string' && v.length>=1 && v.length<=128;
}
export function assertMessageGroupId(v, field = "message group id") {
  if (!isValidMessageGroupId(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidMinInsyncReplicas(v) {
  return Number.isInteger(v) && v>=1;
}
export function assertMinInsyncReplicas(v, field = "min insync replicas") {
  if (!isValidMinInsyncReplicas(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidLingerMs(v) {
  return Number.isFinite(v) && v>=0 && v<=60000;
}
export function assertLingerMs(v, field = "linger ms") {
  if (!isValidLingerMs(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidRetryCount(v) {
  return Number.isInteger(v) && v>=0 && v<=100;
}
export function assertRetryCount(v, field = "retry count") {
  if (!isValidRetryCount(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidQuotaBytesPerSecond(v) {
  return Number.isFinite(v) && v>0;
}
export function assertQuotaBytesPerSecond(v, field = "quota bytes per second") {
  if (!isValidQuotaBytesPerSecond(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export function isValidLagThreshold(v) {
  return Number.isInteger(v) && v>=0;
}
export function assertLagThreshold(v, field = "lag threshold") {
  if (!isValidLagThreshold(v)) throw new ValidationError(`${field} is invalid: ${JSON.stringify(v)}`, { field, value: v });
  return v;
}
export const VALIDATORS = Object.freeze({
  TopicName: isValidTopicName,
  QueueName: isValidQueueName,
  GroupId: isValidGroupId,
  MemberId: isValidMemberId,
  ProducerId: isValidProducerId,
  TransactionalId: isValidTransactionalId,
  PartitionCount: isValidPartitionCount,
  ReplicationFactor: isValidReplicationFactor,
  Offset: isValidOffset,
  Sequence: isValidSequence,
  Epoch: isValidEpoch,
  Generation: isValidGeneration,
  Priority: isValidPriority,
  DelayMs: isValidDelayMs,
  VisibilityMs: isValidVisibilityMs,
  RetentionMs: isValidRetentionMs,
  RetentionBytes: isValidRetentionBytes,
  SegmentBytes: isValidSegmentBytes,
  MaxMessageBytes: isValidMaxMessageBytes,
  BatchSize: isValidBatchSize,
  FetchMaxBytes: isValidFetchMaxBytes,
  SessionTimeoutMs: isValidSessionTimeoutMs,
  HeartbeatMs: isValidHeartbeatMs,
  MaxReceiveCount: isValidMaxReceiveCount,
  DedupWindowMs: isValidDedupWindowMs,
  Acks: isValidAcks,
  CleanupPolicy: isValidCleanupPolicy,
  AssignorName: isValidAssignorName,
  PartitionerName: isValidPartitionerName,
  IsolationLevel: isValidIsolationLevel,
  AutoOffsetReset: isValidAutoOffsetReset,
  SchemaSubject: isValidSchemaSubject,
  SchemaVersion: isValidSchemaVersion,
  CompatibilityMode: isValidCompatibilityMode,
  HeaderName: isValidHeaderName,
  MessageKey: isValidMessageKey,
  TimestampMs: isValidTimestampMs,
  BrokerId: isValidBrokerId,
  RackId: isValidRackId,
  Principal: isValidPrincipal,
  ReceiptHandle: isValidReceiptHandle,
  DedupId: isValidDedupId,
  MessageGroupId: isValidMessageGroupId,
  MinInsyncReplicas: isValidMinInsyncReplicas,
  LingerMs: isValidLingerMs,
  RetryCount: isValidRetryCount,
  QuotaBytesPerSecond: isValidQuotaBytesPerSecond,
  LagThreshold: isValidLagThreshold,
});
export function validateField(kind, value) {
  const fn = VALIDATORS[kind];
  if (!fn) throw new ValidationError(`unknown validator kind: ${kind}`, { kind });
  return fn(value);
}
export function validateFields(spec, object) {
  const errors = [];
  for (const [field, kind] of Object.entries(spec)) {
    if (!validateField(kind, object?.[field])) errors.push({ field, kind, value: object?.[field] });
  }
  return { valid: errors.length === 0, errors };
}
