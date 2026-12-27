import { describeError } from './errors.mjs';
import { bracketBalance } from './lexer.mjs';
import { PawSmalltalk } from './smalltalk.mjs';
export const REPL_COMMANDS = Object.freeze([
  ':help', ':classes', ':methods', ':format', ':bytecode', ':vm',
  ':interpreter', ':differential', ':transcript', ':stats', ':reset', ':quit',
]);
export class PawREPL {
  constructor(options = {}) {
    this.smalltalk = options.smalltalk ?? new PawSmalltalk(options);
    this.history = [];
    this.buffer = '';
    this.shouldQuit = false;
    this.prompt = options.prompt ?? 'paw> ';
  }
  get engine() {
    return this.smalltalk.engine;
  }
  setEngine(engine) {
    if (!['interpreter', 'vm'].includes(engine)) {
      throw new Error(`Unknown engine: ${engine}`);
    }
    this.smalltalk.engine = engine;
    return engine;
  }
  isComplete(source) {
    const balance = bracketBalance(source);
    return balance.balanced;
  }
  feed(line) {
    const text = String(line ?? '');
    if (this.buffer.length === 0 && text.trim().startsWith(':')) {
      return this.runCommand(text.trim());
    }
    this.buffer = this.buffer.length > 0 ? `${this.buffer}\n${text}` : text;
    if (!this.isComplete(this.buffer)) {
      return { complete: false, output: '', prompt: '... ' };
    }
    const source = this.buffer;
    this.buffer = '';
    return this.evaluateSource(source);
  }
  evaluateSource(source) {
    this.history.push(source);
    const transcriptBefore = this.smalltalk.transcriptContents();
    try {
      const value = this.smalltalk.evaluate(source);
      const transcript = this.smalltalk.transcriptContents().slice(transcriptBefore.length);
      const printed = this.smalltalk.printString(value);
      const output = transcript.length > 0 ? `${transcript}${printed}` : printed;
      return { complete: true, ok: true, value, output, prompt: this.prompt };
    } catch (error) {
      return {
        complete: true,
        ok: false,
        error,
        output: describeError(error),
        prompt: this.prompt,
      };
    }
  }
  runCommand(commandLine) {
    const [command, ...rest] = commandLine.split(/\s+/);
    const argument = rest.join(' ');
    this.history.push(commandLine);
    switch (command) {
      case ':help':
        return this.result(this.helpText());
      case ':classes':
        return this.result(this.smalltalk.classNames().join('\n'));
      case ':methods': {
        if (!argument) return this.result('usage: :methods ClassName');
        const classSide = argument.endsWith(' class');
        const className = classSide ? argument.slice(0, -6).trim() : argument;
        if (!this.smalltalk.classNamed(className)) {
          return this.result(`Unknown class: ${className}`, false);
        }
        return this.result(this.smalltalk.methodsOf(className, classSide).join('\n'));
      }
      case ':format':
        try {
          return this.result(this.smalltalk.format(argument));
        } catch (error) {
          return this.result(describeError(error), false);
        }
      case ':bytecode':
        try {
          return this.result(this.smalltalk.disassemble(argument));
        } catch (error) {
          return this.result(describeError(error), false);
        }
      case ':vm':
        this.setEngine('vm');
        return this.result('engine: vm');
      case ':interpreter':
        this.setEngine('interpreter');
        return this.result('engine: interpreter');
      case ':differential': {
        const report = this.smalltalk.differential(argument);
        const text = report.equal
          ? `equal: ${report.interpreter}`
          : `DIFFER interpreter=${report.interpreter} vm=${report.vm}`;
        return this.result(text, report.equal);
      }
      case ':transcript':
        return this.result(this.smalltalk.transcriptContents());
      case ':stats': {
        const stats = this.smalltalk.stats();
        return this.result(Object.entries(stats).map(([key, value]) => `${key}: ${value}`).join('\n'));
      }
      case ':reset':
        this.smalltalk.reset();
        this.buffer = '';
        return this.result('reset');
      case ':quit':
      case ':exit':
        this.shouldQuit = true;
        return this.result('bye');
      default:
        return this.result(`Unknown command ${command}. Try :help`, false);
    }
  }
  result(output, ok = true) {
    return { complete: true, ok, output, prompt: this.prompt, quit: this.shouldQuit };
  }
  helpText() {
    return [
      'PawSmalltalk REPL',
      'Evaluate Smalltalk expressions, for example: #(1 2 3) collect: [:each | each * 2]',
      ':classes              list classes',
      ':methods ClassName    list methods of a class',
      ':format <expr>        pretty-print an expression',
      ':bytecode <expr>      disassemble compiled bytecode',
      ':vm / :interpreter    switch execution engine',
      ':differential <expr>  compare interpreter and VM',
      ':transcript           show Transcript contents',
      ':stats                system statistics',
      ':reset                reset the image',
      ':quit                 leave the REPL',
    ].join('\n');
  }
  runScript(script) {
    const outputs = [];
    for (const line of String(script ?? '').split('\n')) {
      if (this.shouldQuit) break;
      const result = this.feed(line);
      if (result.complete) {
        outputs.push(result.output);
      }
    }
    if (this.buffer.trim().length > 0) {
      const source = this.buffer;
      this.buffer = '';
      outputs.push(this.evaluateSource(source).output);
    }
    return outputs;
  }
  completions(prefix) {
    const candidates = [
      ...this.smalltalk.classNames(),
      ...this.smalltalk.selectors(),
      ...REPL_COMMANDS,
    ];
    return candidates.filter((candidate) => candidate.startsWith(prefix)).sort();
  }
}
export function createREPL(options = {}) {
  return new PawREPL(options);
}
export function runREPLScript(script, options = {}) {
  return new PawREPL(options).runScript(script);
}
