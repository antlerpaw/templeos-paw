import { Http2Error } from './errors.mjs';
import { HTTP2_MAX_STREAM_ID } from './http2-constants.mjs';

export const DEFAULT_PRIORITY_WEIGHT = 16;

export function validateStreamId(streamId, { allowZero = false } = {}) {
  if (!Number.isInteger(streamId) || streamId < 0 || streamId > HTTP2_MAX_STREAM_ID) {
    throw Http2Error.protocol(`invalid stream id: ${streamId}`, allowZero ? 0 : streamId);
  }
  if (!allowZero && streamId === 0) {
    throw Http2Error.protocol('stream id 0 is reserved for the connection');
  }
  return streamId;
}

export function validateWeight(weight) {
  if (!Number.isInteger(weight) || weight < 1 || weight > 256) {
    throw Http2Error.protocol(`priority weight must be 1..256, got ${weight}`);
  }
  return weight;
}

export function encodePriorityFields({ dependency = 0, exclusive = false, weight = DEFAULT_PRIORITY_WEIGHT } = {}) {
  validateStreamId(dependency, { allowZero: true });
  validateWeight(weight);
  const buffer = Buffer.alloc(5);
  const value = (exclusive ? 0x80000000 : 0) | dependency;
  buffer.writeUInt32BE(value >>> 0, 0);
  buffer[4] = weight - 1;
  return buffer;
}

export function decodePriorityFields(buffer, offset = 0) {
  if (offset + 5 > buffer.length) {
    throw Http2Error.frameSize('priority fields need 5 bytes');
  }
  const raw = buffer.readUInt32BE(offset);
  return {
    exclusive: (raw & 0x80000000) !== 0,
    dependency: raw & 0x7fffffff,
    weight: buffer[offset + 4] + 1,
  };
}

class PriorityNode {
  constructor(streamId) {
    this.streamId = streamId;
    this.parent = null;
    this.children = new Set();
    this.weight = DEFAULT_PRIORITY_WEIGHT;
    this.exclusive = false;
  }
}

export class PriorityTree {
  constructor() {
    this.root = new PriorityNode(0);
    this.nodes = new Map([[0, this.root]]);
  }

  ensure(streamId) {
    validateStreamId(streamId, { allowZero: true });
    if (!this.nodes.has(streamId)) {
      const node = new PriorityNode(streamId);
      node.parent = this.root;
      this.root.children.add(node);
      this.nodes.set(streamId, node);
    }
    return this.nodes.get(streamId);
  }

  has(streamId) {
    return this.nodes.has(streamId);
  }

  get(streamId) {
    const node = this.nodes.get(streamId);
    if (!node) {
      return null;
    }
    return {
      streamId,
      dependency: node.parent ? node.parent.streamId : 0,
      exclusive: node.exclusive,
      weight: node.weight,
      children: [...node.children].map((child) => child.streamId),
    };
  }

  isAncestor(maybeAncestor, streamId) {
    let current = this.nodes.get(streamId);
    while (current && current.parent) {
      if (current.parent.streamId === maybeAncestor) {
        return true;
      }
      current = current.parent;
    }
    return false;
  }

  detach(node) {
    if (node.parent) {
      node.parent.children.delete(node);
    }
    node.parent = null;
  }

  setPriority(streamId, { dependency = 0, exclusive = false, weight = DEFAULT_PRIORITY_WEIGHT } = {}) {
    validateStreamId(streamId);
    validateStreamId(dependency, { allowZero: true });
    validateWeight(weight);
    if (dependency === streamId) {
      throw Http2Error.protocol(`stream ${streamId} cannot depend on itself`, streamId);
    }
    const node = this.ensure(streamId);
    let parent = this.ensure(dependency);
    if (this.isAncestor(streamId, dependency)) {
      const oldParent = node.parent;
      this.detach(parent);
      parent.parent = oldParent;
      if (oldParent) {
        oldParent.children.add(parent);
      }
      parent = this.ensure(dependency);
    }
    this.detach(node);
    node.weight = weight;
    node.exclusive = Boolean(exclusive);
    if (exclusive) {
      const siblings = [...parent.children];
      for (const sibling of siblings) {
        parent.children.delete(sibling);
        sibling.parent = node;
        node.children.add(sibling);
      }
    }
    node.parent = parent;
    parent.children.add(node);
    return this.get(streamId);
  }

  remove(streamId) {
    const node = this.nodes.get(streamId);
    if (!node || streamId === 0) {
      return false;
    }
    const parent = node.parent ?? this.root;
    for (const child of [...node.children]) {
      child.parent = parent;
      parent.children.add(child);
    }
    node.children.clear();
    this.detach(node);
    this.nodes.delete(streamId);
    return true;
  }

  childrenOf(streamId) {
    const node = this.nodes.get(streamId);
    if (!node) {
      return [];
    }
    return [...node.children].map((child) => child.streamId);
  }

  allocate(totalBytes, activeStreamIds = null) {
    if (!Number.isFinite(totalBytes) || totalBytes < 0) {
      throw Http2Error.protocol(`allocation size must be non-negative, got ${totalBytes}`);
    }
    const active = activeStreamIds ? new Set(activeStreamIds) : null;
    const result = new Map();
    const distribute = (node, bytes) => {
      const children = [...node.children];
      if (children.length === 0 || bytes <= 0) {
        return;
      }
      const totalWeight = children.reduce((sum, child) => sum + child.weight, 0);
      for (const child of children) {
        const share = (bytes * child.weight) / totalWeight;
        if (!active || active.has(child.streamId)) {
          result.set(child.streamId, (result.get(child.streamId) ?? 0) + share);
        }
        distribute(child, share);
      }
    };
    distribute(this.root, totalBytes);
    return result;
  }

  orderedStreamIds() {
    const ordered = [];
    const walk = (node) => {
      const children = [...node.children].sort((a, b) => b.weight - a.weight || a.streamId - b.streamId);
      for (const child of children) {
        ordered.push(child.streamId);
        walk(child);
      }
    };
    walk(this.root);
    return ordered;
  }

  snapshot() {
    return this.orderedStreamIds().map((streamId) => this.get(streamId));
  }
}
