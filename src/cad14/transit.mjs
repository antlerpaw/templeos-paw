// Public transport operations, pedestrians, cyclists, safety conflicts
// and lite emission / noise appraisal.
import { Rng, clamp, mean, stddev } from "./rng.mjs";
import { gapAcceptanceCapacity } from "./capacity.mjs";

export class TransitStop {
  constructor(id, options = {}) {
    this.id = id;
    this.name = options.name ?? String(id);
    this.distanceM = options.distanceM ?? 0;
    this.berths = options.berths ?? 1;
    this.shelter = options.shelter ?? false;
    this.boardingsPerHour = options.boardingsPerHour ?? 0;
    this.alightingsPerHour = options.alightingsPerHour ?? 0;
  }
}

export class TransitLine {
  constructor(id, stops, options = {}) {
    if (stops.length < 2) throw new RangeError("a line needs at least two stops");
    this.id = id;
    this.stops = stops;
    this.headwayMin = options.headwayMin ?? 10;
    this.vehicleCapacity = options.vehicleCapacity ?? 80;
    this.cruiseSpeedKmh = options.cruiseSpeedKmh ?? 25;
    this.layoverMin = options.layoverMin ?? 5;
    this.mode = options.mode ?? "bus";
  }
  get lengthKm() {
    return (this.stops[this.stops.length - 1].distanceM - this.stops[0].distanceM) / 1000;
  }
  get frequencyPerHour() {
    return 60 / this.headwayMin;
  }
  get capacityPerHour() {
    return this.frequencyPerHour * this.vehicleCapacity;
  }
  dwellTimeS(stop, boardings, alightings, options = {}) {
    const perBoarding = options.secondsPerBoarding ?? 2.5;
    const perAlighting = options.secondsPerAlighting ?? 1.8;
    const doorChannels = options.doorChannels ?? 2;
    const passengerTime =
      Math.max(boardings * perBoarding, alightings * perAlighting) / doorChannels;
    const fixed = options.fixedDwellS ?? 8;
    const crowdingFactor = 1 + 0.3 * clamp(options.loadFactor ?? 0, 0, 1.2);
    return fixed + passengerTime * crowdingFactor;
  }
  runningTimeS(options = {}) {
    const cruiseS = (this.lengthKm / this.cruiseSpeedKmh) * 3600;
    let dwellS = 0;
    for (const stop of this.stops.slice(1, -1)) {
      const boardings = stop.boardingsPerHour / this.frequencyPerHour;
      const alightings = stop.alightingsPerHour / this.frequencyPerHour;
      dwellS += this.dwellTimeS(stop, boardings, alightings, options);
    }
    const signalDelayS = (options.signals ?? 0) * (options.delayPerSignalS ?? 15);
    return cruiseS + dwellS + signalDelayS;
  }
  commercialSpeedKmh(options = {}) {
    return this.lengthKm / (this.runningTimeS(options) / 3600);
  }
  cycleTimeMin(options = {}) {
    return (2 * this.runningTimeS(options)) / 60 + 2 * this.layoverMin;
  }
  fleetRequired(options = {}) {
    return Math.ceil(this.cycleTimeMin(options) / this.headwayMin);
  }
  stopSpacingStats() {
    const spacings = [];
    for (let i = 1; i < this.stops.length; i++) {
      spacings.push(this.stops[i].distanceM - this.stops[i - 1].distanceM);
    }
    return {
      meanM: mean(spacings),
      minM: Math.min(...spacings),
      maxM: Math.max(...spacings),
      sdM: stddev(spacings),
    };
  }
  loadProfile(boardingsPerStop, alightingsPerStop) {
    const profile = [];
    let load = 0;
    for (let i = 0; i < this.stops.length; i++) {
      load += (boardingsPerStop[i] ?? 0) - (alightingsPerStop[i] ?? 0);
      load = Math.max(0, load);
      profile.push({
        stop: this.stops[i].id,
        load,
        loadFactor: load / this.vehicleCapacity,
      });
    }
    return profile;
  }
}

// Expected waiting time: E[w] = (E[h]/2)(1 + CV^2) for random arrivals.
export function expectedWaitMin(headwaysMin) {
  if (!headwaysMin.length) return 0;
  const m = mean(headwaysMin);
  const cv = m > 0 ? stddev(headwaysMin) / m : 0;
  return (m / 2) * (1 + cv * cv);
}

export function headwayRegularity(headwaysMin) {
  const m = mean(headwaysMin);
  const sd = stddev(headwaysMin);
  const cv = m > 0 ? sd / m : 0;
  let rating = "excellent";
  if (cv > 0.6) rating = "bunched";
  else if (cv > 0.4) rating = "irregular";
  else if (cv > 0.25) rating = "fair";
  else if (cv > 0.15) rating = "good";
  return { meanMin: m, sdMin: sd, cv, rating, excessWaitMin: expectedWaitMin(headwaysMin) - m / 2 };
}

// Simulate bunching: dwell grows with accumulated waiting passengers,
// which is the classic positive-feedback instability.
export function simulateBunching(options = {}) {
  const rng = new Rng(options.seed ?? 7);
  const stops = options.stops ?? 12;
  const vehicles = options.vehicles ?? 6;
  const headwayS = options.headwayS ?? 300;
  const segmentTimeS = options.segmentTimeS ?? 120;
  const arrivalRatePerS = options.passengerArrivalPerStopS ?? 0.02;
  const holding = options.holdingControl ?? false;
  const positions = [];
  for (let v = 0; v < vehicles; v++) {
    positions.push({ vehicle: v, stopIndex: 0, departureS: v * headwayS, load: 0 });
  }
  const headwaysAtTerminus = [];
  let lastDeparture = null;
  const events = [];
  // Event-driven: each vehicle tours the line repeatedly.
  const tours = options.tours ?? 3;
  const lastVisitS = new Array(stops).fill(-headwayS);
  for (let tour = 0; tour < tours; tour++) {
    for (const state of positions) {
      let timeS = state.departureS;
      for (let stop = 0; stop < stops; stop++) {
        const sinceLast = Math.max(0, timeS - lastVisitS[stop]);
        const waiting = arrivalRatePerS * sinceLast;
        const dwellS = 8 + waiting * 2.2 + rng.normal(0, 2);
        lastVisitS[stop] = timeS;
        timeS += Math.max(5, dwellS);
        if (stop === stops - 1 && lastDeparture !== null) {
          headwaysAtTerminus.push((timeS - lastDeparture) / 60);
        }
        if (stop === stops - 1) lastDeparture = timeS;
        timeS += segmentTimeS * rng.range(0.9, 1.15);
        events.push({ vehicle: state.vehicle, stop, timeS });
      }
      if (holding) {
        // Hold to scheduled headway at terminus.
        const scheduled = state.departureS + stops * (segmentTimeS + 20);
        timeS = Math.max(timeS, scheduled);
      }
      state.departureS = timeS;
    }
  }
  const regularity = headwayRegularity(headwaysAtTerminus.filter((h) => h > 0));
  return { headwaysMin: headwaysAtTerminus, regularity, events: events.length };
}

export function transitSignalPriority(options) {
  // Green extension / red truncation benefit per bus.
  const cycleS = options.cycleS ?? 90;
  const greenS = options.greenS ?? 40;
  const extensionS = options.extensionS ?? 10;
  const redS = cycleS - greenS;
  const probArriveRed = redS / cycleS;
  const avgRedWaitS = redS / 2;
  const savedByExtension = (extensionS / cycleS) * avgRedWaitS;
  const savedByTruncation = probArriveRed * Math.min(extensionS, avgRedWaitS) * 0.6;
  return {
    baselineDelayS: probArriveRed * avgRedWaitS,
    savingS: savedByExtension + savedByTruncation,
    newDelayS: Math.max(0, probArriveRed * avgRedWaitS - savedByExtension - savedByTruncation),
  };
}

export function busLaneBenefit(options) {
  const lengthKm = options.lengthKm ?? 3;
  const mixedSpeedKmh = options.mixedSpeedKmh ?? 16;
  const laneSpeedKmh = options.laneSpeedKmh ?? 24;
  const passengersPerHour = options.passengersPerHour ?? 2000;
  const timeSavedPerPassengerH = lengthKm / mixedSpeedKmh - lengthKm / laneSpeedKmh;
  return {
    timeSavedMinPerTrip: timeSavedPerPassengerH * 60,
    passengerHoursSavedPerHour: timeSavedPerPassengerH * passengersPerHour,
    personThroughputMixed: options.carLanesRemoved ? 900 * 1.3 : 0,
    personThroughputBusLane: passengersPerHour,
  };
}

// --- Pedestrians ---

export function pedestrianCrossingDelayS(options) {
  const cycleS = options.cycleS ?? 90;
  const walkGreenS = options.walkGreenS ?? 20;
  const redS = cycleS - walkGreenS;
  // Uniform arrivals: d = (C-g)^2 / (2C).
  return (redS * redS) / (2 * cycleS);
}

export function pedestrianUnsignalizedDelayS(vehicleFlowVehH, crossingLengthM, walkSpeedMs = 1.2) {
  const crossingTimeS = crossingLengthM / walkSpeedMs;
  const criticalGapS = crossingTimeS + 2;
  const capacity = gapAcceptanceCapacity(vehicleFlowVehH, criticalGapS, 2);
  const lambda = vehicleFlowVehH / 3600;
  if (lambda === 0) return 0;
  // Adams' formula for pedestrian delay at an uncontrolled crossing.
  const delay = (Math.exp(lambda * criticalGapS) - lambda * criticalGapS - 1) / lambda;
  return { delayS: delay, crossingTimeS, criticalGapS, capacityPedH: capacity };
}

export function pedestrianLevelOfService(options) {
  const delay = pedestrianCrossingDelayS(options);
  let los = "F";
  if (delay <= 10) los = "A";
  else if (delay <= 20) los = "B";
  else if (delay <= 30) los = "C";
  else if (delay <= 40) los = "D";
  else if (delay <= 60) los = "E";
  return { delayS: delay, los };
}

export function walkingTimeMin(distanceM, speedKmh = 4.8) {
  return distanceM / 1000 / speedKmh * 60;
}

export function catchmentPopulation(densityPerKm2, radiusM, networkFactor = 0.7) {
  const areaKm2 = Math.PI * (radiusM / 1000) ** 2 * networkFactor;
  return densityPerKm2 * areaKm2;
}

// --- Cyclists ---

export function cyclistDelayS(options) {
  const cycleS = options.cycleS ?? 90;
  const greenS = options.greenS ?? 35;
  const redS = cycleS - greenS;
  return (redS * redS) / (2 * cycleS);
}

export function bicycleLevelOfTrafficStress(options) {
  const speedKmh = options.trafficSpeedKmh ?? 50;
  const lanes = options.lanes ?? 2;
  const separated = options.separated ?? false;
  if (separated) return 1;
  if (speedKmh <= 30 && lanes <= 2) return 1;
  if (speedKmh <= 40 && lanes <= 3) return 2;
  if (speedKmh <= 50) return 3;
  return 4;
}

export function cyclingSpeedKmh(gradientPct, baseSpeedKmh = 18) {
  const factor = gradientPct > 0
    ? Math.exp(-0.12 * gradientPct)
    : Math.min(1.6, Math.exp(-0.05 * gradientPct));
  return clamp(baseSpeedKmh * factor, 4, 45);
}

export function bikeShareStationBalance(stations, demandMatrix) {
  // Net flow per station over the period; positive needs bikes removed.
  return stations.map((station, i) => {
    let departures = 0;
    let arrivals = 0;
    for (let j = 0; j < stations.length; j++) {
      departures += demandMatrix[i]?.[j] ?? 0;
      arrivals += demandMatrix[j]?.[i] ?? 0;
    }
    return { station: station.id ?? i, departures, arrivals, net: arrivals - departures };
  });
}

// --- Safety: conflicts and crash prediction (lite) ---

export function timeToCollisionS(gapM, closingSpeedMs) {
  if (closingSpeedMs <= 0) return Infinity;
  return gapM / closingSpeedMs;
}

export function postEncroachmentTimeS(firstLeavesS, secondArrivesS) {
  return secondArrivesS - firstLeavesS;
}

export function conflictSeverity(ttcS, speedKmh) {
  if (ttcS > 3) return { level: "none", score: 0 };
  const speedFactor = clamp(speedKmh / 50, 0.4, 2);
  const score = clamp((3 - ttcS) * speedFactor, 0, 5);
  let level = "slight";
  if (score > 3.5) level = "serious";
  else if (score > 2) level = "moderate";
  else if (score > 0.8) level = "minor";
  return { level, score };
}

export function analyseConflicts(events) {
  const analysed = events.map((event) => {
    const ttc = timeToCollisionS(event.gapM, event.closingSpeedMs);
    const severity = conflictSeverity(ttc, event.speedKmh ?? 50);
    return { ...event, ttcS: ttc, severity: severity.level, score: severity.score };
  });
  const serious = analysed.filter((e) => e.ttcS < 1.5).length;
  return {
    events: analysed,
    total: analysed.length,
    seriousConflicts: serious,
    conflictRatePerHour: (serious / Math.max(1, events.durationH ?? 1)),
    meanTtcS: mean(analysed.map((e) => Math.min(e.ttcS, 10))),
  };
}

// Safety performance function (HSM-style, negative-binomial mean).
export function crashPrediction(options) {
  const aadtMajor = options.aadtMajor;
  const aadtMinor = options.aadtMinor ?? 0;
  const years = options.years ?? 1;
  const type = options.intersectionType ?? "4st";
  const coefficients = {
    "4st": { a: -8.9, b: 0.6, c: 0.4 },
    "3st": { a: -9.4, b: 0.55, c: 0.35 },
    "4sg": { a: -8.2, b: 0.65, c: 0.35 },
    "3sg": { a: -8.8, b: 0.6, c: 0.3 },
    roundabout: { a: -9.8, b: 0.55, c: 0.35 },
  }[type];
  if (!coefficients) throw new Error(`unknown intersection type ${type}`);
  const predicted =
    Math.exp(coefficients.a) *
    Math.pow(aadtMajor, coefficients.b) *
    Math.pow(Math.max(1, aadtMinor), coefficients.c) *
    years;
  const cmfProduct = (options.crashModificationFactors ?? []).reduce(
    (acc, cmf) => acc * cmf,
    1,
  );
  const expected = predicted * cmfProduct;
  const severitySplit = { fatal: 0.01, serious: 0.06, slight: 0.33, damageOnly: 0.6 };
  return {
    predictedCrashes: predicted,
    expectedCrashes: expected,
    perYear: expected / years,
    bySeverity: Object.fromEntries(
      Object.entries(severitySplit).map(([k, share]) => [k, expected * share]),
    ),
  };
}

export function segmentCrashPrediction(options) {
  const aadt = options.aadt;
  const lengthKm = options.lengthKm;
  const ratePerMillionVehKm = options.ratePerMillionVehKm ?? 0.25;
  const exposure = (aadt * 365 * lengthKm) / 1e6;
  const cmf = (options.crashModificationFactors ?? []).reduce((a, b) => a * b, 1);
  return {
    exposureMillionVehKm: exposure,
    expectedCrashesPerYear: exposure * ratePerMillionVehKm * cmf,
  };
}

export function speedCrashRisk(speedKmh, referenceKmh = 50) {
  // Nilsson power model: fatal ~ v^4, serious ~ v^3, injury ~ v^2.
  const ratio = speedKmh / referenceKmh;
  return {
    fatalRiskRatio: ratio ** 4,
    seriousRiskRatio: ratio ** 3,
    injuryRiskRatio: ratio ** 2,
  };
}

// --- Emissions and noise appraisal (lite, fleet-average) ---

export const EMISSION_FACTORS = {
  // g/km at urban speeds, COPERT-flavoured fleet averages.
  carPetrol: { co2: 165, nox: 0.25, pm: 0.008 },
  carDiesel: { co2: 155, nox: 0.65, pm: 0.012 },
  carElectric: { co2: 45, nox: 0.01, pm: 0.006 },
  bus: { co2: 820, nox: 4.5, pm: 0.09 },
  truck: { co2: 720, nox: 3.8, pm: 0.07 },
};

export function fleetEmissions(vehKmByType, speedKmh = 30) {
  const speedFactor = speedKmh < 20 ? 1.35 : speedKmh > 80 ? 1.2 : 1;
  const totals = { co2Kg: 0, noxKg: 0, pmKg: 0, vehKm: 0 };
  for (const [type, vehKm] of Object.entries(vehKmByType)) {
    const factors = EMISSION_FACTORS[type];
    if (!factors) throw new Error(`unknown fleet type ${type}`);
    totals.co2Kg += (vehKm * factors.co2 * speedFactor) / 1000;
    totals.noxKg += (vehKm * factors.nox * speedFactor) / 1000;
    totals.pmKg += (vehKm * factors.pm * speedFactor) / 1000;
    totals.vehKm += vehKm;
  }
  totals.co2GPerVehKm = totals.vehKm > 0 ? (totals.co2Kg * 1000) / totals.vehKm : 0;
  return totals;
}

export function modalShiftBenefit(options) {
  const tripsShifted = options.tripsShiftedPerDay;
  const tripLengthKm = options.tripLengthKm ?? 6;
  const carOccupancy = options.carOccupancy ?? 1.3;
  const carVehKmSaved = (tripsShifted / carOccupancy) * tripLengthKm;
  const emissions = fleetEmissions({ carPetrol: carVehKmSaved });
  return {
    carVehKmSavedPerDay: carVehKmSaved,
    co2SavedKgPerDay: emissions.co2Kg,
    co2SavedTonnesPerYear: (emissions.co2Kg * 365) / 1000,
    roadSpaceSavedVehH: carVehKmSaved / (options.avgSpeedKmh ?? 30),
  };
}

// CNOSSOS-flavoured road traffic noise at a receiver.
export function roadNoiseDb(options) {
  const flowVehH = options.flowVehH;
  const speedKmh = options.speedKmh ?? 50;
  const heavyShare = clamp(options.heavyShare ?? 0.05, 0, 1);
  const distanceM = Math.max(3, options.distanceM ?? 10);
  const lightPower = 92 + 30 * Math.log10(Math.max(20, speedKmh) / 50);
  const heavyPower = lightPower + 9;
  const meanPower =
    10 * Math.log10(
      (1 - heavyShare) * Math.pow(10, lightPower / 10) +
        heavyShare * Math.pow(10, heavyPower / 10),
    );
  const flowTerm = 10 * Math.log10(Math.max(1, flowVehH) / 1000);
  const distanceTerm = -10 * Math.log10(distanceM / 7.5);
  const surfaceCorrection = options.quietSurface ? -3 : 0;
  return meanPower + flowTerm + distanceTerm + surfaceCorrection - 25;
}

export function noiseExposureBand(levelDb) {
  if (levelDb < 55) return "below 55 dB";
  if (levelDb < 60) return "55-59 dB";
  if (levelDb < 65) return "60-64 dB";
  if (levelDb < 70) return "65-69 dB";
  if (levelDb < 75) return "70-74 dB";
  return "75+ dB";
}

// --- Multimodal person throughput ---

export function personThroughput(options) {
  const lanes = options.lanes ?? 1;
  const mode = options.mode ?? "car";
  const table = {
    car: { vehPerHourPerLane: 1800, occupancy: 1.3 },
    busLane: { vehPerHourPerLane: 90, occupancy: 45 },
    tram: { vehPerHourPerLane: 30, occupancy: 150 },
    cycle: { vehPerHourPerLane: 2000, occupancy: 1 },
    walk: { vehPerHourPerLane: 6000, occupancy: 1 },
  }[mode];
  if (!table) throw new Error(`unknown mode ${mode}`);
  const occupancy = options.occupancy ?? table.occupancy;
  const vehPerHour = options.vehPerHourPerLane ?? table.vehPerHourPerLane;
  return {
    mode,
    personsPerHour: lanes * vehPerHour * occupancy,
    personsPerHourPerMetre: (lanes * vehPerHour * occupancy) / (lanes * 3.5),
  };
}

export function modeShareLogit(modes, theta = 0.08) {
  // modes: [{name, generalisedCostMin}]
  const minCost = Math.min(...modes.map((m) => m.generalisedCostMin));
  const weights = modes.map((m) => Math.exp(-theta * (m.generalisedCostMin - minCost)));
  const total = weights.reduce((a, b) => a + b, 0);
  return modes.map((mode, i) => ({ name: mode.name, share: weights[i] / total }));
}
