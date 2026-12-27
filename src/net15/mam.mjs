import { randomUUID } from "node:crypto";
import { el } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
import { bareJid } from "./jid.mjs";
import { buildIq, buildMessage, iqResult, parseIq, parseMessage } from "./stanza.mjs";
import { buildForm, buildRsm, formValues, paginateRsm, parseForm, parseRsm, rsmResultElement } from "./forms.mjs";
export class MamArchive {
  constructor(owner) {
    this.owner = owner ? bareJid(owner) : null;
    this.entries = [];
    this.byId = new Map();
    this.counter = 0;
    this.preferences = {
      default: "always",
      always: new Set(),
      never: new Set(),
    };
  }
  nextId() {
    this.counter += 1;
    return "mam-" + this.counter.toString(36) + "-" + randomUUID().slice(0, 8);
  }
  shouldArchive(message) {
    const other = message.from && bareJid(message.from) !== this.owner ? bareJid(message.from)
      : message.to ? bareJid(message.to) : null;
    if (other && this.preferences.never.has(other)) return false;
    if (other && this.preferences.always.has(other)) return true;
    if (message.noStore) return false;
    if (this.preferences.default === "never") return false;
    if (this.preferences.default === "roster") return true;
    return true;
  }
  archive(messageElement, options = {}) {
    const parsed = messageElement && messageElement.kind === "message" ? messageElement : parseMessage(messageElement);
    if (!options.force && !this.shouldArchive(parsed)) {
      return null;
    }
    const entry = {
      id: options.id ?? this.nextId(),
      stamp: options.stamp ?? Date.now(),
      from: parsed.from,
      to: parsed.to,
      type: parsed.type,
      body: parsed.body,
      subject: parsed.subject,
      thread: parsed.thread,
      originId: parsed.originId,
      stanza: parsed.element.clone(),
    };
    this.entries.push(entry);
    this.byId.set(entry.id, entry);
    return entry;
  }
  get(id) {
    return this.byId.get(id) ?? null;
  }
  remove(id) {
    const entry = this.byId.get(id);
    if (!entry) return false;
    this.byId.delete(id);
    this.entries = this.entries.filter((item) => item.id !== id);
    return true;
  }
  purgeBefore(stamp) {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.stamp >= stamp);
    this.byId = new Map(this.entries.map((entry) => [entry.id, entry]));
    return before - this.entries.length;
  }
  get size() {
    return this.entries.length;
  }
  filter(criteria = {}) {
    let items = [...this.entries];
    if (criteria.with) {
      const withBare = bareJid(criteria.with);
      items = items.filter((entry) =>
        (entry.from && bareJid(entry.from) === withBare) ||
        (entry.to && bareJid(entry.to) === withBare));
    }
    if (criteria.start) {
      const start = new Date(criteria.start).getTime();
      items = items.filter((entry) => entry.stamp >= start);
    }
    if (criteria.end) {
      const end = new Date(criteria.end).getTime();
      items = items.filter((entry) => entry.stamp <= end);
    }
    if (criteria.beforeId) {
      const index = items.findIndex((entry) => entry.id === criteria.beforeId);
      if (index !== -1) items = items.slice(0, index);
    }
    if (criteria.afterId) {
      const index = items.findIndex((entry) => entry.id === criteria.afterId);
      if (index !== -1) items = items.slice(index + 1);
    }
    if (criteria.ids) {
      const wanted = new Set(criteria.ids);
      items = items.filter((entry) => wanted.has(entry.id));
    }
    if (criteria.textContains) {
      const needle = criteria.textContains.toLowerCase();
      items = items.filter((entry) => (entry.body ?? "").toLowerCase().includes(needle));
    }
    items.sort((a, b) => a.stamp - b.stamp || (a.id < b.id ? -1 : 1));
    return items;
  }
  query(criteria = {}, rsm = null) {
    const filtered = this.filter(criteria);
    const pageInfo = paginateRsm(filtered, rsm, (entry) => entry.id);
    return { ...pageInfo, entries: pageInfo.page };
  }
  setPreferences(prefs) {
    if (prefs.default) {
      this.preferences.default = prefs.default;
    }
    if (prefs.always) {
      this.preferences.always = new Set(prefs.always.map((jid) => bareJid(jid)));
    }
    if (prefs.never) {
      this.preferences.never = new Set(prefs.never.map((jid) => bareJid(jid)));
    }
    return this.preferencesElement();
  }
  preferencesElement() {
    const children = [];
    const always = [...this.preferences.always];
    const never = [...this.preferences.never];
    if (always.length > 0) {
      children.push(el("always", {}, always.map((jid) => el("jid", {}, [], jid))));
    }
    if (never.length > 0) {
      children.push(el("never", {}, never.map((jid) => el("jid", {}, [], jid))));
    }
    return el("prefs", { xmlns: NS.MAM, default: this.preferences.default }, children);
  }
  parsePreferences(element) {
    const readList = (name) => {
      const container = element.child(name);
      if (!container) return [];
      return container.childrenNamed("jid").map((item) => item.textContent());
    };
    return {
      default: element.getAttr("default", "always"),
      always: readList("always"),
      never: readList("never"),
    };
  }
  metadata() {
    const first = this.entries[0] ?? null;
    const last = this.entries[this.entries.length - 1] ?? null;
    return {
      start: first ? new Date(first.stamp).toISOString() : null,
      end: last ? new Date(last.stamp).toISOString() : null,
      count: this.entries.length,
    };
  }
}
export function buildMamQuery(options = {}) {
  const queryId = options.queryId ?? "mamq-" + Math.random().toString(36).slice(2, 10);
  const fields = [];
  if (options.with) fields.push({ var: "with", type: "jid-single", value: options.with });
  if (options.start) fields.push({ var: "start", type: "text-single", value: options.start });
  if (options.end) fields.push({ var: "end", type: "text-single", value: options.end });
  if (options.beforeId) fields.push({ var: "before-id", type: "text-single", value: options.beforeId });
  if (options.afterId) fields.push({ var: "after-id", type: "text-single", value: options.afterId });
  if (options.ids) fields.push({ var: "ids", type: "text-multi", values: options.ids });
  const children = [];
  if (fields.length > 0) {
    children.push(buildForm({ type: "submit", formType: NS.MAM, fields }));
  }
  if (options.rsm) {
    children.push(buildRsm(options.rsm));
  }
  const query = el("query", { xmlns: NS.MAM, queryid: queryId }, children);
  return buildIq({ type: "set", to: options.to, id: options.id, children: [query] });
}
export function parseMamQuery(element) {
  const iq = parseIq(element);
  const query = iq.payload;
  if (!query || query.name !== "query") {
    return null;
  }
  const formElement = query.children.find((child) => child.name === "x" && child.xmlns === NS.DATA);
  const values = formElement ? formValues(parseForm(formElement)) : {};
  const rsmElement = query.child("set", NS.RSM);
  return {
    queryId: query.getAttr("queryid"),
    with: values.with ?? null,
    start: values.start ?? null,
    end: values.end ?? null,
    beforeId: values["before-id"] ?? null,
    afterId: values["after-id"] ?? null,
    ids: values.ids ?? null,
    rsm: rsmElement ? parseRsm(rsmElement) : null,
    to: iq.to,
    from: iq.from,
  };
}
export function buildMamResultMessage(entry, options = {}) {
  const forwardedStanza = entry.stanza.clone();
  const resultChildren = [
    el("forwarded", { xmlns: NS.FORWARD }, [
      el("delay", { xmlns: NS.DELAY, stamp: new Date(entry.stamp).toISOString() }),
      forwardedStanza,
    ]),
  ];
  const result = el("result", { xmlns: NS.MAM, id: entry.id, queryid: options.queryId }, resultChildren);
  return buildMessage({
    to: options.to,
    from: options.from,
    type: "normal",
    id: options.id,
    children: [result],
  });
}
export function parseMamResult(element) {
  const result = element.child("result", NS.MAM);
  if (!result) {
    return null;
  }
  const forwarded = result.child("forwarded", NS.FORWARD);
  let message = null;
  let stamp = null;
  if (forwarded) {
    const delay = forwarded.child("delay", NS.DELAY);
    if (delay) stamp = delay.getAttr("stamp");
    const inner = forwarded.children.find((child) => child.name === "message");
    if (inner) message = parseMessage(inner);
  }
  return {
    id: result.getAttr("id"),
    queryId: result.getAttr("queryid"),
    stamp,
    message,
    element,
  };
}
export function buildMamFin(request, pageInfo, options = {}) {
  const finAttrs = { xmlns: NS.MAM };
  if (pageInfo.complete) finAttrs.complete = "true";
  const fin = el("fin", finAttrs, [rsmResultElement(pageInfo)]);
  return iqResult(request, fin);
}
export function parseMamFin(element) {
  const iq = parseIq(element);
  if (!iq.payload || iq.payload.name !== "fin") {
    return null;
  }
  const rsmElement = iq.payload.child("set", NS.RSM);
  return {
    complete: iq.payload.getAttr("complete") === "true",
    rsm: rsmElement ? parseRsm(rsmElement) : null,
  };
}
export function buildMamPrefsGet(options = {}) {
  return buildIq({ type: "get", to: options.to, id: options.id, children: [el("prefs", { xmlns: NS.MAM })] });
}
export function buildMamPrefsSet(prefs, options = {}) {
  const archive = new MamArchive(null);
  archive.setPreferences(prefs);
  return buildIq({
    type: "set",
    to: options.to,
    id: options.id,
    children: [archive.preferencesElement()],
  });
}
export function buildMamMetadataQuery(options = {}) {
  return buildIq({ type: "get", to: options.to, id: options.id, children: [el("metadata", { xmlns: NS.MAM })] });
}
export function buildMamMetadataResult(request, metadata) {
  const children = [];
  if (metadata.start) {
    children.push(el("start", { id: metadata.startId ?? "", timestamp: metadata.start }));
  }
  if (metadata.end) {
    children.push(el("end", { id: metadata.endId ?? "", timestamp: metadata.end }));
  }
  return iqResult(request, el("metadata", { xmlns: NS.MAM }, children));
}
export class MamQueryCollector {
  constructor(queryId) {
    this.queryId = queryId;
    this.results = [];
    this.fin = null;
  }
  accept(element) {
    const result = parseMamResult(element);
    if (result && result.queryId === this.queryId) {
      this.results.push(result);
      return result;
    }
    const fin = parseMamFin(element);
    if (fin) {
      this.fin = fin;
      return fin;
    }
    return null;
  }
  get complete() {
    return this.fin !== null && this.fin.complete;
  }
  messages() {
    return this.results.map((result) => result.message).filter(Boolean);
  }
  bodies() {
    return this.messages().map((message) => message.body);
  }
  nextRsm(max = 50) {
    if (!this.fin || this.fin.complete || !this.fin.rsm || !this.fin.rsm.last) {
      return null;
    }
    return { max, after: this.fin.rsm.last };
  }
}
export function runMamQuery(archive, requestElement, deliver) {
  const query = parseMamQuery(requestElement);
  const criteria = {
    with: query.with,
    start: query.start,
    end: query.end,
    beforeId: query.beforeId,
    afterId: query.afterId,
    ids: query.ids,
  };
  const pageInfo = archive.query(criteria, query.rsm);
  for (const entry of pageInfo.entries) {
    deliver(buildMamResultMessage(entry, {
      to: query.from,
      from: query.to,
      queryId: query.queryId,
    }));
  }
  return buildMamFin(requestElement, pageInfo);
}
