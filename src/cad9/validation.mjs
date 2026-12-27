// Analytical validation benchmarks: FE results vs closed-form solutions.
import { StructuralModel } from "./model.mjs";
import { beamModel, cantileverModel, portalFrame, roofTruss } from "./builders.mjs";
import { rectSection, steelSection, elementProps } from "./sections.mjs";
import { steelGrade } from "./materials.mjs";

function relErr(computed, exact) {
  if (exact === 0) return Math.abs(computed);
  return Math.abs(computed - exact) / Math.abs(exact);
}
function benchmark(name, computed, exact, tol = 1e-6) {
  const error = relErr(computed, exact);
  return { name, computed, exact, relError: error, tol, pass: error <= tol };
}
const steel = steelGrade("S355");
export function cantileverTipLoad() {
  const sec = steelSection("IPE300");
  const props = elementProps(sec, steel);
  const L = 3;
  const P = 10000;
  const model = cantileverModel(L, props, 4);
  const lc = model.loadCase("tip");
  lc.addNodal(model.tipNode, { uy: -P });
  const result = model.solve("tip");
  const tipDisp = result.displacements.get(model.tipNode).uy;
  const exactDisp = (-P * Math.pow(L, 3)) / (3 * props.E * props.I);
  const rootMoment = Math.abs(result.elementResults.get("E1").sample(2)[0].M);
  return [
    benchmark("cantilever tip deflection", tipDisp, exactDisp, 1e-9),
    benchmark("cantilever root moment", rootMoment, P * L, 1e-9),
    benchmark(
      "cantilever tip rotation",
      result.displacements.get(model.tipNode).rz,
      (-P * L * L) / (2 * props.E * props.I),
      1e-9,
    ),
  ];
}
export function simplySupportedUniform() {
  const sec = steelSection("IPE300");
  const props = elementProps(sec, steel);
  const L = 6;
  const q = 5000;
  const model = beamModel([L], props, { segmentsPerSpan: 8 });
  const lc = model.loadCase("udl");
  for (const elId of model.beamSpanElements[0]) lc.addElement(elId, { wy: -q });
  const result = model.solve("udl");
  const midNode = "N0_4";
  const midDisp = result.displacements.get(midNode).uy;
  const exactDisp = (-5 * q * Math.pow(L, 4)) / (384 * props.E * props.I);
  let maxM = 0;
  for (const er of result.elementResults.values()) maxM = Math.max(maxM, er.maxAbsM);
  const reaction = result.reactions.get("N0").uy;
  return [
    benchmark("SS beam midspan deflection", midDisp, exactDisp, 1e-6),
    benchmark("SS beam max moment", maxM, (q * L * L) / 8, 1e-6),
    benchmark("SS beam reaction", reaction, (q * L) / 2, 1e-9),
  ];
}
export function simplySupportedPointLoad() {
  const sec = steelSection("HEA200");
  const props = elementProps(sec, steel);
  const L = 5;
  const P = 20000;
  const model = beamModel([L], props, { segmentsPerSpan: 2 });
  const lc = model.loadCase("point");
  lc.addNodal("N0_1", { uy: -P });
  const result = model.solve("point");
  const midDisp = result.displacements.get("N0_1").uy;
  const exact = (-P * Math.pow(L, 3)) / (48 * props.E * props.I);
  let maxM = 0;
  for (const er of result.elementResults.values()) maxM = Math.max(maxM, er.maxAbsM);
  return [
    benchmark("SS point load deflection", midDisp, exact, 1e-9),
    benchmark("SS point load moment", maxM, (P * L) / 4, 1e-9),
  ];
}
export function fixedFixedUniform() {
  const sec = steelSection("IPE240");
  const props = elementProps(sec, steel);
  const L = 4;
  const q = 8000;
  const model = new StructuralModel({ kind: "frame2d", name: "ff" });
  model.addNode("A", 0, 0);
  model.addNode("M", L / 2, 0);
  model.addNode("B", L, 0);
  model.addElement({ id: "E1", type: "frame", n1: "A", n2: "M", props });
  model.addElement({ id: "E2", type: "frame", n1: "M", n2: "B", props });
  model.addSupport("A", "fixed");
  model.addSupport("B", "fixed");
  const lc = model.loadCase("udl");
  lc.addElement("E1", { wy: -q });
  lc.addElement("E2", { wy: -q });
  const result = model.solve("udl");
  const midDisp = result.displacements.get("M").uy;
  const exactDisp = (-q * Math.pow(L, 4)) / (384 * props.E * props.I);
  const endMoment = Math.abs(result.elementResults.get("E1").sample(2)[0].M);
  const midMoment = result.elementResults.get("E1").sample(2)[1].M;
  return [
    benchmark("fixed-fixed deflection", midDisp, exactDisp, 1e-6),
    benchmark("fixed-fixed end moment", endMoment, (q * L * L) / 12, 1e-6),
    benchmark("fixed-fixed mid moment", midMoment, (q * L * L) / 24, 1e-6),
  ];
}
export function proppedCantilever() {
  const sec = steelSection("IPE270");
  const props = elementProps(sec, steel);
  const L = 5;
  const q = 6000;
  const model = new StructuralModel({ kind: "frame2d", name: "propped" });
  model.addNode("A", 0, 0);
  model.addNode("B", L, 0);
  model.addElement({ id: "E1", type: "frame", n1: "A", n2: "B", props });
  model.addSupport("A", "fixed");
  model.addSupport("B", ["uy"]);
  const lc = model.loadCase("udl");
  lc.addElement("E1", { wy: -q });
  const result = model.solve("udl");
  const propReaction = result.reactions.get("B").uy;
  const fixedMoment = Math.abs(result.elementResults.get("E1").sample(2)[0].M);
  return [
    benchmark("propped cantilever prop reaction", propReaction, (3 * q * L) / 8, 1e-9),
    benchmark("propped cantilever fixed moment", fixedMoment, (q * L * L) / 8, 1e-9),
  ];
}
export function twoSpanContinuous() {
  const sec = steelSection("IPE300");
  const props = elementProps(sec, steel);
  const L = 5;
  const q = 10000;
  const model = beamModel([L, L], props);
  const lc = model.loadCase("udl");
  for (const span of model.beamSpanElements)
    for (const elId of span) lc.addElement(elId, { wy: -q });
  const result = model.solve("udl");
  const middleReaction = result.reactions.get(model.beamSupportNodes[1]).uy;
  const endReaction = result.reactions.get(model.beamSupportNodes[0]).uy;
  const supportMoment = result.elementResults.get("B0_1").sample(2)[1].M;
  return [
    benchmark("two-span middle reaction", middleReaction, 1.25 * q * L, 1e-9),
    benchmark("two-span end reaction", endReaction, 0.375 * q * L, 1e-9),
    benchmark("two-span support moment", supportMoment, (-q * L * L) / 8, 1e-9),
  ];
}
export function trussDeterminate() {
  const sec = steelSection("SHS60x5");
  const props = elementProps(sec, steel);
  const model = new StructuralModel({ kind: "truss2d", name: "king-post" });
  model.addNode("A", 0, 0);
  model.addNode("B", 4, 0);
  model.addNode("C", 2, 2);
  model.addElement({ id: "AB", type: "truss", n1: "A", n2: "B", props });
  model.addElement({ id: "AC", type: "truss", n1: "A", n2: "C", props });
  model.addElement({ id: "BC", type: "truss", n1: "B", n2: "C", props });
  model.addSupport("A", ["ux", "uy"]);
  model.addSupport("B", ["uy"]);
  const P = 10000;
  const lc = model.loadCase("apex");
  lc.addNodal("C", { uy: -P });
  const result = model.solve("apex");
  const diagForce = result.elementResults.get("AC").N;
  const chordForce = result.elementResults.get("AB").N;
  const expectedDiag = (-P / 2) * Math.SQRT2;
  const expectedChord = P / 2;
  return [
    benchmark("truss diagonal force", diagForce, expectedDiag, 1e-9),
    benchmark("truss chord force", chordForce, expectedChord, 1e-9),
    benchmark("truss reaction", result.reactions.get("A").uy, P / 2, 1e-9),
  ];
}
export function portalFrameSway() {
  const sec = steelSection("HEA200");
  const props = elementProps(sec, steel);
  const model = portalFrame({ span: 6, height: 4, columnProps: props, beamProps: props });
  const H = 10000;
  const lc = model.loadCase("wind");
  lc.addNodal("B", { ux: H });
  const result = model.solve("wind");
  const equilibriumResidual = Math.abs(result.equilibrium.residual.fx);
  const swayB = result.displacements.get("B").ux;
  const swayC = result.displacements.get("C").ux;
  return [
    benchmark("portal equilibrium fx", equilibriumResidual, 0, 1e-6),
    benchmark("portal beam axial rigidity sway diff", Math.abs(swayB - swayC) / Math.abs(swayB), 0, 0.02),
    {
      name: "portal sway positive",
      computed: swayB,
      exact: swayB,
      relError: swayB > 0 ? 0 : 1,
      tol: 0,
      pass: swayB > 0,
    },
  ];
}
export function columnBuckling() {
  const sec = steelSection("HEA200");
  const props = elementProps(sec, steel);
  const L = 4;
  const segments = 8;
  const model = new StructuralModel({ kind: "frame2d", name: "column" });
  for (let i = 0; i <= segments; i++) {
    model.addNode(`N${i}`, 0, (L * i) / segments);
    if (i > 0)
      model.addElement({ id: `E${i}`, type: "frame", n1: `N${i - 1}`, n2: `N${i}`, props });
  }
  model.addSupport("N0", ["ux", "uy"]);
  model.addSupport(`N${segments}`, ["ux"]);
  const lc = model.loadCase("axial");
  lc.addNodal(`N${segments}`, { uy: -1000 });
  const buckling = model.bucklingAnalysis("axial");
  const criticalLoad = buckling.criticalFactor * 1000;
  const euler = (Math.PI * Math.PI * props.E * props.I) / (L * L);
  return [benchmark("pinned column Euler load", criticalLoad, euler, 0.01)];
}
export function cantileverFrequency() {
  const sec = rectSection(0.1, 0.2);
  const props = elementProps(sec, { ...steel, density: 7850 });
  const L = 2;
  const model = cantileverModel(L, props, 8);
  const modal = model.modalAnalysis({ modes: 3 });
  const beta1 = 1.875104;
  const omegaExact =
    beta1 * beta1 * Math.sqrt((props.E * props.I) / (props.density * props.A * Math.pow(L, 4)));
  const fExact = omegaExact / (2 * Math.PI);
  return [
    benchmark("cantilever first frequency", modal.modes[0].frequencyHz, fExact, 0.01),
    {
      name: "cantilever mode ordering",
      computed: modal.modes[1].frequencyHz,
      exact: modal.modes[0].frequencyHz,
      relError: modal.modes[1].frequencyHz > modal.modes[0].frequencyHz ? 0 : 1,
      tol: 0,
      pass: modal.modes[1].frequencyHz > modal.modes[0].frequencyHz,
    },
  ];
}
export function ssBeamFrequency() {
  const sec = steelSection("IPE200");
  const props = elementProps(sec, steel);
  const L = 6;
  const model = beamModel([L], props, { segmentsPerSpan: 10 });
  const modal = model.modalAnalysis({ modes: 2 });
  const omegaExact =
    Math.PI * Math.PI * Math.sqrt((props.E * props.I) / (props.density * props.A * Math.pow(L, 4)));
  return [
    benchmark(
      "SS beam first frequency",
      modal.modes[0].frequencyHz,
      omegaExact / (2 * Math.PI),
      0.01,
    ),
  ];
}
export function axialBarElongation() {
  const sec = steelSection("CHS88.9x5");
  const props = elementProps(sec, steel);
  const model = new StructuralModel({ kind: "truss2d", name: "bar" });
  model.addNode("A", 0, 0);
  model.addNode("B", 3, 0);
  model.addElement({ id: "AB", type: "truss", n1: "A", n2: "B", props });
  model.addSupport("A", ["ux", "uy"]);
  model.addSupport("B", ["uy"]);
  const P = 50000;
  const lc = model.loadCase("tension");
  lc.addNodal("B", { ux: P });
  const result = model.solve("tension");
  const elongation = result.displacements.get("B").ux;
  const exact = (P * 3) / (props.E * props.A);
  return [benchmark("axial bar elongation", elongation, exact, 1e-9)];
}
export function thermalExpansionFree() {
  const sec = steelSection("IPE200");
  const props = elementProps(sec, steel);
  const model = beamModel([5], props);
  const lc = model.loadCase("thermal");
  lc.addElement("B0_1", { deltaT: 30 });
  const result = model.solve("thermal");
  const endDisp = result.displacements.get("N0_1").ux;
  const exact = props.alphaT * 30 * 5;
  const axial = Math.abs(result.elementResults.get("B0_1").N);
  return [
    benchmark("free thermal expansion", endDisp, exact, 1e-9),
    benchmark("free thermal force zero", axial, 0, 1e-3),
  ];
}
export function thermalRestrained() {
  const sec = steelSection("IPE200");
  const props = elementProps(sec, steel);
  const model = new StructuralModel({ kind: "frame2d", name: "restrained" });
  model.addNode("A", 0, 0);
  model.addNode("B", 5, 0);
  model.addElement({ id: "E1", type: "frame", n1: "A", n2: "B", props });
  model.addSupport("A", "fixed");
  model.addSupport("B", "fixed");
  const lc = model.loadCase("thermal");
  lc.addElement("E1", { deltaT: 30 });
  const result = model.solve("thermal");
  const N = result.elementResults.get("E1").N;
  const exact = -props.E * props.A * props.alphaT * 30;
  return [benchmark("restrained thermal force", N, exact, 1e-9)];
}
export function settlementBenchmark() {
  const sec = steelSection("IPE300");
  const props = elementProps(sec, steel);
  const L = 6;
  const delta = 0.01;
  const model = new StructuralModel({ kind: "frame2d", name: "settlement" });
  model.addNode("A", 0, 0);
  model.addNode("B", L, 0);
  model.addElement({ id: "E1", type: "frame", n1: "A", n2: "B", props });
  model.addSupport("A", "fixed");
  model.addSupport("B", { ux: 0, uy: -delta, rz: 0 });
  const lc = model.loadCase("settlement");
  const result = model.solve("settlement");
  const endMoment = Math.abs(result.elementResults.get("E1").sample(2)[0].M);
  const exact = (6 * props.E * props.I * delta) / (L * L);
  return [benchmark("fixed-fixed settlement moment", endMoment, exact, 1e-9)];
}
export function roofTrussEquilibrium() {
  const sec = steelSection("SHS80x5");
  const props = elementProps(sec, steel);
  const model = roofTruss({ span: 12, height: 3, panels: 6, chordProps: props });
  const lc = model.loadCase("snow");
  for (const nodeId of model.topNodes.slice(1, -1)) lc.addNodal(nodeId, { uy: -5000 });
  const result = model.solve("snow");
  const totalReaction =
    result.reactions.get("B0").uy + result.reactions.get("B6").uy;
  return [
    benchmark("roof truss vertical equilibrium", totalReaction, 25000, 1e-9),
    benchmark(
      "roof truss horizontal reaction",
      Math.abs(result.reactions.get("B0").ux),
      0,
      1e-6,
    ),
  ];
}
export function runAllBenchmarks() {
  const groups = [
    cantileverTipLoad(),
    simplySupportedUniform(),
    simplySupportedPointLoad(),
    fixedFixedUniform(),
    proppedCantilever(),
    twoSpanContinuous(),
    trussDeterminate(),
    portalFrameSway(),
    columnBuckling(),
    cantileverFrequency(),
    ssBeamFrequency(),
    axialBarElongation(),
    thermalExpansionFree(),
    thermalRestrained(),
    settlementBenchmark(),
    roofTrussEquilibrium(),
  ];
  const all = groups.flat();
  return {
    benchmarks: all,
    passed: all.filter((b) => b.pass).length,
    total: all.length,
    allPass: all.every((b) => b.pass),
    maxRelError: Math.max(...all.map((b) => b.relError)),
  };
}
export function benchmarkReport() {
  const { benchmarks, passed, total } = runAllBenchmarks();
  const lines = [`Validation: ${passed}/${total} benchmarks pass`];
  for (const b of benchmarks) {
    lines.push(
      `  ${b.pass ? "PASS" : "FAIL"} ${b.name}: computed=${b.computed.toExponential(6)} exact=${b.exact.toExponential(6)} relErr=${b.relError.toExponential(2)}`,
    );
  }
  return lines.join("\n");
}
