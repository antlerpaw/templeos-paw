// Compiler, defining words, control-flow immediates, exceptions and
// system words. Immediate words run while a colon definition is being
// compiled and emit instructions into the current definition.
import { PawForthError, THROW_CODES } from "./errors.mjs";
import { instructionToString } from "./vm.mjs";

function def(vm, name, code, options = {}) {
  return vm.definePrimitive(name, code, { category: "compiler", ...options });
}

function findControl(vm, types) {
  const builder = vm.requireBuilder(types.join("/"));
  for (let i = builder.control.length - 1; i >= 0; i -= 1) {
    if (types.includes(builder.control[i].type)) return builder.control[i];
  }
  return null;
}

function skipConditional(vm, stopAtElse) {
  const context = vm.tokenContexts[vm.tokenContexts.length - 1];
  if (!context) return;
  let depth = 0;
  while (context.index < context.tokens.length) {
    const token = context.tokens[context.index];
    context.index += 1;
    if (token.type !== "word") continue;
    const upper = token.text.toUpperCase();
    if (upper === "[IF]") {
      depth += 1;
    } else if (upper === "[THEN]") {
      if (depth === 0) return;
      depth -= 1;
    } else if (upper === "[ELSE]" && depth === 0 && stopAtElse) {
      return;
    }
  }
}

export function installCompilerWords(vm) {
  def(vm, ":", (vm) => {
    const name = vm.parseName(":");
    vm.startDefinition(name);
    vm.maybeParseLocals();
  }, { stackEffect: "( -- )", doc: "begin colon definition" });

  def(vm, ";", (vm) => {
    const builder = vm.requireBuilder(";");
    const wasNoname = builder.entry.kind === "noname" && !builder.quotation;
    const entry = vm.finishDefinition();
    if (wasNoname) vm.push(entry);
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "end colon definition" });

  def(vm, ":NONAME", (vm) => {
    vm.startDefinition("");
    vm.maybeParseLocals();
  }, { stackEffect: "( -- )", doc: "begin anonymous definition, xt left by ;" });

  def(vm, "[:", (vm) => {
    vm.startDefinition("", { quotation: true });
    vm.maybeParseLocals();
  }, { immediate: true, stackEffect: "( -- )", doc: "begin quotation" });

  def(vm, ";]", (vm) => {
    const builder = vm.requireBuilder(";]");
    if (!builder.quotation) {
      throw new PawForthError(THROW_CODES.CONTROL_STRUCTURE_MISMATCH, ";] without [:");
    }
    const entry = vm.finishDefinition();
    if (vm.builder) vm.compileLiteral(entry);
    else vm.push(entry);
  }, { immediate: true, compileOnly: true, stackEffect: "( -- xt )", doc: "end quotation" });

  def(vm, "[", (vm) => {
    vm.setState("interpret");
  }, { immediate: true, stackEffect: "( -- )", doc: "enter interpret state" });

  def(vm, "]", (vm) => {
    if (!vm.builder) {
      throw new PawForthError(THROW_CODES.CONTROL_STRUCTURE_MISMATCH, "] without definition");
    }
    vm.setState("compile");
  }, { immediate: true, stackEffect: "( -- )", doc: "enter compile state" });

  def(vm, "LITERAL", (vm) => {
    vm.compileLiteral(vm.pop("LITERAL"));
  }, { immediate: true, compileOnly: true, stackEffect: "( x -- )", doc: "compile literal from stack" });

  def(vm, "FLITERAL", (vm) => {
    vm.compileFloatLiteral(vm.fpop("FLITERAL"));
  }, { immediate: true, compileOnly: true, stackEffect: "( F: r -- )", doc: "compile float literal" });

  def(vm, "SLITERAL", (vm) => {
    vm.compileString(vm.popString("SLITERAL"));
  }, { immediate: true, compileOnly: true, stackEffect: "( str -- )", doc: "compile string literal" });

  def(vm, "2LITERAL", (vm) => {
    const b = vm.pop("2LITERAL");
    const a = vm.pop("2LITERAL");
    vm.compileLiteral(a);
    vm.compileLiteral(b);
  }, { immediate: true, compileOnly: true, stackEffect: "( x1 x2 -- )", doc: "compile pair of literals" });

  def(vm, "CHAR", (vm) => {
    const name = vm.parseName("CHAR");
    const code = name.codePointAt(0);
    if (vm.compiling) vm.compileLiteral(code);
    else vm.push(code);
  }, { immediate: true, stackEffect: "( -- char )", doc: "character code of next word" });

  def(vm, "[CHAR]", (vm) => {
    const name = vm.parseName("[CHAR]");
    vm.compileLiteral(name.codePointAt(0));
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "compile character literal" });

  def(vm, "'", (vm) => {
    const name = vm.parseWordName("'");
    const entry = vm.requireWord(name);
    if (vm.compiling) vm.compileLiteral(entry);
    else vm.push(entry);
  }, { immediate: true, stackEffect: "( -- xt )", doc: "execution token of next word" });

  def(vm, "[']", (vm) => {
    const name = vm.parseWordName("[']");
    vm.compileLiteral(vm.requireWord(name));
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "compile execution token literal" });

  def(vm, "POSTPONE", (vm) => {
    const name = vm.parseWordName("POSTPONE");
    const entry = vm.requireWord(name);
    vm.requireBuilder("POSTPONE");
    if (entry.immediate) vm.compileCall(entry);
    else vm.compileInstruction("compile-call", entry, { name: entry.name });
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "compile compilation semantics of next word" });

  def(vm, "COMPILE,", (vm) => {
    const entry = vm.pop("COMPILE,");
    vm.compileCall(entry);
  }, { compileOnly: true, stackEffect: "( xt -- )", doc: "compile call to xt" });

  def(vm, "RECURSE", (vm) => {
    const builder = vm.requireBuilder("RECURSE");
    vm.compileCall(builder.entry);
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "compile recursive call" });

  def(vm, "IMMEDIATE", (vm) => {
    const entry = vm.dictionary.latestDefined;
    if (!entry) throw new PawForthError(THROW_CODES.UNDEFINED_WORD, "IMMEDIATE with no definition");
    entry.immediate = true;
  }, { stackEffect: "( -- )", doc: "make latest definition immediate" });

  def(vm, "COMPILE-ONLY", (vm) => {
    const entry = vm.dictionary.latestDefined;
    if (!entry) throw new PawForthError(THROW_CODES.UNDEFINED_WORD, "COMPILE-ONLY with no definition");
    entry.compileOnly = true;
  }, { stackEffect: "( -- )", doc: "make latest definition compile-only" });

  def(vm, "EXIT", (vm) => {
    if (vm.compiling) vm.compileInstruction("exit");
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "return from definition" });

  // -- structured control flow -------------------------------------------
  def(vm, "IF", (vm) => {
    const addr = vm.compileInstruction("0branch", null);
    vm.pushControl({ type: "if", addr });
  }, { immediate: true, compileOnly: true, stackEffect: "( flag -- )", doc: "begin conditional" });

  def(vm, "ELSE", (vm) => {
    const item = vm.popControl("if", "ELSE");
    const addr = vm.compileInstruction("branch", null);
    vm.patchInstruction(item.addr, vm.hereInstruction());
    vm.pushControl({ type: "else", addr });
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "else branch of conditional" });

  def(vm, "THEN", (vm) => {
    const item = vm.popControl(["if", "else", "ahead"], "THEN");
    vm.patchInstruction(item.addr, vm.hereInstruction());
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "end conditional" });

  def(vm, "AHEAD", (vm) => {
    const addr = vm.compileInstruction("branch", null);
    vm.pushControl({ type: "ahead", addr });
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "forward branch resolved by THEN" });

  def(vm, "BEGIN", (vm) => {
    vm.requireBuilder("BEGIN");
    vm.pushControl({ type: "begin", addr: vm.hereInstruction() });
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "begin loop" });

  def(vm, "UNTIL", (vm) => {
    const item = vm.popControl("begin", "UNTIL");
    vm.compileInstruction("0branch", item.addr);
  }, { immediate: true, compileOnly: true, stackEffect: "( flag -- )", doc: "loop until flag is true" });

  def(vm, "AGAIN", (vm) => {
    const item = vm.popControl("begin", "AGAIN");
    vm.compileInstruction("branch", item.addr);
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "loop forever" });

  def(vm, "WHILE", (vm) => {
    const begin = vm.popControl("begin", "WHILE");
    const addr = vm.compileInstruction("0branch", null);
    vm.pushControl({ type: "while", addr, begin: begin.addr });
  }, { immediate: true, compileOnly: true, stackEffect: "( flag -- )", doc: "loop while flag is true" });

  def(vm, "REPEAT", (vm) => {
    const item = vm.popControl("while", "REPEAT");
    vm.compileInstruction("branch", item.begin);
    vm.patchInstruction(item.addr, vm.hereInstruction());
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "end BEGIN WHILE loop" });

  const doWord = (question) => (vm) => {
    const addr = vm.compileInstruction("do", { target: null, question });
    vm.pushControl({ type: "do", addr, leaves: [] });
  };
  def(vm, "DO", doWord(false), {
    immediate: true, compileOnly: true,
    stackEffect: "( limit index -- )", doc: "begin counted loop",
  });
  def(vm, "?DO", doWord(true), {
    immediate: true, compileOnly: true,
    stackEffect: "( limit index -- )", doc: "begin counted loop, skip if equal",
  });

  const loopWord = (op, name) => (vm) => {
    const item = vm.popControl("do", name);
    vm.compileInstruction(op, { target: item.addr + 1 });
    const after = vm.hereInstruction();
    vm.patchInstruction(item.addr, after);
    for (const leave of item.leaves) vm.patchInstruction(leave, after);
  };
  def(vm, "LOOP", loopWord("loop", "LOOP"), {
    immediate: true, compileOnly: true,
    stackEffect: "( -- )", doc: "end counted loop, index increments by one",
  });
  def(vm, "+LOOP", loopWord("+loop", "+LOOP"), {
    immediate: true, compileOnly: true,
    stackEffect: "( step -- )", doc: "end counted loop, index advances by step",
  });

  def(vm, "LEAVE", (vm) => {
    const loop = findControl(vm, ["do"]);
    if (!loop) {
      throw new PawForthError(THROW_CODES.CONTROL_STRUCTURE_MISMATCH, "LEAVE outside DO loop");
    }
    const addr = vm.compileInstruction("leave", { target: null });
    loop.leaves.push(addr);
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "leave counted loop" });

  def(vm, "UNLOOP", (vm) => {
    vm.compileInstruction("unloop");
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "discard loop parameters" });

  def(vm, "I", (vm) => {
    vm.push(vm.currentLoop(0, "I").index);
  }, { category: "control", stackEffect: "( -- index )", doc: "innermost loop index" });

  def(vm, "J", (vm) => {
    vm.push(vm.currentLoop(1, "J").index);
  }, { category: "control", stackEffect: "( -- index )", doc: "next outer loop index" });

  def(vm, "K", (vm) => {
    vm.push(vm.currentLoop(2, "K").index);
  }, { category: "control", stackEffect: "( -- index )", doc: "third loop index" });

  def(vm, "CASE", (vm) => {
    vm.requireBuilder("CASE");
    vm.pushControl({ type: "case", ends: [] });
  }, { immediate: true, compileOnly: true, stackEffect: "( x -- x )", doc: "begin case selection" });

  def(vm, "OF", (vm) => {
    const caseItem = findControl(vm, ["case"]);
    if (!caseItem) {
      throw new PawForthError(THROW_CODES.CONTROL_STRUCTURE_MISMATCH, "OF outside CASE");
    }
    vm.compileCall(vm.requireWord("OVER"));
    vm.compileCall(vm.requireWord("="));
    const addr = vm.compileInstruction("0branch", null);
    vm.compileCall(vm.requireWord("DROP"));
    vm.pushControl({ type: "of", addr, caseItem });
  }, { immediate: true, compileOnly: true, stackEffect: "( x1 x2 -- x1 | )", doc: "case branch for equal value" });

  def(vm, "ENDOF", (vm) => {
    const item = vm.popControl("of", "ENDOF");
    const addr = vm.compileInstruction("branch", null);
    vm.patchInstruction(item.addr, vm.hereInstruction());
    item.caseItem.ends.push(addr);
  }, { immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "end case branch" });

  def(vm, "ENDCASE", (vm) => {
    const item = vm.popControl("case", "ENDCASE");
    vm.compileCall(vm.requireWord("DROP"));
    const after = vm.hereInstruction();
    for (const addr of item.ends) vm.patchInstruction(addr, after);
  }, { immediate: true, compileOnly: true, stackEffect: "( x -- )", doc: "end case selection" });

  def(vm, "[IF]", (vm) => {
    if (!vm.popFlag("[IF]")) skipConditional(vm, true);
  }, { immediate: true, stackEffect: "( flag -- )", doc: "conditional compilation if" });

  def(vm, "[ELSE]", (vm) => {
    skipConditional(vm, false);
  }, { immediate: true, stackEffect: "( -- )", doc: "conditional compilation else" });

  def(vm, "[THEN]", (vm) => {}, {
    immediate: true, stackEffect: "( -- )", doc: "conditional compilation then",
  });

  def(vm, "[DEFINED]", (vm) => {
    const name = vm.parseWordName("[DEFINED]");
    vm.pushFlag(vm.lookup(name) !== null);
  }, { immediate: true, stackEffect: "( -- flag )", doc: "word is defined" });

  def(vm, "[UNDEFINED]", (vm) => {
    const name = vm.parseWordName("[UNDEFINED]");
    vm.pushFlag(vm.lookup(name) === null);
  }, { immediate: true, stackEffect: "( -- flag )", doc: "word is not defined" });

  return vm;
}

export function installDefiningWords(vm) {
  const category = "defining";
  def(vm, "CREATE", (vm) => {
    const name = vm.parseName("CREATE");
    const address = vm.memory.here;
    vm.dictionary.define(name, { kind: "create", address, category });
  }, { category, stackEffect: "( -- )", doc: "create word pushing its data address" });

  def(vm, "DOES>", (vm) => {
    vm.compileInstruction("does");
  }, { category, immediate: true, compileOnly: true, stackEffect: "( -- )", doc: "define run-time behaviour of created words" });

  def(vm, "VARIABLE", (vm) => {
    const name = vm.parseName("VARIABLE");
    const address = vm.memory.allot(1);
    vm.memory.store(address, 0);
    vm.dictionary.define(name, { kind: "variable", address, category });
  }, { category, stackEffect: "( -- )", doc: "define variable, initially zero" });

  def(vm, "2VARIABLE", (vm) => {
    const name = vm.parseName("2VARIABLE");
    const address = vm.memory.allot(2);
    vm.memory.store(address, 0);
    vm.memory.store(address + 1, 0);
    vm.dictionary.define(name, { kind: "2variable", address, category });
  }, { category, stackEffect: "( -- )", doc: "define double variable" });

  def(vm, "CONSTANT", (vm) => {
    const value = vm.pop("CONSTANT");
    const name = vm.parseName("CONSTANT");
    vm.dictionary.define(name, { kind: "constant", value, category });
  }, { category, stackEffect: "( x -- )", doc: "define constant" });

  def(vm, "2CONSTANT", (vm) => {
    const b = vm.pop("2CONSTANT");
    const a = vm.pop("2CONSTANT");
    const name = vm.parseName("2CONSTANT");
    vm.dictionary.define(name, { kind: "2constant", value: [a, b], category });
  }, { category, stackEffect: "( x1 x2 -- )", doc: "define double constant" });

  def(vm, "FCONSTANT", (vm) => {
    const value = vm.fpop("FCONSTANT");
    const name = vm.parseName("FCONSTANT");
    vm.dictionary.define(name, { kind: "fconstant", value, category: "float" });
  }, { category: "float", stackEffect: "( F: r -- )", doc: "define float constant" });

  def(vm, "FVARIABLE", (vm) => {
    const name = vm.parseName("FVARIABLE");
    const address = vm.memory.allot(1);
    vm.memory.store(address, 0.0);
    vm.dictionary.define(name, { kind: "fvariable", address, category: "float" });
  }, { category: "float", stackEffect: "( -- )", doc: "define float variable" });

  def(vm, "VALUE", (vm) => {
    const value = vm.pop("VALUE");
    const name = vm.parseName("VALUE");
    vm.dictionary.define(name, { kind: "value", value, category });
  }, { category, stackEffect: "( x -- )", doc: "define value, changed with TO" });

  def(vm, "2VALUE", (vm) => {
    const b = vm.pop("2VALUE");
    const a = vm.pop("2VALUE");
    const name = vm.parseName("2VALUE");
    vm.dictionary.define(name, { kind: "2value", value: [a, b], category });
  }, { category, stackEffect: "( x1 x2 -- )", doc: "define double value" });

  def(vm, "(TO)", (vm) => {
    const entry = vm.pop("(TO)");
    const value = vm.pop("(TO)");
    if (entry.kind === "2value") {
      entry.value = [vm.pop("(TO)"), value];
    } else if (entry.kind === "value" || entry.kind === "constant") {
      entry.value = value;
    } else {
      throw new PawForthError(THROW_CODES.INVALID_NAME_ARGUMENT, `TO ${entry.name} is not a VALUE`);
    }
  }, { category, hidden: true, stackEffect: "( x xt -- )", doc: "runtime helper for TO" });

  def(vm, "TO", (vm) => {
    const name = vm.parseWordName("TO");
    const local = vm.localIndex(name);
    if (vm.compiling && local !== -1) {
      vm.compileInstruction("local-store", local, { name });
      return;
    }
    const entry = vm.requireWord(name);
    if (entry.kind !== "value" && entry.kind !== "2value") {
      throw new PawForthError(THROW_CODES.INVALID_NAME_ARGUMENT, `TO ${name} is not a VALUE`);
    }
    if (vm.compiling) {
      vm.compileLiteral(entry);
      vm.compileCall(vm.requireWord("(TO)"));
    } else if (entry.kind === "2value") {
      const b = vm.pop("TO");
      const a = vm.pop("TO");
      entry.value = [a, b];
    } else {
      entry.value = vm.pop("TO");
    }
  }, { category, immediate: true, stackEffect: "( x -- )", doc: "store into a VALUE or local" });

  def(vm, "DEFER", (vm) => {
    const name = vm.parseName("DEFER");
    vm.dictionary.define(name, { kind: "defer", target: null, category });
  }, { category, stackEffect: "( -- )", doc: "define deferred word" });

  def(vm, "(IS)", (vm) => {
    const entry = vm.pop("(IS)");
    const target = vm.pop("(IS)");
    if (entry.kind !== "defer") {
      throw new PawForthError(THROW_CODES.INVALID_NAME_ARGUMENT, `IS ${entry.name} is not a DEFER`);
    }
    entry.target = target;
  }, { category, hidden: true, stackEffect: "( xt1 xt2 -- )", doc: "runtime helper for IS" });

  def(vm, "IS", (vm) => {
    const name = vm.parseWordName("IS");
    const entry = vm.requireWord(name);
    if (entry.kind !== "defer") {
      throw new PawForthError(THROW_CODES.INVALID_NAME_ARGUMENT, `IS ${name} is not a DEFER`);
    }
    if (vm.compiling) {
      vm.compileLiteral(entry);
      vm.compileCall(vm.requireWord("(IS)"));
    } else {
      entry.target = vm.pop("IS");
    }
  }, { category, immediate: true, stackEffect: "( xt -- )", doc: "set action of deferred word" });

  def(vm, "ACTION-OF", (vm) => {
    const name = vm.parseWordName("ACTION-OF");
    const entry = vm.requireWord(name);
    if (entry.kind !== "defer") {
      throw new PawForthError(THROW_CODES.INVALID_NAME_ARGUMENT, `ACTION-OF ${name} is not a DEFER`);
    }
    if (vm.compiling) {
      vm.compileLiteral(entry);
      vm.compileCall(vm.requireWord("DEFER@"));
    } else {
      vm.push(entry.target);
    }
  }, { category, immediate: true, stackEffect: "( -- xt )", doc: "action of deferred word" });

  def(vm, "DEFER@", (vm) => {
    const entry = vm.pop("DEFER@");
    if (!entry || entry.kind !== "defer") {
      throw new PawForthError(THROW_CODES.INVALID_NAME_ARGUMENT, "DEFER@ expected a deferred word");
    }
    vm.push(entry.target);
  }, { category, stackEffect: "( xt -- xt )", doc: "fetch deferred action" });

  def(vm, "DEFER!", (vm) => {
    const entry = vm.pop("DEFER!");
    const target = vm.pop("DEFER!");
    if (!entry || entry.kind !== "defer") {
      throw new PawForthError(THROW_CODES.INVALID_NAME_ARGUMENT, "DEFER! expected a deferred word");
    }
    entry.target = target;
  }, { category, stackEffect: "( xt1 xt2 -- )", doc: "store deferred action" });

  def(vm, "ARRAY", (vm) => {
    const size = vm.popInt("ARRAY");
    const name = vm.parseName("ARRAY");
    const address = vm.memory.allot(Math.max(0, size));
    for (let i = 0; i < size; i += 1) vm.memory.store(address + i, 0);
    vm.dictionary.define(name, { kind: "array", address, value: size, category });
  }, { category, stackEffect: "( n -- )", doc: "define zero-filled array of n cells" });

  def(vm, "BUFFER:", (vm) => {
    const size = vm.popInt("BUFFER:");
    const name = vm.parseName("BUFFER:");
    const address = vm.memory.allot(Math.max(0, size));
    vm.dictionary.define(name, { kind: "buffer", address, value: size, category });
  }, { category, stackEffect: "( n -- )", doc: "define buffer of n cells" });

  def(vm, "MARKER", (vm) => {
    const name = vm.parseName("MARKER");
    const snapshot = vm.dictionary.markerSnapshot();
    const here = vm.memory.here;
    vm.dictionary.define(name, {
      kind: "marker",
      value: { snapshot, here },
      category,
    });
  }, { category, stackEffect: "( -- )", doc: "define marker that forgets later definitions" });

  def(vm, "FORGET", (vm) => {
    const name = vm.parseWordName("FORGET");
    vm.dictionary.forget(name);
  }, { category, stackEffect: "( -- )", doc: "forget word and later definitions" });

  def(vm, "SYNONYM", (vm) => {
    const newName = vm.parseName("SYNONYM");
    const oldName = vm.parseWordName("SYNONYM");
    const entry = vm.requireWord(oldName);
    vm.dictionary.define(newName, {
      kind: "primitive",
      category,
      doc: `synonym of ${oldName}`,
      code: (vm) => vm.executeEntry(entry),
    });
  }, { category, stackEffect: "( -- )", doc: "define synonym for existing word" });

  def(vm, "ALIAS", (vm) => {
    const newName = vm.parseName("ALIAS");
    const oldName = vm.parseWordName("ALIAS");
    const entry = vm.requireWord(oldName);
    vm.dictionary.define(newName, {
      kind: "primitive",
      category,
      doc: `alias of ${oldName}`,
      code: (vm) => vm.executeEntry(entry),
    });
  }, { category, stackEffect: "( -- )", doc: "define alias for existing word" });

  def(vm, "VOCABULARY", (vm) => {
    const name = vm.parseName("VOCABULARY");
    const vocabulary = vm.dictionary.ensureVocabulary(name);
    vm.dictionary.define(name, { kind: "vocabulary", value: vocabulary, category });
  }, { category, stackEffect: "( -- )", doc: "define vocabulary" });

  def(vm, "WORDLIST", (vm) => {
    const name = `WL${vm.dictionary.vocabularies.size}`;
    vm.dictionary.ensureVocabulary(name);
    vm.push(name);
  }, { category, stackEffect: "( -- wid )", doc: "create wordlist" });

  def(vm, "FORTH-WORDLIST", (vm) => {
    vm.push("FORTH");
  }, { category, stackEffect: "( -- wid )", doc: "the FORTH wordlist" });

  def(vm, "GET-CURRENT", (vm) => {
    vm.push(vm.dictionary.currentVocabulary);
  }, { category, stackEffect: "( -- wid )", doc: "compilation wordlist" });

  def(vm, "SET-CURRENT", (vm) => {
    vm.dictionary.definitions(String(vm.pop("SET-CURRENT")));
  }, { category, stackEffect: "( wid -- )", doc: "set compilation wordlist" });

  def(vm, "GET-ORDER", (vm) => {
    for (const name of [...vm.dictionary.searchOrder].reverse()) vm.push(name);
    vm.push(vm.dictionary.searchOrder.length);
  }, { category, stackEffect: "( -- widn..wid1 n )", doc: "search order" });

  def(vm, "SET-ORDER", (vm) => {
    const count = vm.popInt("SET-ORDER");
    if (count === -1) {
      vm.dictionary.only();
      return;
    }
    const order = [];
    for (let i = 0; i < count; i += 1) order.push(String(vm.pop("SET-ORDER")));
    vm.dictionary.setSearchOrder(order);
  }, { category, stackEffect: "( widn..wid1 n -- )", doc: "set search order" });

  def(vm, "ALSO", (vm) => {
    vm.dictionary.also();
  }, { category, stackEffect: "( -- )", doc: "duplicate top of search order" });

  def(vm, "PREVIOUS", (vm) => {
    vm.dictionary.previous();
  }, { category, stackEffect: "( -- )", doc: "drop top of search order" });

  def(vm, "ONLY", (vm) => {
    vm.dictionary.only();
  }, { category, stackEffect: "( -- )", doc: "search order is only FORTH" });

  def(vm, "DEFINITIONS", (vm) => {
    vm.dictionary.definitions();
  }, { category, stackEffect: "( -- )", doc: "compile into first search wordlist" });

  def(vm, "FORTH", (vm) => {
    vm.dictionary.setSearchOrder(["FORTH", ...vm.dictionary.searchOrder.slice(1)]);
  }, { category, stackEffect: "( -- )", doc: "make FORTH first in search order" });

  return vm;
}

export function installSystemWords(vm) {
  const category = "system";
  def(vm, "EXECUTE", (vm) => {
    vm.executeEntry(vm.pop("EXECUTE"));
  }, { category, stackEffect: "( xt -- )", doc: "execute execution token" });

  def(vm, "CATCH", (vm) => {
    const entry = vm.pop("CATCH");
    const snapshot = vm.stackSnapshot();
    try {
      vm.executeEntry(entry);
      vm.push(0);
    } catch (error) {
      if (error instanceof PawForthError) {
        vm.restoreStackSnapshot(snapshot);
        vm.push(error.code);
      } else {
        throw error;
      }
    }
  }, { category: "exception", stackEffect: "( xt -- code )", doc: "execute xt, catching THROW" });

  def(vm, "THROW", (vm) => {
    const code = vm.popInt("THROW");
    if (code !== 0) throw new PawForthError(code);
  }, { category: "exception", stackEffect: "( code -- )", doc: "throw exception if code non-zero" });

  def(vm, "ABORT", (vm) => {
    throw new PawForthError(THROW_CODES.ABORT, "ABORT");
  }, { category: "exception", stackEffect: "( -- )", doc: "abort execution, clear stacks" });

  def(vm, "QUIT", (vm) => {
    throw new PawForthError(THROW_CODES.QUIT, "QUIT");
  }, { category: "exception", stackEffect: "( -- )", doc: "return to interpreter" });

  def(vm, "BYE", (vm) => {
    throw new PawForthError(THROW_CODES.QUIT, "BYE");
  }, { category, stackEffect: "( -- )", doc: "leave the interpreter" });

  def(vm, "WORDS", (vm) => {
    const names = vm.dictionary.wordNames();
    let line = "";
    for (const name of names) {
      if (line.length + name.length + 1 > 72) {
        vm.outputLine(line);
        line = "";
      }
      line += `${name} `;
    }
    if (line) vm.outputLine(line.trimEnd());
  }, { category, stackEffect: "( -- )", doc: "list dictionary words" });

  def(vm, "SEE", (vm) => {
    const name = vm.parseWordName("SEE");
    const entry = vm.requireWord(name);
    vm.outputLine(`: ${entry.name}  (${entry.kind}${entry.immediate ? " IMMEDIATE" : ""})`);
    if (entry.doc) vm.outputLine(`  \\ ${entry.doc} ${entry.stackEffect}`);
    if (entry.body) {
      const parts = entry.body.map((instruction) => instructionToString(instruction));
      vm.outputLine(`  ${parts.join(" ")}`);
    }
  }, { category, stackEffect: "( -- )", doc: "show definition of next word" });

  def(vm, "HELP", (vm) => {
    const next = vm.peekToken();
    if (next && next.type === "word" && vm.lookup(next.text)) {
      vm.nextToken("HELP");
      const entry = vm.lookup(next.text);
      vm.outputLine(`${entry.name} ${entry.stackEffect}  ${entry.doc}`);
      return;
    }
    vm.outputLine("PawForth: : NAME ... ; defines a word, WORDS lists words, SEE NAME shows one.");
  }, { category, stackEffect: "( -- )", doc: "show help for next word" });

  def(vm, "ENVIRONMENT?", (vm) => {
    const query = vm.popString("ENVIRONMENT?").toUpperCase();
    const known = {
      "/COUNTED-STRING": 255,
      "/HOLD": 256,
      "/PAD": 512,
      "ADDRESS-UNIT-BITS": 8,
      "FLOORED": 0,
      "MAX-CHAR": 255,
      "MAX-N": 2147483647,
      "MAX-U": 4294967295,
      "RETURN-STACK-CELLS": 100000,
      "STACK-CELLS": 100000,
      "FLOATING": -1,
      "FLOATING-STACK": 100000,
      "MAX-FLOAT": 1.7976931348623157e308,
      "PAW-FORTH": -1,
    };
    if (Object.prototype.hasOwnProperty.call(known, query)) {
      vm.push(known[query]);
      vm.push(-1);
    } else {
      vm.push(0);
    }
  }, { category, stackEffect: "( str -- value flag | false )", doc: "query environment" });

  def(vm, "TIME&DATE", (vm) => {
    const now = new Date();
    vm.push(now.getSeconds());
    vm.push(now.getMinutes());
    vm.push(now.getHours());
    vm.push(now.getDate());
    vm.push(now.getMonth() + 1);
    vm.push(now.getFullYear());
  }, { category, stackEffect: "( -- sec min hour day month year )", doc: "current time and date" });

  def(vm, "MS", (vm) => {
    const milliseconds = vm.popInt("MS");
    const end = Date.now() + Math.min(Math.max(milliseconds, 0), 5000);
    while (Date.now() < end) {
      // Busy wait: PawForth execution is synchronous by design.
    }
  }, { category, stackEffect: "( n -- )", doc: "wait n milliseconds, at most five seconds" });

  def(vm, "RANDOM", (vm) => {
    const limit = vm.popInt("RANDOM");
    vm.push(vm.randomInt(limit));
  }, { category, stackEffect: "( u -- n )", doc: "random number below u" });

  def(vm, "RANDOMIZE", (vm) => {
    vm.seedRandom(vm.popInt("RANDOMIZE"));
  }, { category, stackEffect: "( seed -- )", doc: "seed random generator" });

  def(vm, "FRANDOM", (vm) => {
    vm.fpush(vm.random());
  }, { category: "float", stackEffect: "( F: -- r )", doc: "random float in [0,1)" });

  def(vm, "INCLUDE", (vm) => {
    const path = vm.parseName("INCLUDE");
    vm.evaluateFile(path);
  }, { category: "file", stackEffect: "( -- )", doc: "interpret named virtual file" });

  def(vm, "REQUIRE", (vm) => {
    const path = vm.parseName("REQUIRE");
    if (!vm.requiredFiles) vm.requiredFiles = new Set();
    if (!vm.requiredFiles.has(path)) {
      vm.requiredFiles.add(path);
      vm.evaluateFile(path);
    }
  }, { category: "file", stackEffect: "( -- )", doc: "interpret virtual file once" });

  def(vm, "REQUIRED", (vm) => {
    const path = vm.popString("REQUIRED");
    if (!vm.requiredFiles) vm.requiredFiles = new Set();
    if (!vm.requiredFiles.has(path)) {
      vm.requiredFiles.add(path);
      vm.evaluateFile(path);
    }
  }, { category: "file", stackEffect: "( str -- )", doc: "interpret virtual file once, string form" });

  // Literal-syntax words also exist in the dictionary so that ' S" and
  // WORDS can find them; the lexer handles their syntax directly.
  for (const [name, doc] of [
    ['S"', "string literal"],
    ['S\\"', "escaped string literal"],
    ['."', "print string literal"],
    ['C"', "counted string literal"],
    ['ABORT"', "abort with message if flag true"],
  ]) {
    def(vm, name, () => {
      throw new PawForthError(
        THROW_CODES.UNSUPPORTED_OPERATION,
        `${name} is literal syntax and cannot be executed through an xt`,
      );
    }, { category: "string", immediate: true, stackEffect: "( -- str )", doc });
  }

  // Float constants that every Forth program expects.
  vm.dictionary.define("PI", { kind: "fconstant", value: Math.PI, category: "float", doc: "pi" });
  vm.dictionary.define("TAU", { kind: "fconstant", value: Math.PI * 2, category: "float", doc: "tau, two pi" });
  vm.dictionary.define("EULER", { kind: "fconstant", value: Math.E, category: "float", doc: "Euler number e" });

  return vm;
}

export function installAllCompilerWords(vm) {
  installCompilerWords(vm);
  installDefiningWords(vm);
  installSystemWords(vm);
  return vm;
}
