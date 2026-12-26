// TempleOS-paw chess engine — public entry point.
//
// Layers:
//   constants / move / bitboard / zobrist   representation primitives
//   board                                   Position (mailbox+bitboards)
//   movegen / perft                         legal move generation
//   san / pgn                               notation
//   evaluate / see                          static evaluation
//   tt / time / search                      alpha-beta search
//   book                                    opening book
//   engine / uci                            Chess game, Engine, UCI protocol

export * from "./constants.mjs";
export * from "./move.mjs";
export * from "./bitboard.mjs";
export * from "./zobrist.mjs";
export { Position } from "./board.mjs";
export * from "./movegen.mjs";
export * from "./perft.mjs";
export * from "./san.mjs";
export * from "./pgn.mjs";
export * from "./evaluate.mjs";
export * from "./see.mjs";
export * from "./tt.mjs";
export * from "./time.mjs";
export { Searcher, searchPosition } from "./search.mjs";
export { OpeningBook, OPENING_LINES, defaultBook, positionKey } from "./book.mjs";
export { Chess, Engine } from "./engine.mjs";
export { UciEngine, ENGINE_NAME, ENGINE_AUTHOR } from "./uci.mjs";
