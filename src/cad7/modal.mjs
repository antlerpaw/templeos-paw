import {
  assertFinite,
  assertNonNegative,
  assertPositive,
  clamp,
  speedOfSound,
  toVec3,
} from "./core.mjs";

export function modeFrequency(room, nx, ny, nz) {
  for (const [value, name] of [
    [nx, "nx"],
    [ny, "ny"],
    [nz, "nz"],
  ]) {
    if (!Number.isInteger(value) || value < 0) {
      throw new RangeError(`${name} must be a non-negative integer, got ${value}`);
    }
  }
  if (nx === 0 && ny === 0 && nz === 0) {
    throw new RangeError("the (0,0,0) mode does not exist");
  }
  const c = room.speedOfSound ?? speedOfSound(20);
  const termX = nx / room.length;
  const termY = ny / room.width;
  const termZ = nz / room.height;
  return (c / 2) * Math.sqrt(termX * termX + termY * termY + termZ * termZ);
}

export function modeType(nx, ny, nz) {
  const active = [nx, ny, nz].filter((value) => value > 0).length;
  if (active === 1) {
    return "axial";
  }
  if (active === 2) {
    return "tangential";
  }
  if (active === 3) {
    return "oblique";
  }
  throw new RangeError("the (0,0,0) mode does not exist");
}

export function roomModes(room, options = {}) {
  const maxFrequency = options.maxFrequency ?? 300;
  const minFrequency = options.minFrequency ?? 0;
  assertPositive(maxFrequency, "maxFrequency");
  assertNonNegative(minFrequency, "minFrequency");
  const c = room.speedOfSound;
  const maxNx = Math.ceil((2 * maxFrequency * room.length) / c);
  const maxNy = Math.ceil((2 * maxFrequency * room.width) / c);
  const maxNz = Math.ceil((2 * maxFrequency * room.height) / c);
  const modes = [];
  for (let nx = 0; nx <= maxNx; nx++) {
    for (let ny = 0; ny <= maxNy; ny++) {
      for (let nz = 0; nz <= maxNz; nz++) {
        if (nx === 0 && ny === 0 && nz === 0) {
          continue;
        }
        const frequency = modeFrequency(room, nx, ny, nz);
        if (frequency < minFrequency || frequency > maxFrequency) {
          continue;
        }
        modes.push({
          nx,
          ny,
          nz,
          frequency,
          type: modeType(nx, ny, nz),
          wavelength: c / frequency,
        });
      }
    }
  }
  modes.sort((a, b) => a.frequency - b.frequency);
  return modes;
}

export function axialModes(room, axis, maxFrequency = 300) {
  const dimension = { x: room.length, y: room.width, z: room.height }[axis];
  if (!dimension) {
    throw new RangeError(`axis must be "x", "y" or "z", got "${axis}"`);
  }
  assertPositive(maxFrequency, "maxFrequency");
  const fundamental = room.speedOfSound / (2 * dimension);
  const modes = [];
  for (let n = 1; n * fundamental <= maxFrequency; n++) {
    modes.push({ axis, order: n, frequency: n * fundamental });
  }
  return modes;
}

export function modeShape(room, mode, point) {
  const p = toVec3(point);
  const shapeX = Math.cos((mode.nx * Math.PI * p.x) / room.length);
  const shapeY = Math.cos((mode.ny * Math.PI * p.y) / room.width);
  const shapeZ = Math.cos((mode.nz * Math.PI * p.z) / room.height);
  return shapeX * shapeY * shapeZ;
}

export function modeShapeGrid(room, mode, options = {}) {
  const nxPoints = options.nxPoints ?? 17;
  const nyPoints = options.nyPoints ?? 13;
  const z = options.z ?? room.height / 2;
  if (!Number.isInteger(nxPoints) || nxPoints < 2) {
    throw new RangeError("nxPoints must be an integer >= 2");
  }
  if (!Number.isInteger(nyPoints) || nyPoints < 2) {
    throw new RangeError("nyPoints must be an integer >= 2");
  }
  const rows = [];
  for (let j = 0; j < nyPoints; j++) {
    const y = (j / (nyPoints - 1)) * room.width;
    const row = [];
    for (let i = 0; i < nxPoints; i++) {
      const x = (i / (nxPoints - 1)) * room.length;
      row.push(modeShape(room, mode, { x, y, z }));
    }
    rows.push(row);
  }
  return rows;
}

export function nodalPlanes(room, mode) {
  const planes = { x: [], y: [], z: [] };
  const axes = [
    ["x", mode.nx, room.length],
    ["y", mode.ny, room.width],
    ["z", mode.nz, room.height],
  ];
  for (const [axis, order, dimension] of axes) {
    for (let k = 0; k < order; k++) {
      planes[axis].push(((2 * k + 1) * dimension) / (2 * order));
    }
  }
  return planes;
}

export function modalDensity(room, frequency) {
  assertPositive(frequency, "frequency");
  const c = room.speedOfSound;
  const volumeTerm = (4 * Math.PI * room.volume * frequency * frequency) / (c ** 3);
  const surfaceTerm =
    (Math.PI * room.totalSurfaceArea * frequency) / (2 * c * c);
  const edgeLength =
    4 * (room.length + room.width + room.height);
  const edgeTerm = edgeLength / (8 * c);
  return volumeTerm + surfaceTerm + edgeTerm;
}

export function expectedModeCount(room, maxFrequency) {
  assertPositive(maxFrequency, "maxFrequency");
  const c = room.speedOfSound;
  const volumeTerm =
    (4 * Math.PI * room.volume * maxFrequency ** 3) / (3 * c ** 3);
  const surfaceTerm =
    (Math.PI * room.totalSurfaceArea * maxFrequency ** 2) / (4 * c * c);
  const edgeLength = 4 * (room.length + room.width + room.height);
  const edgeTerm = (edgeLength * maxFrequency) / (8 * c);
  return volumeTerm + surfaceTerm + edgeTerm;
}

export function modeBandwidth(rt60) {
  assertPositive(rt60, "rt60");
  return 2.2 / rt60;
}

export function modalOverlap(room, frequency, rt60) {
  return modalDensity(room, frequency) * modeBandwidth(rt60);
}

export function schroederFrequency(room, rt60) {
  assertPositive(rt60, "rt60");
  return 2000 * Math.sqrt(rt60 / room.volume);
}

export function bonelloCriterion(room, options = {}) {
  const maxFrequency = options.maxFrequency ?? 250;
  const modes = roomModes(room, { maxFrequency });
  const bandEdges = [];
  let edge = 25;
  while (edge < maxFrequency) {
    bandEdges.push(edge);
    edge *= Math.pow(2, 1 / 3);
  }
  const bands = [];
  for (let i = 0; i + 1 < bandEdges.length; i++) {
    const low = bandEdges[i];
    const high = bandEdges[i + 1];
    const inBand = modes.filter(
      (mode) => mode.frequency >= low && mode.frequency < high,
    );
    bands.push({
      lowEdge: low,
      highEdge: high,
      centre: Math.sqrt(low * high),
      count: inBand.length,
      modes: inBand,
    });
  }
  let monotonic = true;
  for (let i = 1; i < bands.length; i++) {
    if (bands[i].count < bands[i - 1].count) {
      monotonic = false;
    }
  }
  return { bands, monotonic, totalModes: modes.length };
}

export function modeSpacingStats(modes) {
  if (!Array.isArray(modes) || modes.length < 2) {
    throw new RangeError("modeSpacingStats needs at least 2 modes");
  }
  const sorted = [...modes].sort((a, b) => a.frequency - b.frequency);
  const spacings = [];
  for (let i = 1; i < sorted.length; i++) {
    spacings.push(sorted[i].frequency - sorted[i - 1].frequency);
  }
  const mean = spacings.reduce((sum, value) => sum + value, 0) / spacings.length;
  let variance = 0;
  for (const spacing of spacings) {
    variance += (spacing - mean) ** 2;
  }
  variance /= spacings.length;
  return {
    count: sorted.length,
    meanSpacing: mean,
    minSpacing: Math.min(...spacings),
    maxSpacing: Math.max(...spacings),
    stdSpacing: Math.sqrt(variance),
    largestGapBelow: (frequencyLimit) => {
      let largest = 0;
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].frequency <= frequencyLimit) {
          largest = Math.max(largest, sorted[i].frequency - sorted[i - 1].frequency);
        }
      }
      return largest;
    },
  };
}

export function degenerateModeGroups(modes, toleranceHz = 1) {
  assertNonNegative(toleranceHz, "toleranceHz");
  const sorted = [...modes].sort((a, b) => a.frequency - b.frequency);
  const groups = [];
  let current = [];
  for (const mode of sorted) {
    if (current.length === 0) {
      current = [mode];
      continue;
    }
    const reference = current[0].frequency;
    if (Math.abs(mode.frequency - reference) <= toleranceHz) {
      current.push(mode);
    } else {
      if (current.length > 1) {
        groups.push(current);
      }
      current = [mode];
    }
  }
  if (current.length > 1) {
    groups.push(current);
  }
  return groups;
}

export function modalResponse(room, source, receiver, options = {}) {
  const frequencies = options.frequencies ?? defaultFrequencySweep();
  const rt60 = options.rt60 ?? 0.5;
  const maxModeFrequency = options.maxModeFrequency ?? 400;
  assertPositive(rt60, "rt60");
  const src = room.assertInside(source, "source");
  const rec = room.assertInside(receiver, "receiver");
  const modes = roomModes(room, { maxFrequency: maxModeFrequency });
  const c = room.speedOfSound;
  const dampingRate = 6.91 / rt60;
  const response = [];
  for (const frequency of frequencies) {
    assertPositive(frequency, "frequency");
    const omega = 2 * Math.PI * frequency;
    let re = 0;
    let im = 0;
    for (const mode of modes) {
      const coupling =
        modeShape(room, mode, src) * modeShape(room, mode, rec);
      if (Math.abs(coupling) < 1e-9) {
        continue;
      }
      const omegaMode = 2 * Math.PI * mode.frequency;
      const normFactor = modalNormFactor(mode);
      const denominatorRe = omegaMode * omegaMode - omega * omega;
      const denominatorIm = 2 * dampingRate * omega;
      const denominatorMag2 =
        denominatorRe * denominatorRe + denominatorIm * denominatorIm;
      const scale = (c * c * coupling) / (room.volume * normFactor);
      re += (scale * denominatorRe) / denominatorMag2;
      im -= (scale * denominatorIm) / denominatorMag2;
    }
    const magnitude = Math.hypot(re, im);
    response.push({
      frequency,
      re,
      im,
      magnitude,
      magnitudeDb: 20 * Math.log10(Math.max(magnitude, 1e-12)),
    });
  }
  return response;
}

export function modalNormFactor(mode) {
  let factor = 1;
  if (mode.nx > 0) {
    factor *= 2;
  }
  if (mode.ny > 0) {
    factor *= 2;
  }
  if (mode.nz > 0) {
    factor *= 2;
  }
  return factor;
}

export function defaultFrequencySweep(fromHz = 20, toHz = 300, pointsPerOctave = 24) {
  assertPositive(fromHz, "fromHz");
  assertPositive(toHz, "toHz");
  if (toHz <= fromHz) {
    throw new RangeError("toHz must exceed fromHz");
  }
  const frequencies = [];
  const octaves = Math.log2(toHz / fromHz);
  const count = Math.max(2, Math.round(octaves * pointsPerOctave) + 1);
  for (let i = 0; i < count; i++) {
    frequencies.push(fromHz * Math.pow(2, (octaves * i) / (count - 1)));
  }
  return frequencies;
}

export function findResponsePeaks(response, minProminenceDb = 3) {
  assertFinite(minProminenceDb, "minProminenceDb");
  const peaks = [];
  for (let i = 1; i + 1 < response.length; i++) {
    const prev = response[i - 1].magnitudeDb;
    const here = response[i].magnitudeDb;
    const next = response[i + 1].magnitudeDb;
    if (here > prev && here >= next) {
      const prominence = here - Math.max(prev, next);
      if (prominence >= 0) {
        peaks.push({ ...response[i], localProminenceDb: prominence });
      }
    }
  }
  const sorted = [...response].sort((a, b) => b.magnitudeDb - a.magnitudeDb);
  const reference = sorted.length ? sorted[0].magnitudeDb : 0;
  return peaks.filter((peak) => peak.magnitudeDb >= reference - 40);
}

export function modeDecayTime(mode, room, bandIndex = 2) {
  const rt = room.rt60(bandIndex, "eyring");
  const typeFactor = { axial: 1.15, tangential: 1.0, oblique: 0.9 }[mode.type];
  return rt * typeFactor;
}

export function suggestRoomRatios(height = 2.7) {
  assertPositive(height, "height");
  const ratios = [
    { name: "Louden 1 : 1.4 : 1.9", width: 1.4, length: 1.9 },
    { name: "Sepmeyer 1 : 1.28 : 1.54", width: 1.28, length: 1.54 },
    { name: "Bolt 1 : 1.5 : 2.5", width: 1.5, length: 2.5 },
    { name: "golden-ish 1 : 1.62 : 2.62", width: 1.62, length: 2.62 },
  ];
  return ratios.map((ratio) => ({
    name: ratio.name,
    height,
    width: height * ratio.width,
    length: height * ratio.length,
  }));
}

export function boltAreaCheck(room) {
  const ratios = [room.length, room.width, room.height]
    .sort((a, b) => a - b)
    .map((value, index, sorted) => value / sorted[0]);
  const middle = ratios[1];
  const largest = ratios[2];
  const inside =
    middle >= 1.1 && middle <= 1.9 && largest >= 1.4 && largest <= 3.2;
  return { ratios, insideBoltArea: inside };
}

export function listenerModalVariation(room, mode, positions) {
  if (!Array.isArray(positions) || positions.length === 0) {
    throw new TypeError("positions must be a non-empty array");
  }
  const values = positions.map((position) => modeShape(room, mode, position));
  const magnitudes = values.map((value) => Math.abs(value));
  const mean = magnitudes.reduce((sum, value) => sum + value, 0) / magnitudes.length;
  return {
    values,
    minMagnitude: Math.min(...magnitudes),
    maxMagnitude: Math.max(...magnitudes),
    meanMagnitude: mean,
    variationDb:
      20 *
      Math.log10(
        Math.max(...magnitudes, 1e-9) / Math.max(Math.min(...magnitudes), 1e-9),
      ),
  };
}

export function clampModeFrequency(frequency) {
  return clamp(frequency, 1, 20000);
}
