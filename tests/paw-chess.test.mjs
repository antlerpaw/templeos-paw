// paw-chess.test.mjs — parytet pawlang/games/chess.paw ze starym JS
// (templeos-run6/src/chess: constants/move/board/movegen/perft).
//   node --test tests/paw-chess.test.mjs
// Znane liczby perft (Chess Programming Wiki) sa asertowane wprost,
// a legalnosc/FEN/status porownywane z JS na tych samych pozycjach
// i w losowych partiach (ten sam seed = te same ruchy po obu stronach).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createInterpreter } from "../src/pawlang/index.mjs";

const CHESS_PAW = new URL("../pawlang/games/chess.paw", import.meta.url);
const JS_DIR = new URL("../../templeos-run6/src/chess/", import.meta.url);
const hasJs = existsSync(new URL("board.mjs", JS_DIR));
const js = hasJs ? {
  board: await import(new URL("board.mjs", JS_DIR).href),
  movegen: await import(new URL("movegen.mjs", JS_DIR).href),
  perft: await import(new URL("perft.mjs", JS_DIR).href),
  move: await import(new URL("move.mjs", JS_DIR).href),
  constants: await import(new URL("constants.mjs", JS_DIR).href),
} : null;

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const KIWIPETE = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1";
const POS3 = "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1"; // ep piny
const POS4 = "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1";
const POS5 = "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8";
const POS6 = "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10";

function makeChess(hostExtra = {}) {
  const source = readFileSync(CHESS_PAW, "utf8");
  const calls = [];
  const rec = (name) => (...args) => { calls.push([name, ...args]); };
  const host = {
    maxSteps: 500_000_000, // perft w jednym callValue
    handlers: { key: [], tick: [] },
    print: rec("print"), beep: rec("beep"),
    gfx: { width: 640, height: 480, clear: rec("gfx.clear"),
           rect: rec("gfx.rect"), pixel: rec("gfx.pixel"),
           line: rec("gfx.line"), text: rec("gfx.text") },
    term: { print: rec("term.print"), clear: rec("term.clear") },
    keys: { pressed: () => false, last: () => null },
    timer: { now: () => 0 },
    storage: { get: () => null, set() {}, remove() {} },
    loadModule: (name) => (name === "games/chess" ? source : null),
    ...hostExtra,
  };
  const interp = createInterpreter(host);
  const chess = interp.eval('import * as c from "games/chess"\nc').value;
  const cv = (fn, ...args) => interp.callValue(fn, args);
  return { interp, chess, cv, calls, game: (fen) => cv(chess.create_chess, fen) };
}

test("perft: znane liczby CPW (start/kiwipete/pos3-6)", () => {
  const { cv, game } = makeChess();
  const cases = [
    [START, [[1, 20], [2, 400], [3, 8902], [4, 197281]]],
    [KIWIPETE, [[1, 48], [2, 2039], [3, 97862]]],
    [POS3, [[3, 2812], [4, 43238]]],
    [POS4, [[3, 9467]]],
    [POS5, [[3, 62379]]],
    [POS6, [[3, 89890]]],
  ];
  for (const [fen, depths] of cases) {
    const g = game(fen);
    for (const [depth, expected] of depths) {
      assert.equal(cv(g.perft, depth), expected, `${fen} depth ${depth}`);
    }
    assert.equal(cv(g.fen), fen, "perft nie zostawia sladu (make/unmake)");
    assert.deepEqual(cv(g.history_uci), []);
  }
});

test("perft divide/stats jak JS", { skip: !hasJs && "brak templeos-run6" }, () => {
  const { cv, game } = makeChess();
  const g = game(KIWIPETE);
  const divide = cv(g.perft_divide, 2);
  assert.equal(divide.length, 48);
  assert.equal(divide.reduce((a, d) => a + d.nodes, 0), 2039);
  const jsDivide = js.perft.perftDivide(new js.board.Position(KIWIPETE), 2);
  assert.deepEqual(Object.fromEntries(divide.map((d) => [d.uci, d.nodes])),
    Object.fromEntries(jsDivide));

  const stats = cv(game(START).perft_stats, 3);
  assert.deepEqual([stats.nodes, stats.captures, stats.checks, stats.castles],
    [8902, 34, 12, 0]);
  const kiwi = cv(game(KIWIPETE).perft_stats, 2);
  assert.deepEqual([kiwi.nodes, kiwi.castles, kiwi.en_passants], [2039, 91, 1]);
  const jsStats = js.perft.perftStats(new js.board.Position(KIWIPETE), 2);
  assert.equal(kiwi.captures, jsStats.captures);
  assert.equal(kiwi.checks, jsStats.checks);
  assert.equal(kiwi.checkmates, jsStats.checkmates);
});

const LEGALITY_FENS = [
  START, KIWIPETE, POS3, POS4, POS5, POS6,
  // roszada przez szach / z szacha / zablokowana
  "r3k2r/8/8/8/8/8/5r2/R3K2R w KQkq - 0 1",
  "r3k2r/8/8/8/8/8/4r3/R3K2R w KQkq - 0 1",
  // ep pin: b5xc6 odsłania króla na wieżę h5
  "8/8/8/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
  "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 b - - 0 1",
  // promocje i niedopromocje, bicie z promocją
  "1r2k3/P7/8/8/8/8/7p/4K3 w - - 0 1",
  "4k3/1P6/8/8/8/8/6p1/4K3 b - - 0 1",
  // szach, mat (fool's mate), pat
  "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3",
  "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1",
  // związana figura, podwójny szach
  "4k3/8/8/8/4r3/8/4N3/4K3 w - - 0 1",
  "4k3/8/8/8/1b6/8/3r4/4K3 w - - 0 1",
  // niedostateczny materiał: K+B vs K+B te same pola / różne
  "8/8/4k3/8/8/3BK3/8/5b2 w - - 0 1",
  "8/8/4k3/8/8/3BK3/8/6b1 w - - 0 1",
  "8/8/4k3/8/8/4K3/8/8 w - - 0 1",
];

test("legalnosc: legal_uci w tej samej kolejnosci co JS + status", {
  skip: !hasJs && "brak templeos-run6",
}, () => {
  const { cv, game } = makeChess();
  for (const fen of LEGALITY_FENS) {
    const g = game(fen);
    const pos = new js.board.Position(fen);
    const jsUci = js.movegen.generateLegal(pos).map(js.move.moveToUci);
    assert.deepEqual(cv(g.legal_uci), jsUci, fen);
    assert.deepEqual(cv(g.legal_moves), js.movegen.generateLegal(pos),
      `packed moves ${fen}`);
    assert.equal(cv(g.fen), pos.toFen(), fen);
    const st = cv(g.status);
    const jsSt = js.movegen.gameStatus(pos);
    assert.deepEqual(
      [st.in_check, st.legal_move_count, st.checkmate, st.stalemate,
       st.fifty_move, st.insufficient_material, st.draw, st.over, st.result],
      [jsSt.inCheck, jsSt.legalMoveCount, jsSt.checkmate, jsSt.stalemate,
       jsSt.fiftyMove, jsSt.insufficientMaterial, jsSt.draw, jsSt.over,
       jsSt.result], `status ${fen}`);
    assert.equal(st.winner, jsSt.winner, `winner ${fen}`);
    assert.deepEqual(cv(g.checking_pieces), js.movegen.checkingPieces(pos));
    for (let sq = 0; sq < 64; sq += 7) {
      for (const by of [0, 1]) {
        assert.equal(cv(g.is_square_attacked, sq, by),
          js.movegen.isSquareAttacked(pos, sq, by), `attacked ${fen} ${sq} ${by}`);
        assert.deepEqual(cv(g.attackers_to, sq, by),
          js.movegen.attackersTo(pos, sq, by));
      }
    }
  }
});

test("losowe partie: Paw vs JS krok w krok, potem unmake do startu", {
  skip: !hasJs && "brak templeos-run6",
}, () => {
  const { cv, game } = makeChess();
  // mulberry32 jak w zobrist.mjs — deterministyczny wybor ruchu
  const rng = (seed) => () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (const [fen, seed] of [[START, 1], [START, 42], [KIWIPETE, 7], [POS4, 99]]) {
    const g = game(fen);
    const pos = new js.board.Position(fen);
    const rand = rng(seed);
    let plies = 0;
    for (; plies < 200; plies++) {
      const pawUci = cv(g.legal_uci);
      const jsMoves = js.movegen.generateLegal(pos);
      assert.deepEqual(pawUci, jsMoves.map(js.move.moveToUci),
        `${fen} seed=${seed} ply=${plies}`);
      assert.equal(cv(g.fen), pos.toFen());
      if (pawUci.length === 0) break;
      const pick = Math.floor(rand() * pawUci.length);
      assert.equal(cv(g.make_uci, pawUci[pick]), true);
      pos.makeMove(jsMoves[pick]);
    }
    assert.equal(cv(g.fen), pos.toFen(), "fen po partii");
    assert.equal(cv(g.history_uci).length, plies);
    for (let i = 0; i < plies; i++) { cv(g.unmake); pos.unmakeMove(); }
    assert.equal(cv(g.fen), fen, "unmake wraca do FEN startowego");
    assert.equal(cv(g.fen), pos.toFen());
    assert.deepEqual(cv(g.history_uci), []);
    assert.equal(cv(g.repetition_count), 1);
  }
});

test("FEN: round-trip, bledy jak JS, make_uci nielegalny = false", () => {
  const { cv, game } = makeChess();
  for (const fen of [START, KIWIPETE, POS3, POS5,
    "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq c6 0 2"]) {
    assert.equal(cv(game(fen).fen), fen);
  }
  const bad = [
    "8/8/8/8/8/8/8/8 w - - 0 1",                       // brak kroli
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPP/RNBQKBNR w KQkq - 0 1", // szerokosc
    START.replace(" w ", " x "),                       // kolor
    "P3k3/8/8/8/8/8/8/4K3 w - - 0 1",                  // pion na 8.
    "4k3/4Q3/8/8/8/8/8/4K3 w - - 0 1",                 // strona bez ruchu w szachu
    "4k3/8/8/8/8/8/8/4K3 w K - 0 1",                   // roszada bez wiezy
    "8/8/8/8/8/8/4k3/4K3 w - - 0 1",                   // krolowie obok
    "4k3/8/8/8/8/8/8/4K3 w - e6 0 1",                  // ep bez piona
    "not a fen",
  ];
  for (const fen of bad) {
    assert.throws(() => game(fen), /invalid|expected/, fen);
    if (hasJs) assert.throws(() => new js.board.Position(fen), undefined, fen);
  }
  const g = game(START);
  assert.equal(cv(g.make_uci, "e2e5"), false);
  assert.equal(cv(g.make_uci, "e7e5"), false); // nie ta strona
  assert.equal(cv(g.fen), START);
  assert.throws(() => cv(g.make_uci, "e9e4"), /invalid UCI/);
  assert.equal(cv(g.make_uci, "e2e4"), true);
  assert.equal(cv(g.make_uci, "e7e5"), true);
  assert.equal(cv(g.fen),
    "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2");
});

test("roszada/ep/promocja/powtorzenia/50 ruchow", () => {
  const { cv, game } = makeChess();
  const g = game(START);
  for (const uci of ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6", "e1g1"]) {
    assert.equal(cv(g.make_uci, uci), true, uci);
  }
  assert.match(cv(g.fen), /RNBQ1RK1 b kq -/);

  const ep = game(START);
  for (const uci of ["e2e4", "a7a6", "e4e5", "d7d5", "e5d6"]) {
    assert.equal(cv(ep.make_uci, uci), true, uci);
  }
  assert.match(cv(ep.fen), /p2P4/); // pion z d5 zniknal
  cv(ep.unmake);
  assert.match(cv(ep.fen), /3pP3/); // i wraca po unmake

  const promo = game("1r2k3/P7/8/8/8/8/8/4K3 w - - 0 1");
  assert.deepEqual(cv(promo.legal_uci).filter((u) => u.startsWith("a7")),
    ["a7b8q", "a7b8n", "a7b8r", "a7b8b", "a7a8q", "a7a8n", "a7a8r", "a7a8b"]);
  assert.equal(cv(promo.make_uci, "a7b8n"), true);
  assert.match(cv(promo.fen), /^1N2k3/);

  const rep = game(START);
  for (let i = 0; i < 2; i++) {
    for (const uci of ["g1f3", "g8f6", "f3g1", "f6g8"]) {
      assert.equal(cv(rep.make_uci, uci), true, uci);
    }
  }
  assert.equal(cv(rep.repetition_count), 3);
  assert.equal(cv(rep.status).threefold_repetition, true);
  assert.equal(cv(rep.status).result, "1/2-1/2");

  const fifty = game("8/8/4k3/8/8/3RK3/8/8 w - - 99 60");
  assert.equal(cv(fifty.make_uci, "d3d4"), true);
  assert.equal(cv(fifty.status).fifty_move, true);
});

test("packed move + describe jak move.mjs", { skip: !hasJs && "brak JS" }, () => {
  const { chess, cv, game } = makeChess();
  for (const [from, to, promo, flags] of [[12, 28, 0, 2], [4, 6, 0, 8],
      [48, 57, 5, 1], [36, 43, 0, 5]]) {
    const packed = cv(chess.encode_move, from, to, promo, flags);
    assert.equal(packed, js.move.encodeMove(from, to, promo, flags));
    assert.equal(cv(chess.move_to_uci, packed),
      js.move.moveToUci(packed));
    assert.deepEqual(cv(chess.parse_uci, cv(chess.move_to_uci, packed)),
      js.move.parseUci(js.move.moveToUci(packed)));
  }
  const g = game(KIWIPETE);
  const pos = new js.board.Position(KIWIPETE);
  for (const move of cv(g.legal_moves)) {
    const d = cv(g.describe, move);
    const jd = js.move.describeMove(pos, move);
    assert.deepEqual(
      [d.from, d.to, d.from_name, d.to_name, d.piece, d.color, d.captured,
       d.promotion, d.capture, d.en_passant, d.double_push, d.castle, d.uci],
      [jd.from, jd.to, jd.fromName, jd.toName, jd.piece, jd.color,
       jd.captured, jd.promotion, jd.capture, jd.enPassant, jd.doublePush,
       jd.castle, jd.uci]);
  }
});

test("draw: gfx rysuje plansze, figury, zaznaczenie i cele", () => {
  const { cv, game, calls } = makeChess();
  const g = game(START);
  cv(g.draw, 48, 64, 16, 12, [20, 28]); // e2 zaznaczone, cele e3/e4
  const rects = calls.filter((c) => c[0] === "gfx.rect");
  const texts = calls.filter((c) => c[0] === "gfx.text");
  assert.ok(rects.length >= 64, `pola: ${rects.length}`);
  assert.ok(rects.some((c) => c[5] === 14), "zaznaczenie kolorem 14");
  assert.ok(rects.some((c) => c[5] === 10), "cel kolorem 10");
  assert.ok(texts.some((c) => c[3] === "♔"), "bialy krol symbolem");
  assert.ok(texts.some((c) => c[3] === "♚"), "czarny krol symbolem");
  assert.ok(texts.some((c) => c[3] === "♙"), "bialy pion symbolem");
  assert.ok(texts.some((c) => c[3] === "♟"), "czarny pion symbolem");
  // chess-BLK #1720: canvas nie dubluje statusu po angielsku (DOM PL
  // jest zrodlem) i nie zaslania plikow a-h
  assert.ok(!texts.some((c) => /to move|checkmate|stalemate/.test(String(c[3]))),
    "brak EN statusu na canvasie");
  for (const f of "abcdefgh") {
    assert.ok(texts.some((c) => c[3] === f), `plik ${f}`);
  }
  assert.equal(calls[0][0], "gfx.clear");
});
