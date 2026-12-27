// Decompiler and disassembler: turn compiled instruction lists back
// into readable PawForth source, reconstructing structured control flow
// from branch targets where the pattern is recognisable.
import { instructionToString } from "./vm.mjs";
import { formatForth } from "./formatter.mjs";
import { PawForthError, THROW_CODES } from "./errors.mjs";

export function resolveEntry(vm, nameOrEntry) {
  if (nameOrEntry && typeof nameOrEntry === "object" && "kind" in nameOrEntry) {
    return nameOrEntry;
  }
  const entry = vm.lookup(String(nameOrEntry));
  if (!entry) {
    throw new PawForthError(THROW_CODES.UNDEFINED_WORD, `undefined word ${nameOrEntry}`);
  }
  return entry;
}

export function disassemble(vm, nameOrEntry) {
  const entry = resolveEntry(vm, nameOrEntry);
  if (!entry.body) {
    return [{
      address: 0,
      op: entry.kind,
      text: `${entry.name} (${entry.kind}) ${entry.doc}`.trim(),
      target: null,
    }];
  }
  return entry.body.map((instruction, address) => {
    let target = null;
    if (instruction.op === "branch" || instruction.op === "0branch") {
      target = instruction.arg;
    } else if (instruction.arg && typeof instruction.arg === "object" && "target" in instruction.arg) {
      target = instruction.arg.target;
    }
    return {
      address,
      op: instruction.op,
      text: instructionToString(instruction),
      target,
      name: instruction.name ?? instruction.arg?.name ?? null,
    };
  });
}

export function disassembleText(vm, nameOrEntry) {
  const entry = resolveEntry(vm, nameOrEntry);
  const rows = disassemble(vm, entry);
  const lines = [`${entry.name || ":NONAME"} (${entry.kind})`];
  for (const row of rows) {
    const target = row.target !== null && row.target !== undefined ? `  -> ${row.target}` : "";
    lines.push(`  ${String(row.address).padStart(4)}  ${row.text}${target}`);
  }
  return lines.join("\n");
}

function isCallTo(instruction, name) {
  return instruction && instruction.op === "call" && instruction.arg?.name === name;
}

export function decompileBody(entry) {
  const body = entry.body ?? [];
  const tokens = [];
  // Targets of backward branches are BEGIN points, except loop backs.
  const beginTargets = new Set();
  const whileTargets = new Map();
  for (let i = 0; i < body.length; i += 1) {
    const instruction = body[i];
    if ((instruction.op === "branch" || instruction.op === "0branch")
        && typeof instruction.arg === "number" && instruction.arg < i) {
      beginTargets.add(instruction.arg);
    }
    if (instruction.op === "0branch" && typeof instruction.arg === "number") {
      const beforeTarget = body[instruction.arg - 1];
      if (beforeTarget && beforeTarget.op === "branch"
          && typeof beforeTarget.arg === "number" && beforeTarget.arg < i) {
        whileTargets.set(i, beforeTarget.arg);
        beginTargets.add(beforeTarget.arg);
      }
    }
  }
  const pending = new Map();
  let caseOpen = false;
  const endcaseTargets = new Set();
  const addPending = (target, word) => {
    if (!pending.has(target)) pending.set(target, []);
    pending.get(target).push(word);
  };
  let i = 0;
  while (i < body.length) {
    if (beginTargets.has(i) && !tokens.some((token) => token.at === i && token.text === "BEGIN")) {
      tokens.push({ text: "BEGIN", at: i });
    }
    if (pending.has(i)) {
      for (const word of pending.get(i)) tokens.push({ text: word, at: i });
      pending.delete(i);
    }
    const instruction = body[i];
    // CASE ... OF pattern: OVER = 0branch DROP
    if (isCallTo(instruction, "OVER") && isCallTo(body[i + 1], "=")
        && body[i + 2]?.op === "0branch" && isCallTo(body[i + 3], "DROP")) {
      if (!caseOpen) {
        const previous = tokens[tokens.length - 1];
        if (previous && /^-?[0-9]/.test(previous.text)) {
          tokens.splice(tokens.length - 1, 0, { text: "CASE", at: i });
        } else {
          tokens.push({ text: "CASE", at: i });
        }
        caseOpen = true;
      }
      tokens.push({ text: "OF", at: i });
      const target = body[i + 2].arg;
      const beforeTarget = body[target - 1];
      if (beforeTarget && beforeTarget.op === "branch" && beforeTarget.arg > target) {
        addPending(target - 1, "ENDOF");
        body[target - 1] = { ...beforeTarget, op: "skip" };
        if (!endcaseTargets.has(beforeTarget.arg)) {
          endcaseTargets.add(beforeTarget.arg);
          const dropAt = beforeTarget.arg - 1;
          if (isCallTo(body[dropAt], "DROP")) {
            addPending(dropAt, "ENDCASE");
            body[dropAt] = { ...body[dropAt], op: "skip" };
          } else {
            addPending(beforeTarget.arg, "ENDCASE");
          }
        }
      } else {
        addPending(target, "ENDOF");
      }
      i += 4;
      continue;
    }
    switch (instruction.op) {
      case "skip":
        i += 1;
        break;
      case "0branch": {
        const target = instruction.arg;
        if (target < i) {
          tokens.push({ text: "UNTIL", at: i });
        } else if (whileTargets.has(i)) {
          tokens.push({ text: "WHILE", at: i });
          addPending(target, "REPEAT");
          if (body[target - 1]?.op === "branch") {
            body[target - 1] = { ...body[target - 1], op: "skip" };
          }
        } else {
          tokens.push({ text: "IF", at: i });
          const beforeTarget = body[target - 1];
          if (beforeTarget && beforeTarget.op === "branch"
              && typeof beforeTarget.arg === "number" && beforeTarget.arg > target) {
            addPending(target - 1, "ELSE");
            addPending(beforeTarget.arg, "THEN");
            body[target - 1] = { ...beforeTarget, op: "skip" };
          } else {
            addPending(target, "THEN");
          }
        }
        i += 1;
        break;
      }
      case "branch": {
        const target = instruction.arg;
        if (target < i) {
          tokens.push({ text: "AGAIN", at: i });
        } else {
          tokens.push({ text: "AHEAD", at: i });
          addPending(target, "THEN");
        }
        i += 1;
        break;
      }
      case "do":
        tokens.push({ text: instruction.arg?.question ? "?DO" : "DO", at: i });
        i += 1;
        break;
      case "loop":
        tokens.push({ text: "LOOP", at: i });
        i += 1;
        break;
      case "+loop":
        tokens.push({ text: "+LOOP", at: i });
        i += 1;
        break;
      case "leave":
        tokens.push({ text: "LEAVE", at: i });
        i += 1;
        break;
      case "unloop":
        tokens.push({ text: "UNLOOP", at: i });
        i += 1;
        break;
      case "exit":
        if (i !== body.length - 1) tokens.push({ text: "EXIT", at: i });
        i += 1;
        break;
      case "lit":
        if (instruction.arg && typeof instruction.arg === "object" && instruction.arg.name) {
          tokens.push({ text: `['] ${instruction.arg.name}`, at: i });
        } else {
          tokens.push({ text: String(instruction.arg), at: i });
        }
        i += 1;
        break;
      case "flit":
        tokens.push({ text: `${instruction.arg}E`, at: i });
        i += 1;
        break;
      case "str":
        tokens.push({ text: `S" ${instruction.arg}"`, at: i });
        i += 1;
        break;
      case "print":
        tokens.push({ text: `." ${instruction.arg}"`, at: i });
        i += 1;
        break;
      case "abort-str":
        tokens.push({ text: `ABORT" ${instruction.arg}"`, at: i });
        i += 1;
        break;
      case "local":
        tokens.push({ text: instruction.name || `LOCAL${instruction.arg}`, at: i });
        i += 1;
        break;
      case "local-store":
        tokens.push({ text: `TO ${instruction.name || `LOCAL${instruction.arg}`}`, at: i });
        i += 1;
        break;
      case "locals-init":
        tokens.push({ text: `{ ${(instruction.names ?? []).join(" ")} }`, at: i });
        i += 1;
        break;
      case "compile-call":
        tokens.push({ text: `POSTPONE ${instruction.arg?.name ?? ""}`, at: i });
        i += 1;
        break;
      case "does":
        tokens.push({ text: "DOES>", at: i });
        i += 1;
        break;
      case "call":
        tokens.push({ text: instruction.name || instruction.arg?.name || "CALL", at: i });
        i += 1;
        break;
      default:
        tokens.push({ text: instructionToString(instruction), at: i });
        i += 1;
        break;
    }
  }
  if (pending.has(body.length)) {
    for (const word of pending.get(body.length)) tokens.push({ text: word, at: body.length });
  }
  return tokens.map((token) => token.text);
}

export function decompile(vm, nameOrEntry, options = {}) {
  const entry = resolveEntry(vm, nameOrEntry);
  if (!entry.body) {
    const doc = entry.doc ? ` \\ ${entry.doc}` : "";
    const effect = entry.stackEffect ? ` ${entry.stackEffect}` : "";
    return `${entry.name} (${entry.kind})${effect}${doc}\n`;
  }
  const parts = decompileBody({ ...entry, body: [...entry.body] });
  const header = entry.name ? `: ${entry.name}` : ":NONAME";
  const source = `${header} ${parts.join(" ")} ;`;
  if (options.format === false) return `${source}\n`;
  return formatForth(source, options);
}

export function decompileAll(vm, options = {}) {
  const chunks = [];
  for (const entry of vm.dictionary.words({ sorted: true })) {
    if (entry.body && entry.category === "user") {
      chunks.push(decompile(vm, entry, options));
    }
  }
  return chunks.join("\n");
}

export function wordInfo(vm, nameOrEntry) {
  const entry = resolveEntry(vm, nameOrEntry);
  return {
    ...entry.describe(),
    disassembly: disassemble(vm, entry),
    source: entry.body ? decompile(vm, entry) : null,
  };
}
