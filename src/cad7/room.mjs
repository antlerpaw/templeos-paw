import {
  OCTAVE_BANDS,
  assertFinite,
  assertNonNegative,
  assertPositive,
  airAbsorptionDbPerMetre,
  clamp,
  resolveScattering,
  resolveSurfaceAlpha,
  speedOfSound,
  toVec3,
} from "./core.mjs";

export const SURFACE_NAMES = ["floor", "ceiling", "west", "east", "south", "north"];
export const SABINE_CONSTANT = 0.161;

export class RectangularRoom {
  constructor(options = {}) {
    const {
      length,
      width,
      height,
      surfaces = {},
      temperatureC = 20,
      humidity = 0.5,
      name = "room",
    } = options;
    this.length = assertPositive(length, "length");
    this.width = assertPositive(width, "width");
    this.height = assertPositive(height, "height");
    this.temperatureC = assertFinite(temperatureC, "temperatureC");
    this.humidity = clamp(humidity, 0, 1);
    this.name = String(name);
    this.surfaces = {};
    for (const surfaceName of SURFACE_NAMES) {
      const specification = surfaces[surfaceName] ?? "plaster";
      this.surfaces[surfaceName] = {
        alpha: resolveSurfaceAlpha(specification, `surfaces.${surfaceName}`),
        scattering: resolveScattering(specification),
      };
    }
    this.extraAbsorption = [];
  }

  get speedOfSound() {
    return speedOfSound(this.temperatureC, this.humidity);
  }

  get volume() {
    return this.length * this.width * this.height;
  }

  surfaceArea(surfaceName) {
    switch (surfaceName) {
      case "floor":
      case "ceiling":
        return this.length * this.width;
      case "west":
      case "east":
        return this.width * this.height;
      case "south":
      case "north":
        return this.length * this.height;
      default:
        throw new RangeError(`unknown surface "${surfaceName}"`);
    }
  }

  get totalSurfaceArea() {
    let total = 0;
    for (const surfaceName of SURFACE_NAMES) {
      total += this.surfaceArea(surfaceName);
    }
    return total;
  }

  surfaceNormal(surfaceName) {
    switch (surfaceName) {
      case "floor":
        return { x: 0, y: 0, z: 1 };
      case "ceiling":
        return { x: 0, y: 0, z: -1 };
      case "west":
        return { x: 1, y: 0, z: 0 };
      case "east":
        return { x: -1, y: 0, z: 0 };
      case "south":
        return { x: 0, y: 1, z: 0 };
      case "north":
        return { x: 0, y: -1, z: 0 };
      default:
        throw new RangeError(`unknown surface "${surfaceName}"`);
    }
  }

  containsPoint(point, margin = 0) {
    const p = toVec3(point);
    assertNonNegative(margin, "margin");
    return (
      p.x >= margin &&
      p.x <= this.length - margin &&
      p.y >= margin &&
      p.y <= this.width - margin &&
      p.z >= margin &&
      p.z <= this.height - margin
    );
  }

  assertInside(point, name = "point") {
    const p = toVec3(point, name);
    if (!this.containsPoint(p)) {
      throw new RangeError(
        `${name} (${p.x}, ${p.y}, ${p.z}) is outside room ` +
          `${this.length} x ${this.width} x ${this.height}`,
      );
    }
    return p;
  }

  addAbsorber(area, surface) {
    assertPositive(area, "area");
    const alpha = resolveSurfaceAlpha(surface, "absorber");
    this.extraAbsorption.push({ area, alpha });
    return this;
  }

  absorptionArea(bandIndex) {
    this.assertBandIndex(bandIndex);
    let total = 0;
    for (const surfaceName of SURFACE_NAMES) {
      const area = this.surfaceArea(surfaceName);
      total += area * this.surfaces[surfaceName].alpha[bandIndex];
    }
    for (const extra of this.extraAbsorption) {
      total += extra.area * extra.alpha[bandIndex];
    }
    return total;
  }

  meanAbsorption(bandIndex) {
    return this.absorptionArea(bandIndex) / this.totalSurfaceArea;
  }

  assertBandIndex(bandIndex) {
    if (!Number.isInteger(bandIndex)) {
      throw new TypeError(`bandIndex must be an integer, got ${bandIndex}`);
    }
    if (bandIndex < 0 || bandIndex >= OCTAVE_BANDS.length) {
      throw new RangeError(
        `bandIndex ${bandIndex} outside 0..${OCTAVE_BANDS.length - 1}`,
      );
    }
    return bandIndex;
  }

  airAbsorptionSabins(bandIndex) {
    const frequency = OCTAVE_BANDS[bandIndex];
    const dbPerMetre = airAbsorptionDbPerMetre(
      frequency,
      this.temperatureC,
      this.humidity,
    );
    const neperPerMetre = dbPerMetre / 8.686;
    return 4 * neperPerMetre * this.volume;
  }

  sabineRt60(bandIndex, includeAir = true) {
    const absorption = this.absorptionArea(bandIndex);
    const air = includeAir ? this.airAbsorptionSabins(bandIndex) : 0;
    const denominator = absorption + air;
    if (denominator <= 0) {
      return Infinity;
    }
    const constant = (24 * Math.log(10)) / this.speedOfSound;
    return (constant * this.volume) / denominator;
  }

  eyringRt60(bandIndex, includeAir = true) {
    const meanAlpha = clamp(this.meanAbsorption(bandIndex), 0, 0.999999);
    const surfaceTerm = -this.totalSurfaceArea * Math.log(1 - meanAlpha);
    const air = includeAir ? this.airAbsorptionSabins(bandIndex) : 0;
    const denominator = surfaceTerm + air;
    if (denominator <= 0) {
      return Infinity;
    }
    const constant = (24 * Math.log(10)) / this.speedOfSound;
    return (constant * this.volume) / denominator;
  }

  millingtonSetteRt60(bandIndex, includeAir = true) {
    this.assertBandIndex(bandIndex);
    let denominator = 0;
    for (const surfaceName of SURFACE_NAMES) {
      const area = this.surfaceArea(surfaceName);
      const alpha = clamp(this.surfaces[surfaceName].alpha[bandIndex], 0, 0.999999);
      denominator += -area * Math.log(1 - alpha);
    }
    for (const extra of this.extraAbsorption) {
      const alpha = clamp(extra.alpha[bandIndex], 0, 0.999999);
      denominator += -extra.area * Math.log(1 - alpha);
    }
    if (includeAir) {
      denominator += this.airAbsorptionSabins(bandIndex);
    }
    if (denominator <= 0) {
      return Infinity;
    }
    const constant = (24 * Math.log(10)) / this.speedOfSound;
    return (constant * this.volume) / denominator;
  }

  pairMeanAbsorption(bandIndex, first, second) {
    const areaFirst = this.surfaceArea(first);
    const areaSecond = this.surfaceArea(second);
    const weighted =
      areaFirst * this.surfaces[first].alpha[bandIndex] +
      areaSecond * this.surfaces[second].alpha[bandIndex];
    return weighted / (areaFirst + areaSecond);
  }

  fitzroyRt60(bandIndex, includeAir = true) {
    this.assertBandIndex(bandIndex);
    const pairs = [
      ["floor", "ceiling"],
      ["west", "east"],
      ["south", "north"],
    ];
    const totalArea = this.totalSurfaceArea;
    let weightedInverse = 0;
    for (const [first, second] of pairs) {
      const pairArea = this.surfaceArea(first) + this.surfaceArea(second);
      const pairAlpha = clamp(
        this.pairMeanAbsorption(bandIndex, first, second),
        0.000001,
        0.999999,
      );
      const pairDenominator = -totalArea * Math.log(1 - pairAlpha);
      weightedInverse += pairArea / pairDenominator;
    }
    const constant = (24 * Math.log(10)) / this.speedOfSound;
    let rt = constant * this.volume * (weightedInverse / totalArea);
    if (includeAir) {
      const air = this.airAbsorptionSabins(bandIndex);
      const equivalent = (constant * this.volume) / rt + air;
      rt = (constant * this.volume) / equivalent;
    }
    return rt;
  }

  arauPuchadesRt60(bandIndex) {
    this.assertBandIndex(bandIndex);
    const pairs = [
      ["floor", "ceiling", this.height],
      ["west", "east", this.length],
      ["south", "north", this.width],
    ];
    const totalArea = this.totalSurfaceArea;
    let exponentSum = 0;
    for (const [first, second] of pairs) {
      const pairArea = this.surfaceArea(first) + this.surfaceArea(second);
      const pairAlpha = clamp(
        this.pairMeanAbsorption(bandIndex, first, second),
        0.000001,
        0.999999,
      );
      const pairRt =
        ((24 * Math.log(10)) / this.speedOfSound) *
        (this.volume / (-totalArea * Math.log(1 - pairAlpha)));
      exponentSum += (pairArea / totalArea) * Math.log(pairRt);
    }
    return Math.exp(exponentSum);
  }

  rt60(bandIndex, method = "eyring") {
    switch (method) {
      case "sabine":
        return this.sabineRt60(bandIndex);
      case "eyring":
        return this.eyringRt60(bandIndex);
      case "fitzroy":
        return this.fitzroyRt60(bandIndex);
      case "millington-sette":
        return this.millingtonSetteRt60(bandIndex);
      case "arau-puchades":
        return this.arauPuchadesRt60(bandIndex);
      default:
        throw new RangeError(`unknown RT60 method "${method}"`);
    }
  }

  rt60AllBands(method = "eyring") {
    return OCTAVE_BANDS.map((frequency, bandIndex) => ({
      frequency,
      rt60: this.rt60(bandIndex, method),
      absorptionArea: this.absorptionArea(bandIndex),
      meanAbsorption: this.meanAbsorption(bandIndex),
    }));
  }

  meanFreePath() {
    return (4 * this.volume) / this.totalSurfaceArea;
  }

  meanFreeTime() {
    return this.meanFreePath() / this.speedOfSound;
  }

  reflectionRate() {
    return 1 / this.meanFreeTime();
  }

  roomConstant(bandIndex) {
    const meanAlpha = clamp(this.meanAbsorption(bandIndex), 0, 0.999999);
    return (this.totalSurfaceArea * meanAlpha) / (1 - meanAlpha);
  }

  criticalDistance(bandIndex = 4, directivityQ = 1) {
    assertPositive(directivityQ, "directivityQ");
    const constant = this.roomConstant(bandIndex);
    return Math.sqrt((directivityQ * constant) / (16 * Math.PI));
  }

  criticalDistanceFromRt60(rt60, directivityQ = 1) {
    assertPositive(rt60, "rt60");
    assertPositive(directivityQ, "directivityQ");
    return 0.057 * Math.sqrt((directivityQ * this.volume) / rt60);
  }

  schroederFrequency(rt60) {
    assertPositive(rt60, "rt60");
    return 2000 * Math.sqrt(rt60 / this.volume);
  }

  steadyStateSpl(soundPowerLevelDb, distance, bandIndex = 4, directivityQ = 1) {
    assertFinite(soundPowerLevelDb, "soundPowerLevelDb");
    assertPositive(distance, "distance");
    assertPositive(directivityQ, "directivityQ");
    const directTerm = directivityQ / (4 * Math.PI * distance * distance);
    const reverberantTerm = 4 / this.roomConstant(bandIndex);
    return soundPowerLevelDb + 10 * Math.log10(directTerm + reverberantTerm);
  }

  directToReverberantRatioDb(distance, bandIndex = 4, directivityQ = 1) {
    assertPositive(distance, "distance");
    const critical = this.criticalDistance(bandIndex, directivityQ);
    return 20 * Math.log10(critical / distance);
  }

  reverberantSpl(soundPowerLevelDb, bandIndex = 4) {
    assertFinite(soundPowerLevelDb, "soundPowerLevelDb");
    return soundPowerLevelDb + 10 * Math.log10(4 / this.roomConstant(bandIndex));
  }

  requiredAbsorption(targetRt60, bandIndex = 4) {
    assertPositive(targetRt60, "targetRt60");
    const constant = (24 * Math.log(10)) / this.speedOfSound;
    const required = (constant * this.volume) / targetRt60;
    return required - this.absorptionArea(bandIndex);
  }

  decayRateDbPerSecond(bandIndex = 4, method = "eyring") {
    const rt = this.rt60(bandIndex, method);
    if (!Number.isFinite(rt) || rt <= 0) {
      return 0;
    }
    return 60 / rt;
  }

  levelAfterTime(initialDb, seconds, bandIndex = 4, method = "eyring") {
    assertFinite(initialDb, "initialDb");
    assertNonNegative(seconds, "seconds");
    return initialDb - this.decayRateDbPerSecond(bandIndex, method) * seconds;
  }

  aspectRatios() {
    const sorted = [this.length, this.width, this.height].sort((a, b) => a - b);
    return {
      smallestToMiddle: sorted[1] / sorted[0],
      smallestToLargest: sorted[2] / sorted[0],
      lengthToWidth: this.length / this.width,
      lengthToHeight: this.length / this.height,
      widthToHeight: this.width / this.height,
    };
  }

  summary(method = "eyring") {
    const bands = this.rt60AllBands(method);
    const midRt = (bands[3].rt60 + bands[4].rt60) / 2;
    return {
      name: this.name,
      dimensions: {
        length: this.length,
        width: this.width,
        height: this.height,
      },
      volume: this.volume,
      totalSurfaceArea: this.totalSurfaceArea,
      meanFreePath: this.meanFreePath(),
      meanFreeTime: this.meanFreeTime(),
      midBandRt60: midRt,
      schroederFrequency: this.schroederFrequency(midRt),
      criticalDistance: this.criticalDistance(4, 1),
      bands,
    };
  }
}

export function createRoom(options) {
  return new RectangularRoom(options);
}

export function sabineRt60(volume, absorptionArea, temperatureC = 20) {
  assertPositive(volume, "volume");
  assertPositive(absorptionArea, "absorptionArea");
  const constant = (24 * Math.log(10)) / speedOfSound(temperatureC);
  return (constant * volume) / absorptionArea;
}

export function eyringRt60(volume, surfaceArea, meanAlpha, temperatureC = 20) {
  assertPositive(volume, "volume");
  assertPositive(surfaceArea, "surfaceArea");
  const alpha = clamp(meanAlpha, 0, 0.999999);
  const constant = (24 * Math.log(10)) / speedOfSound(temperatureC);
  return (constant * volume) / (-surfaceArea * Math.log(1 - alpha));
}

export function recommendedRt60Range(use) {
  const table = {
    classroom: [0.4, 0.6],
    office: [0.4, 0.8],
    "living-room": [0.4, 0.7],
    studio: [0.25, 0.45],
    cinema: [0.5, 0.9],
    theatre: [0.8, 1.3],
    "concert-hall": [1.6, 2.2],
    church: [2.5, 5.0],
    gymnasium: [1.2, 2.0],
    restaurant: [0.6, 1.0],
  };
  const range = table[use];
  if (!range) {
    throw new RangeError(
      `unknown room use "${use}"; known: ${Object.keys(table).join(", ")}`,
    );
  }
  return { use, minSeconds: range[0], maxSeconds: range[1] };
}

export function assessRt60(room, use, method = "eyring") {
  const range = recommendedRt60Range(use);
  const bands = room.rt60AllBands(method);
  const mid = (bands[3].rt60 + bands[4].rt60) / 2;
  let verdict = "within recommended range";
  if (mid < range.minSeconds) {
    verdict = "more damped than recommended";
  } else if (mid > range.maxSeconds) {
    verdict = "more reverberant than recommended";
  }
  return { use, midBandRt60: mid, range, verdict, bands };
}
