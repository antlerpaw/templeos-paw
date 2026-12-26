import { MATH_FUNCTIONS, STAT_FUNCTIONS } from './fn-math-stat.mjs';
import { TEXT_FUNCTIONS, DATE_FUNCTIONS } from './fn-text-date.mjs';
import { FINANCIAL_FUNCTIONS, LOGICAL_FUNCTIONS, LOOKUP_FUNCTIONS } from './fn-fin-lookup.mjs';
export const FUNCTION_GROUPS = {
  math: MATH_FUNCTIONS,
  statistical: STAT_FUNCTIONS,
  text: TEXT_FUNCTIONS,
  date: DATE_FUNCTIONS,
  financial: FINANCIAL_FUNCTIONS,
  logical: LOGICAL_FUNCTIONS,
  lookup: LOOKUP_FUNCTIONS,
};
export const FUNCTIONS = Object.assign({}, ...Object.values(FUNCTION_GROUPS));
export function functionNames() {
  return Object.keys(FUNCTIONS).sort();
}
export function hasFunction(name) {
  return Object.prototype.hasOwnProperty.call(FUNCTIONS, String(name).toUpperCase());
}
export function registerFunction(name, fn) {
  FUNCTIONS[String(name).toUpperCase()] = fn;
}
export { MATH_FUNCTIONS, STAT_FUNCTIONS, TEXT_FUNCTIONS, DATE_FUNCTIONS, FINANCIAL_FUNCTIONS, LOGICAL_FUNCTIONS, LOOKUP_FUNCTIONS };
