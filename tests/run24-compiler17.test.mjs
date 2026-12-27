import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  makeInterpreter, runScheme, writeDatum, parseOne, parseAll, intern,
  isPair, differential, differentialSuite, runVM, compileProgram,
  disassemble, codeStats, formatSource, formatDatum, Repl, expandOnce,
  optimizeDatum, computeIndent, SchemeError,
} from "../src/compiler17/index.mjs";
function ev(source, opts) {
  const interp = makeInterpreter(opts);
  return writeDatum(interp.run(source));
}
function evAll(source, opts) {
  const interp = makeInterpreter(opts);
  const value = interp.run(source);
  return { printed: writeDatum(value), output: interp.currentOutput.getString(), interp };
}
describe("reader", () => {
  test("atoms and lists", () => {
    assert.equal(ev("42"), "42");
    assert.equal(ev("-17"), "-17");
    assert.equal(ev("#t"), "#t");
    assert.equal(ev("#false"), "#f");
    assert.equal(ev("'(1 2 . 3)"), "(1 2 . 3)");
    assert.equal(ev("'()"), "()");
    assert.equal(ev("[+ 1 2]"), "3");
    assert.equal(ev("'symbol"), "symbol");
  });
  test("numbers: radix, rational, complex, inexact", () => {
    assert.equal(ev("#x1f"), "31");
    assert.equal(ev("#b1010"), "10");
    assert.equal(ev("#o17"), "15");
    assert.equal(ev("#e1.5"), "3/2");
    assert.equal(ev("3/4"), "3/4");
    assert.equal(ev("2+3i"), "2+3i");
    assert.equal(ev("+inf.0"), "+inf.0");
    assert.equal(ev("(nan? +nan.0)"), "#t");
    assert.equal(ev("1e3"), "1000");
  });
  test("strings, chars, escapes", () => {
    assert.equal(ev('"hello"'), '"hello"');
    assert.equal(ev(String.raw` "a\nb" `), String.raw`"a\nb"`);
    assert.equal(ev(String.raw`#\a`), String.raw`#\a`);
    assert.equal(ev(String.raw`#\space`), String.raw`#\space`);
    assert.equal(ev(String.raw`(char->integer #\A)`), "65");
    assert.equal(ev(String.raw`(integer->char 955)`), String.raw`#\λ`);
  });
  test("vectors and bytevectors", () => {
    assert.equal(ev("#(1 2 3)"), "#(1 2 3)");
    assert.equal(ev("#u8(1 2 255)"), "#u8(1 2 255)");
    assert.equal(ev("(vector-ref #(a b c) 1)"), "b");
  });
  test("comments: line, block nested, datum", () => {
    assert.equal(ev("; comment\n7"), "7");
    assert.equal(ev("#| outer #| inner |# still |# 8"), "8");
    assert.equal(ev("#;(+ 1 2) 9"), "9");
    assert.equal(ev("(+ 1 #;99 2)"), "3");
  });
  test("quote syntax and bar symbols", () => {
    assert.equal(ev("''a"), "(quote a)");
    assert.equal(ev("'|hello world|"), "|hello world|");
    assert.equal(ev("(symbol->string '|a b|)"), '"a b"');
  });
  test("shared structure labels", () => {
    const datum = parseOne("#1=(a . #1#)");
    assert.ok(isPair(datum));
    assert.equal(datum.cdr, datum);
    assert.equal(ev("(let ((x (list 1))) (write-shared (list x x)) (newline))"), "#<void>");
  });
  test("reader errors carry position", () => {
    assert.throws(() => parseAll("(define x"), /unterminated list/);
    assert.throws(() => parseAll('"abc'), /unterminated string/);
    assert.throws(() => parseAll(")"), /unexpected/);
  });
});
describe("evaluator core", () => {
  test("arithmetic and define", () => {
    assert.equal(ev("(+ 1 2 3 4)"), "10");
    assert.equal(ev("(- 10 1 2)"), "7");
    assert.equal(ev("(- 5)"), "-5");
    assert.equal(ev("(/ 1 2)"), "1/2");
    assert.equal(ev("(define x 5) (* x x)"), "25");
    assert.equal(ev("(define (square x) (* x x)) (square 9)"), "81");
  });
  test("closures capture and mutate", () => {
    const src = `(define (make-counter)
                   (let ((n 0)) (lambda () (set! n (+ n 1)) n)))
                 (define c1 (make-counter))
                 (define c2 (make-counter))
                 (list (c1) (c1) (c2) (c1))`;
    assert.equal(ev(src), "(1 2 1 3)");
  });
  test("rest arguments and apply", () => {
    assert.equal(ev("((lambda args (length args)) 1 2 3)"), "3");
    assert.equal(ev("((lambda (a . rest) rest) 1 2 3)"), "(2 3)");
    assert.equal(ev("(apply + 1 2 '(3 4))"), "10");
    assert.equal(ev("(apply string-append '(\"a\" \"b\"))"), '"ab"');
  });
  test("let, let*, letrec, named let", () => {
    assert.equal(ev("(let ((x 2) (y 3)) (* x y))"), "6");
    assert.equal(ev("(let* ((x 2) (y (* x 3))) y)"), "6");
    assert.equal(ev(`(letrec ((even? (lambda (n) (if (= n 0) #t (odd? (- n 1)))))
                              (odd? (lambda (n) (if (= n 0) #f (even? (- n 1))))))
                       (even? 10))`), "#t");
    assert.equal(ev("(let loop ((n 5) (acc 1)) (if (= n 0) acc (loop (- n 1) (* acc n))))"), "120");
  });
  test("internal defines", () => {
    const src = `(define (f x)
                   (define (helper y) (* y 2))
                   (define z 10)
                   (+ (helper x) z))
                 (f 5)`;
    assert.equal(ev(src), "20");
  });
  test("cond, case, and, or, when, unless, do", () => {
    assert.equal(ev("(cond ((> 3 2) 'greater) (else 'less))"), "greater");
    assert.equal(ev("(cond ((assoc 'b '((a . 1) (b . 2))) => cdr) (else #f))"), "2");
    assert.equal(ev("(case (* 2 3) ((2 3 5 7) 'prime) ((1 4 6 8 9) 'composite))"), "composite");
    assert.equal(ev("(and 1 2 3)"), "3");
    assert.equal(ev("(and 1 #f 3)"), "#f");
    assert.equal(ev("(or #f #f 7)"), "7");
    assert.equal(ev("(when #t 1 2)"), "2");
    assert.equal(ev("(unless #t 1)"), "#<void>");
    assert.equal(ev("(do ((i 0 (+ i 1)) (s 0 (+ s i))) ((= i 5) s))"), "10");
  });
  test("quasiquote with splicing and nesting", () => {
    assert.equal(ev("`(a ,(+ 1 2) ,@(list 4 5))"), "(a 3 4 5)");
    assert.equal(ev("`(a `(b ,(+ 1 2) ,,(+ 3 4)))"), "(a (quasiquote (b (unquote (+ 1 2)) (unquote 7))))");
    assert.equal(ev("`#(1 ,(+ 1 1) 3)"), "#(1 2 3)");
  });
  test("case-lambda", () => {
    const src = `(define f (case-lambda (() 0) ((x) x) ((x y) (+ x y)) (args (length args))))
                 (list (f) (f 1) (f 1 2) (f 1 2 3 4))`;
    assert.equal(ev(src), "(0 1 3 4)");
  });
  test("errors: unbound, arity, not a procedure", () => {
    assert.throws(() => ev("no-such-variable"), /unbound variable/);
    assert.throws(() => ev("((lambda (x) x) 1 2)"), /expected 1 arguments/);
    assert.throws(() => ev("(1 2)"), /not a procedure/);
    assert.throws(() => ev("(set! unbound-var 1)"), /unbound variable/);
  });
});
describe("tail calls and continuations", () => {
  test("deep tail recursion does not overflow", () => {
    assert.equal(
      ev("(let loop ((n 200000) (acc 0)) (if (= n 0) acc (loop (- n 1) (+ acc 1))))"),
      "200000");
  });
  test("deep non-tail recursion via CPS", () => {
    assert.equal(
      ev("(define (sum n) (if (= n 0) 0 (+ n (sum (- n 1))))) (sum 50000)"),
      "1250025000");
  });
  test("mutual tail recursion", () => {
    const src = `(define (ev? n) (if (= n 0) #t (od? (- n 1))))
                 (define (od? n) (if (= n 0) #f (ev? (- n 1))))
                 (ev? 100001)`;
    assert.equal(ev(src), "#f");
  });
  test("call/cc escape", () => {
    assert.equal(ev("(+ 1 (call/cc (lambda (k) (+ 2 (k 40)))))"), "41");
    assert.equal(ev("(call-with-current-continuation (lambda (k) (k 'done)))"), "done");
  });
  test("call/cc re-entry: generator", () => {
    const src = `(define return #f)
                 (define resume #f)
                 (define (gen)
                   (let loop ((n 0))
                     (call/cc (lambda (k) (set! resume k) (return n)))
                     (loop (+ n 1))))
                 (define (next)
                   (call/cc (lambda (k)
                              (set! return k)
                              (if resume (resume #f) (gen)))))
                 (list (next) (next) (next) (next))`;
    assert.equal(ev(src), "(0 1 2 3)");
  });
  test("dynamic-wind normal and escape paths", () => {
    const normal = evAll(`(dynamic-wind (lambda () (display "in "))
                                         (lambda () 7)
                                         (lambda () (display "out")))`);
    assert.equal(normal.printed, "7");
    assert.equal(normal.output, "in out");
    const escape = `(define log '())
                    (define (push x) (set! log (append log (list x))))
                    (call/cc (lambda (escape)
                               (dynamic-wind (lambda () (push 'in))
                                             (lambda () (escape 42))
                                             (lambda () (push 'out)))))
                    log`;
    assert.equal(ev(escape), "(in out)");
  });
  test("multiple values", () => {
    assert.equal(ev("(call-with-values (lambda () (values 3 4)) +)"), "7");
    assert.equal(ev("(let-values (((a b) (values 1 2)) ((c) 3)) (+ a b c))"), "6");
    assert.equal(ev("(let*-values (((a) 1) ((b) (+ a 1))) b)"), "2");
    assert.equal(ev("(define-values (x y) (values 10 20)) (+ x y)"), "30");
    assert.equal(ev("(receive (a b) (values 5 6) (* a b))"), "30");
    assert.equal(ev("(call-with-values (lambda () (values)) (lambda () 'none))"), "none");
  });
});
describe("macros", () => {
  test("syntax-rules basics and ellipsis", () => {
    const src = `(define-syntax my-list
                   (syntax-rules () ((_ x ...) (list x ...))))
                 (my-list 1 2 3)`;
    assert.equal(ev(src), "(1 2 3)");
    const nested = `(define-syntax pairs
                      (syntax-rules () ((_ (a b) ...) (list (cons a b) ...))))
                    (pairs (1 2) (3 4))`;
    assert.equal(ev(nested), "((1 . 2) (3 . 4))");
  });
  test("syntax-rules literals", () => {
    const src = `(define-syntax describe
                   (syntax-rules (else)
                     ((_ else) 'fallback)
                     ((_ x) x)))
                 (list (describe else) (describe 5))`;
    assert.equal(ev(src), "(fallback 5)");
  });
  test("hygiene: introduced binder does not capture", () => {
    const src = `(define-syntax my-or
                   (syntax-rules ()
                     ((_) #f)
                     ((_ e) e)
                     ((_ e1 e2 ...)
                      (let ((tmp e1)) (if tmp tmp (my-or e2 ...))))))
                 (let ((tmp 5)) (my-or #f tmp))`;
    assert.equal(ev(src), "5");
    assert.equal(ev("(define a 1) (define b 2) (swap! a b) (list a b)"), "(2 1)");
    assert.equal(ev("(let ((tmp 99)) (define x 1) (define y 2) (swap! x y) (list x y tmp))"),
      "(2 1 99)");
  });
  test("let-syntax and letrec-syntax", () => {
    assert.equal(ev(`(let-syntax ((twice (syntax-rules () ((_ e) (+ e e)))))
                       (twice 21))`), "42");
    assert.equal(ev(`(letrec-syntax
                       ((my-and (syntax-rules ()
                                  ((_) #t)
                                  ((_ e) e)
                                  ((_ e1 e2 ...) (if e1 (my-and e2 ...) #f)))))
                       (my-and 1 2 3))`), "3");
  });
  test("explicit renaming via define-macro", () => {
    const src = `(define-macro (when2 test . body)
                   \`(if ,test (begin ,@body) #f))
                 (list (when2 #t 1 2) (when2 #f 1))`;
    assert.equal(ev(src), "(2 #f)");
  });
  test("prelude macros", () => {
    assert.equal(ev("(define total 0) (dotimes (i 5) (inc! total i)) total"), "10");
    assert.equal(ev("(define lst '()) (push! lst 1) (push! lst 2) (list (pop! lst) lst)"),
      "(2 (1))");
    assert.equal(ev("(begin0 1 2 3)"), "1");
    assert.equal(ev("(assert (= 1 1))"), "#t");
    assert.throws(() => ev("(assert (= 1 2))"), /assertion failed/);
  });
  test("macro expansion inspection", () => {
    const interp = makeInterpreter();
    interp.run("(define-syntax twice (syntax-rules () ((_ e) (+ e e))))");
    assert.equal(writeDatum(expandOnce(interp, parseOne("(twice 3)"))), "(+ 3 3)");
  });
});
describe("exceptions, parameters, promises", () => {
  test("raise and with-exception-handler", () => {
    assert.equal(ev("(with-exception-handler (lambda (e) (* e 2)) (lambda () (raise-continuable 21)))"), "42");
    assert.throws(() => ev("(raise 'boom)"), /uncaught exception/);
    assert.throws(
      () => ev("(with-exception-handler (lambda (e) 'handled) (lambda () (raise 'x) 'after))"),
      /handler returned/);
  });
  test("guard", () => {
    assert.equal(ev("(guard (e ((number? e) 'num) (else 'other)) (raise 5))"), "num");
    assert.equal(ev("(guard (e (#t (error-object-message e))) (error \"boom\" 1 2))"), '"boom"');
    assert.throws(() => ev("(guard (e ((string? e) 'str)) (raise 5))"), /uncaught/);
    assert.equal(ev("(guard (e (else 'caught)) (+ 1 2))"), "3");
  });
  test("error objects", () => {
    assert.equal(ev("(guard (e (#t (list (error-object? e) (error-object-irritants e)))) (error \"x\" 1 2))"),
      "(#t (1 2))");
  });
  test("parameters and parameterize", () => {
    const src = `(define p (make-parameter 10))
                 (list (p) (parameterize ((p 20)) (p)) (p))`;
    assert.equal(ev(src), "(10 20 10)");
    const conv = `(define p (make-parameter 1 (lambda (x) (* x 2))))
                  (parameterize ((p 5)) (p))`;
    assert.equal(ev(conv), "10");
  });
  test("promises: delay, force, memoization", () => {
    const src = `(define count 0)
                 (define p (delay (begin (set! count (+ count 1)) 42)))
                 (list (force p) (force p) count)`;
    assert.equal(ev(src), "(42 42 1)");
    assert.equal(ev("(force (delay-force (delay (+ 1 2))))"), "3");
    assert.equal(ev("(promise? (delay 1))"), "#t");
  });
});
describe("records", () => {
  test("define-record-type full cycle", () => {
    const src = `(define-record-type point
                   (make-point x y)
                   point?
                   (x point-x)
                   (y point-y set-point-y!))
                 (define p (make-point 3 4))
                 (set-point-y! p 10)
                 (list (point? p) (point-x p) (point-y p) (point? '(1 2)))`;
    assert.equal(ev(src), "(#t 3 10 #f)");
  });
  test("partial constructor and inspection", () => {
    const src = `(define-record-type pair2
                   (make-pair2 a)
                   pair2?
                   (a pair2-a)
                   (b pair2-b))
                 (define p (make-pair2 1))
                 (list (pair2-a p) (record? p) (record-type-name p))`;
    assert.equal(ev(src), "(1 #t pair2)");
  });
  test("record equality and printing", () => {
    const src = `(define-record-type box (make-box v) box? (v box-v))
                 (list (equal? (make-box 1) (make-box 1))
                       (equal? (make-box 1) (make-box 2)))`;
    assert.equal(ev(src), "(#t #f)");
  });
});
describe("numbers", () => {
  test("exact rational arithmetic", () => {
    assert.equal(ev("(+ 1/3 1/6)"), "1/2");
    assert.equal(ev("(* 2/3 3/4)"), "1/2");
    assert.equal(ev("(numerator 6/4)"), "3");
    assert.equal(ev("(denominator 6/4)"), "2");
    assert.equal(ev("(exact? 1/2)"), "#t");
    assert.equal(ev("(rationalize 3/10 1/10)"), "1/3");
  });
  test("big exact integers", () => {
    assert.equal(ev("(define (fact n) (if (= n 0) 1 (* n (fact (- n 1))))) (fact 25)"),
      "15511210043330985984000000");
    assert.equal(ev("(expt 2 100)"), "1267650600228229401496703205376");
  });
  test("complex arithmetic", () => {
    assert.equal(ev("(* 2+3i 1-1i)"), "5+1i");
    assert.equal(ev("(make-rectangular 3 4)"), "3+4i");
    assert.equal(ev("(real-part 3+4i)"), "3");
    assert.equal(ev("(imag-part 3+4i)"), "4");
    assert.equal(ev("(magnitude 3+4i)"), "5");
  });
  test("division family", () => {
    assert.equal(ev("(quotient -7 2)"), "-3");
    assert.equal(ev("(remainder -7 2)"), "-1");
    assert.equal(ev("(modulo -7 2)"), "1");
    assert.equal(ev("(floor-quotient -7 2)"), "-4");
    assert.equal(ev("(call-with-values (lambda () (floor/ 7 2)) list)"), "(3 1)");
    assert.equal(ev("(gcd 12 18 30)"), "6");
    assert.equal(ev("(lcm 4 6)"), "12");
  });
  test("rounding and comparison chains", () => {
    assert.equal(ev("(floor -1.5)"), "-2");
    assert.equal(ev("(ceiling -1.5)"), "-1");
    assert.equal(ev("(round 2.5)"), "2");
    assert.equal(ev("(round 3.5)"), "4");
    assert.equal(ev("(< 1 2 3)"), "#t");
    assert.equal(ev("(<= 1 1 2)"), "#t");
    assert.equal(ev("(max 1 5 3)"), "5");
    assert.equal(ev("(sqrt 16)"), "4");
    assert.equal(ev("(call-with-values (lambda () (exact-integer-sqrt 17)) list)"), "(4 1)");
  });
  test("number conversion", () => {
    assert.equal(ev("(number->string 255 16)"), '"ff"');
    assert.equal(ev('(string->number "ff" 16)'), "255");
    assert.equal(ev('(string->number "hello")'), "#f");
    assert.equal(ev("(exact 1.5)"), "3/2");
    assert.equal(ev("(inexact 1/2)"), "0.5");
  });
});
describe("strings, chars, vectors, bytevectors", () => {
  test("mutable strings", () => {
    const src = `(define s (string-copy "hello"))
                 (string-set! s 0 #\\H)
                 (list s (string-length s) (string-ref s 1))`;
    assert.equal(ev(src), '("Hello" 5 #\\e)');
    assert.equal(ev('(string-append "a" "b" "c")'), '"abc"');
    assert.equal(ev('(substring "hello" 1 3)'), '"el"');
    assert.equal(ev('(string-upcase "aBc")'), '"ABC"');
    assert.equal(ev('(string-split "a,b,c" ",")'), '("a" "b" "c")');
    assert.equal(ev('(string-join (list "a" "b") "-")'), '"a-b"');
    assert.equal(ev('(string-map char-upcase "abc")'), '"ABC"');
    assert.equal(ev('(string->list "ab")'), "(#\\a #\\b)");
  });
  test("vectors", () => {
    assert.equal(ev("(vector-map + #(1 2) #(10 20))"), "#(11 22)");
    assert.equal(ev("(define v (make-vector 3 0)) (vector-set! v 1 9) v"), "#(0 9 0)");
    assert.equal(ev("(list->vector '(1 2))"), "#(1 2)");
    assert.equal(ev("(vector->list #(1 2))"), "(1 2)");
    assert.equal(ev("(vector-append #(1) #(2 3))"), "#(1 2 3)");
  });
  test("bytevectors and utf8", () => {
    assert.equal(ev("(bytevector-u8-ref #u8(9 8 7) 1)"), "8");
    assert.equal(ev('(utf8->string (string->utf8 "héllo"))'), '"héllo"');
    assert.equal(ev("(bytevector-append #u8(1) #u8(2))"), "#u8(1 2)");
  });
  test("char predicates", () => {
    assert.equal(ev("(char-alphabetic? #\\a)"), "#t");
    assert.equal(ev("(char-numeric? #\\5)"), "#t");
    assert.equal(ev("(char-whitespace? #\\space)"), "#t");
    assert.equal(ev("(digit-value #\\7)"), "7");
  });
});
describe("lists and higher-order stdlib", () => {
  test("map, filter, fold, any, every", () => {
    assert.equal(ev("(map (lambda (x) (* x x)) (iota 5))"), "(0 1 4 9 16)");
    assert.equal(ev("(map + '(1 2 3) '(10 20 30))"), "(11 22 33)");
    assert.equal(ev("(filter even? (iota 10))"), "(0 2 4 6 8)");
    assert.equal(ev("(fold-left + 0 '(1 2 3 4))"), "10");
    assert.equal(ev("(fold-right cons '() '(1 2 3))"), "(1 2 3)");
    assert.equal(ev("(any odd? '(2 4 5))"), "#t");
    assert.equal(ev("(every even? '(2 4 6))"), "#t");
    assert.equal(ev("(find odd? '(2 4 5 6))"), "5");
    assert.equal(ev("(count odd? (iota 10))"), "5");
  });
  test("member, assoc with comparators", () => {
    assert.equal(ev("(member 2 '(1 2 3))"), "(2 3)");
    assert.equal(ev("(assoc 'b '((a . 1) (b . 2)))"), "(b . 2)");
    assert.equal(ev("(member \"b\" '(\"a\" \"b\") string=?)"), '("b")');
    assert.equal(ev("(memq 'b '(a b c))"), "(b c)");
  });
  test("list utilities", () => {
    assert.equal(ev("(append '(1 2) '(3) 4)"), "(1 2 3 . 4)");
    assert.equal(ev("(reverse '(1 2 3))"), "(3 2 1)");
    assert.equal(ev("(take '(1 2 3 4) 2)"), "(1 2)");
    assert.equal(ev("(drop '(1 2 3 4) 2)"), "(3 4)");
    assert.equal(ev("(zip '(1 2) '(a b))"), "((1 a) (2 b))");
    assert.equal(ev("(flatten '((1 2) (3 (4))))"), "(1 2 3 4)");
    assert.equal(ev("(delete-duplicates '(1 2 1 3 2))"), "(1 2 3)");
    assert.equal(ev("(caaddr '((1) (2) (3 4)))"), "3");
  });
  test("sorting", () => {
    assert.equal(ev("(list-sort < '(3 1 4 1 5 9 2 6))"), "(1 1 2 3 4 5 6 9)");
    assert.equal(ev("(vector-sort > #(3 1 2))"), "#(3 2 1)");
    assert.equal(ev("(list-merge < '(1 3 5) '(2 4 6))"), "(1 2 3 4 5 6)");
    assert.equal(ev("(list-sort string<? '(\"pear\" \"apple\" \"fig\"))"),
      '("apple" "fig" "pear")');
  });
  test("hash tables", () => {
    const src = `(define h (make-hash-table))
                 (hash-table-set! h 'a 1)
                 (hash-table-set! h "key" 2)
                 (hash-table-update! h 'a (lambda (x) (+ x 10)))
                 (list (hash-table-ref h 'a)
                       (hash-table-ref/default h 'missing 99)
                       (hash-table-size h)
                       (hash-table-exists? h "key"))`;
    assert.equal(ev(src), "(11 99 2 #t)");
  });
  test("prelude helpers", () => {
    assert.equal(ev("((compose (lambda (x) (+ x 1)) (lambda (x) (* x 2))) 5)"), "11");
    assert.equal(ev("(sum (iota 101))"), "5050");
    assert.equal(ev("(call-with-values (lambda () (partition even? (iota 6))) list)"),
      "((0 2 4) (1 3 5))");
  });
});
describe("ports and I/O", () => {
  test("string ports", () => {
    assert.equal(ev('(call-with-output-string (lambda (p) (display "hi" p) (write 42 p)))'),
      '"hi42"');
    assert.equal(ev('(call-with-input-string "(1 2 . 3)" read)'), "(1 2 . 3)");
    assert.equal(ev('(with-output-to-string (lambda () (display "x") (newline) (display "y")))'),
      '"x\\ny"');
    assert.equal(ev('(with-input-from-string "abc" (lambda () (list (read-char) (peek-char) (read-char))))'),
      "(#\\a #\\b #\\b)");
  });
  test("read-line and eof", () => {
    assert.equal(ev('(call-with-input-string "one\\ntwo" (lambda (p) (list (read-line p) (read-line p) (eof-object? (read-line p)))))'),
      '("one" "two" #t)');
  });
  test("virtual files, load, include", () => {
    const opts = { files: { "lib.scm": "(define (double x) (* x 2))" } };
    assert.equal(ev('(load "lib.scm") (double 21)', opts), "42");
    assert.equal(ev('(include "lib.scm") (double 3)', opts), "6");
    assert.equal(ev('(with-output-to-file "out.txt" (lambda () (display "data"))) (file-exists? "out.txt")'),
      "#t");
    assert.throws(() => ev('(load "missing.scm")'), /no such file/);
  });
  test("bytevector ports", () => {
    assert.equal(ev("(define p (open-output-bytevector)) (write-u8 65 p) (write-u8 66 p) (get-output-bytevector p)"),
      "#u8(65 66)");
    assert.equal(ev("(define p (open-input-bytevector #u8(10 20))) (list (read-u8 p) (peek-u8 p) (read-u8 p))"),
      "(10 20 20)");
  });
  test("format", () => {
    assert.equal(ev('(format #f "~a and ~s ~d ~%" "x" (quote sym) 42)'), '"x and sym 42 \\n"');
    assert.equal(ev('(format #f "~x" 255)'), '"ff"');
  });
  test("eval and environments", () => {
    assert.equal(ev("(eval '(+ 1 2) (interaction-environment))"), "3");
    assert.equal(ev("(eval '(+ 1 2) (scheme-report-environment 7))"), "3");
    assert.equal(ev("(features)"), "(paw-scheme r7rs exact-closed ieee-float full-unicode)");
  });
});
describe("bytecode VM", () => {
  test("runs subset programs", () => {
    const interp = makeInterpreter();
    const { value } = runVM(interp, "(define (fib n) (if (< n 2) n (+ (fib (- n 1)) (fib (- n 2))))) (fib 15)");
    assert.equal(writeDatum(value), "610");
  });
  test("tail calls reuse frames", () => {
    const interp = makeInterpreter();
    const result = runVM(interp,
      "(define (loop n acc) (if (= n 0) acc (loop (- n 1) (+ acc 1)))) (loop 100000 0)");
    assert.equal(writeDatum(result.value), "100000");
    assert.ok(result.maxFrames <= 3, `maxFrames=${result.maxFrames}`);
  });
  test("closures and set! on captured variables", () => {
    const interp = makeInterpreter();
    const { value } = runVM(interp,
      `(define (make-counter) (let ((n 0)) (lambda () (set! n (+ n 1)) n)))
       (define c (make-counter)) (c) (c) (c)`);
    assert.equal(writeDatum(value), "3");
  });
  test("control primitives rejected in VM subset", () => {
    const interp = makeInterpreter();
    assert.throws(() => runVM(interp, "(call/cc (lambda (k) 1))"), /outside the VM subset/);
  });
  test("optimizer folds constants", () => {
    const stats = { folded: 0, branches: 0 };
    assert.equal(writeDatum(optimizeDatum(parseOne("(+ 1 (* 2 3))"), stats)), "7");
    assert.ok(stats.folded >= 2);
    assert.equal(writeDatum(optimizeDatum(parseOne("(if #f 1 2)"), stats)), "2");
  });
  test("disassembler and code stats", () => {
    const { code } = compileProgram(parseAll("(define (f x) (+ x 1)) (f 2)"));
    const text = disassemble(code);
    assert.match(text, /CLOSURE/);
    assert.match(text, /TAIL_CALL|CALL/);
    const stats = codeStats(code);
    assert.ok(stats.instrs > 5);
    assert.equal(stats.closures, 1);
  });
  test("differential: evaluator vs VM agree", () => {
    const programs = [
      "(+ 1 2 3)",
      "(define (fact n) (if (= n 0) 1 (* n (fact (- n 1))))) (fact 12)",
      "(let loop ((n 1000) (acc 0)) (if (= n 0) acc (loop (- n 1) (+ acc n))))",
      "(cond ((> 3 2) 'greater) (else 'less))",
      "`(a ,(+ 1 2) ,@(list 4 5))",
      "(let* ((x 2) (y (* x 3))) (+ x y))",
      "(letrec ((ev (lambda (n) (if (= n 0) #t (od (- n 1))))) (od (lambda (n) (if (= n 0) #f (ev (- n 1)))))) (ev 100))",
      "(define (make-adder n) (lambda (x) (+ x n))) ((make-adder 5) 37)",
      "(and 1 2 3)",
      "(or #f #f 9)",
      "(case 2 ((1) 'one) ((2) 'two) (else 'other))",
      "(do ((i 0 (+ i 1)) (s 0 (+ s i))) ((= i 10) s))",
      "(when #t 1 2 3)",
      "(begin (define x 5) (set! x (+ x 1)) x)",
      "(vector-ref #(10 20 30) 2)",
      "(string-append \"a\" \"b\")",
      "((lambda args (length args)) 1 2 3 4)",
      "(let-values (((a b) (values 3 4))) (+ a b))",
      "(if #f 1)",
      "(quote (1 2 . 3))",
    ];
    const suite = differentialSuite(makeInterpreter, programs);
    assert.equal(suite.failed.length, 0,
      suite.failed.map((f) => `${f.source}: eval=${f.evalError?.message} vm=${f.vmError?.message}`).join("; "));
    assert.equal(suite.passed, programs.length);
  });
  test("differential single with stats", () => {
    const result = differential(makeInterpreter, "(+ (* 2 3) 4)");
    assert.equal(result.agree, true);
    assert.equal(writeDatum(result.vmResult), "10");
  });
});
describe("formatter and REPL", () => {
  test("format keeps short forms flat, breaks long ones", () => {
    assert.equal(formatDatum(parseOne("(+ 1 2)")), "(+ 1 2)");
    const long = formatSource(
      "(define (compute x) (if (> x 0) (begin (display x) (newline) (* x x)) (quote negative)))",
      { width: 40 });
    assert.match(long, /define \(compute x\)/);
    assert.match(long, /\n {2}\(if/);
  });
  test("computeIndent", () => {
    assert.equal(computeIndent("(define (f x)"), 2);
    assert.equal(computeIndent("(+ 1 2)"), 0);
  });
  test("REPL evaluates, accumulates multiline, commands", () => {
    const repl = new Repl(makeInterpreter());
    assert.equal(repl.feed("(+ 1 2)").output, "3\n");
    assert.equal(repl.feed("(define (f x)").output, "");
    assert.equal(repl.feed("  (* x x))").output, "#<procedure f>\n");
    assert.equal(repl.feed("(f 7)").output, "49\n");
    assert.match(repl.feed(",help").output, /,quit/);
    assert.match(repl.feed(",env ca").output, /call\/cc/);
    assert.equal(repl.feed(",quit").done, true);
  });
  test("REPL reports errors and keeps going", () => {
    const repl = new Repl(makeInterpreter());
    assert.match(repl.feed("(error \"boom\")").output, /error: boom/);
    assert.equal(repl.feed("(+ 2 3)").output, "5\n");
  });
  test("runScheme convenience", () => {
    const result = runScheme("(display \"hi\") (+ 1 2)");
    assert.equal(result.printed, "3");
    assert.equal(result.output, "hi");
  });
  test("step limit guards runaway programs", () => {
    const interp = makeInterpreter({ maxSteps: 10000 });
    assert.throws(() => interp.run("(let loop () (loop))"), SchemeError);
  });
});
