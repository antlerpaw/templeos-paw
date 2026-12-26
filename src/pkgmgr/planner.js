import { compareVersions } from "./semver.js";
import { normalizeResolved, topoSort, topoLevels, buildGraph, findCycles } from "./graph.js";
import { lockfileToResolved } from "./lockfile.js";

function asResolved(input) {
  if (!input) return {};
  if (input.packages && input.lockfileVersion) return lockfileToResolved(input);
  return normalizeResolved(input);
}

export function planInstall(targetInput, currentInput = {}, options = {}) {
  const target = asResolved(targetInput);
  const current = asResolved(currentInput);
  const actions = [];
  let order;
  try {
    order = topoSort(target, { allowCycles: options.allowCycles });
  } catch (error) {
    if (!options.allowCycles) throw error;
    order = topoSort(target, { allowCycles: true });
  }
  for (const name of order) {
    const record = target[name];
    const existing = current[name];
    if (!existing) {
      actions.push(makeAction("install", name, null, record, options));
    } else if (existing.version !== record.version) {
      const kind = compareVersions(record.version, existing.version) > 0 ? "upgrade" : "downgrade";
      actions.push(makeAction(kind, name, existing, record, options));
    } else if ((existing.dist?.integrity ?? null) !== (record.dist?.integrity ?? null)
      && record.dist?.integrity) {
      actions.push(makeAction("reinstall", name, existing, record, options, "integrity changed"));
    } else {
      actions.push(makeAction("keep", name, existing, record, options));
    }
  }
  const removals = Object.keys(current)
    .filter((name) => !(name in target))
    .sort()
    .reverse();
  let removalOrder = removals;
  try {
    const currentOrder = topoSort(current, { allowCycles: true });
    removalOrder = currentOrder.filter((name) => removals.includes(name)).reverse();
  } catch { removalOrder = removals; }
  for (const name of removalOrder) {
    actions.push(makeAction("remove", name, current[name], null, options));
  }
  const levels = safeLevels(target);
  const batches = levels.map((level) => level
    .map((name) => actions.find((action) => action.name === name))
    .filter((action) => action && action.type !== "keep"));
  const summary = summarizeActions(actions);
  return {
    actions,
    order,
    batches: batches.filter((batch) => batch.length),
    summary,
    cycles: findCycles(target),
    estimatedBytes: actions
      .filter((action) => ["install", "upgrade", "downgrade", "reinstall"].includes(action.type))
      .reduce((sum, action) => sum + (action.unpackedSize ?? 0), 0),
    downloadCount: actions.filter((action) => action.needsDownload).length,
  };
}

function makeAction(type, name, from, to, options, reason = null) {
  return {
    type,
    name,
    fromVersion: from?.version ?? null,
    toVersion: to?.version ?? null,
    version: to?.version ?? from?.version ?? null,
    tarball: to?.dist?.tarball ?? null,
    integrity: to?.dist?.integrity ?? null,
    unpackedSize: to?.dist?.unpackedSize ?? 0,
    workspace: Boolean(to?.workspace),
    needsDownload: ["install", "upgrade", "downgrade", "reinstall"].includes(type)
      && !to?.workspace && Boolean(to?.dist?.tarball),
    reason: reason ?? defaultReason(type, from, to),
    scripts: options.includeScripts ? lifecycleScripts(to) : undefined,
  };
}

function defaultReason(type, from, to) {
  switch (type) {
    case "install": return "not currently installed";
    case "upgrade": return `newer version selected (${from.version} -> ${to.version})`;
    case "downgrade": return `older version selected (${from.version} -> ${to.version})`;
    case "remove": return "no longer required";
    case "keep": return "already at the selected version";
    case "reinstall": return "integrity changed";
    default: return type;
  }
}

export function lifecycleScripts(record) {
  if (!record?.scripts) return [];
  return ["preinstall", "install", "postinstall"]
    .filter((stage) => record.scripts[stage])
    .map((stage) => ({ stage, command: record.scripts[stage] }));
}

function safeLevels(target) {
  try { return topoLevels(target); } catch { return topoLevels(target, { allowCycles: true }); }
}

export function summarizeActions(actions) {
  const summary = {
    install: 0, upgrade: 0, downgrade: 0, remove: 0, keep: 0, reinstall: 0, total: actions.length,
  };
  for (const action of actions) {
    if (action.type in summary) summary[action.type] += 1;
  }
  summary.changed = summary.total - summary.keep;
  return summary;
}

export function renderPlan(plan) {
  const symbols = {
    install: "+", upgrade: "↑", downgrade: "↓", remove: "-", keep: "=", reinstall: "↻",
  };
  const lines = plan.actions.map((action) => {
    const version = action.type === "remove"
      ? action.fromVersion
      : action.fromVersion && action.fromVersion !== action.toVersion
        ? `${action.fromVersion} -> ${action.toVersion}`
        : action.toVersion;
    return `${symbols[action.type] ?? "?"} ${action.name}@${version} (${action.reason})`;
  });
  const s = plan.summary;
  lines.push(
    `Plan: ${s.install} install, ${s.upgrade} upgrade, ${s.downgrade} downgrade, `
    + `${s.remove} remove, ${s.keep} keep`,
  );
  return lines.join("\n");
}

export function rollbackPlan(plan, currentInput = {}) {
  const current = asResolved(currentInput);
  const actions = [];
  for (const action of [...plan.actions].reverse()) {
    if (action.type === "keep") continue;
    if (action.type === "install") {
      actions.push({
        type: "remove", name: action.name,
        fromVersion: action.toVersion, toVersion: null, version: action.toVersion,
        reason: "rollback of install",
      });
    } else if (action.type === "remove") {
      const record = current[action.name];
      actions.push({
        type: "install", name: action.name,
        fromVersion: null, toVersion: action.fromVersion, version: action.fromVersion,
        tarball: record?.dist?.tarball ?? null,
        integrity: record?.dist?.integrity ?? null,
        reason: "rollback of remove",
      });
    } else {
      actions.push({
        type: compareVersions(action.fromVersion, action.toVersion) > 0 ? "upgrade" : "downgrade",
        name: action.name,
        fromVersion: action.toVersion,
        toVersion: action.fromVersion,
        version: action.fromVersion,
        reason: `rollback of ${action.type}`,
      });
    }
  }
  return { actions, summary: summarizeActions(actions) };
}

export function simulateInstall(plan, currentInput = {}, options = {}) {
  const installed = structuredClone(asResolved(currentInput));
  const log = [];
  const failAt = options.failAt ?? null;
  for (const action of plan.actions) {
    if (failAt === action.name) {
      return {
        ok: false,
        failedAt: action.name,
        installed,
        log,
        rollback: rollbackPlan({ actions: plan.actions.slice(0, plan.actions.indexOf(action)) }, currentInput),
      };
    }
    if (action.type === "remove") delete installed[action.name];
    else if (action.type !== "keep") {
      installed[action.name] = {
        ...(installed[action.name] ?? {}),
        name: action.name,
        version: action.toVersion,
        dependencies: installed[action.name]?.dependencies ?? {},
        dist: { tarball: action.tarball, integrity: action.integrity },
      };
    }
    log.push(`${action.type} ${action.name}@${action.version ?? action.fromVersion}`);
  }
  return { ok: true, installed, log, rollback: null };
}

export function hoistPlan(resolvedInput, options = {}) {
  const resolved = asResolved(resolvedInput);
  const nodes = buildGraph(resolved);
  const hoisted = [];
  const nested = [];
  for (const [name, record] of Object.entries(resolved)) {
    const dependents = nodes.get(name)?.dependents.size ?? 0;
    if (options.rootDeps && name in options.rootDeps) hoisted.push(name);
    else if (dependents >= (options.minDependents ?? 1)) hoisted.push(name);
    else nested.push({ name, version: record.version, reason: "single dependent" });
  }
  return { hoisted: hoisted.sort(), nested };
}

export function installOrder(resolvedInput) {
  return topoSort(asResolved(resolvedInput), { allowCycles: true });
}
export function parallelBatches(resolvedInput) {
  return safeLevels(asResolved(resolvedInput));
}
