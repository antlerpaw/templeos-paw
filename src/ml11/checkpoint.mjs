import { arForecast, armaForecast, arimaForecast } from "./arima.mjs";
import { sesForecast, holtForecast, holtWintersForecast } from "./smoothing.mjs";
export const ML11_VERSION = "run19-ml11-1.0.0";
export function serializeModel(model) {
  const copy = {};
  const keys = Object.keys(model);
  for (const key of keys) {
    const value = model[key];
    if (typeof value === "function") {
      continue;
    }
    if (key === "inner") {
      copy.inner = serializeModel(value).model;
      continue;
    }
    copy[key] = value;
  }
  const checkpoint = {};
  checkpoint.version = ML11_VERSION;
  checkpoint.kind = "ml11-model";
  checkpoint.model = copy;
  checkpoint.savedAt = new Date().toISOString();
  return checkpoint;
}
export function modelToJson(model, pretty = false) {
  const checkpoint = serializeModel(model);
  if (pretty) {
    return JSON.stringify(checkpoint, null, 2);
  }
  return JSON.stringify(checkpoint);
}
export function deserializeModel(data) {
  let parsed = data;
  if (typeof data === "string") {
    parsed = JSON.parse(data);
  }
  if (parsed.kind !== "ml11-model") {
    throw new RangeError("not an ml11 checkpoint");
  }
  if (parsed.version !== ML11_VERSION) {
    throw new RangeError("unsupported checkpoint version: " + parsed.version);
  }
  return parsed.model;
}
export function modelFromJson(json) {
  return deserializeModel(json);
}
export function forecastFromCheckpoint(data, horizon) {
  const model = deserializeModel(data);
  return forecastModel(model, horizon);
}
export function forecastModel(model, horizon) {
  if (model.model === "arima") {
    return arimaForecast(model, horizon);
  }
  if (model.model === "ar") {
    return arForecast(model, horizon);
  }
  if (model.model === "arma" || model.model === "ma") {
    return armaForecast(model, horizon);
  }
  if (model.model === "ses") {
    return sesForecast(model, horizon);
  }
  if (model.model === "holt" || model.model === "damped-holt") {
    return holtForecast(model, horizon);
  }
  if (model.model === "holt-winters") {
    return holtWintersForecast(model, horizon);
  }
  throw new RangeError("unknown model type: " + model.model);
}
export function serializeSeries(xs, meta = {}) {
  const checkpoint = {};
  checkpoint.version = ML11_VERSION;
  checkpoint.kind = "ml11-series";
  checkpoint.values = xs.slice();
  checkpoint.meta = meta;
  checkpoint.savedAt = new Date().toISOString();
  return checkpoint;
}
export function seriesToJson(xs, meta = {}) {
  return JSON.stringify(serializeSeries(xs, meta));
}
export function deserializeSeries(data) {
  let parsed = data;
  if (typeof data === "string") {
    parsed = JSON.parse(data);
  }
  if (parsed.kind !== "ml11-series") {
    throw new RangeError("not an ml11 series checkpoint");
  }
  const result = {};
  result.values = parsed.values;
  result.meta = parsed.meta ?? {};
  return result;
}
export function validateCheckpoint(data) {
  let parsed = data;
  if (typeof data === "string") {
    try {
      parsed = JSON.parse(data);
    } catch (err) {
      return { valid: false, reason: "invalid json" };
    }
  }
  if (!parsed.version) {
    return { valid: false, reason: "missing version" };
  }
  if (!parsed.kind) {
    return { valid: false, reason: "missing kind" };
  }
  if (parsed.kind === "ml11-model" && !parsed.model) {
    return { valid: false, reason: "missing model" };
  }
  if (parsed.kind === "ml11-series" && !Array.isArray(parsed.values)) {
    return { valid: false, reason: "missing values" };
  }
  return { valid: true, reason: "ok", kind: parsed.kind, version: parsed.version };
}
