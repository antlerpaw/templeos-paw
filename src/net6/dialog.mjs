import { DialogError } from "./errors.mjs";
import { parseNameAddr, makeTag, makeBranch, Via } from "./headers.mjs";
import { RequestBuilder } from "./message.mjs";
import { splitTopLevel } from "./uri.mjs";
export const DialogState = {
  EARLY: "early",
  CONFIRMED: "confirmed",
  TERMINATED: "terminated",
};
export class Dialog {
  constructor({
    callId, localTag, remoteTag, localUri, remoteUri, remoteTarget = null,
    routeSet = [], localCSeq = 0, remoteCSeq = null, secure = false, state = DialogState.EARLY,
  }) {
    if (!callId) throw new DialogError("dialog requires Call-ID");
    if (!localTag) throw new DialogError("dialog requires local tag");
    this.callId = callId;
    this.localTag = localTag;
    this.remoteTag = remoteTag || null;
    this.localUri = typeof localUri === "string" ? parseNameAddr(localUri) : localUri;
    this.remoteUri = typeof remoteUri === "string" ? parseNameAddr(remoteUri) : remoteUri;
    this.remoteTarget = remoteTarget
      ? (typeof remoteTarget === "string" ? parseNameAddr(remoteTarget) : remoteTarget)
      : null;
    this.routeSet = routeSet.map((r) => (typeof r === "string" ? parseNameAddr(r) : r));
    this.localCSeq = localCSeq;
    this.remoteCSeq = remoteCSeq;
    this.secure = secure;
    this.state = state;
    this.history = [];
    this.earlyMedia = false;
    this.sessionExpires = null;
    this.refresher = null;
  }
  get id() {
    return `${this.callId}|${this.localTag}|${this.remoteTag || ""}`;
  }
  get isEarly() {
    return this.state === DialogState.EARLY;
  }
  get isConfirmed() {
    return this.state === DialogState.CONFIRMED;
  }
  get isTerminated() {
    return this.state === DialogState.TERMINATED;
  }
  confirm(remoteTag = null, remoteTarget = null) {
    if (this.isTerminated) throw new DialogError("cannot confirm terminated dialog");
    if (remoteTag) this.remoteTag = remoteTag;
    if (remoteTarget) {
      this.remoteTarget = typeof remoteTarget === "string"
        ? parseNameAddr(remoteTarget) : remoteTarget;
    }
    if (this.state === DialogState.EARLY) {
      this.state = DialogState.CONFIRMED;
      this.history.push({ event: "confirmed", remoteTag: this.remoteTag });
    }
    return this;
  }
  terminate(reason = "") {
    this.state = DialogState.TERMINATED;
    this.history.push({ event: "terminated", reason });
    return this;
  }
  nextLocalCSeq() {
    this.localCSeq++;
    return this.localCSeq;
  }
  checkRemoteCSeq(seq, method) {
    if (method === "ACK" || method === "CANCEL") return true;
    if (this.remoteCSeq === null || this.remoteCSeq === undefined) {
      this.remoteCSeq = seq;
      return true;
    }
    if (seq < this.remoteCSeq) return false;
    if (seq === this.remoteCSeq) return false;
    this.remoteCSeq = seq;
    return true;
  }
  updateRemoteTarget(contact) {
    if (!contact) return this;
    this.remoteTarget = typeof contact === "string" ? parseNameAddr(contact) : contact;
    return this;
  }
  updateRouteSet(recordRouteValues, isResponse) {
    const routes = [];
    for (const value of recordRouteValues || []) {
      for (const part of splitTopLevel(value)) routes.push(parseNameAddr(part));
    }
    this.routeSet = isResponse ? routes.reverse() : routes;
    return this;
  }
  matches(message) {
    if (message.callId !== this.callId) return false;
    const fromTag = message.from ? message.from.tag : null;
    const toTag = message.to ? message.to.tag : null;
    const tags = [fromTag, toTag];
    if (!tags.includes(this.localTag)) {
      if (this.remoteTag && !tags.includes(this.remoteTag)) return false;
      if (!this.remoteTag) return false;
    }
    return true;
  }
  buildRequest(method, { viaHost = "127.0.0.1", viaPort = 5060, transport = "UDP", contact = null, body = "", contentType = null, headers = {}, branch = null, rng = null } = {}) {
    if (this.isTerminated) throw new DialogError("dialog terminated");
    if (!this.remoteTarget) throw new DialogError("dialog has no remote target");
    const isAckOrCancel = method === "ACK" || method === "CANCEL";
    const seq = isAckOrCancel ? this.localCSeq : this.nextLocalCSeq();
    let requestUri = this.remoteTarget.uri.clone();
    const routes = [...this.routeSet];
    let routeHeaders = [];
    if (routes.length > 0) {
      const first = routes[0];
      if (first.uri.params.has("lr")) {
        routeHeaders = routes;
      } else {
        requestUri = first.uri.clone();
        routeHeaders = [...routes.slice(1), this.remoteTarget];
      }
    }
    const via = new Via({
      transport, host: viaHost, port: viaPort,
      params: new Map([["branch", branch || makeBranch(rng)]]),
    });
    const fromAddr = this.localUri.clone();
    fromAddr.params.set("tag", this.localTag);
    const toAddr = this.remoteUri.clone();
    if (this.remoteTag) toAddr.params.set("tag", this.remoteTag);
    const builder = new RequestBuilder(method, requestUri);
    builder.via(via);
    builder.from(fromAddr);
    builder.to(toAddr);
    builder.callId(this.callId);
    builder.cseq(seq, method);
    builder.maxForwards(70);
    for (const route of routeHeaders) builder.addHeader("Route", route.toString());
    if (contact) builder.contact(contact);
    if (body) builder.content(body, contentType || "application/sdp");
    for (const [name, value] of Object.entries(headers)) builder.header(name, value);
    return builder.build();
  }
  buildBye(opts = {}) {
    const bye = this.buildRequest("BYE", opts);
    this.history.push({ event: "bye-sent", cseq: this.localCSeq });
    return bye;
  }
  buildReInvite(opts = {}) {
    return this.buildRequest("INVITE", opts);
  }
  buildAck(opts = {}) {
    return this.buildRequest("ACK", opts);
  }
  buildInfo(opts = {}) {
    return this.buildRequest("INFO", opts);
  }
  buildRefer(referTo, opts = {}) {
    const headers = { ...(opts.headers || {}), "Refer-To": String(referTo) };
    return this.buildRequest("REFER", { ...opts, headers });
  }
  buildUpdate(opts = {}) {
    return this.buildRequest("UPDATE", opts);
  }
  static fromUacRequest(request, response, localContact = null) {
    const from = request.from;
    const to = response.to;
    const dialog = new Dialog({
      callId: request.callId,
      localTag: from.tag,
      remoteTag: to ? to.tag : null,
      localUri: from,
      remoteUri: request.to,
      remoteTarget: response.contact || request.to,
      localCSeq: request.cseq ? request.cseq.seq : 1,
      remoteCSeq: null,
      secure: request.uri.isSecure,
      state: response.status < 200 ? DialogState.EARLY : DialogState.CONFIRMED,
    });
    dialog.updateRouteSet(response.headers.getAll("Record-Route"), true);
    if (localContact) dialog.localContact = localContact;
    return dialog;
  }
  static fromUasRequest(request, localTag, localContact = null) {
    const from = request.from;
    const dialog = new Dialog({
      callId: request.callId,
      localTag,
      remoteTag: from ? from.tag : null,
      localUri: request.to,
      remoteUri: from,
      remoteTarget: request.contact || from,
      localCSeq: 0,
      remoteCSeq: request.cseq ? request.cseq.seq : null,
      secure: request.uri.isSecure,
      state: DialogState.EARLY,
    });
    dialog.updateRouteSet(request.headers.getAll("Record-Route"), false);
    if (localContact) dialog.localContact = localContact;
    return dialog;
  }
}
export class DialogManager {
  constructor() {
    this.dialogs = new Map();
  }
  add(dialog) {
    this.dialogs.set(dialog.id, dialog);
    return dialog;
  }
  get(id) {
    return this.dialogs.get(id) || null;
  }
  findByMessage(message) {
    for (const dialog of this.dialogs.values()) {
      if (dialog.matches(message) && !dialog.isTerminated) return dialog;
    }
    return null;
  }
  findByCallId(callId) {
    return [...this.dialogs.values()].filter((d) => d.callId === callId);
  }
  remove(dialog) {
    return this.dialogs.delete(dialog.id);
  }
  pruneTerminated() {
    let removed = 0;
    for (const [id, dialog] of this.dialogs) {
      if (dialog.isTerminated) {
        this.dialogs.delete(id);
        removed++;
      }
    }
    return removed;
  }
  get size() {
    return this.dialogs.size;
  }
  all() {
    return [...this.dialogs.values()];
  }
}
export function makeDialogTag(rng = null) {
  return makeTag(rng);
}
