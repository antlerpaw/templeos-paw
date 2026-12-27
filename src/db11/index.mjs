import { clusterHealth } from "./admin.mjs";
import { Broker } from "./broker.mjs";
import { Consumer, ConsumerGroupCoordinator, Producer } from "./consumer.mjs";
import { QueueService } from "./queue.mjs";
import { SchemaRegistry } from "./schema.mjs";
import { TransactionCoordinator, exactlyOnceProcess } from "./transaction.mjs";
import { resolveClock } from "./util.mjs";
import { WriteAheadLog, deserializeSnapshot, serializeSnapshot } from "./wal.mjs";
export * from "./admin.mjs";
export * from "./broker.mjs";
export * from "./codecs.mjs";
export * from "./consumer.mjs";
export * from "./errors.mjs";
export * from "./metrics.mjs";
export * from "./partition.mjs";
export * from "./policies.mjs";
export * from "./queries.mjs";
export * from "./queue.mjs";
export * from "./schema.mjs";
export * from "./transaction.mjs";
export * from "./util.mjs";
export * from "./validators.mjs";
export * from "./wal.mjs";
export class MessageSystem {
  constructor({ brokerCount = 3, clock = null, walEnabled = true } = {}) {
    this.clock = resolveClock(clock);
    this.schemas = new SchemaRegistry();
    this.wal = walEnabled ? new WriteAheadLog() : null;
    this.broker = new Broker({
      brokerCount,
      clock: this.clock,
      schemaRegistry: this.schemas,
      onEvent: (event) => {
        if (this.wal) this.wal.append(event.type, event.payload);
      },
    });
    this.coordinator = new ConsumerGroupCoordinator(this.broker, { clock: this.clock });
    this.queues = new QueueService({ clock: this.clock });
    this.transactions = new TransactionCoordinator(this.broker, this.coordinator, { clock: this.clock });
  }
  createTopic(name, config) {
    return this.broker.createTopic(name, config);
  }
  deleteTopic(name) {
    return this.broker.deleteTopic(name);
  }
  listTopics() {
    return this.broker.listTopics();
  }
  describeTopic(name) {
    return this.broker.describeTopic(name);
  }
  produce(topic, message) {
    return this.broker.produce(topic, message);
  }
  produceBatch(topic, messages) {
    return this.broker.produceBatch(topic, messages);
  }
  fetch(topic, partition, offset, maxRecords, options) {
    return this.broker.fetch(topic, partition, offset, maxRecords, options);
  }
  producer(options = {}) {
    return new Producer(this.broker, options);
  }
  consumer(options = {}) {
    return new Consumer(this.broker, this.coordinator, options);
  }
  registerSchema(subject, schema, options) {
    const result = this.schemas.register(subject, schema, options);
    if (this.wal) this.wal.append("schema.registered", { subject, version: result.version });
    return result;
  }
  createQueue(name, config) {
    const result = this.queues.createQueue(name, config);
    if (this.wal) this.wal.append("queue.created", { name });
    return result;
  }
  sendToQueue(name, message) {
    return this.queues.send(name, message);
  }
  receiveFromQueue(name, options) {
    return this.queues.receive(name, options);
  }
  deleteFromQueue(name, receiptHandle) {
    return this.queues.deleteMessage(name, receiptHandle);
  }
  sweepDeadLetters(name = null) {
    return this.queues.sweepDeadLetters(name);
  }
  beginTransaction(transactionalId) {
    return this.transactions.begin(transactionalId);
  }
  commitTransaction(txId) {
    return this.transactions.commit(txId);
  }
  abortTransaction(txId, reason) {
    return this.transactions.abort(txId, reason);
  }
  exactlyOnce(options) {
    return exactlyOnceProcess({ transactions: this.transactions, ...options });
  }
  lag(groupId) {
    return this.coordinator.lag(groupId);
  }
  describeGroup(groupId) {
    return this.coordinator.describeGroup(groupId);
  }
  failBroker(brokerId) {
    return this.broker.failBroker(brokerId);
  }
  recoverBroker(brokerId) {
    return this.broker.recoverBroker(brokerId);
  }
  runMaintenance() {
    const released = this.broker.releaseDelayed();
    const maintenance = this.broker.runMaintenance(this.clock.now());
    const expiredMembers = this.coordinator.expireMembers(this.clock.now());
    const expiredTransactions = this.transactions.expireTransactions(this.clock.now());
    const deadLetters = this.queues.sweepDeadLetters();
    return { releasedDelayed: released.length, maintenance, expiredMembers, expiredTransactions, deadLetters };
  }
  tick(advanceMs = 0) {
    if (advanceMs > 0 && typeof this.clock.advance === "function") this.clock.advance(advanceMs);
    return this.runMaintenance();
  }
  health() {
    return clusterHealth(this.broker, this.coordinator);
  }
  metrics() {
    return {
      broker: this.broker.metrics.snapshot(),
      cluster: this.broker.describeCluster(),
      groups: this.coordinator.listGroups().map((groupId) => ({ groupId, lag: this.coordinator.lag(groupId).summary })),
      queues: this.queues.listQueues().map((name) => this.queues.queueAttributes(name)),
      walEntries: this.wal ? this.wal.size : 0,
    };
  }
  snapshot() {
    return {
      version: 1,
      broker: this.broker.snapshot(),
      coordinator: this.coordinator.snapshot(),
      queues: this.queues.snapshot(),
      schemas: this.schemas.snapshot(),
      transactions: this.transactions.snapshot(),
      wal: this.wal ? this.wal.serialize() : null,
    };
  }
  serialize() {
    return serializeSnapshot(this.snapshot());
  }
  static restore(snapshot, options = {}) {
    const system = new MessageSystem({ ...options, brokerCount: snapshot.broker.brokers.length });
    system.schemas = SchemaRegistry.restore(snapshot.schemas);
    system.broker = Broker.restore(snapshot.broker, { clock: system.clock, schemaRegistry: system.schemas });
    system.coordinator = new ConsumerGroupCoordinator(system.broker, { clock: system.clock });
    system.coordinator.restore(snapshot.coordinator);
    system.queues = QueueService.restore(snapshot.queues, { clock: system.clock });
    system.transactions = new TransactionCoordinator(system.broker, system.coordinator, { clock: system.clock });
    system.transactions.restore(snapshot.transactions);
    system.wal = snapshot.wal ? WriteAheadLog.deserialize(snapshot.wal) : null;
    system.broker.onEvent = (event) => {
      if (system.wal) system.wal.append(event.type, event.payload);
    };
    return system;
  }
  static deserialize(text, options = {}) {
    return MessageSystem.restore(deserializeSnapshot(text), options);
  }
}
export function createMessageSystem(options = {}) {
  return new MessageSystem(options);
}
export const DB11_VERSION = "1.0.0";
