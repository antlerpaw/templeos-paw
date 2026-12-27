// PawScheme public API: build an interpreter (core primitives + R7RS-lite
// stdlib + a Scheme prelude of derived macros and helpers), run source,
// compile to bytecode, run the VM, format code and drive a REPL.
import { Interpreter } from "./eval.mjs";
import { installCore } from "./primitives.mjs";
import { installStdlib } from "./stdlib.mjs";
import { StringInputPort, StringOutputPort } from "./ports.mjs";
import { Env } from "./env.mjs";
import { writeDatum, VOID } from "./values.mjs";
export const VERSION = "24.0";
export const FEATURES = [
  "paw-scheme", "r7rs", "exact-closed", "ieee-float", "full-unicode",
];
export const PRELUDE = `
(define (identity x) x)
(define (const x) (lambda args x))
(define (compose . fs)
  (if (null? fs)
      identity
      (let loop ((fs fs))
        (if (null? (cdr fs))
            (car fs)
            (let ((f (car fs)) (rest (loop (cdr fs))))
              (lambda args (f (apply rest args))))))))
(define (curry f . preset)
  (lambda args (apply f (append preset args))))
(define (flip f) (lambda (a b) (f b a)))
(define (negate pred)
  (lambda args (not (apply pred args))))
(define (sum lst) (fold-left + 0 lst))
(define (product lst) (fold-left * 1 lst))
(define (average lst) (/ (sum lst) (length lst)))
(define (clamp x lo hi) (max lo (min hi x)))
(define (sign x) (cond ((positive? x) 1) ((negative? x) -1) (else 0)))
(define (unfold stop? mapper next seed)
  (let loop ((seed seed) (acc '()))
    (if (stop? seed)
        (reverse acc)
        (loop (next seed) (cons (mapper seed) acc)))))
(define (tabulate n f) (map f (iota n)))
(define (string-null? s) (zero? (string-length s)))
(define (list-null? lst) (null? lst))
(define (singleton? lst) (and (pair? lst) (null? (cdr lst))))
(define (second lst) (cadr lst))
(define (third lst) (caddr lst))
(define (fourth lst) (cadddr lst))
(define (assoc-ref alist key default)
  (let ((hit (assoc key alist)))
    (if hit (cdr hit) default)))
(define (group-by key-fn lst)
  (fold-left
   (lambda (acc item)
     (let ((key (key-fn item)))
       (let ((hit (assoc key acc)))
         (if hit
             (begin (set-cdr! hit (append (cdr hit) (list item))) acc)
             (cons (cons key (list item)) acc)))))
   '() lst))
(define (partition pred lst)
  (let loop ((lst lst) (yes '()) (no '()))
    (cond ((null? lst) (values (reverse yes) (reverse no)))
          ((pred (car lst)) (loop (cdr lst) (cons (car lst) yes) no))
          (else (loop (cdr lst) yes (cons (car lst) no))))))
(define-syntax swap!
  (syntax-rules ()
    ((_ a b) (let ((tmp a)) (set! a b) (set! b tmp)))))
(define-syntax inc!
  (syntax-rules ()
    ((_ place) (set! place (+ place 1)))
    ((_ place delta) (set! place (+ place delta)))))
(define-syntax dec!
  (syntax-rules ()
    ((_ place) (set! place (- place 1)))
    ((_ place delta) (set! place (- place delta)))))
(define-syntax push!
  (syntax-rules ()
    ((_ place value) (set! place (cons value place)))))
(define-syntax pop!
  (syntax-rules ()
    ((_ place)
     (let ((top (car place)))
       (set! place (cdr place))
       top))))
(define-syntax dotimes
  (syntax-rules ()
    ((_ (var count) body ...)
     (let loop ((var 0))
       (when (< var count)
         body ...
         (loop (+ var 1)))))))
(define-syntax dolist
  (syntax-rules ()
    ((_ (var lst) body ...)
     (for-each (lambda (var) body ...) lst))))
(define-syntax assert
  (syntax-rules ()
    ((_ test)
     (if test #t (error "assertion failed" 'test)))
    ((_ test message)
     (if test #t (error message 'test)))))
(define-syntax define-macro
  (syntax-rules ()
    ((_ (name . args) body ...)
     (define-syntax name
       (er-macro-transformer
        (lambda (expr rename compare)
          (apply (lambda args body ...) (cdr expr))))))
    ((_ name transformer)
     (define-syntax name (er-macro-transformer transformer)))))
(define-syntax let1
  (syntax-rules ()
    ((_ var value body ...)
     (let ((var value)) body ...))))
(define-syntax if-let
  (syntax-rules ()
    ((_ (var test) then else)
     (let ((var test)) (if var then else)))))
(define-syntax begin0
  (syntax-rules ()
    ((_ first rest ...)
     (let ((result first)) rest ... result))))
`;
export function makeInterpreter(opts = {}) {
  const interp = new Interpreter(opts);
  interp.currentInput = new StringInputPort(opts.stdin || "");
  interp.currentOutput = new StringOutputPort();
  interp.currentError = new StringOutputPort();
  installCore(interp);
  installStdlib(interp);
  interp.makeEnvironment = (kind) => {
    if (kind === "null") {
      return new Env(null, "null");
    }
    const fresh = makeInterpreter({ ...opts, stdin: "" });
    return fresh.globalEnv;
  };
  if (opts.prelude !== false) {
    interp.run(PRELUDE);
    interp.currentOutput.chunks = [];
  }
  return interp;
}
export function runScheme(source, opts = {}) {
  const interp = makeInterpreter(opts);
  const value = interp.run(source);
  return {
    value,
    printed: writeDatum(value),
    output: interp.currentOutput.getString(),
    interp,
  };
}
export function evalToString(source, opts = {}) {
  return runScheme(source, opts).printed;
}
export { Interpreter } from "./eval.mjs";
export { Env } from "./env.mjs";
export * from "./values.mjs";
export * from "./reader.mjs";
export * from "./numbers.mjs";
export * from "./expand.mjs";
export * from "./ports.mjs";
export * from "./records.mjs";
export * from "./bytecode.mjs";
export * from "./vm.mjs";
export * from "./format.mjs";
export { applyProc, evalC, expandOnce, ExitException } from "./eval.mjs";
export { VOID };
