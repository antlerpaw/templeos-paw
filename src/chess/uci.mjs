// UCI (Universal Chess Interface) protocol handler.
//
// Transport-agnostic: feed it one command line at a time, it returns the
// response lines.  A stdio front-end is a three-line loop around this;
// tests drive it directly.  Supported: uci, isready, ucinewgame,
// setoption (Hash, UseBook, MultiPV), position (startpos|fen ... moves),
// go (depth/movetime/wtime/btime/winc/binc/movestogo/nodes/infinite),
// stop, quit, plus debug extensions d (display), perft, eval, book.

import { Position } from "./board.mjs";
import { START_FEN } from "./constants.mjs";
import { Engine } from "./engine.mjs";
import { evaluateDetailed } from "./evaluate.mjs";
import { perftDivide, timedPerft } from "./perft.mjs";
import { parseUciMove } from "./san.mjs";

export const ENGINE_NAME = "TempleOS-paw chess";
export const ENGINE_AUTHOR = "Antler & Paw Labs";

function formatScore(result) {
  if (result.scoreType === "mate") return `mate ${result.mateIn}`;
  return `cp ${result.score}`;
}

export class UciEngine {
  constructor(options = {}) {
    this.engine = new Engine(options);
    this.position = new Position(START_FEN);
    this.moveHistory = [];
    this.multiPv = 1;
    this.quit = false;
  }

  handle(line) {
    const tokens = String(line).trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return [];
    const [command, ...rest] = tokens;
    switch (command) {
      case "uci":
        return [
          `id name ${ENGINE_NAME}`,
          `id author ${ENGINE_AUTHOR}`,
          "option name Hash type spin default 16 min 1 max 1024",
          "option name UseBook type check default true",
          "option name MultiPV type spin default 1 min 1 max 10",
          "uciok",
        ];
      case "isready":
        return ["readyok"];
      case "ucinewgame":
        this.engine.newGame();
        this.position = new Position(START_FEN);
        this.moveHistory = [];
        return [];
      case "setoption":
        return this.setOption(rest);
      case "position":
        return this.setPosition(rest);
      case "go":
        return this.go(rest);
      case "stop":
        // Search here is synchronous; a stop arriving between searches is
        // a no-op.  (A stdio wrapper running search in a worker would
        // forward this to the searcher's stop flag.)
        return [];
      case "quit":
        this.quit = true;
        return [];
      case "d":
        return this.position.toAscii().split("\n");
      case "perft": {
        const depth = Number(rest[0] || 3);
        const divide = perftDivide(this.position, depth);
        const lines = [...divide.entries()]
          .map(([uci, nodes]) => `${uci}: ${nodes}`);
        const total = [...divide.values()].reduce((a, b) => a + b, 0);
        lines.push(`Nodes searched: ${total}`);
        return lines;
      }
      case "bench": {
        const depth = Number(rest[0] || 4);
        const result = timedPerft(this.position, depth);
        return [`perft(${depth}) = ${result.nodes} in ${result.elapsedMs.toFixed(1)}ms `
          + `(${result.nodesPerSecond} nps)`];
      }
      case "eval": {
        const detail = evaluateDetailed(this.position);
        return [
          `score cp ${detail.score} (phase ${detail.phase}/24)`,
          ...Object.entries(detail.parts)
            .map(([name, part]) => `  ${name}: ${part.tapered}`),
        ];
      }
      case "book": {
        if (!this.engine.book) return ["book disabled"];
        const entries = this.engine.book.entriesFor(this.position);
        if (!entries.length) return ["no book moves"];
        return entries.map(
          (e) => `${e.uci} weight ${e.weight} (${e.names.join("; ")})`,
        );
      }
      default:
        return [`info string unknown command: ${command}`];
    }
  }

  setOption(tokens) {
    // setoption name <name...> value <value...>
    const nameIndex = tokens.indexOf("name");
    const valueIndex = tokens.indexOf("value");
    if (nameIndex < 0) return ["info string malformed setoption"];
    const name = tokens
      .slice(nameIndex + 1, valueIndex < 0 ? undefined : valueIndex)
      .join(" ")
      .toLowerCase();
    const value = valueIndex < 0 ? "" : tokens.slice(valueIndex + 1).join(" ");
    if (name === "hash") {
      const mb = Math.min(1024, Math.max(1, Number(value) || 16));
      this.engine.setHashMb(mb);
    } else if (name === "usebook") {
      this.engine.useBook = value.toLowerCase() !== "false";
    } else if (name === "multipv") {
      this.multiPv = Math.min(10, Math.max(1, Number(value) || 1));
    } else {
      return [`info string unknown option: ${name}`];
    }
    return [];
  }

  setPosition(tokens) {
    let index = 0;
    if (tokens[0] === "startpos") {
      this.position = new Position(START_FEN);
      index = 1;
    } else if (tokens[0] === "fen") {
      const movesIndex = tokens.indexOf("moves");
      const fenTokens = tokens.slice(1, movesIndex < 0 ? undefined : movesIndex);
      this.position = new Position(fenTokens.join(" "));
      index = movesIndex < 0 ? tokens.length : movesIndex;
    } else {
      return ["info string malformed position command"];
    }
    this.moveHistory = [];
    if (tokens[index] === "moves") {
      for (const uci of tokens.slice(index + 1)) {
        const move = parseUciMove(this.position, uci);
        this.position.makeMove(move);
        this.moveHistory.push(uci);
      }
    }
    return [];
  }

  parseGo(tokens) {
    const options = {};
    const numeric = new Set([
      "depth", "movetime", "wtime", "btime", "winc", "binc",
      "movestogo", "nodes",
    ]);
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token === "infinite") options.infinite = true;
      else if (numeric.has(token)) options[token] = Number(tokens[++i]);
      else if (token === "searchmoves") break; // unsupported; ignore rest
    }
    // A bare `go` (or `go infinite` in this synchronous handler) gets a
    // bounded default so the caller always receives a bestmove.
    if (options.depth == null && options.movetime == null
        && options.wtime == null && options.btime == null
        && options.nodes == null) {
      options.movetime = 1000;
      delete options.infinite;
    }
    if (options.infinite && options.depth == null) {
      options.depth = 18;
      delete options.infinite;
    }
    return options;
  }

  go(tokens) {
    const options = this.parseGo(tokens);
    const lines = [];
    if (this.multiPv > 1) {
      const analysis = this.engine.analyze(this.position, {
        ...options,
        multipv: this.multiPv,
      });
      analysis.forEach((line, i) => {
        lines.push(
          `info depth ${line.depth} seldepth ${line.selDepth} multipv ${i + 1} `
          + `score ${formatScore(line)} nodes ${line.nodes} nps ${line.nps} `
          + `time ${Math.round(line.timeMs)} pv ${line.pvUci.join(" ")}`,
        );
      });
      lines.push(`bestmove ${analysis[0]?.bestMoveUci || "(none)"}`);
      return lines;
    }
    const result = this.engine.bestMove(this.position, {
      ...options,
      onInfo: (info) => {
        lines.push(
          `info depth ${info.depth} seldepth ${info.selDepth} `
          + `score ${formatScore(info)} nodes ${info.nodes} nps ${info.nps} `
          + `hashfull ${info.hashfull} time ${Math.round(info.timeMs)} `
          + `pv ${info.pvUci.join(" ")}`,
        );
      },
    });
    if (result.fromBook) {
      lines.push(`info string book move (${result.opening || "opening book"})`);
    }
    lines.push(`bestmove ${result.bestMoveUci || "(none)"}`);
    return lines;
  }
}
