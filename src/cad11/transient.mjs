import {
  G, HydraulicsError, clamp, integrateOde, requireFinite, requireNonNegative,
  requirePositive,
} from "./core.mjs";
import { frictionFactorColebrook, normalizePipe } from "./pipes.mjs";

export const PIPE_ELASTIC_MODULUS_PA = Object.freeze({
  steel: 200e9,
  ductileIron: 165e9,
  castIron: 100e9,
  pvc: 3.0e9,
  hdpe: 1.0e9,
  pe: 1.0e9,
  copper: 120e9,
  concrete: 30e9,
  grp: 12e9,
  asbestosCement: 25e9,
});
export function waveSpeed({ diameter, wallThickness, material = "steel", bulkModulusPa = 2.15e9, density = 998.2, restraintFactor = 1, elasticModulusPa = null }) {
  requirePositive(diameter, "diameter");
  requirePositive(wallThickness, "wallThickness");
  requirePositive(bulkModulusPa, "bulkModulusPa");
  requirePositive(density, "density");
  const modulus = elasticModulusPa ?? PIPE_ELASTIC_MODULUS_PA[material];
  if (modulus === undefined) throw new HydraulicsError(`unknown pipe material for wave speed: ${material}`, "VALIDATION");
  const rigidSpeed = Math.sqrt(bulkModulusPa / density);
  const denominator = 1 + (bulkModulusPa / modulus) * (diameter / wallThickness) * restraintFactor;
  return {
    waveSpeed: rigidSpeed / Math.sqrt(denominator),
    rigidPipeWaveSpeed: rigidSpeed,
    elasticModulusPa: modulus,
    diameterToThickness: diameter / wallThickness,
  };
}
export function joukowskyHeadRise({ waveSpeed: a, velocityChange }) {
  requirePositive(a, "waveSpeed");
  requireFinite(velocityChange, "velocityChange");
  return (a * velocityChange) / G;
}
export function joukowskyPressureRise({ waveSpeed: a, velocityChange, density = 998.2 }) {
  requirePositive(a, "waveSpeed");
  return density * a * velocityChange;
}
export function criticalClosureTime(length, a) {
  requirePositive(length, "length");
  requirePositive(a, "waveSpeed");
  return (2 * length) / a;
}
export function closureClassification({ length, waveSpeed: a, closureTime }) {
  const critical = criticalClosureTime(length, a);
  return {
    criticalTime: critical,
    closureTime,
    ratio: closureTime / critical,
    rapid: closureTime <= critical,
    classification: closureTime <= critical ? "rapid (full Joukowsky)" : "slow (partial surge)",
  };
}
export function slowClosureHeadRise({ length, velocity, closureTime }) {
  requirePositive(length, "length");
  requirePositive(closureTime, "closureTime");
  return (2 * length * Math.abs(velocity)) / (G * closureTime);
}
export function michaudHeadRise({ length, velocity, closureTime }) {
  return slowClosureHeadRise({ length, velocity, closureTime });
}
export function allieviParameter({ length, velocity, waveSpeed: a, staticHead }) {
  requirePositive(staticHead, "staticHead");
  return (a * Math.abs(velocity)) / (2 * G * staticHead);
}
export function valveClosureLaw(type, closureTime) {
  requirePositive(closureTime, "closureTime");
  const laws = {
    linear: (t) => clamp(1 - t / closureTime, 0, 1),
    quickOpening: (t) => clamp(1 - (t / closureTime) ** 0.5, 0, 1),
    slowFinal: (t) => clamp(1 - (t / closureTime) ** 2, 0, 1),
    twoStage: (t) => {
      const f = clamp(t / closureTime, 0, 1);
      return f < 0.7 ? 1 - 0.5 * (f / 0.7) : 0.5 * (1 - (f - 0.7) / 0.3);
    },
    instant: (t) => (t <= 0 ? 1 : 0),
  };
  const law = laws[type];
  if (!law) throw new HydraulicsError(`unknown valve closure law: ${type}`, "VALIDATION");
  return law;
}
export function methodOfCharacteristics({
  length,
  diameter,
  roughness = 0.000045,
  reservoirHead,
  initialFlow,
  waveSpeed: a,
  duration,
  reaches = 20,
  valveLaw = null,
  closureTime = 1,
  closureType = "linear",
  downstreamHead = null,
  nu = 1.004e-6,
  density = 998.2,
  vapourPressureHead = -10.1,
}) {
  requirePositive(length, "length");
  requirePositive(diameter, "diameter");
  requirePositive(a, "waveSpeed");
  requirePositive(duration, "duration");
  requirePositive(reaches, "reaches");
  const area = (Math.PI * diameter ** 2) / 4;
  const dx = length / reaches;
  const dt = dx / a;
  const steps = Math.ceil(duration / dt);
  const initialVelocity = initialFlow / area;
  const reynolds = (Math.abs(initialVelocity) * diameter) / nu;
  const friction = reynolds > 0 ? frictionFactorColebrook(reynolds, roughness / diameter) : 0;
  const resistance = (friction * dx) / (2 * G * diameter * area ** 2);
  const impedance = a / (G * area);
  const law = valveLaw ?? valveClosureLaw(closureType, closureTime);
  let heads = new Array(reaches + 1);
  let flows = new Array(reaches + 1);
  for (let i = 0; i <= reaches; i++) {
    const frictionDrop = resistance * initialFlow * Math.abs(initialFlow) * i;
    heads[i] = reservoirHead - frictionDrop;
    flows[i] = initialFlow;
  }
  const initialValveHead = heads[reaches];
  const valveCoefficient = initialFlow !== 0 && initialValveHead > 0
    ? initialFlow / Math.sqrt(initialValveHead)
    : 0;
  const history = [];
  const envelope = heads.map((h, i) => ({ chainage: i * dx, maxHead: h, minHead: h }));
  let cavitationDetected = false;
  let maxHead = Math.max(...heads);
  let minHead = Math.min(...heads);
  const record = (time) => {
    history.push({
      time,
      valveHead: heads[reaches],
      valveFlow: flows[reaches],
      midHead: heads[Math.floor(reaches / 2)],
      reservoirFlow: flows[0],
    });
  };
  record(0);
  for (let step = 1; step <= steps; step++) {
    const time = step * dt;
    const newHeads = new Array(reaches + 1);
    const newFlows = new Array(reaches + 1);
    newHeads[0] = reservoirHead;
    const cp0 = heads[1] - impedance * flows[1] + resistance * flows[1] * Math.abs(flows[1]);
    newFlows[0] = (newHeads[0] - cp0) / impedance;
    for (let i = 1; i < reaches; i++) {
      const cp = heads[i - 1] + impedance * flows[i - 1] - resistance * flows[i - 1] * Math.abs(flows[i - 1]);
      const cm = heads[i + 1] - impedance * flows[i + 1] + resistance * flows[i + 1] * Math.abs(flows[i + 1]);
      newHeads[i] = 0.5 * (cp + cm);
      newFlows[i] = (cp - cm) / (2 * impedance);
    }
    const cpValve = heads[reaches - 1] + impedance * flows[reaches - 1]
      - resistance * flows[reaches - 1] * Math.abs(flows[reaches - 1]);
    if (downstreamHead !== null && downstreamHead !== undefined) {
      newHeads[reaches] = downstreamHead;
      newFlows[reaches] = (cpValve - newHeads[reaches]) / impedance;
    } else {
      const opening = law(time);
      const cv = valveCoefficient * opening;
      if (cv <= 1e-14) {
        newFlows[reaches] = 0;
        newHeads[reaches] = cpValve;
      } else {
        const discriminant = (impedance * cv) ** 2 + 4 * cpValve;
        if (discriminant < 0) {
          newHeads[reaches] = vapourPressureHead;
          newFlows[reaches] = (cpValve - newHeads[reaches]) / impedance;
          cavitationDetected = true;
        } else {
          const sqrtH = 0.5 * (-impedance * cv + Math.sqrt((impedance * cv) ** 2 + 4 * Math.max(cpValve, 0)));
          newHeads[reaches] = sqrtH ** 2;
          newFlows[reaches] = cv * sqrtH;
        }
      }
    }
    heads = newHeads;
    flows = newFlows;
    for (let i = 0; i <= reaches; i++) {
      if (heads[i] > envelope[i].maxHead) envelope[i].maxHead = heads[i];
      if (heads[i] < envelope[i].minHead) envelope[i].minHead = heads[i];
      if (heads[i] < vapourPressureHead) cavitationDetected = true;
    }
    maxHead = Math.max(maxHead, ...heads);
    minHead = Math.min(minHead, ...heads);
    record(time);
  }
  return {
    dt,
    dx,
    steps,
    frictionFactor: friction,
    impedance,
    initialVelocity,
    initialValveHead,
    maxHead,
    minHead,
    maxPressurePa: maxHead * density * G,
    minPressurePa: minHead * density * G,
    cavitationDetected,
    envelope,
    history,
    finalHeads: heads,
    finalFlows: flows,
  };
}
export function rigidColumnSurge({ length, diameter, initialVelocity, closureTime, staticHead }) {
  requirePositive(length, "length");
  requirePositive(closureTime, "closureTime");
  const deceleration = initialVelocity / closureTime;
  const inertiaHead = (length * deceleration) / G;
  return {
    inertiaHead,
    maxHead: staticHead + inertiaHead,
    deceleration,
  };
}
export function surgeTankOscillation({ tunnelLength, tunnelArea, tankArea, initialFlow, frictionResistance = 0, duration = 600, dt = 1 }) {
  requirePositive(tunnelLength, "tunnelLength");
  requirePositive(tunnelArea, "tunnelArea");
  requirePositive(tankArea, "tankArea");
  const period = 2 * Math.PI * Math.sqrt((tunnelLength * tankArea) / (G * tunnelArea));
  const deriv = (t, y) => {
    const [level, velocity] = y;
    const frictionHead = frictionResistance * velocity * Math.abs(velocity);
    const dvdt = (G / tunnelLength) * (-level - frictionHead);
    const dzdt = (tunnelArea / tankArea) * velocity;
    return [dzdt, dvdt];
  };
  const initialVelocity = initialFlow / tunnelArea;
  const integrated = integrateOde(deriv, 0, [0, initialVelocity], duration, dt);
  const levels = integrated.states.map((s) => s[0]);
  return {
    period,
    maxLevel: Math.max(...levels),
    minLevel: Math.min(...levels),
    thomaArea: (tunnelLength * tunnelArea) / (2 * G * Math.max(frictionResistance, 1e-9) * 10),
    times: integrated.times,
    levels,
    velocities: integrated.states.map((s) => s[1]),
  };
}
export function airVesselSizing({ flow, velocityChange, allowableHeadRise, staticHead, polytropicExponent = 1.2 }) {
  requirePositive(allowableHeadRise, "allowableHeadRise");
  requirePositive(staticHead, "staticHead");
  const kineticProxy = flow * Math.abs(velocityChange);
  const volume = (kineticProxy * staticHead) / (G * allowableHeadRise * polytropicExponent) * 10;
  return {
    estimatedVolumeM3: volume,
    polytropicExponent,
    note: "preliminary sizing only; verify with full MOC model including vessel connection losses",
  };
}
export function pumpTripSurgeEstimate({ length, diameter, flow, waveSpeed: a, staticHead, pumpInertiaTime = 2 }) {
  const area = (Math.PI * diameter ** 2) / 4;
  const velocity = flow / area;
  const fullJoukowsky = joukowskyHeadRise({ waveSpeed: a, velocityChange: velocity });
  const rundownFactor = clamp(criticalClosureTime(length, a) / Math.max(pumpInertiaTime, 0.1), 0.1, 1);
  return {
    velocity,
    fullJoukowskyHead: fullJoukowsky,
    estimatedDownSurge: fullJoukowsky * rundownFactor,
    minHead: staticHead - fullJoukowsky * rundownFactor,
    rundownFactor,
  };
}
export function checkValveSlam({ reverseVelocity, waveSpeed: a, density = 998.2 }) {
  requireNonNegative(reverseVelocity, "reverseVelocity");
  return {
    headRise: joukowskyHeadRise({ waveSpeed: a, velocityChange: reverseVelocity }),
    pressureRisePa: joukowskyPressureRise({ waveSpeed: a, velocityChange: reverseVelocity, density }),
    severity: reverseVelocity < 0.3 ? "low" : reverseVelocity < 1 ? "moderate" : "severe",
  };
}
export function transientEnvelopeCheck(envelope, pipeProfile, pressureClassBar) {
  if (!Array.isArray(envelope) || !Array.isArray(pipeProfile)) {
    throw new HydraulicsError("envelope and pipeProfile must be arrays", "VALIDATION");
  }
  const ratingHead = (pressureClassBar * 1e5) / (998.2 * G);
  const rows = envelope.map((point, i) => {
    const elevation = pipeProfile[Math.min(i, pipeProfile.length - 1)]?.elevation ?? 0;
    const maxPressureHead = point.maxHead - elevation;
    const minPressureHead = point.minHead - elevation;
    return {
      chainage: point.chainage,
      elevation,
      maxPressureHead,
      minPressureHead,
      overPressure: maxPressureHead > ratingHead,
      vacuumRisk: minPressureHead < -8,
    };
  });
  return {
    ratingHead,
    rows,
    anyOverPressure: rows.some((r) => r.overPressure),
    anyVacuumRisk: rows.some((r) => r.vacuumRisk),
  };
}
export function waveReflectionCoefficient(impedanceIn, impedanceOut) {
  requirePositive(impedanceIn, "impedanceIn");
  requirePositive(impedanceOut, "impedanceOut");
  return (impedanceOut - impedanceIn) / (impedanceOut + impedanceIn);
}
export function pipeImpedance({ waveSpeed: a, diameter }) {
  requirePositive(a, "waveSpeed");
  requirePositive(diameter, "diameter");
  const area = (Math.PI * diameter ** 2) / 4;
  return a / (G * area);
}
export function junctionReflection(pipes) {
  const impedances = pipes.map((p) => pipeImpedance(p));
  const conductance = impedances.reduce((s, z) => s + 1 / z, 0);
  return {
    impedances,
    equivalentImpedance: 1 / conductance,
    reflectionForFirst: (1 / conductance - impedances[0]) / (1 / conductance + impedances[0]),
  };
}
export function requiredClosureTime({ length, velocity, allowableHeadRise }) {
  requirePositive(length, "length");
  requirePositive(allowableHeadRise, "allowableHeadRise");
  const slowTime = (2 * length * Math.abs(velocity)) / (G * allowableHeadRise);
  return { minimumClosureTime: slowTime, note: "Michaud slow-closure estimate" };
}
export function flywheelInertiaRequired({ pumpPowerKw, rpm, allowableSpeedDropFraction = 0.2, rundownTime = 5 }) {
  requirePositive(pumpPowerKw, "pumpPowerKw");
  requirePositive(rpm, "rpm");
  const omega = (rpm * 2 * Math.PI) / 60;
  const energy = pumpPowerKw * 1000 * rundownTime;
  const inertia = (2 * energy) / (omega ** 2 * (1 - (1 - allowableSpeedDropFraction) ** 2));
  return { momentOfInertiaKgM2: inertia, omega, storedEnergyJ: 0.5 * inertia * omega ** 2 };
}
