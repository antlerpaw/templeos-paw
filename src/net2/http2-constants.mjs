export const HTTP2_PREFACE = Buffer.from('PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n', 'ascii');
export const HTTP2_FRAME_HEADER_SIZE = 9;
export const HTTP2_DEFAULT_MAX_FRAME_SIZE = 16384;
export const HTTP2_MIN_MAX_FRAME_SIZE = 16384;
export const HTTP2_MAX_MAX_FRAME_SIZE = 16777215;
export const HTTP2_DEFAULT_INITIAL_WINDOW = 65535;
export const HTTP2_MAX_WINDOW = 2147483647;
export const HTTP2_MAX_STREAM_ID = 2147483647;

export const FRAME_TYPE = Object.freeze({
  DATA: 0x0,
  HEADERS: 0x1,
  PRIORITY: 0x2,
  RST_STREAM: 0x3,
  SETTINGS: 0x4,
  PUSH_PROMISE: 0x5,
  PING: 0x6,
  GOAWAY: 0x7,
  WINDOW_UPDATE: 0x8,
  CONTINUATION: 0x9,
  ALTSVC: 0xa,
  ORIGIN: 0xc,
  PRIORITY_UPDATE: 0x10,
});

export const FRAME_TYPE_NAME = Object.freeze(
  Object.fromEntries(Object.entries(FRAME_TYPE).map(([name, value]) => [value, name])),
);

export const FRAME_FLAG = Object.freeze({
  END_STREAM: 0x1,
  ACK: 0x1,
  END_HEADERS: 0x4,
  PADDED: 0x8,
  PRIORITY: 0x20,
});

export const SETTINGS_ID = Object.freeze({
  HEADER_TABLE_SIZE: 0x1,
  ENABLE_PUSH: 0x2,
  MAX_CONCURRENT_STREAMS: 0x3,
  INITIAL_WINDOW_SIZE: 0x4,
  MAX_FRAME_SIZE: 0x5,
  MAX_HEADER_LIST_SIZE: 0x6,
  ENABLE_CONNECT_PROTOCOL: 0x8,
  NO_RFC7540_PRIORITIES: 0x9,
});

export const SETTINGS_NAME = Object.freeze(
  Object.fromEntries(Object.entries(SETTINGS_ID).map(([name, value]) => [value, name])),
);

export const SETTINGS_DEFAULTS = Object.freeze({
  HEADER_TABLE_SIZE: 4096,
  ENABLE_PUSH: 1,
  MAX_CONCURRENT_STREAMS: Infinity,
  INITIAL_WINDOW_SIZE: 65535,
  MAX_FRAME_SIZE: 16384,
  MAX_HEADER_LIST_SIZE: Infinity,
});

export function frameTypeName(type) {
  return FRAME_TYPE_NAME[type] ?? `UNKNOWN_0x${type.toString(16)}`;
}

export function settingsName(id) {
  return SETTINGS_NAME[id] ?? `UNKNOWN_0x${id.toString(16)}`;
}

export function isClientStreamId(streamId) {
  return Number.isInteger(streamId) && streamId > 0 && streamId % 2 === 1;
}

export function isServerStreamId(streamId) {
  return Number.isInteger(streamId) && streamId > 0 && streamId % 2 === 0;
}
