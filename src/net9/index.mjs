// net9: protobuf + gRPC stack for TempleOS-paw (run16).
// Wire codec, descriptors, .proto parser/codegen, HPACK-lite,
// HTTP/2 framing-lite, gRPC framing/metadata/status and an
// in-memory client/server runtime. Zero dependencies, Node ESM.

export * from './wire.mjs';
export * from './descriptor.mjs';
export * from './codec.mjs';
export * from './json.mjs';
export * from './proto.mjs';
export * from './hpack.mjs';
export * from './http2.mjs';
export * from './grpc.mjs';
export * from './runtime.mjs';
