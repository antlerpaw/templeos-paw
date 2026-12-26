export function splitConfigKey(key) {
  if (typeof key !== 'string' || key.length === 0) throw new TypeError('config key must be non-empty');
  const firstDot = key.indexOf('.');
  const lastDot = key.lastIndexOf('.');
  if (firstDot < 0) throw new TypeError(`config key must contain a section: ${key}`);
  const section = key.slice(0, firstDot).toLowerCase();
  const name = key.slice(lastDot + 1).toLowerCase();
  const subsection = firstDot === lastDot ? null : key.slice(firstDot + 1, lastDot);
  if (!/^[a-z0-9-]+$/.test(section)) throw new TypeError(`invalid config section: ${section}`);
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new TypeError(`invalid config key name: ${name}`);
  return { section, subsection, name };
}

export function joinConfigKey(section, subsection, name) {
  return subsection === null || subsection === undefined
    ? `${section.toLowerCase()}.${name.toLowerCase()}`
    : `${section.toLowerCase()}.${subsection}.${name.toLowerCase()}`;
}

function parseSectionHeader(line) {
  const trimmed = line.trim();
  const match = /^\[([A-Za-z0-9-]+)(?:[ \t]+"((?:\\.|[^"\\])*)")?\][ \t]*(?:[;#].*)?$/.exec(trimmed);
  if (match) {
    const subsection = match[2] === undefined ? null : match[2].replaceAll('\\"', '"').replaceAll('\\\\', '\\');
    return { section: match[1].toLowerCase(), subsection };
  }
  const legacy = /^\[([A-Za-z0-9-]+)\.([^\]]+)\][ \t]*(?:[;#].*)?$/.exec(trimmed);
  if (legacy) return { section: legacy[1].toLowerCase(), subsection: legacy[2].toLowerCase() };
  throw new Error(`invalid config section header: ${line}`);
}

function parseValue(raw) {
  let value = '';
  let quoted = false;
  let index = 0;
  let pendingSpace = false;
  while (index < raw.length) {
    const char = raw[index];
    if (char === '\\') {
      const next = raw[index + 1];
      if (next === undefined) break;
      if (next === 'n') value += '\n';
      else if (next === 't') value += '\t';
      else if (next === 'b') value += '\b';
      else if (next === '"' || next === '\\') value += next;
      else if (next === '\n') {
        index += 2;
        continue;
      } else value += next;
      pendingSpace = false;
      index += 2;
      continue;
    }
    if (char === '"') {
      quoted = !quoted;
      pendingSpace = false;
      index += 1;
      continue;
    }
    if (!quoted && (char === ';' || char === '#')) break;
    if (!quoted && (char === ' ' || char === '\t')) {
      if (value.length > 0) pendingSpace = true;
      index += 1;
      continue;
    }
    if (pendingSpace) {
      value += ' ';
      pendingSpace = false;
    }
    value += char;
    index += 1;
  }
  if (quoted) throw new Error(`unterminated quote in config value: ${raw}`);
  return value;
}

function escapeValue(value) {
  const text = String(value);
  const needsQuote = /^\s|\s$|[;#"]/.test(text);
  const escaped = text
    .replaceAll('\\', '\\\\')
    .replaceAll('\n', '\\n')
    .replaceAll('\t', '\\t')
    .replaceAll('"', '\\"');
  return needsQuote ? `"${escaped}"` : escaped;
}

function escapeSubsection(subsection) {
  return String(subsection).replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

export class GitConfig {
  constructor(entries = []) {
    this.entries = entries.map((entry) => ({ ...entry }));
  }

  static parse(text) {
    const config = new GitConfig();
    const physicalLines = String(text).split('\n');
    const logicalLines = [];
    let buffer = null;
    for (const line of physicalLines) {
      if (buffer !== null) buffer += `\n${line}`;
      else buffer = line;
      if (/\\$/.test(line) && !/\\\\$/.test(line)) continue;
      logicalLines.push(buffer);
      buffer = null;
    }
    if (buffer !== null) logicalLines.push(buffer);
    let current = null;
    for (const rawLine of logicalLines) {
      const line = rawLine.trim();
      if (line === '' || line.startsWith(';') || line.startsWith('#')) continue;
      if (line.startsWith('[')) {
        current = parseSectionHeader(line);
        continue;
      }
      if (!current) throw new Error(`config entry outside section: ${rawLine}`);
      const match = /^([A-Za-z][A-Za-z0-9-]*)(?:[ \t]*=(.*))?$/.exec(line);
      if (!match) throw new Error(`invalid config line: ${rawLine}`);
      const name = match[1].toLowerCase();
      const value = match[2] === undefined ? null : parseValue(match[2]);
      config.entries.push({ section: current.section, subsection: current.subsection, name, value });
    }
    return config;
  }

  static fromObject(object) {
    const config = new GitConfig();
    for (const [key, value] of Object.entries(object)) {
      if (Array.isArray(value)) for (const item of value) config.add(key, item);
      else config.set(key, value);
    }
    return config;
  }

  clone() {
    return new GitConfig(this.entries);
  }

  #matches(entry, parsed) {
    return entry.section === parsed.section && entry.subsection === parsed.subsection && entry.name === parsed.name;
  }

  getAll(key) {
    const parsed = splitConfigKey(key);
    return this.entries.filter((entry) => this.#matches(entry, parsed)).map((entry) => entry.value);
  }

  get(key, fallback = undefined) {
    const values = this.getAll(key);
    return values.length === 0 ? fallback : values[values.length - 1];
  }

  has(key) {
    return this.getAll(key).length > 0;
  }

  getBool(key, fallback = undefined) {
    const value = this.get(key, undefined);
    if (value === undefined) return fallback;
    return parseConfigBool(value, key);
  }

  getInt(key, fallback = undefined) {
    const value = this.get(key, undefined);
    if (value === undefined) return fallback;
    return parseConfigInt(value, key);
  }

  getString(key, fallback = undefined) {
    const value = this.get(key, undefined);
    if (value === undefined) return fallback;
    return value === null ? 'true' : String(value);
  }

  add(key, value) {
    const parsed = splitConfigKey(key);
    this.entries.push({ ...parsed, value: value === true ? null : value === null ? null : String(value) });
    return this;
  }

  set(key, value) {
    const parsed = splitConfigKey(key);
    this.entries = this.entries.filter((entry) => !this.#matches(entry, parsed));
    this.entries.push({ ...parsed, value: value === true ? null : value === null ? null : String(value) });
    return this;
  }

  unset(key) {
    const parsed = splitConfigKey(key);
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => !this.#matches(entry, parsed));
    return this.entries.length !== before;
  }

  unsetAll(pattern) {
    const regex = pattern instanceof RegExp ? pattern : new RegExp(pattern);
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => !regex.test(joinConfigKey(entry.section, entry.subsection, entry.name)));
    return before - this.entries.length;
  }

  renameSection(oldSection, newSection, subsection = null) {
    let count = 0;
    for (const entry of this.entries) {
      if (entry.section === oldSection.toLowerCase() && entry.subsection === subsection) {
        entry.section = newSection.toLowerCase();
        count += 1;
      }
    }
    return count;
  }

  removeSection(section, subsection = null) {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => !(entry.section === section.toLowerCase() && entry.subsection === subsection));
    return before - this.entries.length;
  }

  sections() {
    const seen = new Map();
    for (const entry of this.entries) {
      const id = entry.subsection === null ? entry.section : `${entry.section}.${entry.subsection}`;
      if (!seen.has(id)) seen.set(id, { section: entry.section, subsection: entry.subsection });
    }
    return [...seen.values()];
  }

  keys(section, subsection = undefined) {
    return this.entries
      .filter((entry) => entry.section === section.toLowerCase() && (subsection === undefined || entry.subsection === subsection))
      .map((entry) => joinConfigKey(entry.section, entry.subsection, entry.name));
  }

  list() {
    return this.entries.map((entry) => ({
      key: joinConfigKey(entry.section, entry.subsection, entry.name),
      value: entry.value,
      section: entry.section,
      subsection: entry.subsection,
      name: entry.name,
    }));
  }

  toObject() {
    const object = {};
    for (const entry of this.list()) {
      if (Object.hasOwn(object, entry.key)) {
        if (!Array.isArray(object[entry.key])) object[entry.key] = [object[entry.key]];
        object[entry.key].push(entry.value);
      } else object[entry.key] = entry.value;
    }
    return object;
  }

  merge(other) {
    const merged = this.clone();
    for (const entry of other.entries) merged.entries.push({ ...entry });
    return merged;
  }

  serialize() {
    const lines = [];
    let currentId = null;
    for (const entry of this.entries) {
      const id = `${entry.section}\0${entry.subsection ?? ''}`;
      if (id !== currentId) {
        currentId = id;
        lines.push(entry.subsection === null ? `[${entry.section}]` : `[${entry.section} "${escapeSubsection(entry.subsection)}"]`);
      }
      if (entry.value === null) lines.push(`\t${entry.name}`);
      else lines.push(`\t${entry.name} = ${escapeValue(entry.value)}`);
    }
    return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
  }

  toString() {
    return this.serialize();
  }
}

export function parseConfig(text) {
  return GitConfig.parse(text);
}

export function parseConfigBool(value, key = 'value') {
  if (value === null || value === true) return true;
  if (value === false) return false;
  const text = String(value).trim().toLowerCase();
  if (['true', 'yes', 'on', '1'].includes(text)) return true;
  if (['false', 'no', 'off', '0', ''].includes(text)) return false;
  throw new TypeError(`bad boolean config value for ${key}: ${value}`);
}

export function parseConfigInt(value, key = 'value') {
  if (typeof value === 'number') return Math.trunc(value);
  const match = /^([+-]?\d+)([kmg])?$/i.exec(String(value).trim());
  if (!match) throw new TypeError(`bad integer config value for ${key}: ${value}`);
  const multipliers = { k: 1024, m: 1024 ** 2, g: 1024 ** 3 };
  const multiplier = match[2] ? multipliers[match[2].toLowerCase()] : 1;
  return Number(match[1]) * multiplier;
}

export function defaultConfig(defaultBranch = 'main') {
  const config = new GitConfig();
  config.set('core.repositoryformatversion', '0');
  config.set('core.filemode', 'true');
  config.set('core.bare', 'false');
  config.set('init.defaultbranch', defaultBranch);
  return config;
}
