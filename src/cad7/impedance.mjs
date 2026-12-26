import {
  assertFinite,
  assertNonNegative,
  assertPositive,
  characteristicImpedance,
  clamp,
  complex,
  complexAbs,
  complexAdd,
  complexCot,
  complexDiv,
  complexMul,
  complexScale,
  complexSub,
  complexTan,
  speedOfSound,
} from "./core.mjs";

export function reflectionCoefficient(surfaceImpedance, temperatureC = 20) {
  const z0 = characteristicImpedance(temperatureC);
  const numerator = complexSub(surfaceImpedance, complex(z0, 0));
  const denominator = complexAdd(surfaceImpedance, complex(z0, 0));
  return complexDiv(numerator, denominator);
}

export function absorptionFromImpedance(surfaceImpedance, temperatureC = 20) {
  const reflection = reflectionCoefficient(surfaceImpedance, temperatureC);
  const magnitude = complexAbs(reflection);
  return clamp(1 - magnitude * magnitude, 0, 1);
}

export function obliqueAbsorption(surfaceImpedance, angleRadians, temperatureC = 20) {
  assertFinite(angleRadians, "angleRadians");
  const z0 = characteristicImpedance(temperatureC);
  const cosAngle = Math.cos(angleRadians);
  if (cosAngle <= 0) {
    return 0;
  }
  const scaled = complexScale(surfaceImpedance, cosAngle);
  const numerator = complexSub(scaled, complex(z0, 0));
  const denominator = complexAdd(scaled, complex(z0, 0));
  const magnitude = complexAbs(complexDiv(numerator, denominator));
  return clamp(1 - magnitude * magnitude, 0, 1);
}

export function randomIncidenceAbsorption(surfaceImpedance, temperatureC = 20) {
  const steps = 90;
  let weightedSum = 0;
  let weightTotal = 0;
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * (Math.PI / 2) * 0.98;
    const weight = Math.sin(2 * angle);
    weightedSum += weight * obliqueAbsorption(surfaceImpedance, angle, temperatureC);
    weightTotal += weight;
  }
  return weightedSum / weightTotal;
}

export function delanyBazleyProperties(frequency, flowResistivity, temperatureC = 20) {
  assertPositive(frequency, "frequency");
  assertPositive(flowResistivity, "flowResistivity");
  const rho = 1.204;
  const c = speedOfSound(temperatureC);
  const z0 = rho * c;
  const x = (rho * frequency) / flowResistivity;
  const characteristic = complex(
    z0 * (1 + 0.0571 * Math.pow(x, -0.754)),
    -z0 * 0.087 * Math.pow(x, -0.732),
  );
  const wavenumberBase = (2 * Math.PI * frequency) / c;
  const propagation = complex(
    wavenumberBase * (1 + 0.0978 * Math.pow(x, -0.7)),
    -wavenumberBase * 0.189 * Math.pow(x, -0.595),
  );
  return { characteristicImpedance: characteristic, wavenumber: propagation, x };
}

export function mikiProperties(frequency, flowResistivity, temperatureC = 20) {
  assertPositive(frequency, "frequency");
  assertPositive(flowResistivity, "flowResistivity");
  const rho = 1.204;
  const c = speedOfSound(temperatureC);
  const z0 = rho * c;
  const x = frequency / flowResistivity;
  const characteristic = complex(
    z0 * (1 + 0.07 * Math.pow(x, -0.632)),
    -z0 * 0.107 * Math.pow(x, -0.632),
  );
  const wavenumberBase = (2 * Math.PI * frequency) / c;
  const propagation = complex(
    wavenumberBase * (1 + 0.109 * Math.pow(x, -0.618)),
    -wavenumberBase * 0.16 * Math.pow(x, -0.618),
  );
  return { characteristicImpedance: characteristic, wavenumber: propagation, x };
}

export function porousLayerImpedance(
  frequency,
  thickness,
  flowResistivity,
  options = {},
) {
  assertPositive(thickness, "thickness");
  const model = options.model ?? "delany-bazley";
  const properties =
    model === "miki"
      ? mikiProperties(frequency, flowResistivity, options.temperatureC)
      : delanyBazleyProperties(frequency, flowResistivity, options.temperatureC);
  const kd = complexScale(properties.wavenumber, thickness);
  const cot = complexCot(kd);
  const impedance = complexMul(properties.characteristicImpedance, cot);
  return complex(impedance.im, -impedance.re);
}

export function porousAbsorberAlpha(
  frequency,
  thickness,
  flowResistivity,
  options = {},
) {
  const airGap = options.airGap ?? 0;
  assertNonNegative(airGap, "airGap");
  if (airGap === 0) {
    const impedance = porousLayerImpedance(
      frequency,
      thickness,
      flowResistivity,
      options,
    );
    return absorptionFromImpedance(impedance, options.temperatureC);
  }
  const layers = [
    { type: "porous", thickness, flowResistivity },
    { type: "air", thickness: airGap },
  ];
  const impedance = multilayerImpedance(frequency, layers, options);
  return absorptionFromImpedance(impedance, options.temperatureC);
}

export function layerTransferMatrix(frequency, layer, options = {}) {
  assertPositive(layer.thickness, "layer.thickness");
  const temperatureC = options.temperatureC ?? 20;
  const c = speedOfSound(temperatureC);
  let characteristic;
  let wavenumber;
  if (layer.type === "air") {
    characteristic = complex(characteristicImpedance(temperatureC), 0);
    wavenumber = complex((2 * Math.PI * frequency) / c, 0);
  } else if (layer.type === "porous") {
    const model = options.model ?? "delany-bazley";
    const properties =
      model === "miki"
        ? mikiProperties(frequency, layer.flowResistivity, temperatureC)
        : delanyBazleyProperties(frequency, layer.flowResistivity, temperatureC);
    characteristic = properties.characteristicImpedance;
    wavenumber = properties.wavenumber;
  } else {
    throw new RangeError(`unknown layer type "${layer.type}"`);
  }
  const kd = complexScale(wavenumber, layer.thickness);
  const cosKd = complex(
    Math.cos(kd.re) * Math.cosh(kd.im),
    -Math.sin(kd.re) * Math.sinh(kd.im),
  );
  const sinKd = complex(
    Math.sin(kd.re) * Math.cosh(kd.im),
    Math.cos(kd.re) * Math.sinh(kd.im),
  );
  const j = complex(0, 1);
  return {
    t11: cosKd,
    t12: complexMul(j, complexMul(characteristic, sinKd)),
    t21: complexMul(j, complexDiv(sinKd, characteristic)),
    t22: cosKd,
  };
}

export function multiplyTransferMatrices(a, b) {
  return {
    t11: complexAdd(complexMul(a.t11, b.t11), complexMul(a.t12, b.t21)),
    t12: complexAdd(complexMul(a.t11, b.t12), complexMul(a.t12, b.t22)),
    t21: complexAdd(complexMul(a.t21, b.t11), complexMul(a.t22, b.t21)),
    t22: complexAdd(complexMul(a.t21, b.t12), complexMul(a.t22, b.t22)),
  };
}

export function multilayerImpedance(frequency, layers, options = {}) {
  if (!Array.isArray(layers) || layers.length === 0) {
    throw new TypeError("layers must be a non-empty array");
  }
  let total = null;
  for (const layer of layers) {
    const matrix = layerTransferMatrix(frequency, layer, options);
    total = total === null ? matrix : multiplyTransferMatrices(total, matrix);
  }
  return complexDiv(total.t11, total.t21);
}

export function multilayerAlpha(frequency, layers, options = {}) {
  const impedance = multilayerImpedance(frequency, layers, options);
  return absorptionFromImpedance(impedance, options.temperatureC);
}

export function quarterWaveDepth(frequency, temperatureC = 20) {
  assertPositive(frequency, "frequency");
  return speedOfSound(temperatureC) / (4 * frequency);
}

export function quarterWaveFrequency(depth, temperatureC = 20) {
  assertPositive(depth, "depth");
  return speedOfSound(temperatureC) / (4 * depth);
}

export function helmholtzResonanceFrequency(options) {
  const { neckArea, cavityVolume, neckLength, neckRadius, temperatureC = 20 } =
    options;
  assertPositive(neckArea, "neckArea");
  assertPositive(cavityVolume, "cavityVolume");
  assertPositive(neckLength, "neckLength");
  const radius = neckRadius ?? Math.sqrt(neckArea / Math.PI);
  assertPositive(radius, "neckRadius");
  const endCorrection = 1.7 * radius;
  const effectiveLength = neckLength + endCorrection;
  const c = speedOfSound(temperatureC);
  return (c / (2 * Math.PI)) * Math.sqrt(neckArea / (cavityVolume * effectiveLength));
}

export function designHelmholtzVolume(targetFrequency, neckArea, neckLength, options = {}) {
  assertPositive(targetFrequency, "targetFrequency");
  assertPositive(neckArea, "neckArea");
  assertPositive(neckLength, "neckLength");
  const radius = options.neckRadius ?? Math.sqrt(neckArea / Math.PI);
  const effectiveLength = neckLength + 1.7 * radius;
  const c = speedOfSound(options.temperatureC ?? 20);
  const omega = 2 * Math.PI * targetFrequency;
  return (neckArea * c * c) / (omega * omega * effectiveLength);
}

export function helmholtzAbsorptionCurve(frequencies, options) {
  const resonance = helmholtzResonanceFrequency(options);
  const quality = options.qualityFactor ?? 8;
  assertPositive(quality, "qualityFactor");
  const peakAlpha = clamp(options.peakAlpha ?? 0.9, 0, 1);
  return frequencies.map((frequency) => {
    assertPositive(frequency, "frequency");
    const detuning = frequency / resonance - resonance / frequency;
    const alpha = peakAlpha / (1 + quality * quality * detuning * detuning);
    return { frequency, alpha, resonanceFrequency: resonance };
  });
}

export function helmholtzImpedance(frequency, options) {
  assertPositive(frequency, "frequency");
  const resonance = helmholtzResonanceFrequency(options);
  const quality = options.qualityFactor ?? 8;
  const z0 = characteristicImpedance(options.temperatureC ?? 20);
  const resistance = z0 / Math.max(options.peakAlpha ?? 0.9, 0.01);
  const reactance =
    resistance * quality * (frequency / resonance - resonance / frequency);
  return complex(resistance * 0.5, reactance);
}

export function membraneResonanceFrequency(surfaceMass, cavityDepth, temperatureC = 20) {
  assertPositive(surfaceMass, "surfaceMass");
  assertPositive(cavityDepth, "cavityDepth");
  const rho = 1.204;
  const c = speedOfSound(temperatureC);
  return (c / (2 * Math.PI)) * Math.sqrt(rho / (surfaceMass * cavityDepth));
}

export function membraneAbsorberCurve(frequencies, surfaceMass, cavityDepth, options = {}) {
  const resonance = membraneResonanceFrequency(
    surfaceMass,
    cavityDepth,
    options.temperatureC,
  );
  const quality = options.qualityFactor ?? 3;
  const peakAlpha = clamp(options.peakAlpha ?? 0.8, 0, 1);
  return frequencies.map((frequency) => {
    const detuning = frequency / resonance - resonance / frequency;
    return {
      frequency,
      alpha: peakAlpha / (1 + quality * quality * detuning * detuning),
      resonanceFrequency: resonance,
    };
  });
}

export function perforatedPanelResonance(options) {
  const {
    perforationRatio,
    panelThickness,
    cavityDepth,
    holeDiameter,
    temperatureC = 20,
  } = options;
  assertPositive(perforationRatio, "perforationRatio");
  if (perforationRatio >= 1) {
    throw new RangeError("perforationRatio must be below 1");
  }
  assertPositive(panelThickness, "panelThickness");
  assertPositive(cavityDepth, "cavityDepth");
  assertPositive(holeDiameter, "holeDiameter");
  const effectiveLength = panelThickness + 0.8 * holeDiameter;
  const c = speedOfSound(temperatureC);
  return (
    (c / (2 * Math.PI)) *
    Math.sqrt(perforationRatio / (cavityDepth * effectiveLength))
  );
}

export function perforationRatio(holeDiameter, holeSpacing, pattern = "square") {
  assertPositive(holeDiameter, "holeDiameter");
  assertPositive(holeSpacing, "holeSpacing");
  const holeArea = (Math.PI * holeDiameter * holeDiameter) / 4;
  if (pattern === "square") {
    return holeArea / (holeSpacing * holeSpacing);
  }
  if (pattern === "triangular") {
    return holeArea / ((Math.sqrt(3) / 2) * holeSpacing * holeSpacing);
  }
  throw new RangeError(`unknown perforation pattern "${pattern}"`);
}

export function schroederDiffuserDepths(prime, designFrequency, options = {}) {
  if (!Number.isInteger(prime) || prime < 3) {
    throw new RangeError("prime must be an integer >= 3");
  }
  assertPositive(designFrequency, "designFrequency");
  const c = speedOfSound(options.temperatureC ?? 20);
  const wavelength = c / designFrequency;
  const depths = [];
  for (let n = 0; n < prime; n++) {
    const residue = (n * n) % prime;
    depths.push((residue * wavelength) / (2 * prime));
  }
  return {
    prime,
    designFrequency,
    wavelength,
    depths,
    maxDepth: Math.max(...depths),
    sequence: depths.map((depth) => Math.round((depth * 2 * prime) / wavelength)),
  };
}

export function diffuserWellWidth(prime, maxFrequency, temperatureC = 20) {
  assertPositive(maxFrequency, "maxFrequency");
  const wavelength = speedOfSound(temperatureC) / maxFrequency;
  return wavelength / 2;
}

export function flowResistivityEstimate(densityKgPerM3, fibreDiameterMicrons = 10) {
  assertPositive(densityKgPerM3, "densityKgPerM3");
  assertPositive(fibreDiameterMicrons, "fibreDiameterMicrons");
  const referenceDensity = 30;
  const referenceResistivity = 12000;
  const densityFactor = Math.pow(densityKgPerM3 / referenceDensity, 1.6);
  const fibreFactor = Math.pow(10 / fibreDiameterMicrons, 1.2);
  return referenceResistivity * densityFactor * fibreFactor;
}

export function absorberAlphaBands(thickness, flowResistivity, options = {}) {
  const bands = options.bands ?? [63, 125, 250, 500, 1000, 2000, 4000, 8000];
  return bands.map((frequency) => ({
    frequency,
    alpha: porousAbsorberAlpha(frequency, thickness, flowResistivity, options),
  }));
}

export function nrcFromBands(alphaByFrequency) {
  const needed = [250, 500, 1000, 2000];
  let sum = 0;
  for (const frequency of needed) {
    const entry = alphaByFrequency.find((item) => item.frequency === frequency);
    if (!entry) {
      throw new RangeError(`missing absorption data at ${frequency} Hz`);
    }
    sum += entry.alpha;
  }
  return Math.round((sum / needed.length) * 20) / 20;
}

export function airLayerImpedance(frequency, depth, temperatureC = 20) {
  assertPositive(frequency, "frequency");
  assertPositive(depth, "depth");
  const z0 = characteristicImpedance(temperatureC);
  const k = (2 * Math.PI * frequency) / speedOfSound(temperatureC);
  const cot = complexCot(complex(k * depth, 0));
  const impedance = complexMul(complex(z0, 0), cot);
  return complex(impedance.im, -impedance.re);
}

export function specificImpedanceFromAlpha(alpha, temperatureC = 20) {
  assertFinite(alpha, "alpha");
  if (alpha < 0 || alpha > 1) {
    throw new RangeError("alpha must be within [0,1]");
  }
  const z0 = characteristicImpedance(temperatureC);
  const reflectionMagnitude = Math.sqrt(1 - alpha);
  if (reflectionMagnitude >= 1) {
    return complex(Infinity, 0);
  }
  const normalised = (1 + reflectionMagnitude) / (1 - reflectionMagnitude);
  return complex(z0 * normalised, 0);
}

export function impedanceTubeAlpha(standingWaveRatio) {
  assertPositive(standingWaveRatio, "standingWaveRatio");
  if (standingWaveRatio < 1) {
    throw new RangeError("standing wave ratio must be >= 1");
  }
  const reflectionMagnitude = (standingWaveRatio - 1) / (standingWaveRatio + 1);
  return 1 - reflectionMagnitude * reflectionMagnitude;
}

export function doubleLeafResonance(surfaceMass1, surfaceMass2, cavityDepth, temperatureC = 20) {
  assertPositive(surfaceMass1, "surfaceMass1");
  assertPositive(surfaceMass2, "surfaceMass2");
  assertPositive(cavityDepth, "cavityDepth");
  const rho = 1.204;
  const c = speedOfSound(temperatureC);
  const stiffness = (rho * c * c) / cavityDepth;
  const omega = Math.sqrt(stiffness * (1 / surfaceMass1 + 1 / surfaceMass2));
  return omega / (2 * Math.PI);
}

export function massLawTransmissionLoss(surfaceMass, frequency) {
  assertPositive(surfaceMass, "surfaceMass");
  assertPositive(frequency, "frequency");
  return 20 * Math.log10(surfaceMass * frequency) - 47;
}

export function coincidenceFrequency(thickness, bendingStiffnessPerMass, temperatureC = 20) {
  assertPositive(thickness, "thickness");
  assertPositive(bendingStiffnessPerMass, "bendingStiffnessPerMass");
  const c = speedOfSound(temperatureC);
  return (c * c) / (2 * Math.PI) / Math.sqrt(bendingStiffnessPerMass);
}
