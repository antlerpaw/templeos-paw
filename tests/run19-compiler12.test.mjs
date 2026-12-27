import test from "node:test";
import assert from "node:assert/strict";
import { createInterpreter, evalLisp, evalLispToJS, read, readAll, printValue, displayValue, prettyPrint, formatLisp, formatLispSource, macroexpandLisp, compileToBytecode, evalBytecode, compareBytecode, createRepl, replEvalLines, toJS, NIL } from "../src/compiler12/index.mjs";
function fresh() {
  return createInterpreter();
}
function ev(interp, source) {
  return interp.primary(interp.evalSource(source));
}
function evs(interp, source) {
  return printValue(ev(interp, source));
}
test("arithmetic and rational lite", () => {
  const i = fresh();
  assert.equal(evs(i, "(+ 1 2 3)"), "6");
  assert.equal(evs(i, "(* 2 3 4)"), "24");
  assert.equal(evs(i, "(- 10 1 2)"), "7");
  assert.equal(evs(i, "(/ 1 2)"), "1/2");
  assert.equal(evs(i, "(+ 1/2 1/3)"), "5/6");
  assert.equal(evs(i, "(* 2/3 3/4)"), "1/2");
  assert.equal(evs(i, "(+ 1/2 1/2)"), "1");
  assert.equal(evs(i, "(numerator 3/4)"), "3");
  assert.equal(evs(i, "(denominator 3/4)"), "4");
  assert.equal(ev(i, "(mod -7 3)"), 2);
  assert.equal(ev(i, "(rem -7 3)"), -1);
  assert.equal(ev(i, "(gcd 12 18)"), 6);
  assert.equal(ev(i, "(lcm 4 6)"), 12);
  assert.equal(ev(i, "(expt 2 10)"), 1024);
});
test("reader: dotted pairs, quote, strings, radix, chars, vectors, keywords", () => {
  const i = fresh();
  assert.equal(evs(i, "'(1 2 . 3)"), "(1 2 . 3)");
  assert.equal(evs(i, "(cons 1 2)"), "(1 . 2)");
  assert.equal(evs(i, "(car '(a b c))"), "a");
  assert.equal(evs(i, "(cdr '(a b c))"), "(b c)");
  assert.equal(ev(i, '"hello\\nworld"'), "hello\nworld");
  assert.equal(ev(i, "#x10"), 16);
  assert.equal(ev(i, "#b101"), 5);
  assert.equal(ev(i, "#o17"), 15);
  assert.equal(evs(i, "#\\a"), "#\\a");
  assert.equal(evs(i, "#(1 2 3)"), "#(1 2 3)");
  assert.equal(evs(i, ":keyword"), ":keyword");
  assert.equal(evs(i, "'sym"), "sym");
  assert.equal(readAll("(a) (b) ; comment\n (c)").length, 3);
  assert.equal(printValue(read("#| outer #| inner |# still |# (x y)")), "(x y)");
});
test("quasiquote unquote splicing", () => {
  const i = fresh();
  assert.equal(evs(i, "(let ((x 10) (ys '(2 3))) `(1 ,x ,@ys 4))"), "(1 10 2 3 4)");
  assert.equal(evs(i, "`(a ,(+ 1 2) c)"), "(a 3 c)");
  assert.equal(evs(i, "(let ((x 'y)) ``(,,x))"), "`(,y)");
});
test("lexical closures and counters", () => {
  const i = fresh();
  ev(i, "(defun make-counter () (let ((n 0)) (lambda () (incf n))))");
  ev(i, "(defparameter c1 (make-counter))");
  ev(i, "(defparameter c2 (make-counter))");
  assert.equal(ev(i, "(funcall c1)"), 1);
  assert.equal(ev(i, "(funcall c1)"), 2);
  assert.equal(ev(i, "(funcall c2)"), 1);
  assert.equal(ev(i, "((lambda (x) ((lambda (y) (+ x y)) 3)) 4)"), 7);
});
test("deep tail recursion TCO 100k", () => {
  const i = fresh();
  ev(i, "(defun count-down (n acc) (if (= n 0) acc (count-down (- n 1) (+ acc 1))))");
  assert.equal(ev(i, "(count-down 100000 0)"), 100000);
});
test("mutual tail recursion TCO", () => {
  const i = fresh();
  ev(i, "(defun my-even (n) (if (= n 0) t (my-odd (- n 1))))");
  ev(i, "(defun my-odd (n) (if (= n 0) nil (my-even (- n 1))))");
  assert.equal(ev(i, "(my-even 50000)"), true);
  assert.equal(ev(i, "(my-odd 50001)"), true);
});
test("let let* letrec named let", () => {
  const i = fresh();
  assert.equal(ev(i, "(let ((x 2) (y 3)) (+ x y))"), 5);
  assert.equal(ev(i, "(let* ((x 2) (y (* x 10))) (+ x y))"), 22);
  assert.equal(ev(i, "(letrec ((fact (lambda (n) (if (= n 0) 1 (* n (funcall fact (- n 1))))))) (funcall fact 5))"), 120);
  assert.equal(ev(i, "(let loop ((n 5) (acc 1)) (if (= n 0) acc (loop (- n 1) (* acc n))))"), 120);
});
test("cond case typecase when unless and or", () => {
  const i = fresh();
  assert.equal(evs(i, "(cond ((= 1 2) 'a) ((= 2 2) 'b) (t 'c))"), "b");
  assert.equal(evs(i, "(case 2 (1 'one) ((2 3) 'two-three) (otherwise 'other))"), "two-three");
  assert.equal(evs(i, "(case :red (:red 'stop) (:green 'go))"), "stop");
  assert.equal(evs(i, "(typecase 42 (string 'str) (integer 'int) (t 'other))"), "int");
  assert.equal(ev(i, "(when t 1 2 3)"), 3);
  assert.equal(ev(i, "(unless nil 7)"), 7);
  assert.equal(ev(i, "(and 1 2 3)"), 3);
  assert.equal(evs(i, "(and 1 nil 3)"), "()");
  assert.equal(ev(i, "(or nil nil 9)"), 9);
});
test("while dotimes dolist do loop for", () => {
  const i = fresh();
  assert.equal(ev(i, "(let ((n 0) (sum 0)) (while (< n 5) (incf sum n) (incf n)) sum)"), 10);
  assert.equal(ev(i, "(let ((sum 0)) (dotimes (k 5 sum) (incf sum k)))"), 10);
  assert.equal(ev(i, "(let ((sum 0)) (dolist (x '(1 2 3) sum) (incf sum x)))"), 6);
  assert.equal(ev(i, "(do ((k 0 (+ k 1)) (acc 0 (+ acc k))) ((>= k 5) acc))"), 10);
  assert.equal(evs(i, "(loop for k from 1 to 4 collect (* k k))"), "(1 4 9 16)");
  assert.equal(ev(i, "(loop for k from 1 to 4 sum k)"), 10);
  assert.equal(ev(i, "(let ((s 0)) (for (k 0 5) (incf s k)) s)"), 10);
});
test("defmacro gensym macroexpand", () => {
  const i = fresh();
  ev(i, "(defmacro my-when (test &rest body) `(if ,test (progn ,@body) nil))");
  assert.equal(ev(i, "(my-when t 1 2 3)"), 3);
  assert.equal(evs(i, "(my-when nil 1)"), "()");
  ev(i, "(defmacro swap2 (a b) (let ((tmp (gensym))) `(let ((,tmp ,a)) (setf ,a ,b) (setf ,b ,tmp))))");
  assert.equal(evs(i, "(let ((x 1) (y 2)) (swap2 x y) (list x y))"), "(2 1)");
  const expanded = printValue(macroexpandLisp("(my-when t 1)", i));
  assert.match(expanded, /if/);
  assert.equal(ev(i, "(let ((x 1)) (-> x (+ 1) (* 10)))"), 20);
  assert.equal(evs(i, "(->> '(1 2 3) (mapcar #'1+) (remove-if-not #'evenp))"), "(2 4)");
});
test("optional key rest args", () => {
  const i = fresh();
  ev(i, "(defun greet (name &optional (punct \"!\")) (string-append \"hi \" name punct))");
  assert.equal(ev(i, '(greet "osaka")'), "hi osaka!");
  assert.equal(ev(i, '(greet "osaka" "?")'), "hi osaka?");
  ev(i, "(defun area-rect (&key width height) (* width height))");
  assert.equal(ev(i, "(area-rect :height 3 :width 4)"), 12);
  ev(i, "(defun sum-all (&rest xs) (reduce #'+ xs :initial-value 0))");
  assert.equal(ev(i, "(sum-all 1 2 3 4)"), 10);
});
test("conditions handler-case ignore-errors unwind-protect catch throw", () => {
  const i = fresh();
  assert.equal(evs(i, "(handler-case (error \"boom\") (error (e) (condition-message e)))"), '"boom"');
  assert.equal(ev(i, "(handler-case (/ 1 0) (error (e) 42))"), 42);
  assert.equal(evs(i, "(multiple-value-bind (v e) (ignore-errors (error \"x\")) (list v (condition-type e)))"), "(() error)");
  assert.equal(ev(i, "(let ((cleaned nil)) (handler-case (unwind-protect (error \"x\") (setf cleaned t)) (error (e) cleaned)))"), true);
  assert.equal(ev(i, "(catch 'done (throw 'done 99) 1)"), 99);
  assert.equal(ev(i, "(block outer (return-from outer 5) 6)"), 5);
});
test("CLOS-lite classes inheritance slots accessors", () => {
  const i = fresh();
  ev(i, "(defclass shape () ((name :initarg :name :initform \"shape\" :accessor shape-name)))");
  ev(i, "(defclass circle (shape) ((radius :initarg :radius :initform 1 :accessor circle-radius)))");
  ev(i, "(defparameter c (make-instance 'circle :name \"round\" :radius 3))");
  assert.equal(ev(i, "(shape-name c)"), "round");
  assert.equal(ev(i, "(circle-radius c)"), 3);
  assert.equal(ev(i, "(slot-value c 'radius)"), 3);
  ev(i, "(setf (slot-value c 'radius) 5)");
  assert.equal(ev(i, "(circle-radius c)"), 5);
  assert.equal(ev(i, "(typep c 'shape)"), true);
  assert.equal(ev(i, "(typep c 'circle)"), true);
  assert.equal(evs(i, "(class-slots (find-class 'circle))"), "(name radius)");
});
test("CLOS generics dispatch call-next-method before after", () => {
  const i = fresh();
  ev(i, "(defclass animal () ((name :initarg :name)))");
  ev(i, "(defclass dog (animal) ())");
  ev(i, "(defgeneric speak (a))");
  ev(i, '(defmethod speak ((a animal)) "generic sound")');
  ev(i, '(defmethod speak ((a dog)) (string-append "woof after " (call-next-method)))');
  ev(i, "(defparameter rex (make-instance 'dog :name \"rex\"))");
  ev(i, "(defparameter blob (make-instance 'animal :name \"blob\"))");
  assert.equal(ev(i, "(speak blob)"), "generic sound");
  assert.equal(ev(i, "(speak rex)"), "woof after generic sound");
  ev(i, "(defparameter *log* nil)");
  ev(i, "(defgeneric act (a))");
  ev(i, "(defmethod act :before ((a dog)) (push 'before *log*))");
  ev(i, "(defmethod act ((a dog)) (push 'primary *log*) 'done)");
  ev(i, "(defmethod act :after ((a dog)) (push 'after *log*))");
  assert.equal(evs(i, "(act rex)"), "done");
  assert.equal(evs(i, "(reverse *log*)"), "(before primary after)");
});
test("CLOS dispatch on builtin types and multiple args", () => {
  const i = fresh();
  ev(i, "(defgeneric describe2 (x))");
  ev(i, '(defmethod describe2 ((x integer)) "int")');
  ev(i, '(defmethod describe2 ((x string)) "str")');
  ev(i, '(defmethod describe2 ((x t)) "other")');
  assert.equal(ev(i, "(describe2 42)"), "int");
  assert.equal(ev(i, '(describe2 "hi")'), "str");
  assert.equal(ev(i, "(describe2 'sym)"), "other");
  ev(i, "(defgeneric collide (a b))");
  ev(i, "(defclass rock () ())");
  ev(i, "(defclass paper () ())");
  ev(i, "(defmethod collide ((a rock) (b paper)) 'paper-wins)");
  ev(i, "(defmethod collide ((a t) (b t)) 'nothing)");
  assert.equal(evs(i, "(collide (make-instance 'rock) (make-instance 'paper))"), "paper-wins");
  assert.equal(evs(i, "(collide 1 2)"), "nothing");
});
test("stdlib lists map filter reduce sort", () => {
  const i = fresh();
  assert.equal(evs(i, "(mapcar #'1+ '(1 2 3))"), "(2 3 4)");
  assert.equal(evs(i, "(mapcar #'+ '(1 2 3) '(10 20 30))"), "(11 22 33)");
  assert.equal(evs(i, "(filter #'evenp '(1 2 3 4 5 6))"), "(2 4 6)");
  assert.equal(ev(i, "(reduce #'+ '(1 2 3 4))"), 10);
  assert.equal(ev(i, "(fold-left #'+ 0 '(1 2 3))"), 6);
  assert.equal(evs(i, "(sort (list 3 1 4 1 5) #'<)"), "(1 1 3 4 5)");
  assert.equal(evs(i, "(sort (list \"pear\" \"apple\" \"fig\") #'string<)"), '("apple" "fig" "pear")');
  assert.equal(evs(i, "(append '(1 2) '(3) '(4 5))"), "(1 2 3 4 5)");
  assert.equal(evs(i, "(reverse '(1 2 3))"), "(3 2 1)");
  assert.equal(ev(i, "(length '(a b c))"), 3);
  assert.equal(evs(i, "(assoc 'b '((a . 1) (b . 2)))"), "(b . 2)");
  assert.equal(evs(i, "(member 3 '(1 2 3 4))"), "(3 4)");
  assert.equal(evs(i, "(remove-duplicates '(1 2 1 3 2))"), "(1 2 3)");
  assert.equal(ev(i, "(every #'evenp '(2 4 6))"), true);
  assert.equal(ev(i, "(some #'evenp '(1 3 4))"), true);
});
test("stdlib hash tables", () => {
  const i = fresh();
  ev(i, "(defparameter h (make-hash-table))");
  ev(i, "(setf (gethash 'a h) 1)");
  ev(i, "(hash-set! h \"key\" 2)");
  assert.equal(ev(i, "(gethash 'a h)"), 1);
  assert.equal(ev(i, '(hash-ref h "key")'), 2);
  assert.equal(ev(i, "(hash-count h)"), 2);
  assert.equal(ev(i, "(gethash 'missing h 99)"), 99);
  ev(i, "(remhash 'a h)");
  assert.equal(ev(i, "(hash-count h)"), 1);
  assert.equal(evs(i, "(sort (hash-keys (alist->hash '((a . 1) (b . 2)))) (lambda (x y) (string< (symbol-name x) (symbol-name y))))"), "(a b)");
});
test("stdlib strings and format lite", () => {
  const i = fresh();
  assert.equal(ev(i, '(string-append "sa" "ta" " andagi")'), "sata andagi");
  assert.equal(ev(i, '(string-upcase "osaka")'), "OSAKA");
  assert.equal(ev(i, '(substring "sata-andagi" 5)'), "andagi");
  assert.equal(evs(i, '(string-split "a,b,c" ",")'), '("a" "b" "c")');
  assert.equal(ev(i, '(string-join \'("a" "b") "-")'), "a-b");
  assert.equal(ev(i, '(format nil "~A is ~D" "answer" 42)'), "answer is 42");
  assert.equal(ev(i, '(format nil "~S" "quoted")'), '"quoted"');
  assert.equal(ev(i, '(format nil "~{~A~^, ~}" \'(1 2 3))'), "1, 2, 3");
  assert.equal(ev(i, '(format nil "~5,2F" 3.14159)'), "3.14");
  assert.equal(ev(i, '(format nil "~X" 255)'), "FF");
  assert.equal(formatLisp("~A-~A", ["a", 2]), "a-2");
});
test("vectors and sequences", () => {
  const i = fresh();
  assert.equal(ev(i, "(vector-ref #(10 20 30) 1)"), 20);
  assert.equal(ev(i, "(length #(1 2 3))"), 3);
  assert.equal(evs(i, "(vector->list (vector 1 2))"), "(1 2)");
  assert.equal(evs(i, "(list->vector '(1 2))"), "#(1 2)");
  assert.equal(evs(i, "(subseq '(1 2 3 4) 1 3)"), "(2 3)");
  assert.equal(evs(i, '(subseq "hello" 1 4)'), '"ell"');
  assert.equal(ev(i, "(elt \"abc\" 1)").ch, "b");
  ev(i, "(defparameter v (vector 1 2 3))");
  ev(i, "(setf (aref v 0) 99)");
  assert.equal(evs(i, "v"), "#(99 2 3)");
});
test("multiple values", () => {
  const i = fresh();
  assert.equal(evs(i, "(multiple-value-bind (q r) (floor 17 5) (list q r))"), "(3 2)");
  assert.equal(evs(i, "(multiple-value-bind (a b c) (values 1 2 3) (list a b c))"), "(1 2 3)");
  assert.equal(ev(i, "(nth-value 1 (values 10 20 30))"), 20);
});
test("setf places incf push pop destructuring", () => {
  const i = fresh();
  assert.equal(evs(i, "(let ((xs (list 1 2 3))) (setf (car xs) 99) xs)"), "(99 2 3)");
  assert.equal(ev(i, "(let ((n 5)) (incf n 3) n)"), 8);
  assert.equal(evs(i, "(let ((xs nil)) (push 1 xs) (push 2 xs) xs)"), "(2 1)");
  assert.equal(ev(i, "(let ((xs (list 1 2))) (pop xs))"), 1);
  assert.equal(ev(i, "(destructuring-bind (a (b c) &rest rest) '(1 (2 3) 4 5) (+ a b c (length rest)))"), 8);
  assert.equal(evs(i, "(let ((a 1) (b 2)) (rotatef a b) (list a b))"), "(2 1)");
});
test("prelude functions and macros", () => {
  const i = fresh();
  assert.equal(evs(i, "(range 0 5)"), "(0 1 2 3 4)");
  assert.equal(evs(i, "(take 2 '(1 2 3))"), "(1 2)");
  assert.equal(evs(i, "(drop 2 '(1 2 3))"), "(3)");
  assert.equal(evs(i, "(zip '(1 2) '(a b))"), "((1 a) (2 b))");
  assert.equal(evs(i, "(flatten '(1 (2 (3)) 4))"), "(1 2 3 4)");
  assert.equal(ev(i, "(funcall (compose #'1+ #'1+) 5)"), 7);
  assert.equal(evs(i, "(sata-andagi 3)"), '("sata-andagi" "sata-andagi" "sata-andagi")');
  assert.equal(ev(i, "(let1 x 10 (* x x))"), 100);
  assert.equal(ev(i, "(when-let (x 5) (+ x 1))"), 6);
  assert.equal(evs(i, "(describe-object \"hi\")"), '"string of length 2: \\"hi\\""');
});
test("printer formatter repl", () => {
  const i = fresh();
  assert.equal(printValue(read("(1 \"two\" :three)")), '(1 "two" :three)');
  assert.equal(displayValue(read('"plain"')), 'plain');
  const formatted = formatLispSource("(defun f (x) (+ x 1)) (f 2)");
  assert.match(formatted, /defun/);
  assert.ok(prettyPrint(read("(a b c)")).includes("a"));
  const repl = createRepl(i);
  assert.equal(repl.feedLine("(+ 1").complete, false);
  const done = repl.feedLine("2)");
  assert.match(done.output, /3/);
  const { output } = replEvalLines(fresh(), ["(defparameter x 10)", "(* x x)", ":help"]);
  assert.match(output, /100/);
  assert.match(output, /:quit/);
});
test("bytecode VM subset matches tree evaluator", () => {
  const cases = [
    "(+ 1 2 3)",
    "(let ((x 10) (y 20)) (+ x y))",
    "(if (< 1 2) 'yes 'no)",
    "(begin (define x 5) (* x x))",
    "((lambda (x) (* x x)) 9)",
    "(let loop ((n 10) (acc 1)) (if (= n 0) acc (loop (- n 1) (* acc n))))",
    "(cond ((= 1 2) 'a) (t 'b))",
    "(list 1 2 (+ 1 2))",
    "(and 1 2 3)",
    "(or nil nil 7)",
  ];
  for (const source of cases) {
    const comparison = compareBytecode(source);
    assert.equal(comparison.equal, true, `${source}: ${printValue(comparison.treeResult)} vs ${printValue(comparison.bytecodeResult)}\n${comparison.disassembly}`);
  }
  const i = fresh();
  const compiled = compileToBytecode("(+ 1 2)", i);
  assert.match(compiled.disassembly, /CALL|LOAD/);
  assert.equal(printValue(evalBytecode("(defun sq (x) (* x x)) (sq 12)", i)), "144");
});
test("bytecode tail recursion deep", () => {
  const i = fresh();
  const result = evalBytecode("(defun countdown (n acc) (if (= n 0) acc (countdown (- n 1) (+ acc 1)))) (countdown 50000 0)", i);
  assert.equal(result, 50000);
});
test("eval output capture and toJS API", () => {
  const i = fresh();
  ev(i, '(format t "hello ~A~%" "osaka")');
  assert.match(i.outputText(), /hello osaka/);
  assert.equal(ev(i, '(with-output-to-string (princ "abc") (princ "def"))'), "abcdef");
  assert.deepEqual(evalLispToJS("'(1 2 (3 4))"), [1, 2, [3, 4]]);
  assert.deepEqual(toJS(evalLisp("'(a b)")), ["a", "b"]);
  assert.equal(printValue(evalLisp("(+ 20 22)")), "42");
  assert.equal(NIL.kind, "nil");
});
test("errors are PawLispError with types", () => {
  const i = fresh();
  assert.throws(() => ev(i, "undefined-variable-xyz"), /unbound variable/);
  assert.throws(() => ev(i, "(/ 1 0)"), /division by zero/);
  assert.throws(() => ev(i, "(car 42)"), /expected pair/);
  assert.throws(() => read("(unclosed"), /unterminated/);
  assert.throws(() => ev(i, "((lambda (x) x))"), /at least 1/);
});
test("flet labels macrolet symbol-macrolet", () => {
  const i = fresh();
  assert.equal(ev(i, "(flet ((double (x) (* x 2))) (double 21))"), 42);
  assert.equal(ev(i, "(labels ((fact (n) (if (= n 0) 1 (* n (fact (- n 1)))))) (fact 6))"), 720);
  assert.equal(ev(i, "(macrolet ((twice (x) `(+ ,x ,x))) (twice 21))"), 42);
  assert.equal(ev(i, "(let ((x 10)) (symbol-macrolet ((y x)) (+ y 1)))"), 11);
});
test("apply funcall eval read-from-string", () => {
  const i = fresh();
  assert.equal(ev(i, "(apply #'+ 1 2 '(3 4))"), 10);
  assert.equal(ev(i, "(funcall #'+ 1 2 3)"), 6);
  assert.equal(ev(i, "(eval '(+ 1 2))"), 3);
  assert.equal(evs(i, "(read-from-string \"(a b)\")"), "(a b)");
  assert.equal(ev(i, "(apply (lambda (a b) (+ a b)) '(3 4))"), 7);
});
