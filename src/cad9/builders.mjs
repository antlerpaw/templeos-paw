// Convenience model builders: beams, portal frames, trusses, 3D buildings.
import { StructuralModel } from "./model.mjs";
import { elementProps } from "./sections.mjs";

export function beamModel(spans, props, opts = {}) {
  const model = new StructuralModel({ kind: "frame2d", name: opts.name ?? "beam" });
  let x = 0;
  model.addNode("N0", 0, 0);
  spans.forEach((span, i) => {
    const segments = opts.segmentsPerSpan ?? 1;
    for (let sIdx = 1; sIdx <= segments; sIdx++) {
      const nodeId = `N${i}_${sIdx}`;
      model.addNode(nodeId, x + (span * sIdx) / segments, 0);
      const prev = sIdx === 1 ? (i === 0 ? "N0" : `N${i - 1}_${segments}`) : `N${i}_${sIdx - 1}`;
      model.addElement({
        id: `B${i}_${sIdx}`,
        type: "frame",
        n1: prev,
        n2: nodeId,
        props,
      });
    }
    x += span;
  });
  const segments = opts.segmentsPerSpan ?? 1;
  const supportNodes = ["N0"];
  spans.forEach((_, i) => supportNodes.push(`N${i}_${segments}`));
  supportNodes.forEach((nodeId, i) => {
    if (i === 0 && opts.fixedLeft) model.addSupport(nodeId, "fixed");
    else if (i === 0) model.addSupport(nodeId, ["ux", "uy"]);
    else model.addSupport(nodeId, ["uy"]);
  });
  model.beamSupportNodes = supportNodes;
  model.beamSpanElements = spans.map((_, i) =>
    Array.from({ length: segments }, (_, s) => `B${i}_${s + 1}`),
  );
  return model;
}
export function cantileverModel(length, props, segments = 1) {
  const model = new StructuralModel({ kind: "frame2d", name: "cantilever" });
  model.addNode("N0", 0, 0);
  for (let i = 1; i <= segments; i++) {
    model.addNode(`N${i}`, (length * i) / segments, 0);
    model.addElement({
      id: `E${i}`,
      type: "frame",
      n1: `N${i - 1}`,
      n2: `N${i}`,
      props,
    });
  }
  model.addSupport("N0", "fixed");
  model.tipNode = `N${segments}`;
  return model;
}
export function portalFrame(opts = {}) {
  const span = opts.span ?? 6;
  const height = opts.height ?? 4;
  const columnProps = opts.columnProps;
  const beamProps = opts.beamProps ?? columnProps;
  const model = new StructuralModel({ kind: "frame2d", name: opts.name ?? "portal" });
  model.addNode("A", 0, 0);
  model.addNode("B", 0, height);
  model.addNode("C", span, height);
  model.addNode("D", span, 0);
  if (opts.haunchMid) model.addNode("M", span / 2, height + (opts.ridge ?? 0));
  model.addElement({ id: "COL_L", type: "frame", n1: "A", n2: "B", props: columnProps });
  if (opts.haunchMid) {
    model.addElement({ id: "RAF_L", type: "frame", n1: "B", n2: "M", props: beamProps });
    model.addElement({ id: "RAF_R", type: "frame", n1: "M", n2: "C", props: beamProps });
  } else {
    model.addElement({ id: "BEAM", type: "frame", n1: "B", n2: "C", props: beamProps });
  }
  model.addElement({ id: "COL_R", type: "frame", n1: "D", n2: "C", props: columnProps });
  const base = opts.base ?? "fixed";
  model.addSupport("A", base);
  model.addSupport("D", base);
  return model;
}
export function multiStoreyFrame(opts = {}) {
  const bays = opts.bays ?? [6];
  const storeys = opts.storeys ?? [3.5];
  const columnProps = opts.columnProps;
  const beamProps = opts.beamProps ?? columnProps;
  const model = new StructuralModel({ kind: "frame2d", name: opts.name ?? "frame" });
  const xs = [0];
  for (const bay of bays) xs.push(xs[xs.length - 1] + bay);
  const ys = [0];
  for (const h of storeys) ys.push(ys[ys.length - 1] + h);
  const nodeId = (i, j) => `N_${i}_${j}`;
  xs.forEach((x, i) => {
    ys.forEach((y, j) => model.addNode(nodeId(i, j), x, y));
  });
  xs.forEach((_, i) => {
    for (let j = 0; j < storeys.length; j++) {
      model.addElement({
        id: `C_${i}_${j}`,
        type: "frame",
        n1: nodeId(i, j),
        n2: nodeId(i, j + 1),
        props: columnProps,
      });
    }
  });
  for (let j = 1; j < ys.length; j++) {
    for (let i = 0; i < bays.length; i++) {
      model.addElement({
        id: `B_${i}_${j}`,
        type: "frame",
        n1: nodeId(i, j),
        n2: nodeId(i + 1, j),
        props: beamProps,
        releases: opts.beamReleases ?? [],
      });
    }
  }
  if (opts.bracing) {
    for (let j = 0; j < storeys.length; j++) {
      model.addElement({
        id: `BR_${j}`,
        type: "truss",
        n1: nodeId(0, j),
        n2: nodeId(1, j + 1),
        props: opts.bracingProps ?? columnProps,
      });
    }
  }
  xs.forEach((_, i) => model.addSupport(nodeId(i, 0), opts.base ?? "fixed"));
  model.gridXs = xs;
  model.gridYs = ys;
  model.nodeId = nodeId;
  return model;
}
// Pratt / Howe / Warren / Fink roof truss generator (2D truss model).
export function roofTruss(opts = {}) {
  const span = opts.span ?? 12;
  const height = opts.height ?? 3;
  const panels = opts.panels ?? 6;
  const type = opts.type ?? "pratt";
  const chordProps = opts.chordProps;
  const webProps = opts.webProps ?? chordProps;
  const model = new StructuralModel({ kind: "truss2d", name: `${type}-truss` });
  const bottom = [];
  const top = [];
  for (let i = 0; i <= panels; i++) {
    const x = (span * i) / panels;
    const yTop = height * (1 - Math.abs(1 - (2 * i) / panels));
    bottom.push(`B${i}`);
    top.push(`T${i}`);
    model.addNode(`B${i}`, x, 0);
    if (i > 0 && i < panels) model.addNode(`T${i}`, x, yTop);
  }
  const topNode = (i) => (i === 0 ? "B0" : i === panels ? `B${panels}` : `T${i}`);
  for (let i = 0; i < panels; i++) {
    model.addElement({
      id: `BC${i}`,
      type: "truss",
      n1: bottom[i],
      n2: bottom[i + 1],
      props: chordProps,
    });
    model.addElement({
      id: `TC${i}`,
      type: "truss",
      n1: topNode(i),
      n2: topNode(i + 1),
      props: chordProps,
    });
  }
  for (let i = 1; i < panels; i++) {
    model.addElement({
      id: `V${i}`,
      type: "truss",
      n1: bottom[i],
      n2: topNode(i),
      props: webProps,
    });
  }
  for (let i = 0; i < panels; i++) {
    let from;
    let to;
    if (type === "pratt") {
      const leftHalf = i < panels / 2;
      from = leftHalf ? topNode(i) : topNode(i + 1);
      to = leftHalf ? bottom[i + 1] : bottom[i];
    } else if (type === "howe") {
      const leftHalf = i < panels / 2;
      from = leftHalf ? bottom[i] : bottom[i + 1];
      to = leftHalf ? topNode(i + 1) : topNode(i);
    } else {
      from = i % 2 === 0 ? bottom[i] : topNode(i);
      to = i % 2 === 0 ? topNode(i + 1) : bottom[i + 1];
    }
    if (from !== to) {
      model.addElement({
        id: `D${i}`,
        type: "truss",
        n1: from,
        n2: to,
        props: webProps,
      });
    }
  }
  model.addSupport("B0", ["ux", "uy"]);
  model.addSupport(`B${panels}`, ["uy"]);
  model.bottomNodes = bottom;
  model.topNodes = top.map((_, i) => topNode(i));
  return model;
}
export function parallelChordTruss(opts = {}) {
  const span = opts.span ?? 18;
  const depth = opts.depth ?? 2;
  const panels = opts.panels ?? 9;
  const chordProps = opts.chordProps;
  const webProps = opts.webProps ?? chordProps;
  const model = new StructuralModel({ kind: "truss2d", name: "parallel-truss" });
  for (let i = 0; i <= panels; i++) {
    const x = (span * i) / panels;
    model.addNode(`B${i}`, x, 0);
    model.addNode(`T${i}`, x, depth);
  }
  for (let i = 0; i < panels; i++) {
    model.addElement({ id: `BC${i}`, type: "truss", n1: `B${i}`, n2: `B${i + 1}`, props: chordProps });
    model.addElement({ id: `TC${i}`, type: "truss", n1: `T${i}`, n2: `T${i + 1}`, props: chordProps });
    model.addElement({ id: `D${i}`, type: "truss", n1: `B${i}`, n2: `T${i + 1}`, props: webProps });
  }
  for (let i = 0; i <= panels; i++) {
    model.addElement({ id: `V${i}`, type: "truss", n1: `B${i}`, n2: `T${i}`, props: webProps });
  }
  model.addSupport("B0", ["ux", "uy"]);
  model.addSupport(`B${panels}`, ["uy"]);
  return model;
}
// 3D building frame on a rectangular grid.
export function building3d(opts = {}) {
  const baysX = opts.baysX ?? [6, 6];
  const baysY = opts.baysY ?? [6];
  const storeys = opts.storeys ?? [3.5, 3.5];
  const columnProps = opts.columnProps;
  const beamProps = opts.beamProps ?? columnProps;
  const model = new StructuralModel({ kind: "frame3d", name: opts.name ?? "building" });
  const xs = [0];
  for (const b of baysX) xs.push(xs[xs.length - 1] + b);
  const ys = [0];
  for (const b of baysY) ys.push(ys[ys.length - 1] + b);
  const zs = [0];
  for (const h of storeys) zs.push(zs[zs.length - 1] + h);
  const nodeId = (i, j, k) => `N_${i}_${j}_${k}`;
  xs.forEach((x, i) =>
    ys.forEach((y, j) =>
      zs.forEach((z, k) => model.addNode(nodeId(i, j, k), x, y, z)),
    ),
  );
  xs.forEach((_, i) =>
    ys.forEach((_, j) => {
      for (let k = 0; k < storeys.length; k++) {
        model.addElement({
          id: `C_${i}_${j}_${k}`,
          type: "frame",
          n1: nodeId(i, j, k),
          n2: nodeId(i, j, k + 1),
          props: columnProps,
        });
      }
    }),
  );
  for (let k = 1; k < zs.length; k++) {
    ys.forEach((_, j) => {
      for (let i = 0; i < baysX.length; i++) {
        model.addElement({
          id: `BX_${i}_${j}_${k}`,
          type: "frame",
          n1: nodeId(i, j, k),
          n2: nodeId(i + 1, j, k),
          props: beamProps,
        });
      }
    });
    xs.forEach((_, i) => {
      for (let j = 0; j < baysY.length; j++) {
        model.addElement({
          id: `BY_${i}_${j}_${k}`,
          type: "frame",
          n1: nodeId(i, j, k),
          n2: nodeId(i, j + 1, k),
          props: beamProps,
        });
      }
    });
  }
  xs.forEach((_, i) =>
    ys.forEach((_, j) => model.addSupport(nodeId(i, j, 0), opts.base ?? "fixed")),
  );
  model.gridXs = xs;
  model.gridYs = ys;
  model.gridZs = zs;
  model.nodeId = nodeId;
  return model;
}
export function archModel(opts = {}) {
  const span = opts.span ?? 20;
  const rise = opts.rise ?? 4;
  const segments = opts.segments ?? 16;
  const props = opts.props;
  const model = new StructuralModel({ kind: "frame2d", name: "arch" });
  const shape = opts.shape ?? "parabolic";
  for (let i = 0; i <= segments; i++) {
    const x = (span * i) / segments;
    let y;
    if (shape === "parabolic") y = (4 * rise * x * (span - x)) / (span * span);
    else {
      const radius = (span * span / 4 + rise * rise) / (2 * rise);
      y = Math.sqrt(Math.max(radius * radius - Math.pow(x - span / 2, 2), 0)) - (radius - rise);
    }
    model.addNode(`A${i}`, x, y);
    if (i > 0)
      model.addElement({ id: `E${i}`, type: "frame", n1: `A${i - 1}`, n2: `A${i}`, props });
  }
  model.addSupport("A0", opts.supports === "fixed" ? "fixed" : ["ux", "uy"]);
  model.addSupport(`A${segments}`, opts.supports === "fixed" ? "fixed" : ["ux", "uy"]);
  return model;
}
export function domeTruss(opts = {}) {
  const radius = opts.radius ?? 10;
  const rings = opts.rings ?? 4;
  const sectors = opts.sectors ?? 12;
  const props = opts.props;
  const model = new StructuralModel({ kind: "truss3d", name: "dome" });
  model.addNode("APEX", 0, 0, radius * 0.5);
  const nodeId = (r, s) => `R${r}_${s}`;
  for (let r = 1; r <= rings; r++) {
    const phi = (r / rings) * (Math.PI / 3);
    const ringRadius = radius * Math.sin(phi);
    const z = radius * 0.5 * Math.cos(phi) + radius * 0.0;
    for (let s = 0; s < sectors; s++) {
      const theta = (2 * Math.PI * s) / sectors;
      model.addNode(nodeId(r, s), ringRadius * Math.cos(theta), ringRadius * Math.sin(theta), z - radius * 0.25);
    }
  }
  for (let s = 0; s < sectors; s++) {
    model.addElement({ id: `AP_${s}`, type: "truss", n1: "APEX", n2: nodeId(1, s), props });
  }
  for (let r = 1; r <= rings; r++) {
    for (let s = 0; s < sectors; s++) {
      model.addElement({
        id: `RG_${r}_${s}`,
        type: "truss",
        n1: nodeId(r, s),
        n2: nodeId(r, (s + 1) % sectors),
        props,
      });
      if (r < rings) {
        model.addElement({
          id: `RD_${r}_${s}`,
          type: "truss",
          n1: nodeId(r, s),
          n2: nodeId(r + 1, s),
          props,
        });
        model.addElement({
          id: `DG_${r}_${s}`,
          type: "truss",
          n1: nodeId(r, s),
          n2: nodeId(r + 1, (s + 1) % sectors),
          props,
        });
      }
    }
  }
  for (let s = 0; s < sectors; s++) model.addSupport(nodeId(rings, s), "fixed");
  return model;
}
export function propsFrom(section, material, opts = {}) {
  return elementProps(section, material, opts);
}
// Apply a uniform floor load to all horizontal beams of a 2D frame model.
export function applyUniformLoad(model, loadCase, w, filter = null) {
  for (const el of model.elements.values()) {
    if (el.type !== "frame") continue;
    const geo = model.elementGeometry(el);
    const horizontal = Math.abs(geo.dy) < 1e-9;
    if (!horizontal) continue;
    if (filter && !filter(el)) continue;
    const sign = geo.dx >= 0 ? -1 : 1;
    loadCase.addElement(el.id, { wy: sign * w });
  }
}
export function applySelfWeight(model, loadCase, factor = 1) {
  for (const el of model.elements.values()) {
    if (el.type !== "frame") continue;
    loadCase.addElement(el.id, { selfWeight: factor });
  }
}
export function applyLateralLoads(model, loadCase, storeyForces) {
  const ys = model.gridYs ?? [];
  storeyForces.forEach((force, j) => {
    const nodeId = model.nodeId ? model.nodeId(0, j + 1) : null;
    if (nodeId && model.nodes.has(nodeId)) loadCase.addNodal(nodeId, { ux: force });
    void ys;
  });
}
