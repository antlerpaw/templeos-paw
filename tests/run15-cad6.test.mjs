import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as O from '../src/cad6/index.mjs';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${a} ≈ ${b} ±${tol}`);

test('BK7 Sellmeier nd and Abbe match catalog', () => {
  near(O.refractiveIndex('BK7', 0.58756), 1.5168, 0.0002);
  near(O.abbeNumber('BK7'), 64.17, 0.15);
  assert.equal(O.glassCode('BK7'), '517642');
});

test('fused silica and CaF2 indices, normal dispersion', () => {
  near(O.refractiveIndex('FUSED_SILICA', 0.58756), 1.45846, 0.0003);
  near(O.refractiveIndex('CaF2', 0.58756), 1.43385, 0.0005);
  assert.ok(O.refractiveIndex('BK7', 0.48613) > O.refractiveIndex('BK7', 0.65627));
  assert.ok(O.dnDlambda('BK7', 0.58756) < 0);
  assert.ok(O.groupIndex('BK7', 0.58756) > O.refractiveIndex('BK7', 0.58756));
});

test('glass catalog has crowns and flints, achromat split sums to total', () => {
  assert.ok(O.listGlasses().length >= 20);
  assert.ok(O.abbeNumber('F2') < 40);
  assert.ok(O.abbeNumber('SF11') < 30);
  const split = O.achromatPowerSplit(0.01, 'BK7', 'F2');
  near(split.phi1 + split.phi2, 0.01, 1e-12);
  assert.ok(split.phi1 > 0 && split.phi2 < 0);
  const custom = O.cauchyFromNdVd(1.52, 60);
  near(O.refractiveIndex(custom, 0.58756), 1.52, 1e-9);
  near(O.abbeNumber(custom), 60, 0.01);
});

test('Snell, Fresnel, TIR and Brewster', () => {
  near(O.snellAngleDeg(30, 1, 1.5), 19.47, 0.01);
  assert.ok(Number.isNaN(O.snellAngleDeg(60, 1.5, 1)));
  near(O.criticalAngleDeg(1.5, 1), 41.81, 0.01);
  near(O.brewsterAngleDeg(1, 1.5), 56.31, 0.01);
  const f = O.fresnelReflectance(1, 1, 1.5168);
  near(f.r, ((1.5168 - 1) / (1.5168 + 1)) ** 2, 1e-9);
  assert.equal(O.fresnelReflectance(Math.cos(1.2), 1.5, 1).tir, true);
});

test('prism minimum deviation', () => {
  const dev = O.minimumDeviationPrism(60, 1.5168);
  near(dev, 38.65, 0.2);
  near(O.deviationThroughPrism(60, 1.5168, (60 + dev) / 2), dev, 0.05);
});

test('sphere/conic/aspheric/Zernike sag', () => {
  const sphere = { radius: 50, conic: 0, semiDiameter: 10 };
  near(O.surfaceSag(sphere, 0, 10), 50 - Math.sqrt(2500 - 100), 1e-9);
  const paraboloid = { radius: -2000, conic: -1, semiDiameter: 100 };
  near(O.surfaceSag(paraboloid, 0, 100), -10000 / 4000, 1e-9);
  const asph = { radius: Infinity, aspheric: [1e-4], semiDiameter: 10 };
  near(O.surfaceSag(asph, 0, 10), 1, 1e-12);
  near(O.zernikePolynomial(4, 0, 0), -Math.sqrt(3), 1e-12);
  near(O.zernikePolynomial(11, 1, 0), Math.sqrt(5), 1e-12);
  const zsurf = { radius: Infinity, semiDiameter: 10, zernike: { 4: 0.01 } };
  near(O.surfaceSag(zsurf, 0, 0), -0.01 * Math.sqrt(3), 1e-12);
  assert.equal(O.conicTypeName(-1), 'paraboloid');
});

test('surface normal and intersection on sphere', () => {
  const surf = O.makeSurface({ radius: 50, thickness: 5, glass: 'BK7', semiDiameter: 20 });
  const hit = O.intersectSurface(surf, 0, [0, 10, -5], O.normalize([0, 0, 1]));
  assert.ok(hit);
  near(hit.point[2], 50 - Math.sqrt(2500 - 100), 1e-7);
  assert.ok(hit.normal[1] < 0 && hit.normal[2] > 0);
});

test('plano-convex singlet EFL, BFL, cardinal points', () => {
  const sys = O.singletPlanoConvex({ focalLength: 100 });
  const cp = O.cardinalPoints(sys);
  near(cp.efl, 100, 0.01);
  assert.ok(cp.bfl < cp.efl && cp.bfl > 90);
  near(cp.determinant, 1, 1e-9);
  near(cp.backPrincipalZ - cp.frontPrincipalZ, cp.principalPlaneSeparation, 1e-9);
  near(O.focalMmToDiopters(cp.efl), 10, 0.01);
});

test('ABCD matrices: thin lens, transfer, determinant', () => {
  const M = O.mat2Mul(O.transferMatrix(50), O.thinLensMatrix(50));
  near(O.mat2Det(M), 1, 1e-12);
  const out = O.mat2Vec(M, [10, 0]);
  near(out[0], 0, 1e-9);
  near(O.thickLensFocalLength(100, -100, 0, 1.5), 100, 1e-9);
  near(O.twoLensSystemPower(0.01, 0.01, 0), 0.02, 1e-12);
});

test('paraxial magnification and image distance (thin-lens conjugate)', () => {
  const sys = O.singletBiconvex({ focalLength: 50, semiDiameter: 10 });
  const m = O.magnification(sys, 100);
  assert.ok(m < -0.8 && m > -1.25, `m=${m}`);
  const img = O.imageDistanceForObject(sys, 100);
  assert.ok(img > 80 && img < 115, `img=${img}`);
  assert.ok(Math.abs(O.longitudinalMagnification(sys, 100)) > 0.5);
});

test('sequential trace: chief ray hits image near f*tan(field)', () => {
  const sys = O.cookeTriplet({});
  const chief = O.chiefRay(sys, { fieldDeg: 10 });
  assert.equal(chief.status, 'image');
  near(chief.imagePoint[1], 50 * Math.tan(10 * Math.PI / 180), 0.5);
  assert.ok(chief.intensity > 0.7 && chief.intensity <= 1);
  assert.ok(chief.opl > chief.geometricPath * 0.99);
});

test('aperture vignetting is detected', () => {
  const sys = O.singletBiconvex({ focalLength: 50, semiDiameter: 5 });
  const ray = O.makeRay([0, 20, -5], [0, 0, 1]);
  const tr = O.traceRay(sys, ray);
  assert.equal(tr.status, 'vignetted');
  const vf = O.vignettingFactor(sys, 0, { count: 101 });
  assert.ok(vf.factor > 0.9);
});

test('paraboloid Newtonian focuses on-axis perfectly, sphere does not', () => {
  const newt = O.newtonianReflector({ focalLength: 1000, semiDiameter: 100 });
  const spot = O.spotDiagram(newt, 0, { count: 61 });
  assert.ok(spot.rmsRadiusUm < 0.01, `rms=${spot.rmsRadiusUm}`);
  const sph = O.cloneSystem(newt);
  sph.surfaces[0].conic = 0;
  assert.ok(O.spotDiagram(sph, 0, { count: 61 }).rmsRadiusUm > 10);
  near(O.cardinalPoints(newt).efl, 1000, 1e-6);
  assert.ok(O.wavefrontFromOPL(newt, { count: 61 }).rmsWaves < 1e-6);
});

test('Cassegrain folded trace focuses and EFL matches chief ray', () => {
  const sys = O.cassegrain({});
  const spot = O.spotDiagram(sys, 0, { count: 61 });
  assert.equal(spot.points.length, 61);
  assert.ok(spot.rmsRadiusUm < 500);
  const cp = O.cardinalPoints(sys);
  assert.ok(cp.efl > 3000 && cp.efl < 6000, `efl=${cp.efl}`);
  const chief = O.chiefRay(sys, { fieldDeg: 0.3 });
  const implied = Math.abs(chief.imagePoint[1] / Math.tan(0.3 * Math.PI / 180));
  near(implied, cp.efl, cp.efl * 0.05);
});

test('achromatic doublet kills most longitudinal chromatic aberration', () => {
  const singlet = O.chromaticFocalShift(O.singletBiconvex({ focalLength: 100 }));
  const doublet = O.chromaticFocalShift(O.achromaticDoublet({ focalLength: 100 }));
  assert.ok(doublet.bflSpread < singlet.bflSpread / 8, `${doublet.bflSpread} vs ${singlet.bflSpread}`);
  near(O.cardinalPoints(O.achromaticDoublet({ focalLength: 100 })).efl, 100, 0.05);
  const latS = O.lateralColor(O.singletBiconvex({}), 5).spreadUm;
  const latD = O.lateralColor(O.achromaticDoublet({}), 5).spreadUm;
  assert.ok(latD < latS / 5);
});

test('Seidel coefficients nonzero for singlet, coma zero on-axis symmetry check', () => {
  const s = O.seidelCoefficients(O.singletBiconvex({ focalLength: 100 }), { fieldDeg: 5 });
  assert.ok(Math.abs(s.S1) > 0.001);
  assert.ok(s.perSurface.length === 2);
  near(s.petzvalSum, O.petzvalSum(O.singletBiconvex({ focalLength: 100 })), 1e-12);
  const wf = O.seidelWavefront(s, 1, 0, 1);
  assert.ok(Number.isFinite(wf.total));
});

test('longitudinal spherical aberration sign/magnitude for plano-convex', () => {
  const lsa = O.longitudinalSphericalAberration(O.singletPlanoConvex({ focalLength: 100, semiDiameter: 12.5 }));
  assert.ok(lsa.marginalLSA < -0.5 && lsa.marginalLSA > -4, `lsa=${lsa.marginalLSA}`);
});

test('spot diagram, best focus improves RMS', () => {
  const sys = O.singletPlanoConvex({ focalLength: 100 });
  const spot = O.spotDiagram(sys, 0, { count: 127 });
  assert.ok(spot.rmsRadiusUm > 50 && spot.rmsRadiusUm < 200);
  assert.ok(spot.stats.geoRadius > spot.stats.rmsRadius);
  const bf = O.bestFocus(sys, 0, { rangeMm: 3, steps: 41, count: 61 });
  assert.ok(bf.rmsUm < spot.rmsRadiusUm);
  assert.ok(bf.shiftFromImageMm < 0);
  const tf = O.throughFocusSpot(sys, [-1, 0, 1], 0, { count: 61 });
  assert.ok(tf[0].rmsUm < tf[2].rmsUm);
});

test('diffraction: Airy radius, cutoff, MTF limits', () => {
  const sys = O.cookeTriplet({});
  const airy = O.airyRadiusMm(sys, 0.58756);
  near(airy, 1.22 * 0.00058756 * O.fNumber(sys), 1e-9);
  const fc = O.diffractionCutoffLpMm(sys, 0.58756);
  near(O.mtfDiffractionLimited(0, sys), 1, 1e-12);
  near(O.mtfDiffractionLimited(fc / 2, sys), 0.391, 0.002);
  assert.equal(O.mtfDiffractionLimited(fc * 1.1, sys), 0);
  near(O.encircledEnergyAiry(1), 0.838, 0.03);
  const curve = O.mtfCurve(sys, [0, 10, 30], {});
  assert.equal(curve[0].combined, 1);
  assert.ok(curve[2].diffraction < curve[1].diffraction);
});

test('PSF from Zernike: ideal centered, aberration drops peak', () => {
  const ideal = O.psfFromZernike({}, { size: 64 });
  near(ideal.centroidPx[0], 32, 0.01);
  near(ideal.centroidPx[1], 32, 0.01);
  const aberrated = O.psfFromZernike({ 11: 0.5 }, { size: 64 });
  assert.ok(aberrated.peakValue < ideal.peakValue * 0.3);
  near(aberrated.totalPower, ideal.totalPower, ideal.totalPower * 0.01);
  const psfSys = O.psfFromSystem(O.cookeTriplet({}), 0, { size: 32 });
  assert.ok(psfSys.strehlFromPsfPeak >= 0 && psfSys.strehlFromPsfPeak <= 1.01);
});

test('Zernike fit recovers synthetic coefficients', () => {
  const samples = O.fibonacciDisk(300).map((p) => {
    const rho = Math.hypot(p[0], p[1]);
    const theta = Math.atan2(p[1], p[0]);
    return { pupil: p, rho, theta, opdWavesCentered: 0.3 * O.zernikePolynomial(11, rho, theta) + 0.1 * O.zernikePolynomial(4, rho, theta) };
  });
  const fit = O.fitZernike(samples, 11);
  near(fit.coeffs[11], 0.3, 1e-6);
  near(fit.coeffs[4], 0.1, 1e-6);
  assert.ok(fit.rmsResidual < 1e-9);
  near(O.strehlFromRmsWaves(0), 1, 1e-12);
  assert.equal(O.marechalCriterion(0.05).diffractionLimited, true);
});

test('distortion of triplet is small at 10 degrees', () => {
  const rows = O.distortion(O.cookeTriplet({}), [0, 10, 20]);
  assert.equal(rows[0].distortionPercent, 0);
  assert.ok(Math.abs(rows[1].distortionPercent) < 2);
  assert.ok(Math.abs(rows[2].distortionPercent) < 5);
});

test('astigmatism estimate returns finite tangential/sagittal foci', () => {
  const ast = O.astigmatismEstimate(O.cookeTriplet({}), 10);
  assert.ok(Number.isFinite(ast.tangentialZ));
  assert.ok(Number.isFinite(ast.sagittalZ));
  assert.ok(Math.abs(ast.astigmaticDifference) < 5);
});

test('presets: camera/triplet/tessar/telephoto/wide EFL near target', () => {
  near(O.cardinalPoints(O.cookeTriplet({ focalLength: 50 })).efl, 50, 0.1);
  near(O.cardinalPoints(O.tessarLike({ focalLength: 50 })).efl, 50, 0.1);
  near(O.cardinalPoints(O.doubleGauss({ focalLength: 50 })).efl, 50, 0.1);
  near(O.cardinalPoints(O.cameraLens({ focalLength: 35 })).efl, 35, 0.1);
  near(O.cardinalPoints(O.telephotoLens({ focalLength: 135 })).efl, 135, 0.5);
  near(O.cardinalPoints(O.wideAngleLens({ focalLength: 18 })).efl, 18, 0.1);
  near(O.cardinalPoints(O.fisheyeLens({ focalLength: 8 })).efl, 8, 0.1);
  assert.ok(O.listPresets().length >= 18);
  for (const name of O.listPresets()) {
    const sys = O.makePreset(name);
    assert.ok(O.validateSystem(sys).ok, name);
    assert.ok(O.spotDiagram(sys, 0, { count: 37 }).points.length > 5, name);
  }
});

test('telescope angular magnification (Keplerian inverted, Galilean upright)', () => {
  const kep = O.keplerianTelescope({ objectiveF: 500, eyepieceF: 25 });
  const chief = O.chiefRay(kep, { fieldDeg: 0.5 });
  const outDeg = Math.atan2(chief.finalDir[1], chief.finalDir[2]) * 180 / Math.PI;
  assert.ok(outDeg < -5 && outDeg > -15, `out=${outDeg}`);
  near(O.telescopeMagnification(500, 25), -20, 1e-12);
  const gal = O.galileanTelescope({});
  const gChief = O.chiefRay(gal, { fieldDeg: 1 });
  const gOut = Math.atan2(gChief.finalDir[1], gChief.finalDir[2]) * 180 / Math.PI;
  assert.ok(gOut > 2 && gOut < 6, `gal=${gOut}`);
  const expander = O.beamExpander({ magnification: 5 });
  const bChief = O.chiefRay(expander, { fieldDeg: 1 });
  const bOut = Math.atan2(bChief.finalDir[1], bChief.finalDir[2]) * 180 / Math.PI;
  assert.ok(Math.abs(bOut) < 0.5, `expander out=${bOut}`);
});

test('microscope objective magnification and finite conjugate trace', () => {
  const sys = O.microscopeObjective({ magnification: 10, numericalAperture: 0.25 });
  near(O.magnification(sys, sys.objectDistance), -10, 0.5);
  const spot = O.spotDiagram(sys, 0, { count: 61 });
  assert.ok(spot.points.length > 20);
  near(spot.stats.centroid[1], -3, 1.0);
  const mm = O.microscopeMagnification(16, 25, 160);
  near(mm.total, -100, 1e-9);
});

test('entrance/exit pupils are near stop for triplet', () => {
  const sys = O.cookeTriplet({});
  const pupils = O.entranceExitPupils(sys);
  assert.ok(pupils.entrance.radius > 3 && pupils.entrance.radius < 10);
  assert.ok(pupils.exit.radius > 3 && pupils.exit.radius < 10);
  assert.ok(Math.abs(pupils.entrance.z - pupils.stopZ) < 20);
});

test('Gaussian beam ABCD and Rayleigh range', () => {
  const zR = O.rayleighRange(0.5, 0.6328);
  near(zR, Math.PI * 0.25 / 0.0006328, 1);
  near(O.gaussianBeamRadius(0.5, 0.6328, zR), 0.5 * Math.SQRT2, 1e-9);
  const q = O.gaussianBeamThroughABCD({ re: 0, im: zR }, O.transferMatrix(100));
  near(q.re, 100, 1e-9);
  near(q.im, zR, 1e-9);
});

test('damped least squares improves triplet merit', () => {
  const sys = O.cookeTriplet({});
  const variables = [0, 1, 3, 4, 6, 7].map((i) => ({ surface: i, field: 'curvature', step: 0.0005, maxStep: 0.01 }));
  variables.push({ surface: 7, field: 'thickness', min: 5, max: 90, step: 0.5 });
  const before = O.meritFunction(sys, { fieldsDeg: [0, 10], count: 37, targetEfl: 50, eflWeight: 0.01 });
  const result = O.dampedLeastSquares(sys, variables, { fieldsDeg: [0, 10], count: 37, targetEfl: 50, eflWeight: 0.01, maxIterations: 8 });
  assert.ok(result.merit < before.merit * 0.7, `${result.merit} vs ${before.merit}`);
  assert.ok(result.history.length >= 2);
});

test('coordinate descent and Nelder-Mead refocus a defocused singlet', () => {
  const sys = O.singletPlanoConvex({ focalLength: 100 });
  const defocused = O.cloneSystem(sys);
  defocused.surfaces[1].thickness += 3;
  const variable = [{ surface: 1, field: 'thickness', min: 50, max: 150, step: 1 }];
  const cd = O.coordinateDescent(defocused, variable, { fieldsDeg: [0], count: 37, rounds: 25 });
  assert.ok(cd.rmsUm < O.spotDiagram(defocused, 0, { count: 37 }).rmsRadiusUm);
  const nm = O.nelderMead(defocused, variable, { fieldsDeg: [0], count: 37, maxIterations: 60 });
  assert.ok(nm.rmsUm < 80, `nm rms=${nm.rmsUm}`);
});

test('Monte Carlo tolerancing: statistics, yield, reproducibility', () => {
  const sys = O.cookeTriplet({});
  const mc = O.monteCarloTolerance(sys, { trials: 40, seed: 42, count: 25, specRmsUm: 500 });
  assert.equal(mc.results.length, 40);
  assert.ok(mc.meanRmsUm >= mc.bestRmsUm && mc.worstRmsUm >= mc.meanRmsUm);
  assert.ok(mc.yieldFraction >= 0 && mc.yieldFraction <= 1);
  const mc2 = O.monteCarloTolerance(sys, { trials: 40, seed: 42, count: 25, specRmsUm: 500 });
  near(mc.meanRmsUm, mc2.meanRmsUm, 1e-9);
  const rss = O.rssToleranceBudget([3, 4]);
  near(rss.rss, 5, 1e-12);
  near(rss.worstCase, 7, 1e-12);
});

test('ghost reflections and stray light estimate', () => {
  const sys = O.achromaticDoublet({});
  const ghosts = O.ghostReflectionPaths(sys);
  assert.ok(ghosts.length >= 3);
  assert.ok(ghosts[0].relativeIntensity >= ghosts[ghosts.length - 1].relativeIntensity);
  const stray = O.strayLightEstimate(sys);
  assert.ok(stray.veilingGlarePercent > 0 && stray.veilingGlarePercent < 5);
  assert.ok(stray.transmission > 0.85 && stray.transmission < 1);
  const baffle = O.baffleCheck(O.cookeTriplet({}), { afterSurface: 1, offset: 2, radius: 20, fieldsDeg: [0, 10] });
  assert.equal(baffle.vignettes, false);
});

test('decenter and tilt perturb trace but still image', () => {
  const sys = O.singletBiconvex({ focalLength: 100, semiDiameter: 12 });
  const tilted = O.cloneSystem(sys);
  tilted.surfaces[0].tilt = [0.5, 0];
  tilted.surfaces[0].decenter = [0.2, 0];
  const a = O.chiefRay(sys, { fieldDeg: 0 });
  const b = O.chiefRay(tilted, { fieldDeg: 0 });
  assert.equal(b.status, 'image');
  assert.ok(Math.abs(b.imagePoint[1] - a.imagePoint[1]) > 0.01);
});

test('grating surface diffracts by grating equation', () => {
  const sys = {
    name: 'grating',
    objectDistance: Infinity,
    surfaces: [
      O.makeSurface({ name: 'G', type: 'grating', radius: Infinity, thickness: 50, glass: 'AIR', semiDiameter: 10, isStop: true }),
      O.makeSurface({ name: 'IMAGE', type: 'image', radius: Infinity, thickness: 0, glass: 'AIR', semiDiameter: 60 }),
    ],
  };
  sys.surfaces[0].gratingPeriodUm = 1;
  sys.surfaces[0].gratingOrder = 1;
  const tr = O.traceRay(sys, O.makeRay([0, 0, -5], [0, 0, 1], { wavelengthUm: 0.5 }));
  assert.equal(tr.status, 'image');
  near(Math.asin(Math.abs(tr.finalDir[1])) * 180 / Math.PI, 30, 0.5);
});

test('export JSON/CSV/Zemax-like round trips and SVG', () => {
  const sys = O.cookeTriplet({});
  const json = O.exportJSON(sys);
  const back = O.importJSON(json);
  near(O.cardinalPoints(back).efl, 50, 0.1);
  const csv = O.exportCSV(sys);
  assert.ok(csv.startsWith('index,name,type,radius_mm'));
  assert.equal(csv.trim().split('\n').length, sys.surfaces.length + 1);
  const zemax = O.exportZemaxLike(sys);
  const parsed = O.parseZemaxLike(zemax);
  assert.equal(parsed.surfaces.length, sys.surfaces.length);
  near(O.cardinalPoints(parsed).efl, 50, 0.5);
  const svg = O.exportSVG(sys, { fieldsDeg: [0, 10] });
  assert.ok(svg.includes('<svg') && svg.includes('polyline') && svg.includes('IMAGE'));
  const spotSvg = O.exportSpotSVG(O.spotDiagram(sys, 0, { count: 37 }).points, {});
  assert.ok(spotSvg.includes('Spot diagram'));
  assert.ok(O.reportText(sys).includes('EFL'));
  assert.ok(O.glassSummaryCSV().includes('BK7'));
});

test('units conversion', () => {
  near(O.convertLength(25.4, 'mm', 'inch'), 1, 1e-12);
  near(O.convertLength(1, 'm', 'mm'), 1000, 1e-9);
  near(O.wavelengthConvert(587.56, 'nm', 'um'), 0.58756, 1e-12);
  near(O.dioptersToFocalMm(10), 100, 1e-12);
  assert.throws(() => O.convertLength(1, 'mm', 'furlong'));
});

test('scale and reverse system', () => {
  const sys = O.cookeTriplet({ focalLength: 50 });
  const scaled = O.scaleSystem(sys, 2);
  near(O.cardinalPoints(scaled).efl, 100, 0.2);
  const reversed = O.reverseSystem(O.achromaticDoublet({ focalLength: 100 }));
  assert.ok(Math.abs(O.cardinalPoints(reversed).efl) > 50);
  assert.ok(O.spotDiagram(reversed, 0, { count: 37 }).points.length > 10);
});

test('system summary and polychromatic spot', () => {
  const sys = O.cameraLens({ focalLength: 35, fNumber: 2.8 });
  const summary = O.systemSummary(sys, { fieldsDeg: [0, 15] });
  near(summary.eflMm, 35, 0.1);
  assert.ok(summary.fNumber > 1.5 && summary.fNumber < 4);
  assert.ok(summary.airyRadiusUm > 0);
  const poly = O.polychromaticSpot(O.achromaticDoublet({}), 0, { count: 37 });
  assert.equal(poly.perWavelength.length, 3);
  assert.ok(poly.rmsUm > 0);
  const enc = O.encircledEnergyFromSpot(poly.points, [0.01, 0.1, 1]);
  assert.ok(enc[2].fraction >= enc[0].fraction);
});

test('thermal focus shift and sensitivity table', () => {
  const sys = O.cookeTriplet({});
  const thermal = O.thermalFocusShift(sys, 20);
  assert.ok(Number.isFinite(thermal.backFocalShiftMm));
  assert.ok(Math.abs(thermal.eflShiftMm) < 0.1);
  const sens = O.variableSensitivity(sys, [{ surface: 0, field: 'radius', step: 0.1 }], { fieldsDeg: [0], count: 25 });
  assert.ok(Number.isFinite(sens[0].dRmsUm));
});

test('validation catches bad surfaces', () => {
  assert.throws(() => O.makeSurface({ radius: 0 }));
  assert.equal(O.validateSystem({ surfaces: [] }).ok, false);
  assert.equal(O.validateSystem(O.cookeTriplet({})).ok, true);
  assert.throws(() => O.refractiveIndex('NOPE_GLASS', 0.55));
  assert.throws(() => O.makePreset('nope'));
});
