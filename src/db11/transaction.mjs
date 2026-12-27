import { TransactionAbortedError, TransactionError } from "./errors.mjs";
import { deepClone, resolveClock, uid } from "./util.mjs";
export const TRANSACTION_STATES = Object.freeze(["ongoing", "preparing-commit", "committed", "aborted", "timed-out"]);
export class TransactionCoordinator {
  constructor(broker, coordinator, { clock = null, transactionTimeoutMs = 60000 } = {}) {
    this.broker = broker;
    this.coordinator = coordinator;
    this.clock = resolveClock(clock ?? broker.clock);
    this.transactionTimeoutMs = transactionTimeoutMs;
    this.transactions = new Map();
    this.byTransactionalId = new Map();
  }
  now() {
    return this.clock.now();
  }
  begin(transactionalId = null, { timeoutMs = null } = {}) {
    const txId = uid("tx");
    const producer = this.broker.initProducer(transactionalId ?? uid("tx-producer"), { transactionalId });
    if (transactionalId && this.byTransactionalId.has(transactionalId)) {
      const previousId = this.byTransactionalId.get(transactionalId);
      const previous = this.transactions.get(previousId);
      if (previous && previous.state === "ongoing") this.abort(previousId, "fenced by new transaction");
    }
    const transaction = {
      txId,
      transactionalId,
      producerId: producer.producerId,
      epoch: producer.epoch,
      state: "ongoing",
      staged: [],
      offsetsToCommit: [],
      startedAt: this.now(),
      timeoutMs: timeoutMs ?? this.transactionTimeoutMs,
      sequences: new Map(),
    };
    this.transactions.set(txId, transaction);
    if (transactionalId) this.byTransactionalId.set(transactionalId, txId);
    return { txId, producerId: producer.producerId, epoch: producer.epoch };
  }
  get(txId) {
    const transaction = this.transactions.get(txId);
    if (!transaction) throw new TransactionError(`unknown transaction ${txId}`, { txId });
    return transaction;
  }
  assertOngoing(txId) {
    const transaction = this.get(txId);
    if (transaction.state === "aborted") throw new TransactionAbortedError(txId);
    if (transaction.state !== "ongoing") throw new TransactionError(`transaction ${txId} is ${transaction.state}`, { txId, state: transaction.state });
    if (this.now() - transaction.startedAt > transaction.timeoutMs) {
      this.abort(txId, "timeout");
      throw new TransactionError(`transaction ${txId} timed out`, { txId });
    }
    return transaction;
  }
  produce(txId, topic, message = {}) {
    const transaction = this.assertOngoing(txId);
    const topicData = this.broker.getTopic(topic);
    const partition = this.broker.choosePartition(topicData, { key: message.key ?? null, partition: message.partition ?? null, partitioner: message.partitioner ?? "key-hash" });
    const key = `${topic}:${partition}`;
    const sequence = transaction.sequences.get(key) ?? 0;
    transaction.sequences.set(key, sequence + 1);
    const staged = { topic, message: { ...message, partition, producerId: transaction.producerId, sequence, epoch: transaction.epoch, transactionId: txId } };
    transaction.staged.push(staged);
    return { txId, topic, partition, sequence, staged: true, stagedCount: transaction.staged.length };
  }
  sendOffsetsToTransaction(txId, groupId, offsets) {
    const transaction = this.assertOngoing(txId);
    for (const entry of offsets) transaction.offsetsToCommit.push({ groupId, ...entry });
    return { txId, offsetsStaged: transaction.offsetsToCommit.length };
  }
  commit(txId) {
    const transaction = this.assertOngoing(txId);
    transaction.state = "preparing-commit";
    const results = [];
    try {
      for (const staged of transaction.staged) {
        results.push(this.broker.produce(staged.topic, staged.message));
      }
    } catch (error) {
      transaction.state = "aborted";
      this.broker.markTransactionAborted(txId);
      throw error;
    }
    const committedOffsets = [];
    const byGroup = new Map();
    for (const entry of transaction.offsetsToCommit) {
      if (!byGroup.has(entry.groupId)) byGroup.set(entry.groupId, []);
      byGroup.get(entry.groupId).push(entry);
    }
    for (const [groupId, offsets] of byGroup.entries()) {
      committedOffsets.push(...this.coordinator.commit(groupId, null, offsets.map((entry) => ({ ...entry, allowRegression: true }))));
    }
    transaction.state = "committed";
    transaction.committedAt = this.now();
    this.broker.markTransactionCommitted(txId);
    return { txId, state: "committed", produced: results, committedOffsets };
  }
  abort(txId, reason = "aborted by client") {
    const transaction = this.get(txId);
    if (transaction.state === "committed") throw new TransactionError(`cannot abort committed transaction ${txId}`, { txId });
    transaction.state = "aborted";
    transaction.abortReason = reason;
    transaction.abortedAt = this.now();
    transaction.staged = [];
    transaction.offsetsToCommit = [];
    this.broker.markTransactionAborted(txId);
    return { txId, state: "aborted", reason };
  }
  expireTransactions(now = this.now()) {
    const expired = [];
    for (const transaction of this.transactions.values()) {
      if (transaction.state === "ongoing" && now - transaction.startedAt > transaction.timeoutMs) {
        this.abort(transaction.txId, "timeout");
        expired.push(transaction.txId);
      }
    }
    return expired;
  }
  describe(txId) {
    const transaction = this.get(txId);
    return {
      txId: transaction.txId,
      transactionalId: transaction.transactionalId,
      producerId: transaction.producerId,
      epoch: transaction.epoch,
      state: transaction.state,
      stagedCount: transaction.staged.length,
      offsetsStaged: transaction.offsetsToCommit.length,
      startedAt: transaction.startedAt,
    };
  }
  listTransactions(state = null) {
    return [...this.transactions.values()].filter((tx) => !state || tx.state === state).map((tx) => this.describe(tx.txId));
  }
  async executeAtomically(transactionalId, work) {
    const { txId } = this.begin(transactionalId);
    const api = {
      txId,
      produce: (topic, message) => this.produce(txId, topic, message),
      sendOffsets: (groupId, offsets) => this.sendOffsetsToTransaction(txId, groupId, offsets),
    };
    try {
      const result = await work(api);
      const committed = this.commit(txId);
      return { result, committed };
    } catch (error) {
      const transaction = this.transactions.get(txId);
      if (transaction && transaction.state === "ongoing") this.abort(txId, error.message);
      throw error;
    }
  }
  snapshot() {
    return {
      transactionTimeoutMs: this.transactionTimeoutMs,
      transactions: [...this.transactions.values()].map((tx) => ({
        txId: tx.txId,
        transactionalId: tx.transactionalId,
        producerId: tx.producerId,
        epoch: tx.epoch,
        state: tx.state,
        staged: deepClone(tx.staged),
        offsetsToCommit: deepClone(tx.offsetsToCommit),
        startedAt: tx.startedAt,
        timeoutMs: tx.timeoutMs,
        sequences: [...tx.sequences.entries()],
      })),
    };
  }
  restore(snapshot) {
    this.transactions.clear();
    this.byTransactionalId.clear();
    for (const data of snapshot.transactions) {
      this.transactions.set(data.txId, { ...deepClone(data), sequences: new Map(data.sequences) });
      if (data.transactionalId) this.byTransactionalId.set(data.transactionalId, data.txId);
    }
    return this;
  }
}
export function exactlyOnceProcess({ consumer, transactions, transactionalId, outputTopic, transform }) {
  const records = consumer.poll(100);
  if (records.length === 0) return { processed: 0, produced: [] };
  const { txId } = transactions.begin(transactionalId);
  try {
    const produced = [];
    for (const record of records) {
      const outputs = transform(record) ?? [];
      const list = Array.isArray(outputs) ? outputs : [outputs];
      for (const output of list) {
        if (output === null || output === undefined) continue;
        produced.push(transactions.produce(txId, outputTopic, output));
      }
    }
    const offsets = consumer.assignment.map((item) => ({ topic: item.topic, partition: item.partition, offset: consumer.position(item.topic, item.partition) ?? 0 }));
    transactions.sendOffsetsToTransaction(txId, consumer.groupId, offsets);
    const committed = transactions.commit(txId);
    return { processed: records.length, produced: committed.produced, committedOffsets: committed.committedOffsets };
  } catch (error) {
    const transaction = transactions.transactions.get(txId);
    if (transaction && transaction.state === "ongoing") transactions.abort(txId, error.message);
    throw error;
  }
}
