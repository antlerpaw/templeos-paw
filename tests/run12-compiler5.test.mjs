import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Session, createSession, evaluateExpression, runProgram, replEval,
  tokenize, parseProgram, parseExpression, prettyProgram, prettyExpr,
  desugarExpr, isCoreExpr, PawError,
} from '../src/compiler5/index.mjs';

function fresh(prelude) {
  const session = createSession();
  if (prelude) session.load(prelude);
  return session;
}
function ev(session, source) {
  return session.eval(source);
}
function js(session, source) {
  return session.eval(source).js;
}

test('lexer: tokens, comments, positions, operators', () => {
  const tokens = tokenize('-- comment\nlet x = 1 {- block -} in x >>= f');
  const types = tokens.map((t) => t.type);
  assert.ok(types.includes('keyword'));
  assert.ok(tokens.some((t) => t.type === 'op' && t.value === '>>='));
  const letToken = tokens.find((t) => t.value === 'let');
  assert.equal(letToken.pos.line, 2);
  assert.equal(letToken.pos.col, 1);
  assert.throws(() => tokenize('"unterminated'), PawError);
});

test('parser + pretty printer round-trip-ish', () => {
  const program = parseProgram('data Tree a = Leaf | Node (Tree a) a (Tree a)\nf x = x + 1');
  const text = prettyProgram(program);
  assert.match(text, /data Tree a = Leaf \| Node \(Tree a\) a \(Tree a\)/);
  assert.match(text, /f x = x \+ 1/);
  assert.equal(prettyExpr(parseExpression('[x * x | x <- [1..5], even x]')),
    '[x * x | x <- [1..5], even x]');
  assert.ok(isCoreExpr(desugarExpr(parseExpression('[x | x <- [1,2]]'))));
});

test('inference: id, compose, map known types', () => {
  const s = fresh();
  assert.equal(s.typeOf('id').type, 'a -> a');
  assert.equal(s.typeOf('\\x -> x').type, 'a -> a');
  assert.equal(s.typeOf('compose').type, '(a -> b) -> (c -> a) -> c -> b');
  assert.equal(s.typeOf('map').type, '(a -> b) -> [a] -> [b]');
  assert.equal(s.typeOf('foldr').type, '(a -> b -> b) -> b -> [a] -> b');
  assert.equal(s.typeOf('elem').type, 'Eq a => a -> [a] -> Bool');
  assert.equal(s.typeOf('show').type, 'Show a => a -> String');
  assert.equal(s.typeOf('Just').type, 'a -> Maybe a');
  assert.equal(s.typeOf('map show').type, 'Show a => [a] -> [String]');
});

test('let-polymorphism and generalization between declarations', () => {
  const s = fresh('myId x = x\npair = (myId 1, myId True)');
  assert.deepEqual(js(s, 'let f x = x in (f 1, f True, f "hi")'), [1, true, 'hi']);
  assert.deepEqual(js(s, 'pair'), [1, true]);
  assert.equal(s.typeOf('myId').type, 'a -> a');
});

test('type errors are detected with positions', () => {
  const s = fresh();
  assert.throws(() => s.eval('1 + True'), /cannot unify Int with Bool/);
  assert.throws(() => s.eval('head 5'), /cannot unify/);
  assert.throws(() => s.eval('show (\\x -> x)'), /no instance for Show/);
  assert.throws(() => s.eval('noSuchName + 1'), /unbound variable/);
  try {
    s.eval('1 + True');
    assert.fail('should throw');
  } catch (e) {
    assert.match(e.format(), /type error at 1:\d+/);
    assert.match(e.format(), /\^/);
  }
  assert.throws(() => fresh('bad :: Int -> Bool\nbad x = x'), /cannot unify/);
});

test('occurs check rejects infinite types', () => {
  const s = fresh();
  assert.throws(() => s.eval('\\x -> x x'), /occurs check/);
});

test('kind-lite rejects ill-kinded types and instances', () => {
  assert.throws(() => fresh('f :: Maybe -> Int\nf x = 1'), /kind/);
  assert.throws(() => fresh('instance Monad Int where { return x = x }'), /kind/);
  assert.throws(() => fresh('data Bad = Bad (Int Int)'), /kind|too many/);
});

test('pattern matching: literals, constructors, lists, tuples, wildcard, as, guards', () => {
  const s = fresh(`
    describe [] = "empty"
    describe [x] = "one"
    describe (x : y : _) = "many"
    classify n | n < 0 = "neg" | n == 0 = "zero" | otherwise = "pos"
    firstOf xs@(x : _) = (x, length xs)
    sumPair (a, b) = a + b
  `);
  assert.equal(js(s, 'describe []'), 'empty');
  assert.equal(js(s, 'describe [7]'), 'one');
  assert.equal(js(s, 'describe [1,2,3]'), 'many');
  assert.equal(js(s, 'classify (-3)'), 'neg');
  assert.equal(js(s, 'classify 0'), 'zero');
  assert.equal(js(s, 'classify 9'), 'pos');
  assert.deepEqual(js(s, 'firstOf [10,20,30]'), [10, 3]);
  assert.equal(js(s, 'sumPair (3, 4)'), 7);
  assert.equal(js(s, 'case Just 5 of { Nothing -> 0; Just n | n > 3 -> n * 2; Just n -> n }'), 10);
  assert.throws(() => s.eval('case 1 of { 2 -> "two" }'), /non-exhaustive/);
});

test('ADT tree fold with deriving Eq/Show', () => {
  const s = fresh(`
    data Tree a = Leaf | Node (Tree a) a (Tree a) deriving (Eq, Show)
    treeFold _ z Leaf = z
    treeFold f z (Node l v r) = f (treeFold f z l) v (treeFold f z r)
    treeSum t = treeFold (\\a v b -> a + v + b) 0 t
    treeSize t = treeFold (\\a _ b -> a + 1 + b) 0 t
    example = Node (Node Leaf 1 Leaf) 2 (Node Leaf 3 Leaf)
  `);
  assert.equal(js(s, 'treeSum example'), 6);
  assert.equal(js(s, 'treeSize example'), 3);
  assert.equal(js(s, 'example == example'), true);
  assert.match(ev(s, 'show example').js, /Node/);
  assert.equal(s.typeOf('treeSum').type, 'Tree Int -> Int');
});

test('lazy evaluation: infinite lists, unused arguments, sharing via let', () => {
  const s = fresh('nats = 0 : map (+1) nats');
  assert.deepEqual(js(s, 'take 6 nats'), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(js(s, 'take 5 (iterate (\\x -> x * 2) 1)'), [1, 2, 4, 8, 16]);
  assert.deepEqual(js(s, 'take 4 (repeat 7)'), [7, 7, 7, 7]);
  assert.deepEqual(js(s, 'take 7 (cycle [1,2,3])'), [1, 2, 3, 1, 2, 3, 1]);
  assert.equal(js(s, 'const 42 (error "boom")'), 42);
  assert.equal(js(s, 'head (1 : error "boom")'), 1);
  assert.equal(js(s, 'let x = 3 + 4 in x * x'), 49);
  assert.match(ev(s, '[1..]').text, /\.\.\./);
});

test('recursion: fib, mutual recursion, accumulator', () => {
  const s = fresh(`
    fib 0 = 0
    fib 1 = 1
    fib n = fib (n - 1) + fib (n - 2)
    myEven 0 = True
    myEven n = myOdd (n - 1)
    myOdd 0 = False
    myOdd n = myEven (n - 1)
  `);
  assert.equal(js(s, 'fib 15'), 610);
  assert.equal(js(s, 'myEven 10'), true);
  assert.equal(js(s, 'myOdd 7'), true);
});

test('tail-call trampoline with seq and $!', () => {
  const s = fresh(`
    count n acc = if n == 0 then acc else seq acc (count (n - 1) (acc + 1))
    count2 n acc = if n == 0 then acc else count2 (n - 1) $! (acc + 1)
  `);
  assert.equal(js(s, 'count 50000 0'), 50000);
  assert.equal(js(s, 'count2 50000 0'), 50000);
});

test('typeclass dispatch: custom Eq/Show instances override structural', () => {
  const s = fresh(`
    data Color = Red | Green | Blue
    instance Eq Color where { eq _ _ = True }
    instance Show Color where { show Red = "warm"; show _ = "cool" }
  `);
  assert.equal(js(s, 'Red == Green'), true);
  assert.equal(js(s, 'show Red'), 'warm');
  assert.equal(js(s, 'show Blue'), 'cool');
});

test('user-defined type class with instances for several types', () => {
  const s = fresh(`
    class Sized a where { size :: a -> Int }
    instance Sized Int where { size _ = 1 }
    instance Sized Bool where { size _ = 2 }
    instance Sized (Maybe a) where { size Nothing = 0; size (Just _) = 3 }
  `);
  assert.equal(js(s, 'size 42'), 1);
  assert.equal(js(s, 'size True'), 2);
  assert.equal(js(s, 'size (Just 9)'), 3);
  assert.equal(js(s, 'size Nothing'), 0);
});

test('stdlib: map/filter/fold/zip/take/drop/sort and friends', () => {
  const s = fresh();
  assert.deepEqual(js(s, 'map (+1) [1,2,3]'), [2, 3, 4]);
  assert.deepEqual(js(s, 'filter even [1..10]'), [2, 4, 6, 8, 10]);
  assert.equal(js(s, "foldl' (+) 0 [1..100]"), 5050);
  assert.equal(js(s, 'foldr (:) [] [1,2,3]')?.length, 3);
  assert.deepEqual(js(s, 'zip [1,2] "ab"'), [[1, 'a'], [2, 'b']]);
  assert.deepEqual(js(s, 'zipWith (+) [1,2,3] [10,20,30]'), [11, 22, 33]);
  assert.deepEqual(js(s, 'take 2 [1,2,3]'), [1, 2]);
  assert.deepEqual(js(s, 'drop 2 [1,2,3]'), [3]);
  assert.deepEqual(js(s, 'sort [3,1,2,1]'), [1, 1, 2, 3]);
  assert.deepEqual(js(s, 'reverse [1,2,3]'), [3, 2, 1]);
  assert.equal(js(s, 'length "hello"'), 5);
  assert.equal(js(s, 'sum [1,2,3]'), 6);
  assert.equal(js(s, 'maximum [1,9,3]'), 9);
  assert.deepEqual(js(s, 'nub [1,1,2,3,2]'), [1, 2, 3]);
  assert.deepEqual(js(s, 'scanl (+) 0 [1,2,3]'), [0, 1, 3, 6]);
});

test('list comprehensions with guards and pattern generators', () => {
  const s = fresh();
  assert.deepEqual(js(s, '[x * x | x <- [1..5], even x]'), [4, 16]);
  assert.deepEqual(js(s, '[(x, y) | x <- [1,2], y <- [10,20], x + y > 11]'),
    [[1, 20], [2, 10], [2, 20]]);
  assert.deepEqual(js(s, '[a + b | (a, b) <- [(1,2),(3,4)]]'), [3, 7]);
  assert.deepEqual(js(s, '[x | Just x <- [Just 1, Nothing, Just 3]]'), [1, 3]);
});

test('do-notation for Maybe, List and IO', () => {
  const s = fresh();
  assert.equal(js(s, 'do { x <- Just 3; y <- Just 4; return (x + y) }'), 7);
  assert.equal(js(s, 'do { x <- Nothing; return (x + 1) }'), null);
  assert.deepEqual(js(s, 'do { x <- [1,2]; y <- [10,20]; return (x + y) }'),
    [11, 21, 12, 22]);
  const io = ev(s, 'do { putStrLn "hi"; print (1 + 2) }');
  assert.equal(io.output, 'hi\n3\n');
  assert.equal(io.type, 'IO ()');
  assert.equal(js(s, 'do { let y = 5; return (y * 2) }'), 10);
});

test('where clauses, let bindings and layout-lite case', () => {
  const s = fresh(`
    area r = piApprox * r * r where { piApprox = 3 }
    describeNum x = case x of
      0 -> "zero"
      1 -> "one"
      _ -> "many"
    withLet = let a = 2; b = 3 in a * b
  `);
  assert.equal(js(s, 'area 2'), 12);
  assert.equal(js(s, 'describeNum 1'), 'one');
  assert.equal(js(s, 'describeNum 42'), 'many');
  assert.equal(js(s, 'withLet'), 6);
});

test('operators: precedence, sections, ranges, composition, $', () => {
  const s = fresh();
  assert.equal(js(s, '1 + 2 * 3'), 7);
  assert.equal(js(s, '(1 + 2) * 3'), 9);
  assert.deepEqual(js(s, 'map (+1) [1,2]'), [2, 3]);
  assert.deepEqual(js(s, 'map (2 *) [1,2]'), [2, 4]);
  assert.deepEqual(js(s, '[1,3..9]'), [1, 3, 5, 7, 9]);
  assert.deepEqual(js(s, 'take 3 [10, 8..]'), [10, 8, 6]);
  assert.equal(js(s, '(show . length) "abcd"'), '4');
  assert.equal(js(s, 'show $ 1 + 2'), '3');
  assert.equal(js(s, '10 `mod` 3'.replace('`mod`', 'mod')), 1);
  assert.equal(js(s, 'not True && False || True'), true);
});

test('strings are [Char]: concat, head, lines, words, show', () => {
  const s = fresh();
  assert.equal(js(s, '"abc" ++ "def"'), 'abcdef');
  assert.equal(js(s, 'head "hello"'), 'h');
  assert.deepEqual(js(s, 'lines "a\\nb\\nc"'), ['a', 'b', 'c']);
  assert.deepEqual(js(s, 'words "  a  b c "'), ['a', 'b', 'c']);
  assert.equal(js(s, 'unwords ["a", "b"]'), 'a b');
  assert.equal(js(s, 'show [1,2,3]'), '[1, 2, 3]');
  assert.equal(s.typeOf('"hi"').type, 'String');
});

test('Maybe/Either, fmap and applicative', () => {
  const s = fresh();
  assert.equal(js(s, 'fmap (+1) (Just 4)'), 5);
  assert.equal(js(s, 'fmap (+1) Nothing'), null);
  assert.deepEqual(js(s, 'fmap (*2) [1,2,3]'), [2, 4, 6]);
  assert.equal(js(s, 'fromMaybe 0 (Just 9)'), 9);
  assert.equal(js(s, 'either id id (Right 5)'), 5);
  assert.deepEqual(js(s, 'catMaybes [Just 1, Nothing, Just 2]'), [1, 2]);
  assert.equal(js(s, 'lookup "b" [("a", 1), ("b", 2)]'), 2);
});

test('type alias and annotated expressions', () => {
  const s = fresh('type Name = String\ntype Pair a = (a, a)\ngreet :: Name -> String\ngreet n = "hi " ++ n');
  assert.equal(js(s, 'greet "paw"'), 'hi paw');
  assert.equal(js(s, '(1 :: Int) + 2'), 3);
  assert.equal(s.typeOf('greet').type, 'String -> String');
});

test('REPL eval API: Session, evaluateExpression, runProgram, replEval', () => {
  const s = new Session();
  s.load('double x = x * 2');
  const result = s.eval('double 21');
  assert.equal(result.js, 42);
  assert.equal(result.type, 'Int');
  assert.equal(result.text, '42');
  assert.equal(evaluateExpression('1 + 2').js, 3);
  const run = runProgram('main = do { putStrLn "paw"; print 7 }');
  assert.equal(run.output, 'paw\n7\n');
  assert.equal(replEval(s, ':type double').text, 'Int -> Int');
  assert.equal(replEval(s, 'double 3').text, '6');
  assert.equal(replEval(s, ':quit').quit, true);
});

test('numeric tower lite: Int, Float, division, mod signs', () => {
  const s = fresh();
  assert.equal(js(s, '7 div 2'), 3);
  assert.equal(js(s, '7 mod 3'), 1);
  assert.equal(js(s, '(-7) mod 3'), 2);
  assert.equal(js(s, '7.0 / 2.0'), 3.5);
  assert.equal(s.typeOf('1.5').type, 'Float');
  assert.equal(js(s, '2 ^ 10'), 1024);
  assert.equal(js(s, 'gcd 12 18'), 6);
  assert.throws(() => s.eval('1 div 0'), /division by zero/);
});

test('higher-order functions: curry, flip, twice, until', () => {
  const s = fresh();
  assert.equal(js(s, 'curry fst 1 2'), 1);
  assert.equal(js(s, 'uncurry (+) (3, 4)'), 7);
  assert.equal(js(s, 'flip (-) 3 10'), 7);
  assert.equal(js(s, 'twice (+1) 5'), 7);
  assert.equal(js(s, 'until (> 100) (*2) 1'), 128);
  assert.deepEqual(js(s, 'map (uncurry (+)) (zip [1,2] [10,20])'), [11, 22]);
});

test('layout blocks and constrained instance with constructor patterns', () => {
  const s = fresh(`
    data Tree a = Leaf | Node (Tree a) a (Tree a)
    instance Eq a => Eq (Tree a) where
      eq Leaf Leaf = True
      eq (Node l v r) (Node l2 v2 r2) = eq l l2 && v == v2 && eq r r2
      eq _ _ = False
    total x = y + z
      where
        y = x + 1
        z = x + 2
  `);
  assert.equal(js(s, 'Node Leaf 1 Leaf == Node Leaf 1 Leaf'), true);
  assert.equal(js(s, 'Node Leaf 1 Leaf == Node Leaf 2 Leaf'), false);
  assert.equal(js(s, 'total 10'), 23);
  assert.deepEqual(js(s, 'map (subtract 1) [10, 20]'), [9, 19]);
});
