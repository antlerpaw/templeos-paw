import { assertArray, assertFinite, assertNonNegative, assertPositive, assertRange, clamp } from "./constants.mjs";
export class PidController {
  constructor(options = {}) {
    this.kp = options.kp ?? 1;
    this.ki = options.ki ?? 0;
    this.kd = options.kd ?? 0;
    this.setpoint = options.setpoint ?? 0;
    this.outputMin = options.outputMin ?? 0;
    this.outputMax = options.outputMax ?? 100;
    this.derivativeFilter = options.derivativeFilter ?? 0.2;
    this.antiWindup = options.antiWindup ?? true;
    this.reverseActing = options.reverseActing ?? false;
    this.integral = 0;
    this.previousMeasurement = null;
    this.filteredDerivative = 0;
    this.lastOutput = clamp(options.initialOutput ?? 0, this.outputMin, this.outputMax);
    this.elapsed = 0;
    assertFinite("kp", this.kp);
    assertFinite("ki", this.ki);
    assertFinite("kd", this.kd);
    if (this.outputMin >= this.outputMax) throw new RangeError("outputMin must be below outputMax");
  }
  reset(integral = 0) {
    this.integral = integral;
    this.previousMeasurement = null;
    this.filteredDerivative = 0;
    this.elapsed = 0;
    return this;
  }
  setSetpoint(setpoint) {
    this.setpoint = assertFinite("setpoint", setpoint);
    return this;
  }
  step(measurement, dtSeconds) {
    assertFinite("measurement", measurement);
    assertPositive("dtSeconds", dtSeconds);
    const errorRaw = this.setpoint - measurement;
    const error = this.reverseActing ? -errorRaw : errorRaw;
    const proportional = this.kp * error;
    let derivative = 0;
    if (this.previousMeasurement !== null) {
      const rawDerivative = -(measurement - this.previousMeasurement) / dtSeconds;
      const signed = this.reverseActing ? -rawDerivative : rawDerivative;
      this.filteredDerivative += this.derivativeFilter * (signed - this.filteredDerivative);
      derivative = this.kd * this.filteredDerivative;
    }
    const candidateIntegral = this.integral + error * dtSeconds;
    let output = proportional + this.ki * candidateIntegral + derivative;
    const saturatedHigh = output > this.outputMax;
    const saturatedLow = output < this.outputMin;
    if (!this.antiWindup || !(saturatedHigh && error > 0) && !(saturatedLow && error < 0)) {
      this.integral = candidateIntegral;
    } else {
      output = proportional + this.ki * this.integral + derivative;
    }
    output = clamp(output, this.outputMin, this.outputMax);
    this.previousMeasurement = measurement;
    this.lastOutput = output;
    this.elapsed += dtSeconds;
    return Object.freeze({ output, error: errorRaw, proportional, integralTerm: this.ki * this.integral, derivativeTerm: derivative, saturated: saturatedHigh || saturatedLow });
  }
}
export function zieglerNicholsTuning(ultimateGain, ultimatePeriodSeconds, type = "pid") {
  assertPositive("ultimateGain", ultimateGain);
  assertPositive("ultimatePeriodSeconds", ultimatePeriodSeconds);
  const table = {
    p: { kp: 0.5, ti: Infinity, td: 0 },
    pi: { kp: 0.45, ti: ultimatePeriodSeconds / 1.2, td: 0 },
    pid: { kp: 0.6, ti: ultimatePeriodSeconds / 2, td: ultimatePeriodSeconds / 8 },
    pidNoOvershoot: { kp: 0.2, ti: ultimatePeriodSeconds / 2, td: ultimatePeriodSeconds / 3 },
    pidSomeOvershoot: { kp: 0.33, ti: ultimatePeriodSeconds / 2, td: ultimatePeriodSeconds / 3 },
  };
  const entry = table[type];
  if (!entry) throw new RangeError("unknown tuning type " + type);
  const kp = entry.kp * ultimateGain;
  return Object.freeze({ kp, ki: entry.ti === Infinity ? 0 : kp / entry.ti, kd: kp * entry.td, ti: entry.ti, td: entry.td });
}
export function imcTuning(processGain, timeConstantSeconds, deadTimeSeconds, lambdaSeconds = null) {
  assertPositive("processGain", processGain);
  assertPositive("timeConstantSeconds", timeConstantSeconds);
  assertNonNegative("deadTimeSeconds", deadTimeSeconds);
  const lambda = lambdaSeconds ?? Math.max(0.25 * timeConstantSeconds, deadTimeSeconds);
  const kp = timeConstantSeconds / (processGain * (lambda + deadTimeSeconds));
  const ti = timeConstantSeconds;
  const td = deadTimeSeconds / 2;
  return Object.freeze({ kp, ki: kp / ti, kd: kp * td, ti, td, lambda });
}
export function simulateFirstOrderPlant(options) {
  const { controller, processGain, timeConstantSeconds, deadTimeSeconds = 0, initialValue = 20, ambientValue = 20, steps = 200, dtSeconds = 10, disturbance = null } = options;
  assertPositive("timeConstantSeconds", timeConstantSeconds);
  assertPositive("steps", steps);
  const delaySteps = Math.round(deadTimeSeconds / dtSeconds);
  const inputQueue = new Array(delaySteps + 1).fill(0);
  let value = initialValue;
  const history = [];
  for (let i = 0; i < steps; i++) {
    const control = controller.step(value, dtSeconds);
    inputQueue.push(control.output);
    const delayedInput = inputQueue.shift();
    const disturbanceValue = disturbance === null ? 0 : disturbance(i * dtSeconds, value);
    const steady = ambientValue + processGain * delayedInput + disturbanceValue;
    value += (steady - value) * (1 - Math.exp(-dtSeconds / timeConstantSeconds));
    history.push(Object.freeze({ timeSeconds: (i + 1) * dtSeconds, value, output: control.output, error: control.error }));
  }
  const finalError = controller.setpoint - value;
  const maxValue = Math.max(...history.map((h) => h.value));
  const overshoot = Math.max(0, maxValue - controller.setpoint);
  let settlingTime = null;
  for (let i = history.length - 1; i >= 0; i--) {
    if (Math.abs(history[i].value - controller.setpoint) > 0.02 * Math.abs(controller.setpoint - initialValue || 1)) {
      settlingTime = history[i].timeSeconds;
      break;
    }
  }
  return Object.freeze({ history, finalValue: value, finalError, overshoot, maxValue, settlingTimeSeconds: settlingTime });
}
export class HysteresisController {
  constructor(setpoint, differential, heating = true) {
    this.setpoint = assertFinite("setpoint", setpoint);
    this.differential = assertPositive("differential", differential);
    this.heating = heating;
    this.state = false;
  }
  step(measurement) {
    assertFinite("measurement", measurement);
    if (this.heating) {
      if (measurement <= this.setpoint - this.differential / 2) this.state = true;
      else if (measurement >= this.setpoint + this.differential / 2) this.state = false;
    } else {
      if (measurement >= this.setpoint + this.differential / 2) this.state = true;
      else if (measurement <= this.setpoint - this.differential / 2) this.state = false;
    }
    return this.state;
  }
}
export function deadbandOutput(error, deadband, gain = 1) {
  assertFinite("error", error);
  assertNonNegative("deadband", deadband);
  if (Math.abs(error) <= deadband) return 0;
  return gain * (error - Math.sign(error) * deadband);
}
export function splitRangeOutput(outputPct, heatingMaxPct = 50) {
  assertRange("outputPct", outputPct, 0, 100);
  assertRange("heatingMaxPct", heatingMaxPct, 1, 99);
  if (outputPct <= heatingMaxPct) {
    return Object.freeze({ heating: 100 - outputPct / heatingMaxPct * 100, cooling: 0 });
  }
  return Object.freeze({ heating: 0, cooling: (outputPct - heatingMaxPct) / (100 - heatingMaxPct) * 100 });
}
export function cascadeControl(masterOutput, slaveMeasurement, slaveSetpointMin, slaveSetpointMax, slaveController, dtSeconds) {
  assertRange("masterOutput", masterOutput, 0, 100);
  const slaveSetpoint = slaveSetpointMin + masterOutput / 100 * (slaveSetpointMax - slaveSetpointMin);
  slaveController.setSetpoint(slaveSetpoint);
  const result = slaveController.step(slaveMeasurement, dtSeconds);
  return Object.freeze({ slaveSetpoint, output: result.output, error: result.error });
}
export function supplyAirReset(outdoorTempC, minSupplyC = 12, maxSupplyC = 18, outdoorLowC = 10, outdoorHighC = 30) {
  assertFinite("outdoorTempC", outdoorTempC);
  const fraction = clamp((outdoorTempC - outdoorLowC) / (outdoorHighC - outdoorLowC), 0, 1);
  return maxSupplyC - fraction * (maxSupplyC - minSupplyC);
}
export function chilledWaterReset(outdoorWetBulbC, minSupplyC = 6, maxSupplyC = 10, wbLowC = 10, wbHighC = 24) {
  const fraction = clamp((outdoorWetBulbC - wbLowC) / (wbHighC - wbLowC), 0, 1);
  return maxSupplyC - fraction * (maxSupplyC - minSupplyC);
}
export function heatingWaterReset(outdoorTempC, designOutdoorC = -15, maxSupplyC = 70, minSupplyC = 35, balancePointC = 15) {
  assertFinite("outdoorTempC", outdoorTempC);
  if (outdoorTempC >= balancePointC) return minSupplyC;
  const fraction = clamp((balancePointC - outdoorTempC) / (balancePointC - designOutdoorC), 0, 1);
  return minSupplyC + fraction * (maxSupplyC - minSupplyC);
}
export function scheduleSetpoint(hour, schedule) {
  assertRange("hour", hour, 0, 24);
  assertArray("schedule", schedule, 1);
  const sorted = [...schedule].sort((a, b) => a.hour - b.hour);
  let current = sorted[sorted.length - 1];
  for (const entry of sorted) {
    if (entry.hour <= hour) current = entry;
  }
  return current.setpoint;
}
export function optimalStartMinutes(indoorTempC, setpointC, heatingRateCPerHour, safetyMarginMinutes = 15) {
  assertPositive("heatingRateCPerHour", heatingRateCPerHour);
  const deficit = Math.max(0, setpointC - indoorTempC);
  return deficit / heatingRateCPerHour * 60 + safetyMarginMinutes;
}
export function nightSetbackEnergySavingKwh(uaWPerK, setbackDeltaK, hours, efficiency = 0.92) {
  assertNonNegative("uaWPerK", uaWPerK);
  assertNonNegative("setbackDeltaK", setbackDeltaK);
  assertNonNegative("hours", hours);
  return uaWPerK * setbackDeltaK * hours / 1000 / efficiency;
}
export function movingAverage(values, windowSize) {
  assertArray("values", values, 1);
  assertPositive("windowSize", windowSize);
  const result = [];
  for (let i = 0; i < values.length; i++) {
    const start = Math.max(0, i - windowSize + 1);
    const slice = values.slice(start, i + 1);
    result.push(slice.reduce((a, b) => a + b, 0) / slice.length);
  }
  return result;
}
export function exponentialFilter(previous, measurement, alpha) {
  assertFinite("previous", previous);
  assertFinite("measurement", measurement);
  assertRange("alpha", alpha, 0, 1);
  return previous + alpha * (measurement - previous);
}
export class TrendLog {
  constructor(capacity = 10000) {
    this.capacity = assertPositive("capacity", capacity);
    this.entries = [];
  }
  add(timestampSeconds, value) {
    assertFinite("timestampSeconds", timestampSeconds);
    assertFinite("value", value);
    this.entries.push(Object.freeze({ timestampSeconds, value }));
    if (this.entries.length > this.capacity) this.entries.shift();
    return this.entries.length;
  }
  mean() {
    if (this.entries.length === 0) throw new RangeError("empty trend log");
    return this.entries.reduce((a, e) => a + e.value, 0) / this.entries.length;
  }
  min() {
    return Math.min(...this.entries.map((e) => e.value));
  }
  max() {
    return Math.max(...this.entries.map((e) => e.value));
  }
  rateOfChangePerHour() {
    if (this.entries.length < 2) return 0;
    const first = this.entries[0];
    const last = this.entries[this.entries.length - 1];
    const dtHours = (last.timestampSeconds - first.timestampSeconds) / 3600;
    if (dtHours === 0) return 0;
    return (last.value - first.value) / dtHours;
  }
}
export function alarmState(value, highLimit, lowLimit, hysteresis = 0.5, previous = "normal") {
  assertFinite("value", value);
  if (previous === "high" && value > highLimit - hysteresis) return "high";
  if (previous === "low" && value < lowLimit + hysteresis) return "low";
  if (value >= highLimit) return "high";
  if (value <= lowLimit) return "low";
  return "normal";
}
export function faultDetectionResidual(measured, modelPredicted, threshold) {
  assertFinite("measured", measured);
  assertFinite("modelPredicted", modelPredicted);
  assertPositive("threshold", threshold);
  const residual = measured - modelPredicted;
  return Object.freeze({ residual, fault: Math.abs(residual) > threshold, severity: Math.abs(residual) / threshold });
}
export function valveStictionCheck(commandedPositions, actualPositions, tolerancePct = 5) {
  assertArray("commandedPositions", commandedPositions, 1);
  assertArray("actualPositions", actualPositions, commandedPositions.length);
  let maxDeviation = 0;
  let stuckCount = 0;
  for (let i = 0; i < commandedPositions.length; i++) {
    const deviation = Math.abs(commandedPositions[i] - actualPositions[i]);
    maxDeviation = Math.max(maxDeviation, deviation);
    if (deviation > tolerancePct) stuckCount++;
  }
  return Object.freeze({ maxDeviationPct: maxDeviation, stuckFraction: stuckCount / commandedPositions.length, healthy: stuckCount === 0 });
}
export function sequenceOfOperations(mode, zoneTempC, setpointC, outdoorTempC) {
  const error = zoneTempC - setpointC;
  if (mode === "off") return Object.freeze({ fan: false, heatingValve: 0, coolingValve: 0, damper: 0 });
  if (mode === "economizer" && outdoorTempC < zoneTempC && error > 0) {
    return Object.freeze({ fan: true, heatingValve: 0, coolingValve: 0, damper: clamp(50 + error * 20, 15, 100) });
  }
  if (error > 0.5) return Object.freeze({ fan: true, heatingValve: 0, coolingValve: clamp(error * 30, 0, 100), damper: 15 });
  if (error < -0.5) return Object.freeze({ fan: true, heatingValve: clamp(-error * 30, 0, 100), coolingValve: 0, damper: 15 });
  return Object.freeze({ fan: true, heatingValve: 0, coolingValve: 0, damper: 15 });
}
export function demandLimiting(currentKw, limitKw, loads) {
  assertNonNegative("currentKw", currentKw);
  assertPositive("limitKw", limitKw);
  assertArray("loads", loads);
  const sorted = [...loads].sort((a, b) => a.priority - b.priority);
  let excess = currentKw - limitKw;
  const shed = [];
  for (const load of sorted) {
    if (excess <= 0) break;
    if (load.sheddable) {
      shed.push(load.name);
      excess -= load.kw;
    }
  }
  return Object.freeze({ overLimit: currentKw > limitKw, excessKw: Math.max(0, currentKw - limitKw), shedLoads: shed, projectedKw: currentKw - shed.reduce((acc, name) => acc + loads.find((l) => l.name === name).kw, 0) });
}
