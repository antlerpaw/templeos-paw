import test from "node:test";
import assert from "node:assert/strict";
import * as hvac from "../src/cad13/index.mjs";
function close(actual, expected, tolerance, label = "value") {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ": " + actual + " vs " + expected + " tol " + tolerance);
}
test("saturation pressure at 25C matches Magnus reference", () => {
  close(hvac.saturationPressurePa(25), 3167, 25);
  close(hvac.saturationPressurePa(0), 610.94, 1);
  assert.ok(hvac.saturationPressureAshraePa(25) > 3100);
  assert.ok(hvac.saturationPressureAshraePa(25) < 3250);
});
test("humidity ratio and dew point round trip", () => {
  const w = hvac.humidityRatioFromRh(25, 0.5);
  close(w, 0.00988, 0.0003);
  close(hvac.relativeHumidityFromW(25, w), 0.5, 0.005);
  close(hvac.dewPointFromW(w), hvac.dewPointC(25, 0.5), 0.2);
  close(hvac.dewPointC(25, 1), 25, 0.1);
});
test("enthalpy formula analytic", () => {
  close(hvac.enthalpyKjPerKg(25, 0.01), 1.006 * 25 + 0.01 * (2501 + 1.86 * 25), 1e-9);
  close(hvac.tempFromEnthalpyW(hvac.enthalpyKjPerKg(30, 0.012), 0.012), 30, 1e-9);
});
test("wet bulb between dew point and dry bulb, equals at saturation", () => {
  const wb = hvac.wetBulbC(30, 0.5);
  assert.ok(wb < 30);
  assert.ok(wb > hvac.dewPointC(30, 0.5));
  close(hvac.wetBulbC(25, 1), 25, 0.01);
  close(hvac.wetBulbStullC(30, 0.5), wb, 1.5);
});
test("air state density and specific volume plausible", () => {
  const state = hvac.makeAirState(20, 0.5);
  close(state.densityKgM3, 1.199, 0.01);
  close(state.specificVolumeM3PerKg, 0.84, 0.02);
  assert.ok(state.enthalpyKjPerKg > 38 && state.enthalpyKjPerKg < 42);
});
test("mixing air conserves humidity ratio and enthalpy", () => {
  const a = hvac.makeAirState(32, 0.4);
  const b = hvac.makeAirState(24, 0.5);
  const mixed = hvac.mixAirStates(a, b, 1, 3);
  close(mixed.humidityRatio, (a.humidityRatio + 3 * b.humidityRatio) / 4, 1e-6);
  close(mixed.enthalpyKjPerKg, (a.enthalpyKjPerKg + 3 * b.enthalpyKjPerKg) / 4, 0.05);
  assert.ok(mixed.tempC > 24 && mixed.tempC < 32);
});
test("heating coil keeps humidity ratio and power matches enthalpy", () => {
  const inlet = hvac.makeAirState(5, 0.8);
  const result = hvac.heatingCoil(inlet, 2, 25);
  close(result.stateOut.humidityRatio, inlet.humidityRatio, 1e-9);
  close(result.powerKw, 2 * (result.stateOut.enthalpyKjPerKg - inlet.enthalpyKjPerKg), 1e-9);
  assert.ok(result.powerKw > 38 && result.powerKw < 44);
});
test("cooling coil dehumidifies and SHR in range", () => {
  const inlet = hvac.makeAirState(28, 0.6);
  const result = hvac.coolingCoil(inlet, 1.5, 11, 0.1);
  assert.ok(result.stateOut.tempC < 14);
  assert.ok(result.stateOut.humidityRatio < inlet.humidityRatio);
  assert.ok(result.condensateKgS > 0);
  assert.ok(result.shr > 0.4 && result.shr < 1);
  close(result.totalCoolingKw, result.sensibleCoolingKw + result.latentCoolingKw, 1e-9);
});
test("humidifier and adiabatic humidifier mass balance", () => {
  const inlet = hvac.makeAirState(20, 0.3);
  const steam = hvac.steamHumidifier(inlet, 1, 0.009);
  close(steam.steamKgS, 0.009 - inlet.humidityRatio, 1e-9);
  const adiabatic = hvac.adiabaticHumidifier(hvac.makeAirState(32, 0.3), 1, 0.85);
  assert.ok(adiabatic.stateOut.tempC < 32);
  assert.ok(adiabatic.stateOut.humidityRatio > hvac.makeAirState(32, 0.3).humidityRatio);
  close(adiabatic.stateOut.enthalpyKjPerKg, hvac.makeAirState(32, 0.3).enthalpyKjPerKg, 0.5);
});
test("heat recovery ventilator effectiveness", () => {
  const outdoor = hvac.makeAirState(-5, 0.8);
  const exhaust = hvac.makeAirState(21, 0.4);
  const result = hvac.heatRecoveryVentilator(outdoor, exhaust, 0.5, 0.8, 0.6);
  close(result.supply.tempC, -5 + 0.8 * 26, 0.01);
  assert.ok(result.recoveredKw > 0);
});
test("u-value of insulated wall analytic", () => {
  const layers = [
    { thicknessM: 0.24, conductivityWmK: 0.77 },
    { thicknessM: 0.15, conductivityWmK: 0.035 },
  ];
  const r = 0.13 + 0.04 + 0.24 / 0.77 + 0.15 / 0.035;
  close(hvac.uValue(layers), 1 / r, 1e-9);
  assert.ok(hvac.uValue(layers) < 0.22);
  const interfaces = hvac.layerInterfaceTemps(layers, 21, -15);
  close(interfaces.interfaceTempsC.at(-1), -15, 1e-9);
});
test("conduction, solar and occupant loads", () => {
  close(hvac.conductionW(0.2, 50, 24, 32), 80, 1e-9);
  close(hvac.solarGainW(10, 600, 0.4, 0.8, 0.9), 1728, 1e-9);
  const people = hvac.occupantHeatW(10, 1.2, 0.65);
  close(people.sensibleW + people.latentW, people.totalW, 1e-9);
  assert.ok(people.perPersonW > 120 && people.perPersonW < 135);
});
test("solar position noon summer higher than winter", () => {
  const summer = hvac.solarPosition(52.23, 172, 12);
  const winter = hvac.solarPosition(52.23, 355, 12);
  assert.ok(summer.altitudeDeg > 55);
  assert.ok(winter.altitudeDeg < 20);
  assert.ok(hvac.facadeIrradianceWm2(52.23, 172, 12, 180).total > 300);
  assert.equal(hvac.facadeIrradianceWm2(52.23, 172, 0, 180).total, 0);
});
test("design heating and cooling loads sum of parts", () => {
  const heating = hvac.designHeatingLoadW({
    envelope: [{ name: "wall", uValue: 0.2, areaM2: 100 }, { name: "roof", uValue: 0.15, areaM2: 80 }],
    volumeM3: 300, airChangesPerHour: 0.5,
  }, 21, -15);
  close(heating.transmissionW, (20 + 12) * 36, 1e-9);
  assert.ok(heating.totalW > heating.transmissionW);
  const cooling = hvac.designCoolingLoadW({
    floorAreaM2: 100, volumeM3: 300, occupants: 10, lightingWm2: 8,
    envelope: [{ name: "wall", uValue: 0.2, areaM2: 100 }],
    glazing: [{ name: "glass", areaM2: 20, irradianceWm2: 500, shgc: 0.4 }],
    equipment: [{ count: 10, powerW: 80 }],
    airChangesPerHour: 0.5,
  });
  close(cooling.totalWithoutSafetyW, cooling.sensibleW + cooling.latentW, 1e-9);
  assert.ok(cooling.solarW > 3000);
});
test("RC zone step and degree days", () => {
  const next = hvac.rcZoneStep(20, 30, 0, 3600, 100, 3600, 0);
  close(next, 20 + 100 * 10 * 3600 / 3600000, 1e-9);
  const dd = hvac.degreeDays([8, 18, 28], 18);
  assert.equal(dd.heatingDegreeDays, 10);
  assert.equal(dd.coolingDegreeDays, 10);
});
test("duct geometry and equivalent diameter", () => {
  close(hvac.circularAreaM2(0.4), Math.PI * 0.16 / 4, 1e-12);
  close(hvac.hydraulicDiameterM(0.6, 0.3), 0.4, 1e-12);
  const de = hvac.equivalentDiameterM(0.6, 0.3);
  assert.ok(de > 0.4 && de < 0.5);
  close(hvac.velocityPressurePa(10), 60, 1e-9);
  close(hvac.velocityFromPressurePa(60), 10, 1e-9);
});
test("friction factor laminar exact and turbulent Haaland plausible", () => {
  close(hvac.frictionFactor(1000, 0.00009, 0.4), 0.064, 1e-12);
  const f = hvac.frictionFactor(100000, 0.00009, 0.4);
  assert.ok(f > 0.013 && f < 0.022);
  close(hvac.frictionFactorColebrook(100000, 0.00009, 0.4), f, 0.002);
  assert.equal(hvac.flowRegime(1000), "laminar");
  assert.equal(hvac.flowRegime(100000), "turbulent");
});
test("Darcy pressure drop scales with length and roughly flow squared", () => {
  const base = hvac.darcyPressureDropPa({ volumeFlowM3s: 1, diameterM: 0.4, lengthM: 10 });
  const longer = hvac.darcyPressureDropPa({ volumeFlowM3s: 1, diameterM: 0.4, lengthM: 20 });
  const faster = hvac.darcyPressureDropPa({ volumeFlowM3s: 2, diameterM: 0.4, lengthM: 10 });
  close(longer.pressureDropPa, 2 * base.pressureDropPa, 1e-9);
  assert.ok(faster.pressureDropPa / base.pressureDropPa > 3.4);
  assert.ok(faster.pressureDropPa / base.pressureDropPa < 4.2);
  assert.ok(base.velocityMs > 7.9 && base.velocityMs < 8.0);
});
test("equal friction sizing hits target gradient", () => {
  const sized = hvac.sizeDuctEqualFriction(1.2, 1.0);
  close(sized.pressureGradientPaPerM, 1.0, 0.02);
  assert.equal(hvac.nextStandardDiameterMm(sized.diameterMm) >= sized.diameterMm, true);
  const byVelocity = hvac.sizeDuctByVelocity(1.2, 6);
  close(byVelocity.areaM2, 0.2, 1e-12);
});
test("fitting losses and duct run total", () => {
  close(hvac.fittingLossPa("exitLoss", 10), 60, 1e-9);
  assert.ok(hvac.elbowCoefficient(1) > hvac.elbowCoefficient(2));
  close(hvac.expansionCoefficient(0.1, 0.2), 0.25, 1e-12);
  const run = hvac.ductRunPressurePa([
    { name: "main", volumeFlowM3s: 1, diameterM: 0.4, lengthM: 10, fittings: ["elbow90Smooth", "teeBranch"] },
  ]);
  assert.ok(run.totalPa > run.details[0].frictionPa);
  close(run.totalPa, run.details[0].frictionPa + run.details[0].fittingsPa, 1e-9);
});
test("fan affinity laws cubic power", () => {
  const scaled = hvac.fanAffinity({ volumeFlowM3s: 2, pressurePa: 500, powerW: 2000, speedRpm: 1450 }, 0.5);
  close(scaled.volumeFlowM3s, 1, 1e-12);
  close(scaled.pressurePa, 125, 1e-12);
  close(scaled.powerW, 250, 1e-12);
  close(hvac.vsdPowerW(10000, 0.5), 1250, 1e-9);
});
test("fan operating point balances fan and system curves", () => {
  const point = hvac.fanOperatingPoint(1000, 4, 100);
  close(hvac.fanCurvePressurePa(point.flowM3s, 1000, 4), point.pressurePa, 1e-6);
  close(hvac.systemCurvePressurePa(point.flowM3s, 100), point.pressurePa, 1e-9);
  close(point.flowM3s, Math.sqrt(1000 / (100 + 1000 / 16)), 1e-6);
});
test("pump power, head conversion and operating point", () => {
  close(hvac.pressureFromHeadPa(10), 998 * 9.80665 * 10, 1e-6);
  close(hvac.headFromPressurePa(hvac.pressureFromHeadPa(17)), 17, 1e-12);
  const point = hvac.pumpOperatingPoint(40, 0.1, 10, 200000);
  close(hvac.pumpCurveHeadM(point.flowM3s, 40, 0.1), point.headM, 1e-6);
  assert.ok(hvac.pumpShaftPowerW(0.05, 20, 0.7) > hvac.pumpHydraulicPowerW(0.05, 20));
});
test("valve Kv and equal percentage characteristic", () => {
  close(hvac.valveKv(10, 1), 10, 1e-12);
  close(hvac.valveFlowM3h(10, 0.25), 5, 1e-12);
  close(hvac.equalPercentageValveFlow(1, 50), 1, 1e-12);
  close(hvac.equalPercentageValveFlow(0.5, 50), Math.sqrt(1 / 50), 1e-12);
  close(hvac.valveAuthority(30, 100), 0.3, 1e-12);
});
test("chiller COP, IPLV and part load", () => {
  close(hvac.chillerCop(350, 70), 5, 1e-12);
  close(hvac.kwPerTon(351.6852842, 70), 0.7, 0.001);
  const iplv = hvac.iplvCop([
    { loadFraction: 1, cop: 5 }, { loadFraction: 0.75, cop: 6 },
    { loadFraction: 0.5, cop: 7 }, { loadFraction: 0.25, cop: 5.5 },
  ]);
  assert.ok(iplv > 5.8 && iplv < 6.6);
  assert.ok(hvac.chillerPowerKw(175, 5, 350, 30) < 175 / 5);
  assert.ok(hvac.carnotCopCooling(7, 35) > 9 && hvac.carnotCopCooling(7, 35) < 11);
});
test("boiler, heat pump and cooling tower", () => {
  close(hvac.boilerFuelInputKw(92, 0.92), 100, 1e-9);
  assert.ok(hvac.condensingBoilerEfficiency(35) > hvac.condensingBoilerEfficiency(75));
  assert.ok(hvac.heatPumpCopHeating(0, 35) > 2.5);
  assert.ok(hvac.heatPumpCapacityKw(10, -10) < 10);
  const makeup = hvac.coolingTowerMakeupKgS(500, 4);
  close(makeup.makeupKgS, makeup.evaporationKgS + makeup.blowdownKgS + makeup.driftKgS, 1e-12);
  close(hvac.coolingTowerApproachC(29, 24), 5, 1e-12);
});
test("LMTD and NTU heat exchanger", () => {
  close(hvac.lmtdC(80, 60, 40, 55), (25 - 20) / Math.log(25 / 20), 1e-9);
  close(hvac.ntuEffectiveness(10, 0), 1 - Math.exp(-10), 1e-9);
  const hx = hvac.heatExchangerNtu({ hotFlowKgS: 1, coldFlowKgS: 1, hotInC: 80, coldInC: 40, uaWPerK: 5000 });
  assert.ok(hx.effectiveness > 0 && hx.effectiveness < 1);
  close(80 - hx.hotOutC, hx.coldOutC - 40, 1e-9);
});
test("PID controls first order plant to setpoint", () => {
  const tuning = hvac.imcTuning(0.08, 600, 30);
  const controller = new hvac.PidController({ ...tuning, setpoint: 24, outputMin: 0, outputMax: 100 });
  const sim = hvac.simulateFirstOrderPlant({
    controller, processGain: 0.08, timeConstantSeconds: 600,
    initialValue: 18, ambientValue: 18, steps: 400, dtSeconds: 10,
  });
  close(sim.finalValue, 24, 0.35);
  const zn = hvac.zieglerNicholsTuning(10, 120, "pid");
  close(zn.kp, 6, 1e-12);
  close(zn.ki, 6 / 60, 1e-12);
});
test("PID anti-windup, hysteresis and split range", () => {
  const pid = new hvac.PidController({ kp: 10, ki: 1, kd: 0, setpoint: 30, outputMin: 0, outputMax: 10 });
  for (let i = 0; i < 50; i++) pid.step(10, 1);
  assert.ok(Math.abs(pid.integral) < 1);
  const thermostat = new hvac.HysteresisController(21, 1, true);
  assert.equal(thermostat.step(20), true);
  assert.equal(thermostat.step(21), true);
  assert.equal(thermostat.step(22), false);
  const split = hvac.splitRangeOutput(75, 50);
  close(split.cooling, 50, 1e-12);
  assert.equal(split.heating, 0);
});
test("parallel branches and Hardy Cross loop balance", () => {
  const parallel = hvac.solveParallelBranches(3, [100, 400]);
  close(parallel.flowsM3s[0] + parallel.flowsM3s[1], 3, 1e-12);
  close(100 * parallel.flowsM3s[0] ** 2, 400 * parallel.flowsM3s[1] ** 2, 1e-9);
  const loop = hvac.hardyCrossLoop([
    { resistance: 100, initialFlowM3s: 1 },
    { resistance: 100, initialFlowM3s: -1 },
  ]);
  close(loop.loopHeadSumPa, 0, 1e-6);
  const nodal = hvac.nodalAnalysis(
    [{ injectionM3s: 2 }, { injectionM3s: 0 }, { injectionM3s: -2 }],
    [{ from: 0, to: 1, resistance: 100 }, { from: 1, to: 2, resistance: 100 }],
    2,
  );
  close(Math.abs(nodal.flowsM3s[0]), 2, 0.05);
});
test("energy bins, payback, NPV and regression", () => {
  const bins = hvac.temperatureBins([0, 0, 10, 10, 10], 10);
  assert.deepEqual(bins.map((b) => b.hours), [2, 3]);
  const energy = hvac.binEnergyKwh(bins, (t) => Math.max(0, 18 - t));
  close(energy.totalKwh, 2 * 18 + 3 * 8, 1e-9);
  close(hvac.simplePaybackYears(10000, 2500), 4, 1e-12);
  assert.ok(hvac.netPresentValue(10000, 3000, 0.04, 10) > 0);
  const model = hvac.regressionEnergyModel([{ x: 0, y: 10 }, { x: 1, y: 12 }, { x: 2, y: 14 }]);
  close(model.slope, 2, 1e-12);
  close(model.rSquared, 1, 1e-12);
  close(hvac.energyUseIntensityKwhM2(50000, 500), 100, 1e-12);
});
test("catalogs are large, sorted selections feasible", () => {
  assert.ok(hvac.FAN_CATALOG.length >= 30);
  assert.ok(hvac.CHILLER_CATALOG.length >= 25);
  assert.ok(hvac.MATERIAL_CATALOG.length >= 35);
  assert.ok(hvac.CLIMATE_CITY_CATALOG.length >= 30);
  const fan = hvac.selectFan(hvac.FAN_CATALOG, 1.5, 600);
  assert.ok(fan.fan.maxFlowM3s >= 1.5 && fan.fan.maxPressurePa >= 600);
  const chiller = hvac.selectChiller(hvac.CHILLER_CATALOG, 300, 35);
  assert.ok(chiller.availableKw >= 300);
  const boiler = hvac.selectBoiler(hvac.BOILER_CATALOG, 200, 40);
  assert.ok(boiler.boiler.capacityKw >= 200);
  const pump = hvac.selectPump(hvac.PUMP_CATALOG, 0.01, 15);
  assert.ok(pump.pump.maxFlowM3s >= 0.01);
  assert.equal(hvac.findClimateCity(hvac.CLIMATE_CITY_CATALOG, "Warsaw").designWinterC, -20);
  close(hvac.findMaterial(hvac.MATERIAL_CATALOG, "mineralWool").conductivityWmK, 0.035, 1e-12);
});
test("CSV and JSON export round trips", () => {
  const csv = hvac.rowsToCsv([{ name: "a,b", value: 1.5 }, { name: "c", value: 2 }]);
  const parsed = hvac.parseCsv(csv);
  assert.equal(parsed[0].name, "a,b");
  close(parsed[0].value, 1.5, 1e-12);
  const json = hvac.designToJson({ name: "office", coolingLoadKw: 120 });
  assert.equal(hvac.designFromJson(json).coolingLoadKw, 120);
  const schedule = hvac.loadScheduleCsv([{ name: "z1", floorAreaM2: 100, sensibleW: 8000, latentW: 1000, totalW: 9000, supplyAirflowM3s: 0.8 }]);
  assert.ok(schedule.includes("z1,100,8,1,9,0.8"));
});
test("SVG exports contain chart structure and states", () => {
  const state = hvac.makeAirState(24, 0.5);
  const svg = hvac.psychrometricChartSvg(800, 520, [{ ...state, label: "room" }]);
  assert.ok(svg.startsWith("<svg"));
  assert.ok(svg.includes("Psychrometric Chart"));
  assert.ok(svg.includes("room"));
  assert.ok(svg.includes("100%"));
  const fanSvg = hvac.fanCurveSvg(1000, 4, 100);
  assert.ok(fanSvg.includes("Fan and System Curve"));
  const bars = hvac.barChartSvg([{ label: "heat", value: 40 }, { label: "cool", value: 25 }], "Energy", 720, 420, " kWh");
  assert.ok(bars.includes("Energy"));
  const network = hvac.ductNetworkSvg(
    [{ x: 50, y: 50, label: "AHU" }, { x: 300, y: 50, label: "zone" }],
    [{ from: 0, to: 1, diameterM: 0.4, label: "main" }],
  );
  assert.ok(network.includes("AHU"));
});
test("AHU design process and outdoor air requirement", () => {
  const requirement = hvac.outdoorAirRequirement(50, 500);
  assert.ok(requirement.requiredM3s >= 0.65);
  const ahu = hvac.ahuDesign({
    supplyFlowM3s: 3, outdoorFraction: 0.25, outdoorTempC: 32, outdoorRh: 0.45,
    returnTempC: 24, returnRh: 0.5, supplyTempC: 13, fanPressurePa: 750,
    heatRecoveryEffectiveness: 0.75,
  });
  assert.ok(ahu.supplyState.tempC < 15);
  assert.ok(ahu.coilKw > 0);
  assert.ok(ahu.fanPowerW > 2000);
  close(ahu.outdoorFlowM3s, 0.75, 1e-12);
});
test("whole building design pipeline", () => {
  const building = {
    name: "office-test",
    volumeM3: 3000,
    airChangesPerHour: 0.4,
    envelope: [
      { name: "walls", uValue: 0.2, areaM2: 600 },
      { name: "roof", uValue: 0.15, areaM2: 500 },
      { name: "floor", uValue: 0.25, areaM2: 500 },
    ],
    zones: [
      {
        name: "open-plan", floorAreaM2: 500, volumeM3: 1500, occupants: 50,
        lightingWm2: 7, airChangesPerHour: 0.4,
        envelope: [{ name: "wall", uValue: 0.2, areaM2: 300, solarIrradianceWm2: 300, absorptance: 0.5 }],
        glazing: [{ name: "glass", areaM2: 80, irradianceWm2: 450, shgc: 0.35 }],
        equipment: [{ count: 50, powerW: 90 }],
      },
      {
        name: "meeting", floorAreaM2: 200, volumeM3: 600, occupants: 30,
        lightingWm2: 8, airChangesPerHour: 0.4,
        envelope: [{ name: "wall", uValue: 0.2, areaM2: 150 }],
        glazing: [{ name: "glass", areaM2: 30, irradianceWm2: 300, shgc: 0.35 }],
        equipment: [{ count: 10, powerW: 80 }],
      },
    ],
  };
  const design = hvac.buildingDesign(building, hvac.CATALOGS, {});
  assert.ok(design.coolingLoadKw > 30);
  assert.ok(design.heatingLoadKw > 5);
  assert.ok(design.supplyAirflowM3s > 2);
  assert.ok(design.annualEnergyKwh > 0);
  assert.ok(design.plant.chillerSelection !== null);
  assert.ok(design.plant.boilerSelection !== null);
  assert.ok(Array.isArray(hvac.designWarnings(design)));
  assert.ok(hvac.summaryReportText(design).includes("office-test"));
  assert.ok(hvac.commissioningChecklist(design).length >= 5);
});
test("unit conversions round trip and validation errors", () => {
  close(hvac.cfmToM3s(hvac.m3sToCfm(2.5)), 2.5, 1e-12);
  close(hvac.fahrenheitToCelsius(hvac.celsiusToFahrenheit(21)), 21, 1e-12);
  close(hvac.tonsRefrigerationToKw(10), 35.168528420667, 1e-9);
  assert.throws(() => hvac.saturationPressurePa(200), RangeError);
  assert.throws(() => hvac.frictionFactor(0, 0.001, 0.4), RangeError);
  assert.throws(() => hvac.selectFan([], 1, 100), TypeError);
  close(hvac.altitudeFromPressurePa(hvac.altitudePressurePa(1500)), 1500, 1);
});
test("controls resets schedules and demand limiting", () => {
  assert.ok(hvac.supplyAirReset(30) < hvac.supplyAirReset(10));
  assert.ok(hvac.heatingWaterReset(-15) > hvac.heatingWaterReset(10));
  const setpoint = hvac.scheduleSetpoint(10, [{ hour: 7, setpoint: 21 }, { hour: 19, setpoint: 17 }]);
  assert.equal(setpoint, 21);
  const limited = hvac.demandLimiting(500, 400, [
    { name: "chiller", kw: 80, priority: 1, sheddable: true },
    { name: "lights", kw: 50, priority: 2, sheddable: true },
  ]);
  assert.ok(limited.projectedKw <= 400);
  assert.equal(hvac.alarmState(30, 28, 18), "high");
});
