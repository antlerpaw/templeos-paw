// Export: CSV tables, JSON model round-trip, SVG drawings, text reports.
import { StructuralModel } from "./model.mjs";

function csvEscape(value) {
  const s = String(value);
  if (s.includes(",") || s.includes('"') || s.includes("\n"))
    return `"${s.replaceAll('"', '""')}"`;
  return s;
}
export function toCsv(rows) {
  return rows.map((row) => row.map(csvEscape).join(",")).join("\n") + "\n";
}
export function displacementsCsv(model, result) {
  const rows = [["node", "x", "y", "z", ...model.dofNames]];
  for (const node of model.nodes.values()) {
    const disp = result.displacements.get(node.id);
    rows.push([
      node.id,
      node.x,
      node.y,
      node.z,
      ...model.dofNames.map((d) => disp[d]),
    ]);
  }
  return toCsv(rows);
}
export function reactionsCsv(model, result) {
  const rows = [["node", ...model.dofNames]];
  for (const [nodeId, r] of result.reactions) {
    rows.push([nodeId, ...model.dofNames.map((d) => r[d] ?? 0)]);
  }
  return toCsv(rows);
}
export function elementForcesCsv(model, result, samplesPerElement = 5) {
  const rows = [["element", "type", "x", "N", "V", "M"]];
  for (const el of model.elements.values()) {
    const er = result.elementResults.get(el.id);
    for (const pt of er.sample(samplesPerElement)) {
      rows.push([
        el.id,
        el.type,
        pt.x.toFixed(4),
        (pt.N ?? 0).toFixed(2),
        (pt.V ?? pt.Vy ?? 0).toFixed(2),
        (pt.M ?? pt.Mz ?? 0).toFixed(2),
      ]);
    }
  }
  return toCsv(rows);
}
export function envelopeCsv(envelope) {
  const rows = [["element", "Nmin", "Nmax", "Mmin", "Mmax", "VmaxAbs"]];
  for (const env of envelope.elementEnvelope.values()) {
    rows.push([
      env.id,
      env.nMin.toFixed(2),
      env.nMax.toFixed(2),
      env.mMin.toFixed(2),
      env.mMax.toFixed(2),
      env.vMaxAbs.toFixed(2),
    ]);
  }
  return toCsv(rows);
}
export function modalCsv(modal, participation = null) {
  const rows = [["mode", "frequency_Hz", "period_s", "omega_rad_s", "effectiveMass", "massRatio"]];
  modal.modes.forEach((mode, i) => {
    rows.push([
      mode.mode,
      mode.frequencyHz.toFixed(5),
      mode.period.toFixed(5),
      mode.omega.toFixed(5),
      participation ? participation[i].effectiveMass.toFixed(2) : "",
      participation ? participation[i].massRatio.toFixed(5) : "",
    ]);
  });
  return toCsv(rows);
}
export function sectionCatalogCsv(sections) {
  const rows = [["name", "kind", "h_mm", "b_mm", "A_cm2", "Ix_cm4", "Iy_cm4", "Wx_cm3", "mass_kg_m"]];
  for (const sec of sections) {
    rows.push([
      sec.name,
      sec.kind,
      (sec.h * 1000).toFixed(1),
      (sec.b * 1000).toFixed(1),
      (sec.A * 1e4).toFixed(2),
      (sec.Ix * 1e8).toFixed(1),
      (sec.Iy * 1e8).toFixed(1),
      (sec.Wx * 1e6).toFixed(1),
      sec.massPerM ? sec.massPerM.toFixed(2) : "",
    ]);
  }
  return toCsv(rows);
}
// JSON serialization keeps plain numeric props; section/material names are
// preserved so a reader can rebind catalogue objects if desired.
export function modelToJson(model) {
  const data = {
    format: "cad9-structural-1",
    name: model.name,
    kind: model.kind,
    nodes: [...model.nodes.values()],
    elements: [...model.elements.values()].map((el) => ({
      id: el.id,
      type: el.type,
      n1: el.n1,
      n2: el.n2,
      releases: el.releases ?? [],
      props: {
        E: el.props.E,
        G: el.props.G,
        A: el.props.A,
        I: el.props.I,
        Iy: el.props.Iy,
        Iz: el.props.Iz,
        J: el.props.J,
        Cw: el.props.Cw,
        AvY: el.props.AvY,
        AvZ: el.props.AvZ,
        density: el.props.density,
        alphaT: el.props.alphaT,
        sectionName: el.props.section?.name ?? null,
        materialName: el.props.material?.name ?? null,
      },
    })),
    supports: [...model.supports.entries()].map(([nodeId, fixed]) => ({
      nodeId,
      fixed: Object.fromEntries(fixed),
    })),
    springs: model.springs,
    loadCases: [...model.loadCases.values()].map((lc) => ({
      name: lc.name,
      nodalLoads: [...lc.nodalLoads.entries()].map(([nodeId, forces]) => ({
        nodeId,
        forces,
      })),
      elementLoads: [...lc.elementLoads.entries()].map(([elementId, load]) => ({
        elementId,
        load,
      })),
    })),
  };
  return JSON.stringify(data, null, 2);
}
export function modelFromJson(json) {
  const data = typeof json === "string" ? JSON.parse(json) : json;
  if (data.format !== "cad9-structural-1")
    throw new Error(`unsupported model format ${data.format}`);
  const model = new StructuralModel({ kind: data.kind, name: data.name });
  for (const node of data.nodes) model.addNode(node.id, node.x, node.y, node.z);
  for (const el of data.elements) model.addElement(el);
  for (const support of data.supports) model.addSupport(support.nodeId, support.fixed);
  for (const spring of data.springs ?? []) model.addSpring(spring.nodeId, spring.stiffness);
  for (const lcData of data.loadCases ?? []) {
    const lc = model.loadCase(lcData.name);
    for (const { nodeId, forces } of lcData.nodalLoads) lc.addNodal(nodeId, forces);
    for (const { elementId, load } of lcData.elementLoads) lc.addElement(elementId, load);
  }
  return model;
}
export function resultToJson(model, result) {
  const data = {
    loadCase: result.loadCase,
    displacements: Object.fromEntries(result.displacements),
    reactions: Object.fromEntries(result.reactions),
    elements: [...result.elementResults.values()].map((er) => ({
      id: er.id,
      type: er.type,
      L: er.L,
      N: er.N,
      maxAbsM: er.maxAbsM ?? null,
      maxAbsV: er.maxAbsV ?? null,
      endForcesLocal: er.endForcesLocal ?? null,
    })),
    equilibrium: result.equilibrium,
  };
  void model;
  return JSON.stringify(data, null, 2);
}
// ---------- SVG ----------
function svgBounds(model) {
  const xs = [...model.nodes.values()].map((n) => n.x);
  const ys = [...model.nodes.values()].map((n) => n.y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}
function makeProjector(model, width, height, margin = 40) {
  const b = svgBounds(model);
  const spanX = Math.max(b.maxX - b.minX, 0.1);
  const spanY = Math.max(b.maxY - b.minY, 0.1);
  const scale = Math.min((width - 2 * margin) / spanX, (height - 2 * margin) / spanY);
  return {
    scale,
    project: (x, y) => [
      margin + (x - b.minX) * scale,
      height - margin - (y - b.minY) * scale,
    ],
  };
}
function svgHeader(width, height, title) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="white"/>`,
    `<text x="12" y="22" font-family="monospace" font-size="14">${title}</text>`,
  ];
}
export function structureSvg(model, opts = {}) {
  const width = opts.width ?? 900;
  const height = opts.height ?? 600;
  const { project } = makeProjector(model, width, height);
  const out = svgHeader(width, height, opts.title ?? model.name);
  for (const el of model.elements.values()) {
    const a = model.nodes.get(el.n1);
    const b = model.nodes.get(el.n2);
    const [x1, y1] = project(a.x, a.y);
    const [x2, y2] = project(b.x, b.y);
    const color = el.type === "truss" ? "#2563eb" : "#111827";
    const dash = el.type === "truss" ? ' stroke-dasharray="5 3"' : "";
    out.push(
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="2.5"${dash}/>`,
    );
    if (opts.labels !== false) {
      out.push(
        `<text x="${((x1 + x2) / 2).toFixed(1)}" y="${((y1 + y2) / 2 - 4).toFixed(1)}" font-family="monospace" font-size="10" fill="#374151">${el.id}</text>`,
      );
    }
  }
  for (const node of model.nodes.values()) {
    const [x, y] = project(node.x, node.y);
    out.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="#dc2626"/>`);
    if (opts.labels !== false)
      out.push(
        `<text x="${(x + 5).toFixed(1)}" y="${(y - 5).toFixed(1)}" font-family="monospace" font-size="10">${node.id}</text>`,
      );
  }
  for (const nodeId of model.supports.keys()) {
    const node = model.nodes.get(nodeId);
    const [x, y] = project(node.x, node.y);
    out.push(
      `<path d="M ${x - 10} ${y + 14} L ${x + 10} ${y + 14} L ${x} ${y + 2} Z" fill="none" stroke="#111827" stroke-width="1.5"/>`,
    );
    out.push(
      `<line x1="${x - 13}" y1="${y + 17}" x2="${x + 13}" y2="${y + 17}" stroke="#111827" stroke-width="1.5"/>`,
    );
  }
  out.push("</svg>");
  return out.join("\n");
}
export function deformedSvg(model, result, opts = {}) {
  const width = opts.width ?? 900;
  const height = opts.height ?? 600;
  const { project, scale } = makeProjector(model, width, height);
  let maxDisp = 0;
  for (const disp of result.displacements.values())
    maxDisp = Math.max(maxDisp, Math.abs(disp.ux ?? 0), Math.abs(disp.uy ?? 0));
  const exaggeration =
    opts.exaggeration ?? (maxDisp > 0 ? 0.15 * Math.max(width, height) / (maxDisp * scale) : 1);
  const out = svgHeader(
    width,
    height,
    `${opts.title ?? "deformed shape"} (x${exaggeration.toFixed(1)})`,
  );
  for (const el of model.elements.values()) {
    const a = model.nodes.get(el.n1);
    const b = model.nodes.get(el.n2);
    const [x1, y1] = project(a.x, a.y);
    const [x2, y2] = project(b.x, b.y);
    out.push(
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#d1d5db" stroke-width="2"/>`,
    );
    const er = result.elementResults.get(el.id);
    const da = result.displacements.get(el.n1);
    const db = result.displacements.get(el.n2);
    if (el.type === "frame" && model.dimension === 2 && er.deflection) {
      const geo = model.elementGeometry(el);
      const c = geo.dx / geo.L;
      const s = geo.dy / geo.L;
      const pts = er.deflection(17).map((pt) => {
        const gx = a.x + c * (pt.x + exaggeration * pt.u) - s * exaggeration * pt.v;
        const gy = a.y + s * (pt.x + exaggeration * pt.u) + c * exaggeration * pt.v;
        const [px, py] = project(gx, gy);
        return `${px.toFixed(1)},${py.toFixed(1)}`;
      });
      out.push(`<polyline points="${pts.join(" ")}" fill="none" stroke="#dc2626" stroke-width="2.5"/>`);
    } else {
      const [dx1, dy1] = project(
        a.x + exaggeration * (da.ux ?? 0),
        a.y + exaggeration * (da.uy ?? 0),
      );
      const [dx2, dy2] = project(
        b.x + exaggeration * (db.ux ?? 0),
        b.y + exaggeration * (db.uy ?? 0),
      );
      out.push(
        `<line x1="${dx1.toFixed(1)}" y1="${dy1.toFixed(1)}" x2="${dx2.toFixed(1)}" y2="${dy2.toFixed(1)}" stroke="#dc2626" stroke-width="2.5"/>`,
      );
    }
  }
  out.push("</svg>");
  return out.join("\n");
}
// Internal-force diagram drawn perpendicular to each 2D element.
export function diagramSvg(model, result, quantity = "M", opts = {}) {
  const width = opts.width ?? 900;
  const height = opts.height ?? 600;
  const { project, scale } = makeProjector(model, width, height);
  let maxVal = 0;
  for (const el of model.elements.values()) {
    const er = result.elementResults.get(el.id);
    for (const pt of er.sample(21))
      maxVal = Math.max(maxVal, Math.abs(pt[quantity] ?? 0));
  }
  const diagramScale =
    opts.scale ?? (maxVal > 0 ? (0.18 * Math.min(width, height)) / maxVal : 1);
  const out = svgHeader(width, height, `${quantity} diagram`);
  for (const el of model.elements.values()) {
    const a = model.nodes.get(el.n1);
    const geo = model.elementGeometry(el);
    const c = geo.dx / geo.L;
    const s = geo.dy / geo.L;
    const [x1, y1] = project(a.x, a.y);
    const b = model.nodes.get(el.n2);
    const [x2, y2] = project(b.x, b.y);
    out.push(
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#111827" stroke-width="2"/>`,
    );
    const er = result.elementResults.get(el.id);
    const pts = er.sample(25).map((pt) => {
      const offset = ((pt[quantity] ?? 0) * diagramScale) / scale;
      const gx = a.x + c * pt.x - s * offset;
      const gy = a.y + s * pt.x + c * offset;
      const [px, py] = project(gx, gy);
      return `${px.toFixed(1)},${py.toFixed(1)}`;
    });
    const polygon = [`${x1.toFixed(1)},${y1.toFixed(1)}`, ...pts, `${x2.toFixed(1)},${y2.toFixed(1)}`];
    out.push(
      `<polygon points="${polygon.join(" ")}" fill="rgba(37,99,235,0.25)" stroke="#2563eb" stroke-width="1.5"/>`,
    );
    const mid = er.sample(3)[1];
    out.push(
      `<text x="${((x1 + x2) / 2).toFixed(1)}" y="${((y1 + y2) / 2 + 14).toFixed(1)}" font-family="monospace" font-size="10" fill="#1d4ed8">${el.id}: ${((mid[quantity] ?? 0) / 1000).toFixed(1)}k</text>`,
    );
  }
  out.push("</svg>");
  return out.join("\n");
}
export function modeShapeSvg(model, mode, opts = {}) {
  const fakeResult = {
    displacements: mode.displacements,
    elementResults: new Map(
      [...model.elements.values()].map((el) => [
        el.id,
        { type: el.type, deflection: null },
      ]),
    ),
  };
  return deformedSvg(model, fakeResult, {
    ...opts,
    title: `mode ${mode.mode} f=${mode.frequencyHz.toFixed(3)}Hz`,
  });
}
// Minimal DXF (ENTITIES section, LINE entities) for CAD interchange.
export function structureDxf(model) {
  const out = ["0", "SECTION", "2", "ENTITIES"];
  for (const el of model.elements.values()) {
    const a = model.nodes.get(el.n1);
    const b = model.nodes.get(el.n2);
    out.push(
      "0", "LINE", "8", el.type === "truss" ? "TRUSS" : "FRAME",
      "10", String(a.x), "20", String(a.y), "30", String(a.z),
      "11", String(b.x), "21", String(b.y), "31", String(b.z),
    );
  }
  out.push("0", "ENDSEC", "0", "EOF");
  return out.join("\n") + "\n";
}
export function textReport(model, result, opts = {}) {
  const lines = [];
  const summary = model.summary();
  lines.push(`Structural analysis report: ${model.name}`);
  lines.push(
    `kind=${summary.kind} nodes=${summary.nodes} elements=${summary.elements} dofs=${summary.dofs} free=${summary.freeDofs}`,
  );
  lines.push(`load case: ${result.loadCase}`);
  lines.push("");
  lines.push("Displacements:");
  for (const node of model.nodes.values()) {
    const disp = result.displacements.get(node.id);
    const parts = model.dofNames.map(
      (d) => `${d}=${disp[d].toExponential(4)}`,
    );
    lines.push(`  ${node.id}: ${parts.join(" ")}`);
  }
  lines.push("");
  lines.push("Reactions:");
  for (const [nodeId, r] of result.reactions) {
    const parts = Object.entries(r).map(([d, v]) => `${d}=${v.toFixed(1)}`);
    lines.push(`  ${nodeId}: ${parts.join(" ")}`);
  }
  lines.push("");
  lines.push("Elements:");
  for (const el of model.elements.values()) {
    const er = result.elementResults.get(el.id);
    const sectionName = el.props.section?.name ?? "-";
    lines.push(
      `  ${el.id} ${el.type} ${sectionName} L=${er.L.toFixed(3)} N=${er.N.toFixed(1)}` +
        (er.maxAbsM !== undefined ? ` |M|max=${er.maxAbsM.toFixed(1)} |V|max=${er.maxAbsV.toFixed(1)}` : ""),
    );
  }
  const eq = result.equilibrium;
  lines.push("");
  lines.push(
    `Equilibrium residual: fx=${eq.residual.fx.toExponential(3)} fy=${eq.residual.fy.toExponential(3)} mz=${eq.residual.mz.toExponential(3)}`,
  );
  if (opts.designChecks) {
    lines.push("");
    lines.push("Design checks:");
    for (const check of opts.designChecks) {
      lines.push(
        `  ${check.element}: governing=${check.governing.name} utilisation=${check.governing.utilisation.toFixed(3)} ${check.ok ? "OK" : "FAIL"}`,
      );
    }
  }
  return lines.join("\n") + "\n";
}
export function utilisationCsv(checks) {
  const rows = [["element", "governing", "utilisation", "status"]];
  for (const check of checks) {
    rows.push([
      check.element,
      check.governing.name,
      check.governing.utilisation.toFixed(4),
      check.ok ? "OK" : "FAIL",
    ]);
  }
  return toCsv(rows);
}
