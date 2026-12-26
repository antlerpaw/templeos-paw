import { SdpParseError } from "./errors.mjs";
export const CODECS = {
  0: { name: "PCMU", clock: 8000, channels: 1 },
  3: { name: "GSM", clock: 8000, channels: 1 },
  4: { name: "G723", clock: 8000, channels: 1 },
  8: { name: "PCMA", clock: 8000, channels: 1 },
  9: { name: "G722", clock: 8000, channels: 1 },
  18: { name: "G729", clock: 8000, channels: 1 },
  31: { name: "H261", clock: 90000, channels: 1 },
  34: { name: "H263", clock: 90000, channels: 1 },
};
export class SdpAttribute {
  constructor(name, value = null) {
    this.name = name;
    this.value = value;
  }
  toString() {
    return this.value === null ? `a=${this.name}` : `a=${this.name}:${this.value}`;
  }
}
export class MediaDescription {
  constructor({ type = "audio", port = 0, proto = "RTP/AVP", formats = [] }) {
    this.type = type;
    this.port = Number(port);
    this.proto = proto;
    this.formats = formats.map(String);
    this.connection = null;
    this.bandwidth = [];
    this.attributes = [];
    this.title = null;
    this.encryption = null;
  }
  attr(name) {
    const found = this.attributes.find((a) => a.name === name);
    return found ? found.value : null;
  }
  attrs(name) {
    return this.attributes.filter((a) => a.name === name).map((a) => a.value);
  }
  setAttr(name, value = null) {
    const existing = this.attributes.find((a) => a.name === name);
    if (existing) existing.value = value;
    else this.attributes.push(new SdpAttribute(name, value));
    return this;
  }
  addAttr(name, value = null) {
    this.attributes.push(new SdpAttribute(name, value));
    return this;
  }
  get direction() {
    for (const dir of ["sendrecv", "sendonly", "recvonly", "inactive"]) {
      if (this.attributes.some((a) => a.name === dir)) return dir;
    }
    return "sendrecv";
  }
  setDirection(dir) {
    this.attributes = this.attributes.filter(
      (a) => !["sendrecv", "sendonly", "recvonly", "inactive"].includes(a.name),
    );
    if (dir !== "sendrecv") this.attributes.push(new SdpAttribute(dir));
    return this;
  }
  get rtpmap() {
    const map = new Map();
    for (const value of this.attrs("rtpmap")) {
      const match = String(value).match(/^(\d+)\s+([^/]+)\/(\d+)(?:\/(\d+))?$/);
      if (match) {
        map.set(match[1], {
          payloadType: Number(match[1]),
          name: match[2],
          clock: Number(match[3]),
          channels: match[4] ? Number(match[4]) : 1,
        });
      }
    }
    return map;
  }
  get fmtp() {
    const map = new Map();
    for (const value of this.attrs("fmtp")) {
      const space = String(value).indexOf(" ");
      if (space > 0) map.set(value.slice(0, space), value.slice(space + 1));
    }
    return map;
  }
  codecFor(pt) {
    const key = String(pt);
    const mapped = this.rtpmap.get(key);
    if (mapped) return mapped;
    const known = CODECS[Number(pt)];
    if (known) return { payloadType: Number(pt), ...known };
    return null;
  }
  get codecs() {
    return this.formats.map((f) => this.codecFor(f)).filter(Boolean);
  }
  get telephoneEventPt() {
    for (const [pt, info] of this.rtpmap) {
      if (info.name.toLowerCase() === "telephone-event") return Number(pt);
    }
    return null;
  }
  get ptime() {
    const v = this.attr("ptime");
    return v === null ? null : Number(v);
  }
  get maxptime() {
    const v = this.attr("maxptime");
    return v === null ? null : Number(v);
  }
  get isRejected() {
    return this.port === 0;
  }
  clone() {
    const copy = new MediaDescription({
      type: this.type, port: this.port, proto: this.proto, formats: [...this.formats],
    });
    copy.connection = this.connection ? { ...this.connection } : null;
    copy.bandwidth = this.bandwidth.map((b) => ({ ...b }));
    copy.attributes = this.attributes.map((a) => new SdpAttribute(a.name, a.value));
    copy.title = this.title;
    copy.encryption = this.encryption;
    return copy;
  }
  toLines() {
    const lines = [];
    lines.push(`m=${this.type} ${this.port} ${this.proto} ${this.formats.join(" ")}`.trim());
    if (this.title) lines.push(`i=${this.title}`);
    if (this.connection) {
      lines.push(`c=${this.connection.netType} ${this.connection.addrType} ${this.connection.address}`);
    }
    for (const b of this.bandwidth) lines.push(`b=${b.type}:${b.value}`);
    if (this.encryption) lines.push(`k=${this.encryption}`);
    for (const attr of this.attributes) lines.push(attr.toString());
    return lines;
  }
}
export class SdpSession {
  constructor() {
    this.version = 0;
    this.origin = null;
    this.sessionName = "-";
    this.info = null;
    this.uri = null;
    this.emails = [];
    this.phones = [];
    this.connection = null;
    this.bandwidth = [];
    this.timing = { start: 0, stop: 0 };
    this.repeat = [];
    this.timezone = null;
    this.encryption = null;
    this.attributes = [];
    this.media = [];
  }
  attr(name) {
    const found = this.attributes.find((a) => a.name === name);
    return found ? found.value : null;
  }
  setAttr(name, value = null) {
    const existing = this.attributes.find((a) => a.name === name);
    if (existing) existing.value = value;
    else this.attributes.push(new SdpAttribute(name, value));
    return this;
  }
  addMedia(media) {
    this.media.push(media);
    return this;
  }
  get audio() {
    return this.media.find((m) => m.type === "audio") || null;
  }
  get video() {
    return this.media.find((m) => m.type === "video") || null;
  }
  connectionAddress(media = null) {
    if (media && media.connection) return media.connection.address;
    if (this.connection) return this.connection.address;
    if (this.origin) return this.origin.address;
    return null;
  }
  clone() {
    const copy = new SdpSession();
    copy.version = this.version;
    copy.origin = this.origin ? { ...this.origin } : null;
    copy.sessionName = this.sessionName;
    copy.info = this.info;
    copy.uri = this.uri;
    copy.emails = [...this.emails];
    copy.phones = [...this.phones];
    copy.connection = this.connection ? { ...this.connection } : null;
    copy.bandwidth = this.bandwidth.map((b) => ({ ...b }));
    copy.timing = { ...this.timing };
    copy.repeat = [...this.repeat];
    copy.timezone = this.timezone;
    copy.encryption = this.encryption;
    copy.attributes = this.attributes.map((a) => new SdpAttribute(a.name, a.value));
    copy.media = this.media.map((m) => m.clone());
    return copy;
  }
  toString() {
    const lines = [];
    lines.push(`v=${this.version}`);
    if (this.origin) {
      const o = this.origin;
      lines.push(`o=${o.username} ${o.sessionId} ${o.sessionVersion} ${o.netType} ${o.addrType} ${o.address}`);
    }
    lines.push(`s=${this.sessionName}`);
    if (this.info) lines.push(`i=${this.info}`);
    if (this.uri) lines.push(`u=${this.uri}`);
    for (const email of this.emails) lines.push(`e=${email}`);
    for (const phone of this.phones) lines.push(`p=${phone}`);
    if (this.connection) {
      lines.push(`c=${this.connection.netType} ${this.connection.addrType} ${this.connection.address}`);
    }
    for (const b of this.bandwidth) lines.push(`b=${b.type}:${b.value}`);
    lines.push(`t=${this.timing.start} ${this.timing.stop}`);
    for (const r of this.repeat) lines.push(`r=${r}`);
    if (this.timezone) lines.push(`z=${this.timezone}`);
    if (this.encryption) lines.push(`k=${this.encryption}`);
    for (const attr of this.attributes) lines.push(attr.toString());
    for (const media of this.media) lines.push(...media.toLines());
    return lines.join("\r\n") + "\r\n";
  }
}
function parseConnection(value, lineNo) {
  const parts = value.trim().split(/\s+/);
  if (parts.length !== 3) throw new SdpParseError(`invalid c= line: ${value}`, lineNo);
  return { netType: parts[0], addrType: parts[1], address: parts[2] };
}
function parseAttribute(value) {
  const colon = value.indexOf(":");
  if (colon < 0) return new SdpAttribute(value.trim(), null);
  return new SdpAttribute(value.slice(0, colon).trim(), value.slice(colon + 1).trim());
}
export function parseSdp(text) {
  if (typeof text !== "string" || !text.trim()) {
    throw new SdpParseError("empty SDP");
  }
  const lines = text.split(/\r\n|\n/).filter((l) => l.length > 0);
  const session = new SdpSession();
  let currentMedia = null;
  let seenVersion = false;
  let seenOrigin = false;
  let seenName = false;
  let seenTiming = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length < 2 || line[1] !== "=") {
      throw new SdpParseError(`malformed SDP line: ${line}`, i + 1);
    }
    const type = line[0];
    const value = line.slice(2);
    if (type === "m") {
      const parts = value.trim().split(/\s+/);
      if (parts.length < 4) throw new SdpParseError(`invalid m= line: ${line}`, i + 1);
      const portParts = parts[1].split("/");
      const port = Number(portParts[0]);
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new SdpParseError(`invalid media port: ${line}`, i + 1);
      }
      currentMedia = new MediaDescription({
        type: parts[0], port, proto: parts[2], formats: parts.slice(3),
      });
      if (portParts[1]) currentMedia.portCount = Number(portParts[1]);
      session.media.push(currentMedia);
      continue;
    }
    if (currentMedia) {
      if (type === "c") currentMedia.connection = parseConnection(value, i + 1);
      else if (type === "b") {
        const colon = value.indexOf(":");
        currentMedia.bandwidth.push({ type: value.slice(0, colon), value: Number(value.slice(colon + 1)) });
      } else if (type === "a") currentMedia.attributes.push(parseAttribute(value));
      else if (type === "i") currentMedia.title = value;
      else if (type === "k") currentMedia.encryption = value;
      else throw new SdpParseError(`unexpected ${type}= in media section`, i + 1);
      continue;
    }
    switch (type) {
      case "v": {
        const v = Number(value.trim());
        if (v !== 0) throw new SdpParseError(`unsupported SDP version: ${value}`, i + 1);
        session.version = v;
        seenVersion = true;
        break;
      }
      case "o": {
        const parts = value.trim().split(/\s+/);
        if (parts.length !== 6) throw new SdpParseError(`invalid o= line: ${line}`, i + 1);
        session.origin = {
          username: parts[0], sessionId: parts[1], sessionVersion: parts[2],
          netType: parts[3], addrType: parts[4], address: parts[5],
        };
        seenOrigin = true;
        break;
      }
      case "s":
        session.sessionName = value;
        seenName = true;
        break;
      case "i":
        session.info = value;
        break;
      case "u":
        session.uri = value;
        break;
      case "e":
        session.emails.push(value);
        break;
      case "p":
        session.phones.push(value);
        break;
      case "c":
        session.connection = parseConnection(value, i + 1);
        break;
      case "b": {
        const colon = value.indexOf(":");
        if (colon < 0) throw new SdpParseError(`invalid b= line: ${line}`, i + 1);
        session.bandwidth.push({ type: value.slice(0, colon), value: Number(value.slice(colon + 1)) });
        break;
      }
      case "t": {
        const parts = value.trim().split(/\s+/);
        if (parts.length !== 2) throw new SdpParseError(`invalid t= line: ${line}`, i + 1);
        session.timing = { start: Number(parts[0]), stop: Number(parts[1]) };
        seenTiming = true;
        break;
      }
      case "r":
        session.repeat.push(value);
        break;
      case "z":
        session.timezone = value;
        break;
      case "k":
        session.encryption = value;
        break;
      case "a":
        session.attributes.push(parseAttribute(value));
        break;
      default:
        throw new SdpParseError(`unknown SDP line type ${type}=`, i + 1);
    }
  }
  if (!seenVersion) throw new SdpParseError("SDP missing v=");
  if (!seenOrigin) throw new SdpParseError("SDP missing o=");
  if (!seenName) throw new SdpParseError("SDP missing s=");
  if (!seenTiming) throw new SdpParseError("SDP missing t=");
  return session;
}
export function buildSdpOffer({
  username = "-", sessionId = "1", sessionVersion = "1", address = "127.0.0.1",
  sessionName = "-", audioPort = 5004, videoPort = null,
  audioCodecs = [0, 8, 101], videoCodecs = [96], ptime = 20, direction = "sendrecv",
}) {
  const session = new SdpSession();
  const addrType = address.includes(":") ? "IP6" : "IP4";
  session.origin = {
    username, sessionId: String(sessionId), sessionVersion: String(sessionVersion),
    netType: "IN", addrType, address,
  };
  session.sessionName = sessionName;
  session.connection = { netType: "IN", addrType, address };
  session.timing = { start: 0, stop: 0 };
  const audio = new MediaDescription({
    type: "audio", port: audioPort, proto: "RTP/AVP",
    formats: audioCodecs.map(String),
  });
  for (const pt of audioCodecs) {
    if (pt === 101) {
      audio.addAttr("rtpmap", "101 telephone-event/8000");
      audio.addAttr("fmtp", "101 0-16");
    } else if (CODECS[pt]) {
      audio.addAttr("rtpmap", `${pt} ${CODECS[pt].name}/${CODECS[pt].clock}`);
    }
  }
  if (ptime) audio.addAttr("ptime", String(ptime));
  audio.setDirection(direction);
  session.addMedia(audio);
  if (videoPort !== null && videoPort !== undefined) {
    const video = new MediaDescription({
      type: "video", port: videoPort, proto: "RTP/AVP",
      formats: videoCodecs.map(String),
    });
    for (const pt of videoCodecs) {
      if (pt === 96) video.addAttr("rtpmap", "96 H264/90000");
      else if (CODECS[pt]) video.addAttr("rtpmap", `${pt} ${CODECS[pt].name}/${CODECS[pt].clock}`);
    }
    video.setDirection(direction);
    session.addMedia(video);
  }
  return session;
}
export function buildSdpAnswer(offer, {
  address = "127.0.0.1", audioPort = 5006, videoPort = null,
  supportedAudio = [0, 8, 101], supportedVideo = [96], ptime = 20,
  sessionId = "2", direction = null,
} = {}) {
  const parsed = typeof offer === "string" ? parseSdp(offer) : offer;
  const session = new SdpSession();
  const addrType = address.includes(":") ? "IP6" : "IP4";
  session.origin = {
    username: "-", sessionId: String(sessionId), sessionVersion: "1",
    netType: "IN", addrType, address,
  };
  session.sessionName = "-";
  session.connection = { netType: "IN", addrType, address };
  session.timing = { start: 0, stop: 0 };
  for (const offered of parsed.media) {
    const supported = offered.type === "audio" ? supportedAudio : supportedVideo;
    const chosen = offered.formats.filter((f) => supported.includes(Number(f)));
    let port = 0;
    if (offered.type === "audio") port = chosen.length ? audioPort : 0;
    else if (offered.type === "video") {
      port = chosen.length && videoPort !== null ? videoPort : 0;
    }
    const media = new MediaDescription({
      type: offered.type, port, proto: offered.proto,
      formats: chosen.length ? chosen : offered.formats.slice(0, 1),
    });
    if (port !== 0) {
      for (const ptStr of chosen) {
        const pt = Number(ptStr);
        const mapped = offered.rtpmap.get(ptStr);
        if (mapped) {
          media.addAttr("rtpmap", `${pt} ${mapped.name}/${mapped.clock}${mapped.channels > 1 ? "/" + mapped.channels : ""}`);
          const fmtp = offered.fmtp.get(ptStr);
          if (fmtp) media.addAttr("fmtp", `${pt} ${fmtp}`);
        } else if (CODECS[pt]) {
          media.addAttr("rtpmap", `${pt} ${CODECS[pt].name}/${CODECS[pt].clock}`);
        }
      }
      if (ptime && offered.type === "audio") media.addAttr("ptime", String(ptime));
      const dir = direction || mirrorDirection(offered.direction);
      media.setDirection(dir);
    }
    session.addMedia(media);
  }
  return session;
}
export function mirrorDirection(dir) {
  if (dir === "sendonly") return "recvonly";
  if (dir === "recvonly") return "sendonly";
  if (dir === "inactive") return "inactive";
  return "sendrecv";
}
export function negotiateCodecs(offer, supported) {
  const parsed = typeof offer === "string" ? parseSdp(offer) : offer;
  const audio = parsed.audio;
  if (!audio) return [];
  return audio.formats
    .filter((f) => supported.includes(Number(f)))
    .map((f) => audio.codecFor(f));
}
export function commonCodec(offerSdp, answerSdp) {
  const offer = typeof offerSdp === "string" ? parseSdp(offerSdp) : offerSdp;
  const answer = typeof answerSdp === "string" ? parseSdp(answerSdp) : answerSdp;
  if (!offer.audio || !answer.audio) return null;
  for (const fmt of answer.audio.formats) {
    if (offer.audio.formats.includes(fmt)) return answer.audio.codecFor(fmt);
  }
  return null;
}
