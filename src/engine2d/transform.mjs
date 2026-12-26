import { Vec2, Mat3, Rect, wrapAngle } from "./math.mjs";
import { defineComponent } from "./ecs.mjs";
export const Transform = defineComponent("Transform", () => ({
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  pivotX: 0,
  pivotY: 0,
  parent: null,
  children: [],
  localDirty: true,
  worldMatrix: Mat3.identity(),
  worldX: 0,
  worldY: 0,
  worldRotation: 0,
  worldScaleX: 1,
  worldScaleY: 1,
}), {
  serialize: (t) => ({
    x: t.x, y: t.y, rotation: t.rotation, scaleX: t.scaleX, scaleY: t.scaleY,
    pivotX: t.pivotX, pivotY: t.pivotY, parent: t.parent,
  }),
  deserialize: (raw) => {
    const t = Transform.create(raw);
    t.children = [];
    t.localDirty = true;
    t.worldMatrix = Mat3.identity();
    return t;
  },
});
export function localMatrix(t) {
  return Mat3.compose(
    new Vec2(t.x, t.y), t.rotation, new Vec2(t.scaleX, t.scaleY), new Vec2(t.pivotX, t.pivotY),
  );
}
export class TransformHierarchy {
  constructor(world) {
    this.world = world;
    this.roots = new Set();
  }
  ensure(entity) {
    if (!this.world.has(entity, Transform)) this.world.add(entity, Transform);
    return this.world.get(entity, Transform);
  }
  setParent(child, parent, options = {}) {
    if (child === parent) throw new Error("entity cannot parent itself");
    const childT = this.ensure(child);
    if (parent !== null && parent !== undefined) {
      this.ensure(parent);
      let cursor = parent;
      const seen = new Set();
      while (cursor !== null && cursor !== undefined) {
        if (cursor === child) throw new Error("transform hierarchy cycle");
        if (seen.has(cursor)) throw new Error("existing transform hierarchy cycle");
        seen.add(cursor);
        cursor = this.world.get(cursor, Transform)?.parent ?? null;
      }
    }
    const keepWorld = options.keepWorld ?? false;
    let savedWorld = null;
    if (keepWorld) {
      this.updateSubtree(child);
      savedWorld = {
        x: childT.worldX, y: childT.worldY, rotation: childT.worldRotation,
        scaleX: childT.worldScaleX, scaleY: childT.worldScaleY,
      };
    }
    if (childT.parent !== null && childT.parent !== undefined) {
      const oldParentT = this.world.get(childT.parent, Transform);
      if (oldParentT) oldParentT.children = oldParentT.children.filter((c) => c !== child);
    } else {
      this.roots.delete(child);
    }
    childT.parent = parent ?? null;
    if (childT.parent === null) {
      this.roots.add(child);
    } else {
      const parentT = this.world.get(childT.parent, Transform);
      if (!parentT.children.includes(child)) parentT.children.push(child);
    }
    childT.localDirty = true;
    if (keepWorld && savedWorld) this.setWorldTransform(child, savedWorld);
    this.markDirty(child);
    return childT;
  }
  detach(child, keepWorld = true) {
    return this.setParent(child, null, { keepWorld });
  }
  parentOf(entity) {
    return this.world.get(entity, Transform)?.parent ?? null;
  }
  childrenOf(entity) {
    return [...(this.world.get(entity, Transform)?.children ?? [])];
  }
  ancestors(entity) {
    const out = [];
    let cursor = this.parentOf(entity);
    const seen = new Set();
    while (cursor !== null && cursor !== undefined && !seen.has(cursor)) {
      out.push(cursor);
      seen.add(cursor);
      cursor = this.parentOf(cursor);
    }
    return out;
  }
  descendants(entity, includeSelf = false) {
    const out = [];
    const stack = includeSelf ? [entity] : [...this.childrenOf(entity)].reverse();
    const seen = new Set();
    while (stack.length > 0) {
      const cur = stack.pop();
      if (seen.has(cur)) continue;
      seen.add(cur);
      out.push(cur);
      const kids = this.childrenOf(cur);
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
    }
    return out;
  }
  depth(entity) {
    return this.ancestors(entity).length;
  }
  rootOf(entity) {
    const anc = this.ancestors(entity);
    return anc.length > 0 ? anc[anc.length - 1] : entity;
  }
  isAncestor(maybeAncestor, entity) {
    return this.ancestors(entity).includes(maybeAncestor);
  }
  markDirty(entity) {
    const t = this.world.get(entity, Transform);
    if (!t) return;
    t.localDirty = true;
    for (const child of t.children) this.markDirty(child);
  }
  setLocal(entity, patch) {
    const t = this.ensure(entity);
    Object.assign(t, patch);
    this.markDirty(entity);
    return t;
  }
  translate(entity, dx, dy) {
    const t = this.ensure(entity);
    t.x += dx;
    t.y += dy;
    this.markDirty(entity);
    return t;
  }
  rotate(entity, delta) {
    const t = this.ensure(entity);
    t.rotation = wrapAngle(t.rotation + delta);
    this.markDirty(entity);
    return t;
  }
  setWorldTransform(entity, world) {
    const t = this.ensure(entity);
    if (t.parent === null || t.parent === undefined) {
      t.x = world.x ?? t.x;
      t.y = world.y ?? t.y;
      if (world.rotation !== undefined) t.rotation = world.rotation;
      if (world.scaleX !== undefined) t.scaleX = world.scaleX;
      if (world.scaleY !== undefined) t.scaleY = world.scaleY;
      this.markDirty(entity);
      return t;
    }
    this.updateSubtree(t.parent);
    const parentT = this.world.get(t.parent, Transform);
    const inv = parentT.worldMatrix.invert();
    const localPos = inv.transformPoint(new Vec2(world.x ?? t.worldX, world.y ?? t.worldY));
    t.x = localPos.x + t.pivotX;
    t.y = localPos.y + t.pivotY;
    if (world.rotation !== undefined) t.rotation = wrapAngle(world.rotation - parentT.worldRotation);
    if (world.scaleX !== undefined) t.scaleX = parentT.worldScaleX === 0 ? world.scaleX : world.scaleX / parentT.worldScaleX;
    if (world.scaleY !== undefined) t.scaleY = parentT.worldScaleY === 0 ? world.scaleY : world.scaleY / parentT.worldScaleY;
    this.markDirty(entity);
    return t;
  }
  updateSubtree(entity, parentMatrix = null, parentRot = 0, parentScaleX = 1, parentScaleY = 1) {
    const t = this.world.get(entity, Transform);
    if (!t) return;
    let pm = parentMatrix;
    let pr = parentRot;
    let psx = parentScaleX;
    let psy = parentScaleY;
    if (pm === null && t.parent !== null && t.parent !== undefined) {
      this.updateSubtree(t.parent);
      const pt = this.world.get(t.parent, Transform);
      pm = pt.worldMatrix;
      pr = pt.worldRotation;
      psx = pt.worldScaleX;
      psy = pt.worldScaleY;
    }
    const local = localMatrix(t);
    t.worldMatrix = pm ? pm.multiply(local) : local;
    const origin = t.worldMatrix.transformPoint(new Vec2(t.pivotX, t.pivotY));
    t.worldX = origin.x;
    t.worldY = origin.y;
    t.worldRotation = wrapAngle(pr + t.rotation);
    t.worldScaleX = psx * t.scaleX;
    t.worldScaleY = psy * t.scaleY;
    t.localDirty = false;
    for (const child of [...t.children]) {
      if (!this.world.isAlive(child)) continue;
      this.updateSubtree(child, t.worldMatrix, t.worldRotation, t.worldScaleX, t.worldScaleY);
    }
  }
  updateAll() {
    const all = this.world.query([Transform]).entities();
    const roots = all.filter((e) => {
      const p = this.world.get(e, Transform).parent;
      return p === null || p === undefined || !this.world.isAlive(p);
    });
    this.roots = new Set(roots);
    for (const root of roots) {
      const t = this.world.get(root, Transform);
      if (t.parent !== null && t.parent !== undefined && !this.world.isAlive(t.parent)) t.parent = null;
      this.updateSubtree(root, null, 0, 1, 1);
    }
    return roots.length;
  }
  worldPosition(entity) {
    this.updateSubtree(entity);
    const t = this.world.get(entity, Transform);
    return new Vec2(t.worldX, t.worldY);
  }
  worldMatrix(entity) {
    this.updateSubtree(entity);
    return this.world.get(entity, Transform).worldMatrix.clone();
  }
  localToWorld(entity, point) {
    return this.worldMatrix(entity).transformPoint(point);
  }
  worldToLocal(entity, point) {
    return this.worldMatrix(entity).invert().transformPoint(point);
  }
  worldBounds(entity, localRect) {
    return this.worldMatrix(entity).transformRect(localRect);
  }
  destroySubtree(entity) {
    const order = this.descendants(entity, true).reverse();
    for (const e of order) this.world.despawn(e);
    return order.length;
  }
  reparentChildrenToParent(entity) {
    const parent = this.parentOf(entity);
    const kids = this.childrenOf(entity);
    for (const kid of kids) this.setParent(kid, parent, { keepWorld: true });
    return kids.length;
  }
  sortChildren(entity, compare) {
    const t = this.ensure(entity);
    t.children.sort(compare);
    return [...t.children];
  }
  findByPath(path, nameOf) {
    const parts = path.split("/").filter(Boolean);
    if (parts.length === 0) return null;
    let candidates = [...this.roots];
    if (candidates.length === 0) {
      candidates = this.world.query([Transform]).entities().filter((e) => this.parentOf(e) === null);
    }
    let current = null;
    for (const part of parts) {
      current = candidates.find((e) => nameOf(e) === part) ?? null;
      if (current === null) return null;
      candidates = this.childrenOf(current);
    }
    return current;
  }
  rebuildFromParents() {
    const all = this.world.query([Transform]).entities();
    for (const e of all) this.world.get(e, Transform).children = [];
    this.roots.clear();
    const sorted = [...all].sort((a, b) => a - b);
    for (const e of sorted) {
      const t = this.world.get(e, Transform);
      if (t.parent !== null && t.parent !== undefined && this.world.isAlive(t.parent) && this.world.has(t.parent, Transform)) {
        this.world.get(t.parent, Transform).children.push(e);
      } else {
        t.parent = null;
        this.roots.add(e);
      }
      t.localDirty = true;
    }
    this.updateAll();
    return all.length;
  }
}
export function transformSystem(hierarchy) {
  return () => hierarchy.updateAll();
}
export function boundsOfSpriteTransform(t, width, height, anchorX = 0.5, anchorY = 0.5) {
  const local = new Rect(-width * anchorX, -height * anchorY, width, height);
  return t.worldMatrix.transformRect(local);
}
