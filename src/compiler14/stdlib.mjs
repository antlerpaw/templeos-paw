export const STDLIB_SOURCE = `
member(X, [X|_]).
member(X, [_|Xs]) :- member(X, Xs).
append([], Ys, Ys).
append([X|Xs], Ys, [X|Zs]) :- append(Xs, Ys, Zs).
select(X, [X|Xs], Xs).
select(X, [Y|Ys], [Y|Zs]) :- select(X, Ys, Zs).
permutation([], []).
permutation(Xs, [Y|Ys]) :- select(Y, Xs, Rest), permutation(Rest, Ys).
reverse(Xs, Ys) :- reverse_acc(Xs, [], Ys).
reverse_acc([], Acc, Acc).
reverse_acc([X|Xs], Acc, Ys) :- reverse_acc(Xs, [X|Acc], Ys).
last([X], X).
last([_|Xs], X) :- last(Xs, X).
nth0(0, [X|_], X).
nth0(N, [_|Xs], X) :- N > 0, N1 is N - 1, nth0(N1, Xs, X).
nth1(N, Xs, X) :- N0 is N - 1, nth0(N0, Xs, X).
nth0(0, [X|Xs], X, Xs).
nth0(N, [Y|Ys], X, [Y|Zs]) :- N > 0, N1 is N - 1, nth0(N1, Ys, X, Zs).
take(0, _, []).
take(N, [X|Xs], [X|Ys]) :- N > 0, N1 is N - 1, take(N1, Xs, Ys).
drop(0, Xs, Xs).
drop(N, [_|Xs], Ys) :- N > 0, N1 is N - 1, drop(N1, Xs, Ys).
split_at(N, Xs, Before, After) :- take(N, Xs, Before), drop(N, Xs, After).
prefix(Prefix, List) :- append(Prefix, _, List).
suffix(Suffix, List) :- append(_, Suffix, List).
sublist(Sub, List) :- append(_, Rest, List), append(Sub, _, Rest).
flatten([], []).
flatten([X|Xs], Ys) :- flatten(X, FlatX), flatten(Xs, FlatXs), append(FlatX, FlatXs, Ys).
flatten(X, [X]) :- X \\= [], \\+ is_list(X).
is_list([]).
is_list([_|Xs]) :- is_list(Xs).
list_to_set([], []).
list_to_set([X|Xs], Ys) :- member(X, Xs), list_to_set(Xs, Ys).
list_to_set([X|Xs], [X|Ys]) :- \\+ member(X, Xs), list_to_set(Xs, Ys).
subset([], _).
subset([X|Xs], Ys) :- member(X, Ys), subset(Xs, Ys).
intersection([], _, []).
intersection([X|Xs], Ys, [X|Zs]) :- member(X, Ys), intersection(Xs, Ys, Zs).
intersection([X|Xs], Ys, Zs) :- \\+ member(X, Ys), intersection(Xs, Ys, Zs).
union([], Ys, Ys).
union([X|Xs], Ys, Zs) :- member(X, Ys), union(Xs, Ys, Zs).
union([X|Xs], Ys, [X|Zs]) :- \\+ member(X, Ys), union(Xs, Ys, Zs).
difference([], _, []).
difference([X|Xs], Ys, Zs) :- member(X, Ys), difference(Xs, Ys, Zs).
difference([X|Xs], Ys, [X|Zs]) :- \\+ member(X, Ys), difference(Xs, Ys, Zs).
disjoint(Xs, Ys) :- \\+ (member(X, Xs), member(X, Ys)).
sum_list([], 0).
sum_list([X|Xs], Sum) :- sum_list(Xs, Rest), Sum is X + Rest.
product_list([], 1).
product_list([X|Xs], Product) :- product_list(Xs, Rest), Product is X * Rest.
max_list([X], X).
max_list([X|Xs], Max) :- max_list(Xs, RestMax), Max is max(X, RestMax).
min_list([X], X).
min_list([X|Xs], Min) :- min_list(Xs, RestMin), Min is min(X, RestMin).
average_list(Xs, Average) :- sum_list(Xs, Sum), length(Xs, N), N > 0, Average is Sum / N.
maplist(_, []).
maplist(Goal, [X|Xs]) :- call(Goal, X), maplist(Goal, Xs).
maplist(_, [], []).
maplist(Goal, [X|Xs], [Y|Ys]) :- call(Goal, X, Y), maplist(Goal, Xs, Ys).
maplist(_, [], [], []).
maplist(Goal, [X|Xs], [Y|Ys], [Z|Zs]) :- call(Goal, X, Y, Z), maplist(Goal, Xs, Ys, Zs).
foldl(_, [], Acc, Acc).
foldl(Goal, [X|Xs], Acc, Out) :- call(Goal, X, Acc, Next), foldl(Goal, Xs, Next, Out).
scanl(_, [], Acc, [Acc]).
scanl(Goal, [X|Xs], Acc, [Acc|Rest]) :- call(Goal, X, Acc, Next), scanl(Goal, Xs, Next, Rest).
include(_, [], []).
include(Goal, [X|Xs], [X|Ys]) :- call(Goal, X), include(Goal, Xs, Ys).
include(Goal, [X|Xs], Ys) :- \\+ call(Goal, X), include(Goal, Xs, Ys).
exclude(_, [], []).
exclude(Goal, [X|Xs], Ys) :- call(Goal, X), exclude(Goal, Xs, Ys).
exclude(Goal, [X|Xs], [X|Ys]) :- \\+ call(Goal, X), exclude(Goal, Xs, Ys).
partition(_, [], [], []).
partition(Goal, [X|Xs], [X|Yes], No) :- call(Goal, X), partition(Goal, Xs, Yes, No).
partition(Goal, [X|Xs], Yes, [X|No]) :- \\+ call(Goal, X), partition(Goal, Xs, Yes, No).
zip([], [], []).
zip([X|Xs], [Y|Ys], [pair(X, Y)|Zs]) :- zip(Xs, Ys, Zs).
pairs_keys([], []).
pairs_keys([K-_|Pairs], [K|Keys]) :- pairs_keys(Pairs, Keys).
pairs_values([], []).
pairs_values([_-V|Pairs], [V|Values]) :- pairs_values(Pairs, Values).
pairs_keys_values([], [], []).
pairs_keys_values([K-V|Pairs], [K|Keys], [V|Values]) :- pairs_keys_values(Pairs, Keys, Values).
get_assoc(Key, [Key-Value|_], Value).
get_assoc(Key, [_|Pairs], Value) :- get_assoc(Key, Pairs, Value).
put_assoc(Key, [], Value, [Key-Value]).
put_assoc(Key, [Key-_|Pairs], Value, [Key-Value|Pairs]).
put_assoc(Key, [Pair|Pairs], Value, [Pair|Rest]) :- Pair = Other-_, Other \\= Key, put_assoc(Key, Pairs, Value, Rest).
factorial(0, 1).
factorial(N, F) :- N > 0, N1 is N - 1, factorial(N1, F1), F is N * F1.
fibonacci(N, F) :- fibonacci_acc(N, 0, 1, F).
fibonacci_acc(0, A, _, A).
fibonacci_acc(N, A, B, F) :- N > 0, N1 is N - 1, Next is A + B, fibonacci_acc(N1, B, Next, F).
power(_, 0, 1).
power(Base, Exp, Result) :- Exp > 0, Exp1 is Exp - 1, power(Base, Exp1, Rest), Result is Base * Rest.
gcd_value(A, B, G) :- G is gcd(A, B).
lcm_value(A, B, L) :- L is lcm(A, B).
even_number(N) :- N mod 2 =:= 0.
odd_number(N) :- abs(N mod 2) =:= 1.
divides(D, N) :- D \\= 0, N mod D =:= 0.
is_prime(N) :- N > 1, \\+ has_factor(N, 2).
has_factor(N, D) :- D * D =< N, N mod D =:= 0.
has_factor(N, D) :- D * D =< N, D1 is D + 1, has_factor(N, D1).
divisors(N, Divisors) :- findall(D, (between(1, N, D), divides(D, N)), Divisors).
collatz_steps(1, 0).
collatz_steps(N, Steps) :- N > 1, even_number(N), Next is N // 2, collatz_steps(Next, Rest), Steps is Rest + 1.
collatz_steps(N, Steps) :- N > 1, odd_number(N), Next is 3 * N + 1, collatz_steps(Next, Rest), Steps is Rest + 1.
path(Edges, From, To, [From, To]) :- member(edge(From, To), Edges).
path(Edges, From, To, [From|Rest]) :- member(edge(From, Next), Edges), Next \\= To, path(Edges, Next, To, Rest).
reachable(Edges, From, To) :- path(Edges, From, To, _).
same_length([], []).
same_length([_|Xs], [_|Ys]) :- same_length(Xs, Ys).
list_max_index(Xs, Index, Value) :- nth0(Index, Xs, Value), \\+ (member(Other, Xs), Other > Value).
count_occurrences(_, [], 0).
count_occurrences(X, [X|Xs], N) :- count_occurrences(X, Xs, Rest), N is Rest + 1.
count_occurrences(X, [Y|Xs], N) :- X \\= Y, count_occurrences(X, Xs, N).
remove_duplicates(Xs, Ys) :- list_to_set(Xs, Ys).
rotate_left([], []).
rotate_left([X|Xs], Ys) :- append(Xs, [X], Ys).
rotate_right(Xs, Ys) :- rotate_left(Ys, Xs).
chunk(_, [], []).
chunk(N, Xs, [Chunk|Chunks]) :- length(Xs, Len), Len >= N, split_at(N, Xs, Chunk, Rest), chunk(N, Rest, Chunks).
chunk(N, Xs, [Xs]) :- length(Xs, Len), Len > 0, Len < N.
`;
export const STDLIB_EXPORTS = [
  "member/2", "append/3", "select/3", "permutation/2", "reverse/2", "last/2",
  "nth0/3", "nth1/3", "nth0/4", "take/3", "drop/3", "split_at/4", "prefix/2",
  "suffix/2", "sublist/2", "flatten/2", "is_list/1", "list_to_set/2", "subset/2",
  "intersection/3", "union/3", "difference/3", "disjoint/2", "sum_list/2",
  "product_list/2", "max_list/2", "min_list/2", "average_list/2", "maplist/2",
  "maplist/3", "maplist/4", "foldl/4", "scanl/4", "include/3", "exclude/3",
  "partition/4", "zip/3", "pairs_keys/2", "pairs_values/2", "pairs_keys_values/3",
  "get_assoc/3", "put_assoc/4", "factorial/2", "fibonacci/2", "power/3",
  "gcd_value/3", "lcm_value/3", "even_number/1", "odd_number/1", "divides/2",
  "is_prime/1", "divisors/2", "collatz_steps/2", "path/4", "reachable/3",
  "same_length/2", "list_max_index/3", "count_occurrences/3", "remove_duplicates/2",
  "rotate_left/2", "rotate_right/2", "chunk/3",
];
export const LIBRARIES = new Map([
  ["lists", { description: "List processing predicates", exports: STDLIB_EXPORTS }],
  ["apply", { description: "Higher-order list predicates", exports: ["maplist/2", "maplist/3", "maplist/4", "foldl/4", "scanl/4", "include/3", "exclude/3", "partition/4"] }],
  ["assoc", { description: "Association lists", exports: ["get_assoc/3", "put_assoc/4"] }],
  ["pairs", { description: "Key-value pair helpers", exports: ["pairs_keys/2", "pairs_values/2", "pairs_keys_values/3"] }],
  ["dcg", { description: "Definite clause grammars via phrase/2 and phrase/3", exports: [] }],
  ["random", { description: "Random helpers", exports: [] }],
]);
export const PREDICATE_DOCS = [
  ["true/0", "Always succeeds"],
  ["fail/0", "Always fails and forces backtracking"],
  ["!/0", "Cut: prune choicepoints created since the parent predicate was invoked"],
  ["repeat/0", "Succeeds infinitely often on backtracking"],
  ["call/1", "Call a goal term"],
  ["once/1", "Call a goal and commit to its first solution"],
  ["\\+/1", "Negation as failure"],
  ["=/2", "Unify two terms"],
  ["\\=/2", "Succeed if two terms do not unify"],
  ["==/2", "Term identity without binding"],
  ["is/2", "Evaluate an arithmetic expression and unify"],
  ["findall/3", "Collect all solutions of a goal into a list"],
  ["bagof/3", "Collect solutions grouped by free variables"],
  ["setof/3", "Like bagof/3 with sorted duplicate-free results"],
  ["assertz/1", "Assert a clause at the end of a dynamic predicate"],
  ["asserta/1", "Assert a clause at the start of a dynamic predicate"],
  ["retract/1", "Remove a matching clause, backtracking over matches"],
  ["retractall/1", "Remove all matching clauses"],
  ["phrase/2", "Run a DCG nonterminal over a complete list"],
  ["phrase/3", "Run a DCG nonterminal leaving a remainder list"],
  ["member/2", "Element membership in a list, enumerating on backtracking"],
  ["append/3", "Concatenate or split lists"],
  ["select/3", "Select an element and the remaining list"],
  ["permutation/2", "Permute a list"],
  ["reverse/2", "Reverse a list"],
  ["length/2", "Relate a list to its length in either direction"],
  ["sort/2", "Sort a list in standard order, removing duplicates"],
  ["msort/2", "Sort a list keeping duplicates"],
  ["keysort/2", "Sort Key-Value pairs by key"],
  ["between/3", "Enumerate or test integers in a range"],
  ["succ/2", "Successor relation for non-negative integers"],
  ["functor/3", "Relate a term to its functor name and arity"],
  ["arg/3", "Access an argument of a compound term"],
  ["=../2", "Univ: convert between a term and a list"],
  ["copy_term/2", "Copy a term with fresh variables"],
  ["atom_chars/2", "Convert between an atom and a list of characters"],
  ["atom_codes/2", "Convert between an atom and a list of character codes"],
  ["number_chars/2", "Convert between a number and characters"],
  ["write/1", "Write a term to the output buffer"],
  ["format/2", "Formatted output with ~w, ~a, ~d, ~n and ~~"],
  ["catch/3", "Call a goal catching thrown terms"],
  ["throw/1", "Throw a term to the nearest catch/3"],
  ["listing/0", "List all predicates in the current module"],
  ["current_predicate/1", "Enumerate known predicate indicators"],
];
export function libraryNames() {
  return [...LIBRARIES.keys()].sort();
}
export function docsFor(indicatorText) {
  const found = PREDICATE_DOCS.find(([name]) => name === indicatorText);
  return found ? found[1] : null;
}
export function searchDocs(keyword) {
  const needle = String(keyword).toLowerCase();
  return PREDICATE_DOCS.filter(([name, text]) => name.toLowerCase().includes(needle) || text.toLowerCase().includes(needle));
}
