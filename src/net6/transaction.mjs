import { TransactionError } from "./errors.mjs";
import { Timer, TIMER_DEFAULTS } from "./clock.mjs";
import { isProvisional, isFinal, transactionId } from "./message.mjs";
export const ClientState = {
  IDLE: "idle",
  CALLING: "calling",
  TRYING: "trying",
  PROCEEDING: "proceeding",
  COMPLETED: "completed",
  CONFIRMED: "confirmed",
  TERMINATED: "terminated",
};
export const ServerState = {
  IDLE: "idle",
  TRYING: "trying",
  PROCEEDING: "proceeding",
  COMPLETED: "completed",
  CONFIRMED: "confirmed",
  TERMINATED: "terminated",
};
class BaseTransaction {
  constructor({ clock, send, onEvent = () => {}, reliable = false, t1 = TIMER_DEFAULTS.T1, t2 = TIMER_DEFAULTS.T2, t4 = TIMER_DEFAULTS.T4 }) {
    if (!clock) throw new TransactionError("transaction requires clock");
    if (typeof send !== "function") throw new TransactionError("transaction requires send fn");
    this.clock = clock;
    this.sendRaw = send;
    this.onEvent = onEvent;
    this.reliable = reliable;
    this.T1 = t1;
    this.T2 = t2;
    this.T4 = t4;
    this.state = "idle";
    this.history = [];
    this.timers = {};
    this.retransmissions = 0;
    this.createdAt = clock.now();
  }
  transition(next, reason = "") {
    const prev = this.state;
    this.state = next;
    this.history.push({ from: prev, to: next, at: this.clock.now(), reason });
    this.onEvent({ type: "state", transaction: this, from: prev, to: next, reason });
  }
  emit(type, data = {}) {
    this.onEvent({ type, transaction: this, ...data });
  }
  makeTimer(name, onFire) {
    const timer = new Timer(this.clock, name, onFire);
    this.timers[name] = timer;
    return timer;
  }
  stopAllTimers() {
    for (const timer of Object.values(this.timers)) timer.stop();
  }
  terminate(reason = "") {
    if (this.state === "terminated") return;
    this.stopAllTimers();
    this.transition("terminated", reason);
    this.emit("terminated", { reason });
  }
  get isTerminated() {
    return this.state === "terminated";
  }
}
export class InviteClientTransaction extends BaseTransaction {
  constructor(opts) {
    super(opts);
    this.kind = "invite-client";
    this.request = null;
    this.lastResponse = null;
    this.ackSent = null;
    this.retransmitInterval = this.T1;
    this.timerA = this.makeTimer("A", () => this.onTimerA());
    this.timerB = this.makeTimer("B", () => this.onTimerB());
    this.timerD = this.makeTimer("D", () => this.terminate("timer-d"));
  }
  get id() {
    return this.request ? transactionId(this.request) : null;
  }
  get branch() {
    return this.request && this.request.topVia ? this.request.topVia.branch : null;
  }
  start(request) {
    if (this.state !== "idle") throw new TransactionError("ICT already started");
    if (request.method !== "INVITE") throw new TransactionError("ICT requires INVITE");
    this.request = request;
    this.transition(ClientState.CALLING, "send-invite");
    this.sendRaw(request);
    if (!this.reliable) this.timerA.start(this.retransmitInterval);
    this.timerB.start(64 * this.T1);
    return this;
  }
  onTimerA() {
    if (this.state !== ClientState.CALLING) return;
    this.retransmissions++;
    this.sendRaw(this.request);
    this.retransmitInterval = Math.min(this.retransmitInterval * 2, this.T2);
    this.timerA.start(this.retransmitInterval);
    this.emit("retransmit", { count: this.retransmissions });
  }
  onTimerB() {
    if (this.state === ClientState.CALLING || this.state === ClientState.PROCEEDING) {
      this.emit("timeout", {});
      this.terminate("timer-b-timeout");
    }
  }
  receiveResponse(response) {
    if (this.isTerminated) return false;
    if (!response.isResponse) throw new TransactionError("ICT expects response");
    const status = response.status;
    if (isProvisional(status)) {
      this.lastResponse = response;
      if (this.state === ClientState.CALLING) {
        this.timerA.stop();
        this.transition(ClientState.PROCEEDING, `provisional-${status}`);
      }
      this.emit("response", { response });
      return true;
    }
    if (status >= 200 && status < 300) {
      this.lastResponse = response;
      this.timerA.stop();
      this.timerB.stop();
      this.emit("response", { response });
      this.terminate("2xx-to-tu");
      return true;
    }
    if (isFinal(status)) {
      if (this.state === ClientState.COMPLETED) {
        this.sendAck(response);
        return true;
      }
      this.lastResponse = response;
      this.timerA.stop();
      this.timerB.stop();
      this.transition(ClientState.COMPLETED, `final-${status}`);
      this.sendAck(response);
      this.emit("response", { response });
      if (this.reliable) this.terminate("completed-reliable");
      else this.timerD.start(32000);
      return true;
    }
    return false;
  }
  sendAck(response) {
    const ack = this.request.clone();
    ack.method = "ACK";
    const cseq = this.request.cseq;
    ack.headers.set("CSeq", `${cseq.seq} ACK`);
    const to = response.headers.get("To");
    if (to) ack.headers.set("To", to);
    ack.body = "";
    ack.headers.remove("Content-Type");
    this.ackSent = ack;
    this.sendRaw(ack);
    return ack;
  }
}
export class NonInviteClientTransaction extends BaseTransaction {
  constructor(opts) {
    super(opts);
    this.kind = "non-invite-client";
    this.request = null;
    this.lastResponse = null;
    this.retransmitInterval = this.T1;
    this.timerE = this.makeTimer("E", () => this.onTimerE());
    this.timerF = this.makeTimer("F", () => this.onTimerF());
    this.timerK = this.makeTimer("K", () => this.terminate("timer-k"));
  }
  get id() {
    return this.request ? transactionId(this.request) : null;
  }
  get branch() {
    return this.request && this.request.topVia ? this.request.topVia.branch : null;
  }
  start(request) {
    if (this.state !== "idle") throw new TransactionError("NICT already started");
    if (request.method === "INVITE" || request.method === "ACK") {
      throw new TransactionError(`NICT cannot handle ${request.method}`);
    }
    this.request = request;
    this.transition(ClientState.TRYING, "send-request");
    this.sendRaw(request);
    if (!this.reliable) this.timerE.start(this.retransmitInterval);
    this.timerF.start(64 * this.T1);
    return this;
  }
  onTimerE() {
    if (this.state === ClientState.TRYING) {
      this.retransmissions++;
      this.sendRaw(this.request);
      this.retransmitInterval = Math.min(this.retransmitInterval * 2, this.T2);
      this.timerE.start(this.retransmitInterval);
    } else if (this.state === ClientState.PROCEEDING) {
      this.retransmissions++;
      this.sendRaw(this.request);
      this.timerE.start(this.T2);
    }
    this.emit("retransmit", { count: this.retransmissions });
  }
  onTimerF() {
    if (this.state === ClientState.TRYING || this.state === ClientState.PROCEEDING) {
      this.emit("timeout", {});
      this.terminate("timer-f-timeout");
    }
  }
  receiveResponse(response) {
    if (this.isTerminated) return false;
    if (!response.isResponse) throw new TransactionError("NICT expects response");
    if (isProvisional(response.status)) {
      this.lastResponse = response;
      if (this.state === ClientState.TRYING) {
        this.transition(ClientState.PROCEEDING, `provisional-${response.status}`);
      }
      this.emit("response", { response });
      return true;
    }
    if (isFinal(response.status)) {
      if (this.state === ClientState.COMPLETED) return true;
      this.lastResponse = response;
      this.timerE.stop();
      this.timerF.stop();
      this.transition(ClientState.COMPLETED, `final-${response.status}`);
      this.emit("response", { response });
      if (this.reliable) this.terminate("completed-reliable");
      else this.timerK.start(this.T4);
      return true;
    }
    return false;
  }
}
export class InviteServerTransaction extends BaseTransaction {
  constructor(opts) {
    super(opts);
    this.kind = "invite-server";
    this.request = null;
    this.lastResponse = null;
    this.retransmitInterval = this.T1;
    this.timerG = this.makeTimer("G", () => this.onTimerG());
    this.timerH = this.makeTimer("H", () => this.onTimerH());
    this.timerI = this.makeTimer("I", () => this.terminate("timer-i"));
  }
  get id() {
    return this.request ? transactionId(this.request) : null;
  }
  get branch() {
    return this.request && this.request.topVia ? this.request.topVia.branch : null;
  }
  start(request) {
    if (this.state !== "idle") throw new TransactionError("IST already started");
    if (request.method !== "INVITE") throw new TransactionError("IST requires INVITE");
    this.request = request;
    this.transition(ServerState.PROCEEDING, "invite-received");
    this.emit("request", { request });
    return this;
  }
  receiveRequest(request) {
    if (this.isTerminated) return false;
    if (request.method === "INVITE") {
      if (this.lastResponse) this.sendRaw(this.lastResponse);
      this.emit("retransmitted-request", { request });
      return true;
    }
    if (request.method === "ACK") {
      if (this.state === ServerState.COMPLETED) {
        this.timerG.stop();
        this.timerH.stop();
        this.transition(ServerState.CONFIRMED, "ack-received");
        this.emit("ack", { request });
        if (this.reliable) this.terminate("confirmed-reliable");
        else this.timerI.start(this.T4);
        return true;
      }
      if (this.state === ServerState.CONFIRMED) return true;
      return false;
    }
    return false;
  }
  sendResponse(response) {
    if (this.isTerminated) throw new TransactionError("IST terminated");
    if (!response.isResponse) throw new TransactionError("IST sendResponse expects response");
    const status = response.status;
    if (isProvisional(status)) {
      if (this.state === ServerState.PROCEEDING) {
        this.lastResponse = response;
        this.sendRaw(response);
        return true;
      }
      return false;
    }
    if (status >= 200 && status < 300) {
      this.lastResponse = response;
      this.sendRaw(response);
      this.terminate("2xx-to-tu");
      return true;
    }
    if (isFinal(status)) {
      if (this.state === ServerState.COMPLETED) return false;
      this.lastResponse = response;
      this.transition(ServerState.COMPLETED, `final-${status}`);
      this.sendRaw(response);
      this.retransmitInterval = this.T1;
      if (!this.reliable) this.timerG.start(this.retransmitInterval);
      this.timerH.start(64 * this.T1);
      return true;
    }
    return false;
  }
  onTimerG() {
    if (this.state !== ServerState.COMPLETED || !this.lastResponse) return;
    this.retransmissions++;
    this.sendRaw(this.lastResponse);
    this.retransmitInterval = Math.min(this.retransmitInterval * 2, this.T2);
    this.timerG.start(this.retransmitInterval);
    this.emit("retransmit", { count: this.retransmissions });
  }
  onTimerH() {
    if (this.state === ServerState.COMPLETED) {
      this.emit("ack-timeout", {});
      this.terminate("timer-h-timeout");
    }
  }
}
export class NonInviteServerTransaction extends BaseTransaction {
  constructor(opts) {
    super(opts);
    this.kind = "non-invite-server";
    this.request = null;
    this.lastResponse = null;
    this.timerJ = this.makeTimer("J", () => this.terminate("timer-j"));
  }
  get id() {
    return this.request ? transactionId(this.request) : null;
  }
  get branch() {
    return this.request && this.request.topVia ? this.request.topVia.branch : null;
  }
  start(request) {
    if (this.state !== "idle") throw new TransactionError("NIST already started");
    if (request.method === "INVITE" || request.method === "ACK") {
      throw new TransactionError(`NIST cannot handle ${request.method}`);
    }
    this.request = request;
    this.transition(ServerState.TRYING, "request-received");
    this.emit("request", { request });
    return this;
  }
  receiveRequest(request) {
    if (this.isTerminated) return false;
    if (this.state === ServerState.PROCEEDING || this.state === ServerState.COMPLETED) {
      if (this.lastResponse) this.sendRaw(this.lastResponse);
      this.emit("retransmitted-request", { request });
      return true;
    }
    return true;
  }
  sendResponse(response) {
    if (this.isTerminated) throw new TransactionError("NIST terminated");
    if (isProvisional(response.status)) {
      if (this.state === ServerState.TRYING || this.state === ServerState.PROCEEDING) {
        this.lastResponse = response;
        if (this.state === ServerState.TRYING) {
          this.transition(ServerState.PROCEEDING, `provisional-${response.status}`);
        }
        this.sendRaw(response);
        return true;
      }
      return false;
    }
    if (isFinal(response.status)) {
      if (this.state === ServerState.COMPLETED) return false;
      this.lastResponse = response;
      this.transition(ServerState.COMPLETED, `final-${response.status}`);
      this.sendRaw(response);
      if (this.reliable) this.terminate("completed-reliable");
      else this.timerJ.start(64 * this.T1);
      return true;
    }
    return false;
  }
}
export class TransactionLayer {
  constructor({ clock, send, onEvent = () => {}, reliable = false }) {
    this.clock = clock;
    this.send = send;
    this.onEvent = onEvent;
    this.reliable = reliable;
    this.clientTransactions = new Map();
    this.serverTransactions = new Map();
  }
  createClientTransaction(request, sendOverride = null, onEvent = null) {
    const opts = {
      clock: this.clock,
      send: sendOverride || this.send,
      onEvent: onEvent || this.onEvent,
      reliable: this.reliable,
    };
    let tx;
    if (request.method === "INVITE") tx = new InviteClientTransaction(opts);
    else if (request.method === "ACK") throw new TransactionError("ACK has no client transaction");
    else tx = new NonInviteClientTransaction(opts);
    this.clientTransactions.set(tx.id || transactionId(request), tx);
    const cleanup = () => this.clientTransactions.delete(transactionId(request));
    const originalTerminate = tx.terminate.bind(tx);
    tx.terminate = (reason) => {
      originalTerminate(reason);
      cleanup();
    };
    tx.start(request);
    return tx;
  }
  createServerTransaction(request, sendOverride = null, onEvent = null) {
    const opts = {
      clock: this.clock,
      send: sendOverride || this.send,
      onEvent: onEvent || this.onEvent,
      reliable: this.reliable,
    };
    let tx;
    if (request.method === "INVITE") tx = new InviteServerTransaction(opts);
    else if (request.method === "ACK") throw new TransactionError("ACK matched to IST or TU");
    else tx = new NonInviteServerTransaction(opts);
    this.serverTransactions.set(transactionId(request), tx);
    const originalTerminate = tx.terminate.bind(tx);
    tx.terminate = (reason) => {
      originalTerminate(reason);
      this.serverTransactions.delete(transactionId(request));
    };
    tx.start(request);
    return tx;
  }
  matchResponse(response) {
    const id = transactionId(response);
    return this.clientTransactions.get(id) || null;
  }
  matchRequest(request) {
    const id = transactionId(request);
    return this.serverTransactions.get(id) || null;
  }
  receiveResponse(response) {
    const tx = this.matchResponse(response);
    if (!tx) return false;
    return tx.receiveResponse(response);
  }
  receiveRequest(request) {
    const tx = this.matchRequest(request);
    if (!tx) return false;
    return tx.receiveRequest(request);
  }
  get activeCount() {
    return this.clientTransactions.size + this.serverTransactions.size;
  }
  terminateAll() {
    for (const tx of [...this.clientTransactions.values()]) tx.terminate("shutdown");
    for (const tx of [...this.serverTransactions.values()]) tx.terminate("shutdown");
  }
}
export function isInviteTransactionMethod(method) {
  return method === "INVITE" || method === "ACK";
}
