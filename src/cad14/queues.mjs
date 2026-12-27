// Queueing theory and deterministic queue (cumulative curve) analysis.
// Rates are vehicles per hour unless a function says otherwise; waiting
// times are returned in seconds for direct use in delay studies.
import { assertNonNegative, assertPositive, clamp } from "./rng.mjs";

function checkStable(lambda, mu, servers = 1) {
  assertNonNegative("lambda", lambda);
  assertPositive("mu", mu);
  return lambda / (servers * mu);
}

// M/M/1: Poisson arrivals, exponential service, one server.
export function mm1(lambdaVehH, muVehH) {
  const rho = checkStable(lambdaVehH, muVehH);
  if (rho >= 1) {
    return { rho, stable: false, meanQueueVeh: Infinity, meanSystemVeh: Infinity, meanWaitS: Infinity, meanSystemTimeS: Infinity, p0: 0 };
  }
  const meanSystem = rho / (1 - rho);
  const meanQueue = (rho * rho) / (1 - rho);
  return {
    rho,
    stable: true,
    meanQueueVeh: meanQueue,
    meanSystemVeh: meanSystem,
    meanWaitS: (meanQueue / lambdaVehH) * 3600,
    meanSystemTimeS: (meanSystem / lambdaVehH) * 3600,
    p0: 1 - rho,
    utilisation: rho,
  };
}

export function mm1QueueProbability(lambdaVehH, muVehH, n) {
  const rho = checkStable(lambdaVehH, muVehH);
  if (rho >= 1) return 0;
  return (1 - rho) * Math.pow(rho, n);
}

export function mm1WaitPercentileS(lambdaVehH, muVehH, percentile) {
  const rho = checkStable(lambdaVehH, muVehH);
  if (rho >= 1) return Infinity;
  const q = clamp(percentile, 0, 99.999) / 100;
  // P(Wq > t) = rho * exp(-(mu-lambda) t), t in hours.
  if (q <= 1 - rho) return 0;
  const tHours = -Math.log((1 - q) / rho) / (muVehH - lambdaVehH);
  return tHours * 3600;
}

// M/D/1: deterministic service (e.g. saturation discharge headways).
export function md1(lambdaVehH, muVehH) {
  const rho = checkStable(lambdaVehH, muVehH);
  if (rho >= 1) {
    return { rho, stable: false, meanQueueVeh: Infinity, meanWaitS: Infinity };
  }
  const meanQueue = (rho * rho) / (2 * (1 - rho));
  return {
    rho,
    stable: true,
    meanQueueVeh: meanQueue,
    meanSystemVeh: meanQueue + rho,
    meanWaitS: lambdaVehH > 0 ? (meanQueue / lambdaVehH) * 3600 : 0,
    meanSystemTimeS: (1 / (muVehH - lambdaVehH) + rho / (2 * muVehH * (1 - rho))) * 3600,
  };
}

// M/G/1 Pollaczek-Khinchine with service-time coefficient of variation.
export function mg1(lambdaVehH, muVehH, serviceCv = 1) {
  const rho = checkStable(lambdaVehH, muVehH);
  if (rho >= 1) return { rho, stable: false, meanQueueVeh: Infinity, meanWaitS: Infinity };
  const meanQueue = (rho * rho * (1 + serviceCv * serviceCv)) / (2 * (1 - rho));
  return {
    rho,
    stable: true,
    meanQueueVeh: meanQueue,
    meanWaitS: lambdaVehH > 0 ? (meanQueue / lambdaVehH) * 3600 : 0,
  };
}

// Erlang B (loss) and Erlang C (delay) for c servers.
export function erlangB(trafficErlangs, servers) {
  assertNonNegative("trafficErlangs", trafficErlangs);
  if (!Number.isInteger(servers) || servers < 1) throw new RangeError("servers");
  let b = 1;
  for (let n = 1; n <= servers; n++) {
    b = (trafficErlangs * b) / (n + trafficErlangs * b);
  }
  return b;
}

export function erlangC(trafficErlangs, servers) {
  const rho = trafficErlangs / servers;
  if (rho >= 1) return 1;
  const b = erlangB(trafficErlangs, servers);
  return b / (1 - rho * (1 - b));
}

export function mmc(lambdaVehH, muVehH, servers) {
  const rho = checkStable(lambdaVehH, muVehH, servers);
  const offered = lambdaVehH / muVehH;
  if (rho >= 1) {
    return { rho, stable: false, meanQueueVeh: Infinity, meanWaitS: Infinity, probWait: 1 };
  }
  const probWait = erlangC(offered, servers);
  const meanQueue = (probWait * rho) / (1 - rho);
  return {
    rho,
    stable: true,
    offeredErlangs: offered,
    probWait,
    meanQueueVeh: meanQueue,
    meanSystemVeh: meanQueue + offered,
    meanWaitS: lambdaVehH > 0 ? (meanQueue / lambdaVehH) * 3600 : 0,
    meanSystemTimeS: lambdaVehH > 0 ? ((meanQueue + offered) / lambdaVehH) * 3600 : 0,
  };
}

// Finite storage M/M/1/K: blocking probability when the link is full.
export function mm1k(lambdaVehH, muVehH, capacityVeh) {
  const rho = checkStable(lambdaVehH, muVehH);
  if (!Number.isInteger(capacityVeh) || capacityVeh < 1) {
    throw new RangeError("capacityVeh must be a positive integer");
  }
  let p0;
  if (Math.abs(rho - 1) < 1e-12) p0 = 1 / (capacityVeh + 1);
  else p0 = (1 - rho) / (1 - Math.pow(rho, capacityVeh + 1));
  const blocking = p0 * Math.pow(rho, capacityVeh);
  const effectiveLambda = lambdaVehH * (1 - blocking);
  let meanSystem;
  if (Math.abs(rho - 1) < 1e-12) meanSystem = capacityVeh / 2;
  else {
    meanSystem =
      rho / (1 - rho) -
      ((capacityVeh + 1) * Math.pow(rho, capacityVeh + 1)) /
        (1 - Math.pow(rho, capacityVeh + 1));
  }
  return {
    rho,
    p0,
    blockingProbability: blocking,
    effectiveArrivalVehH: effectiveLambda,
    meanSystemVeh: meanSystem,
    meanWaitS: effectiveLambda > 0 ? (meanSystem / effectiveLambda) * 3600 : 0,
  };
}

// Deterministic bottleneck queue from piecewise-constant demand.
// demandProfile: [{durationS, rateVehH}]; capacity may also vary.
export function deterministicQueue(demandProfile, capacityVehH, options = {}) {
  const dt = options.dtS ?? 5;
  const totalS = demandProfile.reduce((acc, seg) => acc + seg.durationS, 0);
  const series = [];
  let queue = options.initialQueueVeh ?? 0;
  let totalDelayVehS = 0;
  let maxQueue = queue;
  let arrivals = 0;
  let departures = 0;
  let segmentIndex = 0;
  let segmentElapsed = 0;
  for (let t = 0; t < totalS; t += dt) {
    while (
      segmentIndex < demandProfile.length &&
      segmentElapsed >= demandProfile[segmentIndex].durationS
    ) {
      segmentElapsed -= demandProfile[segmentIndex].durationS;
      segmentIndex += 1;
    }
    const segment = demandProfile[Math.min(segmentIndex, demandProfile.length - 1)];
    const arrivalRate = segment.rateVehH / 3600;
    const capacityRate =
      (typeof capacityVehH === "function" ? capacityVehH(t) : capacityVehH) / 3600;
    const arriving = arrivalRate * dt;
    const served = Math.min(queue + arriving, capacityRate * dt);
    queue = queue + arriving - served;
    arrivals += arriving;
    departures += served;
    totalDelayVehS += queue * dt;
    maxQueue = Math.max(maxQueue, queue);
    segmentElapsed += dt;
    if (options.recordSeries) {
      series.push({ tS: t + dt, queueVeh: queue, arrivals, departures });
    }
  }
  // Drain time after demand ends.
  const drainCapacity =
    (typeof capacityVehH === "function" ? capacityVehH(totalS) : capacityVehH) / 3600;
  const drainS = drainCapacity > 0 ? queue / drainCapacity : Infinity;
  if (Number.isFinite(drainS)) totalDelayVehS += 0.5 * queue * drainS;
  return {
    maxQueueVeh: maxQueue,
    finalQueueVeh: queue,
    drainTimeS: drainS,
    totalDelayVehH: totalDelayVehS / 3600,
    avgDelayPerVehS: arrivals > 0 ? totalDelayVehS / arrivals : 0,
    arrivalsVeh: arrivals,
    departuresVeh: departures,
    series,
  };
}

// Cumulative arrival/departure curves for a signalised approach with
// uniform arrivals and saturation discharge during green.
export function signalQueueCurve(options) {
  const cycleS = options.cycleS;
  const greenS = options.greenS;
  const arrivalRate = options.volumeVehH / 3600;
  const dischargeRate = options.saturationVehH / 3600;
  const cycles = options.cycles ?? 3;
  const dt = options.dtS ?? 1;
  let queue = options.initialQueueVeh ?? 0;
  let delayVehS = 0;
  let maxQueue = queue;
  let arrivals = 0;
  const series = [];
  const totalS = cycleS * cycles;
  for (let t = 0; t < totalS; t += dt) {
    const inCycle = t % cycleS;
    const isGreen = inCycle >= cycleS - greenS; // red first, then green
    const arriving = arrivalRate * dt;
    const capacity = isGreen ? dischargeRate * dt : 0;
    const served = Math.min(queue + arriving, capacity);
    queue = queue + arriving - served;
    arrivals += arriving;
    delayVehS += queue * dt;
    maxQueue = Math.max(maxQueue, queue);
    if (options.recordSeries) series.push({ tS: t + dt, queueVeh: queue, isGreen });
  }
  return {
    maxQueueVeh: maxQueue,
    residualQueueVeh: queue,
    avgDelayPerVehS: arrivals > 0 ? delayVehS / arrivals : 0,
    totalDelayVehH: delayVehS / 3600,
    arrivalsVeh: arrivals,
    series,
  };
}

// Vertical (point) queue vs spatial queue with shockwave speed.
export function spatialQueueLengthVeh(queueVeh, jamDensityVehKm, lanes = 1) {
  assertPositive("jamDensityVehKm", jamDensityVehKm);
  return (queueVeh / (jamDensityVehKm * lanes)) * 1000;
}

export function shockwaveSpeedKmh(stateA, stateB) {
  // w = (qB - qA) / (kB - kA), flows veh/h, densities veh/km.
  const dk = stateB.densityVehKm - stateA.densityVehKm;
  if (Math.abs(dk) < 1e-9) return 0;
  return (stateB.flowVehH - stateA.flowVehH) / dk;
}

export function queueDischargeWave(options) {
  const saturationFlow = options.saturationVehH;
  const jamDensity = options.jamDensityVehKm;
  const capacityDensity = saturationFlow / options.capacitySpeedKmh;
  const wave = shockwaveSpeedKmh(
    { flowVehH: 0, densityVehKm: jamDensity },
    { flowVehH: saturationFlow, densityVehKm: capacityDensity },
  );
  const queueLengthM = options.queueLengthM ?? 100;
  return {
    waveSpeedKmh: wave,
    timeToReachBackS: Math.abs(wave) > 0 ? queueLengthM / (Math.abs(wave) / 3.6) : Infinity,
  };
}

export function spillbackRisk(queueLengthM, linkLengthM) {
  assertPositive("linkLengthM", linkLengthM);
  const ratio = queueLengthM / linkLengthM;
  let level = "low";
  if (ratio >= 1) level = "spillback";
  else if (ratio >= 0.85) level = "high";
  else if (ratio >= 0.6) level = "moderate";
  return { ratio, level, blocksUpstream: ratio >= 1 };
}

// Little's law helpers.
export function littlesLaw(arrivalRateVehH, meanTimeS) {
  return (arrivalRateVehH / 3600) * meanTimeS;
}

export function meanTimeFromQueue(meanQueueVeh, arrivalRateVehH) {
  assertPositive("arrivalRateVehH", arrivalRateVehH);
  return (meanQueueVeh / arrivalRateVehH) * 3600;
}

// Overflow queue growth over an analysis period when x > 1.
export function overflowQueueVeh(volumeVehH, capacityVehH, periodH) {
  return Math.max(0, (volumeVehH - capacityVehH) * periodH);
}

export function timeToClearQueueS(queueVeh, capacityVehH, arrivalVehH) {
  const net = capacityVehH - arrivalVehH;
  if (queueVeh <= 0) return 0;
  if (net <= 0) return Infinity;
  return (queueVeh / net) * 3600;
}

// Tandem queues: departure process of an M/M/1 is Poisson (Burke), so a
// chain of M/M/1 stations is a product-form Jackson network.
export function tandemMm1(lambdaVehH, serviceRatesVehH) {
  const stations = serviceRatesVehH.map((mu) => mm1(lambdaVehH, mu));
  const stable = stations.every((s) => s.stable);
  return {
    stable,
    stations,
    totalMeanSystemVeh: stable
      ? stations.reduce((acc, s) => acc + s.meanSystemVeh, 0)
      : Infinity,
    totalMeanTimeS: stable
      ? stations.reduce((acc, s) => acc + s.meanSystemTimeS, 0)
      : Infinity,
    bottleneckIndex: serviceRatesVehH.indexOf(Math.min(...serviceRatesVehH)),
  };
}

// Priority queue (non-preemptive, two classes): Cobham formula.
export function priorityQueueWaitS(classes) {
  // classes: [{lambdaVehH, muVehH}] in priority order.
  let residual = 0;
  for (const cls of classes) {
    const rho = cls.lambdaVehH / cls.muVehH;
    residual += rho / cls.muVehH; // E[S^2] lambda / 2 with exp service
  }
  const waits = [];
  let cumulativeRho = 0;
  for (const cls of classes) {
    const rho = cls.lambdaVehH / cls.muVehH;
    const denominator = (1 - cumulativeRho) * (1 - cumulativeRho - rho);
    waits.push(denominator > 0 ? (residual / denominator) * 3600 : Infinity);
    cumulativeRho += rho;
  }
  return waits;
}

export function headwayStats(headwaysS) {
  if (!headwaysS.length) return { meanS: 0, flowVehH: 0, cv: 0, pctUnder2S: 0 };
  const meanS = headwaysS.reduce((a, b) => a + b, 0) / headwaysS.length;
  const variance =
    headwaysS.reduce((acc, h) => acc + (h - meanS) ** 2, 0) / headwaysS.length;
  const under = headwaysS.filter((h) => h < 2).length;
  return {
    meanS,
    flowVehH: meanS > 0 ? 3600 / meanS : 0,
    cv: meanS > 0 ? Math.sqrt(variance) / meanS : 0,
    pctUnder2S: (under / headwaysS.length) * 100,
  };
}

// Platoon dispersion (Robertson): downstream flow from upstream profile.
export function robertsonDispersion(upstreamVehPerStep, travelTimeSteps, alpha = 0.35) {
  if (!(alpha > 0 && alpha < 1)) throw new RangeError("alpha outside (0,1)");
  const beta = 1 / (1 + alpha * travelTimeSteps);
  const downstream = new Array(upstreamVehPerStep.length).fill(0);
  const lag = Math.max(0, Math.round(travelTimeSteps * (1 - alpha)));
  for (let t = 0; t < upstreamVehPerStep.length; t++) {
    const upstream = t - lag >= 0 ? upstreamVehPerStep[t - lag] : 0;
    const previous = t > 0 ? downstream[t - 1] : 0;
    downstream[t] = beta * upstream + (1 - beta) * previous;
  }
  return downstream;
}
