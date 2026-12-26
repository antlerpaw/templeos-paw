import { ValidationError } from "./errors.mjs";
import { escapeCsv, escapeXml, inferScalar, parseCsv, unescapeXml } from "./util.mjs";
export function exportJSON(store, options = {}) {
  const data = {
    format: "db3-json",
    version: 1,
    name: store.name,
    nodes: store.allNodes().map((node) => ({ id: node.id, labels: node.labels, props: node.props })),
    edges: store.allEdges().map((edge) => ({
      id: edge.id,
      type: edge.type,
      from: edge.from,
      to: edge.to,
      props: edge.props,
    })),
    indexes: store.indexes.serializeDefinitions(),
    constraints: store.constraints.serialize(),
  };
  return options.pretty === false ? JSON.stringify(data) : JSON.stringify(data, null, 2);
}
export function importJSON(store, input, options = {}) {
  const data = typeof input === "string" ? JSON.parse(input) : input;
  if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
    throw new ValidationError("JSON import needs nodes and edges arrays");
  }
  if (options.clear !== false) {
    const indexes = data.indexes || store.indexes.serializeDefinitions();
    const constraints = data.constraints || null;
    store.restore({
      version: 1,
      name: data.name || store.name,
      nodes: [],
      edges: [],
      indexes,
      constraints,
    });
  }
  let nodesCreated = 0;
  let edgesCreated = 0;
  let skipped = 0;
  for (const node of data.nodes) {
    if (store.hasNode(node.id)) {
      if (options.onConflict === "skip") {
        skipped++;
        continue;
      }
      if (options.onConflict === "merge") {
        store.updateNode(node.id, { labels: node.labels || [], props: node.props || {} });
        continue;
      }
    }
    store.addNode({ id: node.id, labels: node.labels || [], props: node.props || {} });
    nodesCreated++;
  }
  for (const edge of data.edges) {
    if (store.hasEdge(edge.id) && options.onConflict === "skip") {
      skipped++;
      continue;
    }
    store.addEdge({
      id: edge.id,
      type: edge.type,
      from: edge.from,
      to: edge.to,
      props: edge.props || {},
    });
    edgesCreated++;
  }
  return { nodesCreated, edgesCreated, skipped };
}
function collectPropKeys(items) {
  const keys = [];
  const seen = new Set();
  for (const item of items) {
    for (const key of Object.keys(item.props)) {
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  }
  return keys;
}
export function exportNodesCSV(store) {
  const nodes = store.allNodes();
  const propKeys = collectPropKeys(nodes);
  const header = ["id", "labels", ...propKeys];
  const lines = [header.map(escapeCsv).join(",")];
  for (const node of nodes) {
    const row = [node.id, node.labels.join(";")];
    for (const key of propKeys) {
      row.push(escapeCsv(node.props[key]));
    }
    lines.push(row.join(","));
  }
  return lines.join("\n") + "\n";
}
export function exportEdgesCSV(store) {
  const edges = store.allEdges();
  const propKeys = collectPropKeys(edges);
  const header = ["id", "type", "from", "to", ...propKeys];
  const lines = [header.map(escapeCsv).join(",")];
  for (const edge of edges) {
    const row = [edge.id, edge.type, edge.from, edge.to];
    for (const key of propKeys) {
      row.push(escapeCsv(edge.props[key]));
    }
    lines.push(row.join(","));
  }
  return lines.join("\n") + "\n";
}
export function importNodesCSV(store, text, options = {}) {
  const rows = parseCsv(text);
  if (rows.length === 0) {
    return { nodesCreated: 0, skipped: 0 };
  }
  const header = rows[0].map((cell) => cell.trim());
  const idIndex = header.indexOf("id");
  const labelsIndex = header.indexOf("labels");
  if (idIndex === -1) {
    throw new ValidationError("nodes CSV needs an id column");
  }
  let created = 0;
  let skipped = 0;
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i];
    const id = cells[idIndex];
    if (!id) {
      skipped++;
      continue;
    }
    if (store.hasNode(id) && options.onConflict === "skip") {
      skipped++;
      continue;
    }
    const labels = labelsIndex >= 0 && cells[labelsIndex]
      ? cells[labelsIndex].split(";").map((label) => label.trim()).filter(Boolean)
      : [];
    const props = {};
    header.forEach((key, index) => {
      if (index === idIndex || index === labelsIndex) {
        return;
      }
      const value = inferScalar(cells[index] ?? "");
      if (value !== null) {
        props[key] = value;
      }
    });
    if (store.hasNode(id) && options.onConflict === "merge") {
      store.updateNode(id, { labels, props });
    } else {
      store.addNode({ id, labels, props });
      created++;
    }
  }
  return { nodesCreated: created, skipped };
}
export function importEdgesCSV(store, text, options = {}) {
  const rows = parseCsv(text);
  if (rows.length === 0) {
    return { edgesCreated: 0, skipped: 0 };
  }
  const header = rows[0].map((cell) => cell.trim());
  const indexOf = (name) => header.indexOf(name);
  if (indexOf("type") === -1 || indexOf("from") === -1 || indexOf("to") === -1) {
    throw new ValidationError("edges CSV needs type, from and to columns");
  }
  let created = 0;
  let skipped = 0;
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i];
    const id = indexOf("id") >= 0 ? cells[indexOf("id")] : undefined;
    if (id && store.hasEdge(id) && options.onConflict === "skip") {
      skipped++;
      continue;
    }
    if (options.createMissingNodes) {
      for (const endpoint of [cells[indexOf("from")], cells[indexOf("to")]]) {
        if (!store.hasNode(endpoint)) {
          store.addNode({ id: endpoint });
        }
      }
    }
    const props = {};
    header.forEach((key, index) => {
      if (["id", "type", "from", "to"].includes(key)) {
        return;
      }
      const value = inferScalar(cells[index] ?? "");
      if (value !== null) {
        props[key] = value;
      }
    });
    store.addEdge({
      id: id || undefined,
      type: cells[indexOf("type")],
      from: cells[indexOf("from")],
      to: cells[indexOf("to")],
      props,
    });
    created++;
  }
  return { edgesCreated: created, skipped };
}
function graphmlType(value) {
  if (typeof value === "number") {
    return Number.isInteger(value) ? "long" : "double";
  }
  if (typeof value === "boolean") {
    return "boolean";
  }
  return "string";
}
function graphmlValue(value) {
  if (typeof value === "object" && value !== null) {
    return JSON.stringify(value);
  }
  return String(value);
}
export function exportGraphML(store) {
  const nodes = store.allNodes();
  const edges = store.allEdges();
  const nodeKeys = new Map();
  const edgeKeys = new Map();
  for (const node of nodes) {
    for (const [key, value] of Object.entries(node.props)) {
      if (!nodeKeys.has(key)) {
        nodeKeys.set(key, graphmlType(value));
      }
    }
  }
  for (const edge of edges) {
    for (const [key, value] of Object.entries(edge.props)) {
      if (!edgeKeys.has(key)) {
        edgeKeys.set(key, graphmlType(value));
      }
    }
  }
  const lines = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<graphml xmlns="http://graphml.graphdrawing.org/xmlns">');
  lines.push('<key id="labels" for="node" attr.name="labels" attr.type="string"/>');
  for (const [key, type] of nodeKeys) {
    lines.push(`<key id="n_${escapeXml(key)}" for="node" attr.name="${escapeXml(key)}" attr.type="${type}"/>`);
  }
  lines.push('<key id="type" for="edge" attr.name="type" attr.type="string"/>');
  for (const [key, type] of edgeKeys) {
    lines.push(`<key id="e_${escapeXml(key)}" for="edge" attr.name="${escapeXml(key)}" attr.type="${type}"/>`);
  }
  lines.push(`<graph id="${escapeXml(store.name)}" edgedefault="directed">`);
  for (const node of nodes) {
    lines.push(`<node id="${escapeXml(node.id)}">`);
    lines.push(`<data key="labels">${escapeXml(node.labels.join(";"))}</data>`);
    for (const [key, value] of Object.entries(node.props)) {
      lines.push(`<data key="n_${escapeXml(key)}">${escapeXml(graphmlValue(value))}</data>`);
    }
    lines.push("</node>");
  }
  for (const edge of edges) {
    lines.push(`<edge id="${escapeXml(edge.id)}" source="${escapeXml(edge.from)}" target="${escapeXml(edge.to)}">`);
    lines.push(`<data key="type">${escapeXml(edge.type)}</data>`);
    for (const [key, value] of Object.entries(edge.props)) {
      lines.push(`<data key="e_${escapeXml(key)}">${escapeXml(graphmlValue(value))}</data>`);
    }
    lines.push("</edge>");
  }
  lines.push("</graph>");
  lines.push("</graphml>");
  return lines.join("\n") + "\n";
}
function parseAttributes(text) {
  const attrs = {};
  const pattern = /([\w.-]+)="([^"]*)"/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    attrs[match[1]] = unescapeXml(match[2]);
  }
  return attrs;
}
function parseDataElements(body) {
  const data = {};
  const pattern = /<data\s+key="([^"]*)">([\s\S]*?)<\/data>/g;
  let match;
  while ((match = pattern.exec(body)) !== null) {
    data[unescapeXml(match[1])] = unescapeXml(match[2]);
  }
  const selfClosing = /<data\s+key="([^"]*)"\s*\/>/g;
  while ((match = selfClosing.exec(body)) !== null) {
    data[unescapeXml(match[1])] = "";
  }
  return data;
}
export function importGraphML(store, text, options = {}) {
  if (typeof text !== "string" || !text.includes("<graphml")) {
    throw new ValidationError("input is not GraphML");
  }
  const keyDefs = new Map();
  const keyPattern = /<key\s+([^>]*?)\/>/g;
  let match;
  while ((match = keyPattern.exec(text)) !== null) {
    const attrs = parseAttributes(match[1]);
    if (attrs.id) {
      keyDefs.set(attrs.id, attrs);
    }
  }
  if (options.clear) {
    store.restore({ version: 1, name: store.name, nodes: [], edges: [], indexes: [], constraints: null });
  }
  let nodesCreated = 0;
  let edgesCreated = 0;
  const nodePattern = /<node\s+([^>]*?)>([\s\S]*?)<\/node>|<node\s+([^>]*?)\/>/g;
  while ((match = nodePattern.exec(text)) !== null) {
    const attrs = parseAttributes(match[1] || match[3] || "");
    const data = parseDataElements(match[2] || "");
    const labels = data.labels ? data.labels.split(";").filter(Boolean) : [];
    const props = {};
    for (const [key, value] of Object.entries(data)) {
      if (key === "labels") {
        continue;
      }
      const definition = keyDefs.get(key);
      const name = definition && definition["attr.name"] ? definition["attr.name"] : key.replace(/^n_/, "");
      props[name] = inferScalar(value);
    }
    if (store.hasNode(attrs.id) && options.onConflict === "skip") {
      continue;
    }
    store.addNode({ id: attrs.id, labels, props });
    nodesCreated++;
  }
  const edgePattern = /<edge\s+([^>]*?)>([\s\S]*?)<\/edge>|<edge\s+([^>]*?)\/>/g;
  while ((match = edgePattern.exec(text)) !== null) {
    const attrs = parseAttributes(match[1] || match[3] || "");
    const data = parseDataElements(match[2] || "");
    const props = {};
    for (const [key, value] of Object.entries(data)) {
      if (key === "type") {
        continue;
      }
      const definition = keyDefs.get(key);
      const name = definition && definition["attr.name"] ? definition["attr.name"] : key.replace(/^e_/, "");
      props[name] = inferScalar(value);
    }
    if (options.createMissingNodes) {
      for (const endpoint of [attrs.source, attrs.target]) {
        if (!store.hasNode(endpoint)) {
          store.addNode({ id: endpoint });
        }
      }
    }
    store.addEdge({
      id: attrs.id || undefined,
      type: data.type || attrs.label || "RELATED",
      from: attrs.source,
      to: attrs.target,
      props,
    });
    edgesCreated++;
  }
  return { nodesCreated, edgesCreated };
}
export function exportDOT(store) {
  const lines = [`digraph ${JSON.stringify(store.name)} {`];
  for (const node of store.allNodes()) {
    const label = node.props.name || node.id;
    const suffix = node.labels.length ? ` :${node.labels.join(":")}` : "";
    lines.push(`  ${JSON.stringify(node.id)} [label=${JSON.stringify(String(label) + suffix)}];`);
  }
  for (const edge of store.allEdges()) {
    lines.push(`  ${JSON.stringify(edge.from)} -> ${JSON.stringify(edge.to)} [label=${JSON.stringify(edge.type)}];`);
  }
  lines.push("}");
  return lines.join("\n") + "\n";
}
