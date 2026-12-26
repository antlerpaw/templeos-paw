export class Command {
  constructor(label) {
    this.label = label;
    this.timestamp = Date.now();
  }
  execute() {
    throw new Error("execute not implemented");
  }
  undo() {
    throw new Error("undo not implemented");
  }
  redo() {
    return this.execute();
  }
}
export class AddEntitiesCommand extends Command {
  constructor(document, entities) {
    super(`Add ${entities.length} entit${entities.length === 1 ? "y" : "ies"}`);
    this.document = document;
    this.entities = entities.map((e) => structuredClone(e));
  }
  execute() {
    for (const e of this.entities) this.document.addEntity(structuredClone(e), { record: false });
  }
  undo() {
    for (const e of this.entities) this.document.removeEntity(e.id, { record: false });
  }
}
export class RemoveEntitiesCommand extends Command {
  constructor(document, ids) {
    super(`Remove ${ids.length} entit${ids.length === 1 ? "y" : "ies"}`);
    this.document = document;
    this.removed = ids.map((id) => document.getEntity(id)).filter(Boolean).map((e) => structuredClone(e));
  }
  execute() {
    for (const e of this.removed) this.document.removeEntity(e.id, { record: false });
  }
  undo() {
    for (const e of this.removed) this.document.addEntity(structuredClone(e), { record: false });
  }
}
export class ModifyEntitiesCommand extends Command {
  constructor(document, before, after, label = "Modify") {
    super(label);
    this.document = document;
    this.before = before.map((e) => structuredClone(e));
    this.after = after.map((e) => structuredClone(e));
  }
  execute() {
    for (const e of this.after) this.document.replaceEntity(structuredClone(e), { record: false });
  }
  undo() {
    for (const e of this.before) this.document.replaceEntity(structuredClone(e), { record: false });
  }
}
export class ReplaceAllCommand extends Command {
  constructor(document, afterEntities, label = "Replace all") {
    super(label);
    this.document = document;
    this.before = document.listEntities().map((e) => structuredClone(e));
    this.after = afterEntities.map((e) => structuredClone(e));
  }
  execute() {
    this.document.setEntities(this.after.map((e) => structuredClone(e)), { record: false });
  }
  undo() {
    this.document.setEntities(this.before.map((e) => structuredClone(e)), { record: false });
  }
}
export class CompositeCommand extends Command {
  constructor(label, commands) {
    super(label);
    this.commands = commands;
  }
  execute() {
    for (const cmd of this.commands) cmd.execute();
  }
  undo() {
    for (let i = this.commands.length - 1; i >= 0; i--) this.commands[i].undo();
  }
  redo() {
    for (const cmd of this.commands) cmd.redo();
  }
}
export class FunctionCommand extends Command {
  constructor(label, doFn, undoFn) {
    super(label);
    this.doFn = doFn;
    this.undoFn = undoFn;
  }
  execute() {
    this.doFn();
  }
  undo() {
    this.undoFn();
  }
}
export class CommandStack {
  constructor(opts = {}) {
    this.undoStack = [];
    this.redoStack = [];
    this.limit = opts.limit ?? 200;
    this.listeners = new Set();
    this.transaction = null;
  }
  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(event) {
    for (const listener of this.listeners) listener(event);
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  get undoLabel() {
    return this.canUndo ? this.undoStack[this.undoStack.length - 1].label : null;
  }
  get redoLabel() {
    return this.canRedo ? this.redoStack[this.redoStack.length - 1].label : null;
  }
  execute(command) {
    command.execute();
    if (this.transaction) {
      this.transaction.commands.push(command);
      return command;
    }
    this.undoStack.push(command);
    this.redoStack.length = 0;
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.emit({ type: "execute", label: command.label });
    return command;
  }
  pushExecuted(command) {
    if (this.transaction) {
      this.transaction.commands.push(command);
      return command;
    }
    this.undoStack.push(command);
    this.redoStack.length = 0;
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.emit({ type: "execute", label: command.label });
    return command;
  }
  undo() {
    const command = this.undoStack.pop();
    if (!command) return null;
    command.undo();
    this.redoStack.push(command);
    this.emit({ type: "undo", label: command.label });
    return command;
  }
  redo() {
    const command = this.redoStack.pop();
    if (!command) return null;
    command.redo();
    this.undoStack.push(command);
    this.emit({ type: "redo", label: command.label });
    return command;
  }
  undoMultiple(count) {
    const done = [];
    for (let i = 0; i < count; i++) {
      const cmd = this.undo();
      if (!cmd) break;
      done.push(cmd.label);
    }
    return done;
  }
  redoMultiple(count) {
    const done = [];
    for (let i = 0; i < count; i++) {
      const cmd = this.redo();
      if (!cmd) break;
      done.push(cmd.label);
    }
    return done;
  }
  beginTransaction(label = "Transaction") {
    if (this.transaction) throw new Error("transaction already in progress");
    this.transaction = { label, commands: [] };
  }
  commitTransaction() {
    if (!this.transaction) throw new Error("no transaction in progress");
    const { label, commands } = this.transaction;
    this.transaction = null;
    if (!commands.length) return null;
    const composite = new CompositeCommand(label, commands);
    this.undoStack.push(composite);
    this.redoStack.length = 0;
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.emit({ type: "execute", label });
    return composite;
  }
  rollbackTransaction() {
    if (!this.transaction) throw new Error("no transaction in progress");
    const { commands } = this.transaction;
    this.transaction = null;
    for (let i = commands.length - 1; i >= 0; i--) commands[i].undo();
    this.emit({ type: "rollback", label: "rollback" });
  }
  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.transaction = null;
    this.emit({ type: "clear", label: null });
  }
  history() {
    return {
      undo: this.undoStack.map((c) => c.label),
      redo: this.redoStack.map((c) => c.label),
    };
  }
}
export function diffEntities(before, after) {
  const beforeMap = new Map(before.map((e) => [e.id, e]));
  const afterMap = new Map(after.map((e) => [e.id, e]));
  const added = [];
  const removed = [];
  const modified = [];
  for (const [id, entity] of afterMap) {
    if (!beforeMap.has(id)) added.push(entity);
    else if (JSON.stringify(beforeMap.get(id)) !== JSON.stringify(entity)) modified.push(entity);
  }
  for (const [id, entity] of beforeMap) {
    if (!afterMap.has(id)) removed.push(entity);
  }
  return { added, removed, modified };
}
export class SnapshotHistory {
  constructor(limit = 100) {
    this.snapshots = [];
    this.index = -1;
    this.limit = limit;
  }
  push(state, label = "") {
    this.snapshots.length = this.index + 1;
    this.snapshots.push({ state: structuredClone(state), label, timestamp: Date.now() });
    while (this.snapshots.length > this.limit) this.snapshots.shift();
    this.index = this.snapshots.length - 1;
    return this.current();
  }
  current() {
    return this.index >= 0 ? structuredClone(this.snapshots[this.index].state) : null;
  }
  canUndo() {
    return this.index > 0;
  }
  canRedo() {
    return this.index < this.snapshots.length - 1;
  }
  undo() {
    if (!this.canUndo()) return null;
    this.index -= 1;
    return this.current();
  }
  redo() {
    if (!this.canRedo()) return null;
    this.index += 1;
    return this.current();
  }
  labels() {
    return this.snapshots.map((s, i) => ({ label: s.label, current: i === this.index }));
  }
}
