import { SipError } from "./errors.mjs";
import { VirtualClock } from "./clock.mjs";
import { NameAddr, Via, makeBranch, makeTag, makeCallId, seededRng } from "./headers.mjs";
import { parseSipUri } from "./uri.mjs";
import { RequestBuilder } from "./message.mjs";
import { buildSdpOffer, buildSdpAnswer, parseSdp } from "./sdp.mjs";
import { answerChallenge, DigestChallenge, DigestAuthenticator } from "./digest.mjs";
import { Dialog, DialogManager } from "./dialog.mjs";
import { Registrar } from "./registrar.mjs";
import { Proxy } from "./proxy.mjs";
import { TransactionLayer } from "./transaction.mjs";
import { RtpSender, JitterBuffer, DtmfSender, DtmfReceiver } from "./rtp.mjs";
export class UserAgent {
  constructor({
    username, domain = "example.com", host = "127.0.0.1", port = 5060,
    password = null, displayName = null, clock, transport = "UDP",
    audioPort = 5004, seed = 1, autoAnswer = false, ringingDelayMs = 0,
    answerDelayMs = 0, supportedCodecs = [0, 8, 101],
  }) {
    if (!username) throw new SipError("UA requires username");
    if (!clock) throw new SipError("UA requires clock");
    this.username = username;
    this.domain = domain;
    this.host = host;
    this.port = port;
    this.password = password;
    this.displayName = displayName;
    this.clock = clock;
    this.transport = transport;
    this.audioPort = audioPort;
    this.rng = seededRng(seed);
    this.autoAnswer = autoAnswer;
    this.ringingDelayMs = ringingDelayMs;
    this.answerDelayMs = answerDelayMs;
    this.supportedCodecs = supportedCodecs;
    this.aor = parseSipUri(`sip:${username}@${domain}`);
    this.contactUri = parseSipUri(`sip:${username}@${host}:${port}`);
    this.cseq = 0;
    this.dialogs = new DialogManager();
    this.calls = new Map();
    this.inbox = [];
    this.sentLog = [];
    this.receivedLog = [];
    this.sendFn = null;
    this.registered = false;
    this.registrationExpires = null;
    this.pendingRegister = null;
    this.onIncomingCall = null;
    this.onCallState = null;
    this.transactions = new TransactionLayer({
      clock,
      send: (msg) => this.rawSend(msg),
    });
  }
  get contact() {
    return new NameAddr({ displayName: this.displayName, uri: this.contactUri.clone() });
  }
  get fromAddr() {
    return new NameAddr({ displayName: this.displayName, uri: this.aor.clone() });
  }
  attach(sendFn) {
    this.sendFn = sendFn;
    return this;
  }
  rawSend(message) {
    this.sentLog.push({ at: this.clock.now(), message });
    if (this.sendFn) this.sendFn(message, this);
  }
  nextCSeq() {
    this.cseq++;
    return this.cseq;
  }
  makeVia() {
    return new Via({
      transport: this.transport, host: this.host, port: this.port,
      params: new Map([["branch", makeBranch(this.rng)], ["rport", null]]),
    });
  }
  buildRequest(method, uri, { to = null, body = "", contentType = null, headers = {}, contact = true } = {}) {
    const builder = new RequestBuilder(method, uri);
    builder.via(this.makeVia());
    const from = this.fromAddr;
    from.params.set("tag", makeTag(this.rng));
    builder.from(from);
    builder.to(to || new NameAddr({ uri: typeof uri === "string" ? parseSipUri(uri) : uri.clone() }));
    builder.callId(makeCallId(this.host, this.rng));
    builder.cseq(this.nextCSeq(), method);
    builder.maxForwards(70);
    builder.allow(["INVITE", "ACK", "BYE", "CANCEL", "REGISTER", "OPTIONS", "INFO", "REFER", "UPDATE"]);
    if (contact) builder.contact(this.contact);
    builder.header("User-Agent", "TempleOS-paw NET6/1.0");
    if (body) builder.content(body, contentType || "application/sdp");
    for (const [name, value] of Object.entries(headers)) builder.header(name, value);
    return builder.build();
  }
  register({ expires = 3600, registrarUri = null } = {}) {
    const uri = registrarUri || parseSipUri(`sip:${this.domain}`);
    const request = this.buildRequest("REGISTER", uri, {
      to: new NameAddr({ uri: this.aor.clone() }),
      headers: { Expires: String(expires) },
    });
    const contact = this.contact;
    contact.params.set("expires", String(expires));
    request.headers.set("Contact", contact.toString());
    this.pendingRegister = { request, expires };
    const tx = this.transactions.createClientTransaction(request, (msg) => this.rawSend(msg), (event) => {
      if (event.type === "response") this.handleRegisterResponse(event.response);
      if (event.type === "timeout") this.emitCallState(null, "register-timeout");
    });
    return tx;
  }
  handleRegisterResponse(response) {
    if (response.status === 401 || response.status === 407) {
      const headerName = response.status === 401 ? "WWW-Authenticate" : "Proxy-Authenticate";
      const challengeValue = response.headers.get(headerName);
      if (!challengeValue || !this.password || !this.pendingRegister) return false;
      const challenge = DigestChallenge.parse(challengeValue);
      const original = this.pendingRegister.request;
      const retry = original.clone();
      retry.headers.remove("Via");
      retry.headers.add("Via", this.makeVia().toString());
      const seq = this.nextCSeq();
      retry.headers.set("CSeq", `${seq} REGISTER`);
      const creds = answerChallenge(challenge, {
        username: this.username, password: this.password,
        method: "REGISTER", uri: retry.uri.toString(),
        cnonce: makeTag(this.rng),
      });
      const authHeader = response.status === 401 ? "Authorization" : "Proxy-Authorization";
      retry.headers.set(authHeader, creds.toHeaderValue());
      this.pendingRegister = { request: retry, expires: this.pendingRegister.expires };
      this.transactions.createClientTransaction(retry, (msg) => this.rawSend(msg), (event) => {
        if (event.type === "response") this.handleRegisterResponse(event.response);
      });
      return true;
    }
    if (response.status >= 200 && response.status < 300) {
      this.registered = true;
      const contact = response.contact;
      if (contact) {
        const expiresParam = contact.params.get("expires");
        this.registrationExpires = expiresParam ? Number(expiresParam) : null;
      }
      this.emitCallState(null, "registered");
      return true;
    }
    this.registered = false;
    this.emitCallState(null, `register-failed-${response.status}`);
    return false;
  }
  unregister() {
    return this.register({ expires: 0 });
  }
  options(uri) {
    const request = this.buildRequest("OPTIONS", uri);
    return this.transactions.createClientTransaction(request, (msg) => this.rawSend(msg), (event) => {
      if (event.type === "response") this.inbox.push(event.response);
    });
  }
  invite(targetUri, { body = null } = {}) {
    const uri = typeof targetUri === "string" ? parseSipUri(targetUri) : targetUri;
    const offer = buildSdpOffer({
      address: this.host, audioPort: this.audioPort,
      audioCodecs: this.supportedCodecs,
      sessionId: String(Math.floor(this.rng() * 1e9)),
    });
    const request = this.buildRequest("INVITE", uri, {
      body: body || offer.toString(),
      contentType: "application/sdp",
    });
    const call = {
      callId: request.callId, direction: "outgoing", state: "calling",
      request, dialog: null, remoteSdp: null, localSdp: offer,
      startedAt: this.clock.now(), answeredAt: null, endedAt: null,
      finalStatus: null, ackSent: false,
    };
    this.calls.set(request.callId, call);
    const tx = this.transactions.createClientTransaction(request, (msg) => this.rawSend(msg), (event) => {
      if (event.type === "response") this.handleInviteResponse(call, event.response);
      if (event.type === "timeout") {
        call.state = "timeout";
        this.emitCallState(call, "timeout");
      }
    });
    call.transaction = tx;
    return call;
  }
  handleInviteResponse(call, response) {
    if (response.status === 401 || response.status === 407) {
      const headerName = response.status === 401 ? "WWW-Authenticate" : "Proxy-Authenticate";
      const challengeValue = response.headers.get(headerName);
      if (challengeValue && this.password && !call.authRetried) {
        call.authRetried = true;
        const challenge = DigestChallenge.parse(challengeValue);
        const retry = call.request.clone();
        retry.headers.remove("Via");
        retry.headers.add("Via", this.makeVia().toString());
        const seq = this.nextCSeq();
        retry.headers.set("CSeq", `${seq} INVITE`);
        const creds = answerChallenge(challenge, {
          username: this.username, password: this.password,
          method: "INVITE", uri: retry.uri.toString(), cnonce: makeTag(this.rng),
        });
        const authHeader = response.status === 401 ? "Authorization" : "Proxy-Authorization";
        retry.headers.set(authHeader, creds.toHeaderValue());
        call.request = retry;
        call.state = "calling";
        this.transactions.createClientTransaction(retry, (msg) => this.rawSend(msg), (event) => {
          if (event.type === "response") this.handleInviteResponse(call, event.response);
        });
        return;
      }
    }
    if (response.status >= 100 && response.status < 200) {
      call.state = response.status === 180 ? "ringing" : "proceeding";
      if (response.to && response.to.tag && !call.dialog) {
        call.dialog = Dialog.fromUacRequest(call.request, response);
        this.dialogs.add(call.dialog);
      }
      if (response.body && response.contentType && response.contentType.includes("sdp")) {
        try { call.remoteSdp = parseSdp(response.body); } catch { void 0; }
      }
      this.emitCallState(call, call.state);
      return;
    }
    if (response.status >= 200 && response.status < 300) {
      call.state = "confirmed";
      call.finalStatus = response.status;
      call.answeredAt = this.clock.now();
      if (response.body) {
        try { call.remoteSdp = parseSdp(response.body); } catch { void 0; }
      }
      if (!call.dialog) {
        call.dialog = Dialog.fromUacRequest(call.request, response);
        this.dialogs.add(call.dialog);
      } else {
        call.dialog.confirm(response.to ? response.to.tag : null, response.contact);
        call.dialog.updateRouteSet(response.headers.getAll("Record-Route"), true);
      }
      const ack = call.dialog.buildAck({
        viaHost: this.host, viaPort: this.port, transport: this.transport,
        contact: this.contact, rng: this.rng,
      });
      call.ackSent = true;
      this.rawSend(ack);
      this.emitCallState(call, "confirmed");
      return;
    }
    if (response.status >= 300) {
      call.state = "failed";
      call.finalStatus = response.status;
      call.endedAt = this.clock.now();
      if (call.dialog) call.dialog.terminate(`final-${response.status}`);
      this.emitCallState(call, "failed");
    }
  }
  cancel(call) {
    if (!call || call.state === "confirmed") return false;
    const cancel = call.request.createCancel();
    cancel.headers.remove("Via");
    cancel.headers.add("Via", call.request.headers.get("Via"));
    call.state = "cancelling";
    this.transactions.createClientTransaction(cancel, (msg) => this.rawSend(msg), (event) => {
      if (event.type === "response") this.inbox.push(event.response);
    });
    return true;
  }
  bye(call) {
    if (!call || !call.dialog) return false;
    const bye = call.dialog.buildBye({
      viaHost: this.host, viaPort: this.port, transport: this.transport,
      contact: this.contact, rng: this.rng,
    });
    call.state = "terminating";
    this.transactions.createClientTransaction(bye, (msg) => this.rawSend(msg), (event) => {
      if (event.type === "response" && event.response.status >= 200) {
        call.state = "terminated";
        call.endedAt = this.clock.now();
        call.dialog.terminate("bye");
        this.emitCallState(call, "terminated");
      }
    });
    return true;
  }
  emitCallState(call, state) {
    if (this.onCallState) this.onCallState(call, state, this);
  }
  receive(message) {
    this.receivedLog.push({ at: this.clock.now(), message });
    if (message.isResponse) {
      const matched = this.transactions.receiveResponse(message);
      if (!matched) this.inbox.push(message);
      return matched;
    }
    const existingTx = this.transactions.matchRequest(message);
    if (existingTx) {
      existingTx.receiveRequest(message);
      return true;
    }
    switch (message.method) {
      case "INVITE": return this.handleIncomingInvite(message);
      case "ACK": return this.handleAck(message);
      case "BYE": return this.handleBye(message);
      case "CANCEL": return this.handleCancel(message);
      case "OPTIONS": return this.handleOptions(message);
      case "INFO": return this.handleInfo(message);
      case "REFER": return this.handleRefer(message);
      case "UPDATE": return this.handleUpdate(message);
      case "MESSAGE": return this.handleMessage(message);
      default: {
        const response = message.createResponse(405);
        response.headers.set("Allow", "INVITE, ACK, BYE, CANCEL, OPTIONS, INFO, REFER, UPDATE, MESSAGE");
        this.rawSend(response);
        return true;
      }
    }
  }
  handleIncomingInvite(request) {
    const dialog = this.dialogs.findByMessage(request);
    if (dialog && request.to && request.to.tag) {
      return this.handleReInvite(request, dialog);
    }
    const localTag = makeTag(this.rng);
    const newDialog = Dialog.fromUasRequest(request, localTag, this.contact);
    this.dialogs.add(newDialog);
    const call = {
      callId: request.callId, direction: "incoming", state: "ringing",
      request, dialog: newDialog, localTag,
      remoteSdp: null, localSdp: null,
      startedAt: this.clock.now(), answeredAt: null, endedAt: null,
      finalStatus: null,
    };
    if (request.body) {
      try { call.remoteSdp = parseSdp(request.body); } catch { void 0; }
    }
    this.calls.set(request.callId, call);
    const tx = this.transactions.createServerTransaction(request, (msg) => this.rawSend(msg), () => {});
    call.transaction = tx;
    const trying = request.createResponse(100);
    tx.sendResponse(trying);
    const sendRinging = () => {
      if (call.state !== "ringing") return;
      const ringing = request.createResponse(180);
      ringing.withToTag(localTag);
      ringing.headers.set("Contact", this.contact.toString());
      tx.sendResponse(ringing);
    };
    if (this.ringingDelayMs > 0) this.clock.setTimeout(sendRinging, this.ringingDelayMs);
    else sendRinging();
    if (this.onIncomingCall) this.onIncomingCall(call, this);
    if (this.autoAnswer) {
      const answer = () => this.answerCall(call);
      if (this.answerDelayMs > 0) this.clock.setTimeout(answer, this.answerDelayMs);
      else answer();
    }
    this.emitCallState(call, "ringing");
    return true;
  }
  answerCall(call) {
    if (!call || call.state !== "ringing") return false;
    const answer = call.remoteSdp
      ? buildSdpAnswer(call.remoteSdp, {
          address: this.host, audioPort: this.audioPort,
          supportedAudio: this.supportedCodecs,
        })
      : buildSdpOffer({ address: this.host, audioPort: this.audioPort });
    call.localSdp = answer;
    const response = call.request.createResponse(200);
    response.withToTag(call.localTag);
    response.headers.set("Contact", this.contact.toString());
    response.headers.set("Allow", "INVITE, ACK, BYE, CANCEL, OPTIONS, INFO");
    response.body = answer.toString();
    response.headers.set("Content-Type", "application/sdp");
    call.state = "confirmed";
    call.answeredAt = this.clock.now();
    call.dialog.confirm(call.localTag, call.request.contact);
    if (call.transaction) call.transaction.sendResponse(response);
    else this.rawSend(response);
    this.emitCallState(call, "confirmed");
    return true;
  }
  rejectCall(call, status = 486) {
    if (!call || call.state !== "ringing") return false;
    const response = call.request.createResponse(status);
    response.withToTag(call.localTag);
    call.state = "failed";
    call.finalStatus = status;
    call.endedAt = this.clock.now();
    if (call.transaction) call.transaction.sendResponse(response);
    else this.rawSend(response);
    call.dialog.terminate(`reject-${status}`);
    this.emitCallState(call, "failed");
    return true;
  }
  handleReInvite(request, dialog) {
    const call = this.calls.get(request.callId);
    const response = request.createResponse(200);
    if (request.body) {
      try {
        const offer = parseSdp(request.body);
        const answer = buildSdpAnswer(offer, {
          address: this.host, audioPort: this.audioPort,
          supportedAudio: this.supportedCodecs,
        });
        response.body = answer.toString();
        response.headers.set("Content-Type", "application/sdp");
        if (call) call.remoteSdp = offer;
      } catch {
        const bad = request.createResponse(488);
        this.rawSend(bad);
        return true;
      }
    }
    response.headers.set("Contact", this.contact.toString());
    dialog.updateRemoteTarget(request.contact);
    this.rawSend(response);
    return true;
  }
  handleAck(request) {
    const call = this.calls.get(request.callId);
    if (call) {
      call.ackReceived = true;
      if (call.state === "confirmed") this.emitCallState(call, "ack-received");
    }
    const tx = this.transactions.matchRequest(request);
    if (tx) tx.receiveRequest(request);
    return true;
  }
  handleBye(request) {
    const dialog = this.dialogs.findByMessage(request);
    const call = this.calls.get(request.callId);
    if (!dialog && !call) {
      this.rawSend(request.createResponse(481));
      return true;
    }
    const response = request.createResponse(200);
    const tx = this.transactions.createServerTransaction(request, (msg) => this.rawSend(msg), () => {});
    tx.sendResponse(response);
    if (dialog) dialog.terminate("remote-bye");
    if (call) {
      call.state = "terminated";
      call.endedAt = this.clock.now();
      this.emitCallState(call, "terminated");
    }
    return true;
  }
  handleCancel(request) {
    const call = this.calls.get(request.callId);
    const ok = request.createResponse(200);
    const cancelTx = this.transactions.createServerTransaction(request, (msg) => this.rawSend(msg), () => {});
    cancelTx.sendResponse(ok);
    if (call && call.state === "ringing") {
      const terminated = call.request.createResponse(487);
      terminated.withToTag(call.localTag);
      call.state = "failed";
      call.finalStatus = 487;
      if (call.transaction) call.transaction.sendResponse(terminated);
      call.dialog.terminate("cancelled");
      this.emitCallState(call, "cancelled");
    }
    return true;
  }
  handleOptions(request) {
    const response = request.createResponse(200);
    response.headers.set("Allow", "INVITE, ACK, BYE, CANCEL, REGISTER, OPTIONS, INFO");
    response.headers.set("Accept", "application/sdp");
    response.headers.set("Contact", this.contact.toString());
    const sdp = buildSdpOffer({ address: this.host, audioPort: this.audioPort });
    response.body = sdp.toString();
    response.headers.set("Content-Type", "application/sdp");
    const tx = this.transactions.createServerTransaction(request, (msg) => this.rawSend(msg), () => {});
    tx.sendResponse(response);
    return true;
  }
  handleInfo(request) {
    const call = this.calls.get(request.callId);
    if (request.contentType && request.contentType.includes("dtmf")) {
      const match = request.body.match(/Signal\s*=\s*([0-9*#A-D])/i);
      if (call && match) {
        call.dtmfInfo = (call.dtmfInfo || "") + match[1].toUpperCase();
      }
    }
    const tx = this.transactions.createServerTransaction(request, (msg) => this.rawSend(msg), () => {});
    tx.sendResponse(request.createResponse(200));
    return true;
  }
  handleRefer(request) {
    const tx = this.transactions.createServerTransaction(request, (msg) => this.rawSend(msg), () => {});
    const referTo = request.headers.get("Refer-To");
    if (!referTo) {
      tx.sendResponse(request.createResponse(400));
      return true;
    }
    tx.sendResponse(request.createResponse(202));
    return true;
  }
  handleUpdate(request) {
    const response = request.createResponse(200);
    if (request.body) {
      try {
        const offer = parseSdp(request.body);
        const answer = buildSdpAnswer(offer, {
          address: this.host, audioPort: this.audioPort,
          supportedAudio: this.supportedCodecs,
        });
        response.body = answer.toString();
        response.headers.set("Content-Type", "application/sdp");
      } catch {
        this.rawSend(request.createResponse(488));
        return true;
      }
    }
    const tx = this.transactions.createServerTransaction(request, (msg) => this.rawSend(msg), () => {});
    tx.sendResponse(response);
    return true;
  }
  handleMessage(request) {
    this.inbox.push(request);
    const tx = this.transactions.createServerTransaction(request, (msg) => this.rawSend(msg), () => {});
    tx.sendResponse(request.createResponse(200));
    return true;
  }
}
export class SipNetwork {
  constructor({ clock = new VirtualClock(), domain = "example.com", proxyHost = "proxy.example.com", users = {}, requireAuth = false } = {}) {
    this.clock = clock;
    this.domain = domain;
    this.authenticator = requireAuth
      ? new DigestAuthenticator({ realm: domain, users, now: () => clock.now() })
      : null;
    this.registrar = new Registrar({
      clock, domain, requireAuth, authenticator: this.authenticator,
    });
    this.proxy = new Proxy({
      host: proxyHost, registrar: this.registrar, rng: seededRng(42),
    });
    this.agents = new Map();
    this.trace = [];
    this.users = users;
    this.requireAuth = requireAuth;
  }
  addAgent(agent) {
    this.agents.set(agent.username, agent);
    this.agents.set(agent.contactUri.toString(), agent);
    agent.attach((message) => this.route(message, agent));
    return agent;
  }
  findAgentByUri(uri) {
    const parsed = typeof uri === "string" ? parseSipUri(uri) : uri;
    for (const agent of new Set(this.agents.values())) {
      if (agent.contactUri.host === parsed.host &&
          agent.contactUri.effectivePort === parsed.effectivePort) return agent;
      if (agent.username === parsed.user && parsed.host === agent.host) return agent;
    }
    if (parsed.user && this.agents.has(parsed.user)) {
      const bindings = this.registrar.lookup(parsed.aor);
      if (bindings.length) {
        const contact = bindings[0].contact.uri;
        for (const agent of new Set(this.agents.values())) {
          if (agent.contactUri.host === contact.host &&
              agent.contactUri.effectivePort === contact.effectivePort) return agent;
        }
      }
    }
    return null;
  }
  route(message, fromAgent) {
    this.trace.push({
      at: this.clock.now(),
      from: fromAgent ? fromAgent.username : "network",
      kind: message.isRequest ? message.method : String(message.status),
      callId: message.callId,
    });
    if (message.isRequest && message.method === "REGISTER") {
      const response = this.registrar.handleRegister(message);
      const via = message.topVia;
      const target = via ? this.findAgentByHostPort(via.host, via.port || 5060) : fromAgent;
      if (target) target.receive(response);
      return response;
    }
    if (message.isRequest) {
      if (message.method === "ACK") {
        const target = this.findAgentByUri(message.uri);
        if (target && target !== fromAgent) {
          const forwarded = this.forwardViaProxy(message);
          if (forwarded) target.receive(forwarded);
          else target.receive(message);
        }
        return null;
      }
      const { error, branches } = this.proxy.fork(message);
      if (error) {
        if (fromAgent) fromAgent.receive(error);
        return error;
      }
      for (const branch of branches) {
        const target = this.findAgentByUri(branch.target);
        if (target) {
          target.attach((msg) => this.route(msg, target));
          target.receive(branch.request);
        } else if (fromAgent) {
          fromAgent.receive(message.createResponse(404));
        }
      }
      return branches;
    }
    const { response: forwarded, matched } = this.proxy.processResponse(message);
    if (matched) {
      const via = forwarded.topVia;
      const target = via ? this.findAgentByHostPort(via.host, via.port || 5060) : null;
      if (target) target.receive(forwarded);
      return forwarded;
    }
    const via = message.topVia;
    const target = via ? this.findAgentByHostPort(via.host, via.port || 5060) : null;
    if (target && target !== fromAgent) target.receive(message);
    return message;
  }
  forwardViaProxy(message) {
    try {
      const { request } = this.proxy.forwardRequest(message, message.uri);
      return request;
    } catch {
      return null;
    }
  }
  findAgentByHostPort(host, port) {
    for (const agent of new Set(this.agents.values())) {
      if (agent.host === host && agent.port === port) return agent;
    }
    return null;
  }
}
export function simulateCall({
  callerName = "alice", calleeName = "bob", domain = "example.com",
  durationMs = 2000, dtmfDigits = "123#", mediaPackets = 50,
  callerPassword = null, calleePassword = null, requireAuth = false,
  answer = true, hangupBy = "caller",
} = {}) {
  const clock = new VirtualClock();
  const users = {};
  if (callerPassword) users[callerName] = callerPassword;
  if (calleePassword) users[calleeName] = calleePassword;
  const network = new SipNetwork({ clock, domain, requireAuth, users });
  const alice = new UserAgent({
    username: callerName, domain, host: "10.0.0.1", port: 5060,
    password: callerPassword, clock, audioPort: 5004, seed: 11,
  });
  const bob = new UserAgent({
    username: calleeName, domain, host: "10.0.0.2", port: 5060,
    password: calleePassword, clock, audioPort: 5006, seed: 22,
    autoAnswer: answer,
  });
  network.addAgent(alice);
  network.addAgent(bob);
  alice.register();
  bob.register();
  const call = alice.invite(`sip:${calleeName}@${domain}`);
  clock.advance(100);
  const bobCall = bob.calls.get(call.callId);
  const media = { sent: [], received: [], dtmf: "" };
  if (call.state === "confirmed" && bobCall) {
    const sender = new RtpSender({
      ssrc: 0x11111111, payloadType: 0, initialSeq: 1000, initialTimestamp: 0,
    });
    const jitter = new JitterBuffer({ capacity: 50, ptimeMs: 20 });
    const dtmfReceiver = new DtmfReceiver({ payloadType: 101 });
    const dtmfSender = new DtmfSender({ sender, payloadType: 101 });
    for (let i = 0; i < mediaPackets; i++) {
      const payload = new Uint8Array(160).fill(i & 0xff);
      const packet = sender.packetize(payload);
      media.sent.push(packet);
      jitter.push(packet, clock.now() + i * 20);
    }
    media.received = jitter.drain();
    const dtmfPackets = dtmfSender.sendString(dtmfDigits, { durationMs: 100 });
    for (const packet of dtmfPackets) dtmfReceiver.receive(packet);
    media.dtmf = dtmfReceiver.collected;
    media.dtmfPackets = dtmfPackets;
    clock.advance(durationMs);
    if (hangupBy === "caller") alice.bye(call);
    else if (hangupBy === "callee" && bobCall) bob.bye(bobCall);
    clock.advance(100);
  }
  return {
    clock, network, alice, bob, call, bobCall, media,
    trace: network.trace,
    registered: { alice: alice.registered, bob: bob.registered },
  };
}
export function simulateCancel() {
  const clock = new VirtualClock();
  const network = new SipNetwork({ clock });
  const alice = new UserAgent({
    username: "alice", host: "10.0.0.1", port: 5060, clock, seed: 33,
  });
  const bob = new UserAgent({
    username: "bob", host: "10.0.0.2", port: 5060, clock, seed: 44,
    autoAnswer: false,
  });
  network.addAgent(alice);
  network.addAgent(bob);
  alice.register();
  bob.register();
  const call = alice.invite("sip:bob@example.com");
  clock.advance(50);
  alice.cancel(call);
  clock.advance(100);
  return { clock, network, alice, bob, call, bobCall: bob.calls.get(call.callId) };
}
export function simulateBusy() {
  const clock = new VirtualClock();
  const network = new SipNetwork({ clock });
  const alice = new UserAgent({
    username: "alice", host: "10.0.0.1", port: 5060, clock, seed: 55,
  });
  const bob = new UserAgent({
    username: "bob", host: "10.0.0.2", port: 5060, clock, seed: 66,
    autoAnswer: false,
  });
  bob.onIncomingCall = (call) => bob.rejectCall(call, 486);
  network.addAgent(alice);
  network.addAgent(bob);
  alice.register();
  bob.register();
  const call = alice.invite("sip:bob@example.com");
  clock.advance(100);
  return { clock, network, alice, bob, call, bobCall: bob.calls.get(call.callId) };
}
export function simulateOptions() {
  const clock = new VirtualClock();
  const network = new SipNetwork({ clock });
  const alice = new UserAgent({
    username: "alice", host: "10.0.0.1", port: 5060, clock, seed: 77,
  });
  const bob = new UserAgent({
    username: "bob", host: "10.0.0.2", port: 5060, clock, seed: 88,
  });
  network.addAgent(alice);
  network.addAgent(bob);
  alice.register();
  bob.register();
  alice.options("sip:bob@example.com");
  clock.advance(100);
  return { clock, network, alice, bob };
}
