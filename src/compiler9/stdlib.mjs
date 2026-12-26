// PawPHP standard library: string / array / math / json / type / date / regex.
import {
  PhpArray, PhpObject, PhpClosure, PhpGenerator, deref, cloneValue,
  isTruthy, toNumber, toInt, toPhpString, formatFloat, phpType,
  typeNameForError, looseEqual, strictEqual, compareLoose, varDump,
  printR, varExport, serializeValue, unserializeValue, phpToJs, jsToPhp,
  isNumericString, normalizeArrayKey, castValue, Ref,
} from "./values.mjs";
function str(interp, v) {
  return toPhpString(v === undefined ? null : v, interp);
}
function arr(v) {
  const value = deref(v);
  return value instanceof PhpArray ? value : null;
}
function needArray(interp, v, fname) {
  const value = arr(v);
  if (!value) {
    throw interp.makeError(
      "TypeError",
      `${fname}(): Argument must be of type array, ${typeNameForError(v)} given`,
    );
  }
  return value;
}
function chars(s) {
  return [...s];
}
function byteLength(s) {
  return new TextEncoder().encode(s).length;
}
export function registerStdlib(interp) {
  const reg = (name, fn, options) => interp.registerNative(name, fn, options);
  reg("strlen", (i, a) => byteLength(str(i, a[0])));
  reg("mb_strlen", (i, a) => chars(str(i, a[0])).length);
  reg("substr", (i, a) => {
    const s = str(i, a[0]);
    const list = chars(s);
    let start = toInt(a[1]);
    if (start < 0) start = Math.max(0, list.length + start);
    if (a[2] === undefined || a[2] === null) return list.slice(start).join("");
    const length = toInt(a[2]);
    if (length < 0) return list.slice(start, list.length + length).join("");
    return list.slice(start, start + length).join("");
  });
  reg("mb_substr", (i, a) => {
    const list = chars(str(i, a[0]));
    let start = toInt(a[1]);
    if (start < 0) start = Math.max(0, list.length + start);
    if (a[2] === undefined || a[2] === null) return list.slice(start).join("");
    const length = toInt(a[2]);
    if (length < 0) return list.slice(start, list.length + length).join("");
    return list.slice(start, start + length).join("");
  });
  reg("strpos", (i, a) => {
    const haystack = str(i, a[0]);
    const needle = str(i, a[1]);
    const offset = a[2] === undefined ? 0 : toInt(a[2]);
    const idx = haystack.indexOf(needle, offset < 0 ? haystack.length + offset : offset);
    return idx < 0 ? false : idx;
  });
  reg("stripos", (i, a) => {
    const haystack = str(i, a[0]).toLowerCase();
    const needle = str(i, a[1]).toLowerCase();
    const offset = a[2] === undefined ? 0 : toInt(a[2]);
    const idx = haystack.indexOf(needle, offset);
    return idx < 0 ? false : idx;
  });
  reg("strrpos", (i, a) => {
    const idx = str(i, a[0]).lastIndexOf(str(i, a[1]));
    return idx < 0 ? false : idx;
  });
  reg("str_contains", (i, a) => str(i, a[0]).includes(str(i, a[1])));
  reg("str_starts_with", (i, a) => str(i, a[0]).startsWith(str(i, a[1])));
  reg("str_ends_with", (i, a) => str(i, a[0]).endsWith(str(i, a[1])));
  reg("strtolower", (i, a) => str(i, a[0]).toLowerCase());
  reg("strtoupper", (i, a) => str(i, a[0]).toUpperCase());
  reg("mb_strtolower", (i, a) => str(i, a[0]).toLowerCase());
  reg("mb_strtoupper", (i, a) => str(i, a[0]).toUpperCase());
  reg("ucfirst", (i, a) => {
    const s = str(i, a[0]);
    return s === "" ? s : s[0].toUpperCase() + s.slice(1);
  });
  reg("lcfirst", (i, a) => {
    const s = str(i, a[0]);
    return s === "" ? s : s[0].toLowerCase() + s.slice(1);
  });
  reg("ucwords", (i, a) => {
    const separators = a[1] !== undefined ? str(i, a[1]) : " \t\r\n\f\v";
    const pattern = new RegExp(`(^|[${escapeRegExp(separators)}])(\\S)`, "g");
    return str(i, a[0]).replace(pattern, (m, sep, ch) => sep + ch.toUpperCase());
  });
  reg("trim", (i, a) => trimChars(str(i, a[0]), a[1] !== undefined ? str(i, a[1]) : null, true, true));
  reg("ltrim", (i, a) => trimChars(str(i, a[0]), a[1] !== undefined ? str(i, a[1]) : null, true, false));
  reg("rtrim", (i, a) => trimChars(str(i, a[0]), a[1] !== undefined ? str(i, a[1]) : null, false, true));
  reg("chop", (i, a) => trimChars(str(i, a[0]), a[1] !== undefined ? str(i, a[1]) : null, false, true));
  reg("str_replace", (i, a, refs) => {
    let subject = a[2];
    const search = a[0];
    const replace = a[1];
    let count = 0;
    const doReplace = (text) => {
      let out = text;
      if (search instanceof PhpArray) {
        const searches = search.values();
        const replaces = replace instanceof PhpArray ? replace.values() : null;
        searches.forEach((needle, idx) => {
          const replacement = replaces
            ? str(i, replaces[idx] === undefined ? "" : replaces[idx])
            : str(i, replace);
          const parts = out.split(str(i, needle));
          count += parts.length - 1;
          out = parts.join(replacement);
        });
        return out;
      }
      const needle = str(i, search);
      if (needle === "") return out;
      const parts = out.split(needle);
      count += parts.length - 1;
      return parts.join(str(i, replace));
    };
    let result;
    if (subject instanceof PhpArray) {
      result = new PhpArray();
      for (const [k, v] of subject.entries()) result.set(k, doReplace(str(i, v)));
    } else {
      result = doReplace(str(i, subject));
    }
    if (refs && refs[3]) refs[3].set(count);
    return result;
  }, { refParams: [3] });
  reg("str_ireplace", (i, a) => {
    const needle = str(i, a[0]);
    const pattern = new RegExp(escapeRegExp(needle), "gi");
    return str(i, a[2]).replace(pattern, str(i, a[1]));
  });
  reg("str_repeat", (i, a) => {
    const times = toInt(a[1]);
    if (times < 0) throw i.makeError("ValueError", "str_repeat(): Argument #2 must be greater than or equal to 0");
    return str(i, a[0]).repeat(times);
  });
  reg("strrev", (i, a) => chars(str(i, a[0])).reverse().join(""));
  reg("explode", (i, a) => {
    const delimiter = str(i, a[0]);
    const text = str(i, a[1]);
    if (delimiter === "") {
      throw i.makeError("ValueError", "explode(): Argument #1 must not be empty");
    }
    let parts;
    if (a[2] !== undefined) {
      const limit = toInt(a[2]);
      if (limit > 0) {
        parts = [];
        let rest = text;
        while (parts.length < limit - 1) {
          const idx = rest.indexOf(delimiter);
          if (idx < 0) break;
          parts.push(rest.slice(0, idx));
          rest = rest.slice(idx + delimiter.length);
        }
        parts.push(rest);
      } else if (limit < 0) {
        parts = text.split(delimiter).slice(0, limit);
      } else {
        parts = [text];
      }
    } else {
      parts = text.split(delimiter);
    }
    return PhpArray.fromList(parts);
  });
  reg("implode", (i, a) => {
    let separator;
    let pieces;
    if (a[0] instanceof PhpArray && a[1] === undefined) {
      separator = "";
      pieces = a[0];
    } else if (a[1] instanceof PhpArray) {
      separator = str(i, a[0]);
      pieces = a[1];
    } else if (a[0] instanceof PhpArray) {
      pieces = a[0];
      separator = str(i, a[1]);
    } else {
      separator = str(i, a[0]);
      pieces = a[1];
    }
    const list = needArray(i, pieces, "implode").values();
    return list.map((v) => str(i, v)).join(separator);
  });
  reg("join", (i, a) => {
    const separator = a[1] instanceof PhpArray ? str(i, a[0]) : "";
    const pieces = a[1] instanceof PhpArray ? a[1] : a[0];
    return needArray(i, pieces, "join").values().map((v) => str(i, v)).join(separator);
  });
  reg("str_split", (i, a) => {
    const list = chars(str(i, a[0]));
    const length = a[1] === undefined ? 1 : Math.max(1, toInt(a[1]));
    const out = new PhpArray();
    for (let idx = 0; idx < list.length; idx += length) {
      out.append(list.slice(idx, idx + length).join(""));
    }
    if (list.length === 0) out.append("");
    return out;
  });
  reg("str_pad", (i, a) => {
    const text = str(i, a[0]);
    const length = toInt(a[1]);
    const pad = a[2] !== undefined ? str(i, a[2]) : " ";
    const type = a[3] !== undefined ? toInt(a[3]) : 1;
    if (text.length >= length || pad === "") return text;
    const needed = length - text.length;
    const makePad = (n) => {
      let out = "";
      while (out.length < n) out += pad;
      return out.slice(0, n);
    };
    if (type === 0) return makePad(needed) + text;
    if (type === 2) {
      const left = Math.floor(needed / 2);
      return makePad(left) + text + makePad(needed - left);
    }
    return text + makePad(needed);
  });
  reg("sprintf", (i, a) => phpSprintf(i, str(i, a[0]), a.slice(1)));
  reg("printf", (i, a) => {
    const out = phpSprintf(i, str(i, a[0]), a.slice(1));
    i.emit(out);
    return byteLength(out);
  });
  reg("vsprintf", (i, a) => {
    const values = needArray(i, a[1], "vsprintf").values();
    return phpSprintf(i, str(i, a[0]), values);
  });
  reg("number_format", (i, a) => {
    const number = toNumber(a[0]);
    const decimals = a[1] === undefined ? 0 : toInt(a[1]);
    const decimalPoint = a[2] !== undefined ? str(i, a[2]) : ".";
    const thousands = a[3] !== undefined ? str(i, a[3]) : ",";
    const fixed = Math.abs(number).toFixed(decimals);
    const [intPart, fracPart] = fixed.split(".");
    let grouped = "";
    for (let idx = 0; idx < intPart.length; idx++) {
      if (idx > 0 && (intPart.length - idx) % 3 === 0) grouped += thousands;
      grouped += intPart[idx];
    }
    let out = (number < 0 ? "-" : "") + grouped;
    if (decimals > 0) out += decimalPoint + (fracPart || "0".repeat(decimals));
    return out;
  });
  reg("htmlspecialchars", (i, a) => escapeHtml(str(i, a[0]), true));
  reg("htmlentities", (i, a) => escapeHtml(str(i, a[0]), true));
  reg("htmlspecialchars_decode", (i, a) => decodeHtml(str(i, a[0])));
  reg("strip_tags", (i, a) => {
    let text = str(i, a[0]);
    text = text.replace(/<!--[\s\S]*?-->/g, "");
    text = text.replace(/<\?[\s\S]*?\?>/g, "");
    const allowed = a[1] !== undefined
      ? (a[1] instanceof PhpArray ? a[1].values().map((v) => str(i, v).toLowerCase()) : parseAllowedTags(str(i, a[1])))
      : [];
    return text.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)[^>]*>/g, (match, tag) => {
      return allowed.includes(tag.toLowerCase()) ? match : "";
    });
  });
  reg("nl2br", (i, a) => str(i, a[0]).replace(/\r\n|\r|\n/g, (m) => `<br />${m}`));
  reg("wordwrap", (i, a) => {
    const width = a[1] === undefined ? 75 : toInt(a[1]);
    const brk = a[2] !== undefined ? str(i, a[2]) : "\n";
    const cut = a[3] !== undefined ? isTruthy(a[3]) : false;
    return wordwrapText(str(i, a[0]), width, brk, cut);
  });
  reg("strcmp", (i, a) => compareByteStrings(str(i, a[0]), str(i, a[1])));
  reg("strcasecmp", (i, a) => compareByteStrings(str(i, a[0]).toLowerCase(), str(i, a[1]).toLowerCase()));
  reg("strncmp", (i, a) => compareByteStrings(str(i, a[0]).slice(0, toInt(a[2])), str(i, a[1]).slice(0, toInt(a[2]))));
  reg("strnatcmp", (i, a) => str(i, a[0]).localeCompare(str(i, a[1]), undefined, { numeric: true }));
  reg("levenshtein", (i, a) => levenshtein(str(i, a[0]), str(i, a[1])));
  reg("soundex", (i, a) => soundex(str(i, a[0])));
  reg("chr", (i, a) => String.fromCharCode(toInt(a[0]) & 0xff));
  reg("ord", (i, a) => {
    const s = str(i, a[0]);
    return s === "" ? 0 : s.charCodeAt(0);
  });
  reg("bin2hex", (i, a) => {
    const bytes = new TextEncoder().encode(str(i, a[0]));
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  });
  reg("hex2bin", (i, a) => {
    const hex = str(i, a[0]);
    if (hex.length % 2 !== 0 || /[^0-9a-fA-F]/.test(hex)) return false;
    const bytes = [];
    for (let idx = 0; idx < hex.length; idx += 2) {
      bytes.push(parseInt(hex.slice(idx, idx + 2), 16));
    }
    return new TextDecoder().decode(new Uint8Array(bytes));
  });
  reg("base64_encode", (i, a) => {
    const bytes = new TextEncoder().encode(str(i, a[0]));
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary);
  });
  reg("base64_decode", (i, a) => {
    try {
      const binary = atob(str(i, a[0]).trim());
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    } catch {
      return false;
    }
  });
  reg("md5", (i, a) => hashHex(str(i, a[0]), "md5"));
  reg("sha1", (i, a) => hashHex(str(i, a[0]), "sha1"));
  reg("crc32", (i, a) => crc32(str(i, a[0])));
  reg("urlencode", (i, a) => encodeURIComponent(str(i, a[0])).replace(/%20/g, "+"));
  reg("urldecode", (i, a) => safeDecode(str(i, a[0]).replace(/\+/g, " ")));
  reg("rawurlencode", (i, a) => encodeURIComponent(str(i, a[0])));
  reg("rawurldecode", (i, a) => safeDecode(str(i, a[0])));
  reg("addslashes", (i, a) => str(i, a[0]).replace(/['"\\\0]/g, (c) => "\\" + (c === "\0" ? "0" : c)));
  reg("stripslashes", (i, a) => str(i, a[0]).replace(/\\(.)/g, "$1"));
  reg("str_word_count", (i, a) => {
    const words = str(i, a[0]).match(/[A-Za-z']+/g) || [];
    const format = a[1] === undefined ? 0 : toInt(a[1]);
    if (format === 1) return PhpArray.fromList(words);
    if (format === 2) {
      const out = new PhpArray();
      const text = str(i, a[0]);
      let searchFrom = 0;
      for (const word of words) {
        const idx = text.indexOf(word, searchFrom);
        out.set(idx, word);
        searchFrom = idx + word.length;
      }
      return out;
    }
    return words.length;
  });
  reg("substr_count", (i, a) => {
    const needle = str(i, a[1]);
    if (needle === "") return 0;
    let text = str(i, a[0]);
    if (a[2] !== undefined) text = text.slice(toInt(a[2]));
    if (a[3] !== undefined) text = text.slice(0, toInt(a[3]));
    return text.split(needle).length - 1;
  });
  reg("strtr", (i, a) => {
    const text = str(i, a[0]);
    if (a[1] instanceof PhpArray) {
      const pairs = a[1].entries()
        .map(([k, v]) => [String(k), str(i, v)])
        .sort((x, y) => y[0].length - x[0].length);
      let out = "";
      let idx = 0;
      while (idx < text.length) {
        let matched = false;
        for (const [from, to] of pairs) {
          if (from !== "" && text.startsWith(from, idx)) {
            out += to;
            idx += from.length;
            matched = true;
            break;
          }
        }
        if (!matched) {
          out += text[idx];
          idx += 1;
        }
      }
      return out;
    }
    const from = str(i, a[1]);
    const to = str(i, a[2]);
    let out = "";
    for (const ch of text) {
      const idx = from.indexOf(ch);
      out += idx >= 0 && idx < to.length ? to[idx] : ch;
    }
    return out;
  });
  reg("str_shuffle", (i, a) => {
    const list = chars(str(i, a[0]));
    for (let idx = list.length - 1; idx > 0; idx--) {
      const j = i.randomInt(0, idx);
      [list[idx], list[j]] = [list[j], list[idx]];
    }
    return list.join("");
  });
  reg("parse_str", (i, a, refs) => {
    const parsed = parseQueryString(str(i, a[0]));
    if (refs && refs[1]) refs[1].set(parsed);
    return null;
  }, { refParams: [1] });
  reg("http_build_query", (i, a) => {
    const data = needArray(i, a[0], "http_build_query");
    const prefix = a[1] !== undefined && a[1] !== null ? str(i, a[1]) : "";
    const separator = a[2] !== undefined && a[2] !== null ? str(i, a[2]) : "&";
    const parts = [];
    const walk = (key, value) => {
      if (value instanceof PhpArray) {
        for (const [k, v] of value.entries()) walk(`${key}[${k}]`, v);
        return;
      }
      if (value === null || value === undefined) return;
      const encodedValue = isTruthy(value) === value
        ? (value ? "1" : "0") : str(i, value);
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(encodedValue)}`);
    };
    for (const [k, v] of data.entries()) {
      const key = typeof k === "number" && prefix ? `${prefix}${k}` : String(k);
      walk(key, v);
    }
    return parts.join(separator);
  });
  reg("count", (i, a) => {
    const value = deref(a[0]);
    const mode = a[1] === undefined ? 0 : toInt(a[1]);
    if (value instanceof PhpArray) {
      if (mode === 1) return countRecursive(value);
      return value.count();
    }
    if (value instanceof PhpObject) {
      const def = i.classes.get(value.className.toLowerCase());
      if (def && def.findMethod(i, "count")) {
        return i.drive(i.callMethod(value, "count", [], i.globalEnv));
      }
    }
    throw i.makeError("TypeError", `count(): Argument #1 must be of type Countable|array, ${typeNameForError(value)} given`);
  });
  reg("sizeof", (i, a) => {
    const value = deref(a[0]);
    if (value instanceof PhpArray) return value.count();
    throw i.makeError("TypeError", "sizeof(): Argument #1 must be of type Countable|array");
  });
  reg("array_push", (i, a, refs) => {
    const target = needArray(i, a[0], "array_push");
    for (let idx = 1; idx < a.length; idx++) target.append(cloneValue(a[idx]));
    if (refs && refs[0]) refs[0].set(target);
    return target.count();
  }, { refParams: [0] });
  reg("array_pop", (i, a, refs) => {
    const target = needArray(i, a[0], "array_pop");
    const key = target.lastKey();
    if (key === null) return null;
    const value = target.get(key);
    target.delete(key);
    if (refs && refs[0]) refs[0].set(target);
    return value;
  }, { refParams: [0] });
  reg("array_shift", (i, a, refs) => {
    const target = needArray(i, a[0], "array_shift");
    const entries = target.entries();
    if (entries.length === 0) return null;
    const firstValue = entries[0][1];
    target.clear();
    for (const [k, v] of entries.slice(1)) {
      if (typeof k === "number") target.append(v);
      else target.set(k, v);
    }
    if (refs && refs[0]) refs[0].set(target);
    return firstValue;
  }, { refParams: [0] });
  reg("array_unshift", (i, a, refs) => {
    const target = needArray(i, a[0], "array_unshift");
    const entries = target.entries();
    target.clear();
    for (let idx = 1; idx < a.length; idx++) target.append(cloneValue(a[idx]));
    for (const [k, v] of entries) {
      if (typeof k === "number") target.append(v);
      else target.set(k, v);
    }
    if (refs && refs[0]) refs[0].set(target);
    return target.count();
  }, { refParams: [0] });
  reg("array_merge", (i, a) => {
    const out = new PhpArray();
    for (const arg of a) {
      const source = needArray(i, arg, "array_merge");
      for (const [k, v] of source.entries()) {
        if (typeof k === "number") out.append(cloneValue(v));
        else out.set(k, cloneValue(v));
      }
    }
    return out;
  });
  reg("array_merge_recursive", (i, a) => {
    const out = new PhpArray();
    const mergeInto = (target, source) => {
      for (const [k, v] of source.entries()) {
        if (typeof k === "number") {
          target.append(cloneValue(v));
        } else if (target.has(k)) {
          const existing = target.get(k);
          if (existing instanceof PhpArray && v instanceof PhpArray) {
            mergeInto(existing, v);
            target.set(k, existing);
          } else if (existing instanceof PhpArray) {
            existing.append(cloneValue(v));
            target.set(k, existing);
          } else {
            const combined = new PhpArray();
            combined.append(existing);
            if (v instanceof PhpArray) {
              for (const item of v.values()) combined.append(cloneValue(item));
            } else {
              combined.append(cloneValue(v));
            }
            target.set(k, combined);
          }
        } else {
          target.set(k, cloneValue(v));
        }
      }
    };
    for (const arg of a) mergeInto(out, needArray(i, arg, "array_merge_recursive"));
    return out;
  });
  reg("array_combine", (i, a) => {
    const keys = needArray(i, a[0], "array_combine").values();
    const values = needArray(i, a[1], "array_combine").values();
    if (keys.length !== values.length) {
      throw i.makeError("ValueError", "array_combine(): Argument #1 and #2 must have same number of elements");
    }
    const out = new PhpArray();
    keys.forEach((k, idx) => out.set(k, cloneValue(values[idx])));
    return out;
  });
  reg("array_keys", (i, a) => {
    const source = needArray(i, a[0], "array_keys");
    const out = new PhpArray();
    const strict = a[2] !== undefined ? isTruthy(a[2]) : false;
    for (const [k, v] of source.entries()) {
      if (a[1] !== undefined) {
        const matches = strict ? strictEqual(v, a[1]) : looseEqual(v, a[1]);
        if (!matches) continue;
      }
      out.append(k);
    }
    return out;
  });
  reg("array_values", (i, a) => {
    const source = needArray(i, a[0], "array_values");
    return PhpArray.fromList(source.values().map(cloneValue));
  });
  reg("array_flip", (i, a) => {
    const source = needArray(i, a[0], "array_flip");
    const out = new PhpArray();
    for (const [k, v] of source.entries()) {
      if (typeof v === "number" || typeof v === "string") out.set(v, k);
    }
    return out;
  });
  reg("array_reverse", (i, a) => {
    const source = needArray(i, a[0], "array_reverse");
    const preserve = a[1] !== undefined ? isTruthy(a[1]) : false;
    const out = new PhpArray();
    for (const [k, v] of source.entries().reverse()) {
      if (preserve || typeof k === "string") out.set(k, cloneValue(v));
      else out.append(cloneValue(v));
    }
    return out;
  });
  reg("array_slice", (i, a) => {
    const source = needArray(i, a[0], "array_slice");
    const entries = source.entries();
    let offset = toInt(a[1]);
    if (offset < 0) offset = Math.max(0, entries.length + offset);
    let end = entries.length;
    if (a[2] !== undefined && a[2] !== null) {
      const length = toInt(a[2]);
      end = length < 0 ? entries.length + length : offset + length;
    }
    const preserve = a[3] !== undefined ? isTruthy(a[3]) : false;
    const out = new PhpArray();
    for (const [k, v] of entries.slice(offset, end)) {
      if (preserve || typeof k === "string") out.set(k, cloneValue(v));
      else out.append(cloneValue(v));
    }
    return out;
  });
  reg("array_splice", (i, a, refs) => {
    const target = needArray(i, a[0], "array_splice");
    const entries = target.entries();
    let offset = toInt(a[1]);
    if (offset < 0) offset = Math.max(0, entries.length + offset);
    let deleteCount = entries.length - offset;
    if (a[2] !== undefined && a[2] !== null) {
      const length = toInt(a[2]);
      deleteCount = length < 0 ? Math.max(0, entries.length + length - offset) : length;
    }
    const removed = entries.slice(offset, offset + deleteCount);
    const replacement = a[3] instanceof PhpArray
      ? a[3].values()
      : (a[3] === undefined ? [] : [a[3]]);
    const remaining = [
      ...entries.slice(0, offset),
      ...replacement.map((v) => [null, v]),
      ...entries.slice(offset + deleteCount),
    ];
    target.clear();
    for (const [k, v] of remaining) {
      if (k === null || typeof k === "number") target.append(cloneValue(v));
      else target.set(k, cloneValue(v));
    }
    if (refs && refs[0]) refs[0].set(target);
    const out = new PhpArray();
    for (const [k, v] of removed) {
      if (typeof k === "string") out.set(k, v);
      else out.append(v);
    }
    return out;
  }, { refParams: [0] });
  reg("array_fill", (i, a) => {
    const start = toInt(a[0]);
    const count = toInt(a[1]);
    const out = new PhpArray();
    for (let idx = 0; idx < count; idx++) out.set(start + idx, cloneValue(a[2]));
    return out;
  });
  reg("array_fill_keys", (i, a) => {
    const keys = needArray(i, a[0], "array_fill_keys").values();
    const out = new PhpArray();
    for (const k of keys) out.set(k, cloneValue(a[1]));
    return out;
  });
  reg("array_pad", (i, a) => {
    const source = needArray(i, a[0], "array_pad").clone();
    const size = toInt(a[1]);
    if (Math.abs(size) <= source.count()) return source;
    const out = new PhpArray();
    if (size < 0) {
      const padCount = -size - source.count();
      for (let idx = 0; idx < padCount; idx++) out.append(cloneValue(a[2]));
      for (const v of source.values()) out.append(v);
      return out;
    }
    for (const [k, v] of source.entries()) {
      if (typeof k === "number") out.append(v);
      else out.set(k, v);
    }
    while (out.count() < size) out.append(cloneValue(a[2]));
    return out;
  });
  reg("array_chunk", (i, a) => {
    const source = needArray(i, a[0], "array_chunk");
    const size = Math.max(1, toInt(a[1]));
    const preserve = a[2] !== undefined ? isTruthy(a[2]) : false;
    const entries = source.entries();
    const out = new PhpArray();
    for (let idx = 0; idx < entries.length; idx += size) {
      const chunk = new PhpArray();
      for (const [k, v] of entries.slice(idx, idx + size)) {
        if (preserve || typeof k === "string") chunk.set(k, cloneValue(v));
        else chunk.append(cloneValue(v));
      }
      out.append(chunk);
    }
    return out;
  });
  reg("array_column", (i, a) => {
    const source = needArray(i, a[0], "array_column");
    const columnKey = a[1];
    const indexKey = a[2];
    const out = new PhpArray();
    for (const row of source.values()) {
      let value;
      let index = null;
      if (row instanceof PhpArray) {
        value = columnKey === null || columnKey === undefined ? row.clone() : row.get(columnKey);
        if (indexKey !== undefined && indexKey !== null) index = row.get(indexKey);
      } else if (row instanceof PhpObject) {
        value = columnKey === null || columnKey === undefined
          ? row : row.getProp(String(columnKey));
        if (indexKey !== undefined && indexKey !== null) index = row.getProp(String(indexKey));
      } else {
        continue;
      }
      if (index === null || index === undefined) out.append(cloneValue(value));
      else out.set(index, cloneValue(value));
    }
    return out;
  });
  reg("array_sum", (i, a) => {
    const source = needArray(i, a[0], "array_sum");
    let sum = 0;
    for (const v of source.values()) sum += toNumber(v);
    return sum;
  });
  reg("array_product", (i, a) => {
    const source = needArray(i, a[0], "array_product");
    let product = 1;
    for (const v of source.values()) product *= toNumber(v);
    return product;
  });
  reg("array_unique", (i, a) => {
    const source = needArray(i, a[0], "array_unique");
    const out = new PhpArray();
    const seen = [];
    for (const [k, v] of source.entries()) {
      const marker = `${phpType(v)}:${str(i, v instanceof PhpArray ? "array" : v)}`;
      if (seen.includes(marker)) continue;
      seen.push(marker);
      out.set(k, cloneValue(v));
    }
    return out;
  });
  reg("array_diff", (i, a) => {
    const source = needArray(i, a[0], "array_diff");
    const others = a.slice(1).map((x) => needArray(i, x, "array_diff").values());
    const out = new PhpArray();
    for (const [k, v] of source.entries()) {
      const found = others.some((list) => list.some((o) => str(i, o) === str(i, v)));
      if (!found) out.set(k, cloneValue(v));
    }
    return out;
  });
  reg("array_intersect", (i, a) => {
    const source = needArray(i, a[0], "array_intersect");
    const others = a.slice(1).map((x) => needArray(i, x, "array_intersect").values());
    const out = new PhpArray();
    for (const [k, v] of source.entries()) {
      const found = others.every((list) => list.some((o) => str(i, o) === str(i, v)));
      if (found) out.set(k, cloneValue(v));
    }
    return out;
  });
  reg("array_diff_key", (i, a) => {
    const source = needArray(i, a[0], "array_diff_key");
    const others = a.slice(1).map((x) => needArray(i, x, "array_diff_key"));
    const out = new PhpArray();
    for (const [k, v] of source.entries()) {
      if (!others.some((o) => o.has(k))) out.set(k, cloneValue(v));
    }
    return out;
  });
  reg("array_intersect_key", (i, a) => {
    const source = needArray(i, a[0], "array_intersect_key");
    const others = a.slice(1).map((x) => needArray(i, x, "array_intersect_key"));
    const out = new PhpArray();
    for (const [k, v] of source.entries()) {
      if (others.every((o) => o.has(k))) out.set(k, cloneValue(v));
    }
    return out;
  });
  reg("in_array", (i, a) => {
    const source = needArray(i, a[1], "in_array");
    const strict = a[2] !== undefined ? isTruthy(a[2]) : false;
    return source.values().some((v) => strict ? strictEqual(v, a[0]) : looseEqual(v, a[0]));
  });
  reg("array_search", (i, a) => {
    const source = needArray(i, a[1], "array_search");
    const strict = a[2] !== undefined ? isTruthy(a[2]) : false;
    for (const [k, v] of source.entries()) {
      if (strict ? strictEqual(v, a[0]) : looseEqual(v, a[0])) return k;
    }
    return false;
  });
  reg("array_key_exists", (i, a) => {
    const source = a[1];
    if (source instanceof PhpArray) return source.has(a[0]);
    if (source instanceof PhpObject) return source.hasProp(String(a[0]));
    return false;
  });
  reg("key_exists", (i, a) => {
    const source = a[1];
    if (source instanceof PhpArray) return source.has(a[0]);
    return false;
  });
  reg("array_is_list", (i, a) => needArray(i, a[0], "array_is_list").isList());
  reg("range", (i, a) => {
    const out = new PhpArray();
    const step = a[2] === undefined ? 1 : Math.abs(toNumber(a[2])) || 1;
    if (typeof a[0] === "string" && typeof a[1] === "string" &&
      a[0].length === 1 && a[1].length === 1 && !isNumericString(a[0])) {
      const start = a[0].charCodeAt(0);
      const end = a[1].charCodeAt(0);
      if (start <= end) {
        for (let c = start; c <= end; c += step) out.append(String.fromCharCode(c));
      } else {
        for (let c = start; c >= end; c -= step) out.append(String.fromCharCode(c));
      }
      return out;
    }
    const start = toNumber(a[0]);
    const end = toNumber(a[1]);
    if (start <= end) {
      for (let v = start; v <= end + 1e-9; v += step) out.append(roundRange(v));
    } else {
      for (let v = start; v >= end - 1e-9; v -= step) out.append(roundRange(v));
    }
    return out;
  });
  const sortImpl = (preserveKeys, descending, byKey, flags) => (i, a, refs) => {
    const target = needArray(i, a[0], "sort");
    const compare = makeSortCompare(flags);
    if (byKey) {
      target.sortKeys((x, y) => {
        const c = compare(x, y);
        return descending ? -c : c;
      });
    } else {
      target.sortBy((x, y) => {
        const c = compare(x, y);
        return descending ? -c : c;
      }, preserveKeys);
    }
    if (refs && refs[0]) refs[0].set(target);
    return true;
  };
  reg("sort", (i, a, refs) => sortImpl(false, false, false, a[1])(i, a, refs), { refParams: [0] });
  reg("rsort", (i, a, refs) => sortImpl(false, true, false, a[1])(i, a, refs), { refParams: [0] });
  reg("asort", (i, a, refs) => sortImpl(true, false, false, a[1])(i, a, refs), { refParams: [0] });
  reg("arsort", (i, a, refs) => sortImpl(true, true, false, a[1])(i, a, refs), { refParams: [0] });
  reg("ksort", (i, a, refs) => sortImpl(true, false, true, a[1])(i, a, refs), { refParams: [0] });
  reg("krsort", (i, a, refs) => sortImpl(true, true, true, a[1])(i, a, refs), { refParams: [0] });
  reg("natsort", (i, a, refs) => {
    const target = needArray(i, a[0], "natsort");
    target.sortBy((x, y) => str(i, x).localeCompare(str(i, y), undefined, { numeric: true }), true);
    if (refs && refs[0]) refs[0].set(target);
    return true;
  }, { refParams: [0] });
  reg("shuffle", (i, a, refs) => {
    const target = needArray(i, a[0], "shuffle");
    const values = target.values();
    for (let idx = values.length - 1; idx > 0; idx--) {
      const j = i.randomInt(0, idx);
      [values[idx], values[j]] = [values[j], values[idx]];
    }
    target.clear();
    for (const v of values) target.append(v);
    if (refs && refs[0]) refs[0].set(target);
    return true;
  }, { refParams: [0] });
  reg("array_map", function* (i, a, refs, env) {
    const callback = a[0];
    const arrays = a.slice(1).map((x) => needArray(i, x, "array_map"));
    const out = new PhpArray();
    if (arrays.length === 1) {
      for (const [k, v] of arrays[0].entries()) {
        let mapped;
        if (callback === null || callback === undefined) {
          mapped = cloneValue(v);
        } else {
          mapped = yield* i.callCallable(
            callback,
            { values: [cloneValue(v)], refs: [null], named: new Map() },
            env,
          );
        }
        out.set(k, cloneValue(mapped));
      }
      return out;
    }
    const maxLength = Math.max(...arrays.map((x) => x.count()));
    for (let idx = 0; idx < maxLength; idx++) {
      const values = arrays.map((x) => {
        const vals = x.values();
        return idx < vals.length ? cloneValue(vals[idx]) : null;
      });
      let mapped;
      if (callback === null || callback === undefined) {
        mapped = PhpArray.fromList(values);
      } else {
        mapped = yield* i.callCallable(
          callback,
          { values, refs: values.map(() => null), named: new Map() },
          env,
        );
      }
      out.append(cloneValue(mapped));
    }
    void refs;
    return out;
  });
  reg("array_filter", function* (i, a, refs, env) {
    const source = needArray(i, a[0], "array_filter");
    const callback = a[1];
    const mode = a[2] === undefined ? 0 : toInt(a[2]);
    const out = new PhpArray();
    for (const [k, v] of source.entries()) {
      let keep;
      if (callback === undefined || callback === null) {
        keep = isTruthy(v);
      } else {
        let callArgs;
        if (mode === 2) callArgs = [k];
        else if (mode === 1) callArgs = [cloneValue(v), k];
        else callArgs = [cloneValue(v)];
        const result = yield* i.callCallable(
          callback,
          { values: callArgs, refs: callArgs.map(() => null), named: new Map() },
          env,
        );
        keep = isTruthy(result);
      }
      if (keep) out.set(k, cloneValue(v));
    }
    void refs;
    return out;
  });
  reg("array_reduce", function* (i, a, refs, env) {
    const source = needArray(i, a[0], "array_reduce");
    let carry = a[2] === undefined ? null : cloneValue(a[2]);
    for (const v of source.values()) {
      carry = yield* i.callCallable(
        a[1],
        { values: [carry, cloneValue(v)], refs: [null, null], named: new Map() },
        env,
      );
    }
    void refs;
    return carry;
  });
  reg("array_walk", function* (i, a, refs, env) {
    const target = needArray(i, a[0], "array_walk");
    for (const [k, v] of target.entries()) {
      const refLike = new Ref(cloneValue(v));
      refLike.set = (next) => {
        refLike.value = next;
        target.set(k, next);
        return next;
      };
      yield* i.callCallable(
        a[1],
        {
          values: [cloneValue(v), k, a[2] === undefined ? null : a[2]],
          refs: [refLike, null, null],
          named: new Map(),
        },
        env,
      );
    }
    if (refs && refs[0]) refs[0].set(target);
    return true;
  }, { refParams: [0] });
  const userSort = (preserveKeys, byKey) => function* (i, a, refs, env) {
    const target = needArray(i, a[0], "usort");
    const entries = target.entries();
    const compareSync = (x, y) => {
      const gen = i.callCallable(
        a[1],
        { values: [cloneValue(x), cloneValue(y)], refs: [null, null], named: new Map() },
        env,
      );
      return toInt(i.drive(gen));
    };
    entries.sort((e1, e2) => {
      if (byKey) return compareSync(e1[0], e2[0]);
      return compareSync(e1[1], e2[1]);
    });
    target.clear();
    for (const [k, v] of entries) {
      if (preserveKeys || byKey) target.set(k, v);
      else target.append(v);
    }
    if (refs && refs[0]) refs[0].set(target);
    return true;
  };
  reg("usort", userSort(false, false), { refParams: [0] });
  reg("uasort", userSort(true, false), { refParams: [0] });
  reg("uksort", userSort(true, true), { refParams: [0] });
  reg("compact", (i, a, refs, env) => {
    const out = new PhpArray();
    const collect = (item) => {
      if (item instanceof PhpArray) {
        for (const v of item.values()) collect(v);
        return;
      }
      const name = str(i, item);
      const value = env.getVar(name);
      if (value === undefined) {
        i.warn(`compact(): Undefined variable $${name}`);
        return;
      }
      out.set(name, cloneValue(value));
    };
    for (const arg of a) collect(arg);
    void refs;
    return out;
  });
  reg("extract", (i, a, refs, env) => {
    const source = needArray(i, a[0], "extract");
    const flags = a[1] === undefined ? 0 : toInt(a[1]);
    let count = 0;
    for (const [k, v] of source.entries()) {
      if (typeof k !== "string") continue;
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue;
      if (flags === 1 && env.hasVar(k)) continue;
      env.setVar(k, cloneValue(v));
      count += 1;
    }
    void refs;
    return count;
  });
  reg("abs", (i, a) => Math.abs(toNumber(a[0])));
  reg("ceil", (i, a) => Math.ceil(toNumber(a[0])));
  reg("floor", (i, a) => Math.floor(toNumber(a[0])));
  reg("round", (i, a) => {
    const precision = a[1] === undefined ? 0 : toInt(a[1]);
    const factor = Math.pow(10, precision);
    const value = toNumber(a[0]) * factor;
    const rounded = value >= 0 ? Math.floor(value + 0.5) : Math.ceil(value - 0.5);
    return rounded / factor;
  });
  reg("sqrt", (i, a) => Math.sqrt(toNumber(a[0])));
  reg("pow", (i, a) => Math.pow(toNumber(a[0]), toNumber(a[1])));
  reg("exp", (i, a) => Math.exp(toNumber(a[0])));
  reg("log", (i, a) => {
    if (a[1] !== undefined) return Math.log(toNumber(a[0])) / Math.log(toNumber(a[1]));
    return Math.log(toNumber(a[0]));
  });
  reg("log10", (i, a) => Math.log10(toNumber(a[0])));
  reg("sin", (i, a) => Math.sin(toNumber(a[0])));
  reg("cos", (i, a) => Math.cos(toNumber(a[0])));
  reg("tan", (i, a) => Math.tan(toNumber(a[0])));
  reg("asin", (i, a) => Math.asin(toNumber(a[0])));
  reg("acos", (i, a) => Math.acos(toNumber(a[0])));
  reg("atan", (i, a) => Math.atan(toNumber(a[0])));
  reg("atan2", (i, a) => Math.atan2(toNumber(a[0]), toNumber(a[1])));
  reg("pi", () => Math.PI);
  reg("min", (i, a) => minMax(i, a, true));
  reg("max", (i, a) => minMax(i, a, false));
  reg("fmod", (i, a) => toNumber(a[0]) % toNumber(a[1]));
  reg("intdiv", (i, a) => {
    const divisor = toInt(a[1]);
    if (divisor === 0) throw i.makeError("DivisionByZeroError", "Division by zero");
    return Math.trunc(toInt(a[0]) / divisor);
  });
  reg("hypot", (i, a) => Math.hypot(toNumber(a[0]), toNumber(a[1])));
  reg("deg2rad", (i, a) => toNumber(a[0]) * Math.PI / 180);
  reg("rad2deg", (i, a) => toNumber(a[0]) * 180 / Math.PI);
  reg("is_nan", (i, a) => Number.isNaN(toNumber(a[0])));
  reg("is_finite", (i, a) => Number.isFinite(toNumber(a[0])));
  reg("is_infinite", (i, a) => !Number.isFinite(toNumber(a[0])) && !Number.isNaN(toNumber(a[0])));
  reg("rand", (i, a) => {
    if (a.length === 0) return i.randomInt(0, 2147483647);
    return i.randomInt(toInt(a[0]), toInt(a[1]));
  });
  reg("mt_rand", (i, a) => {
    if (a.length === 0) return i.randomInt(0, 2147483647);
    return i.randomInt(toInt(a[0]), toInt(a[1]));
  });
  reg("srand", (i, a) => {
    i.seedState = (a[0] === undefined ? Date.now() : toInt(a[0])) >>> 0 || 1;
    return null;
  });
  reg("mt_srand", (i, a) => {
    i.seedState = (a[0] === undefined ? Date.now() : toInt(a[0])) >>> 0 || 1;
    return null;
  });
  reg("random_int", (i, a) => i.randomInt(toInt(a[0]), toInt(a[1])));
  reg("getrandmax", () => 2147483647);
  reg("mt_getrandmax", () => 2147483647);
  reg("intval", (i, a) => {
    const base = a[1] === undefined ? 10 : toInt(a[1]);
    if (typeof a[0] === "string" && base !== 10 && base !== 0) {
      const parsed = parseInt(a[0].trim(), base);
      return Number.isNaN(parsed) ? 0 : parsed;
    }
    return toInt(a[0]);
  });
  reg("floatval", (i, a) => toNumber(a[0]));
  reg("doubleval", (i, a) => toNumber(a[0]));
  reg("strval", (i, a) => str(i, a[0]));
  reg("boolval", (i, a) => isTruthy(a[0]));
  reg("is_int", (i, a) => typeof deref(a[0]) === "number" && Number.isInteger(deref(a[0])));
  reg("is_integer", (i, a) => typeof deref(a[0]) === "number" && Number.isInteger(deref(a[0])));
  reg("is_float", (i, a) => typeof deref(a[0]) === "number" && !Number.isInteger(deref(a[0])));
  reg("is_double", (i, a) => typeof deref(a[0]) === "number" && !Number.isInteger(deref(a[0])));
  reg("is_string", (i, a) => typeof deref(a[0]) === "string");
  reg("is_bool", (i, a) => typeof deref(a[0]) === "boolean");
  reg("is_array", (i, a) => deref(a[0]) instanceof PhpArray);
  reg("is_object", (i, a) => {
    const v = deref(a[0]);
    return v instanceof PhpObject || v instanceof PhpClosure || v instanceof PhpGenerator;
  });
  reg("is_null", (i, a) => deref(a[0]) === null || deref(a[0]) === undefined);
  reg("is_numeric", (i, a) => {
    const v = deref(a[0]);
    if (typeof v === "number") return true;
    if (typeof v === "string") return isNumericString(v);
    return false;
  });
  reg("is_callable", (i, a, refs) => {
    const v = deref(a[0]);
    let result = false;
    if (v instanceof PhpClosure) result = true;
    else if (typeof v === "string") {
      const key = v.replace(/^\\/, "").toLowerCase();
      result = i.functions.has(key) || i.nativeFunctions.has(key) || v.includes("::");
    } else if (v instanceof PhpArray) result = v.count() >= 2;
    else if (v instanceof PhpObject) {
      const def = i.classes.get(v.className.toLowerCase());
      result = Boolean(def && def.findMethod(i, "__invoke"));
    }
    if (refs && refs[2]) refs[2].set(result ? str(i, v instanceof PhpClosure ? "Closure" : v) : "");
    return result;
  }, { refParams: [2] });
  reg("is_iterable", (i, a) => {
    const v = deref(a[0]);
    if (v instanceof PhpArray || v instanceof PhpGenerator) return true;
    if (v instanceof PhpObject) {
      const def = i.classes.get(v.className.toLowerCase());
      return Boolean(def && def.isSubclassOf(i, "Traversable"));
    }
    return false;
  });
  reg("gettype", (i, a) => phpType(a[0]));
  reg("settype", (i, a, refs) => {
    const type = str(i, a[1]);
    const converted = castValue(a[0], type, i);
    if (refs && refs[0]) refs[0].set(converted);
    return true;
  }, { refParams: [0] });
  reg("get_class", (i, a, refs, env) => {
    const v = deref(a[0]);
    if (v instanceof PhpObject) return v.className;
    if (v instanceof PhpClosure) return "Closure";
    if (v instanceof PhpGenerator) return "Generator";
    if (a[0] === undefined && env.classScope) return env.classScope;
    return false;
  });
  reg("get_parent_class", (i, a, refs, env) => {
    let className = null;
    const v = deref(a[0]);
    if (v instanceof PhpObject) className = v.className;
    else if (typeof v === "string") className = v;
    else if (env.classScope) className = env.classScope;
    if (!className) return false;
    const def = i.classes.get(className.toLowerCase());
    return def && def.parent ? def.parent : false;
  });
  reg("is_a", (i, a) => {
    const target = str(i, a[1]);
    const v = deref(a[0]);
    let className = null;
    if (v instanceof PhpObject) className = v.className;
    else if (typeof v === "string" && isTruthy(a[2])) className = v;
    if (!className) return false;
    const def = i.classes.get(className.toLowerCase());
    if (!def) return className.toLowerCase() === target.toLowerCase();
    return def.isSubclassOf(i, target);
  });
  reg("is_subclass_of", (i, a) => {
    const target = str(i, a[1]);
    const v = deref(a[0]);
    const className = v instanceof PhpObject ? v.className : str(i, v);
    const def = i.classes.get(className.toLowerCase());
    if (!def) return false;
    return def.isSubclassOf(i, target) &&
      className.toLowerCase() !== target.toLowerCase();
  });
  reg("class_exists", (i, a) => {
    const def = i.classes.get(str(i, a[0]).replace(/^\\/, "").toLowerCase());
    return Boolean(def && !def.isInterface && !def.isTrait);
  });
  reg("interface_exists", (i, a) => {
    const def = i.classes.get(str(i, a[0]).replace(/^\\/, "").toLowerCase());
    return Boolean(def && def.isInterface);
  });
  reg("trait_exists", (i, a) => {
    const def = i.classes.get(str(i, a[0]).replace(/^\\/, "").toLowerCase());
    return Boolean(def && def.isTrait);
  });
  reg("function_exists", (i, a) => {
    const key = str(i, a[0]).replace(/^\\/, "").toLowerCase();
    return i.functions.has(key) || i.nativeFunctions.has(key);
  });
  reg("method_exists", (i, a) => {
    const v = deref(a[0]);
    const className = v instanceof PhpObject ? v.className : str(i, v);
    const def = i.classes.get(className.toLowerCase());
    return Boolean(def && def.findMethod(i, str(i, a[1])));
  });
  reg("property_exists", (i, a) => {
    const v = deref(a[0]);
    const prop = str(i, a[1]);
    if (v instanceof PhpObject && v.hasProp(prop)) return true;
    const className = v instanceof PhpObject ? v.className : str(i, v);
    const def = i.classes.get(className.toLowerCase());
    return Boolean(def && def.findProperty(i, prop));
  });
  reg("defined", (i, a) => {
    const name = str(i, a[0]);
    if (i.constants.has(name)) return true;
    for (const key of i.constants.keys()) {
      if (key.toLowerCase() === name.toLowerCase()) return true;
    }
    return false;
  });
  reg("define", (i, a) => {
    const name = str(i, a[0]);
    if (i.constants.has(name)) {
      i.warn(`Constant ${name} already defined`);
      return false;
    }
    i.constants.set(name, cloneValue(a[1]));
    return true;
  });
  reg("constant", (i, a) => {
    const name = str(i, a[0]);
    if (name.includes("::")) {
      const [className, constName] = name.split("::");
      const def = i.classes.get(className.toLowerCase());
      const found = def ? def.findConst(i, constName) : null;
      if (found) return cloneValue(found.entry.value);
    }
    if (i.constants.has(name)) return cloneValue(i.constants.get(name));
    throw i.makeError("Error", `Undefined constant "${name}"`);
  });
  reg("var_dump", (i, a) => {
    for (const value of a) i.emit(varDump(value) + "\n");
    return null;
  });
  reg("print_r", (i, a) => {
    const text = printR(a[0]);
    if (isTruthy(a[1])) return text;
    i.emit(text);
    return true;
  });
  reg("var_export", (i, a) => {
    const text = varExport(a[0]);
    if (isTruthy(a[1])) return text;
    i.emit(text);
    return null;
  });
  reg("serialize", (i, a) => serializeValue(a[0]));
  reg("unserialize", (i, a) => {
    try {
      return unserializeValue(str(i, a[0]));
    } catch {
      i.warn("unserialize(): Error at offset");
      return false;
    }
  });
  reg("json_encode", (i, a) => {
    const flags = a[1] === undefined ? 0 : toInt(a[1]);
    const pretty = (flags & 128) !== 0;
    const js = phpToJs(a[0]);
    let out = pretty ? JSON.stringify(js, null, 4) : JSON.stringify(js);
    if (out === undefined) out = "null";
    if ((flags & 64) !== 0) out = out.replace(/\\\//g, "/");
    return out;
  });
  reg("json_decode", (i, a) => {
    const text = str(i, a[0]);
    const assoc = isTruthy(a[1]);
    try {
      const parsed = JSON.parse(text);
      i.constants.set("__json_last_error", 0);
      if (assoc) return jsToPhp(parsed);
      return jsonToObject(parsed);
    } catch {
      i.constants.set("__json_last_error", 4);
      return null;
    }
  });
  reg("json_last_error", (i) => i.constants.get("__json_last_error") || 0);
  reg("json_last_error_msg", (i) => {
    const code = i.constants.get("__json_last_error") || 0;
    return code === 0 ? "No error" : "Syntax error";
  });
  reg("call_user_func", function* (i, a, refs, env) {
    const args = a.slice(1);
    return yield* i.callCallable(
      a[0],
      { values: args.map(cloneValue), refs: args.map(() => null), named: new Map() },
      env,
    );
  });
  reg("call_user_func_array", function* (i, a, refs, env) {
    const args = needArray(i, a[1], "call_user_func_array");
    const values = [];
    const named = new Map();
    for (const [k, v] of args.entries()) {
      if (typeof k === "string") named.set(k, cloneValue(v));
      else values.push(cloneValue(v));
    }
    return yield* i.callCallable(
      a[0],
      { values, refs: values.map(() => null), named },
      env,
    );
  });
  reg("func_get_args", (i, a, refs, env) => PhpArray.fromList(env.args.map(cloneValue)));
  reg("func_num_args", (i, a, refs, env) => env.args.length);
  reg("func_get_arg", (i, a, refs, env) => {
    const idx = toInt(a[0]);
    if (idx < 0 || idx >= env.args.length) return false;
    return cloneValue(env.args[idx]);
  });
  reg("time", () => Math.floor(Date.now() / 1000));
  reg("microtime", (i, a) => {
    const now = Date.now() / 1000;
    if (isTruthy(a[0])) return now;
    const sec = Math.floor(now);
    const usec = (now - sec).toFixed(6);
    return `${usec} ${sec}`;
  });
  reg("hrtime", (i, a) => {
    const ns = BigInt(Date.now()) * 1000000n;
    if (isTruthy(a[0])) return Number(ns / 1000000n);
    const out = new PhpArray();
    out.append(Number(ns / 1000000000n));
    out.append(Number(ns % 1000000000n));
    return out;
  });
  reg("date", (i, a) => {
    const ts = a[1] === undefined || a[1] === null
      ? Math.floor(Date.now() / 1000) : toInt(a[1]);
    return i.formatDate(str(i, a[0]), ts);
  });
  reg("gmdate", (i, a) => {
    const ts = a[1] === undefined || a[1] === null
      ? Math.floor(Date.now() / 1000) : toInt(a[1]);
    return i.formatDate(str(i, a[0]), ts);
  });
  reg("mktime", (i, a) => {
    const now = new Date();
    const hour = a[0] === undefined ? now.getUTCHours() : toInt(a[0]);
    const minute = a[1] === undefined ? now.getUTCMinutes() : toInt(a[1]);
    const second = a[2] === undefined ? now.getUTCSeconds() : toInt(a[2]);
    const month = a[3] === undefined ? now.getUTCMonth() + 1 : toInt(a[3]);
    const day = a[4] === undefined ? now.getUTCDate() : toInt(a[4]);
    const year = a[5] === undefined ? now.getUTCFullYear() : toInt(a[5]);
    return Math.floor(Date.UTC(year, month - 1, day, hour, minute, second) / 1000);
  });
  reg("strtotime", (i, a) => {
    const text = str(i, a[0]).trim();
    const base = a[1] === undefined || a[1] === null
      ? Math.floor(Date.now() / 1000) : toInt(a[1]);
    if (text.toLowerCase() === "now") return base;
    const relative = /^([+-]\d+)\s*(second|minute|hour|day|week|month|year)s?$/.exec(text);
    if (relative) {
      const units = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 };
      return base + parseInt(relative[1], 10) * units[relative[2]];
    }
    if (text.toLowerCase() === "tomorrow") return base + 86400;
    if (text.toLowerCase() === "yesterday") return base - 86400;
    const parsed = Date.parse(text);
    if (Number.isNaN(parsed)) return false;
    return Math.floor(parsed / 1000);
  });
  reg("checkdate", (i, a) => {
    const month = toInt(a[0]);
    const day = toInt(a[1]);
    const year = toInt(a[2]);
    if (month < 1 || month > 12 || day < 1 || year < 1) return false;
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  });
  reg("getdate", (i, a) => {
    const ts = a[0] === undefined ? Math.floor(Date.now() / 1000) : toInt(a[0]);
    const date = new Date(ts * 1000);
    const out = new PhpArray();
    out.set("seconds", date.getUTCSeconds());
    out.set("minutes", date.getUTCMinutes());
    out.set("hours", date.getUTCHours());
    out.set("mday", date.getUTCDate());
    out.set("wday", date.getUTCDay());
    out.set("mon", date.getUTCMonth() + 1);
    out.set("year", date.getUTCFullYear());
    out.set("yday", Math.floor((date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86400000) - 1);
    out.set("weekday", i.formatDate("l", ts));
    out.set("month", i.formatDate("F", ts));
    out.set(0, ts);
    return out;
  });
  reg("preg_match", (i, a, refs) => {
    const { regex } = phpRegex(i, str(i, a[0]));
    const subject = str(i, a[1]);
    const offset = a[4] === undefined ? 0 : toInt(a[4]);
    const match = regex.exec(subject.slice(offset));
    if (!match) {
      if (refs && refs[2]) refs[2].set(new PhpArray());
      return 0;
    }
    if (refs && refs[2]) {
      refs[2].set(matchToPhpArray(match));
    }
    return 1;
  }, { refParams: [2] });
  reg("preg_match_all", (i, a, refs) => {
    const { regex, flags } = phpRegex(i, str(i, a[0]), true);
    void flags;
    const subject = str(i, a[1]);
    const matches = [...subject.matchAll(regex)];
    if (refs && refs[2]) {
      const out = new PhpArray();
      const groupCount = matches.length > 0 ? matches[0].length : 1;
      for (let g = 0; g < groupCount; g++) {
        const list = new PhpArray();
        for (const m of matches) list.append(m[g] === undefined ? "" : m[g]);
        out.append(list);
      }
      refs[2].set(out);
    }
    return matches.length;
  }, { refParams: [2] });
  reg("preg_replace", (i, a, refs) => {
    const replacement = str(i, a[1]).replace(/\$(\d+)/g, "$$$1").replace(/\\(\d+)/g, "$$$1");
    let count = 0;
    const doReplace = (pattern, text) => {
      const { regex } = phpRegex(i, pattern, true);
      return text.replace(regex, (...args) => {
        count += 1;
        let out = replacement;
        const groups = args.slice(0, -2);
        out = out.replace(/\$(\d+)/g, (m, num) => {
          const idx = parseInt(num, 10);
          return groups[idx] === undefined ? "" : groups[idx];
        });
        return out;
      });
    };
    let result;
    if (a[0] instanceof PhpArray) {
      result = str(i, a[2]);
      for (const pattern of a[0].values()) {
        result = doReplace(str(i, pattern), result);
      }
    } else if (a[2] instanceof PhpArray) {
      result = new PhpArray();
      for (const [k, v] of a[2].entries()) {
        result.set(k, doReplace(str(i, a[0]), str(i, v)));
      }
    } else {
      result = doReplace(str(i, a[0]), str(i, a[2]));
    }
    if (refs && refs[4]) refs[4].set(count);
    void a[3];
    return result;
  }, { refParams: [4] });
  reg("preg_replace_callback", function* (i, a, refs, env) {
    const { regex } = phpRegex(i, str(i, a[0]), true);
    const subject = str(i, a[2]);
    let out = "";
    let lastIndex = 0;
    for (const match of subject.matchAll(regex)) {
      out += subject.slice(lastIndex, match.index);
      const matchArray = matchToPhpArray(match);
      const replacement = yield* i.callCallable(
        a[1],
        { values: [matchArray], refs: [null], named: new Map() },
        env,
      );
      out += str(i, replacement);
      lastIndex = match.index + match[0].length;
    }
    out += subject.slice(lastIndex);
    void refs;
    return out;
  });
  reg("preg_split", (i, a) => {
    const { regex } = phpRegex(i, str(i, a[0]));
    const parts = str(i, a[1]).split(regex);
    const limit = a[2] === undefined ? -1 : toInt(a[2]);
    const sliced = limit > 0 ? parts.slice(0, limit) : parts;
    return PhpArray.fromList(sliced.filter((p) => p !== undefined));
  });
  reg("preg_quote", (i, a) => escapeRegExp(str(i, a[0])));
  reg("header", (i, a) => {
    if (i.requestContext) {
      i.requestContext.addHeader(str(i, a[0]));
    }
    return null;
  });
  reg("headers_sent", (i, a, refs) => {
    if (refs && refs[0]) refs[0].set("");
    if (refs && refs[1]) refs[1].set(0);
    return false;
  }, { refParams: [0, 1] });
  reg("http_response_code", (i, a) => {
    if (!i.requestContext) return false;
    if (a[0] === undefined) return i.requestContext.status;
    const previous = i.requestContext.status;
    i.requestContext.status = toInt(a[0]);
    return previous;
  });
  reg("setcookie", (i, a) => {
    if (i.requestContext) {
      i.requestContext.setCookie(
        str(i, a[0]),
        a[1] === undefined ? "" : str(i, a[1]),
        a[2] instanceof PhpArray ? phpToJs(a[2]) : { expires: a[2] ? toInt(a[2]) : 0 },
      );
    }
    return true;
  });
  reg("session_start", (i) => {
    if (i.requestContext) return i.requestContext.startSession();
    return true;
  });
  reg("session_id", (i, a) => {
    if (!i.requestContext) return "";
    if (a[0] !== undefined) i.requestContext.sessionId = str(i, a[0]);
    return i.requestContext.sessionId || "";
  });
  reg("session_destroy", (i) => {
    if (i.requestContext) i.requestContext.destroySession();
    return true;
  });
  reg("getenv", (i, a) => {
    const env = i.globalEnv.getVar("_ENV");
    if (env instanceof PhpArray && env.has(str(i, a[0]))) return env.get(str(i, a[0]));
    return false;
  });
  reg("putenv", (i, a) => {
    const text = str(i, a[0]);
    const idx = text.indexOf("=");
    if (idx > 0) {
      let env = i.globalEnv.getVar("_ENV");
      if (!(env instanceof PhpArray)) {
        env = new PhpArray();
        i.globalEnv.setVar("_ENV", env);
      }
      env.set(text.slice(0, idx), text.slice(idx + 1));
    }
    return true;
  });
  reg("sleep", () => 0);
  reg("usleep", () => null);
  reg("exit", (i, a) => {
    throw i.makeError("__PawExit", a[0] === undefined ? "" : str(i, a[0]));
  });
  reg("die", (i, a) => {
    if (a[0] !== undefined && typeof a[0] === "string") i.emit(a[0]);
    throw i.makeError("__PawExit", "");
  });
  reg("get_object_vars", (i, a, refs, env) => {
    const obj = deref(a[0]);
    const out = new PhpArray();
    if (!(obj instanceof PhpObject)) return out;
    const def = i.classes.get(obj.className.toLowerCase());
    for (const [k, v] of obj.propEntries()) {
      const found = def ? def.findProperty(i, k) : null;
      if (found && found.prop.visibility !== "public") {
        if (!env.classScope || env.classScope.toLowerCase() !== found.owner.name.toLowerCase()) {
          if (found.prop.visibility === "private") continue;
          if (!env.classScope) continue;
        }
      }
      out.set(k, cloneValue(v));
    }
    void refs;
    return out;
  });
  reg("get_class_vars", (i, a) => {
    const className = str(i, a[0]);
    const def = i.classes.get(className.toLowerCase());
    const out = new PhpArray();
    if (!def) return out;
    for (const ancestor of def.ancestors(i).reverse()) {
      for (const [name, prop] of ancestor.properties) {
        if (prop.visibility !== "public") continue;
        let value = null;
        if (prop.static && ancestor.staticProps.has(name)) {
          value = deref(ancestor.staticProps.get(name).get());
        } else if (prop.init && prop.init.kind === "number") value = prop.init.value;
        else if (prop.init && prop.init.kind === "string") value = prop.init.value;
        out.set(name, cloneValue(value));
      }
    }
    return out;
  });
  reg("get_class_methods", (i, a) => {
    const v = deref(a[0]);
    const className = v instanceof PhpObject ? v.className : str(i, v);
    const def = i.classes.get(className.toLowerCase());
    const out = new PhpArray();
    if (!def) return out;
    const seen = new Set();
    for (const ancestor of def.ancestors(i)) {
      for (const method of ancestor.methods.values()) {
        if (method.visibility !== "public") continue;
        if (seen.has(method.name.toLowerCase())) continue;
        seen.add(method.name.toLowerCase());
        out.append(method.name);
      }
    }
    return out;
  });
  reg("file_get_contents", (i, a) => {
    const path = str(i, a[0]);
    if (path === "php://input") return "";
    if (i.fileProvider) {
      const content = i.fileProvider(path);
      return content === null || content === undefined ? false : String(content);
    }
    i.warn(`file_get_contents(${path}): Failed to open stream`);
    return false;
  });
  reg("file_put_contents", (i, a) => {
    const path = str(i, a[0]);
    const data = a[1] instanceof PhpArray
      ? a[1].values().map((v) => str(i, v)).join("")
      : str(i, a[1]);
    if (i.fileWriter) {
      i.fileWriter(path, data, toInt(a[2] || 0));
      return byteLength(data);
    }
    i.warn(`file_put_contents(${path}): Failed to open stream`);
    return false;
  });
  reg("file_exists", (i, a) => {
    if (!i.fileProvider) return false;
    const content = i.fileProvider(str(i, a[0]));
    return content !== null && content !== undefined;
  });
  reg("iterator_to_array", function* (i, a, refs, env) {
    const entries = yield* i.iterableEntries(a[0], env);
    const out = new PhpArray();
    const preserve = a[1] === undefined ? true : isTruthy(a[1]);
    for (const [k, v] of entries || []) {
      if (preserve) out.set(k, cloneValue(v));
      else out.append(cloneValue(v));
    }
    void refs;
    return out;
  });
  reg("iterator_count", function* (i, a, refs, env) {
    const entries = yield* i.iterableEntries(a[0], env);
    void refs;
    return entries ? entries.length : 0;
  });
}
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function trimChars(text, charList, left, right) {
  let set;
  if (charList === null) {
    set = new Set([" ", "\t", "\n", "\r", "\0", "\v"]);
  } else {
    set = new Set();
    for (let idx = 0; idx < charList.length; idx++) {
      if (charList[idx + 1] === "." && charList[idx + 2] === "." && charList[idx + 3]) {
        const start = charList.charCodeAt(idx);
        const end = charList.charCodeAt(idx + 3);
        for (let c = start; c <= end; c++) set.add(String.fromCharCode(c));
        idx += 3;
      } else {
        set.add(charList[idx]);
      }
    }
  }
  let start = 0;
  let end = text.length;
  if (left) while (start < end && set.has(text[start])) start += 1;
  if (right) while (end > start && set.has(text[end - 1])) end -= 1;
  return text.slice(start, end);
}
function escapeHtml(text, quotes) {
  let out = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  if (quotes) {
    out = out.replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }
  return out;
}
function decodeHtml(text) {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}
function parseAllowedTags(text) {
  const tags = [];
  const re = /<\/?([a-zA-Z][a-zA-Z0-9]*)/g;
  let match;
  while ((match = re.exec(text)) !== null) tags.push(match[1].toLowerCase());
  return tags;
}
function wordwrapText(text, width, brk, cut) {
  if (width <= 0) return text;
  const lines = text.split("\n");
  const wrapped = lines.map((line) => {
    const words = line.split(" ");
    const outLines = [];
    let current = "";
    for (let word of words) {
      while (cut && word.length > width) {
        if (current !== "") {
          outLines.push(current);
          current = "";
        }
        outLines.push(word.slice(0, width));
        word = word.slice(width);
      }
      if (current === "") {
        current = word;
      } else if (current.length + 1 + word.length <= width) {
        current += " " + word;
      } else {
        outLines.push(current);
        current = word;
      }
    }
    outLines.push(current);
    return outLines.join(brk);
  });
  return wrapped.join(brk === "\n" ? "\n" : brk);
}
function compareByteStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
function levenshtein(a, b) {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i++) dp[i][0] = i;
  for (let j = 0; j < cols; j++) dp[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}
function soundex(text) {
  const clean = text.toUpperCase().replace(/[^A-Z]/g, "");
  if (clean === "") return "0000";
  const codes = {
    B: "1", F: "1", P: "1", V: "1",
    C: "2", G: "2", J: "2", K: "2", Q: "2", S: "2", X: "2", Z: "2",
    D: "3", T: "3", L: "4", M: "5", N: "5", R: "6",
  };
  let result = clean[0];
  let previous = codes[clean[0]] || "";
  for (let i = 1; i < clean.length && result.length < 4; i++) {
    const code = codes[clean[i]] || "";
    if (code !== "" && code !== previous) result += code;
    if (clean[i] !== "H" && clean[i] !== "W") previous = code;
  }
  return (result + "000").slice(0, 4);
}
function hashHex(text, kind) {
  const bytes = [...new TextEncoder().encode(text)];
  if (kind === "md5") return md5Hex(bytes);
  return sha1Hex(bytes);
}
function leftRotate(value, amount) {
  return ((value << amount) | (value >>> (32 - amount))) >>> 0;
}
function wordsToHex(words, littleEndian) {
  let out = "";
  for (const word of words) {
    if (littleEndian) {
      for (let i = 0; i < 4; i++) {
        out += ((word >>> (i * 8)) & 0xff).toString(16).padStart(2, "0");
      }
    } else {
      out += (word >>> 0).toString(16).padStart(8, "0");
    }
  }
  return out;
}
function md5Hex(input) {
  const shifts = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const constants = [];
  for (let i = 0; i < 64; i++) {
    constants.push(Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0);
  }
  const bytes = input.slice();
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) {
    bytes.push(Math.floor(bitLength / Math.pow(2, i * 8)) & 0xff);
  }
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    const words = [];
    for (let i = 0; i < 16; i++) {
      const offset = chunk + i * 4;
      words.push(
        (bytes[offset] | (bytes[offset + 1] << 8) |
          (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0,
      );
    }
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f;
      let g;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = (a + (f >>> 0) + constants[i] + words[g]) >>> 0;
      const rotated = leftRotate(sum, shifts[i]);
      const newB = (b + rotated) >>> 0;
      a = d;
      d = c;
      c = b;
      b = newB;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }
  return wordsToHex([a0, b0, c0, d0], true);
}
function sha1Hex(input) {
  const bytes = input.slice();
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) {
    bytes.push(Math.floor(bitLength / Math.pow(2, i * 8)) & 0xff);
  }
  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    const words = [];
    for (let i = 0; i < 16; i++) {
      const offset = chunk + i * 4;
      words.push(
        ((bytes[offset] << 24) | (bytes[offset + 1] << 16) |
          (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0,
      );
    }
    for (let i = 16; i < 80; i++) {
      words.push(leftRotate(
        (words[i - 3] ^ words[i - 8] ^ words[i - 14] ^ words[i - 16]) >>> 0, 1,
      ));
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i++) {
      let f;
      let k;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (leftRotate(a, 5) + (f >>> 0) + e + k + words[i]) >>> 0;
      e = d;
      d = c;
      c = leftRotate(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }
  return wordsToHex([h0, h1, h2, h3, h4], false);
}
function crc32(text) {
  const bytes = new TextEncoder().encode(text);
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) {
      crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    }
  }
  return (crc ^ 0xffffffff) | 0;
}
function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
export function parseQueryString(query) {
  const root = new PhpArray();
  if (!query) return root;
  for (const pair of String(query).split("&")) {
    if (pair === "") continue;
    const eq = pair.indexOf("=");
    const rawKey = eq >= 0 ? pair.slice(0, eq) : pair;
    const rawValue = eq >= 0 ? pair.slice(eq + 1) : "";
    const key = safeDecode(rawKey.replace(/\+/g, " "));
    const value = safeDecode(rawValue.replace(/\+/g, " "));
    assignQueryValue(root, key, value);
  }
  return root;
}
function assignQueryValue(root, key, value) {
  const bracket = key.indexOf("[");
  if (bracket < 0) {
    root.set(key.replace(/\./g, "_").replace(/ /g, "_"), value);
    return;
  }
  const base = key.slice(0, bracket).replace(/\./g, "_");
  const segments = [];
  const re = /\[([^\]]*)\]/g;
  let match;
  const rest = key.slice(bracket);
  while ((match = re.exec(rest)) !== null) segments.push(match[1]);
  let current = root.get(base);
  if (!(current instanceof PhpArray)) {
    current = new PhpArray();
    root.set(base, current);
  }
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const isLast = i === segments.length - 1;
    if (isLast) {
      if (segment === "") current.append(value);
      else current.set(segment, value);
    } else {
      let next = segment === "" ? null : current.get(segment);
      if (!(next instanceof PhpArray)) {
        next = new PhpArray();
        if (segment === "") current.append(next);
        else current.set(segment, next);
      } else if (segment === "") {
        next = new PhpArray();
        current.append(next);
      }
      current = next;
    }
  }
}
function countRecursive(array) {
  let count = array.count();
  for (const value of array.values()) {
    if (value instanceof PhpArray) count += countRecursive(value);
  }
  return count;
}
function roundRange(value) {
  const rounded = Math.round(value * 1e10) / 1e10;
  return rounded;
}
function makeSortCompare(flags) {
  const flagValue = flags === undefined ? 0 : toInt(flags);
  return (a, b) => {
    if (flagValue & 1) return compareLoose(toNumber(a), toNumber(b));
    if (flagValue & 2) {
      const sa = flagValue & 8 ? String(a).toLowerCase() : String(a);
      const sb = flagValue & 8 ? String(b).toLowerCase() : String(b);
      return compareByteStrings(sa, sb);
    }
    if (flagValue & 6) {
      return String(a).localeCompare(String(b), undefined, { numeric: true });
    }
    return compareLoose(a, b);
  };
}
function minMax(interp, args, isMin) {
  let values;
  if (args.length === 1 && args[0] instanceof PhpArray) {
    values = args[0].values();
    if (values.length === 0) {
      throw interp.makeError("ValueError", `${isMin ? "min" : "max"}(): Argument #1 must contain at least one element`);
    }
  } else {
    values = args;
  }
  let best = values[0];
  for (const value of values.slice(1)) {
    const c = compareLoose(value, best);
    if (isMin ? c < 0 : c > 0) best = value;
  }
  return cloneValue(best);
}
function jsonToObject(value) {
  if (Array.isArray(value)) {
    const out = new PhpArray();
    for (const item of value) out.append(jsonToObject(item));
    return out;
  }
  if (value !== null && typeof value === "object") {
    const obj = new PhpObject("stdClass");
    for (const [k, v] of Object.entries(value)) obj.setProp(k, jsonToObject(v));
    return obj;
  }
  return value;
}
export function phpRegex(interp, pattern, global = false) {
  const text = String(pattern);
  if (text.length < 2) {
    throw interp.makeError("Error", "preg: Empty regular expression");
  }
  const delimiter = text[0];
  const pairs = { "(": ")", "[": "]", "{": "}", "<": ">" };
  const closing = pairs[delimiter] || delimiter;
  let idx = 1;
  let body = "";
  let closed = false;
  while (idx < text.length) {
    const ch = text[idx];
    if (ch === "\\" && idx + 1 < text.length) {
      body += ch + text[idx + 1];
      idx += 2;
      continue;
    }
    if (ch === closing) {
      closed = true;
      idx += 1;
      break;
    }
    body += ch;
    idx += 1;
  }
  if (!closed) {
    throw interp.makeError("Error", `preg: No ending delimiter '${delimiter}' found`);
  }
  const modifiers = text.slice(idx);
  let flags = "";
  if (modifiers.includes("i")) flags += "i";
  if (modifiers.includes("m")) flags += "m";
  if (modifiers.includes("s")) flags += "s";
  if (modifiers.includes("x")) {
    body = body.replace(/(^|[^\\])\s+/g, "$1");
  }
  if (global) flags += "g";
  body = body
    .replace(/\(\?P<([A-Za-z_][A-Za-z0-9_]*)>/g, "(?<$1>")
    .replace(/\\A/g, "^")
    .replace(/\\z/g, "$")
    .replace(/\\Z/g, "$");
  try {
    return { regex: new RegExp(body, flags), flags: modifiers };
  } catch (err) {
    throw interp.makeError("Error", `preg: Compilation failed: ${err.message}`);
  }
}
function matchToPhpArray(match) {
  const out = new PhpArray();
  for (let i = 0; i < match.length; i++) {
    out.append(match[i] === undefined ? "" : match[i]);
  }
  if (match.groups) {
    for (const [name, value] of Object.entries(match.groups)) {
      out.set(name, value === undefined ? "" : value);
    }
  }
  return out;
}
export function phpSprintf(interp, format, args) {
  let argIndex = 0;
  let out = "";
  let i = 0;
  while (i < format.length) {
    const ch = format[i];
    if (ch !== "%") {
      out += ch;
      i += 1;
      continue;
    }
    if (format[i + 1] === "%") {
      out += "%";
      i += 2;
      continue;
    }
    let j = i + 1;
    let position = null;
    const posMatch = /^(\d+)\$/.exec(format.slice(j));
    if (posMatch) {
      position = parseInt(posMatch[1], 10) - 1;
      j += posMatch[0].length;
    }
    let flags = "";
    while (j < format.length && "-+ 0'#".includes(format[j])) {
      if (format[j] === "'") {
        flags += format[j + 1] || " ";
        j += 2;
      } else {
        flags += format[j];
        j += 1;
      }
    }
    let width = "";
    while (j < format.length && /[0-9]/.test(format[j])) {
      width += format[j];
      j += 1;
    }
    let precision = null;
    if (format[j] === ".") {
      j += 1;
      let prec = "";
      while (j < format.length && /[0-9]/.test(format[j])) {
        prec += format[j];
        j += 1;
      }
      precision = prec === "" ? 0 : parseInt(prec, 10);
    }
    const spec = format[j];
    if (!spec) {
      out += "%";
      break;
    }
    j += 1;
    const value = position !== null ? args[position] : args[argIndex++];
    let text = formatSpecifier(interp, spec, value, precision, flags);
    const widthNum = width === "" ? 0 : parseInt(width, 10);
    if (text.length < widthNum) {
      const leftAlign = flags.includes("-");
      let padChar = " ";
      if (flags.includes("0") && !leftAlign && "diufFeEgGxXob".includes(spec)) {
        padChar = "0";
      } else if (flags.length > 0 && !"-+ 0#".includes(flags[flags.length - 1])) {
        padChar = flags[flags.length - 1];
      }
      const padding = padChar.repeat(widthNum - text.length);
      if (leftAlign) {
        text = text + padding;
      } else if (padChar === "0" && (text.startsWith("-") || text.startsWith("+"))) {
        text = text[0] + padding + text.slice(1);
      } else {
        text = padding + text;
      }
    }
    out += text;
    i = j;
  }
  return out;
}
function formatSpecifier(interp, spec, value, precision, flags) {
  const sign = (numText, num) => {
    if (num < 0) return numText;
    if (flags.includes("+")) return "+" + numText;
    if (flags.includes(" ")) return " " + numText;
    return numText;
  };
  switch (spec) {
    case "s": {
      let text = str(interp, value);
      if (precision !== null) text = text.slice(0, precision);
      return text;
    }
    case "d":
    case "i": {
      const num = toInt(value);
      let text = String(Math.abs(num));
      if (precision !== null) text = text.padStart(precision, "0");
      return sign((num < 0 ? "-" : "") + text, num);
    }
    case "u":
      return String(toInt(value) >>> 0);
    case "f":
    case "F": {
      const num = toNumber(value);
      const prec = precision === null ? 6 : precision;
      return sign(num.toFixed(prec), num);
    }
    case "e":
    case "E": {
      const num = toNumber(value);
      const prec = precision === null ? 6 : precision;
      let text = num.toExponential(prec);
      if (spec === "E") text = text.toUpperCase();
      return sign(text, num);
    }
    case "g":
    case "G": {
      const num = toNumber(value);
      const prec = precision === null ? 6 : precision;
      let text = String(Number(num.toPrecision(prec)));
      if (spec === "G") text = text.toUpperCase();
      return sign(text, num);
    }
    case "x":
      return (toInt(value) >>> 0).toString(16);
    case "X":
      return (toInt(value) >>> 0).toString(16).toUpperCase();
    case "o":
      return (toInt(value) >>> 0).toString(8);
    case "b":
      return (toInt(value) >>> 0).toString(2);
    case "c":
      return String.fromCharCode(toInt(value));
    default:
      return "%" + spec;
  }
}
export { formatFloat, normalizeArrayKey };
