import { SipError } from "./errors.mjs";
import { Via, NameAddr, makeBranch, parseNameAddr } from "./headers.mjs";
import { parseSipUri, splitTopLevel } from "./uri.mjs";
import { isProvisional, isFinal, isSuccess, isGlobalFailure } from "./message.mjs";
export class Proxy {
  constructor({
    host = "proxy.example.com", port = 5060, transport = "UDP",
    locationService = null, registrar = null, recordRoute = true,
    rng = null, strictRouting = false,
  } = {}) {
    this.host = host;
    this.port = port;
    this.transport = transport;
    this.locationService = locationService || (registrar ? registrar.location : null);
    this.registrar = registrar;
    this.recordRoute = recordRoute;
    this.rng = rng;
    this.strictRouting = strictRouting;
    this.branches = new Map();
    this.forkedCount = 0;
    this.routedCount = 0;
  }
  get selfUri() {
    return parseSipUri(`sip:${this.host}:${this.port};lr`);
  }
  isSelfUri(uri) {
    const parsed = typeof uri === "string" ? parseSipUri(uri) : uri;
    return parsed.host === this.host && parsed.effectivePort === this.port;
  }
  validateRequest(request) {
    const problems = [];
    if (!request.isRequest) problems.push("not a request");
    const mf = request.maxForwards;
    if (mf === null) problems.push("missing Max-Forwards");
    else if (mf === 0) problems.push("Max-Forwards is 0");
    const topVia = request.topVia;
    if (!topVia) problems.push("missing Via");
    else if (!topVia.branch) problems.push("Via missing branch");
    return problems;
  }
  checkLoop(request) {
    for (const via of request.vias) {
      if (via.host === this.host && (via.port || 5060) === this.port) {
        return true;
      }
    }
    return false;
  }
  processRouteHeaders(request) {
    const routeValues = request.headers.getAll("Route");
    if (routeValues.length === 0) return { request, nextHop: null };
    const routes = [];
    for (const value of routeValues) {
      for (const part of splitTopLevel(value)) routes.push(parseNameAddr(part));
    }
    const forwarded = request.clone();
    forwarded.headers.remove("Route");
    if (this.isSelfUri(routes[0].uri)) {
      const remaining = routes.slice(1);
      for (const route of remaining) forwarded.headers.add("Route", route.toString());
      return { request: forwarded, nextHop: remaining.length ? remaining[0].uri : null, routes: remaining };
    }
    if (!routes[0].uri.params.has("lr")) {
      const lastRoute = routes[routes.length - 1];
      const newRequestUri = routes[0].uri.clone();
      const remaining = [...routes.slice(1), new NameAddr({ uri: forwarded.uri.clone() })];
      forwarded.uri = newRequestUri;
      for (const route of remaining) forwarded.headers.add("Route", route.toString());
      void lastRoute;
      return { request: forwarded, nextHop: newRequestUri, routes: remaining };
    }
    for (const route of routes) forwarded.headers.add("Route", route.toString());
    return { request: forwarded, nextHop: routes[0].uri, routes };
  }
  determineTargets(request) {
    const routeValues = request.headers.getAll("Route");
    if (routeValues.length > 0) {
      const first = parseNameAddr(splitTopLevel(routeValues[0])[0]);
      if (!this.isSelfUri(first.uri)) {
        return [first.uri.clone()];
      }
    }
    const uri = request.uri;
    if (this.locationService && this.isSelfDomain(uri)) {
      const bindings = this.locationService.lookup(uri.aor);
      if (bindings.length > 0) {
        return bindings.map((b) => b.contact.uri.clone());
      }
      return [];
    }
    if (this.registrar && this.isSelfDomain(uri)) {
      return this.registrar.resolveTargets(uri);
    }
    return [uri.clone()];
  }
  isSelfDomain(uri) {
    const parsed = typeof uri === "string" ? parseSipUri(uri) : uri;
    return parsed.host === this.host || parsed.host.endsWith("." + this.host) ||
      this.host.endsWith(parsed.host);
  }
  forwardRequest(request, targetUri) {
    const mf = request.maxForwards;
    if (mf !== null && mf <= 0) {
      throw new SipError("Max-Forwards exhausted");
    }
    const { request: routed } = this.processRouteHeaders(request);
    const forwarded = routed.clone();
    forwarded.uri = typeof targetUri === "string" ? parseSipUri(targetUri) : targetUri.clone();
    const branch = makeBranch(this.rng);
    const via = new Via({
      transport: this.transport, host: this.host, port: this.port,
      params: new Map([["branch", branch]]),
    });
    const existingVias = forwarded.headers.getAll("Via");
    forwarded.headers.remove("Via");
    forwarded.headers.add("Via", via.toString());
    for (const old of existingVias) forwarded.headers.add("Via", old);
    forwarded.headers.set("Max-Forwards", String((mf === null ? 70 : mf) - 1));
    if (this.recordRoute && request.method === "INVITE") {
      const rr = new NameAddr({ uri: this.selfUri });
      const existing = forwarded.headers.getAll("Record-Route");
      forwarded.headers.remove("Record-Route");
      forwarded.headers.add("Record-Route", rr.toString());
      for (const old of existing) forwarded.headers.add("Record-Route", old);
    }
    this.routedCount++;
    return { request: forwarded, branch, target: forwarded.uri.clone() };
  }
  fork(request) {
    const problems = this.validateRequest(request);
    if (problems.includes("Max-Forwards is 0")) {
      return { error: request.createResponse(483), branches: [] };
    }
    if (this.checkLoop(request) && request.method !== "ACK") {
      return { error: request.createResponse(482), branches: [] };
    }
    const targets = this.determineTargets(request);
    if (targets.length === 0) {
      const response = request.createResponse(404);
      return { error: response, branches: [] };
    }
    const branches = targets.map((target) => {
      const forwarded = this.forwardRequest(request, target);
      const branchRecord = {
        branch: forwarded.branch,
        target: forwarded.target,
        request: forwarded.request,
        state: "trying",
        responses: [],
        finalResponse: null,
        cancelled: false,
      };
      this.branches.set(forwarded.branch, branchRecord);
      return branchRecord;
    });
    if (branches.length > 1) this.forkedCount++;
    return { error: null, branches };
  }
  processResponse(response) {
    const vias = response.vias;
    if (vias.length === 0) return { response, matched: false, branch: null };
    const topVia = vias[0];
    const isOurs = topVia.host === this.host && (topVia.port || 5060) === this.port;
    if (!isOurs) return { response, matched: false, branch: null };
    const branch = topVia.branch;
    const record = this.branches.get(branch) || null;
    const forwarded = response.clone();
    const remainingVias = forwarded.headers.getAll("Via");
    forwarded.headers.remove("Via");
    let firstRemoved = false;
    for (const viaValue of remainingVias) {
      const parts = splitTopLevel(viaValue);
      for (const part of parts) {
        if (!firstRemoved) {
          firstRemoved = true;
          continue;
        }
        forwarded.headers.add("Via", part);
      }
    }
    if (record) {
      record.responses.push(response);
      if (isFinal(response.status)) {
        record.finalResponse = response;
        record.state = "completed";
      } else if (isProvisional(response.status)) {
        record.state = "proceeding";
      }
    }
    return { response: forwarded, matched: true, branch, record };
  }
  bestResponse(branchRecords) {
    const finals = branchRecords.filter((b) => b.finalResponse);
    const success = finals.find((b) => isSuccess(b.finalResponse.status));
    if (success) return success.finalResponse;
    const globalFail = finals.find((b) => isGlobalFailure(b.finalResponse.status));
    if (globalFail) return globalFail.finalResponse;
    if (finals.length === branchRecords.length && finals.length > 0) {
      const priority = [486, 408, 404, 603, 480, 500, 503];
      for (const status of priority) {
        const found = finals.find((b) => b.finalResponse.status === status);
        if (found) return found.finalResponse;
      }
      return finals[0].finalResponse;
    }
    return null;
  }
  branchesToCancel(winningBranch, branchRecords) {
    return branchRecords.filter(
      (b) => b.branch !== winningBranch && !b.finalResponse && !b.cancelled,
    );
  }
  createCancelForBranch(branchRecord) {
    const original = branchRecord.request;
    const cancel = original.clone();
    cancel.method = "CANCEL";
    const seq = original.cseq ? original.cseq.seq : 1;
    cancel.headers.set("CSeq", `${seq} CANCEL`);
    cancel.body = "";
    cancel.headers.remove("Content-Type");
    branchRecord.cancelled = true;
    return cancel;
  }
  handleCancel(request) {
    const response200 = request.createResponse(200);
    const cancels = [];
    for (const record of this.branches.values()) {
      if (record.request.callId === request.callId && !record.finalResponse && !record.cancelled) {
        cancels.push(this.createCancelForBranch(record));
      }
    }
    return { response: response200, cancels };
  }
  cleanupCompleted() {
    let removed = 0;
    for (const [branch, record] of [...this.branches.entries()]) {
      if (record.state === "completed") {
        this.branches.delete(branch);
        removed++;
      }
    }
    return removed;
  }
}
export function routeRequestThroughProxies(request, proxies) {
  let current = request;
  const hops = [];
  for (const proxy of proxies) {
    const { error, branches } = proxy.fork(current);
    if (error) return { error, request: null, hops };
    if (branches.length !== 1) {
      return { error: null, request: null, hops, branches };
    }
    current = branches[0].request;
    hops.push({ proxy: proxy.host, branch: branches[0].branch });
  }
  return { error: null, request: current, hops };
}
export function stripTopVia(response) {
  const copy = response.clone();
  const vias = [];
  for (const value of copy.headers.getAll("Via")) {
    for (const part of splitTopLevel(value)) vias.push(part);
  }
  copy.headers.remove("Via");
  for (const via of vias.slice(1)) copy.headers.add("Via", via);
  return copy;
}
