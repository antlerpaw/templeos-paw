export function formatFloat(value) {
  if (Number.isNaN(value)) return "NaN";
  if (value === Infinity) return "Infinity";
  if (value === -Infinity) return "-Infinity";
  if (Object.is(value, -0)) return "0";
  return String(value);
}
export function readString(memory, ptr) {
  const view = new DataView(memory.buffer);
  const length = view.getInt32(ptr, true);
  const bytes = new Uint8Array(memory.buffer, ptr + 4, length);
  return new TextDecoder().decode(bytes);
}
export function readArray(memory, ptr, elemType = "int") {
  const view = new DataView(memory.buffer);
  const length = view.getInt32(ptr, true);
  const out = [];
  for (let i = 0; i < length; i++) {
    if (elemType === "float") out.push(view.getFloat64(ptr + 8 + i * 8, true));
    else if (elemType === "bool") out.push(view.getInt32(ptr + 8 + i * 4, true) !== 0);
    else if (elemType === "string") out.push(readString(memory, view.getInt32(ptr + 8 + i * 4, true)));
    else out.push(view.getInt32(ptr + 8 + i * 4, true));
  }
  return out;
}
export function createHost(options = {}) {
  const state = {
    output: [],
    beeps: [],
    partial: "",
    memory: null,
    instance: null,
  };
  const emit = (text) => {
    state.partial += text;
  };
  const flushLine = () => {
    state.output.push(state.partial);
    if (typeof options.print === "function") options.print(state.partial);
    state.partial = "";
  };
  const needMemory = () => {
    if (!state.memory) throw new Error("pawlang wasm host used before memory was attached");
    return state.memory;
  };
  const imports = {
    env: {
      print_i32(value) {
        emit(String(value | 0));
      },
      print_f64(value) {
        emit(formatFloat(value));
      },
      print_bool(value) {
        emit(value ? "true" : "false");
      },
      print_str(ptr) {
        emit(readString(needMemory(), ptr));
      },
      print_char(code) {
        emit(String.fromCharCode(code));
      },
      print_space() {
        emit(" ");
      },
      print_newline() {
        flushLine();
      },
      beep(freq, ms) {
        state.beeps.push({ freq, ms });
        if (typeof options.beep === "function") options.beep(freq, ms);
      },
      random_f64() {
        if (typeof options.random === "function") return options.random();
        return Math.random();
      },
      pow_f64(a, b) {
        return Math.pow(a, b);
      },
      write_f64_str(value, ptr) {
        const memory = needMemory();
        const bytes = new TextEncoder().encode(formatFloat(value));
        new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
        return bytes.length;
      },
      parse_i32(ptr) {
        const text = readString(needMemory(), ptr);
        const value = Number.parseInt(text, 10);
        return Number.isNaN(value) ? 0 : value | 0;
      },
      parse_f64(ptr) {
        const text = readString(needMemory(), ptr);
        const value = Number.parseFloat(text);
        return Number.isNaN(value) ? 0 : value;
      },
    },
  };
  return {
    imports,
    state,
    attach(instance) {
      state.instance = instance;
      state.memory = instance.exports.memory;
      return instance;
    },
    get output() {
      return state.output;
    },
    get beeps() {
      return state.beeps;
    },
  };
}
export function instantiateSync(wasm, options = {}) {
  const host = createHost(options);
  const module = new WebAssembly.Module(wasm);
  const instance = new WebAssembly.Instance(module, host.imports);
  host.attach(instance);
  return { instance, host, exports: instance.exports, output: host.state.output, beeps: host.state.beeps };
}
export async function instantiate(wasm, options = {}) {
  const host = createHost(options);
  const { instance } = await WebAssembly.instantiate(wasm, host.imports);
  host.attach(instance);
  return { instance, host, exports: instance.exports, output: host.state.output, beeps: host.state.beeps };
}
export function runMainSync(wasm, options = {}) {
  const runtime = instantiateSync(wasm, options);
  const value = runtime.exports.main();
  return { value, output: runtime.output, beeps: runtime.beeps, exports: runtime.exports, host: runtime.host };
}
export async function runMain(wasm, options = {}) {
  const runtime = await instantiate(wasm, options);
  const value = runtime.exports.main();
  return { value, output: runtime.output, beeps: runtime.beeps, exports: runtime.exports, host: runtime.host };
}
export function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
