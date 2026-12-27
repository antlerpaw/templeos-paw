export const NS = Object.freeze({
  CLIENT: "jabber:client",
  SERVER: "jabber:server",
  STREAM: "http://etherx.jabber.org/streams",
  STREAMS: "urn:ietf:params:xml:ns:xmpp-streams",
  SASL: "urn:ietf:params:xml:ns:xmpp-sasl",
  BIND: "urn:ietf:params:xml:ns:xmpp-bind",
  SESSION: "urn:ietf:params:xml:ns:xmpp-session",
  STANZAS: "urn:ietf:params:xml:ns:xmpp-stanzas",
  TLS: "urn:ietf:params:xml:ns:xmpp-tls",
  ROSTER: "jabber:iq:roster",
  DISCO_INFO: "http://jabber.org/protocol/disco#info",
  DISCO_ITEMS: "http://jabber.org/protocol/disco#items",
  MUC: "http://jabber.org/protocol/muc",
  MUC_USER: "http://jabber.org/protocol/muc#user",
  MUC_ADMIN: "http://jabber.org/protocol/muc#admin",
  MUC_OWNER: "http://jabber.org/protocol/muc#owner",
  MUC_UNIQUE: "http://jabber.org/protocol/muc#unique",
  MAM: "urn:xmpp:mam:2",
  MAM_1: "urn:xmpp:mam:1",
  MAM_0: "urn:xmpp:mam:0",
  CARBONS: "urn:xmpp:carbons:2",
  FORWARD: "urn:xmpp:forward:0",
  DELAY: "urn:xmpp:delay",
  PUBSUB: "http://jabber.org/protocol/pubsub",
  PUBSUB_EVENT: "http://jabber.org/protocol/pubsub#event",
  PUBSUB_OWNER: "http://jabber.org/protocol/pubsub#owner",
  PUBSUB_ERRORS: "http://jabber.org/protocol/pubsub#errors",
  CAPS: "http://jabber.org/protocol/caps",
  CHATSTATES: "http://jabber.org/protocol/chatstates",
  RECEIPTS: "urn:xmpp:receipts",
  MARKERS: "urn:xmpp:chat-markers:0",
  HINTS: "urn:xmpp:hints",
  PING: "urn:xmpp:ping",
  VERSION: "jabber:iq:version",
  TIME: "urn:xmpp:time",
  LAST: "jabber:iq:last",
  VCARD: "vcard-temp",
  AVATAR_METADATA: "urn:xmpp:avatar:metadata",
  AVATAR_DATA: "urn:xmpp:avatar:data",
  NICK: "http://jabber.org/protocol/nick",
  DATA: "jabber:x:data",
  RSM: "http://jabber.org/protocol/rsm",
  OMEMO: "urn:xmpp:omemo:2",
  OMEMO_1: "eu.siacs.conversations.axolotl",
  MESSAGE_CORRECT: "urn:xmpp:message-correct:0",
  RETRACT: "urn:xmpp:message-retract:0",
  REACTIONS: "urn:xmpp:reactions:0",
  REPLY: "urn:xmpp:reply:0",
  THREAD: "urn:xmpp:threads:0",
  STABLE_ID: "urn:xmpp:sid:0",
  OOB: "jabber:x:oob",
  SIMS: "urn:xmpp:sims:1",
  FILE_METADATA: "urn:xmpp:file:metadata:0",
  HTTP_UPLOAD: "urn:xmpp:http:upload:0",
  BOOKMARKS: "urn:xmpp:bookmarks:1",
  PRIVATE: "jabber:iq:private",
  BLOCKING: "urn:xmpp:blocking",
  PRIVACY: "jabber:iq:privacy",
  REGISTER: "jabber:iq:register",
  SEARCH: "jabber:iq:search",
  GATEWAY: "jabber:iq:gateway",
  BROWSE: "jabber:iq:browse",
  AGENTS: "jabber:iq:agents",
  AUTH: "jabber:iq:auth",
  SM: "urn:xmpp:sm:3",
  CSI: "urn:xmpp:csi:0",
  PUSH: "urn:xmpp:push:0",
  FASTEN: "urn:xmpp:fasten:0",
  SPOILER: "urn:xmpp:spoiler:0",
  STYLING: "urn:xmpp:styling:0",
  REFERENCE: "urn:xmpp:reference:0",
  ESFS: "urn:xmpp:esfs:0",
  SCE: "urn:xmpp:sce:1",
  BITS_OF_BINARY: "urn:xmpp:bob",
  IBB: "http://jabber.org/protocol/ibb",
  SOCKS5: "http://jabber.org/protocol/bytestreams",
  JINGLE: "urn:xmpp:jingle:1",
  JINGLE_RTP: "urn:xmpp:jingle:apps:rtp:1",
  JINGLE_ICE: "urn:xmpp:jingle:transports:ice-udp:1",
});
const NS_BY_URI = new Map([
  ["jabber:client", "CLIENT"],
  ["jabber:server", "SERVER"],
  ["http://etherx.jabber.org/streams", "STREAM"],
  ["urn:ietf:params:xml:ns:xmpp-streams", "STREAMS"],
  ["urn:ietf:params:xml:ns:xmpp-sasl", "SASL"],
  ["urn:ietf:params:xml:ns:xmpp-bind", "BIND"],
  ["urn:ietf:params:xml:ns:xmpp-session", "SESSION"],
  ["urn:ietf:params:xml:ns:xmpp-stanzas", "STANZAS"],
  ["urn:ietf:params:xml:ns:xmpp-tls", "TLS"],
  ["jabber:iq:roster", "ROSTER"],
  ["http://jabber.org/protocol/disco#info", "DISCO_INFO"],
  ["http://jabber.org/protocol/disco#items", "DISCO_ITEMS"],
  ["http://jabber.org/protocol/muc", "MUC"],
  ["http://jabber.org/protocol/muc#user", "MUC_USER"],
  ["http://jabber.org/protocol/muc#admin", "MUC_ADMIN"],
  ["http://jabber.org/protocol/muc#owner", "MUC_OWNER"],
  ["http://jabber.org/protocol/muc#unique", "MUC_UNIQUE"],
  ["urn:xmpp:mam:2", "MAM"],
  ["urn:xmpp:mam:1", "MAM_1"],
  ["urn:xmpp:mam:0", "MAM_0"],
  ["urn:xmpp:carbons:2", "CARBONS"],
  ["urn:xmpp:forward:0", "FORWARD"],
  ["urn:xmpp:delay", "DELAY"],
  ["http://jabber.org/protocol/pubsub", "PUBSUB"],
  ["http://jabber.org/protocol/pubsub#event", "PUBSUB_EVENT"],
  ["http://jabber.org/protocol/pubsub#owner", "PUBSUB_OWNER"],
  ["http://jabber.org/protocol/pubsub#errors", "PUBSUB_ERRORS"],
  ["http://jabber.org/protocol/caps", "CAPS"],
  ["http://jabber.org/protocol/chatstates", "CHATSTATES"],
  ["urn:xmpp:receipts", "RECEIPTS"],
  ["urn:xmpp:chat-markers:0", "MARKERS"],
  ["urn:xmpp:hints", "HINTS"],
  ["urn:xmpp:ping", "PING"],
  ["jabber:iq:version", "VERSION"],
  ["urn:xmpp:time", "TIME"],
  ["jabber:iq:last", "LAST"],
  ["vcard-temp", "VCARD"],
  ["urn:xmpp:avatar:metadata", "AVATAR_METADATA"],
  ["urn:xmpp:avatar:data", "AVATAR_DATA"],
  ["http://jabber.org/protocol/nick", "NICK"],
  ["jabber:x:data", "DATA"],
  ["http://jabber.org/protocol/rsm", "RSM"],
  ["urn:xmpp:omemo:2", "OMEMO"],
  ["eu.siacs.conversations.axolotl", "OMEMO_1"],
  ["urn:xmpp:message-correct:0", "MESSAGE_CORRECT"],
  ["urn:xmpp:message-retract:0", "RETRACT"],
  ["urn:xmpp:reactions:0", "REACTIONS"],
  ["urn:xmpp:reply:0", "REPLY"],
  ["urn:xmpp:threads:0", "THREAD"],
  ["urn:xmpp:sid:0", "STABLE_ID"],
  ["jabber:x:oob", "OOB"],
  ["urn:xmpp:sims:1", "SIMS"],
  ["urn:xmpp:file:metadata:0", "FILE_METADATA"],
  ["urn:xmpp:http:upload:0", "HTTP_UPLOAD"],
  ["urn:xmpp:bookmarks:1", "BOOKMARKS"],
  ["jabber:iq:private", "PRIVATE"],
  ["urn:xmpp:blocking", "BLOCKING"],
  ["jabber:iq:privacy", "PRIVACY"],
  ["jabber:iq:register", "REGISTER"],
  ["jabber:iq:search", "SEARCH"],
  ["jabber:iq:gateway", "GATEWAY"],
  ["jabber:iq:browse", "BROWSE"],
  ["jabber:iq:agents", "AGENTS"],
  ["jabber:iq:auth", "AUTH"],
  ["urn:xmpp:sm:3", "SM"],
  ["urn:xmpp:csi:0", "CSI"],
  ["urn:xmpp:push:0", "PUSH"],
  ["urn:xmpp:fasten:0", "FASTEN"],
  ["urn:xmpp:spoiler:0", "SPOILER"],
  ["urn:xmpp:styling:0", "STYLING"],
  ["urn:xmpp:reference:0", "REFERENCE"],
  ["urn:xmpp:esfs:0", "ESFS"],
  ["urn:xmpp:sce:1", "SCE"],
  ["urn:xmpp:bob", "BITS_OF_BINARY"],
  ["http://jabber.org/protocol/ibb", "IBB"],
  ["http://jabber.org/protocol/bytestreams", "SOCKS5"],
  ["urn:xmpp:jingle:1", "JINGLE"],
  ["urn:xmpp:jingle:apps:rtp:1", "JINGLE_RTP"],
  ["urn:xmpp:jingle:transports:ice-udp:1", "JINGLE_ICE"],
]);

export function namespaceName(uri) {
  return NS_BY_URI.get(uri) ?? null;
}
export function isKnownNamespace(uri) {
  return NS_BY_URI.has(uri);
}
export function allNamespaces() {
  return [...NS_BY_URI.keys()];
}
export function namespacesWithPrefix(prefix) {
  return allNamespaces().filter((uri) => uri.startsWith(prefix));
}

export function isClientNamespace(uri) {
  return uri === "jabber:client";
}
export function isServerNamespace(uri) {
  return uri === "jabber:server";
}
export function isStreamNamespace(uri) {
  return uri === "http://etherx.jabber.org/streams";
}
export function isStreamsNamespace(uri) {
  return uri === "urn:ietf:params:xml:ns:xmpp-streams";
}
export function isSaslNamespace(uri) {
  return uri === "urn:ietf:params:xml:ns:xmpp-sasl";
}
export function isBindNamespace(uri) {
  return uri === "urn:ietf:params:xml:ns:xmpp-bind";
}
export function isSessionNamespace(uri) {
  return uri === "urn:ietf:params:xml:ns:xmpp-session";
}
export function isStanzasNamespace(uri) {
  return uri === "urn:ietf:params:xml:ns:xmpp-stanzas";
}
export function isTlsNamespace(uri) {
  return uri === "urn:ietf:params:xml:ns:xmpp-tls";
}
export function isRosterNamespace(uri) {
  return uri === "jabber:iq:roster";
}
export function isDiscoInfoNamespace(uri) {
  return uri === "http://jabber.org/protocol/disco#info";
}
export function isDiscoItemsNamespace(uri) {
  return uri === "http://jabber.org/protocol/disco#items";
}
export function isMucNamespace(uri) {
  return uri === "http://jabber.org/protocol/muc";
}
export function isMucUserNamespace(uri) {
  return uri === "http://jabber.org/protocol/muc#user";
}
export function isMucAdminNamespace(uri) {
  return uri === "http://jabber.org/protocol/muc#admin";
}
export function isMucOwnerNamespace(uri) {
  return uri === "http://jabber.org/protocol/muc#owner";
}
export function isMucUniqueNamespace(uri) {
  return uri === "http://jabber.org/protocol/muc#unique";
}
export function isMamNamespace(uri) {
  return uri === "urn:xmpp:mam:2";
}
export function isMam1Namespace(uri) {
  return uri === "urn:xmpp:mam:1";
}
export function isMam0Namespace(uri) {
  return uri === "urn:xmpp:mam:0";
}
export function isCarbonsNamespace(uri) {
  return uri === "urn:xmpp:carbons:2";
}
export function isForwardNamespace(uri) {
  return uri === "urn:xmpp:forward:0";
}
export function isDelayNamespace(uri) {
  return uri === "urn:xmpp:delay";
}
export function isPubsubNamespace(uri) {
  return uri === "http://jabber.org/protocol/pubsub";
}
export function isPubsubEventNamespace(uri) {
  return uri === "http://jabber.org/protocol/pubsub#event";
}
export function isPubsubOwnerNamespace(uri) {
  return uri === "http://jabber.org/protocol/pubsub#owner";
}
export function isPubsubErrorsNamespace(uri) {
  return uri === "http://jabber.org/protocol/pubsub#errors";
}
export function isCapsNamespace(uri) {
  return uri === "http://jabber.org/protocol/caps";
}
export function isChatstatesNamespace(uri) {
  return uri === "http://jabber.org/protocol/chatstates";
}
export function isReceiptsNamespace(uri) {
  return uri === "urn:xmpp:receipts";
}
export function isMarkersNamespace(uri) {
  return uri === "urn:xmpp:chat-markers:0";
}
export function isHintsNamespace(uri) {
  return uri === "urn:xmpp:hints";
}
export function isPingNamespace(uri) {
  return uri === "urn:xmpp:ping";
}
export function isVersionNamespace(uri) {
  return uri === "jabber:iq:version";
}
export function isTimeNamespace(uri) {
  return uri === "urn:xmpp:time";
}
export function isLastNamespace(uri) {
  return uri === "jabber:iq:last";
}
export function isVcardNamespace(uri) {
  return uri === "vcard-temp";
}
export function isAvatarMetadataNamespace(uri) {
  return uri === "urn:xmpp:avatar:metadata";
}
export function isAvatarDataNamespace(uri) {
  return uri === "urn:xmpp:avatar:data";
}
export function isNickNamespace(uri) {
  return uri === "http://jabber.org/protocol/nick";
}
export function isDataNamespace(uri) {
  return uri === "jabber:x:data";
}
export function isRsmNamespace(uri) {
  return uri === "http://jabber.org/protocol/rsm";
}
export function isOmemoNamespace(uri) {
  return uri === "urn:xmpp:omemo:2";
}
export function isOmemo1Namespace(uri) {
  return uri === "eu.siacs.conversations.axolotl";
}
export function isMessageCorrectNamespace(uri) {
  return uri === "urn:xmpp:message-correct:0";
}
export function isRetractNamespace(uri) {
  return uri === "urn:xmpp:message-retract:0";
}
export function isReactionsNamespace(uri) {
  return uri === "urn:xmpp:reactions:0";
}
export function isReplyNamespace(uri) {
  return uri === "urn:xmpp:reply:0";
}
export function isThreadNamespace(uri) {
  return uri === "urn:xmpp:threads:0";
}
export function isStableIdNamespace(uri) {
  return uri === "urn:xmpp:sid:0";
}
export function isOobNamespace(uri) {
  return uri === "jabber:x:oob";
}
export function isSimsNamespace(uri) {
  return uri === "urn:xmpp:sims:1";
}
export function isFileMetadataNamespace(uri) {
  return uri === "urn:xmpp:file:metadata:0";
}
export function isHttpUploadNamespace(uri) {
  return uri === "urn:xmpp:http:upload:0";
}
export function isBookmarksNamespace(uri) {
  return uri === "urn:xmpp:bookmarks:1";
}
export function isPrivateNamespace(uri) {
  return uri === "jabber:iq:private";
}
export function isBlockingNamespace(uri) {
  return uri === "urn:xmpp:blocking";
}
export function isPrivacyNamespace(uri) {
  return uri === "jabber:iq:privacy";
}
export function isRegisterNamespace(uri) {
  return uri === "jabber:iq:register";
}
export function isSearchNamespace(uri) {
  return uri === "jabber:iq:search";
}
export function isGatewayNamespace(uri) {
  return uri === "jabber:iq:gateway";
}
export function isBrowseNamespace(uri) {
  return uri === "jabber:iq:browse";
}
export function isAgentsNamespace(uri) {
  return uri === "jabber:iq:agents";
}
export function isAuthNamespace(uri) {
  return uri === "jabber:iq:auth";
}
export function isSmNamespace(uri) {
  return uri === "urn:xmpp:sm:3";
}
export function isCsiNamespace(uri) {
  return uri === "urn:xmpp:csi:0";
}
export function isPushNamespace(uri) {
  return uri === "urn:xmpp:push:0";
}
export function isFastenNamespace(uri) {
  return uri === "urn:xmpp:fasten:0";
}
export function isSpoilerNamespace(uri) {
  return uri === "urn:xmpp:spoiler:0";
}
export function isStylingNamespace(uri) {
  return uri === "urn:xmpp:styling:0";
}
export function isReferenceNamespace(uri) {
  return uri === "urn:xmpp:reference:0";
}
export function isEsfsNamespace(uri) {
  return uri === "urn:xmpp:esfs:0";
}
export function isSceNamespace(uri) {
  return uri === "urn:xmpp:sce:1";
}
export function isBitsOfBinaryNamespace(uri) {
  return uri === "urn:xmpp:bob";
}
export function isIbbNamespace(uri) {
  return uri === "http://jabber.org/protocol/ibb";
}
export function isSocks5Namespace(uri) {
  return uri === "http://jabber.org/protocol/bytestreams";
}
export function isJingleNamespace(uri) {
  return uri === "urn:xmpp:jingle:1";
}
export function isJingleRtpNamespace(uri) {
  return uri === "urn:xmpp:jingle:apps:rtp:1";
}
export function isJingleIceNamespace(uri) {
  return uri === "urn:xmpp:jingle:transports:ice-udp:1";
}
