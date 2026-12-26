import { QTable } from "./tabular.mjs";
import { MLP, LinearModel } from "./nn.mjs";
import { SoftmaxPolicy } from "./policy-gradient.mjs";

export const SERIALIZE_VERSION = 1;

export function checksum(text) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function wrapPayload(kind, payload) {
  const body = JSON.stringify(payload);
  return JSON.stringify({
    version: SERIALIZE_VERSION,
    kind,
    checksum: checksum(body),
    payload,
  });
}

function unwrapPayload(text, expectedKind) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new SyntaxError(`invalid serialized payload: ${error.message}`);
  }
  if (parsed.version !== SERIALIZE_VERSION) {
    throw new RangeError(`unsupported serialization version ${parsed.version}`);
  }
  if (expectedKind && parsed.kind !== expectedKind) {
    throw new RangeError(`expected kind ${expectedKind}, got ${parsed.kind}`);
  }
  const body = JSON.stringify(parsed.payload);
  if (checksum(body) !== parsed.checksum) {
    throw new RangeError("checksum mismatch: payload is corrupted");
  }
  return parsed.payload;
}

export function serializeQTable(qTable) {
  const values = qTable instanceof QTable ? qTable.toArray() : qTable;
  return wrapPayload("q-table", {
    numStates: values.length,
    numActions: values[0].length,
    values,
  });
}

export function deserializeQTable(text) {
  const payload = unwrapPayload(text, "q-table");
  if (!Array.isArray(payload.values) || payload.values.length !== payload.numStates) {
    throw new RangeError("q-table payload has inconsistent shape");
  }
  for (const row of payload.values) {
    if (!Array.isArray(row) || row.length !== payload.numActions) {
      throw new RangeError("q-table row has inconsistent shape");
    }
    for (const value of row) {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new RangeError("q-table contains a non-finite value");
      }
    }
  }
  return QTable.fromArray(payload.values);
}

export function serializePolicy(policy) {
  if (!Array.isArray(policy)) {
    throw new TypeError("policy must be an array of actions");
  }
  for (const action of policy) {
    if (!Number.isInteger(action) || action < 0) {
      throw new RangeError("policy actions must be non-negative integers");
    }
  }
  return wrapPayload("tabular-policy", {
    numStates: policy.length,
    actions: Array.from(policy),
  });
}

export function deserializePolicy(text) {
  const payload = unwrapPayload(text, "tabular-policy");
  if (!Array.isArray(payload.actions) || payload.actions.length !== payload.numStates) {
    throw new RangeError("policy payload has inconsistent shape");
  }
  return Array.from(payload.actions);
}

export function serializeMLP(mlp) {
  if (!(mlp instanceof MLP)) {
    throw new TypeError("serializeMLP expects an MLP instance");
  }
  return wrapPayload("mlp", mlp.getWeights());
}

export function deserializeMLP(text, options = {}) {
  const payload = unwrapPayload(text, "mlp");
  const mlp = new MLP(payload.sizes, {
    activation: payload.activation,
    outputActivation: payload.outputActivation,
    lr: options.lr ?? 0.001,
    seed: options.seed ?? 1,
  });
  mlp.setWeights(payload);
  return mlp;
}

export function serializeLinearModel(model) {
  if (!(model instanceof LinearModel)) {
    throw new TypeError("serializeLinearModel expects a LinearModel");
  }
  return wrapPayload("linear-model", model.getWeights());
}

export function deserializeLinearModel(text) {
  const payload = unwrapPayload(text, "linear-model");
  const model = new LinearModel(payload.inputDim, payload.outputDim, { seed: 0 });
  model.setWeights(payload);
  return model;
}

export function serializeSoftmaxPolicy(policy) {
  if (!(policy instanceof SoftmaxPolicy)) {
    throw new TypeError("serializeSoftmaxPolicy expects a SoftmaxPolicy");
  }
  return wrapPayload("softmax-policy", {
    obsDim: policy.obsDim,
    numActions: policy.numActions,
    model: policy.model.getWeights(),
  });
}

export function deserializeSoftmaxPolicy(text, options = {}) {
  const payload = unwrapPayload(text, "softmax-policy");
  const model = new LinearModel(payload.obsDim, payload.numActions, { seed: 0 });
  model.setWeights(payload.model);
  return new SoftmaxPolicy(payload.obsDim, payload.numActions, {
    model,
    seed: options.seed ?? 1,
  });
}

export function serializeDQNAgent(agent) {
  return wrapPayload("dqn-agent", agent.save());
}

export function deserializeDQNAgent(text, agent) {
  const payload = unwrapPayload(text, "dqn-agent");
  agent.load(payload);
  return agent;
}

export function serializeTrainingResult(result) {
  const payload = {
    algorithm: result.algorithm ?? "unknown",
    policy: result.policy ?? null,
    returns: result.returns ?? [],
    lengths: result.lengths ?? [],
    values: result.values ?? null,
  };
  if (result.qTable instanceof QTable) {
    payload.qValues = result.qTable.toArray();
  } else if (result.Q) {
    payload.qValues = result.Q;
  }
  return wrapPayload("training-result", payload);
}

export function deserializeTrainingResult(text) {
  const payload = unwrapPayload(text, "training-result");
  const result = { ...payload };
  if (payload.qValues) {
    result.qTable = QTable.fromArray(payload.qValues);
  }
  return result;
}

export function serializeValues(values) {
  return wrapPayload("state-values", { values: Array.from(values) });
}

export function deserializeValues(text) {
  const payload = unwrapPayload(text, "state-values");
  return Array.from(payload.values);
}

export function inspectSerialized(text) {
  const parsed = JSON.parse(text);
  return {
    version: parsed.version,
    kind: parsed.kind,
    checksum: parsed.checksum,
    payloadKeys: Object.keys(parsed.payload ?? {}),
    sizeBytes: text.length,
  };
}
