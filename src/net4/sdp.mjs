import { assert, fail, fingerprintSha256 } from "./util.mjs";
export const SDP_DIRECTIONS = ["sendrecv", "sendonly", "recvonly", "inactive"];
export function splitSdpLines(text) {
  assert(typeof text === "string" && text.length > 0, "BAD_SDP", "sdp must be non-empty string");
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter((l) => l.length > 0);
}
function parseAttribute(value) {
  const colon = value.indexOf(":");
  if (colon < 0) return { name: value.trim(), value: null, raw: value };
  return { name: value.slice(0, colon).trim(), value: value.slice(colon + 1), raw: value };
}
function parseOrigin(value) {
  const parts = value.trim().split(/\s+/);
  assert(parts.length === 6, "BAD_SDP", "o= needs 6 fields", { value });
  return { username: parts[0], sessionId: parts[1], sessionVersion: Number(parts[2]), netType: parts[3], addrType: parts[4], address: parts[5] };
}
function parseConnection(value) {
  const parts = value.trim().split(/\s+/);
  assert(parts.length >= 3, "BAD_SDP", "c= needs 3 fields");
  return { netType: parts[0], addrType: parts[1], address: parts[2] };
}
function parseMediaLine(value) {
  const parts = value.trim().split(/\s+/);
  assert(parts.length >= 4, "BAD_SDP", "m= needs at least 4 fields", { value });
  return { kind: parts[0], port: Number(parts[1]), protocol: parts[2], formats: parts.slice(3) };
}
export function parseRtpMap(value) {
  const match = /^(\d+)\s+([^/]+)\/(\d+)(?:\/(\d+))?$/.exec(value.trim());
  assert(match, "BAD_SDP", "bad rtpmap", { value });
  return { payloadType: Number(match[1]), codec: match[2], clockRate: Number(match[3]), channels: match[4] ? Number(match[4]) : 1 };
}
export function parseFmtp(value) {
  const space = value.indexOf(" ");
  assert(space > 0, "BAD_SDP", "bad fmtp", { value });
  const payloadType = Number(value.slice(0, space));
  const params = {};
  for (const piece of value.slice(space + 1).split(";")) {
    const trimmed = piece.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) params[trimmed] = true;
    else params[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return { payloadType, params };
}
export function parseCandidateAttribute(value) {
  const text = value.startsWith("candidate:") ? value.slice(10) : value;
  const parts = text.trim().split(/\s+/);
  assert(parts.length >= 8, "BAD_CANDIDATE", "candidate needs at least 8 fields", { value });
  const candidate = {
    foundation: parts[0],
    component: Number(parts[1]),
    protocol: parts[2].toLowerCase(),
    priority: Number(parts[3]),
    address: parts[4],
    port: Number(parts[5]),
    type: null,
    relatedAddress: null,
    relatedPort: null,
    extensions: {},
  };
  assert(parts[6] === "typ", "BAD_CANDIDATE", "candidate missing typ");
  candidate.type = parts[7].toLowerCase();
  for (let i = 8; i + 1 < parts.length; i += 2) {
    const key = parts[i];
    const val = parts[i + 1];
    if (key === "raddr") candidate.relatedAddress = val;
    else if (key === "rport") candidate.relatedPort = Number(val);
    else candidate.extensions[key] = val;
  }
  assert(["host", "srflx", "prflx", "relay"].includes(candidate.type), "BAD_CANDIDATE", "unknown candidate type");
  assert(["udp", "tcp"].includes(candidate.protocol), "BAD_CANDIDATE", "unknown candidate protocol");
  assert(candidate.port >= 0 && candidate.port <= 65535, "BAD_CANDIDATE", "candidate port out of range");
  assert(candidate.priority >= 0 && candidate.priority <= 4294967295, "BAD_CANDIDATE", "candidate priority out of range");
  return candidate;
}
export function formatCandidateAttribute(c) {
  let out = `candidate:${c.foundation} ${c.component} ${c.protocol} ${c.priority} ${c.address} ${c.port} typ ${c.type}`;
  if (c.relatedAddress) out += ` raddr ${c.relatedAddress}`;
  if (c.relatedPort !== null && c.relatedPort !== undefined) out += ` rport ${c.relatedPort}`;
  for (const [k, v] of Object.entries(c.extensions || {})) out += ` ${k} ${v}`;
  return out;
}
function emptyMedia(mediaLine) {
  return {
    ...mediaLine,
    connection: null,
    bandwidth: [],
    attributes: [],
    mid: null,
    direction: "sendrecv",
    iceUfrag: null,
    icePwd: null,
    iceOptions: [],
    fingerprint: null,
    setup: null,
    rtcpMux: false,
    rtcpRsize: false,
    candidates: [],
    endOfCandidates: false,
    codecs: [],
    fmtp: {},
    rtcpFb: [],
    extmaps: [],
    ssrcs: [],
    ssrcGroups: [],
    msid: null,
    simulcast: null,
    rid: [],
    bundleOnly: false,
  };
}
function applyMediaAttribute(media, attr) {
  media.attributes.push(attr);
  switch (attr.name) {
    case "mid": media.mid = attr.value; break;
    case "sendrecv": case "sendonly": case "recvonly": case "inactive": media.direction = attr.name; break;
    case "ice-ufrag": media.iceUfrag = attr.value; break;
    case "ice-pwd": media.icePwd = attr.value; break;
    case "ice-options": media.iceOptions = attr.value.trim().split(/\s+/); break;
    case "fingerprint": {
      const space = attr.value.indexOf(" ");
      media.fingerprint = { algorithm: attr.value.slice(0, space).toLowerCase(), value: attr.value.slice(space + 1).trim() };
      break;
    }
    case "setup": media.setup = attr.value.trim(); break;
    case "rtcp-mux": media.rtcpMux = true; break;
    case "rtcp-rsize": media.rtcpRsize = true; break;
    case "candidate": media.candidates.push(parseCandidateAttribute(attr.value)); break;
    case "end-of-candidates": media.endOfCandidates = true; break;
    case "rtpmap": media.codecs.push(parseRtpMap(attr.value)); break;
    case "fmtp": { const f = parseFmtp(attr.value); media.fmtp[f.payloadType] = f.params; break; }
    case "rtcp-fb": {
      const parts = attr.value.trim().split(/\s+/);
      media.rtcpFb.push({ payloadType: parts[0], type: parts[1], subtype: parts.slice(2).join(" ") || null });
      break;
    }
    case "extmap": {
      const parts = attr.value.trim().split(/\s+/);
      const idPart = parts[0].split("/");
      media.extmaps.push({ id: Number(idPart[0]), direction: idPart[1] || null, uri: parts[1], attributes: parts.slice(2).join(" ") || null });
      break;
    }
    case "ssrc": {
      const space = attr.value.indexOf(" ");
      const ssrc = Number(attr.value.slice(0, space));
      const rest = attr.value.slice(space + 1);
      const colon = rest.indexOf(":");
      media.ssrcs.push({ ssrc, attribute: colon < 0 ? rest : rest.slice(0, colon), value: colon < 0 ? null : rest.slice(colon + 1) });
      break;
    }
    case "ssrc-group": {
      const parts = attr.value.trim().split(/\s+/);
      media.ssrcGroups.push({ semantics: parts[0], ssrcs: parts.slice(1).map(Number) });
      break;
    }
    case "msid": media.msid = attr.value.trim().split(/\s+/); break;
    case "simulcast": media.simulcast = attr.value; break;
    case "rid": media.rid.push(attr.value); break;
    case "bundle-only": media.bundleOnly = true; break;
    default: break;
  }
}
export function parseSdp(text) {
  const lines = splitSdpLines(text);
  const session = {
    version: null, origin: null, name: null, timing: null, connection: null,
    attributes: [], groups: [], iceOptions: [], fingerprint: null, media: [], rawLines: lines,
  };
  let current = null;
  for (const line of lines) {
    assert(line.length >= 2 && line[1] === "=", "BAD_SDP", "sdp line must be x=value", { line });
    const type = line[0];
    const value = line.slice(2);
    if (type === "m") {
      current = emptyMedia(parseMediaLine(value));
      session.media.push(current);
      continue;
    }
    if (current) {
      if (type === "c") current.connection = parseConnection(value);
      else if (type === "b") {
        const colon = value.indexOf(":");
        current.bandwidth.push({ type: value.slice(0, colon), value: Number(value.slice(colon + 1)) });
      } else if (type === "a") applyMediaAttribute(current, parseAttribute(value));
      else current.attributes.push({ name: `line:${type}`, value, raw: value });
      continue;
    }
    if (type === "v") session.version = Number(value);
    else if (type === "o") session.origin = parseOrigin(value);
    else if (type === "s") session.name = value;
    else if (type === "t") {
      const parts = value.trim().split(/\s+/).map(Number);
      session.timing = { start: parts[0], stop: parts[1] };
    } else if (type === "c") session.connection = parseConnection(value);
    else if (type === "a") {
      const attr = parseAttribute(value);
      session.attributes.push(attr);
      if (attr.name === "group") {
        const parts = attr.value.trim().split(/\s+/);
        session.groups.push({ semantics: parts[0], mids: parts.slice(1) });
      }
      if (attr.name === "ice-options") session.iceOptions = attr.value.trim().split(/\s+/);
      if (attr.name === "fingerprint") {
        const space = attr.value.indexOf(" ");
        session.fingerprint = { algorithm: attr.value.slice(0, space).toLowerCase(), value: attr.value.slice(space + 1).trim() };
      }
    }
  }
  assert(session.version === 0, "BAD_SDP", "sdp version must be 0");
  assert(session.origin, "BAD_SDP", "sdp missing origin");
  assert(session.media.length > 0, "BAD_SDP", "sdp needs at least one m-line");
  for (const media of session.media) {
    if (!media.fingerprint && session.fingerprint) media.fingerprint = session.fingerprint;
    if (!media.connection && session.connection) media.connection = session.connection;
    media.codecs.sort((a, b) => media.formats.indexOf(String(a.payloadType)) - media.formats.indexOf(String(b.payloadType)));
  }
  return session;
}
export function validateSdpForWebRtc(session, { requireIce = true, requireFingerprint = true } = {}) {
  const errors = [];
  const bundle = session.groups.find((g) => g.semantics === "BUNDLE");
  if (!bundle) errors.push("missing BUNDLE group");
  const mids = new Set();
  for (const media of session.media) {
    if (media.mid === null) errors.push(`media ${media.kind} missing mid`);
    else if (mids.has(media.mid)) errors.push(`duplicate mid ${media.mid}`);
    else mids.add(media.mid);
    if (!/UDP\/TLS\/RTP\/SAVPF|UDP\/DTLS\/SCTP|TCP\/DTLS\/SCTP/.test(media.protocol) && media.port !== 0) {
      errors.push(`media ${media.mid} protocol ${media.protocol} is not webrtc-like`);
    }
    if (requireIce && media.port !== 0 && (!media.iceUfrag || !media.icePwd)) errors.push(`media ${media.mid} missing ice credentials`);
    if (media.iceUfrag && media.iceUfrag.length < 4) errors.push(`media ${media.mid} ice-ufrag too short`);
    if (media.icePwd && media.icePwd.length < 22) errors.push(`media ${media.mid} ice-pwd too short`);
    if (requireFingerprint && media.port !== 0 && !media.fingerprint) errors.push(`media ${media.mid} missing fingerprint`);
    if (media.fingerprint && media.fingerprint.algorithm !== "sha-256") errors.push(`media ${media.mid} fingerprint not sha-256`);
    if ((media.kind === "audio" || media.kind === "video") && media.port !== 0 && !media.rtcpMux) errors.push(`media ${media.mid} missing rtcp-mux`);
    if (media.setup && !["actpass", "active", "passive", "holdconn"].includes(media.setup)) errors.push(`media ${media.mid} bad setup`);
  }
  if (bundle) {
    for (const mid of bundle.mids) if (!mids.has(mid)) errors.push(`bundle references unknown mid ${mid}`);
  }
  return { ok: errors.length === 0, errors };
}
export function invertDirection(direction) {
  if (direction === "sendonly") return "recvonly";
  if (direction === "recvonly") return "sendonly";
  return direction;
}
export function negotiateDirection(offerDirection, answererWantsSend = true, answererWantsRecv = true) {
  if (offerDirection === "inactive") return "inactive";
  if (offerDirection === "sendonly") return answererWantsRecv ? "recvonly" : "inactive";
  if (offerDirection === "recvonly") return answererWantsSend ? "sendonly" : "inactive";
  if (answererWantsSend && answererWantsRecv) return "sendrecv";
  if (answererWantsSend) return "sendonly";
  if (answererWantsRecv) return "recvonly";
  return "inactive";
}
export function intersectCodecs(offerMedia, supportedCodecs) {
  const supported = new Map(supportedCodecs.map((c) => [`${c.codec.toLowerCase()}/${c.clockRate}/${c.channels || 1}`, c]));
  const accepted = [];
  for (const codec of offerMedia.codecs) {
    const key = `${codec.codec.toLowerCase()}/${codec.clockRate}/${codec.channels || 1}`;
    if (supported.has(key)) accepted.push({ ...codec, local: supported.get(key) });
    if (codec.codec.toLowerCase() === "rtx") {
      const apt = offerMedia.fmtp[codec.payloadType]?.apt;
      if (apt && accepted.some((a) => String(a.payloadType) === String(apt)) && !accepted.includes(codec)) accepted.push(codec);
    }
  }
  return accepted;
}
export function defaultCodecs(kind) {
  if (kind === "audio") {
    return [
      { payloadType: 111, codec: "opus", clockRate: 48000, channels: 2, fmtp: { minptime: "10", useinbandfec: "1" }, rtcpFb: ["transport-cc"] },
      { payloadType: 126, codec: "telephone-event", clockRate: 8000, channels: 1, fmtp: {}, rtcpFb: [] },
    ];
  }
  if (kind === "video") {
    return [
      { payloadType: 96, codec: "VP8", clockRate: 90000, channels: 1, fmtp: {}, rtcpFb: ["goog-remb", "transport-cc", "ccm fir", "nack", "nack pli"] },
      { payloadType: 97, codec: "rtx", clockRate: 90000, channels: 1, fmtp: { apt: "96" }, rtcpFb: [] },
      { payloadType: 102, codec: "H264", clockRate: 90000, channels: 1, fmtp: { "packetization-mode": "1", "profile-level-id": "42001f", "level-asymmetry-allowed": "1" }, rtcpFb: ["goog-remb", "transport-cc", "ccm fir", "nack", "nack pli"] },
      { payloadType: 103, codec: "rtx", clockRate: 90000, channels: 1, fmtp: { apt: "102" }, rtcpFb: [] },
    ];
  }
  return [];
}
function codecLines(codec) {
  const lines = [];
  const channels = codec.channels && codec.channels !== 1 ? `/${codec.channels}` : "";
  lines.push(`a=rtpmap:${codec.payloadType} ${codec.codec}/${codec.clockRate}${channels}`);
  for (const fb of codec.rtcpFb || []) lines.push(`a=rtcp-fb:${codec.payloadType} ${fb}`);
  const fmtpEntries = Object.entries(codec.fmtp || {});
  if (fmtpEntries.length) lines.push(`a=fmtp:${codec.payloadType} ${fmtpEntries.map(([k, v]) => `${k}=${v}`).join(";")}`);
  return lines;
}
export function generateSdp(options) {
  const {
    sessionId = "1", sessionVersion = 2, originAddress = "127.0.0.1", iceUfrag, icePwd,
    fingerprint, setup = "actpass", media = [], candidates = [], endOfCandidates = false, msidSemantic = true,
  } = options;
  assert(iceUfrag && iceUfrag.length >= 4, "BAD_SDP", "iceUfrag too short");
  assert(icePwd && icePwd.length >= 22, "BAD_SDP", "icePwd too short");
  assert(fingerprint, "BAD_SDP", "fingerprint required");
  assert(media.length > 0, "BAD_SDP", "at least one media section required");
  const fpText = typeof fingerprint === "string" ? fingerprint : fingerprintSha256(fingerprint);
  const lines = [];
  lines.push("v=0");
  lines.push(`o=- ${sessionId} ${sessionVersion} IN IP4 ${originAddress}`);
  lines.push("s=-");
  lines.push("t=0 0");
  lines.push(`a=group:BUNDLE ${media.map((m, i) => m.mid ?? String(i)).join(" ")}`);
  if (msidSemantic) lines.push("a=msid-semantic: WMS *");
  media.forEach((section, index) => {
    const mid = section.mid ?? String(index);
    const kind = section.kind;
    const codecs = section.codecs || defaultCodecs(kind);
    const isData = kind === "application";
    const protocol = section.protocol || (isData ? "UDP/DTLS/SCTP" : "UDP/TLS/RTP/SAVPF");
    const formats = isData ? ["webrtc-datachannel"] : codecs.map((c) => String(c.payloadType));
    lines.push(`m=${kind} ${section.port ?? 9} ${protocol} ${formats.join(" ")}`);
    lines.push("c=IN IP4 0.0.0.0");
    if (section.bandwidthKbps) lines.push(`b=AS:${section.bandwidthKbps}`);
    lines.push(`a=ice-ufrag:${section.iceUfrag || iceUfrag}`);
    lines.push(`a=ice-pwd:${section.icePwd || icePwd}`);
    lines.push("a=ice-options:trickle");
    lines.push(`a=fingerprint:sha-256 ${fpText}`);
    lines.push(`a=setup:${section.setup || setup}`);
    lines.push(`a=mid:${mid}`);
    if (!isData) {
      lines.push("a=rtcp-mux");
      lines.push("a=rtcp-rsize");
    }
    lines.push(`a=${section.direction || "sendrecv"}`);
    if (section.msid) lines.push(`a=msid:${section.msid[0]} ${section.msid[1]}`);
    for (const ext of section.extmaps || defaultExtmaps(kind)) {
      lines.push(`a=extmap:${ext.id} ${ext.uri}`);
    }
    if (isData) lines.push(`a=sctp-port:${section.sctpPort || 5000}`);
    if (isData && section.maxMessageSize) lines.push(`a=max-message-size:${section.maxMessageSize}`);
    for (const codec of codecs) lines.push(...codecLines(codec));
    for (const ssrc of section.ssrcs || []) {
      lines.push(`a=ssrc:${ssrc.ssrc} cname:${ssrc.cname || "net4"}`);
      if (ssrc.msid) lines.push(`a=ssrc:${ssrc.ssrc} msid:${ssrc.msid[0]} ${ssrc.msid[1]}`);
    }
    for (const group of section.ssrcGroups || []) lines.push(`a=ssrc-group:${group.semantics} ${group.ssrcs.join(" ")}`);
    const sectionCandidates = section.candidates || (index === 0 ? candidates : []);
    for (const candidate of sectionCandidates) lines.push(`a=${formatCandidateAttribute(candidate)}`);
    if (section.endOfCandidates || (index === 0 && endOfCandidates)) lines.push("a=end-of-candidates");
  });
  return lines.join("\r\n") + "\r\n";
}
export function defaultExtmaps(kind) {
  if (kind === "application") return [];
  return [
    { id: 1, uri: "urn:ietf:params:rtp-hdrext:ssrc-audio-level" },
    { id: 2, uri: "http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time" },
    { id: 3, uri: "urn:ietf:params:rtp-hdrext:transport-wide-cc-02" },
    { id: 4, uri: "urn:ietf:params:rtp-hdrext:sdes:mid" },
  ];
}
export function createOffer(options) {
  return generateSdp({ ...options, setup: options.setup || "actpass" });
}
export function createAnswer(offerText, options) {
  const offer = parseSdp(offerText);
  const validation = validateSdpForWebRtc(offer);
  assert(validation.ok, "BAD_OFFER", "offer failed validation", { errors: validation.errors });
  const answerMedia = [];
  for (const offerMedia of offer.media) {
    const localSection = (options.media || []).find((m) => String(m.mid ?? "") === String(offerMedia.mid)) || {};
    if (offerMedia.port === 0 || localSection.rejected) {
      answerMedia.push({ kind: offerMedia.kind, mid: offerMedia.mid, port: 0, codecs: offerMedia.codecs.slice(0, 1), direction: "inactive" });
      continue;
    }
    if (offerMedia.kind === "application") {
      answerMedia.push({ kind: "application", mid: offerMedia.mid, direction: "sendrecv", sctpPort: localSection.sctpPort || 5000, maxMessageSize: localSection.maxMessageSize || 262144 });
      continue;
    }
    const supported = localSection.codecs || defaultCodecs(offerMedia.kind);
    const accepted = intersectCodecs(offerMedia, supported);
    assert(accepted.length > 0, "NO_COMMON_CODEC", `no common codec for mid ${offerMedia.mid}`);
    const codecs = accepted.map((codec) => ({
      payloadType: codec.payloadType,
      codec: codec.codec,
      clockRate: codec.clockRate,
      channels: codec.channels,
      fmtp: offerMedia.fmtp[codec.payloadType] || codec.local?.fmtp || {},
      rtcpFb: offerMedia.rtcpFb.filter((fb) => String(fb.payloadType) === String(codec.payloadType)).map((fb) => fb.subtype ? `${fb.type} ${fb.subtype}` : fb.type),
    }));
    const direction = negotiateDirection(offerMedia.direction, localSection.wantsSend !== false, localSection.wantsRecv !== false);
    answerMedia.push({ kind: offerMedia.kind, mid: offerMedia.mid, codecs, direction, ssrcs: localSection.ssrcs || [], msid: localSection.msid });
  }
  const offerSetup = offer.media[0]?.setup || "actpass";
  const setup = options.setup || (offerSetup === "active" ? "passive" : "active");
  assert(!(offerSetup === "active" && setup === "active"), "BAD_SETUP", "both peers cannot be dtls active");
  assert(!(offerSetup === "passive" && setup === "passive"), "BAD_SETUP", "both peers cannot be dtls passive");
  return generateSdp({ ...options, media: answerMedia, setup, sessionVersion: options.sessionVersion || 2 });
}
export function extractIceCredentials(session) {
  const media = session.media.find((m) => m.iceUfrag && m.icePwd);
  assert(media, "BAD_SDP", "no ice credentials in sdp");
  return { ufrag: media.iceUfrag, pwd: media.icePwd };
}
export function extractFingerprint(session) {
  const media = session.media.find((m) => m.fingerprint);
  assert(media, "BAD_SDP", "no fingerprint in sdp");
  return media.fingerprint;
}
export function mungeSdp(text, mutator) {
  const session = parseSdp(text);
  mutator(session);
  return session;
}
export function stripCandidates(text) {
  return splitSdpLines(text).filter((l) => !l.startsWith("a=candidate:") && l !== "a=end-of-candidates").join("\r\n") + "\r\n";
}
export function addCandidateToSdp(text, candidate, mid = "0") {
  const lines = splitSdpLines(text);
  let inTarget = false;
  let inserted = false;
  const out = [];
  for (const line of lines) {
    if (line.startsWith("m=")) inTarget = false;
    if (line === `a=mid:${mid}`) inTarget = true;
    out.push(line);
    if (inTarget && line === `a=mid:${mid}` && !inserted) {
      out.push(`a=${formatCandidateAttribute(candidate)}`);
      inserted = true;
    }
  }
  assert(inserted, "BAD_SDP", "mid not found for candidate", { mid });
  return out.join("\r\n") + "\r\n";
}
export { fail as sdpFail };
