import { NoiseSchedule } from "./schedule.mjs";
import { EMA, MLPDenoiser, UNetLite, createModel } from "./models.mjs";
export function fnv1aChecksum(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
export function modelToJSON(model, meta = {}) {
  return {
    format: "templeos-paw-ml3-model",
    version: 1,
    kind: model.kind,
    config: { ...model.config },
    weights: model.weightsMap(),
    meta,
  };
}
export function modelFromJSON(json) {
  if (!json || json.format !== "templeos-paw-ml3-model") {
    throw new TypeError("invalid ml3 model JSON format");
  }
  if (json.version !== 1) {
    throw new RangeError(`unsupported ml3 model version ${json.version}`);
  }
  let model;
  if (json.kind === "unet_lite") {
    model = new UNetLite({ ...json.config, seed: 0 });
  } else if (json.kind === "mlp") {
    model = new MLPDenoiser({ ...json.config, seed: 0 });
  } else {
    model = createModel(json.config, 0);
  }
  model.setWeightsMap(json.weights);
  return model;
}
export function serializeModel(model, meta = {}) {
  const json = modelToJSON(model, meta);
  const payload = JSON.stringify(json);
  return JSON.stringify({ ...json, checksum: fnv1aChecksum(payload) });
}
export function deserializeModel(text) {
  const parsed = typeof text === "string" ? JSON.parse(text) : text;
  if (parsed.checksum) {
    const { checksum, ...rest } = parsed;
    const expected = fnv1aChecksum(JSON.stringify(rest));
    if (checksum !== expected) {
      throw new RangeError("ml3 model checksum mismatch");
    }
    return modelFromJSON(rest);
  }
  return modelFromJSON(parsed);
}
export function checkpointToJSON(options) {
  const checkpoint = {
    format: "templeos-paw-ml3-checkpoint",
    version: 1,
    step: options.step ?? 0,
    model: modelToJSON(options.model, options.meta ?? {}),
    schedule: options.schedule ? options.schedule.toJSON() : null,
    ema: options.ema ? options.ema.toJSON() : null,
    optimizer: options.optimizer && options.optimizer.toJSON ? options.optimizer.toJSON() : null,
    history: options.history ?? [],
  };
  const payload = JSON.stringify(checkpoint);
  checkpoint.checksum = fnv1aChecksum(payload);
  return checkpoint;
}
export function checkpointFromJSON(json) {
  const parsed = typeof json === "string" ? JSON.parse(json) : json;
  if (!parsed || parsed.format !== "templeos-paw-ml3-checkpoint") {
    throw new TypeError("invalid ml3 checkpoint format");
  }
  if (parsed.checksum) {
    const { checksum, ...rest } = parsed;
    const expected = fnv1aChecksum(JSON.stringify(rest));
    if (checksum !== expected) {
      throw new RangeError("ml3 checkpoint checksum mismatch");
    }
  }
  const model = modelFromJSON(parsed.model);
  const schedule = parsed.schedule ? NoiseSchedule.fromJSON(parsed.schedule) : null;
  const ema = parsed.ema ? EMA.fromJSON(model, parsed.ema) : null;
  return {
    model,
    schedule,
    ema,
    step: parsed.step ?? 0,
    history: parsed.history ?? [],
    optimizerState: parsed.optimizer ?? null,
  };
}
export function serializeCheckpoint(options) {
  return JSON.stringify(checkpointToJSON(options));
}
export function deserializeCheckpoint(text) {
  return checkpointFromJSON(text);
}
export function validateWeightsMap(model, weights) {
  const problems = [];
  for (const [name, param] of model.namedParams()) {
    const entry = weights[name];
    if (!entry) {
      problems.push(`missing ${name}`);
      continue;
    }
    if (!Array.isArray(entry.data)) {
      problems.push(`${name} data is not an array`);
      continue;
    }
    if (entry.data.length !== param.size) {
      problems.push(`${name} expected ${param.size} values, got ${entry.data.length}`);
    }
    for (const value of entry.data) {
      if (!Number.isFinite(value)) {
        problems.push(`${name} contains a non-finite value`);
        break;
      }
    }
  }
  for (const name of Object.keys(weights)) {
    const known = model.namedParams().some(([candidate]) => candidate === name);
    if (!known) {
      problems.push(`unknown weight ${name}`);
    }
  }
  return { valid: problems.length === 0, problems };
}
export function weightsByteSize(model) {
  let values = 0;
  for (const [, param] of model.namedParams()) {
    values += param.size;
  }
  return {
    parameterCount: values,
    float64Bytes: values * 8,
    float32Bytes: values * 4,
    jsonBytes: serializeModel(model).length,
  };
}
export function cloneModel(model) {
  return deserializeModel(serializeModel(model));
}
export function scheduleToJSON(schedule) {
  return schedule.toJSON();
}
export function scheduleFromJSON(json) {
  return NoiseSchedule.fromJSON(json);
}
