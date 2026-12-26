// TempleOS-paw chess engine tests (node:test).
// Run: node --test tests/run6-chess.test.mjs

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  BLACK, Chess, Engine, OpeningBook, Position, Searcher, START_FEN,
  TT_EXACT, TT_LOWER, TimeManager, TranspositionTable, UciEngine, WHITE,
  attackSet, bitboardToString, centipawnsToWinPercent, computeHash,
  evaluate, evaluateDetailed, gameStatus, generateLegal, hasBit,
  isInCheck, lsb, moveToSan, moveToUci, msb, mulberry32, parsePgn,
  parsePgnGames, parseSan, parseUciMove, pawnAttackSet, perft,
  perftDivide, perftStats, popcount, searchPosition, slidingAttacks,
  squareList, staticExchange, BIT, FILE_BB,
} from "../src/chess/index.mjs";

const KIWIPETE = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1";
// Standard perft test positions 3-5 (Chess Programming Wiki).
const PERFT_POS_3 = "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1";
const PERFT_POS_4 = "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1";
const PERFT_POS_5 = "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8";
const PERFT_POS_6 = "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10";

function legalSans(fen) {
  const pos = new Position(fen);
  return generateLegal(pos).map((m) => moveToSan(pos, m));
}
function legalUcis(fen) {
  return generateLegal(new Position(fen)).map(moveToUci);
}

describe("perft (move generation correctness)", () => {
  test("start position depths 1-4", () => {
    const pos = new Position();
    assert.equal(perft(pos, 1), 20);
    assert.equal(perft(pos, 2), 400);
    assert.equal(perft(pos, 3), 8902);
    assert.equal(perft(pos, 4), 197281);
    assert.equal(pos.toFen(), START_FEN); // make/unmake left no trace
  });

  test("kiwipete (castling, pins, captures)", () => {
    const pos = new Position(KIWIPETE);
    assert.equal(perft(pos, 1), 48);
    assert.equal(perft(pos, 2), 2039);
    assert.equal(perft(pos, 3), 97862);
  });

  test("position 3 (en-passant pins, endgame)", () => {
    const pos = new Position(PERFT_POS_3);
    assert.equal(perft(pos, 3), 2812);
    assert.equal(perft(pos, 4), 43238);
  });

  test("position 4 (promotions, castling rights)", () => {
    const pos = new Position(PERFT_POS_4);
    assert.equal(perft(pos, 3), 9467);
  });

  test("position 5 (underpromotion captures)", () => {
    const pos = new Position(PERFT_POS_5);
    assert.equal(perft(pos, 3), 62379);
  });

  test("position 6 (quiet middlegame)", () => {
    const pos = new Position(PERFT_POS_6);
    assert.equal(perft(pos, 3), 89890);
  });

  test("divide sums to perft and lists every root move", () => {
    const pos = new Position(KIWIPETE);
    const divide = perftDivide(pos, 3);
    assert.equal(divide.size, 48);
    assert.equal([...divide.values()].reduce((a, b) => a + b, 0), 97862);
  });

  test("extended perft statistics", () => {
    const stats = perftStats(new Position(), 3);
    assert.deepEqual(
      [stats.nodes, stats.captures, stats.checks, stats.castles],
      [8902, 34, 12, 0],
    );
    const kiwi = perftStats(new Position(KIWIPETE), 2);
    assert.equal(kiwi.nodes, 2039);
    assert.equal(kiwi.castles, 91);
    assert.equal(kiwi.enPassants, 1);
  });
});

describe("board, FEN, make/unmake", () => {
  test("FEN round-trips", () => {
    for (const fen of [START_FEN, KIWIPETE, PERFT_POS_3, PERFT_POS_5,
      "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq c6 0 2"]) {
      assert.equal(new Position(fen).toFen(), fen);
    }
  });

  test("invalid FENs are rejected", () => {
    assert.throws(() => new Position("8/8/8/8/8/8/8/8 w - - 0 1")); // no kings
    assert.throws(() => new Position("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPP/RNBQKBNR w KQkq - 0 1")); // rank width
    assert.throws(() => new Position(START_FEN.replace(" w ", " x "))); // active colour
  });

  test("structurally illegal positions are rejected", () => {
    // Pawn on the 8th rank.
    assert.throws(() => new Position("P3k3/8/8/8/8/8/8/4K3 w - - 0 1"));
    // Side not to move in check.
    assert.throws(() => new Position("4k3/4Q3/8/8/8/8/8/4K3 w - - 0 1"));
    // Castling right without the rook.
    assert.throws(() => new Position("4k3/8/8/8/8/8/8/4K3 w K - 0 1"));
    // Adjacent kings.
    assert.throws(() => new Position("8/8/8/8/8/8/4k3/4K3 w - - 0 1"));
    // En-passant square with no pawn behind it.
    assert.throws(() => new Position("4k3/8/8/8/8/8/8/4K3 w - e6 0 1"));
    assert.throws(() => new Position("not a fen"));
  });

  test("make/unmake restores hash, bitboards and FEN over a random playout", () => {
    const pos = new Position(KIWIPETE);
    const startFen = pos.toFen();
    const startHash = pos.hash;
    const rng = mulberry32(12345);
    let played = 0;
    for (let ply = 0; ply < 300; ply++) {
      const legal = generateLegal(pos);
      if (legal.length === 0) break;
      pos.makeMove(legal[Math.floor(rng() * legal.length)]);
      played++;
      assert.equal(pos.hash, computeHash(pos), `hash drift at ply ${ply}`);
      const rebuilt = pos.clone();
      rebuilt.rebuildBitboards();
      assert.deepEqual(pos.bb, rebuilt.bb, `bitboard drift at ply ${ply}`);
      assert.equal(pos.occAll, rebuilt.occAll);
      assert.deepEqual(pos.kingSq, rebuilt.kingSq);
    }
    assert.ok(played > 40, `playout too short: ${played}`);
    for (let i = 0; i < played; i++) pos.unmakeMove();
    assert.equal(pos.toFen(), startFen);
    assert.equal(pos.hash, startHash);
    assert.equal(pos.repetitionCount(), 1);
  });

  test("clone is independent of the original", () => {
    const pos = new Position();
    const clone = pos.clone();
    clone.makeMove(parseUciMove(clone, "e2e4"));
    assert.equal(pos.toFen(), START_FEN);
    assert.notEqual(clone.toFen(), START_FEN);
  });

  test("ascii board renders pieces and FEN", () => {
    const text = new Position().toAscii();
    assert.match(text, /8 r n b q k b n r/);
    assert.match(text, /1 R N B Q K B N R/);
    assert.ok(text.includes(START_FEN));
  });
});

describe("special moves and game end", () => {
  test("castling through check is illegal, the other wing is fine", () => {
    const sans = legalSans("r3k2r/8/8/8/8/8/5r2/R3K2R w KQkq - 0 1");
    assert.ok(!sans.includes("O-O")); // f1 is covered by the f2 rook
    assert.ok(sans.includes("O-O-O"));
  });

  test("castling out of check is illegal", () => {
    const sans = legalSans("r3k2r/8/8/8/8/8/4r3/R3K2R w KQkq - 0 1");
    assert.ok(!sans.includes("O-O"));
    assert.ok(!sans.includes("O-O-O"));
  });

  test("castling rights are lost by rook capture and king move", () => {
    const chess = new Chess("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1");
    chess.move("Rxa8"); // rook a1 takes a8: both a-file rights die
    assert.match(chess.fen(), / Kk /);
    const chess2 = new Chess();
    chess2.move("e4"); chess2.move("e5"); chess2.move("Ke2");
    assert.match(chess2.fen(), / kq /);
  });

  test("en passant capture removes the right pawn", () => {
    const chess = new Chess();
    for (const san of ["e4", "a6", "e5", "d5"]) chess.move(san);
    assert.ok(chess.legalMoves().includes("exd6"));
    chess.move("exd6");
    assert.equal(chess.fen().split(" ")[0],
      "rnbqkbnr/1pp1pppp/p2P4/8/8/8/PPPP1PPP/RNBQKBNR");
  });

  test("en-passant pin: capture exposing the king is illegal", () => {
    // bxc6 e.p. removes both pawns from rank 5, uncovering Rh5 on Ka5.
    const ucis = legalUcis("8/8/8/KPp4r/8/8/8/7k w - c6 0 1");
    assert.ok(!ucis.includes("b5c6"));
    assert.ok(ucis.includes("b5b6"));
  });

  test("all four promotions are generated, with SAN", () => {
    const sans = legalSans("k7/4P3/8/8/8/8/8/4K3 w - - 0 1");
    for (const san of ["e8=Q+", "e8=R+", "e8=B", "e8=N"]) {
      assert.ok(sans.includes(san), `missing ${san} in ${sans}`);
    }
  });

  test("checkmate, stalemate and draw detection", () => {
    const fools = new Chess();
    for (const san of ["f3", "e5", "g4", "Qh4#"]) fools.move(san);
    assert.equal(fools.isCheckmate(), true);
    assert.equal(fools.result(), "0-1");
    assert.equal(fools.status().winner, BLACK);

    const stale = new Position("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    assert.equal(gameStatus(stale).stalemate, true);
    assert.equal(gameStatus(stale).result, "1/2-1/2");

    assert.equal(gameStatus(new Position(
      "4k3/8/8/8/8/8/8/2B1K3 w - - 0 1")).insufficientMaterial, true);
    // K+B vs K+B, bishops on the same colour: dead. Opposite: not.
    assert.equal(gameStatus(new Position(
      "4k3/8/8/8/5b2/8/8/2B1K3 w - - 0 1")).insufficientMaterial, true);
    assert.equal(gameStatus(new Position(
      "4k3/8/8/8/4b3/8/8/2B1K3 w - - 0 1")).insufficientMaterial, false);
  });

  test("threefold repetition and fifty-move rule", () => {
    const chess = new Chess();
    for (let i = 0; i < 2; i++) {
      for (const san of ["Nf3", "Nf6", "Ng1", "Ng8"]) chess.move(san);
    }
    assert.equal(chess.status().threefoldRepetition, true);
    assert.equal(chess.isDraw(), true);

    const fifty = new Chess("4k3/8/8/8/8/8/8/4K2R w - - 99 60");
    fifty.move("Rh2");
    assert.equal(fifty.status().fiftyMove, true);
  });

  test("in-check detection", () => {
    const pos = new Position(
      "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3");
    assert.equal(isInCheck(pos), true);
    assert.equal(isInCheck(pos, BLACK), false);
  });
});

describe("SAN / UCI / PGN", () => {
  test("SAN disambiguation by file", () => {
    const sans = legalSans("4k3/8/8/8/8/8/3N1N2/4K3 w - - 0 1");
    assert.ok(sans.includes("Nde4"));
    assert.ok(sans.includes("Nfe4"));
  });

  test("SAN check and mate suffixes", () => {
    const chess = new Chess();
    for (const san of ["e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6"]) chess.move(san);
    const move = chess.move("Qxf7#");
    assert.equal(move.san, "Qxf7#");
    assert.equal(chess.isCheckmate(), true);
  });

  test("SAN parsing is tolerant of 0-0 and missing suffixes", () => {
    const chess = new Chess();
    for (const san of ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"]) chess.move(san);
    assert.equal(chess.move("0-0").san, "O-O");
    assert.throws(() => chess.move("Qh5")); // black to move, queen path blocked
    assert.throws(() => parseSan(new Position(), "Ke2"));
  });

  test("UCI parsing, including promotion and king-captures-rook castling", () => {
    const pos = new Position(KIWIPETE);
    assert.equal(moveToUci(parseUciMove(pos, "e1g1")), "e1g1");
    assert.equal(moveToUci(parseUciMove(pos, "e1h1")), "e1g1");
    const promo = new Position("k7/4P3/8/8/8/8/8/4K3 w - - 0 1");
    assert.equal(moveToSan(promo, parseUciMove(promo, "e7e8n")), "e8=N");
    assert.throws(() => parseUciMove(pos, "e2e5"));
  });

  test("PGN parse: headers, comments, NAGs, variations, result", () => {
    const text = `[Event "Test"]
[Site "TempleOS-paw"]
[White "Osaka"]
[Black "cwel"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 {the Ruy} a6 $1 4. Ba4 Nf6
(4... d6 5. c3) 5. O-O Be7 6. Re1 b5 7. Bb3 d6 1-0
`;
    const game = parsePgn(text);
    assert.equal(game.headers.White, "Osaka");
    assert.equal(game.result, "1-0");
    assert.equal(game.variations, 1);
    assert.deepEqual(game.sans.slice(0, 6),
      ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6"]);
    assert.equal(game.comments[4], "the Ruy");
    const { finalFen } = game.replay();
    assert.match(finalFen, /^r1bqk2r\/2p1bppp\/p1np1n2\/1p2p3\/4P3\/1B3N2\/PPPP1PPP\/RNBQR1K1 w kq -/);
    assert.equal(game.uciMoves()[0], "e2e4");
  });

  test("PGN generation round-trips through the parser", () => {
    const chess = new Chess();
    chess.setHeader("Event", "Roundtrip");
    chess.setHeader("White", "Osaka");
    for (const san of ["d4", "Nf6", "c4", "e6", "Nc3", "Bb4"]) chess.move(san);
    chess.setComment("Nimzo-Indian", 5);
    const pgn = chess.pgn();
    assert.match(pgn, /\[Event "Roundtrip"\]/);
    assert.match(pgn, /3\. Nc3 Bb4 \{Nimzo-Indian\}/);
    const reparsed = Chess.fromPgn(pgn);
    assert.equal(reparsed.fen(), chess.fen());
    assert.deepEqual(reparsed.sans(), chess.sans());
  });

  test("PGN with SetUp/FEN and black to move", () => {
    const chess = Chess.fromPgn(`[SetUp "1"]
[FEN "4k3/8/8/8/8/8/8/4K2R b - - 0 41"]
[Result "*"]

41... Kd7 42. Rh7+ Kc6 *
`);
    assert.equal(chess.sans().length, 3);
    assert.match(chess.pgn(), /41\.\.\. Kd7/);
  });

  test("multiple games in one PGN text", () => {
    const games = parsePgnGames(
      '[Event "A"]\n\n1. e4 e5 *\n\n[Event "B"]\n\n1. d4 d5 1/2-1/2\n');
    assert.equal(games.length, 2);
    assert.equal(games[1].result, "1/2-1/2");
    assert.deepEqual(games[0].sans, ["e4", "e5"]);
  });
});

describe("zobrist and bitboards", () => {
  test("transpositions hash identically", () => {
    const a = new Chess();
    for (const san of ["Nf3", "d5", "d4", "Nf6"]) a.move(san);
    const b = new Chess();
    for (const san of ["d4", "d5", "Nf3", "Nf6"]) b.move(san);
    assert.equal(a.hash(), b.hash());
    assert.equal(a.position.fenKey(), b.position.fenKey());
  });

  test("side to move and castling rights affect the hash", () => {
    const white = new Position(START_FEN);
    const black = new Position(START_FEN.replace(" w ", " b "));
    const noCastle = new Position(START_FEN.replace("KQkq", "-"));
    assert.notEqual(white.hash, black.hash);
    assert.notEqual(white.hash, noCastle.hash);
  });

  test("bitboard primitives", () => {
    assert.equal(popcount(FILE_BB[0]), 8);
    assert.equal(lsb(BIT[17] | BIT[40]), 17);
    assert.equal(msb(BIT[17] | BIT[40]), 40);
    assert.deepEqual(squareList(BIT[0] | BIT[63]), [0, 63]);
    assert.ok(hasBit(FILE_BB[4], 28)); // e4
    assert.match(bitboardToString(BIT[28]), /4 \. \. \. \. 1/);
  });

  test("pawn attack set and sliding attacks respect blockers", () => {
    const pos = new Position();
    const attacks = pawnAttackSet(WHITE, pos.bb[WHITE][1]);
    assert.equal(popcount(attacks), 8); // every square of rank 3 is attacked
    const occ = BIT[27] | BIT[35]; // blockers on d4 and d5
    const rook = slidingAttacks(3, occ | BIT[3], false); // rook d1
    assert.ok(hasBit(rook, 27)); // can capture the blocker
    assert.ok(!hasBit(rook, 35)); // but not jump it
    const all = attackSet(pos, WHITE);
    assert.ok(hasBit(all, 20)); // e3 defended/attacked
  });
});

describe("evaluation and SEE", () => {
  test("start position is near-equal (tempo only)", () => {
    assert.ok(Math.abs(evaluate(new Position())) <= 30);
  });

  test("material dominates: queen up is winning", () => {
    const score = evaluate(new Position("4k3/8/8/8/8/8/8/3QK3 w - - 0 1"));
    assert.ok(score > 700, `score ${score}`);
    const blackUp = evaluate(new Position("3qk3/8/8/8/8/8/8/4K3 w - - 0 1"));
    assert.ok(blackUp < -700, `score ${blackUp}`);
  });

  test("evaluation is mirror-symmetric", () => {
    for (const fen of [START_FEN, KIWIPETE, PERFT_POS_3,
      "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4"]) {
      const pos = new Position(fen);
      assert.equal(evaluate(pos.mirrored()), -evaluate(pos), fen);
    }
  });

  test("advanced passed pawn outscores a home pawn", () => {
    const advanced = evaluate(new Position("4k3/8/4P3/8/8/8/8/4K3 w - - 0 1"));
    const home = evaluate(new Position("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"));
    assert.ok(advanced > home + 40, `${advanced} vs ${home}`);
  });

  test("detailed breakdown sums to the total", () => {
    const detail = evaluateDetailed(new Position(KIWIPETE));
    const sum = Object.values(detail.parts)
      .reduce((acc, part) => acc + part.tapered, 0);
    assert.ok(Math.abs(sum - detail.score) <= 8, `${sum} vs ${detail.score}`);
    assert.ok(detail.phase > 0 && detail.phase <= 24);
  });

  test("win-percent mapping is monotonic and centred", () => {
    assert.ok(Math.abs(centipawnsToWinPercent(0) - 50) < 0.01);
    assert.ok(centipawnsToWinPercent(300) > 70);
    assert.ok(centipawnsToWinPercent(-300) < 30);
  });

  test("SEE: undefended, defended and losing captures", () => {
    const see = (fen, uci) => {
      const pos = new Position(fen);
      return staticExchange(pos, parseUciMove(pos, uci));
    };
    assert.equal(see("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", "e4d5"), 100);
    assert.equal(see("4k3/8/2p5/3p4/4P3/8/8/4K3 w - - 0 1", "e4d5"), 0);
    assert.equal(see("3rk3/8/8/3p4/8/8/8/3QK3 w - - 0 1", "d1d5"), -900);
    assert.equal(see("4k3/8/2p5/3p4/8/4N3/8/4K3 w - - 0 1", "e3d5"), -220);
  });
});

describe("transposition table and time management", () => {
  test("TT store/probe, flags and mate-score ply adjustment", () => {
    const tt = new TranspositionTable(1);
    const hash = 0x123456789abcdefn;
    assert.equal(tt.probe(hash), null);
    tt.store(hash, 5, TT_EXACT, 123, 42, 0);
    assert.deepEqual(tt.probe(hash),
      { depth: 5, flag: TT_EXACT, score: 123, move: 42 });
    // Mate in 3 plies stored at ply 2 reads as mate in 5 plies at ply 4.
    tt.store(hash, 6, TT_LOWER, 100000 - 3, 42, 2);
    assert.equal(tt.probe(hash, 2).score, 100000 - 3);
    assert.equal(tt.probe(hash, 4).score, 100000 - 5);
    tt.clear();
    assert.equal(tt.probe(hash), null);
  });

  test("clock allocation stays inside the remaining time", () => {
    const tm = TimeManager.allocate(WHITE,
      { wtime: 60000, btime: 60000, winc: 1000, movestogo: 20 });
    assert.ok(tm.softMs > 1000 && tm.softMs < 60000 * 0.4);
    assert.ok(tm.hardMs >= tm.softMs && tm.hardMs < 60000);
    const fixed = TimeManager.allocate(BLACK, { movetime: 500 });
    assert.ok(fixed.softMs <= 500 && fixed.hardMs <= 500);
    const depthOnly = TimeManager.allocate(WHITE, { depth: 6 });
    assert.equal(depthOnly.maxDepth, 6);
    assert.equal(depthOnly.softMs, Infinity);
    const lowTime = TimeManager.allocate(WHITE,
      { wtime: 2000, btime: 2000, winc: 0 });
    assert.ok(lowTime.hardMs < 2000);
  });
});

describe("search", () => {
  test("finds mate in 1", () => {
    const result = searchPosition(
      new Position("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1"), { depth: 3 });
    assert.equal(result.bestMoveUci, "a1a8");
    assert.equal(result.scoreType, "mate");
    assert.equal(result.mateIn, 1);
  });

  test("finds mate in 2 (Morphy's Opera mate)", () => {
    // Qb8+ Nxb8 Rd8# — Morphy vs Duke Karl / Count Isouard, Paris 1858.
    const result = searchPosition(
      new Position("4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16"),
      { depth: 4 });
    assert.equal(result.bestMoveUci, "b3b8");
    assert.equal(result.mateIn, 2);
    assert.equal(result.pvUci[0], "b3b8");
  });

  test("wins a hanging queen", () => {
    const result = searchPosition(
      new Position("4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1"), { depth: 3 });
    assert.equal(result.bestMoveUci, "e4d5");
    assert.ok(result.score > 0);
  });

  test("quiescence avoids the poisoned pawn", () => {
    const result = searchPosition(
      new Position("3rk3/8/8/3p4/8/8/8/3QK3 w - - 0 1"), { depth: 3 });
    assert.notEqual(result.bestMoveUci, "d1d5");
  });

  test("start position search returns a sane legal move and PV", () => {
    const pos = new Position();
    const result = searchPosition(pos, { depth: 4 });
    assert.ok(legalUcis(START_FEN).includes(result.bestMoveUci));
    assert.equal(result.depth, 4);
    assert.ok(result.nodes > 100);
    assert.equal(result.pvUci[0], result.bestMoveUci);
    assert.ok(Math.abs(result.score) < 200);
    assert.equal(pos.toFen(), START_FEN); // search leaves position intact
  });

  test("terminal positions: mate and stalemate scores", () => {
    const mated = searchPosition(new Position(
      "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3"),
    { depth: 2 });
    assert.equal(mated.bestMove, 0);
    assert.equal(mated.scoreType, "mate");
    const stale = searchPosition(
      new Position("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1"), { depth: 2 });
    assert.equal(stale.bestMove, 0);
    assert.equal(stale.score, 0);
  });

  test("movetime limit is respected and still returns a move", () => {
    const started = Date.now();
    const result = searchPosition(new Position(KIWIPETE), { movetime: 120 });
    const elapsed = Date.now() - started;
    assert.ok(result.bestMoveUci);
    assert.ok(elapsed < 1500, `took ${elapsed}ms`);
    assert.ok(result.depth >= 1);
  });

  test("node limit stops the search", () => {
    const result = searchPosition(new Position(),
      { depth: 30, nodes: 3000 });
    assert.ok(result.bestMoveUci);
    assert.ok(result.nodes < 20000, `nodes ${result.nodes}`);
  });

  test("MultiPV returns ordered distinct lines", () => {
    const searcher = new Searcher({ hashMb: 4 });
    const lines = searcher.searchMultiPv(new Position(),
      { depth: 3, multipv: 3 });
    assert.equal(lines.length, 3);
    const moves = lines.map((l) => l.bestMoveUci);
    assert.equal(new Set(moves).size, 3);
    assert.ok(lines[0].score >= lines[1].score);
    assert.ok(lines[1].score >= lines[2].score);
  });

  test("search is deterministic with a fresh table", () => {
    const a = searchPosition(new Position(KIWIPETE), { depth: 3 });
    const b = searchPosition(new Position(KIWIPETE), { depth: 3 });
    assert.equal(a.bestMoveUci, b.bestMoveUci);
    assert.equal(a.score, b.score);
    assert.equal(a.nodes, b.nodes);
  });
});

describe("opening book", () => {
  test("book builds, covers the start, and lines are legal", () => {
    const book = new OpeningBook();
    assert.ok(book.lineCount >= 30);
    assert.ok(book.size > 300);
    const entries = book.entriesFor(new Position());
    const ucis = entries.map((e) => e.uci);
    assert.ok(ucis.includes("e2e4"));
    assert.ok(ucis.includes("d2d4"));
    assert.ok(entries[0].weight >= entries[entries.length - 1].weight);
  });

  test("seeded choice is reproducible and legal", () => {
    const book = new OpeningBook();
    const pos = new Position();
    const first = book.choose(pos, { seed: 42 });
    const second = book.choose(pos, { seed: 42 });
    assert.equal(first.uci, second.uci);
    assert.ok(legalUcis(START_FEN).includes(first.uci));
    assert.equal(book.choose(pos, { bestOnly: true }).uci, "e2e4");
    const bare = new Position("4k3/8/8/8/8/8/8/4K3 w - - 0 1");
    assert.equal(book.choose(bare), null);
  });

  test("opening identification by move sequence and position", () => {
    const book = new OpeningBook();
    const najdorf = ["e2e4", "c7c5", "g1f3", "d7d6", "d2d4", "c5d4",
      "f3d4", "g8f6", "b1c3", "a7a6"];
    const identified = book.identify(najdorf);
    assert.match(identified.name, /Najdorf/);
    assert.equal(identified.eco, "B90");
    const chess = new Chess();
    for (const uci of najdorf) chess.move(uci);
    assert.match(book.nameForPosition(chess.position).name, /Najdorf|Sicilian/);
  });

  test("custom lines can be added; illegal lines throw", () => {
    const book = new OpeningBook([]);
    book.addLine({
      name: "Test Opening", eco: "A00", weight: 5,
      moves: ["g2g3", "d7d5", "f1g2"],
    });
    assert.equal(book.choose(new Position(), { bestOnly: true }).uci, "g2g3");
    assert.throws(() => book.addLine({
      name: "Broken", eco: "A00", weight: 1, moves: ["e2e5"],
    }));
  });
});

describe("Chess / Engine / UCI facade", () => {
  test("Chess game: moves, undo, verbose legal moves", () => {
    const chess = new Chess();
    const played = chess.move("e4");
    assert.equal(played.san, "e4");
    assert.equal(played.uci, "e2e4");
    chess.move({ from: "e7", to: "e5" });
    chess.move("g1f3");
    assert.deepEqual(chess.sans(), ["e4", "e5", "Nf3"]);
    assert.equal(chess.turn(), "b");
    const verbose = chess.legalMoves({ verbose: true });
    assert.ok(verbose.every((m) => m.san && m.uci));
    assert.equal(chess.undo().san, "Nf3");
    assert.equal(chess.turn(), "w");
    assert.throws(() => chess.move("Ke3"));
  });

  test("Engine plays a book move, then searches out of book", () => {
    const engine = new Engine({ bookSeed: 7 });
    const bookMove = engine.bestMove(new Chess());
    assert.equal(bookMove.fromBook, true);
    assert.ok(bookMove.san);
    const searched = engine.bestMove(
      "r3k2r/pp1bppbp/2np1np1/8/3NP3/2N1BP2/PPP3PP/R2QKB1R w KQkq - 0 1",
      { depth: 3 });
    assert.equal(searched.fromBook, false);
    assert.ok(searched.bestMoveUci);
    assert.ok(searched.san);
    const noBook = new Engine({ useBook: false });
    assert.equal(noBook.bestMove(START_FEN, { depth: 2 }).fromBook, false);
  });

  test("Engine analysis gives MultiPV lines with SAN PVs", () => {
    const engine = new Engine({ useBook: false });
    const lines = engine.analyze(START_FEN, { depth: 3, multipv: 3 });
    assert.equal(lines.length, 3);
    assert.ok(lines[0].pvSan.length >= 1);
    assert.equal(lines[0].pvSan[0], lines[0].san);
  });

  test("UCI handshake, position, go, options", () => {
    const uci = new UciEngine({ bookSeed: 3 });
    const handshake = uci.handle("uci");
    assert.ok(handshake.includes("uciok"));
    assert.ok(handshake.some((l) => l.startsWith("id name")));
    assert.deepEqual(uci.handle("isready"), ["readyok"]);
    uci.handle("setoption name Hash value 4");
    uci.handle("setoption name UseBook value false");
    uci.handle("position startpos moves e2e4 e7e5 g1f3");
    const reply = uci.handle("go depth 3");
    assert.ok(reply.some((l) => l.startsWith("info depth")));
    const best = reply[reply.length - 1];
    assert.match(best, /^bestmove [a-h][1-8][a-h][1-8][nbrq]?$/);
    uci.handle("position fen 6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
    const mateReply = uci.handle("go depth 3");
    assert.ok(mateReply.includes("bestmove a1a8"));
    assert.ok(mateReply.some((l) => l.includes("score mate 1")));
  });

  test("UCI debug commands: d, perft, eval, book, quit", () => {
    const uci = new UciEngine();
    assert.ok(uci.handle("d").some((l) => l.includes("R N B Q K")));
    const perftLines = uci.handle("perft 2");
    assert.ok(perftLines.includes("Nodes searched: 400"));
    assert.ok(uci.handle("eval")[0].startsWith("score cp"));
    assert.ok(uci.handle("book").some((l) => l.startsWith("e2e4")));
    uci.handle("ucinewgame");
    uci.handle("quit");
    assert.equal(uci.quit, true);
  });

  test("UCI MultiPV option produces multipv info lines", () => {
    const uci = new UciEngine({ useBook: false });
    uci.handle("setoption name MultiPV value 2");
    const reply = uci.handle("go depth 2");
    assert.equal(reply.filter((l) => l.includes("multipv")).length, 2);
    assert.match(reply[reply.length - 1], /^bestmove /);
  });
});
