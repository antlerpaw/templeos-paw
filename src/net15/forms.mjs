import { el } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
export const FORM_TYPES = Object.freeze(["form", "submit", "cancel", "result"]);
export const FIELD_TYPES = Object.freeze([
  "boolean",
  "fixed",
  "hidden",
  "jid-multi",
  "jid-single",
  "list-multi",
  "list-single",
  "text-multi",
  "text-private",
  "text-single",
]);
export function buildField(field) {
  if (!FIELD_TYPES.includes(field.type ?? "text-single")) {
    throw new Error("invalid field type " + field.type);
  }
  const attrs = { var: field.var, type: field.type ?? "text-single" };
  if (field.label) attrs.label = field.label;
  const children = [];
  if (field.desc) {
    children.push(el("desc", {}, [], field.desc));
  }
  if (field.required) {
    children.push(el("required"));
  }
  const values = field.values ?? (field.value !== undefined ? [field.value] : []);
  for (const value of values) {
    children.push(el("value", {}, [], serializeFieldValue(value)));
  }
  for (const option of field.options ?? []) {
    const optionAttrs = {};
    if (option.label) optionAttrs.label = option.label;
    children.push(el("option", optionAttrs, [el("value", {}, [], serializeFieldValue(option.value))]));
  }
  return el("field", attrs, children);
}
export function serializeFieldValue(value) {
  if (typeof value === "boolean") {
    return value ? "1" : "0";
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return String(value);
}
export function parseFieldValue(raw, type) {
  if (type === "boolean") {
    return raw === "1" || raw === "true";
  }
  return raw;
}
export function buildForm(options = {}) {
  const type = options.type ?? "form";
  if (!FORM_TYPES.includes(type)) {
    throw new Error("invalid form type " + type);
  }
  const children = [];
  if (options.title) {
    children.push(el("title", {}, [], options.title));
  }
  if (options.instructions) {
    const list = Array.isArray(options.instructions) ? options.instructions : [options.instructions];
    for (const line of list) {
      children.push(el("instructions", {}, [], line));
    }
  }
  if (options.formType) {
    children.push(buildField({ var: "FORM_TYPE", type: "hidden", value: options.formType }));
  }
  for (const field of options.fields ?? []) {
    children.push(buildField(field));
  }
  for (const reported of options.reported ?? []) {
    children.push(el("reported", {}, reported.map((field) => buildField(field))));
  }
  for (const item of options.items ?? []) {
    children.push(el("item", {}, item.map((field) => buildField(field))));
  }
  return el("x", { xmlns: NS.DATA, type }, children);
}
export function parseForm(element) {
  if (!element || element.name !== "x" || element.xmlns !== NS.DATA) {
    return null;
  }
  const fields = [];
  for (const fieldElement of element.childrenNamed("field")) {
    fields.push(parseField(fieldElement));
  }
  const items = [];
  for (const itemElement of element.childrenNamed("item")) {
    const itemFields = [];
    for (const fieldElement of itemElement.childrenNamed("field")) {
      itemFields.push(parseField(fieldElement));
    }
    items.push(itemFields);
  }
  let reported = null;
  const reportedElement = element.child("reported");
  if (reportedElement) {
    reported = reportedElement.childrenNamed("field").map((fieldElement) => parseField(fieldElement));
  }
  const formTypeField = fields.find((field) => field.var === "FORM_TYPE");
  return {
    type: element.getAttr("type", "form"),
    title: element.childText("title"),
    instructions: element.childrenNamed("instructions").map((item) => item.textContent()),
    formType: formTypeField ? formTypeField.values[0] ?? null : null,
    fields,
    items,
    reported,
    element,
  };
}
export function parseField(element) {
  const type = element.getAttr("type", "text-single");
  const rawValues = element.childrenNamed("value").map((item) => item.textContent());
  const options = element.childrenNamed("option").map((option) => ({
    label: option.getAttr("label"),
    value: option.childText("value"),
  }));
  return {
    var: element.getAttr("var"),
    type,
    label: element.getAttr("label"),
    desc: element.childText("desc"),
    required: element.child("required") !== null,
    values: rawValues.map((raw) => parseFieldValue(raw, type)),
    rawValues,
    options,
  };
}
export function formValues(form) {
  const parsed = form && form.fields ? form : parseForm(form);
  const out = {};
  if (!parsed) {
    return out;
  }
  for (const field of parsed.fields) {
    if (field.type.endsWith("-multi")) {
      out[field.var] = [...field.values];
    } else {
      out[field.var] = field.values.length > 0 ? field.values[0] : null;
    }
  }
  return out;
}
export function buildSubmitForm(formType, values) {
  const fields = [];
  for (const [name, value] of Object.entries(values)) {
    if (Array.isArray(value)) {
      fields.push({ var: name, type: "text-multi", values: value });
    } else if (typeof value === "boolean") {
      fields.push({ var: name, type: "boolean", value });
    } else if (value !== null && value !== undefined) {
      fields.push({ var: name, type: "text-single", value });
    }
  }
  return buildForm({ type: "submit", formType, fields });
}
export function validateFormSubmission(form, values) {
  const parsed = form && form.fields ? form : parseForm(form);
  const problems = [];
  if (!parsed) {
    return ["not a data form"];
  }
  for (const field of parsed.fields) {
    if (field.var === "FORM_TYPE") {
      continue;
    }
    const value = values[field.var];
    const missing = value === undefined || value === null || value === "" ||
      (Array.isArray(value) && value.length === 0);
    if (field.required && missing) {
      problems.push(field.var + " is required");
      continue;
    }
    if (missing) {
      continue;
    }
    if (field.type === "boolean" && typeof value !== "boolean") {
      problems.push(field.var + " must be boolean");
    }
    if (field.type === "list-single" && field.options.length > 0) {
      const allowed = field.options.map((option) => option.value);
      if (!allowed.includes(String(value))) {
        problems.push(field.var + " is not an allowed option");
      }
    }
    if (field.type === "list-multi" && field.options.length > 0) {
      const allowed = new Set(field.options.map((option) => option.value));
      for (const item of Array.isArray(value) ? value : [value]) {
        if (!allowed.has(String(item))) {
          problems.push(field.var + " contains disallowed option " + item);
        }
      }
    }
  }
  return problems;
}
export function buildRsm(options = {}) {
  const children = [];
  if (options.max !== null && options.max !== undefined) {
    children.push(el("max", {}, [], String(options.max)));
  }
  if (options.after) {
    children.push(el("after", {}, [], options.after));
  }
  if (options.before !== null && options.before !== undefined) {
    children.push(el("before", {}, [], options.before));
  }
  if (options.index !== null && options.index !== undefined) {
    children.push(el("index", {}, [], String(options.index)));
  }
  if (options.count !== null && options.count !== undefined) {
    children.push(el("count", {}, [], String(options.count)));
  }
  if (options.first) {
    const firstAttrs = {};
    if (options.firstIndex !== null && options.firstIndex !== undefined) {
      firstAttrs.index = String(options.firstIndex);
    }
    children.push(el("first", firstAttrs, [], options.first));
  }
  if (options.last) {
    children.push(el("last", {}, [], options.last));
  }
  return el("set", { xmlns: NS.RSM }, children);
}
export function parseRsm(element) {
  if (!element || element.name !== "set") {
    return null;
  }
  const maxText = element.childText("max");
  const indexText = element.childText("index");
  const countText = element.childText("count");
  const first = element.child("first");
  return {
    max: maxText === null ? null : Number.parseInt(maxText, 10),
    after: element.childText("after"),
    before: element.childText("before"),
    index: indexText === null ? null : Number.parseInt(indexText, 10),
    count: countText === null ? null : Number.parseInt(countText, 10),
    first: first ? first.textContent() : null,
    firstIndex: first && first.getAttr("index") ? Number.parseInt(first.getAttr("index"), 10) : null,
    last: element.childText("last"),
  };
}
export function paginateRsm(items, rsm, idOf) {
  const total = items.length;
  let start = 0;
  let end = total;
  if (rsm && rsm.after) {
    const index = items.findIndex((item) => idOf(item) === rsm.after);
    if (index === -1) {
      return { page: [], total, first: null, last: null, firstIndex: null, complete: false, unknownAfter: true };
    }
    start = index + 1;
  }
  if (rsm && rsm.before) {
    const index = items.findIndex((item) => idOf(item) === rsm.before);
    if (index === -1) {
      return { page: [], total, first: null, last: null, firstIndex: null, complete: false, unknownBefore: true };
    }
    end = index;
  } else if (rsm && rsm.before === "") {
    end = total;
    const max = rsm.max ?? total;
    start = Math.max(0, total - max);
  }
  if (rsm && rsm.index !== null && rsm.index !== undefined) {
    start = Math.min(Math.max(0, rsm.index), total);
    end = total;
  }
  let page = items.slice(start, end);
  if (rsm && rsm.max !== null && rsm.max !== undefined && !(rsm.before === "")) {
    page = page.slice(0, Math.max(0, rsm.max));
  }
  const firstIndex = page.length > 0 ? items.indexOf(page[0]) : null;
  return {
    page,
    total,
    first: page.length > 0 ? idOf(page[0]) : null,
    last: page.length > 0 ? idOf(page[page.length - 1]) : null,
    firstIndex,
    complete: start + page.length >= end && end >= total,
  };
}
export function rsmResultElement(pageInfo) {
  return buildRsm({
    count: pageInfo.total,
    first: pageInfo.first,
    firstIndex: pageInfo.firstIndex,
    last: pageInfo.last,
  });
}
