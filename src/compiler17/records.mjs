// Records (R7RS define-record-type): runtime descriptors plus parsing and
// validation of the define-record-type form, and the generated constructor,
// predicate, accessor and mutator procedures.
import {
  RecordType, Record, Primitive, SchemeError, isSym, isPair, NIL,
  listToArray, writeDatum, UNDEFINED,
} from "./values.mjs";
export function makeRecordType(name, fieldSpecs) {
  const fields = fieldSpecs.map((f) => {
    if (typeof f === "string") {
      return { name: f, mutable: false };
    }
    return { name: f.name, mutable: f.mutable === true };
  });
  return new RecordType(name, fields);
}
export function makeRecord(type, fieldValues) {
  if (fieldValues.length !== type.fields.length) {
    throw new SchemeError(
      `${type.name}: constructor expected ${type.fields.length} fields, got ${fieldValues.length}`,
      fieldValues,
    );
  }
  return new Record(type, fieldValues.slice());
}
export function isRecord(v) {
  return v instanceof Record;
}
export function recordRef(record, index) {
  return record.fields[index];
}
export function recordSet(record, index, value) {
  record.fields[index] = value;
}
export function recordFieldIndex(type, fieldName) {
  const index = type.fields.findIndex((f) => f.name === fieldName);
  if (index < 0) {
    throw new SchemeError(`${type.name}: no field ${fieldName}`, []);
  }
  return index;
}
export function parseDefineRecordType(expr) {
  const parts = listToArray(expr, "define-record-type");
  if (parts.length < 4) {
    throw new SchemeError("define-record-type: too few parts", [expr]);
  }
  const [, typeName, ctorSpec, predName, ...fieldSpecs] = parts;
  if (!isSym(typeName)) {
    throw new SchemeError("define-record-type: type name must be a symbol", [typeName]);
  }
  if (!isPair(ctorSpec) || !isSym(ctorSpec.car)) {
    throw new SchemeError("define-record-type: bad constructor spec", [ctorSpec]);
  }
  const ctorName = ctorSpec.car;
  const ctorFields = listToArray(ctorSpec.cdr, "define-record-type constructor").map((s) => {
    if (!isSym(s)) {
      throw new SchemeError("define-record-type: constructor field must be a symbol", [s]);
    }
    return s.name;
  });
  if (!isSym(predName)) {
    throw new SchemeError("define-record-type: predicate must be a symbol", [predName]);
  }
  const fields = fieldSpecs.map((spec) => {
    const items = listToArray(spec, "define-record-type field");
    if (items.length < 2 || items.length > 3 || !items.every(isSym)) {
      throw new SchemeError("define-record-type: bad field spec", [spec]);
    }
    return {
      name: items[0].name,
      accessor: items[1],
      mutator: items.length === 3 ? items[2] : null,
    };
  });
  const fieldNames = fields.map((f) => f.name);
  for (const cf of ctorFields) {
    if (!fieldNames.includes(cf)) {
      throw new SchemeError(`define-record-type: constructor field ${cf} is not a field`, [expr]);
    }
  }
  if (new Set(fieldNames).size !== fieldNames.length) {
    throw new SchemeError("define-record-type: duplicate field", [expr]);
  }
  if (new Set(ctorFields).size !== ctorFields.length) {
    throw new SchemeError("define-record-type: duplicate constructor field", [expr]);
  }
  return { typeName, ctorName, ctorFields, predName, fields };
}
export function installRecordType(env, spec) {
  const type = makeRecordType(
    spec.typeName.name,
    spec.fields.map((f) => ({ name: f.name, mutable: f.mutator !== null })),
  );
  const ctorIndices = spec.ctorFields.map((name) => recordFieldIndex(type, name));
  const ctor = new Primitive(spec.ctorName.name, ctorIndices.length, ctorIndices.length,
    (args, interp, k) => {
      const values = type.fields.map(() => UNDEFINED);
      ctorIndices.forEach((fieldIndex, i) => {
        values[fieldIndex] = args[i];
      });
      return k(new Record(type, values));
    });
  const pred = new Primitive(spec.predName.name, 1, 1,
    (args, interp, k) => k(args[0] instanceof Record && args[0].type === type));
  env.define(spec.ctorName, ctor);
  env.define(spec.predName, pred);
  spec.fields.forEach((field, index) => {
    const accessor = new Primitive(field.accessor.name, 1, 1, (args, interp, k) => {
      const rec = args[0];
      if (!(rec instanceof Record) || rec.type !== type) {
        throw new SchemeError(`${field.accessor.name}: not a ${type.name}`, [rec]);
      }
      return k(rec.fields[index]);
    });
    env.define(field.accessor, accessor);
    if (field.mutator !== null) {
      const mutator = new Primitive(field.mutator.name, 2, 2, (args, interp, k) => {
        const rec = args[0];
        if (!(rec instanceof Record) || rec.type !== type) {
          throw new SchemeError(`${field.mutator.name}: not a ${type.name}`, [rec]);
        }
        rec.fields[index] = args[1];
        return k(rec);
      });
      env.define(field.mutator, mutator);
    }
  });
  env.define(spec.typeName, type);
  return type;
}
export function recordToList(record) {
  return [record.type.name, ...record.fields];
}
export function describeRecordType(type) {
  const fields = type.fields
    .map((f) => (f.mutable ? `${f.name} (mutable)` : f.name))
    .join(", ");
  return `#<record-type ${type.name} (${fields})>`;
}
export function copyRecord(record, overrides = {}) {
  const values = record.fields.slice();
  for (const [name, value] of Object.entries(overrides)) {
    values[recordFieldIndex(record.type, name)] = value;
  }
  return new Record(record.type, values);
}
export function recordUpdate(record, fieldName, fn) {
  const index = recordFieldIndex(record.type, fieldName);
  const values = record.fields.slice();
  values[index] = fn(values[index]);
  return new Record(record.type, values);
}
export function recordsEqualByFields(a, b) {
  if (!(a instanceof Record) || !(b instanceof Record)) return false;
  if (a.type !== b.type) return false;
  return a.fields.every((v, i) => writeDatum(v) === writeDatum(b.fields[i]));
}
export { NIL };
