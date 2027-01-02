# Stdlib math ranges

Import range helpers from `src/stdlib/math.mjs` or use the `math` namespace
from `src/stdlib/index.mjs`.

`inRange(x, a, b)` checks whether a number is in the inclusive range between
`a` and `b`. Either endpoint may come first, and equal endpoints match only
that value. Positive and negative infinity are valid values and endpoints.
Any NaN or non-number argument returns `false`; arguments are not coerced.

```js
inRange(2, 1, 3);              // true
inRange(2, 3, 1);              // true
inRange(Infinity, 0, Infinity); // true
inRange(NaN, 0, 1);            // false
```

The existing `clamp`, `lerp`, `inverseLerp`, `mapRange` and `smoothstep`
helpers remain available from the same module. `clamp` requires ordered
endpoints; `inverseLerp` requires distinct endpoints and preserves their
direction.
