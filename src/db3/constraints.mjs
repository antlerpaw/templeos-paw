import { ConstraintError, ValidationError } from "./errors.mjs";
import { indexKey } from "./util.mjs";
export class ConstraintManager {
  constructor() {
    this.constraints = [];
    this.nextId = 1;
  }
  addUnique(label, prop) {
    return this.add({ kind: "unique", label, prop });
  }
  addRequired(label, prop) {
    return this.add({ kind: "required", label, prop });
  }
  addType(label, prop, type) {
    const allowed = ["string", "number", "boolean", "array", "object"];
    if (!allowed.includes(type)) {
      throw new ValidationError(`unsupported constraint type: ${type}`);
    }
    return this.add({ kind: "type", label, prop, type });
  }
  addRange(label, prop, min, max) {
    if (min !== null && min !== undefined && typeof min !== "number") {
      throw new ValidationError("range min must be a number or null");
    }
    if (max !== null && max !== undefined && typeof max !== "number") {
      throw new ValidationError("range max must be a number or null");
    }
    if (min !== null && min !== undefined && max !== null && max !== undefined && min > max) {
      throw new ValidationError("range min must not exceed max");
    }
    return this.add({ kind: "range", label, prop, min: min ?? null, max: max ?? null });
  }
  addEdgeRequired(type, prop) {
    return this.add({ kind: "edgeRequired", type, prop });
  }
  addEdgeUnique(type, prop) {
    return this.add({ kind: "edgeUnique", type, prop });
  }
  add(definition) {
    if (!definition.prop) {
      throw new ValidationError("constraint needs a property");
    }
    if (definition.kind.startsWith("edge")) {
      if (!definition.type) {
        throw new ValidationError("edge constraint needs a type");
      }
    } else if (!definition.label) {
      throw new ValidationError("node constraint needs a label");
    }
    const existing = this.constraints.find((c) => this.sameDefinition(c, definition));
    if (existing) {
      return { ...existing };
    }
    const constraint = { id: `c${this.nextId++}`, ...definition };
    this.constraints.push(constraint);
    return { ...constraint };
  }
  sameDefinition(a, b) {
    return a.kind === b.kind && a.label === b.label && a.type === b.type && a.prop === b.prop && a.min === b.min && a.max === b.max;
  }
  drop(id) {
    const before = this.constraints.length;
    this.constraints = this.constraints.filter((c) => c.id !== id);
    return this.constraints.length < before;
  }
  dropForLabel(label) {
    const before = this.constraints.length;
    this.constraints = this.constraints.filter((c) => c.label !== label);
    return before - this.constraints.length;
  }
  list() {
    return this.constraints.map((c) => ({ ...c }));
  }
  forLabel(label) {
    return this.constraints.filter((c) => c.label === label).map((c) => ({ ...c }));
  }
  checkNode(candidate, allNodes, excludeId = null) {
    for (const constraint of this.constraints) {
      if (constraint.kind.startsWith("edge")) {
        continue;
      }
      if (!candidate.labels.has(constraint.label)) {
        continue;
      }
      const has = Object.prototype.hasOwnProperty.call(candidate.props, constraint.prop);
      const value = candidate.props[constraint.prop];
      if (constraint.kind === "required") {
        if (!has || value === null || value === undefined) {
          throw new ConstraintError(
            `node :${constraint.label} requires property ${constraint.prop}`,
            { constraint: constraint.id, label: constraint.label, prop: constraint.prop },
          );
        }
      }
      if (constraint.kind === "type" && has && value !== null) {
        const actual = Array.isArray(value) ? "array" : typeof value;
        if (actual !== constraint.type) {
          throw new ConstraintError(
            `node :${constraint.label}.${constraint.prop} must be ${constraint.type}, got ${actual}`,
            { constraint: constraint.id },
          );
        }
      }
      if (constraint.kind === "range" && has && value !== null) {
        if (typeof value !== "number") {
          throw new ConstraintError(`node :${constraint.label}.${constraint.prop} must be numeric for range constraint`);
        }
        if (constraint.min !== null && value < constraint.min) {
          throw new ConstraintError(`node :${constraint.label}.${constraint.prop}=${value} below min ${constraint.min}`);
        }
        if (constraint.max !== null && value > constraint.max) {
          throw new ConstraintError(`node :${constraint.label}.${constraint.prop}=${value} above max ${constraint.max}`);
        }
      }
      if (constraint.kind === "unique" && has && value !== null && value !== undefined) {
        const key = indexKey(value);
        for (const other of allNodes) {
          if (other.id === excludeId || other.id === candidate.id) {
            continue;
          }
          if (!other.labels.has(constraint.label)) {
            continue;
          }
          if (!Object.prototype.hasOwnProperty.call(other.props, constraint.prop)) {
            continue;
          }
          if (indexKey(other.props[constraint.prop]) === key) {
            throw new ConstraintError(
              `unique constraint violated: :${constraint.label}.${constraint.prop}=${JSON.stringify(value)} already on ${other.id}`,
              { constraint: constraint.id, conflictingId: other.id },
            );
          }
        }
      }
    }
    return true;
  }
  checkEdge(candidate, allEdges, excludeId = null) {
    for (const constraint of this.constraints) {
      if (!constraint.kind.startsWith("edge")) {
        continue;
      }
      if (candidate.type !== constraint.type) {
        continue;
      }
      const has = Object.prototype.hasOwnProperty.call(candidate.props, constraint.prop);
      const value = candidate.props[constraint.prop];
      if (constraint.kind === "edgeRequired") {
        if (!has || value === null || value === undefined) {
          throw new ConstraintError(`edge :${constraint.type} requires property ${constraint.prop}`);
        }
      }
      if (constraint.kind === "edgeUnique" && has && value !== null && value !== undefined) {
        const key = indexKey(value);
        for (const other of allEdges) {
          if (other.id === excludeId || other.id === candidate.id) {
            continue;
          }
          if (other.type !== constraint.type) {
            continue;
          }
          if (Object.prototype.hasOwnProperty.call(other.props, constraint.prop) && indexKey(other.props[constraint.prop]) === key) {
            throw new ConstraintError(`unique edge constraint violated: :${constraint.type}.${constraint.prop}`);
          }
        }
      }
    }
    return true;
  }
  validateAll(nodes, edges) {
    const violations = [];
    for (const node of nodes) {
      try {
        this.checkNode(node, nodes, node.id);
      } catch (error) {
        violations.push({ kind: "node", id: node.id, message: error.message });
      }
    }
    for (const edge of edges) {
      try {
        this.checkEdge(edge, edges, edge.id);
      } catch (error) {
        violations.push({ kind: "edge", id: edge.id, message: error.message });
      }
    }
    return violations;
  }
  serialize() {
    return { nextId: this.nextId, constraints: this.list() };
  }
  restore(data) {
    this.constraints = [];
    this.nextId = 1;
    if (!data) {
      return;
    }
    const list = Array.isArray(data) ? data : data.constraints || [];
    for (const item of list) {
      const { id, ...definition } = item;
      const created = this.add(definition);
      if (id) {
        const stored = this.constraints.find((c) => c.id === created.id);
        if (stored) {
          stored.id = id;
        }
      }
    }
    if (!Array.isArray(data) && typeof data.nextId === "number") {
      this.nextId = Math.max(this.nextId, data.nextId);
    }
  }
  clear() {
    this.constraints = [];
    this.nextId = 1;
  }
}
