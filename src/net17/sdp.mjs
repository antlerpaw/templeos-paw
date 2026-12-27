import { parseColonHex, colonHex } from './bytes.mjs';

export const CODEC_CATALOG = Object.freeze({
  opus: { name: 'opus', kind: 'audio', clockRate: 48000, channels: 2, defaultPt: 111, fmtp: 'minptime=10;useinbandfec=1', rtcpFb: ['transport-cc'] },
  PCMU: { name: 'PCMU', kind: 'audio', clockRate: 8000, channels: 1, defaultPt: 0, fmtp: '', rtcpFb: [] },
  PCMA: { name: 'PCMA', kind: 'audio', clockRate: 8000, channels: 1, defaultPt: 8, fmtp: '', rtcpFb: [] },
  'telephone-event': { name: 'telephone-event', kind: 'audio', clockRate: 48000, channels: 1, defaultPt: 126, fmtp: '', rtcpFb: [] },
  VP8: { name: 'VP8', kind: 'video', clockRate: 90000, channels: 1, defaultPt: 96, fmtp: '', rtcpFb: ['goog-remb', 'transport-cc', 'ccm fir', 'nack', 'nack pli'] },
  VP9: { name: 'VP9', kind: 'video', clockRate: 90000, channels: 1, defaultPt: 98, fmtp: 'profile-id=0', rtcpFb: ['goog-remb', 'transport-cc', 'ccm fir', 'nack', 'nack pli'] },
  H264: { name: 'H264', kind: 'video', clockRate: 90000, channels: 1, defaultPt: 102, fmtp: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f', rtcpFb: ['goog-remb', 'transport-cc', 'ccm fir', 'nack', 'nack pli'] },
  AV1: { name: 'AV1', kind: 'video', clockRate: 90000, channels: 1, defaultPt: 104, fmtp: 'level-idx=5;profile=0;tier=0', rtcpFb: ['goog-remb', 'transport-cc', 'ccm fir', 'nack', 'nack pli'] },
  rtx: { name: 'rtx', kind: 'video', clockRate: 90000, channels: 1, defaultPt: 97, fmtp: '', rtcpFb: [] },
  red: { name: 'red', kind: 'video', clockRate: 90000, channels: 1, defaultPt: 116, fmtp: '', rtcpFb: [] },
  ulpfec: { name: 'ulpfec', kind: 'video', clockRate: 90000, channels: 1, defaultPt: 117, fmtp: '', rtcpFb: [] },
});

export const DEFAULT_EXTENSIONS = Object.freeze([
  { id: 1, uri: 'urn:ietf:params:rtp-hdrext:sdes:mid' },
  { id: 2, uri: 'urn:ietf:params:rtp-hdrext:sdes:rtp-stream-id' },
  { id: 3, uri: 'urn:ietf:params:rtp-hdrext:sdes:repaired-rtp-stream-id' },
  { id: 4, uri: 'http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time' },
  { id: 5, uri: 'http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01' },
  { id: 6, uri: 'urn:ietf:params:rtp-hdrext:ssrc-audio-level' },
  { id: 7, uri: 'urn:3gpp:video-orientation' },
  { id: 8, uri: 'http://www.webrtc.org/experiments/rtp-hdrext/playout-delay' },
  { id: 9, uri: 'urn:ietf:params:rtp-hdrext:toffset' },
  { id: 10, uri: 'http://www.webrtc.org/experiments/rtp-hdrext/video-content-type' },
]);

export function codecFromCatalog(name, payloadType) {
  const entry = CODEC_CATALOG[name] || CODEC_CATALOG[String(name).toUpperCase()];
  if (!entry) throw new RangeError(`unknown codec: ${name}`);
  return {
    payloadType: payloadType ?? entry.defaultPt,
    name: entry.name,
    kind: entry.kind,
    clockRate: entry.clockRate,
    channels: entry.channels,
    fmtp: entry.fmtp,
    rtcpFb: [...entry.rtcpFb],
  };
}

export function defaultCodecsFor(kind) {
  if (kind === 'audio') return [codecFromCatalog('opus'), codecFromCatalog('PCMU'), codecFromCatalog('telephone-event')];
  if (kind === 'video') {
    const rtx = codecFromCatalog('rtx');
    rtx.fmtp = 'apt=96';
    return [codecFromCatalog('VP8'), rtx, codecFromCatalog('VP9'), codecFromCatalog('H264'), codecFromCatalog('red'), codecFromCatalog('ulpfec')];
  }
  return [];
}

export function parseFmtp(text) {
  const params = {};
  if (!text) return params;
  for (const piece of String(text).split(';')) {
    const trimmed = piece.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) params[trimmed] = true;
    else params[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return params;
}

export function formatFmtp(params) {
  if (typeof params === 'string') return params;
  return Object.entries(params)
    .map(([key, value]) => (value === true ? key : `${key}=${value}`))
    .join(';');
}

function splitAttribute(line) {
  const body = line.slice(2);
  const colon = body.indexOf(':');
  if (colon < 0) return { name: body.trim(), value: '' };
  return { name: body.slice(0, colon).trim(), value: body.slice(colon + 1).trim() };
}

export function getAttr(section, name) {
  const found = section.attributes.find((a) => a.name === name);
  return found ? found.value : null;
}

export function getAllAttr(section, name) {
  return section.attributes.filter((a) => a.name === name).map((a) => a.value);
}

export function hasAttr(section, name) {
  return section.attributes.some((a) => a.name === name);
}

export function parseSdp(text) {
  if (typeof text !== 'string' || text.trim().length === 0) throw new RangeError('empty SDP');
  const lines = text.split(/\r\n|\n/).filter((line) => line.length > 0);
  const session = {
    version: 0,
    origin: null,
    sessionName: '-',
    timing: '0 0',
    connection: null,
    bandwidth: [],
    attributes: [],
    media: [],
    rawLines: lines,
  };
  let current = null;
  for (const line of lines) {
    if (line.length < 2 || line[1] !== '=') throw new RangeError(`malformed SDP line: ${line}`);
    const type = line[0];
    const value = line.slice(2);
    if (type === 'm') {
      const parts = value.split(/\s+/);
      if (parts.length < 4) throw new RangeError(`malformed m= line: ${line}`);
      current = {
        type: parts[0],
        port: Number(parts[1]),
        proto: parts[2],
        formats: parts.slice(3),
        connection: null,
        bandwidth: [],
        attributes: [],
        codecs: [],
        candidates: [],
        mid: null,
        direction: 'sendrecv',
        setup: null,
        fingerprint: null,
        iceUfrag: null,
        icePwd: null,
        iceOptions: null,
        extmap: [],
        ssrcs: [],
        ssrcGroups: [],
        rid: [],
        simulcast: null,
        rtcpMux: false,
        rtcpRsize: false,
        endOfCandidates: false,
        sctpPort: null,
        maxMessageSize: null,
        msid: null,
        label: null,
      };
      session.media.push(current);
      continue;
    }
    const target = current || session;
    if (type === 'v') session.version = Number(value);
    else if (type === 'o') {
      const parts = value.split(/\s+/);
      session.origin = {
        username: parts[0] || '-',
        sessionId: parts[1] || '0',
        sessionVersion: Number(parts[2] || 0),
        netType: parts[3] || 'IN',
        addrType: parts[4] || 'IP4',
        address: parts[5] || '127.0.0.1',
      };
    } else if (type === 's') session.sessionName = value;
    else if (type === 't') session.timing = value;
    else if (type === 'c') target.connection = value;
    else if (type === 'b') target.bandwidth.push(value);
    else if (type === 'a') {
      const attr = splitAttribute(line);
      target.attributes.push(attr);
      if (current) interpretMediaAttribute(current, attr);
    }
  }
  for (const media of session.media) finalizeMediaCodecs(media);
  session.bundleMids = [];
  const group = getAttr(session, 'group');
  if (group) {
    const parts = group.split(/\s+/);
    if (parts[0] === 'BUNDLE') session.bundleMids = parts.slice(1);
  }
  session.msidSemantic = getAttr(session, 'msid-semantic');
  return session;
}

function interpretMediaAttribute(media, attr) {
  const { name, value } = attr;
  if (name === 'mid') media.mid = value;
  else if (['sendrecv', 'sendonly', 'recvonly', 'inactive'].includes(name)) media.direction = name;
  else if (name === 'setup') media.setup = value;
  else if (name === 'fingerprint') media.fingerprint = value;
  else if (name === 'ice-ufrag') media.iceUfrag = value;
  else if (name === 'ice-pwd') media.icePwd = value;
  else if (name === 'ice-options') media.iceOptions = value;
  else if (name === 'rtcp-mux') media.rtcpMux = true;
  else if (name === 'rtcp-rsize') media.rtcpRsize = true;
  else if (name === 'end-of-candidates') media.endOfCandidates = true;
  else if (name === 'candidate') media.candidates.push(value);
  else if (name === 'sctp-port') media.sctpPort = Number(value);
  else if (name === 'max-message-size') media.maxMessageSize = Number(value);
  else if (name === 'msid') media.msid = value;
  else if (name === 'label') media.label = value;
  else if (name === 'extmap') {
    const match = value.match(/^(\d+)(?:\/(sendonly|recvonly|sendrecv|inactive))?\s+(\S+)(?:\s+(.*))?$/);
    if (match) media.extmap.push({ id: Number(match[1]), direction: match[2] || 'sendrecv', uri: match[3], attributes: match[4] || '' });
  } else if (name === 'ssrc') {
    const match = value.match(/^(\d+)\s+([^:]+):(.*)$/);
    if (match) media.ssrcs.push({ ssrc: Number(match[1]) >>> 0, attribute: match[2], value: match[3] });
  } else if (name === 'ssrc-group') {
    const parts = value.split(/\s+/);
    media.ssrcGroups.push({ semantics: parts[0], ssrcs: parts.slice(1).map((s) => Number(s) >>> 0) });
  } else if (name === 'rid') {
    const parts = value.split(/\s+/);
    const restrictions = {};
    if (parts[2]) {
      for (const piece of parts[2].split(';')) {
        const eq = piece.indexOf('=');
        if (eq > 0) restrictions[piece.slice(0, eq)] = piece.slice(eq + 1);
      }
    }
    media.rid.push({ id: parts[0], direction: parts[1], restrictions });
  } else if (name === 'simulcast') {
    media.simulcast = parseSimulcast(value);
  }
}

export function parseSimulcast(value) {
  const result = { send: [], recv: [] };
  const tokens = String(value).split(/\s+/);
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const direction = tokens[i];
    const layers = tokens[i + 1].split(';').map((alternative) =>
      alternative.split(',').map((rid) => ({
        rid: rid.replace(/^~/, ''),
        paused: rid.startsWith('~'),
      })),
    );
    if (direction === 'send' || direction === 'recv') result[direction] = layers;
  }
  return result;
}

export function formatSimulcast(simulcast) {
  const parts = [];
  for (const direction of ['send', 'recv']) {
    const layers = simulcast[direction];
    if (!layers || layers.length === 0) continue;
    const text = layers
      .map((alternative) => alternative.map((l) => (l.paused ? '~' : '') + l.rid).join(','))
      .join(';');
    parts.push(direction, text);
  }
  return parts.join(' ');
}

function finalizeMediaCodecs(media) {
  const byPt = new Map();
  for (const format of media.formats) {
    const pt = Number(format);
    if (Number.isInteger(pt)) byPt.set(pt, { payloadType: pt, name: '', clockRate: 0, channels: 1, fmtp: '', rtcpFb: [] });
  }
  for (const attr of media.attributes) {
    if (attr.name === 'rtpmap') {
      const match = attr.value.match(/^(\d+)\s+([^/\s]+)\/(\d+)(?:\/(\d+))?$/);
      if (match) {
        const codec = byPt.get(Number(match[1])) || { payloadType: Number(match[1]), rtcpFb: [] };
        codec.name = match[2];
        codec.clockRate = Number(match[3]);
        codec.channels = match[4] ? Number(match[4]) : 1;
        codec.fmtp = codec.fmtp || '';
        byPt.set(codec.payloadType, codec);
      }
    } else if (attr.name === 'fmtp') {
      const match = attr.value.match(/^(\d+)\s+(.*)$/);
      if (match && byPt.has(Number(match[1]))) byPt.get(Number(match[1])).fmtp = match[2];
    } else if (attr.name === 'rtcp-fb') {
      const match = attr.value.match(/^(\d+|\*)\s+(.*)$/);
      if (match) {
        if (match[1] === '*') for (const codec of byPt.values()) codec.rtcpFb.push(match[2]);
        else if (byPt.has(Number(match[1]))) byPt.get(Number(match[1])).rtcpFb.push(match[2]);
      }
    }
  }
  media.codecs = media.formats.map((f) => byPt.get(Number(f))).filter(Boolean);
  for (const codec of media.codecs) {
    if (!codec.name) {
      const known = Object.values(CODEC_CATALOG).find((c) => c.defaultPt === codec.payloadType);
      if (known) {
        codec.name = known.name;
        codec.clockRate = known.clockRate;
        codec.channels = known.channels;
      }
    }
  }
}

export function generateSdp(session) {
  const lines = [];
  lines.push(`v=${session.version ?? 0}`);
  const origin = session.origin || { username: '-', sessionId: '0', sessionVersion: 0, netType: 'IN', addrType: 'IP4', address: '127.0.0.1' };
  lines.push(`o=${origin.username} ${origin.sessionId} ${origin.sessionVersion} ${origin.netType} ${origin.addrType} ${origin.address}`);
  lines.push(`s=${session.sessionName || '-'}`);
  lines.push(`t=${session.timing || '0 0'}`);
  if (session.bundleMids && session.bundleMids.length) lines.push(`a=group:BUNDLE ${session.bundleMids.join(' ')}`);
  lines.push('a=extmap-allow-mixed');
  if (session.msidSemantic) lines.push(`a=msid-semantic: ${session.msidSemantic}`);
  for (const attr of session.attributes || []) {
    if (attr.name === 'group' || attr.name === 'msid-semantic' || attr.name === 'extmap-allow-mixed') continue;
    lines.push(attr.value ? `a=${attr.name}:${attr.value}` : `a=${attr.name}`);
  }
  for (const media of session.media) lines.push(...generateMediaLines(media));
  return lines.join('\r\n') + '\r\n';
}

function generateMediaLines(media) {
  const lines = [];
  const formats = media.formats && media.formats.length ? media.formats : media.codecs.map((c) => String(c.payloadType));
  lines.push(`m=${media.type} ${media.port ?? 9} ${media.proto} ${formats.join(' ')}`);
  lines.push(`c=${media.connection || 'IN IP4 0.0.0.0'}`);
  for (const bw of media.bandwidth || []) lines.push(`b=${bw}`);
  if (media.iceUfrag) lines.push(`a=ice-ufrag:${media.iceUfrag}`);
  if (media.icePwd) lines.push(`a=ice-pwd:${media.icePwd}`);
  lines.push(`a=ice-options:${media.iceOptions || 'trickle'}`);
  if (media.fingerprint) lines.push(`a=fingerprint:${media.fingerprint}`);
  if (media.setup) lines.push(`a=setup:${media.setup}`);
  if (media.mid !== null && media.mid !== undefined) lines.push(`a=mid:${media.mid}`);
  if (media.type !== 'application') {
    for (const ext of media.extmap || []) lines.push(`a=extmap:${ext.id} ${ext.uri}`);
    lines.push(`a=${media.direction || 'sendrecv'}`);
    if (media.msid) lines.push(`a=msid:${media.msid}`);
    if (media.rtcpMux !== false) lines.push('a=rtcp-mux');
    if (media.rtcpRsize) lines.push('a=rtcp-rsize');
    for (const codec of media.codecs || []) {
      const channels = codec.channels && codec.channels !== 1 ? `/${codec.channels}` : '';
      lines.push(`a=rtpmap:${codec.payloadType} ${codec.name}/${codec.clockRate}${channels}`);
      for (const fb of codec.rtcpFb || []) lines.push(`a=rtcp-fb:${codec.payloadType} ${fb}`);
      if (codec.fmtp) lines.push(`a=fmtp:${codec.payloadType} ${codec.fmtp}`);
    }
    for (const rid of media.rid || []) {
      const restrictions = Object.entries(rid.restrictions || {}).map(([k, v]) => `${k}=${v}`).join(';');
      lines.push(`a=rid:${rid.id} ${rid.direction}${restrictions ? ' ' + restrictions : ''}`);
    }
    if (media.simulcast) lines.push(`a=simulcast:${formatSimulcast(media.simulcast)}`);
    for (const group of media.ssrcGroups || []) lines.push(`a=ssrc-group:${group.semantics} ${group.ssrcs.join(' ')}`);
    for (const ssrc of media.ssrcs || []) lines.push(`a=ssrc:${ssrc.ssrc} ${ssrc.attribute}:${ssrc.value}`);
  } else {
    if (media.sctpPort) lines.push(`a=sctp-port:${media.sctpPort}`);
    if (media.maxMessageSize) lines.push(`a=max-message-size:${media.maxMessageSize}`);
  }
  for (const candidate of media.candidates || []) lines.push(`a=candidate:${candidate}`);
  if (media.endOfCandidates) lines.push('a=end-of-candidates');
  return lines;
}

export function fingerprintString(algorithm, digestBytes) {
  return `${algorithm} ${colonHex(digestBytes)}`;
}

export function parseFingerprint(text) {
  const match = String(text).trim().match(/^(\S+)\s+([0-9a-fA-F:]+)$/);
  if (!match) throw new RangeError(`bad fingerprint: ${text}`);
  return { algorithm: match[1].toLowerCase(), digest: parseColonHex(match[2]) };
}

export function reverseDirection(direction) {
  if (direction === 'sendonly') return 'recvonly';
  if (direction === 'recvonly') return 'sendonly';
  return direction;
}

export function intersectDirection(offered, local) {
  const canSendOffered = offered === 'sendrecv' || offered === 'sendonly';
  const canRecvOffered = offered === 'sendrecv' || offered === 'recvonly';
  const wantSend = local === 'sendrecv' || local === 'sendonly';
  const wantRecv = local === 'sendrecv' || local === 'recvonly';
  const send = canRecvOffered && wantSend;
  const recv = canSendOffered && wantRecv;
  if (send && recv) return 'sendrecv';
  if (send) return 'sendonly';
  if (recv) return 'recvonly';
  return 'inactive';
}

export function codecsCompatible(a, b) {
  if (a.name.toLowerCase() !== b.name.toLowerCase()) return false;
  if (a.clockRate !== b.clockRate) return false;
  if (a.name.toLowerCase() === 'h264') {
    const fa = parseFmtp(a.fmtp);
    const fb = parseFmtp(b.fmtp);
    if ((fa['packetization-mode'] || '0') !== (fb['packetization-mode'] || '0')) return false;
    const profileA = String(fa['profile-level-id'] || '42001f').slice(0, 4);
    const profileB = String(fb['profile-level-id'] || '42001f').slice(0, 4);
    if (profileA !== profileB) return false;
  }
  if (a.name.toLowerCase() === 'vp9') {
    const fa = parseFmtp(a.fmtp);
    const fb = parseFmtp(b.fmtp);
    if ((fa['profile-id'] || '0') !== (fb['profile-id'] || '0')) return false;
  }
  return true;
}

export function negotiateCodecs(offeredCodecs, localCodecs) {
  const accepted = [];
  const usedLocal = new Set();
  for (const offered of offeredCodecs) {
    if (offered.name.toLowerCase() === 'rtx') {
      const apt = parseFmtp(offered.fmtp).apt;
      const primary = accepted.find((c) => String(c.payloadType) === String(apt));
      if (primary) accepted.push({ ...offered, rtcpFb: [...(offered.rtcpFb || [])] });
      continue;
    }
    const local = localCodecs.find((c) => !usedLocal.has(c.name) && codecsCompatible(offered, c));
    if (!local) continue;
    usedLocal.add(local.name);
    const fbIntersection = (offered.rtcpFb || []).filter((fb) => (local.rtcpFb || []).includes(fb));
    accepted.push({
      payloadType: offered.payloadType,
      name: offered.name,
      kind: local.kind || offered.kind,
      clockRate: offered.clockRate,
      channels: offered.channels,
      fmtp: offered.name.toLowerCase() === 'opus' ? local.fmtp || offered.fmtp : offered.fmtp,
      rtcpFb: fbIntersection,
    });
  }
  return accepted;
}

export function negotiateExtensions(offered, local) {
  const localUris = new Set(local.map((e) => e.uri));
  return offered.filter((e) => localUris.has(e.uri)).map((e) => ({ ...e }));
}

export function buildMediaSection(options) {
  const media = {
    type: options.type,
    port: options.port ?? 9,
    proto: options.type === 'application' ? 'UDP/DTLS/SCTP' : 'UDP/TLS/RTP/SAVPF',
    formats: [],
    connection: 'IN IP4 0.0.0.0',
    bandwidth: options.bandwidthKbps ? [`AS:${options.bandwidthKbps}`] : [],
    attributes: [],
    codecs: options.codecs || [],
    candidates: options.candidates || [],
    mid: options.mid,
    direction: options.direction || 'sendrecv',
    setup: options.setup || 'actpass',
    fingerprint: options.fingerprint,
    iceUfrag: options.iceUfrag,
    icePwd: options.icePwd,
    iceOptions: 'trickle',
    extmap: options.extmap || (options.type === 'application' ? [] : DEFAULT_EXTENSIONS.map((e) => ({ ...e }))),
    ssrcs: options.ssrcs || [],
    ssrcGroups: options.ssrcGroups || [],
    rid: options.rid || [],
    simulcast: options.simulcast || null,
    rtcpMux: true,
    rtcpRsize: true,
    endOfCandidates: false,
    sctpPort: options.type === 'application' ? options.sctpPort || 5000 : null,
    maxMessageSize: options.type === 'application' ? options.maxMessageSize || 262144 : null,
    msid: options.msid || null,
  };
  media.formats = media.type === 'application' ? ['webrtc-datachannel'] : media.codecs.map((c) => String(c.payloadType));
  return media;
}

export function buildOfferSdp(options) {
  const session = {
    version: 0,
    origin: {
      username: '-',
      sessionId: String(options.sessionId),
      sessionVersion: options.sessionVersion ?? 0,
      netType: 'IN',
      addrType: 'IP4',
      address: '127.0.0.1',
    },
    sessionName: '-',
    timing: '0 0',
    attributes: [],
    bundleMids: options.media.map((m) => String(m.mid)),
    msidSemantic: `WMS ${options.streamId || '*'}`,
    media: options.media,
  };
  return generateSdp(session);
}

export function buildAnswerSdp(offerText, options) {
  const offer = parseSdp(offerText);
  const localByMid = new Map(options.media.map((m) => [String(m.mid), m]));
  const answerMedia = [];
  for (const offered of offer.media) {
    const local = localByMid.get(String(offered.mid));
    if (!local) {
      answerMedia.push({
        ...offered,
        port: 0,
        candidates: [],
        iceUfrag: options.iceUfrag,
        icePwd: options.icePwd,
        fingerprint: options.fingerprint,
        setup: 'passive',
        direction: 'inactive',
      });
      continue;
    }
    const isApplication = offered.type === 'application';
    const codecs = isApplication ? [] : negotiateCodecs(offered.codecs, local.codecs || []);
    const rejected = !isApplication && codecs.length === 0;
    const setup = offered.setup === 'actpass' ? (options.dtlsRole === 'client' ? 'active' : 'passive') : offered.setup === 'active' ? 'passive' : 'active';
    answerMedia.push({
      ...local,
      type: offered.type,
      port: rejected ? 0 : 9,
      proto: offered.proto,
      codecs,
      formats: isApplication ? ['webrtc-datachannel'] : codecs.map((c) => String(c.payloadType)),
      direction: intersectDirection(offered.direction, local.direction || 'sendrecv'),
      setup,
      fingerprint: options.fingerprint,
      iceUfrag: options.iceUfrag,
      icePwd: options.icePwd,
      extmap: negotiateExtensions(offered.extmap, local.extmap || DEFAULT_EXTENSIONS),
      rid: local.rid || [],
      simulcast: local.simulcast || null,
      sctpPort: isApplication ? local.sctpPort || 5000 : null,
      maxMessageSize: isApplication ? Math.min(offered.maxMessageSize || 262144, local.maxMessageSize || 262144) : null,
    });
  }
  const session = {
    version: 0,
    origin: {
      username: '-',
      sessionId: String(options.sessionId),
      sessionVersion: options.sessionVersion ?? 0,
      netType: 'IN',
      addrType: 'IP4',
      address: '127.0.0.1',
    },
    sessionName: '-',
    timing: '0 0',
    attributes: [],
    bundleMids: answerMedia.filter((m) => m.port !== 0).map((m) => String(m.mid)),
    msidSemantic: `WMS ${options.streamId || '*'}`,
    media: answerMedia,
  };
  return generateSdp(session);
}

export function validateSdp(text, { requireIce = true, requireFingerprint = true } = {}) {
  const errors = [];
  let session;
  try {
    session = parseSdp(text);
  } catch (error) {
    return { valid: false, errors: [error.message], session: null };
  }
  if (session.version !== 0) errors.push(`unsupported SDP version ${session.version}`);
  if (!session.origin) errors.push('missing origin line');
  if (session.media.length === 0) errors.push('no media sections');
  const mids = new Set();
  for (const media of session.media) {
    if (media.mid === null || media.mid === undefined) errors.push(`m=${media.type} missing mid`);
    else if (mids.has(String(media.mid))) errors.push(`duplicate mid ${media.mid}`);
    else mids.add(String(media.mid));
    if (media.port === 0) continue;
    if (requireIce && !media.iceUfrag) errors.push(`mid ${media.mid} missing ice-ufrag`);
    if (requireIce && (!media.icePwd || media.icePwd.length < 22)) errors.push(`mid ${media.mid} ice-pwd too short`);
    if (requireFingerprint && !media.fingerprint) errors.push(`mid ${media.mid} missing fingerprint`);
    if (media.fingerprint) {
      try {
        const parsed = parseFingerprint(media.fingerprint);
        if (parsed.algorithm === 'sha-256' && parsed.digest.length !== 32) errors.push(`mid ${media.mid} sha-256 fingerprint must be 32 bytes`);
      } catch (error) {
        errors.push(`mid ${media.mid} ${error.message}`);
      }
    }
    if (media.type !== 'application' && media.codecs.length === 0) errors.push(`mid ${media.mid} has no codecs`);
    if (media.type === 'application' && !media.sctpPort) errors.push(`mid ${media.mid} missing sctp-port`);
    const pts = new Set();
    for (const codec of media.codecs) {
      if (pts.has(codec.payloadType)) errors.push(`mid ${media.mid} duplicate payload type ${codec.payloadType}`);
      pts.add(codec.payloadType);
      if (codec.payloadType < 0 || codec.payloadType > 127) errors.push(`payload type out of range ${codec.payloadType}`);
    }
  }
  for (const mid of session.bundleMids) {
    if (!mids.has(String(mid))) errors.push(`BUNDLE references unknown mid ${mid}`);
  }
  return { valid: errors.length === 0, errors, session };
}

export function addCandidateToSdp(text, mid, candidateLine) {
  const session = parseSdp(text);
  const media = session.media.find((m) => String(m.mid) === String(mid));
  if (!media) throw new RangeError(`unknown mid ${mid}`);
  media.candidates.push(candidateLine.replace(/^candidate:/, ''));
  return generateSdp(session);
}

export function stripCandidates(text) {
  const session = parseSdp(text);
  for (const media of session.media) {
    media.candidates = [];
    media.endOfCandidates = false;
  }
  return generateSdp(session);
}

export function mediaByMid(session, mid) {
  return session.media.find((m) => String(m.mid) === String(mid)) || null;
}

export function firstMediaOfType(session, type) {
  return session.media.find((m) => m.type === type && m.port !== 0) || null;
}

export function summarizeSdp(text) {
  const session = parseSdp(text);
  return {
    sessionId: session.origin ? session.origin.sessionId : null,
    sessionVersion: session.origin ? session.origin.sessionVersion : null,
    bundleMids: session.bundleMids,
    media: session.media.map((m) => ({
      mid: m.mid,
      type: m.type,
      direction: m.direction,
      codecs: m.codecs.map((c) => c.name),
      candidateCount: m.candidates.length,
      setup: m.setup,
      iceUfrag: m.iceUfrag,
      simulcastRids: m.rid.map((r) => r.id),
    })),
  };
}
