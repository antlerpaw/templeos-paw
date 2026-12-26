import { deepClone, nextId } from "./util.mjs";
export class Command {
  constructor({ label = "command", execute, undo, redo = null, mergeKey = null } = {}) {
    if (typeof execute !== "function") throw new TypeError("Command: execute must be a function");
    if (typeof undo !== "function") throw new TypeError("Command: undo must be a function");
    this.id = nextId("cmd");
    this.label = label;
    this.executeFn = execute;
    this.undoFn = undo;
    this.redoFn = redo;
    this.mergeKey = mergeKey;
    this.timestamp = Date.now();
  }
  execute() {
    return this.executeFn();
  }
  undo() {
    return this.undoFn();
  }
  redo() {
    return this.redoFn ? this.redoFn() : this.executeFn();
  }
}
export function snapshotCommand({ label, getState, setState, mutate, mergeKey = null }) {
  const before = deepClone(getState());
  let after = null;
  return new Command({
    label,
    mergeKey,
    execute: () => {
      const result = mutate();
      after = deepClone(getState());
      return result;
    },
    undo: () => setState(deepClone(before)),
    redo: () => {
      if (after !== null) setState(deepClone(after));
      else mutate();
    },
  });
}
export class CommandStack {
  #undoStack = [];
  #redoStack = [];
  #limit;
  #listeners = new Set();
  #transaction = null;
  constructor({ limit = 200 } = {}) {
    this.#limit = Math.max(1, limit);
  }
  get canUndo() {
    return this.#undoStack.length > 0;
  }
  get canRedo() {
    return this.#redoStack.length > 0;
  }
  get undoDepth() {
    return this.#undoStack.length;
  }
  get redoDepth() {
    return this.#redoStack.length;
  }
  get nextUndoLabel() {
    return this.#undoStack[this.#undoStack.length - 1]?.label ?? null;
  }
  get nextRedoLabel() {
    return this.#redoStack[this.#redoStack.length - 1]?.label ?? null;
  }
  onChange(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  #emit(action, command) {
    const event = {
      action,
      label: command?.label ?? null,
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      undoDepth: this.undoDepth,
      redoDepth: this.redoDepth,
    };
    for (const listener of this.#listeners) listener(event);
  }
  execute(command) {
    const result = command.execute();
    if (this.#transaction) {
      this.#transaction.commands.push(command);
      return result;
    }
    const top = this.#undoStack[this.#undoStack.length - 1];
    if (command.mergeKey && top && top.mergeKey === command.mergeKey) {
      const merged = new Command({
        label: command.label,
        mergeKey: command.mergeKey,
        execute: () => command.redo(),
        undo: () => top.undo(),
        redo: () => command.redo(),
      });
      this.#undoStack[this.#undoStack.length - 1] = merged;
    } else {
      this.#undoStack.push(command);
      if (this.#undoStack.length > this.#limit) this.#undoStack.shift();
    }
    this.#redoStack = [];
    this.#emit("execute", command);
    return result;
  }
  do(label, execute, undo, options = {}) {
    return this.execute(new Command({ label, execute, undo, ...options }));
  }
  doSnapshot(label, getState, setState, mutate, options = {}) {
    return this.execute(snapshotCommand({ label, getState, setState, mutate, ...options }));
  }
  undo() {
    const command = this.#undoStack.pop();
    if (!command) return null;
    command.undo();
    this.#redoStack.push(command);
    this.#emit("undo", command);
    return command.label;
  }
  redo() {
    const command = this.#redoStack.pop();
    if (!command) return null;
    command.redo();
    this.#undoStack.push(command);
    this.#emit("redo", command);
    return command.label;
  }
  undoAll() {
    let count = 0;
    while (this.canUndo) {
      this.undo();
      count += 1;
    }
    return count;
  }
  redoAll() {
    let count = 0;
    while (this.canRedo) {
      this.redo();
      count += 1;
    }
    return count;
  }
  beginTransaction(label = "transaction") {
    if (this.#transaction) throw new Error("beginTransaction: transaction already open");
    this.#transaction = { label, commands: [] };
  }
  commitTransaction() {
    if (!this.#transaction) throw new Error("commitTransaction: no open transaction");
    const { label, commands } = this.#transaction;
    this.#transaction = null;
    if (commands.length === 0) return null;
    const composite = new Command({
      label,
      execute: () => commands.forEach((command) => command.redo()),
      undo: () => [...commands].reverse().forEach((command) => command.undo()),
      redo: () => commands.forEach((command) => command.redo()),
    });
    this.#undoStack.push(composite);
    if (this.#undoStack.length > this.#limit) this.#undoStack.shift();
    this.#redoStack = [];
    this.#emit("execute", composite);
    return label;
  }
  rollbackTransaction() {
    if (!this.#transaction) throw new Error("rollbackTransaction: no open transaction");
    const { commands } = this.#transaction;
    this.#transaction = null;
    [...commands].reverse().forEach((command) => command.undo());
    return commands.length;
  }
  get inTransaction() {
    return this.#transaction !== null;
  }
  transact(label, fn) {
    this.beginTransaction(label);
    try {
      const result = fn();
      this.commitTransaction();
      return result;
    } catch (error) {
      this.rollbackTransaction();
      throw error;
    }
  }
  clear() {
    this.#undoStack = [];
    this.#redoStack = [];
    this.#emit("clear", null);
  }
  historyLabels() {
    return {
      undo: this.#undoStack.map((command) => command.label),
      redo: this.#redoStack.map((command) => command.label),
    };
  }
  jumpTo(undoIndex) {
    if (undoIndex < 0 || undoIndex > this.#undoStack.length + this.#redoStack.length) {
      throw new RangeError(`jumpTo: index ${undoIndex} out of range`);
    }
    while (this.#undoStack.length > undoIndex) this.undo();
    while (this.#undoStack.length < undoIndex && this.canRedo) this.redo();
    return this.#undoStack.length;
  }
}
export class UndoableValue {
  constructor(initialValue, { label = "value", stack = new CommandStack() } = {}) {
    this.value = initialValue;
    this.label = label;
    this.stack = stack;
  }
  set(newValue, label = null) {
    const before = deepClone(this.value);
    const after = deepClone(newValue);
    this.stack.do(
      label ?? `set ${this.label}`,
      () => { this.value = deepClone(after); },
      () => { this.value = deepClone(before); },
    );
    return this.value;
  }
  update(mutator, label = null) {
    const draft = deepClone(this.value);
    mutator(draft);
    return this.set(draft, label);
  }
  undo() {
    return this.stack.undo();
  }
  redo() {
    return this.stack.redo();
  }
}
export function noteEditCommand(roll, label, mutate) {
  return snapshotCommand({
    label,
    getState: () => roll.notes,
    setState: (notes) => {
      roll.clear();
      for (const note of notes) roll.addNote(note);
    },
    mutate: () => mutate(roll),
  });
}
