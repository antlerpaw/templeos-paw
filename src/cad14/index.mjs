// cad14 traffic engineering: network, HCM capacity, signals, queues,
// microscopic (IDM/MOBIL) and macroscopic (LWR/CTM) models, assignment,
// transit / active travel / safety, and CSV/JSON/SVG export.
export * from "./rng.mjs";
export * from "./network.mjs";
export * from "./capacity.mjs";
export * from "./signals.mjs";
export * from "./queues.mjs";
export * from "./macro.mjs";
export * from "./assignment.mjs";
export * from "./micro.mjs";
export * from "./transit.mjs";
export * from "./export.mjs";

import { corridorNetwork, gridNetwork } from "./network.mjs";
import { OdMatrix, frankWolfeAssignment, msaAssignment } from "./assignment.mjs";
import { designWebsterPlan, evaluatePlan, optimiseSignalTiming } from "./signals.mjs";
import { saturationFlow } from "./capacity.mjs";
import { MicroSimulation } from "./micro.mjs";
import { CellTransmissionModel, TriangularFD } from "./macro.mjs";
import { TransitLine, TransitStop } from "./transit.mjs";
import { runAnalyticValidations, networkSvg, linkResultsCsv } from "./export.mjs";

// End-to-end demo: grid assignment + signal design + micro/macro runs.
// Deterministic for a given seed; used by tests and smoke checks.
export function demoScenario(options = {}) {
  const seed = options.seed ?? 42;
  const network = gridNetwork(4, 3, 250, {
    link: { lanes: 2, freeFlowKmh: 50, capacityVehH: 3200 },
  });
  network.generateAllTurns();
  const od = new OdMatrix();
  od.set("n_0_0", "n_3_2", 1400);
  od.set("n_3_2", "n_0_0", 1200);
  od.set("n_0_2", "n_3_0", 900);
  od.set("n_3_0", "n_0_2", 800);
  od.set("n_0_1", "n_3_1", 1600);
  od.set("n_3_1", "n_0_1", 1500);
  const assignment = frankWolfeAssignment(network, od, { maxIterations: 60 });
  const msa = msaAssignment(network, od, { maxIterations: 60 });

  const mainSaturation = saturationFlow({ lanes: 2, pctHeavy: 6, pctLeft: 0.12 });
  const sideSaturation = saturationFlow({ lanes: 1, pctHeavy: 4, pctRight: 0.2 });
  const phaseSpecs = [
    {
      id: "main",
      movements: ["east-through", "west-through"],
      demandVehH: 1500,
      saturationVehH: mainSaturation.total,
      minGreenS: 15,
    },
    {
      id: "side",
      movements: ["north-through", "south-through"],
      demandVehH: 650,
      saturationVehH: sideSaturation.total,
      minGreenS: 10,
      pedWalkS: 7,
      pedClearanceS: 9,
    },
  ];
  const design = designWebsterPlan("demo-junction", phaseSpecs);
  const evaluation = evaluatePlan(design.plan);
  const optimised = optimiseSignalTiming(phaseSpecs);

  const micro = new MicroSimulation({
    lengthM: 500,
    lanes: 2,
    speedLimitKmh: 50,
    demandVehH: 1500,
    seed,
    signal: { cycleS: design.plan.cycleS, greenS: design.plan.phase("main").greenS },
    detectorPositionsM: [250, 480],
  });
  const microResults = micro.run(600);

  const fd = new TriangularFD({ freeFlowKmh: 80, capacityVehH: 3600, jamDensityVehKm: 260 });
  const ctm = new CellTransmissionModel({ fd, cells: 16, cellLengthKm: 0.25 });
  ctm.run(1, (t) => (t < 0.5 ? 3200 : 1800));

  const corridor = corridorNetwork(4, 300, { mainLink: { lanes: 2 } });
  const stops = [0, 1, 2, 3, 4, 5].map(
    (i) =>
      new TransitStop(`stop${i}`, {
        distanceM: i * 450,
        boardingsPerHour: 120 - i * 10,
        alightingsPerHour: 40 + i * 12,
      }),
  );
  const line = new TransitLine("demo-line", stops, { headwayMin: 8 });

  return {
    network,
    od,
    assignment,
    msa,
    design,
    evaluation,
    optimised,
    microResults,
    ctm: {
      totalVehicles: ctm.totalVehicles(),
      cumulativeInVeh: ctm.cumulativeInVeh,
      cumulativeOutVeh: ctm.cumulativeOutVeh,
      totalTravelTimeVehH: ctm.totalTravelTimeVehH(),
    },
    corridor,
    transit: {
      commercialSpeedKmh: line.commercialSpeedKmh({ signals: 5 }),
      fleetRequired: line.fleetRequired({ signals: 5 }),
      capacityPerHour: line.capacityPerHour,
    },
    validation: runAnalyticValidations(),
    svg: networkSvg(network, assignment, { title: "cad14 demo grid", labels: true }),
    csv: linkResultsCsv(assignment),
  };
}

export const CAD14_VERSION = "run23-1.0.0";

export const CAD14_SYSTEMS = [
  "network model (nodes/links/lanes/turns, Dijkstra/A*/Yen)",
  "HCM capacity (saturation factors, freeway, two-lane, TWSC, roundabout)",
  "signal timing (Webster, HCM delay/queues, actuated, green wave, optimisation)",
  "queueing (M/M/1, M/D/1, M/G/1, M/M/c, M/M/1/K, deterministic, shockwaves)",
  "microsimulation (IDM, MOBIL, detectors, trajectories, emissions/noise)",
  "macroscopic flow (fundamental diagrams, LWR Godunov, CTM, MFD)",
  "assignment (BPR/Davidson/conical/Akcelik, AoN, incremental, MSA, Frank-Wolfe, SO)",
  "transit (headway, dwell, bunching, priority), pedestrians and cyclists",
  "safety conflicts (TTC/PET, SPF crash prediction, Nilsson power model)",
  "export (CSV/JSON/SVG) and analytic validation suite",
];
