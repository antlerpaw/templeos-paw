import { el } from "./xml.mjs";
import { NS, dataForm, parseDataForm, rsmElement, parseRsm, makeMessage, forwardedStanza, makeIq, parseXmppDateTime, toXmppDateTime } from "./stanza.mjs";
import { bareJid } from "./jid.mjs";
export class MamArchive {
  constructor(ownerBareJid, options = {}) {
    this.owner = bareJid(ownerBareJid);
    this.entries = [];
    this.maxEntries = options.maxEntries ?? 10000;
    this.counter = 0;
    this.preferences = { default: "always", always: new Set(), never: new Set() };
  }
  store(message, options = {}) {
    this.counter += 1;
    const id = options.id ?? `${this.owner}-${this.counter.toString(36).padStart(6, "0")}`;
    const entry = {
      id,
      timestamp: options.timestamp ?? new Date(),
      message: message.clone(),
      withJid: options.withJid ? bareJid(options.withJid) : inferCounterpart(message, this.owner),
    };
    const stanzaId = el("stanza-id", { xmlns: NS.sid, id, by: this.owner });
    entry.message.append(stanzaId);
    this.entries.push(entry);
    while (this.entries.length > this.maxEntries) this.entries.shift();
    return entry;
  }
  shouldArchive(message, counterpart) {
    const bare = counterpart ? bareJid(counterpart) : inferCounterpart(message, this.owner);
    if (this.preferences.never.has(bare)) return false;
    if (this.preferences.always.has(bare)) return true;
    return this.preferences.default === "always";
  }
  setPreferences(prefs) {
    if (prefs.default) this.preferences.default = prefs.default;
    if (prefs.always) this.preferences.always = new Set(prefs.always.map((jid) => bareJid(jid)));
    if (prefs.never) this.preferences.never = new Set(prefs.never.map((jid) => bareJid(jid)));
    return this.preferencesElement();
  }
  preferencesElement() {
    const always = [...this.preferences.always].map((jid) => el("jid", {}, jid));
    const never = [...this.preferences.never].map((jid) => el("jid", {}, jid));
    return el("prefs", { xmlns: NS.mam, default: this.preferences.default }, [
      el("always", {}, always),
      el("never", {}, never),
    ]);
  }
  query(options = {}) {
    let results = [...this.entries];
    if (options.withJid) {
      const wanted = bareJid(options.withJid);
      results = results.filter((entry) => entry.withJid === wanted);
    }
    if (options.start) {
      const start = options.start instanceof Date ? options.start : parseXmppDateTime(options.start);
      if (start) results = results.filter((entry) => entry.timestamp >= start);
    }
    if (options.end) {
      const end = options.end instanceof Date ? options.end : parseXmppDateTime(options.end);
      if (end) results = results.filter((entry) => entry.timestamp <= end);
    }
    if (options.ids && options.ids.length > 0) {
      const wanted = new Set(options.ids);
      results = results.filter((entry) => wanted.has(entry.id));
    }
    const total = results.length;
    const max = options.max ?? 50;
    let page;
    let firstIndex = 0;
    if (options.before !== undefined && options.before !== "") {
      const beforeIndex = results.findIndex((entry) => entry.id === options.before);
      const endExclusive = beforeIndex === -1 ? results.length : beforeIndex;
      const startIndex = Math.max(0, endExclusive - max);
      page = results.slice(startIndex, endExclusive);
      firstIndex = startIndex;
    } else if (options.before === "") {
      const startIndex = Math.max(0, results.length - max);
      page = results.slice(startIndex);
      firstIndex = startIndex;
    } else if (options.after) {
      const afterIndex = results.findIndex((entry) => entry.id === options.after);
      const startIndex = afterIndex === -1 ? 0 : afterIndex + 1;
      page = results.slice(startIndex, startIndex + max);
      firstIndex = startIndex;
    } else {
      page = results.slice(0, max);
      firstIndex = 0;
    }
    const complete = firstIndex + page.length >= total && !(options.after && page.length === max && firstIndex + page.length < total);
    return {
      entries: page,
      total,
      first: page[0]?.id ?? "",
      last: page[page.length - 1]?.id ?? "",
      firstIndex,
      complete: page.length < max || firstIndex + page.length >= total,
    };
  }
  resultMessages(queryId, page, toJid) {
    return page.entries.map((entry) => {
      const result = el("result", { xmlns: NS.mam, queryid: queryId, id: entry.id }, [
        forwardedStanza(entry.message, entry.timestamp, this.owner),
      ]);
      return makeMessage({ from: this.owner, to: toJid, children: [result] });
    });
  }
  finElement(queryId, page) {
    const attrs = { xmlns: NS.mam };
    if (page.complete) attrs.complete = "true";
    const rsm = rsmElement({
      first: page.first,
      firstIndex: page.firstIndex,
      last: page.last,
      count: page.total,
    });
    return el("fin", attrs, [rsm]);
  }
  purge(before = null) {
    if (!before) {
      const count = this.entries.length;
      this.entries = [];
      return count;
    }
    const cutoff = before instanceof Date ? before : parseXmppDateTime(before);
    const beforeCount = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.timestamp >= cutoff);
    return beforeCount - this.entries.length;
  }
}
function inferCounterpart(message, owner) {
  const from = message.getAttr("from") ?? "";
  const to = message.getAttr("to") ?? "";
  try {
    if (from && bareJid(from) !== owner) return bareJid(from);
    if (to) return bareJid(to);
    if (from) return bareJid(from);
  } catch {
    return "";
  }
  return "";
}
export function mamQueryIq(options = {}) {
  const fields = [
    { var: "FORM_TYPE", type: "hidden", value: NS.mam },
  ];
  if (options.withJid) fields.push({ var: "with", type: "jid-single", value: options.withJid });
  if (options.start) fields.push({ var: "start", value: toXmppDateTime(options.start) });
  if (options.end) fields.push({ var: "end", value: toXmppDateTime(options.end) });
  if (options.ids) fields.push({ var: "ids", type: "text-multi", values: options.ids });
  const queryChildren = [dataForm("submit", fields)];
  const rsmOptions = {};
  if (options.max !== undefined) rsmOptions.max = options.max;
  if (options.after) rsmOptions.after = options.after;
  if (options.before !== undefined) rsmOptions.before = options.before;
  if (Object.keys(rsmOptions).length > 0) queryChildren.push(rsmElement(rsmOptions));
  const queryId = options.queryId ?? `mam-${Date.now().toString(36)}`;
  const query = el("query", { xmlns: NS.mam, queryid: queryId }, queryChildren);
  return { iq: makeIq({ type: "set", to: options.to, id: options.id, payload: query }), queryId };
}
export function parseMamQuery(query) {
  const form = query.child("x", NS.data);
  const fields = parseDataForm(form);
  const rsm = parseRsm(query);
  return {
    queryId: query.getAttr("queryid") ?? "",
    withJid: fields.get("with")?.value ?? "",
    start: fields.get("start")?.value ?? "",
    end: fields.get("end")?.value ?? "",
    ids: fields.get("ids")?.values ?? [],
    max: rsm.max ?? 50,
    after: rsm.after ?? "",
    before: rsm.before,
  };
}
export function parseMamResult(message) {
  const result = message.child("result", NS.mam);
  if (!result) return null;
  const forwarded = result.child("forwarded", NS.forward);
  const inner = forwarded?.elementChildren().find((child) => child.local !== "delay") ?? null;
  return {
    queryId: result.getAttr("queryid") ?? "",
    id: result.getAttr("id") ?? "",
    inner,
    delayStamp: forwarded?.child("delay", NS.delay)?.getAttr("stamp") ?? "",
  };
}
export function parseMamFin(iq) {
  const fin = iq.child("fin", NS.mam);
  if (!fin) return null;
  const rsm = parseRsm(fin);
  return {
    complete: fin.getAttr("complete") === "true",
    first: rsm.first,
    last: rsm.last,
    count: rsm.count,
    firstIndex: rsm.firstIndex,
  };
}
export function mamPrefsIq(prefs, id = undefined) {
  const children = [];
  if (prefs) {
    const always = (prefs.always ?? []).map((jid) => el("jid", {}, jid));
    const never = (prefs.never ?? []).map((jid) => el("jid", {}, jid));
    children.push(el("always", {}, always));
    children.push(el("never", {}, never));
  }
  const attrs = { xmlns: NS.mam };
  if (prefs?.default) attrs.default = prefs.default;
  return makeIq({
    type: prefs ? "set" : "get",
    id,
    payload: el("prefs", attrs, children),
  });
}
export function parseMamPrefs(prefsElement) {
  const jidsIn = (name) => {
    const container = prefsElement.child(name);
    return container ? container.childrenNamed("jid").map((jid) => jid.text) : [];
  };
  return {
    default: prefsElement.getAttr("default") ?? "always",
    always: jidsIn("always"),
    never: jidsIn("never"),
  };
}
