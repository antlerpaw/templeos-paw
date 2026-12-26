import {
  ERR, isError, num, flattenValues, scalarValue, toBool, toText, to2D, isRange,
  compareValues, matchesCriteria,
} from './fn-helpers.mjs';
import { colToLetters, formatAddress, parseAddress, parseRange } from './address.mjs';
import { yearFrac } from './fn-text-date.mjs';
function finArgs(args, ctx, count, defaults = []) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const v = num(args, i, ctx, defaults[i]);
    if (isError(v)) return v;
    out.push(v);
  }
  return out;
}
export const FINANCIAL_FUNCTIONS = {
  FV: (args, ctx) => {
    const v = finArgs(args, ctx, 5, [undefined, undefined, undefined, 0, 0]);
    if (isError(v)) return v;
    const [rate, nper, pmt, pv, type] = v;
    if (rate === 0) return -(pv + pmt * nper);
    return -(pv * (1 + rate) ** nper + pmt * (1 + rate * type) * (((1 + rate) ** nper - 1) / rate));
  },
  PV: (args, ctx) => {
    const v = finArgs(args, ctx, 5, [undefined, undefined, undefined, 0, 0]);
    if (isError(v)) return v;
    const [rate, nper, pmt, fv, type] = v;
    if (rate === 0) return -(fv + pmt * nper);
    return -(fv + pmt * (1 + rate * type) * (((1 + rate) ** nper - 1) / rate)) / (1 + rate) ** nper;
  },
  PMT: (args, ctx) => {
    const v = finArgs(args, ctx, 5, [undefined, undefined, undefined, 0, 0]);
    if (isError(v)) return v;
    const [rate, nper, pv, fv, type] = v;
    if (nper === 0) return ERR.div0();
    if (rate === 0) return -(pv + fv) / nper;
    return -(pv * (1 + rate) ** nper + fv) * rate
      / ((1 + rate * type) * ((1 + rate) ** nper - 1));
  },
  NPER: (args, ctx) => {
    const v = finArgs(args, ctx, 5, [undefined, undefined, undefined, 0, 0]);
    if (isError(v)) return v;
    const [rate, pmt, pv, fv, type] = v;
    if (rate === 0) return pmt === 0 ? ERR.div0() : -(pv + fv) / pmt;
    const numerator = pmt * (1 + rate * type) - fv * rate;
    const denominator = pv * rate + pmt * (1 + rate * type);
    if (denominator === 0 || numerator / denominator <= 0) return ERR.num();
    return Math.log(numerator / denominator) / Math.log(1 + rate);
  },
  RATE: (args, ctx) => {
    const v = finArgs(args, ctx, 6, [undefined, undefined, undefined, 0, 0, 0.1]);
    if (isError(v)) return v;
    const [nper, pmt, pv, fv, type, guess] = v;
    let rate = guess || 0.1;
    for (let iter = 0; iter < 100; iter++) {
      const f = pv * (1 + rate) ** nper
        + pmt * (1 + rate * type) * (((1 + rate) ** nper - 1) / (rate || 1e-12)) + fv;
      const h = 1e-7;
      const r2 = rate + h;
      const f2 = pv * (1 + r2) ** nper
        + pmt * (1 + r2 * type) * (((1 + r2) ** nper - 1) / r2) + fv;
      const deriv = (f2 - f) / h;
      if (deriv === 0) break;
      const next = rate - f / deriv;
      if (Math.abs(next - rate) < 1e-10) return next;
      rate = next;
      if (rate <= -1) rate = -0.99;
    }
    return ERR.num('RATE did not converge');
  },
  IPMT: (args, ctx) => ipmtImpl(args, ctx, 'interest'),
  PPMT: (args, ctx) => ipmtImpl(args, ctx, 'principal'),
  CUMIPMT: (args, ctx) => cumImpl(args, ctx, 'interest'),
  CUMPRINC: (args, ctx) => cumImpl(args, ctx, 'principal'),
  NPV: (args, ctx) => {
    const rate = num(args, 0, ctx);
    if (isError(rate)) return rate;
    const values = flattenValues(args.slice(1));
    let total = 0;
    values.forEach((v, i) => {
      if (typeof v === 'number') total += v / (1 + rate) ** (i + 1);
    });
    return total;
  },
  IRR: (args, ctx) => {
    const values = flattenValues([args[0]]).filter((v) => typeof v === 'number');
    const guess = num(args, 1, ctx, 0.1);
    if (!values.length || !values.some((v) => v > 0) || !values.some((v) => v < 0)) return ERR.num();
    return solveRate((r) => values.reduce((sum, v, i) => sum + v / (1 + r) ** i, 0), isError(guess) ? 0.1 : guess);
  },
  XNPV: (args, ctx) => {
    const rate = num(args, 0, ctx);
    if (isError(rate)) return rate;
    const values = flattenValues([args[1]]);
    const dates = flattenValues([args[2]]);
    if (values.length !== dates.length || !values.length) return ERR.value();
    const d0 = dates[0];
    let total = 0;
    for (let i = 0; i < values.length; i++) {
      if (typeof values[i] !== 'number' || typeof dates[i] !== 'number') continue;
      if (dates[i] < d0) return ERR.num();
      total += values[i] / (1 + rate) ** ((dates[i] - d0) / 365);
    }
    return total;
  },
  XIRR: (args, ctx) => {
    const values = flattenValues([args[0]]);
    const dates = flattenValues([args[1]]);
    const guess = num(args, 2, ctx, 0.1);
    if (values.length !== dates.length) return ERR.value();
    const nums = values.filter((v) => typeof v === 'number');
    if (!nums.some((v) => v > 0) || !nums.some((v) => v < 0)) return ERR.num();
    const d0 = dates[0];
    return solveRate((r) => {
      let total = 0;
      for (let i = 0; i < values.length; i++) {
        if (typeof values[i] === 'number' && typeof dates[i] === 'number') {
          total += values[i] / (1 + r) ** ((dates[i] - d0) / 365);
        }
      }
      return total;
    }, isError(guess) ? 0.1 : guess);
  },
  MIRR: (args, ctx) => {
    const values = flattenValues([args[0]]).filter((v) => typeof v === 'number');
    const finance = num(args, 1, ctx);
    const reinvest = num(args, 2, ctx);
    if (isError(finance)) return finance;
    if (isError(reinvest)) return reinvest;
    const n = values.length;
    if (n < 2) return ERR.div0();
    let pvNeg = 0;
    let fvPos = 0;
    values.forEach((v, i) => {
      if (v < 0) pvNeg += v / (1 + finance) ** i;
      else fvPos += v * (1 + reinvest) ** (n - 1 - i);
    });
    if (pvNeg === 0) return ERR.div0();
    return (fvPos / -pvNeg) ** (1 / (n - 1)) - 1;
  },
  SLN: (args, ctx) => {
    const v = finArgs(args, ctx, 3);
    if (isError(v)) return v;
    const [cost, salvage, life] = v;
    return life === 0 ? ERR.div0() : (cost - salvage) / life;
  },
  SYD: (args, ctx) => {
    const v = finArgs(args, ctx, 4);
    if (isError(v)) return v;
    const [cost, salvage, life, per] = v;
    if (life === 0) return ERR.div0();
    return (cost - salvage) * (life - per + 1) * 2 / (life * (life + 1));
  },
  DDB: (args, ctx) => {
    const v = finArgs(args, ctx, 5, [undefined, undefined, undefined, undefined, 2]);
    if (isError(v)) return v;
    const [cost, salvage, life, period, factor] = v;
    if (life === 0) return ERR.div0();
    let book = cost;
    let dep = 0;
    for (let i = 1; i <= Math.trunc(period); i++) {
      dep = Math.min(book * factor / life, book - salvage);
      if (dep < 0) dep = 0;
      book -= dep;
    }
    return dep;
  },
  DB: (args, ctx) => {
    const v = finArgs(args, ctx, 5, [undefined, undefined, undefined, undefined, 12]);
    if (isError(v)) return v;
    const [cost, salvage, life, period, month] = v;
    if (cost <= 0 || life === 0) return ERR.num();
    const rate = 1 - (salvage / cost) ** (1 / life);
    const roundedRate = Math.round(rate * 1000) / 1000;
    let book = cost;
    let dep = 0;
    for (let i = 1; i <= Math.trunc(period); i++) {
      const months = i === 1 ? month : i === Math.trunc(life) + 1 ? 12 - month : 12;
      dep = book * roundedRate * months / 12;
      book -= dep;
    }
    return dep;
  },
  EFFECT: (args, ctx) => {
    const nominal = num(args, 0, ctx);
    const npery = num(args, 1, ctx);
    if (isError(nominal)) return nominal;
    if (isError(npery)) return npery;
    const n = Math.trunc(npery);
    if (nominal <= 0 || n < 1) return ERR.num();
    return (1 + nominal / n) ** n - 1;
  },
  NOMINAL: (args, ctx) => {
    const effect = num(args, 0, ctx);
    const npery = num(args, 1, ctx);
    if (isError(effect)) return effect;
    if (isError(npery)) return npery;
    const n = Math.trunc(npery);
    if (effect <= 0 || n < 1) return ERR.num();
    return ((1 + effect) ** (1 / n) - 1) * n;
  },
  DISC: (args, ctx) => {
    const v = finArgs(args, ctx, 5, [undefined, undefined, undefined, undefined, 0]);
    if (isError(v)) return v;
    const [settlement, maturity, price, redemption, basis] = v;
    if (price <= 0 || redemption <= 0) return ERR.num();
    const frac = yearFrac(settlement, maturity, Math.trunc(basis));
    return frac === 0 ? ERR.div0() : (redemption - price) / redemption / frac;
  },
  INTRATE: (args, ctx) => {
    const v = finArgs(args, ctx, 5, [undefined, undefined, undefined, undefined, 0]);
    if (isError(v)) return v;
    const [settlement, maturity, investment, redemption, basis] = v;
    if (investment <= 0) return ERR.num();
    const frac = yearFrac(settlement, maturity, Math.trunc(basis));
    return frac === 0 ? ERR.div0() : (redemption - investment) / investment / frac;
  },
  RECEIVED: (args, ctx) => {
    const v = finArgs(args, ctx, 5, [undefined, undefined, undefined, undefined, 0]);
    if (isError(v)) return v;
    const [settlement, maturity, investment, discount, basis] = v;
    const frac = yearFrac(settlement, maturity, Math.trunc(basis));
    const denom = 1 - discount * frac;
    return denom === 0 ? ERR.div0() : investment / denom;
  },
  PRICE: (args, ctx) => bondPrice(args, ctx),
  YIELD: (args, ctx) => bondYield(args, ctx),
  DURATION: (args, ctx) => durationImpl(args, ctx, false),
  MDURATION: (args, ctx) => durationImpl(args, ctx, true),
  ACCRINT: (args, ctx) => {
    const v = finArgs(args, ctx, 8, [undefined, undefined, undefined, undefined, undefined, undefined, 0, true]);
    if (isError(v)) return v;
    const [issue, , settlement, rate, par, frequency, basis] = v;
    const frac = yearFrac(issue, settlement, Math.trunc(basis));
    void frequency;
    return par * rate * frac;
  },
  DOLLARDE: (args, ctx) => {
    const x = num(args, 0, ctx);
    const fraction = num(args, 1, ctx);
    if (isError(x)) return x;
    if (isError(fraction)) return fraction;
    if (fraction <= 0) return ERR.div0();
    const whole = Math.trunc(x);
    const digits = String(Math.trunc(fraction)).length;
    const fracPart = Math.round((Math.abs(x) - Math.abs(whole)) * 10 ** digits);
    return whole + Math.sign(x || 1) * fracPart / fraction;
  },
  DOLLARFR: (args, ctx) => {
    const x = num(args, 0, ctx);
    const fraction = num(args, 1, ctx);
    if (isError(x)) return x;
    if (isError(fraction)) return fraction;
    if (fraction <= 0) return ERR.div0();
    const whole = Math.trunc(x);
    const digits = String(Math.trunc(fraction)).length;
    const fracPart = (Math.abs(x) - Math.abs(whole)) * fraction;
    return whole + Math.sign(x || 1) * fracPart / 10 ** digits;
  },
};
function ipmtImpl(args, ctx, part) {
  const v = finArgs(args, ctx, 6, [undefined, undefined, undefined, undefined, 0, 0]);
  if (isError(v)) return v;
  const [rate, per, nper, pv, fv, type] = v;
  const pmt = FINANCIAL_FUNCTIONS.PMT([rate, nper, pv, fv, type], ctx);
  if (isError(pmt)) return pmt;
  let balance = pv;
  let interest = 0;
  let principal = 0;
  for (let i = 1; i <= Math.trunc(per); i++) {
    if (type === 1 && i === 1) {
      interest = 0;
    } else {
      interest = -balance * rate;
    }
    principal = pmt - interest;
    balance += principal;
  }
  return part === 'interest' ? interest : principal;
}
function cumImpl(args, ctx, part) {
  const v = finArgs(args, ctx, 7, [undefined, undefined, undefined, undefined, undefined, 0]);
  if (isError(v)) return v;
  const [rate, nper, pv, start, end, type] = v;
  if (start < 1 || end < start || end > nper) return ERR.num();
  let total = 0;
  for (let per = Math.trunc(start); per <= Math.trunc(end); per++) {
    const fn = part === 'interest' ? FINANCIAL_FUNCTIONS.IPMT : FINANCIAL_FUNCTIONS.PPMT;
    const amount = fn([rate, per, nper, pv, 0, type], ctx);
    if (isError(amount)) return amount;
    total += amount;
  }
  return total;
}
function solveRate(fn, guess) {
  let rate = guess;
  for (let iter = 0; iter < 100; iter++) {
    const f = fn(rate);
    if (!Number.isFinite(f)) { rate /= 2; continue; }
    if (Math.abs(f) < 1e-10) return rate;
    const h = 1e-7;
    const deriv = (fn(rate + h) - f) / h;
    if (deriv === 0 || !Number.isFinite(deriv)) break;
    let next = rate - f / deriv;
    if (next <= -0.999999) next = (rate - 0.999999) / 2;
    if (Math.abs(next - rate) < 1e-12) return next;
    rate = next;
  }
  return ERR.num('Rate did not converge');
}
function bondPrice(args, ctx) {
  const v = finArgs(args, ctx, 7, [undefined, undefined, undefined, undefined, undefined, undefined, 0]);
  if (isError(v)) return v;
  const [settlement, maturity, rate, yld, redemption, frequency, basis] = v;
  const years = yearFrac(settlement, maturity, Math.trunc(basis));
  const periods = Math.max(1, Math.round(years * frequency));
  const coupon = redemption * rate / frequency;
  const y = yld / frequency;
  let price = 0;
  for (let i = 1; i <= periods; i++) price += coupon / (1 + y) ** i;
  price += redemption / (1 + y) ** periods;
  return price;
}
function bondYield(args, ctx) {
  const v = finArgs(args, ctx, 7, [undefined, undefined, undefined, undefined, undefined, undefined, 0]);
  if (isError(v)) return v;
  const [settlement, maturity, rate, price, redemption, frequency, basis] = v;
  const years = yearFrac(settlement, maturity, Math.trunc(basis));
  const periods = Math.max(1, Math.round(years * frequency));
  const coupon = redemption * rate / frequency;
  const solved = solveRate((y) => {
    const per = y / frequency;
    let total = -price;
    for (let i = 1; i <= periods; i++) total += coupon / (1 + per) ** i;
    total += redemption / (1 + per) ** periods;
    return total;
  }, rate || 0.05);
  return solved;
}
function durationImpl(args, ctx, modified) {
  const v = finArgs(args, ctx, 6, [undefined, undefined, undefined, undefined, undefined, 0]);
  if (isError(v)) return v;
  const [settlement, maturity, couponRate, yld, frequency, basis] = v;
  const years = yearFrac(settlement, maturity, Math.trunc(basis));
  const periods = Math.max(1, Math.round(years * frequency));
  const coupon = 100 * couponRate / frequency;
  const y = yld / frequency;
  let pv = 0;
  let weighted = 0;
  for (let i = 1; i <= periods; i++) {
    const cf = coupon + (i === periods ? 100 : 0);
    const discounted = cf / (1 + y) ** i;
    pv += discounted;
    weighted += discounted * (i / frequency);
  }
  if (pv === 0) return ERR.div0();
  const mac = weighted / pv;
  return modified ? mac / (1 + y) : mac;
}
export const LOGICAL_FUNCTIONS = {
  IF: (args, ctx) => {
    const condition = toBool(args[0], ctx);
    if (isError(condition)) return condition;
    return condition ? (args.length > 1 ? scalarValue(args[1], ctx) : true)
      : (args.length > 2 ? scalarValue(args[2], ctx) : false);
  },
  IFS: (args, ctx) => {
    for (let i = 0; i + 1 < args.length; i += 2) {
      const condition = toBool(args[i], ctx);
      if (isError(condition)) return condition;
      if (condition) return scalarValue(args[i + 1], ctx);
    }
    return ERR.na();
  },
  IFERROR: (args, ctx) => {
    const value = scalarValue(args[0], ctx);
    return isError(value) ? scalarValue(args[1], ctx) : value;
  },
  IFNA: (args, ctx) => {
    const value = scalarValue(args[0], ctx);
    return isError(value) && value.code === '#N/A' ? scalarValue(args[1], ctx) : value;
  },
  CHOOSE: (args, ctx) => {
    const index = num(args, 0, ctx);
    if (isError(index)) return index;
    const i = Math.trunc(index);
    if (i < 1 || i > args.length - 1) return ERR.value();
    return args[i];
  },
  SWITCH: (args, ctx) => {
    const target = scalarValue(args[0], ctx);
    let i = 1;
    for (; i + 1 < args.length; i += 2) {
      if (compareValues(target, scalarValue(args[i], ctx)) === 0) return scalarValue(args[i + 1], ctx);
    }
    return i < args.length ? scalarValue(args[i], ctx) : ERR.na();
  },
  TRUE: () => true,
  FALSE: () => false,
  NA: () => ERR.na(),
  AND: (args, ctx) => logicImpl(args, ctx, 'and'),
  OR: (args, ctx) => logicImpl(args, ctx, 'or'),
  XOR: (args, ctx) => logicImpl(args, ctx, 'xor'),
  NOT: (args, ctx) => {
    const v = toBool(args[0], ctx);
    return isError(v) ? v : !v;
  },
  ISBLANK: (args, ctx) => {
    const v = scalarValue(args[0], ctx);
    return v === null || v === undefined || v === '';
  },
  ISNUMBER: (args, ctx) => typeof scalarValue(args[0], ctx) === 'number',
  ISTEXT: (args, ctx) => typeof scalarValue(args[0], ctx) === 'string',
  ISNONTEXT: (args, ctx) => typeof scalarValue(args[0], ctx) !== 'string',
  ISLOGICAL: (args, ctx) => typeof scalarValue(args[0], ctx) === 'boolean',
  ISERROR: (args, ctx) => isError(scalarValue(args[0], ctx)),
  ISERR: (args, ctx) => {
    const v = scalarValue(args[0], ctx);
    return isError(v) && v.code !== '#N/A';
  },
  ISNA: (args, ctx) => {
    const v = scalarValue(args[0], ctx);
    return isError(v) && v.code === '#N/A';
  },
  ISREF: (args) => isRange(args[0]),
  ISFORMULA: (args, ctx) => {
    if (!isRange(args[0]) || !ctx || !ctx.isFormula) return false;
    return ctx.isFormula(args[0].sheet || ctx.sheet, args[0].startRow, args[0].startCol);
  },
  TYPE: (args, ctx) => {
    const v = args[0];
    if (isRange(v) || Array.isArray(v)) return 64;
    const s = scalarValue(v, ctx);
    if (typeof s === 'number') return 1;
    if (typeof s === 'string') return 2;
    if (typeof s === 'boolean') return 4;
    if (isError(s)) return 16;
    return 1;
  },
  N: (args, ctx) => {
    const v = scalarValue(args[0], ctx);
    if (isError(v)) return v;
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return 0;
  },
  ERROR_TYPE: (args, ctx) => {
    const v = scalarValue(args[0], ctx);
    if (!isError(v)) return ERR.na();
    const codes = { '#NULL!': 1, '#DIV/0!': 2, '#VALUE!': 3, '#REF!': 4, '#NAME?': 5, '#NUM!': 6, '#N/A': 7, '#GETTING_DATA': 8 };
    return codes[v.code] || ERR.na();
  },
  FORMULATEXT: (args, ctx) => {
    if (!isRange(args[0]) || !ctx || !ctx.formulaText) return ERR.na();
    const text = ctx.formulaText(args[0].sheet || ctx.sheet, args[0].startRow, args[0].startCol);
    return text === null || text === undefined ? ERR.na() : text;
  },
  CELL: (args, ctx) => {
    const info = String(scalarValue(args[0], ctx) || '').toLowerCase();
    const ref = args[1];
    if (info === 'address' && isRange(ref)) {
      return formatAddress(ref.startRow, ref.startCol, { absRow: true, absCol: true });
    }
    if (info === 'row' && isRange(ref)) return ref.startRow;
    if (info === 'col' && isRange(ref)) return ref.startCol;
    if (info === 'contents') return scalarValue(ref, ctx);
    if (info === 'type') {
      const v = scalarValue(ref, ctx);
      return v === null || v === undefined || v === '' ? 'b' : typeof v === 'string' ? 'l' : 'v';
    }
    if (info === 'filename') return ctx && ctx.sheet ? ctx.sheet : '';
    return ERR.value('Unknown CELL info type');
  },
  INFO: (args, ctx) => {
    const kind = String(scalarValue(args[0], ctx) || '').toLowerCase();
    if (kind === 'numfile') return 1;
    if (kind === 'recalc') return 'Automatic';
    if (kind === 'system') return 'sheet3';
    if (kind === 'version') return '1.0';
    return ERR.na();
  },
};
function logicImpl(args, ctx, mode) {
  const values = [];
  for (const v of flattenValues(args)) {
    if (isError(v)) return v;
    if (v === null || v === undefined || v === '') continue;
    if (typeof v === 'boolean') values.push(v);
    else if (typeof v === 'number') values.push(v !== 0);
    else if (args.length === 1 && !isRange(args[0])) {
      const b = toBool(v, ctx);
      if (isError(b)) return b;
      values.push(b);
    }
  }
  if (!values.length) return ERR.value('No logical values');
  if (mode === 'and') return values.every(Boolean);
  if (mode === 'or') return values.some(Boolean);
  return values.filter(Boolean).length % 2 === 1;
}
function lookupVectorMatch(needle, vector, matchType) {
  if (matchType === 0) {
    for (let i = 0; i < vector.length; i++) {
      if (typeof needle === 'string' && typeof vector[i] === 'string'
        && (needle.includes('*') || needle.includes('?'))) {
        if (matchesCriteria(vector[i], needle)) return i;
        continue;
      }
      const c = compareValues(vector[i], needle);
      if (!isError(c) && c === 0) return i;
    }
    return -1;
  }
  let best = -1;
  for (let i = 0; i < vector.length; i++) {
    const c = compareValues(vector[i], needle);
    if (isError(c)) continue;
    if (matchType > 0 && c <= 0) best = i;
    if (matchType < 0 && c >= 0) best = i;
    if (matchType > 0 && c > 0) break;
    if (matchType < 0 && c < 0) break;
  }
  return best;
}
export const LOOKUP_FUNCTIONS = {
  VLOOKUP: (args, ctx) => {
    const needle = scalarValue(args[0], ctx);
    const table = to2D(args[1]);
    const colIndex = num(args, 2, ctx);
    const approx = args.length > 3 ? toBool(args[3], ctx) : true;
    if (isError(colIndex)) return colIndex;
    if (colIndex < 1) return ERR.value();
    if (colIndex > (table[0] ? table[0].length : 0)) return ERR.ref();
    const firstCol = table.map((row) => row[0]);
    const idx = lookupVectorMatch(needle, firstCol, approx ? 1 : 0);
    if (idx < 0) return ERR.na();
    const value = table[idx][Math.trunc(colIndex) - 1];
    return value === undefined ? null : value;
  },
  HLOOKUP: (args, ctx) => {
    const needle = scalarValue(args[0], ctx);
    const table = to2D(args[1]);
    const rowIndex = num(args, 2, ctx);
    const approx = args.length > 3 ? toBool(args[3], ctx) : true;
    if (isError(rowIndex)) return rowIndex;
    if (rowIndex < 1) return ERR.value();
    if (rowIndex > table.length) return ERR.ref();
    const firstRow = table[0] || [];
    const idx = lookupVectorMatch(needle, firstRow, approx ? 1 : 0);
    if (idx < 0) return ERR.na();
    const value = table[Math.trunc(rowIndex) - 1][idx];
    return value === undefined ? null : value;
  },
  XLOOKUP: (args, ctx) => {
    const needle = scalarValue(args[0], ctx);
    const lookup = flattenValues([args[1]]);
    const returns = to2D(args[2]);
    const ifNotFound = args.length > 3 ? args[3] : undefined;
    const matchMode = num(args, 4, ctx, 0);
    const searchMode = num(args, 5, ctx, 1);
    const mode = isError(matchMode) ? 0 : Math.trunc(matchMode);
    const order = isError(searchMode) ? 1 : Math.trunc(searchMode);
    let idx = -1;
    const indices = lookup.map((_, i) => i);
    if (order === -1) indices.reverse();
    if (mode === 0 || mode === 2) {
      for (const i of indices) {
        const hit = mode === 2 && typeof needle === 'string'
          ? matchesCriteria(lookup[i], needle)
          : compareValues(lookup[i], needle) === 0;
        if (hit) { idx = i; break; }
      }
    } else if (mode === -1 || mode === 1) {
      let bestDiff = null;
      for (const i of indices) {
        const c = compareValues(lookup[i], needle);
        if (isError(c)) continue;
        if (c === 0) { idx = i; break; }
        if (mode === -1 && c < 0) {
          if (bestDiff === null || compareValues(lookup[i], lookup[idx]) > 0) { idx = i; bestDiff = c; }
        }
        if (mode === 1 && c > 0) {
          if (bestDiff === null || compareValues(lookup[i], lookup[idx]) < 0) { idx = i; bestDiff = c; }
        }
      }
    }
    if (idx < 0) return ifNotFound !== undefined ? scalarValue(ifNotFound, ctx) : ERR.na();
    const horizontal = returns.length === 1 && lookup.length === returns[0].length && returns[0].length > 1;
    if (horizontal) return returns[0][idx];
    const row = returns[idx];
    if (!row) return ERR.na();
    return row.length === 1 ? row[0] : [row.slice()];
  },
  XMATCH: (args, ctx) => {
    const needle = scalarValue(args[0], ctx);
    const lookup = flattenValues([args[1]]);
    const matchMode = num(args, 2, ctx, 0);
    const mode = isError(matchMode) ? 0 : Math.trunc(matchMode);
    const result = LOOKUP_FUNCTIONS.XLOOKUP([needle, lookup, lookup.map((_, i) => [i + 1]), ERR.na(), mode, args[3] ?? 1], ctx);
    return result;
  },
  INDEX: (args, ctx) => {
    const table = to2D(args[0]);
    const rowNum = num(args, 1, ctx, 0);
    const colNum = num(args, 2, ctx, 0);
    if (isError(rowNum)) return rowNum;
    if (isError(colNum)) return colNum;
    const r = Math.trunc(rowNum);
    const c = Math.trunc(colNum);
    const isVector = table.length === 1 || (table[0] && table[0].length === 1);
    if (isVector && c === 0) {
      const flat = flattenValues([args[0]]);
      if (r === 0) return table;
      if (r < 1 || r > flat.length) return ERR.ref();
      return flat[r - 1];
    }
    if (r === 0 && c === 0) return table;
    if (r === 0) {
      if (c < 1 || c > table[0].length) return ERR.ref();
      return table.map((row) => [row[c - 1]]);
    }
    if (c === 0) {
      if (r < 1 || r > table.length) return ERR.ref();
      return [table[r - 1].slice()];
    }
    if (r < 1 || r > table.length || c < 1 || c > table[0].length) return ERR.ref();
    return table[r - 1][c - 1];
  },
  MATCH: (args, ctx) => {
    const needle = scalarValue(args[0], ctx);
    const vector = flattenValues([args[1]]);
    const type = num(args, 2, ctx, 1);
    if (isError(type)) return type;
    const idx = lookupVectorMatch(needle, vector, Math.trunc(type));
    return idx < 0 ? ERR.na() : idx + 1;
  },
  LOOKUP: (args, ctx) => {
    const needle = scalarValue(args[0], ctx);
    const table = to2D(args[1]);
    if (args.length > 2) {
      const vector = flattenValues([args[1]]);
      const results = flattenValues([args[2]]);
      const idx = lookupVectorMatch(needle, vector, 1);
      return idx < 0 ? ERR.na() : results[idx];
    }
    if (table.length >= (table[0] ? table[0].length : 0)) {
      const firstCol = table.map((row) => row[0]);
      const idx = lookupVectorMatch(needle, firstCol, 1);
      return idx < 0 ? ERR.na() : table[idx][table[idx].length - 1];
    }
    const idx = lookupVectorMatch(needle, table[0], 1);
    return idx < 0 ? ERR.na() : table[table.length - 1][idx];
  },
  CHOOSECOLS: (args, ctx) => chooseSlice(args, ctx, 'cols'),
  CHOOSEROWS: (args, ctx) => chooseSlice(args, ctx, 'rows'),
  ROW: (args, ctx) => {
    if (!args.length || args[0] === null || args[0] === undefined) return ctx ? ctx.row : ERR.value();
    if (isRange(args[0])) {
      if (args[0].rows === 1) return args[0].startRow;
      return Array.from({ length: args[0].rows }, (_, i) => [args[0].startRow + i]);
    }
    return ERR.value();
  },
  COLUMN: (args, ctx) => {
    if (!args.length || args[0] === null || args[0] === undefined) return ctx ? ctx.col : ERR.value();
    if (isRange(args[0])) {
      if (args[0].cols === 1) return args[0].startCol;
      return [Array.from({ length: args[0].cols }, (_, i) => args[0].startCol + i)];
    }
    return ERR.value();
  },
  ROWS: (args) => to2D(args[0]).length,
  COLUMNS: (args) => {
    const table = to2D(args[0]);
    return table.length ? table[0].length : 0;
  },
  ADDRESS: (args, ctx) => {
    const row = num(args, 0, ctx);
    const col = num(args, 1, ctx);
    const absNum = num(args, 2, ctx, 1);
    const a1 = args.length > 3 ? toBool(args[3], ctx) : true;
    const sheet = args.length > 4 ? toText(args[4], ctx) : null;
    if (isError(row)) return row;
    if (isError(col)) return col;
    if (row < 1 || col < 1 || !colToLetters(Math.trunc(col))) return ERR.value();
    const mode = Math.trunc(isError(absNum) ? 1 : absNum);
    if (a1 === false) {
      const r = mode === 1 || mode === 2 ? `R${Math.trunc(row)}` : `R[${Math.trunc(row) - (ctx ? ctx.row : 1)}]`;
      const c = mode === 1 || mode === 3 ? `C${Math.trunc(col)}` : `C[${Math.trunc(col) - (ctx ? ctx.col : 1)}]`;
      return (sheet ? sheet + '!' : '') + r + c;
    }
    const absRow = mode === 1 || mode === 2;
    const absCol = mode === 1 || mode === 3;
    const addr = formatAddress(Math.trunc(row), Math.trunc(col), { absRow, absCol });
    return (sheet && !isError(sheet) ? sheet + '!' : '') + addr;
  },
  OFFSET: (args, ctx) => {
    if (!isRange(args[0])) return ERR.value('OFFSET needs a reference');
    const dRow = num(args, 1, ctx);
    const dCol = num(args, 2, ctx);
    const height = num(args, 3, ctx, args[0].rows);
    const width = num(args, 4, ctx, args[0].cols);
    if ([dRow, dCol, height, width].some(isError)) return ERR.value();
    if (!ctx || !ctx.getRange) return ERR.ref();
    const startRow = args[0].startRow + Math.trunc(dRow);
    const startCol = args[0].startCol + Math.trunc(dCol);
    if (startRow < 1 || startCol < 1 || height < 1 || width < 1) return ERR.ref();
    return ctx.getRange(args[0].sheet || ctx.sheet, startRow, startCol,
      startRow + Math.trunc(height) - 1, startCol + Math.trunc(width) - 1);
  },
  INDIRECT: (args, ctx) => {
    const text = toText(args[0], ctx);
    if (isError(text)) return text;
    if (!ctx || !ctx.getRange) return ERR.ref();
    const range = parseRange(text, ctx.sheet);
    if (range) {
      return ctx.getRange(range.sheet || ctx.sheet, range.startRow, range.startCol, range.endRow, range.endCol);
    }
    const addr = parseAddress(text);
    if (addr) return ctx.getCell(addr.sheet || ctx.sheet, addr.row, addr.col);
    return ERR.ref();
  },
  TRANSPOSE: (args) => {
    const table = to2D(args[0]);
    const cols = Math.max(...table.map((r) => r.length), 0);
    const out = [];
    for (let c = 0; c < cols; c++) out.push(table.map((row) => (row[c] === undefined ? null : row[c])));
    return out;
  },
  SORT: (args, ctx) => sortArrayImpl(args, ctx),
  SORTBY: (args, ctx) => sortByImpl(args, ctx),
  UNIQUE: (args, ctx) => uniqueImpl(args, ctx),
  FILTER: (args, ctx) => {
    const table = to2D(args[0]);
    const include = flattenValues([args[1]]);
    const byCol = table.length === 1 || (include.length === (table[0] ? table[0].length : 0)
      && include.length !== table.length);
    let out;
    if (byCol && include.length === table[0].length && table.length > 1) {
      out = table.map((row) => row.filter((_, i) => truthy(include[i])));
    } else {
      out = table.filter((_, i) => truthy(include[i]));
    }
    if (!out.length || (out.length && out[0].length === 0)) {
      return args.length > 2 ? scalarValue(args[2], ctx) : ERR.calc('FILTER returned no rows');
    }
    return out;
  },
  SEQUENCE: (args, ctx) => {
    const rows = num(args, 0, ctx);
    const cols = num(args, 1, ctx, 1);
    const start = num(args, 2, ctx, 1);
    const step = num(args, 3, ctx, 1);
    if ([rows, cols, start, step].some(isError)) return ERR.value();
    if (rows < 1 || cols < 1) return ERR.value();
    const out = [];
    let value = start;
    for (let r = 0; r < Math.trunc(rows); r++) {
      const row = [];
      for (let c = 0; c < Math.trunc(cols); c++) { row.push(value); value += step; }
      out.push(row);
    }
    return out;
  },
  RANDARRAY: (args, ctx) => {
    const rows = num(args, 0, ctx, 1);
    const cols = num(args, 1, ctx, 1);
    const min = num(args, 2, ctx, 0);
    const max = num(args, 3, ctx, 1);
    const whole = scalarValue(args[4]) === true;
    if ([rows, cols, min, max].some(isError)) return ERR.value();
    const out = [];
    for (let r = 0; r < Math.trunc(rows); r++) {
      const row = [];
      for (let c = 0; c < Math.trunc(cols); c++) {
        const v = min + Math.random() * (max - min);
        row.push(whole ? Math.floor(v) : v);
      }
      out.push(row);
    }
    return out;
  },
  TAKE: (args, ctx) => takeDrop(args, ctx, true),
  DROP: (args, ctx) => takeDrop(args, ctx, false),
  HSTACK: (args) => {
    const tables = args.map((a) => to2D(a));
    const rows = Math.max(...tables.map((t) => t.length), 0);
    const out = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (const table of tables) {
        const width = table[0] ? table[0].length : 0;
        for (let c = 0; c < width; c++) row.push(table[r] && table[r][c] !== undefined ? table[r][c] : ERR.na());
      }
      out.push(row);
    }
    return out;
  },
  VSTACK: (args) => {
    const tables = args.map((a) => to2D(a));
    const cols = Math.max(...tables.map((t) => (t[0] ? t[0].length : 0)), 0);
    const out = [];
    for (const table of tables) {
      for (const row of table) {
        const padded = row.slice();
        while (padded.length < cols) padded.push(ERR.na());
        out.push(padded);
      }
    }
    return out;
  },
  TOCOL: (args, ctx) => {
    const values = flattenValues([args[0]]);
    const ignore = num(args, 1, ctx, 0);
    const byCol = scalarValue(args[2]) === true;
    let list = values;
    if (byCol) {
      const table = to2D(args[0]);
      list = [];
      const cols = table[0] ? table[0].length : 0;
      for (let c = 0; c < cols; c++) for (const row of table) list.push(row[c]);
    }
    if (ignore === 1) list = list.filter((v) => v !== null && v !== undefined && v !== '');
    if (ignore === 2) list = list.filter((v) => !isError(v));
    if (ignore === 3) list = list.filter((v) => v !== null && v !== '' && !isError(v));
    return list.map((v) => [v]);
  },
  TOROW: (args, ctx) => {
    const col = LOOKUP_FUNCTIONS.TOCOL(args, ctx);
    return [flattenValues([col])];
  },
  WRAPROWS: (args, ctx) => wrapImpl(args, ctx, true),
  WRAPCOLS: (args, ctx) => wrapImpl(args, ctx, false),
  EXPAND: (args, ctx) => {
    const table = to2D(args[0]);
    const rows = num(args, 1, ctx, table.length);
    const cols = num(args, 2, ctx, table[0] ? table[0].length : 0);
    const pad = args.length > 3 ? scalarValue(args[3], ctx) : ERR.na();
    if (isError(rows) || isError(cols)) return ERR.value();
    const out = [];
    for (let r = 0; r < Math.trunc(rows); r++) {
      const row = [];
      for (let c = 0; c < Math.trunc(cols); c++) {
        row.push(table[r] && table[r][c] !== undefined ? table[r][c] : pad);
      }
      out.push(row);
    }
    return out;
  },
};
function truthy(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  return false;
}
function chooseSlice(args, ctx, axis) {
  const table = to2D(args[0]);
  const indices = args.slice(1).map((a) => num([a], 0, ctx));
  if (indices.some(isError)) return ERR.value();
  if (axis === 'cols') {
    const width = table[0] ? table[0].length : 0;
    const cols = indices.map((i) => (i < 0 ? width + Math.trunc(i) : Math.trunc(i) - 1));
    if (cols.some((c) => c < 0 || c >= width)) return ERR.value();
    return table.map((row) => cols.map((c) => row[c]));
  }
  const rows = indices.map((i) => (i < 0 ? table.length + Math.trunc(i) : Math.trunc(i) - 1));
  if (rows.some((r) => r < 0 || r >= table.length)) return ERR.value();
  return rows.map((r) => table[r].slice());
}
function sortArrayImpl(args, ctx) {
  const table = to2D(args[0]).map((r) => r.slice());
  const sortIndex = num(args, 1, ctx, 1);
  const sortOrder = num(args, 2, ctx, 1);
  const byCol = scalarValue(args[3]) === true;
  const idx = Math.trunc(isError(sortIndex) ? 1 : sortIndex) - 1;
  const order = (isError(sortOrder) ? 1 : sortOrder) < 0 ? -1 : 1;
  if (byCol) {
    const cols = table[0] ? table[0].length : 0;
    const orderIdx = Array.from({ length: cols }, (_, i) => i).sort((a, b) => {
      const c = compareValues(table[idx] ? table[idx][a] : null, table[idx] ? table[idx][b] : null);
      return (isError(c) ? 0 : c) * order;
    });
    return table.map((row) => orderIdx.map((i) => row[i]));
  }
  table.sort((a, b) => {
    const c = compareValues(a[idx], b[idx]);
    return (isError(c) ? 0 : c) * order;
  });
  return table;
}
function sortByImpl(args, ctx) {
  const table = to2D(args[0]).map((r) => r.slice());
  const keys = [];
  for (let i = 1; i < args.length; i += 2) {
    keys.push({
      values: flattenValues([args[i]]),
      order: args.length > i + 1 && scalarValue(args[i + 1]) === -1 ? -1 : 1,
    });
  }
  const indices = table.map((_, i) => i);
  indices.sort((a, b) => {
    for (const key of keys) {
      const c = compareValues(key.values[a], key.values[b]);
      if (!isError(c) && c !== 0) return c * key.order;
    }
    return a - b;
  });
  void ctx;
  return indices.map((i) => table[i]);
}
function uniqueImpl(args, ctx) {
  const table = to2D(args[0]);
  const byCol = scalarValue(args[1]) === true;
  const exactlyOnce = scalarValue(args[2]) === true;
  void ctx;
  const items = byCol
    ? (table[0] || []).map((_, c) => table.map((row) => row[c]))
    : table;
  const seen = new Map();
  for (const item of items) {
    const key = JSON.stringify(item.map((v) => (isError(v) ? v.code : v)));
    if (!seen.has(key)) seen.set(key, { item, count: 0 });
    seen.get(key).count++;
  }
  let result = [...seen.values()];
  if (exactlyOnce) result = result.filter((entry) => entry.count === 1);
  if (!result.length) return ERR.calc('UNIQUE returned no values');
  if (byCol) {
    return table.map((_, r) => result.map((entry) => entry.item[r]));
  }
  return result.map((entry) => entry.item.slice());
}
function takeDrop(args, ctx, take) {
  let table = to2D(args[0]).map((r) => r.slice());
  const rows = num(args, 1, ctx, 0);
  const cols = args.length > 2 ? num(args, 2, ctx, 0) : null;
  if (isError(rows)) return rows;
  const r = Math.trunc(rows);
  if (take) table = r >= 0 ? table.slice(0, r) : table.slice(r);
  else table = r >= 0 ? table.slice(r) : table.slice(0, table.length + r);
  if (cols !== null && !isError(cols) && cols !== 0) {
    const c = Math.trunc(cols);
    table = table.map((row) => {
      if (take) return c >= 0 ? row.slice(0, c) : row.slice(c);
      return c >= 0 ? row.slice(c) : row.slice(0, row.length + c);
    });
  }
  return table.length ? table : ERR.calc('Result is empty');
}
function wrapImpl(args, ctx, byRow) {
  const values = flattenValues([args[0]]);
  const wrapCount = num(args, 1, ctx);
  const pad = args.length > 2 ? scalarValue(args[2], ctx) : ERR.na();
  if (isError(wrapCount) || wrapCount < 1) return ERR.value();
  const n = Math.trunc(wrapCount);
  if (byRow) {
    const out = [];
    for (let i = 0; i < values.length; i += n) {
      const row = values.slice(i, i + n);
      while (row.length < n) row.push(pad);
      out.push(row);
    }
    return out;
  }
  const rowCount = Math.ceil(values.length / n);
  const out = Array.from({ length: rowCount }, () => new Array(n).fill(pad));
  values.forEach((v, i) => {
    const col = Math.floor(i / rowCount);
    const row = i % rowCount;
    out[row][col] = v;
  });
  return out;
}
