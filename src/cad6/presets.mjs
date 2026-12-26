import { makeSurface } from './surface.mjs';
import { refractiveIndex, WAVELENGTHS, achromatPowerSplit } from './glass.mjs';
import { cardinalPoints, imageDistanceForObject } from './paraxial.mjs';
import { cloneSystem } from './vec.mjs';
function surf(opts) {
  return makeSurface(opts);
}
function withImage(sys, backFocusMm) {
  const s = cloneSystem(sys);
  const last = s.surfaces[s.surfaces.length - 1];
  if (backFocusMm != null) last.thickness = backFocusMm;
  if (last.type !== 'image') {
    s.surfaces.push(surf({ name: 'IMAGE', type: 'image', radius: Infinity, thickness: 0, glass: 'AIR', semiDiameter: sys.imageSemiDiameter ?? 25 }));
  }
  return s;
}
export function focusSystemAtBackFocal(sys, wavelengthUm = WAVELENGTHS.d) {
  const bare = { ...sys, surfaces: sys.surfaces.filter((s) => s.type !== 'image') };
  const cp = cardinalPoints(bare, wavelengthUm);
  const s = cloneSystem(bare);
  s.surfaces[s.surfaces.length - 1].thickness = Math.max(0.1, cp.bfl);
  s.surfaces.push(surf({ name: 'IMAGE', type: 'image', radius: Infinity, thickness: 0, glass: 'AIR', semiDiameter: sys.imageSemiDiameter ?? 25 }));
  return s;
}

export function elementSurfaces(phi, glass, thickness, semiDiameter, gapAfter, shape = 0, name = 'element') {
  const n = refractiveIndex(glass, WAVELENGTHS.d);
  const dc = phi / (n - 1);
  const c1 = (dc * (1 + shape)) / 2;
  const c2 = (-dc * (1 - shape)) / 2;
  return [
    surf({ name: `${name} front`, radius: c1 ? 1 / c1 : Infinity, thickness, glass, semiDiameter }),
    surf({ name: `${name} back`, radius: c2 ? 1 / c2 : Infinity, thickness: gapAfter, glass: 'AIR', semiDiameter }),
  ];
}
export function buildFromElements(name, elements, opts = {}) {
  const surfaces = [];
  elements.forEach((el, i) => {
    surfaces.push(...elementSurfaces(el.phi, el.glass, el.thickness, el.semiDiameter, el.gapAfter ?? 0, el.shape ?? 0, el.name ?? `L${i + 1}`));
    if (opts.stopAfterElement === i) {
      surfaces.push(surf({ name: 'STOP', type: 'stop', radius: Infinity, thickness: opts.stopGap ?? 0.5, glass: 'AIR', semiDiameter: opts.stopSemiDiameter ?? el.semiDiameter * 0.8, isStop: true }));
    }
  });
  let sys = { name, objectDistance: opts.objectDistance ?? Infinity, objectHeight: opts.objectHeight, fieldsDeg: opts.fieldsDeg ?? [0, 5, 10], wavelengthUm: WAVELENGTHS.d, imageSemiDiameter: opts.imageSemiDiameter ?? 30, surfaces };
  sys = focusSystemAtBackFocal(sys);
  if (opts.targetFocalLength) {
    const efl = cardinalPoints(sys).efl;
    if (Number.isFinite(efl) && efl !== 0) {
      sys = scaleSystem(sys, Math.abs(opts.targetFocalLength / efl));
      sys.name = name;
      sys.fieldsDeg = opts.fieldsDeg ?? [0, 5, 10];
      sys.objectDistance = opts.objectDistance ?? Infinity;
    }
  }
  return sys;
}

export function singletPlanoConvex({ focalLength = 100, glass = 'BK7', semiDiameter = 12.5, centerThickness = 5 } = {}) {
  const n = refractiveIndex(glass, WAVELENGTHS.d);
  const R = (n - 1) * focalLength;
  const sys = {
    name: `Plano-convex singlet f=${focalLength}`,
    objectDistance: Infinity,
    fieldsDeg: [0, 2, 5],
    wavelengthUm: WAVELENGTHS.d,
    surfaces: [
      surf({ name: 'S1 convex', radius: R, thickness: centerThickness, glass, semiDiameter, isStop: true }),
      surf({ name: 'S2 plano', radius: Infinity, thickness: focalLength, glass: 'AIR', semiDiameter }),
    ],
  };
  return focusSystemAtBackFocal(sys);
}
export function singletBiconvex({ focalLength = 100, glass = 'BK7', semiDiameter = 12.5, centerThickness = 6 } = {}) {
  const n = refractiveIndex(glass, WAVELENGTHS.d);
  const a = 2 * (n - 1);
  const b = (centerThickness / n) * (n - 1) ** 2;
  const disc = Math.max(0, a * a - 4 * b / focalLength);
  const invR = (a - Math.sqrt(disc)) / (2 * b || 1);
  const R = centerThickness ? 1 / invR : a * focalLength;
  const sys = {
    name: `Biconvex singlet f=${focalLength}`,
    objectDistance: Infinity,
    fieldsDeg: [0, 2, 5],
    wavelengthUm: WAVELENGTHS.d,
    surfaces: [
      surf({ name: 'S1', radius: R, thickness: centerThickness, glass, semiDiameter, isStop: true }),
      surf({ name: 'S2', radius: -R, thickness: focalLength, glass: 'AIR', semiDiameter }),
    ],
  };
  return focusSystemAtBackFocal(sys);
}
export function singletMeniscus({ focalLength = 80, glass = 'BK7', semiDiameter = 10, centerThickness = 3 } = {}) {
  const n = refractiveIndex(glass, WAVELENGTHS.d);
  const R1 = 40;
  const phi = 1 / focalLength;
  const invR2 = 1 / R1 - phi / (n - 1);
  const R2 = 1 / invR2;
  const sys = {
    name: 'Meniscus singlet',
    objectDistance: Infinity,
    fieldsDeg: [0, 3, 6],
    surfaces: [
      surf({ name: 'S1', radius: R1, thickness: centerThickness, glass, semiDiameter, isStop: true }),
      surf({ name: 'S2', radius: R2, thickness: focalLength, glass: 'AIR', semiDiameter }),
    ],
  };
  return focusSystemAtBackFocal(sys);
}
export function achromaticDoublet({ focalLength = 100, semiDiameter = 15, crown = 'BK7', flint = 'F2' } = {}) {
  const phi = 1 / focalLength;
  const split = achromatPowerSplit(phi, crown, flint);
  const nc = refractiveIndex(crown, WAVELENGTHS.d);
  const nf = refractiveIndex(flint, WAVELENGTHS.d);
  const R1 = 62;
  const phiC1 = (nc - 1) / R1;
  const phiC2 = split.phi1 - phiC1;
  const R2 = (1 - nc) / phiC2;
  const phiF1 = (nf - 1) / R2;
  const phiF2 = split.phi2 - phiF1;
  const R3 = (1 - nf) / phiF2;
  const sys = {
    name: `Achromatic doublet ${crown}/${flint} f=${focalLength}`,
    objectDistance: Infinity,
    fieldsDeg: [0, 2, 5],
    wavelengthUm: WAVELENGTHS.d,
    surfaces: [
      surf({ name: 'Crown front', radius: R1, thickness: 6, glass: crown, semiDiameter, isStop: true }),
      surf({ name: 'Cemented', radius: R2, thickness: 3, glass: flint, semiDiameter }),
      surf({ name: 'Flint back', radius: R3, thickness: focalLength, glass: 'AIR', semiDiameter }),
    ],
  };
  const focused = focusSystemAtBackFocal(sys);
  const scaled = scaleSystem(focused, focalLength / cardinalPoints(focused).efl);
  scaled.name = sys.name;
  scaled.fieldsDeg = sys.fieldsDeg;
  scaled.objectDistance = Infinity;
  return scaled;
}
export function airSpacedDoublet(opts = {}) {
  const base = achromaticDoublet(opts);
  const bare = { ...base, surfaces: base.surfaces.filter((s) => s.type !== 'image') };
  const gap = opts.gap ?? 2;
  const semi = opts.semiDiameter ?? 15;
  const cementedR = bare.surfaces[1].radius;
  bare.surfaces.splice(1, 1,
    surf({ name: 'Crown back', radius: cementedR, thickness: gap, glass: 'AIR', semiDiameter: semi }),
    surf({ name: 'Flint front', radius: cementedR, thickness: 3, glass: opts.flint ?? 'F2', semiDiameter: semi }));
  bare.name = 'Air-spaced doublet';
  return focusSystemAtBackFocal(bare);
}
export function cookeTriplet({ focalLength = 50, semiDiameter = 6.5 } = {}) {
  const k = semiDiameter / 6.5;
  return buildFromElements(`Cooke triplet f=${focalLength}`, [
    { phi: 0.018, glass: 'BK7', thickness: 3, semiDiameter: 7.5 * k, gapAfter: 6, shape: 0.6, name: 'L1 crown' },
    { phi: -0.015, glass: 'SF10', thickness: 2, semiDiameter: 5.5 * k, gapAfter: 6, shape: 0, name: 'L2 flint' },
    { phi: 0.018, glass: 'BK7', thickness: 3, semiDiameter: 9.5 * k, gapAfter: 40, shape: -0.6, name: 'L3 crown' },
  ], { fieldsDeg: [0, 10, 20], stopAfterElement: 0, stopSemiDiameter: 5.5 * k, targetFocalLength: focalLength });
}

export function tessarLike({ focalLength = 50, semiDiameter = 8 } = {}) {
  const k = semiDiameter / 8;
  return buildFromElements(`Tessar-like 4 element f=${focalLength}`, [
    { phi: 0.02, glass: 'BK7', thickness: 3, semiDiameter: 8 * k, gapAfter: 4, shape: 0.5, name: 'L1' },
    { phi: -0.017, glass: 'SF10', thickness: 2, semiDiameter: 7 * k, gapAfter: 5, shape: 0, name: 'L2' },
    { phi: 0.014, glass: 'BK7', thickness: 3, semiDiameter: 9.5 * k, gapAfter: 1, shape: 0.3, name: 'L3' },
    { phi: 0.008, glass: 'F2', thickness: 2, semiDiameter: 9.5 * k, gapAfter: 35, shape: -0.3, name: 'L4' },
  ], { fieldsDeg: [0, 12, 24], stopAfterElement: 1, stopSemiDiameter: 6.5 * k, targetFocalLength: focalLength });
}

export function doubleGauss({ focalLength = 50, semiDiameter = 11 } = {}) {
  const k = semiDiameter / 11;
  return buildFromElements(`Double Gauss f=${focalLength}`, [
    { phi: 0.02, glass: 'BK7', thickness: 3.5, semiDiameter: 11 * k, gapAfter: 3, shape: 0.5, name: 'L1' },
    { phi: 0.013, glass: 'SK16', thickness: 3, semiDiameter: 10 * k, gapAfter: 2, shape: 0.3, name: 'L2' },
    { phi: -0.02, glass: 'SF10', thickness: 2, semiDiameter: 9 * k, gapAfter: 7, shape: 0, name: 'L3' },
    { phi: -0.02, glass: 'SF10', thickness: 2, semiDiameter: 9 * k, gapAfter: 2, shape: 0, name: 'L4' },
    { phi: 0.013, glass: 'SK16', thickness: 3, semiDiameter: 10 * k, gapAfter: 3, shape: -0.3, name: 'L5' },
    { phi: 0.02, glass: 'BK7', thickness: 3.5, semiDiameter: 11 * k, gapAfter: 30, shape: -0.5, name: 'L6' },
  ], { fieldsDeg: [0, 10, 20], stopAfterElement: 2, stopSemiDiameter: 8.5 * k, targetFocalLength: focalLength });
}

export function cameraLens({ focalLength = 35, fNumber = 2.8 } = {}) {
  const semi = Math.max(5, 30.77 / fNumber);
  const sys = tessarLike({ focalLength, semiDiameter: semi });
  sys.name = `Camera lens ${focalLength}mm f/${fNumber}`;
  sys.fieldsDeg = [0, 15, 30];
  return sys;
}

export function wideAngleLens({ focalLength = 18, semiDiameter = 22 } = {}) {
  const k = semiDiameter / 22;
  return buildFromElements(`Retrofocus wide angle f=${focalLength}`, [
    { phi: -0.022, glass: 'BK7', thickness: 3, semiDiameter: 22 * k, gapAfter: 9, shape: -0.5, name: 'Front negative' },
    { phi: 0.04, glass: 'SK16', thickness: 4, semiDiameter: 19 * k, gapAfter: 3, shape: 0.5, name: 'L2' },
    { phi: -0.026, glass: 'SF10', thickness: 2, semiDiameter: 18 * k, gapAfter: 4, shape: 0, name: 'L3' },
    { phi: 0.045, glass: 'BK7', thickness: 4, semiDiameter: 23 * k, gapAfter: 20, shape: -0.5, name: 'Rear positive' },
  ], { fieldsDeg: [0, 15, 30], stopAfterElement: 1, stopSemiDiameter: 4.5 * k, targetFocalLength: focalLength });
}

export function telephotoLens({ focalLength = 135, semiDiameter = 22 } = {}) {
  const k = semiDiameter / 22;
  return buildFromElements(`Telephoto f=${focalLength}`, [
    { phi: 0.009, glass: 'BK7', thickness: 6, semiDiameter: 22 * k, gapAfter: 38, shape: 0.5, name: 'Front positive' },
    { phi: -0.0045, glass: 'SF10', thickness: 3, semiDiameter: 19 * k, gapAfter: 80, shape: 0, name: 'Rear negative' },
  ], { fieldsDeg: [0, 4, 8], stopAfterElement: 0, stopSemiDiameter: 20 * k, targetFocalLength: focalLength });
}

export function keplerianTelescope({ objectiveF = 500, eyepieceF = 25, objectiveSemi = 40 } = {}) {
  const obj = achromaticDoublet({ focalLength: objectiveF, semiDiameter: objectiveSemi });
  const eyeSemi = 12;
  const n = refractiveIndex('BK7', WAVELENGTHS.d);
  const Reye = 2 * (n - 1) * eyepieceF;
  const surfaces = obj.surfaces.filter((s) => s.type !== 'image');
  surfaces[surfaces.length - 1].thickness = objectiveF + eyepieceF - 12;
  surfaces.push(surf({ name: 'Eyepiece front', radius: Reye, thickness: 4, glass: 'BK7', semiDiameter: eyeSemi }));
  surfaces.push(surf({ name: 'Eyepiece back', radius: -Reye, thickness: eyepieceF, glass: 'AIR', semiDiameter: eyeSemi }));
  const sys = {
    name: `Keplerian telescope ${objectiveF}/${eyepieceF}`,
    objectDistance: Infinity,
    fieldsDeg: [0, 0.5, 1],
    surfaces,
    telescope: { objectiveF, eyepieceF, magnification: -objectiveF / eyepieceF },
  };
  return withImage(sys, eyepieceF * 0.8);
}
export function galileanTelescope({ objectiveF = 200, eyepieceF = -50, objectiveSemi = 25 } = {}) {
  const obj = singletBiconvex({ focalLength: objectiveF, semiDiameter: objectiveSemi });
  const surfaces = obj.surfaces.filter((s) => s.type !== 'image');
  surfaces[surfaces.length - 1].thickness = objectiveF + eyepieceF - 8;
  const n = refractiveIndex('BK7', WAVELENGTHS.d);
  const R = 2 * (n - 1) * Math.abs(eyepieceF);
  surfaces.push(surf({ name: 'Negative eyepiece front', radius: -R, thickness: 2, glass: 'BK7', semiDiameter: 10 }));
  surfaces.push(surf({ name: 'Negative eyepiece back', radius: R, thickness: 30, glass: 'AIR', semiDiameter: 10 }));
  return withImage({ name: 'Galilean telescope', objectDistance: Infinity, fieldsDeg: [0, 1, 2], surfaces }, 30);
}
export function newtonianReflector({ focalLength = 1000, semiDiameter = 100 } = {}) {
  const sys = {
    name: 'Newtonian paraboloid primary (folded)',
    objectDistance: Infinity,
    fieldsDeg: [0, 0.5, 1],
    surfaces: [
      surf({ name: 'Primary mirror', type: 'reflect', radius: -2 * focalLength, thickness: -focalLength, glass: 'AIR', semiDiameter, conic: -1, isStop: true, coatingReflectance: 0.92 }),
      surf({ name: 'IMAGE', type: 'image', radius: Infinity, thickness: 0, glass: 'AIR', semiDiameter: 25 }),
    ],
  };
  return sys;
}

export function cassegrain({ primaryF = 600, secondaryMagnification = 4, semiDiameter = 100 } = {}) {
  const k = primaryF / 600;
  const sys = {
    name: 'Cassegrain (folded)',
    objectDistance: Infinity,
    fieldsDeg: [0, 0.3, 0.6],
    surfaces: [
      surf({ name: 'Primary', type: 'reflect', radius: -1200 * k, thickness: -520 * k, glass: 'AIR', semiDiameter: semiDiameter, conic: -1, isStop: true, coatingReflectance: 0.92 }),
      surf({ name: 'Secondary', type: 'reflect', radius: -185 * k, thickness: 600 * k, glass: 'AIR', semiDiameter: semiDiameter * 0.2, conic: -2, coatingReflectance: 0.92 }),
      surf({ name: 'IMAGE', type: 'image', radius: Infinity, thickness: 0, glass: 'AIR', semiDiameter: 60 }),
    ],
    cassegrain: { primaryF, secondaryMagnification },
  };
  return sys;
}

export function microscopeObjective({ magnification = 10, numericalAperture = 0.25, tubeLength = 160 } = {}) {
  const f = tubeLength / magnification;
  const semi = Math.max(3, f * numericalAperture * 1.4);
  const phiEach = 0.56 / f;
  const sys = buildFromElements(`Microscope objective ${magnification}x NA${numericalAperture}`, [
    { phi: phiEach, glass: 'BK7', thickness: 4, semiDiameter: semi, gapAfter: 3, shape: 0.6, name: 'Front group' },
    { phi: phiEach, glass: 'SK16', thickness: 4, semiDiameter: semi * 1.1, gapAfter: tubeLength, shape: -0.4, name: 'Rear group' },
  ], { fieldsDeg: [0], stopAfterElement: 0, stopSemiDiameter: semi * 0.72, targetFocalLength: f, imageSemiDiameter: 10 });
  const cp0 = cardinalPoints(sys);
  const objectDistance = Math.max(2, f * (1 + 1 / magnification) - (cp0.frontPrincipalZ - cp0.zFirst));
  sys.objectDistance = objectDistance;
  sys.objectHeight = 0.3;
  const imageDistance = imageDistanceForObject(sys, objectDistance);
  sys.surfaces[sys.surfaces.length - 2].thickness = Math.abs(imageDistance);
  sys.microscope = { magnification, numericalAperture, tubeLength, focalLength: f };
  return sys;
}

export function microscopeSystem({ objectiveMag = 10, eyepieceF = 25 } = {}) {
  const obj = microscopeObjective({ magnification: objectiveMag });
  const surfaces = obj.surfaces.filter((s) => s.type !== 'image');
  surfaces[surfaces.length - 1].thickness = 120;
  const n = refractiveIndex('BK7', WAVELENGTHS.d);
  const R = 2 * (n - 1) * eyepieceF;
  surfaces.push(surf({ name: 'Eyepiece f', radius: R, thickness: 4, glass: 'BK7', semiDiameter: 11 }));
  surfaces.push(surf({ name: 'Eyepiece b', radius: -R, thickness: 20, glass: 'AIR', semiDiameter: 11 }));
  return withImage({ name: 'Compound microscope', objectDistance: obj.objectDistance, objectHeight: 0.5, surfaces }, 20);
}
export function beamExpander({ magnification = 5, inputSemi = 2 } = {}) {
  const f1 = -20;
  const f2 = 20 * magnification;
  const n = refractiveIndex('BK7', WAVELENGTHS.d);
  const R1 = 2 * (n - 1) * Math.abs(f1);
  const R2 = 2 * (n - 1) * f2;
  const sep = f2 + f1;
  const sys = {
    name: `Galilean beam expander ${magnification}x`,
    objectDistance: Infinity,
    fieldsDeg: [0],
    surfaces: [
      surf({ name: 'Neg f', radius: -R1, thickness: 2, glass: 'BK7', semiDiameter: inputSemi * 2, isStop: true }),
      surf({ name: 'Neg b', radius: R1, thickness: sep, glass: 'AIR', semiDiameter: inputSemi * 2 }),
      surf({ name: 'Pos f', radius: R2, thickness: 5, glass: 'BK7', semiDiameter: inputSemi * magnification * 1.5 }),
      surf({ name: 'Pos b', radius: -R2, thickness: 60, glass: 'AIR', semiDiameter: inputSemi * magnification * 1.5 }),
    ],
  };
  return withImage(sys, 60);
}
export function fThetaScanLens({ focalLength = 100, semiDiameter = 13 } = {}) {
  const base = cookeTriplet({ focalLength, semiDiameter: semiDiameter * 50 / focalLength });
  base.name = 'F-theta scan lens (triplet base)';
  base.scan = { fTheta: true, focalLength };
  base.fieldsDeg = [0, 10, 20];
  return base;
}
export function asphericSinglet({ focalLength = 25, semiDiameter = 12, glass = 'PMMA' } = {}) {
  const n = refractiveIndex(glass, WAVELENGTHS.d);
  const R = (n - 1) * focalLength;
  const sys = {
    name: 'Aspheric singlet (conic + poly)',
    objectDistance: Infinity,
    fieldsDeg: [0, 3, 6],
    surfaces: [
      surf({ name: 'Aspheric front', radius: R, thickness: 5, glass, semiDiameter, conic: -0.6, aspheric: [-1e-5, 2e-7, -1e-9], isStop: true }),
      surf({ name: 'Plano back', radius: Infinity, thickness: focalLength, glass: 'AIR', semiDiameter }),
    ],
  };
  return focusSystemAtBackFocal(sys);
}
export function fisheyeLens({ focalLength = 8, semiDiameter = 24 } = {}) {
  const k = semiDiameter / 24;
  return buildFromElements(`Fisheye-ish f=${focalLength}`, [
    { phi: -0.03, glass: 'BK7', thickness: 3, semiDiameter: 24 * k, gapAfter: 6, shape: -0.6, name: 'Dome negative' },
    { phi: 0.07, glass: 'SK16', thickness: 4, semiDiameter: 19 * k, gapAfter: 3, shape: 0.5, name: 'L2' },
    { phi: 0.05, glass: 'BK7', thickness: 4, semiDiameter: 22 * k, gapAfter: 10, shape: -0.5, name: 'Rear' },
  ], { fieldsDeg: [0, 25, 50], stopAfterElement: 0, stopSemiDiameter: 4 * k, targetFocalLength: focalLength, imageSemiDiameter: 14 });
}

export const PRESETS = {
  singletPlanoConvex,
  singletBiconvex,
  singletMeniscus,
  achromaticDoublet,
  airSpacedDoublet,
  cookeTriplet,
  tessarLike,
  doubleGauss,
  cameraLens,
  wideAngleLens,
  telephotoLens,
  keplerianTelescope,
  galileanTelescope,
  newtonianReflector,
  cassegrain,
  microscopeObjective,
  microscopeSystem,
  beamExpander,
  fThetaScanLens,
  asphericSinglet,
  fisheyeLens,
};
export function listPresets() {
  return Object.keys(PRESETS);
}
export function makePreset(name, opts = {}) {
  const fn = PRESETS[name];
  if (!fn) throw new RangeError(`unknown preset ${name}; available: ${listPresets().join(', ')}`);
  return fn(opts);
}
export function scaleSystem(sys, factor) {
  const s = cloneSystem(sys);
  for (const surf of s.surfaces) {
    if (Number.isFinite(surf.radius)) surf.radius *= factor;
    surf.thickness *= factor;
    if (surf.semiDiameter) surf.semiDiameter *= factor;
    if (surf.aspheric) {
      surf.aspheric = surf.aspheric.map((a, i) => a / factor ** (3 + 2 * i));
    }
  }
  if (Number.isFinite(s.objectDistance)) s.objectDistance *= factor;
  s.name = `${s.name ?? 'system'} x${factor}`;
  return s;
}
export function reverseSystem(sys) {
  const optical = sys.surfaces.filter((s) => s.type !== 'image');
  const reversed = [];
  for (let i = optical.length - 1; i >= 0; i--) {
    const s = optical[i];
    const prevGlass = i > 0 ? optical[i - 1].glass : sys.objectGlass ?? 'AIR';
    const nextThickness = i > 0 ? optical[i - 1].thickness : 50;
    reversed.push(surf({
      name: `rev ${s.name ?? i}`,
      type: s.type,
      radius: Number.isFinite(s.radius) ? -s.radius : Infinity,
      thickness: nextThickness,
      glass: prevGlass,
      semiDiameter: s.semiDiameter,
      conic: s.conic,
      aspheric: s.aspheric ? s.aspheric.map((a) => -a) : undefined,
      isStop: s.isStop,
    }));
  }
  const out = { name: `Reversed ${sys.name ?? ''}`, objectDistance: Infinity, fieldsDeg: sys.fieldsDeg ?? [0, 5], surfaces: reversed };
  return focusSystemAtBackFocal(out);
}
