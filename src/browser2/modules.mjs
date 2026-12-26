import { Environment } from './environment.mjs';
import { parse } from './parser.mjs';
import { defProp, makeNative } from './builtins.mjs';
import { hostError } from './errors.mjs';
export class ModuleRecord {
  constructor(name, source) {
    this.name = name;
    this.source = source;
    this.ast = null;
    this.env = null;
    this.namespace = null;
    this.status = 'registered';
    this.exports = new Map();
    this.dependencies = [];
    this.error = null;
    this.evaluatedAt = null;
  }
}
export class ModuleSystem {
  constructor(host) {
    this.host = host;
    this.sources = new Map();
    this.records = new Map();
    this.evaluationOrder = [];
  }
  register(name, source) {
    const normalized = normalizeSpecifier(name);
    this.sources.set(normalized, String(source));
    this.records.delete(normalized);
    return normalized;
  }
  has(name) {
    return this.sources.has(normalizeSpecifier(name));
  }
  list() {
    return [...this.sources.keys()];
  }
  resolve(specifier, referrer = null) {
    const normalized = normalizeSpecifier(specifier, referrer);
    if (this.sources.has(normalized)) return normalized;
    if (this.sources.has(specifier)) return specifier;
    throw hostError('Error', `Cannot find module '${specifier}'${referrer ? ` imported from '${referrer}'` : ''}`);
  }
  import(specifier, referrer = null) {
    const name = this.resolve(specifier, referrer);
    const record = this.instantiate(name);
    this.evaluate(record);
    return record.namespace;
  }
  instantiate(name) {
    let record = this.records.get(name);
    if (record && record.status !== 'registered') return record;
    const source = this.sources.get(name);
    if (source === undefined) throw hostError('Error', `Cannot find module '${name}'`);
    record = new ModuleRecord(name, source);
    this.records.set(name, record);
    record.ast = parse(source, { sourceType: 'module', sourceName: name });
    record.env = new Environment('module', this.host.globalEnv);
    record.env.hasThis = true;
    record.env.thisValue = undefined;
    record.env.sourceName = name;
    record.namespace = this.host.heap.alloc('object', null);
    record.namespace.slots.namespaceEnv = record.env;
    defProp(record.namespace, this.host.runtime.symbols.toStringTag, 'Module', false);
    record.status = 'instantiating';
    this.collectExports(record);
    this.linkImports(record);
    this.installNamespaceGetters(record);
    record.status = 'instantiated';
    return record;
  }
  collectExports(record) {
    for (const stmt of record.ast.body) {
      if (stmt.type === 'ExportDecl') {
        const decl = stmt.declaration;
        if (decl.type === 'VarDecl') {
          for (const declarator of decl.declarations) {
            for (const name of patternNamesOf(declarator.id)) {
              record.exports.set(name, { kind: 'local', local: name, record });
            }
          }
        } else if (decl.id) {
          record.exports.set(decl.id.name, { kind: 'local', local: decl.id.name, record });
        }
      } else if (stmt.type === 'ExportDefault') {
        record.exports.set('default', { kind: 'local', local: '*default*', record });
        if (!record.env.hasOwn('*default*')) record.env.declare('*default*', 'const', stmt);
      } else if (stmt.type === 'ExportList') {
        for (const specifier of stmt.specifiers) {
          if (stmt.source) {
            record.exports.set(specifier.exported, {
              kind: 'reexport',
              local: specifier.local,
              source: stmt.source,
              record,
            });
          } else if (specifier.exported === '*') {
            record.exports.set('*', { kind: 'reexport', local: '*', source: stmt.source, record });
          } else {
            record.exports.set(specifier.exported, { kind: 'local', local: specifier.local, record });
          }
        }
      }
    }
  }
  linkImports(record) {
    for (const stmt of record.ast.body) {
      if (stmt.type !== 'ImportDecl' && !(stmt.type === 'ExportList' && stmt.source)) continue;
      const sourceName = this.resolve(stmt.source, record.name);
      const dependency = this.instantiate(sourceName);
      record.dependencies.push(sourceName);
      if (stmt.type === 'ExportList') continue;
      for (const specifier of stmt.specifiers) {
        if (specifier.kind === 'namespace') {
          record.env.define(specifier.local, dependency.namespace, 'const');
          continue;
        }
        const exportEntry = this.resolveExport(dependency, specifier.imported, new Set());
        if (!exportEntry) {
          throw hostError('SyntaxError', `The requested module '${stmt.source}' does not provide an export named '${specifier.imported}'`, stmt);
        }
        record.env.defineGetter(specifier.local, () => {
          return exportEntry.record.env.get(exportEntry.local, stmt);
        });
      }
    }
  }
  resolveExport(record, exportName, seen) {
    const key = `${record.name}:${exportName}`;
    if (seen.has(key)) return null;
    seen.add(key);
    const entry = record.exports.get(exportName);
    if (entry) {
      if (entry.kind === 'local') {
        const importBinding = record.env.bindings.get(entry.local);
        if (importBinding && importBinding.getter && entry.local !== '*default*') {
          return { record, local: entry.local };
        }
        return entry;
      }
      if (entry.kind === 'reexport') {
        if (entry.local === '*') return null;
        const dependency = this.instantiate(this.resolve(entry.source, record.name));
        return this.resolveExport(dependency, entry.local, seen);
      }
    }
    for (const stmt of record.ast.body) {
      if (stmt.type === 'ExportList' && stmt.source && stmt.specifiers.some((spec) => spec.exported === '*')) {
        if (exportName === 'default') continue;
        const dependency = this.instantiate(this.resolve(stmt.source, record.name));
        const found = this.resolveExport(dependency, exportName, seen);
        if (found) return found;
      }
    }
    return null;
  }
  allExportNames(record, seen = new Set()) {
    if (seen.has(record.name)) return [];
    seen.add(record.name);
    const names = new Set();
    for (const name of record.exports.keys()) {
      if (name !== '*') names.add(name);
    }
    for (const stmt of record.ast.body) {
      if (stmt.type === 'ExportList' && stmt.source && stmt.specifiers.some((spec) => spec.exported === '*')) {
        const dependency = this.instantiate(this.resolve(stmt.source, record.name));
        for (const name of this.allExportNames(dependency, seen)) {
          if (name !== 'default') names.add(name);
        }
      }
    }
    return [...names].sort();
  }
  installNamespaceGetters(record) {
    const runtime = this.host.runtime;
    for (const exportName of this.allExportNames(record)) {
      const getter = makeNative(runtime, `get ${exportName}`, 0, () => {
        const direct = record.exports.get(exportName);
        if (direct && direct.kind === 'reexport' && direct.local === '*') {
          return this.instantiate(this.resolve(direct.source, record.name)).namespace;
        }
        const entry = this.resolveExport(record, exportName, new Set());
        if (!entry) return undefined;
        return entry.record.env.get(entry.local);
      });
      record.namespace.props.set(exportName, {
        get: getter,
        set: undefined,
        enumerable: true,
        configurable: false,
        accessor: true,
      });
    }
    record.namespace.frozen = true;
    record.namespace.extensible = false;
  }
  evaluate(record) {
    if (record.status === 'evaluated') return record.namespace;
    if (record.status === 'evaluating') return record.namespace;
    if (record.status === 'errored') throw record.error;
    record.status = 'evaluating';
    try {
      for (const dependencyName of record.dependencies) {
        this.evaluate(this.instantiate(dependencyName));
      }
      this.host.executeModule(record);
      record.status = 'evaluated';
      record.evaluatedAt = Date.now();
      this.evaluationOrder.push(record.name);
    } catch (err) {
      record.status = 'errored';
      record.error = err;
      throw err;
    }
    return record.namespace;
  }
  invalidate(name) {
    const normalized = normalizeSpecifier(name);
    const existed = this.records.delete(normalized);
    return existed;
  }
  stats() {
    const byStatus = {};
    for (const record of this.records.values()) {
      byStatus[record.status] = (byStatus[record.status] || 0) + 1;
    }
    return {
      registered: this.sources.size,
      instantiated: this.records.size,
      byStatus,
      evaluationOrder: this.evaluationOrder.slice(),
    };
  }
}
export function normalizeSpecifier(specifier, referrer = null) {
  let name = String(specifier);
  if ((name.startsWith('./') || name.startsWith('../')) && referrer) {
    const baseParts = String(referrer).split('/').slice(0, -1);
    for (const part of name.split('/')) {
      if (part === '.' || part === '') continue;
      if (part === '..') baseParts.pop();
      else baseParts.push(part);
    }
    name = baseParts.join('/');
  } else if (name.startsWith('./')) {
    name = name.slice(2);
  }
  return name;
}
function patternNamesOf(pattern, out = []) {
  if (!pattern) return out;
  if (pattern.type === 'Identifier') out.push(pattern.name);
  else if (pattern.type === 'ObjectPattern') {
    for (const prop of pattern.properties) {
      if (prop.type === 'RestElement') patternNamesOf(prop.argument, out);
      else patternNamesOf(prop.value, out);
    }
  } else if (pattern.type === 'ArrayPattern') {
    for (const element of pattern.elements) patternNamesOf(element, out);
  } else if (pattern.type === 'RestElement') patternNamesOf(pattern.argument, out);
  else if (pattern.type === 'AssignmentPattern') patternNamesOf(pattern.left, out);
  return out;
}
