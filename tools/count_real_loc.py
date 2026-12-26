#!/usr/bin/env python3
"""Count *real* lines of code: non-blank lines that contain code.

A line counts only if, after removing comments, something other than
whitespace remains. Comment markers inside string literals do not start
comments, and quotes inside comments do not start strings. Supported
comment styles: ``//``, ``/* ... */``, ``#``, ``--``, ``<!-- ... -->``
and Lua long comments, chosen per file extension (or shebang).

Known limits (documented in docs/architecture-20k.md): JavaScript regex
literals containing ``//`` or quotes can confuse the lexer, C++ raw
strings are handled, Rust lifetimes (``'a``) are not treated as char
literals unless a closing quote follows on the same token.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import os
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

DEFAULT_EXCLUDE_DIRS = {
    ".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv",
    "dist", "build", "target", ".next", ".cache", "coverage", "vendor",
}
DEFAULT_EXCLUDE_SUFFIXES = {".min.js", ".min.css", ".map", ".lock"}


@dataclass(frozen=True)
class Language:
    name: str
    line_comments: tuple[str, ...] = ()
    block_comments: tuple[tuple[str, str], ...] = ()
    # (delimiter, escapes_with_backslash, may_span_lines, is_template)
    strings: tuple[tuple[str, bool, bool, bool], ...] = ()
    triple_strings: bool = False          # Python-style ''' and \"\"\"
    raw_string_prefix: bool = False       # r"..." disables escapes
    cpp_raw_strings: bool = False         # R"delim( ... )delim"
    char_literals: bool = False           # 'a' counts, 'a (lifetime) does not


C_LIKE = dict(
    line_comments=("//",),
    block_comments=(("/*", "*/"),),
    strings=(('"', True, False, False),),
    char_literals=True,
)
JS_LIKE = dict(
    line_comments=("//",),
    block_comments=(("/*", "*/"),),
    strings=(('"', True, False, False), ("'", True, False, False),
             ("`", True, True, True)),
)
HASH_LIKE = dict(
    line_comments=("#",),
    strings=(('"', True, False, False), ("'", True, False, False)),
)
PYTHON_LIKE = dict(
    line_comments=("#",),
    strings=(('"', True, False, False), ("'", True, False, False)),
    triple_strings=True,
    raw_string_prefix=True,
)

LANGUAGES: dict[str, Language] = {}


def _register(exts: str, name: str, **kw) -> None:
    lang = Language(name=name, **kw)
    for ext in exts.split():
        LANGUAGES[ext] = lang


_register(".c .h .cpp .cc .cxx .hpp .hh .cs .java .kt .kts .scala .swift "
          ".go .rs .php .dart .groovy .m .mm .zig .v .d .paw .holyc .hc",
          "c-like", **{**C_LIKE, "cpp_raw_strings": True,
                       "raw_string_prefix": True})
_register(".js .mjs .cjs .jsx .ts .mts .cts .tsx", "javascript", **JS_LIKE)
_register(".py .pyi", "python", **PYTHON_LIKE)
_register(".rb .pl .pm .r .jl .ex .exs .cr .nim .tcl .awk", "hash", **HASH_LIKE)
_register(".sh .bash .zsh .fish .ps1 .psm1 .yaml .yml .toml .ini .cfg "
          ".dockerfile .mk .cmake", "hash", **HASH_LIKE)
_register(".css .scss .less", "css", block_comments=(("/*", "*/"),),
          strings=(('"', True, False, False), ("'", True, False, False)))
_register(".html .htm .xml .svg .vue .svelte", "markup",
          block_comments=(("<!--", "-->"),),
          strings=(('"', False, True, False), ("'", False, True, False)))
_register(".sql", "sql", line_comments=("--",),
          block_comments=(("/*", "*/"),),
          strings=(("'", True, False, False), ('"', True, False, False)))
_register(".lua", "lua", line_comments=("--",),
          block_comments=(("--[[", "]]"),),
          strings=(('"', True, False, False), ("'", True, False, False)))
_register(".hs .elm .ml .mli .fs .fsx", "ml", line_comments=("--",),
          block_comments=(("{-", "-}"),),
          strings=(('"', True, False, False),), char_literals=True)
_register(".lisp .cl .scm .rkt .clj .cljs", "lisp", line_comments=(";",),
          strings=(('"', True, True, False),))
_register(".wat .wast", "wat", line_comments=(";;",),
          block_comments=(("(;", ";)"),),
          strings=(('"', True, False, False),))

SHEBANG_LANGUAGES = {
    "python": "python", "python3": "python", "node": "javascript",
    "deno": "javascript", "bun": "javascript", "bash": "hash",
    "sh": "hash", "zsh": "hash", "ruby": "hash", "perl": "hash",
}


def language_for(path: Path, head: bytes) -> Language | None:
    name = path.name.lower()
    if name in ("dockerfile", "makefile", "cmakelists.txt"):
        return LANGUAGES[".dockerfile"]
    lang = LANGUAGES.get(path.suffix.lower())
    if lang is not None:
        return lang
    if head.startswith(b"#!"):
        first = head.split(b"\n", 1)[0].decode("utf-8", "replace")
        for token in first.replace("/", " ").split():
            if token in SHEBANG_LANGUAGES:
                return next(l for l in LANGUAGES.values()
                            if l.name == SHEBANG_LANGUAGES[token])
    return None


@dataclass
class FileReport:
    path: str
    language: str
    total_lines: int = 0
    code_lines: int = 0
    comment_lines: int = 0
    blank_lines: int = 0
    mixed_lines: int = 0        # code + trailing comment
    bytes: int = 0
    sha256: str = ""
    repeated_code_lines: int = 0  # code lines identical to an earlier one
    longest_line: int = 0

    @property
    def repeat_ratio(self) -> float:
        return round(self.repeated_code_lines / self.code_lines, 4) \
            if self.code_lines else 0.0

    def as_dict(self) -> dict:
        d = dict(self.__dict__)
        d["repeat_ratio"] = self.repeat_ratio
        return d


@dataclass
class _Frame:
    """One lexer stack frame: a string, block comment or template expr."""
    kind: str                   # string | block | template_expr
    end: str = ""
    escapes: bool = True
    multiline: bool = False
    template: bool = False
    brace_depth: int = 0


def _is_word_char(ch: str) -> bool:
    return ch.isalnum() or ch in "_$"


def _raw_prefix_before(text: str, i: int) -> bool:
    """True if the quote at i is preceded by r/R (optionally rb, br, fr)."""
    j = i - 1
    letters = ""
    while j >= 0 and text[j].isalpha() and len(letters) < 3:
        letters = text[j].lower() + letters
        j -= 1
    if j >= 0 and _is_word_char(text[j]):
        return False
    return "r" in letters and all(c in "rbfu" for c in letters)


def _char_literal_end(text: str, i: int) -> int | None:
    """If text[i:] is a char literal like 'a' or '\\n', return end index."""
    n = len(text)
    if i + 1 >= n or text[i + 1] == "\n":
        return None
    if text[i + 1] == "\\":
        k = i + 2
        while k < n and text[k] not in "'\n" and k - i <= 10:
            k += 1
        return k + 1 if k < n and text[k] == "'" else None
    if i + 2 < n and text[i + 2] == "'" and text[i + 1] != "'":
        return i + 3
    return None


def scan_source(text: str, lang: Language) -> FileReport:
    """Classify every line of *text* as code / comment / blank / mixed."""
    rep = FileReport(path="", language=lang.name)
    seen_code: Counter[str] = Counter()
    stack: list[_Frame] = []
    i, n = 0, len(text)
    line_has_code = line_has_comment = False

    def end_line() -> None:
        nonlocal line_has_code, line_has_comment
        rep.total_lines += 1
        if line_has_code and line_has_comment:
            rep.mixed_lines += 1
            rep.code_lines += 1
        elif line_has_code:
            rep.code_lines += 1
        elif line_has_comment:
            rep.comment_lines += 1
        else:
            rep.blank_lines += 1
        line_has_code = line_has_comment = False

    # Pre-split for repeated-line detection; the lexer itself is a
    # single pass over the whole text so block comments and multiline
    # strings carry across lines correctly.
    raw_lines = text.split("\n")
    if raw_lines and raw_lines[-1] == "":
        raw_lines.pop()
    rep.longest_line = max((len(l) for l in raw_lines), default=0)

    line_start = 0
    while i < n:
        ch = text[i]
        if ch == "\n":
            if line_has_code:
                stripped = text[line_start:i].strip()
                if seen_code[stripped]:
                    rep.repeated_code_lines += 1
                seen_code[stripped] += 1
            end_line()
            # Non-multiline strings / line comments die at the newline.
            stack = [f for f in stack
                     if f.kind == "block" or f.multiline
                     or f.kind == "template_expr"]
            i += 1
            line_start = i
            continue

        top = stack[-1] if stack else None

        if top is not None and top.kind == "block":
            line_has_comment = True
            if text.startswith(top.end, i):
                i += len(top.end)
                stack.pop()
            else:
                i += 1
            continue

        if top is not None and top.kind == "string":
            line_has_code = True
            if top.template and text.startswith("${", i):
                stack.append(_Frame("template_expr", brace_depth=1))
                i += 2
                continue
            if top.escapes and ch == "\\" and i + 1 < n \
                    and text[i + 1] != "\n":
                i += 2
                continue
            if text.startswith(top.end, i):
                i += len(top.end)
                stack.pop()
                continue
            i += 1
            continue

        # Normal code (possibly inside a template ${ ... } expression).
        if ch in " \t\r\f\v":
            i += 1
            continue

        matched = False
        for start, end in lang.block_comments:
            if text.startswith(start, i):
                # Lua: --[[ must win over -- ; ordering in the table
                # already puts block checks before line checks.
                stack.append(_Frame("block", end=end))
                line_has_comment = True
                i += len(start)
                matched = True
                break
        if matched:
            continue
        for marker in lang.line_comments:
            if text.startswith(marker, i):
                # '#' in a URL fragment or C preprocessor line is still
                # a comment for counting purposes in hash languages;
                # in C-like languages '#' is not a marker at all.
                line_has_comment = True
                nl = text.find("\n", i)
                i = n if nl == -1 else nl
                matched = True
                break
        if matched:
            continue

        if lang.cpp_raw_strings and ch in "Rr" and i + 1 < n \
                and text[i + 1] == '"':
            paren = text.find("(", i + 2, i + 20)
            if paren != -1:
                delim = text[i + 2:paren]
                stack.append(_Frame("string", end=f'){delim}"',
                                    escapes=False, multiline=True))
                line_has_code = True
                i = paren + 1
                continue

        if lang.char_literals and ch == "'":
            end = _char_literal_end(text, i)
            if end is not None:
                line_has_code = True
                i = end
                continue
            # Rust lifetime / stray quote: plain code character.
            line_has_code = True
            i += 1
            continue

        string_opened = False
        for delim, escapes, multiline, template in lang.strings:
            if not text.startswith(delim, i):
                continue
            if lang.triple_strings and text.startswith(delim * 3, i):
                stack.append(_Frame(
                    "string", end=delim * 3,
                    escapes=escapes and not _raw_prefix_before(text, i),
                    multiline=True))
                i += 3
            else:
                raw = lang.raw_string_prefix and _raw_prefix_before(text, i)
                stack.append(_Frame("string", end=delim,
                                    escapes=escapes and not raw,
                                    multiline=multiline, template=template))
                i += len(delim)
            line_has_code = True
            string_opened = True
            break
        if string_opened:
            continue

        if top is not None and top.kind == "template_expr":
            if ch == "{":
                top.brace_depth += 1
            elif ch == "}":
                top.brace_depth -= 1
                if top.brace_depth == 0:
                    stack.pop()
                    line_has_code = True
                    i += 1
                    continue
        line_has_code = True
        i += 1

    if line_has_code or line_has_comment or (n and not text.endswith("\n")):
        if line_has_code:
            stripped = text[line_start:].strip()
            if seen_code[stripped]:
                rep.repeated_code_lines += 1
        end_line()
    return rep


def is_probably_binary(data: bytes) -> bool:
    return b"\x00" in data[:8192]


def count_file(path: Path, display: str) -> FileReport | None:
    try:
        data = path.read_bytes()
    except OSError as exc:
        print(f"warning: cannot read {path}: {exc}", file=sys.stderr)
        return None
    if is_probably_binary(data):
        return None
    lang = language_for(path, data[:256])
    if lang is None:
        return None
    text = data.decode("utf-8", errors="replace")
    rep = scan_source(text, lang)
    rep.path = display
    rep.bytes = len(data)
    rep.sha256 = hashlib.sha256(data).hexdigest()
    return rep


def iter_files(roots: list[Path], exclude_dirs: set[str],
               include_exts: set[str] | None,
               follow_symlinks: bool) -> list[tuple[Path, str]]:
    """Yield (path, display_path); display is relative to its root."""
    found: list[tuple[Path, str]] = []
    seen_real: set[Path] = set()
    for root in roots:
        if root.is_file():
            candidates = [(root, root.name)]
        elif root.is_dir():
            candidates = []
            for dirpath, dirnames, filenames in os.walk(
                    root, followlinks=follow_symlinks):
                dirnames[:] = sorted(
                    d for d in dirnames
                    if d not in exclude_dirs and not d.startswith(".git"))
                for fn in sorted(filenames):
                    p = Path(dirpath) / fn
                    rel = str(p.relative_to(root))
                    if len(roots) > 1:
                        # Keep directory attribution unambiguous when
                        # several roots are scanned in one run.
                        rel = f"{root.name}/{rel}"
                    candidates.append((p, rel))
        else:
            print(f"warning: no such path: {root}", file=sys.stderr)
            continue
        for path, display in candidates:
            lower = path.name.lower()
            if any(lower.endswith(s) for s in DEFAULT_EXCLUDE_SUFFIXES):
                continue
            if include_exts and path.suffix.lower() not in include_exts:
                continue
            try:
                real = path.resolve()
            except OSError:
                real = path
            if real in seen_real:      # same file via two roots/symlink
                continue
            seen_real.add(real)
            found.append((path, display))
    return found


@dataclass
class Summary:
    files: list[FileReport] = field(default_factory=list)

    def totals(self) -> dict:
        t = Counter()
        for f in self.files:
            for key in ("total_lines", "code_lines", "comment_lines",
                        "blank_lines", "mixed_lines", "bytes",
                        "repeated_code_lines"):
                t[key] += getattr(f, key)
        t["files"] = len(self.files)
        return dict(t)

    def by_directory(self) -> dict[str, dict]:
        groups: dict[str, Counter] = defaultdict(Counter)
        for f in self.files:
            parts = Path(f.path).parts
            # Attribute a file to every ancestor so parent totals
            # include children; "." is the grand total bucket.
            for depth in range(len(parts)):
                key = "/".join(parts[:depth]) or "."
                g = groups[key]
                g["files"] += 1
                g["code_lines"] += f.code_lines
                g["comment_lines"] += f.comment_lines
                g["blank_lines"] += f.blank_lines
        return {k: dict(v) for k, v in sorted(groups.items())}

    def by_language(self) -> dict[str, dict]:
        groups: dict[str, Counter] = defaultdict(Counter)
        for f in self.files:
            g = groups[f.language]
            g["files"] += 1
            g["code_lines"] += f.code_lines
            g["comment_lines"] += f.comment_lines
            g["blank_lines"] += f.blank_lines
        return {k: dict(v) for k, v in sorted(groups.items())}

    def duplicate_groups(self) -> list[list[str]]:
        by_hash: dict[str, list[str]] = defaultdict(list)
        for f in self.files:
            if f.code_lines:
                by_hash[f.sha256].append(f.path)
        return sorted(g for g in by_hash.values() if len(g) > 1)

    def suspicious(self, repeat_threshold: float) -> list[dict]:
        """Files whose code is mostly repeated lines (filler smell)."""
        out = []
        for f in self.files:
            if f.code_lines >= 50 and f.repeat_ratio >= repeat_threshold:
                out.append({"path": f.path, "code_lines": f.code_lines,
                            "repeat_ratio": f.repeat_ratio})
        return sorted(out, key=lambda d: -d["repeat_ratio"])

    def as_dict(self, repeat_threshold: float = 0.5) -> dict:
        return {
            "tool": "count_real_loc",
            "definition": "non-blank lines containing code after "
                          "comment removal; strings are code",
            "totals": self.totals(),
            "by_language": self.by_language(),
            "by_directory": self.by_directory(),
            "duplicate_file_groups": self.duplicate_groups(),
            "suspicious_repeat_files": self.suspicious(repeat_threshold),
            "files": [f.as_dict() for f in self.files],
        }


def render_table(summary: Summary, per_file: bool, top: int) -> str:
    t = summary.totals()
    lines = [
        f"{'code':>8} {'comment':>8} {'blank':>8} {'files':>6}  scope",
        f"{t.get('code_lines', 0):>8} {t.get('comment_lines', 0):>8} "
        f"{t.get('blank_lines', 0):>8} {t.get('files', 0):>6}  TOTAL",
    ]
    for lang, g in summary.by_language().items():
        lines.append(f"{g['code_lines']:>8} {g['comment_lines']:>8} "
                     f"{g['blank_lines']:>8} {g['files']:>6}  [{lang}]")
    lines.append("")
    lines.append("per directory (code lines, ancestors include children):")
    for directory, g in summary.by_directory().items():
        if directory != ".":
            lines.append(f"{g['code_lines']:>8} {g['comment_lines']:>8} "
                         f"{g['blank_lines']:>8} {g['files']:>6}  "
                         f"{directory}/")
    if per_file:
        lines.append("")
        lines.append("per file (largest first):")
        ranked = sorted(summary.files, key=lambda f: -f.code_lines)
        for f in ranked[:top] if top else ranked:
            lines.append(f"{f.code_lines:>8} {f.comment_lines:>8} "
                         f"{f.blank_lines:>8} {'':>6}  {f.path}")
    dups = summary.duplicate_groups()
    if dups:
        lines.append("")
        lines.append(f"duplicate file groups: {len(dups)}")
        for group in dups:
            lines.append("  = " + " == ".join(group))
    return "\n".join(lines)


def render_csv(summary: Summary) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["path", "language", "code_lines", "comment_lines",
                     "blank_lines", "mixed_lines", "total_lines",
                     "repeat_ratio", "bytes", "sha256"])
    for f in summary.files:
        writer.writerow([f.path, f.language, f.code_lines, f.comment_lines,
                         f.blank_lines, f.mixed_lines, f.total_lines,
                         f.repeat_ratio, f.bytes, f.sha256])
    return buf.getvalue()


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description="Count real LOC (non-blank, comment-free code lines).")
    p.add_argument("paths", nargs="*", default=["."],
                   help="files or directories to scan (default: .)")
    p.add_argument("--format", choices=("table", "json", "csv"),
                   default="table")
    p.add_argument("--json", action="store_true",
                   help="shortcut for --format json")
    p.add_argument("--per-file", action="store_true",
                   help="list every file in table output")
    p.add_argument("--top", type=int, default=0,
                   help="with --per-file, show only the N largest files")
    p.add_argument("--exclude-dir", action="append", default=[],
                   metavar="NAME", help="extra directory name to skip")
    p.add_argument("--include-ext", action="append", default=[],
                   metavar=".ext", help="only count these extensions")
    p.add_argument("--fail-under", type=int, default=None, metavar="N",
                   help="exit 2 if total real LOC is below N")
    p.add_argument("--repeat-threshold", type=float, default=0.5,
                   help="flag files at/above this repeated-line ratio")
    p.add_argument("--follow-symlinks", action="store_true")
    p.add_argument("--output", metavar="FILE",
                   help="write the report to FILE instead of stdout")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    roots = [Path(p) for p in args.paths]
    include = {e if e.startswith(".") else "." + e
               for e in (x.lower() for x in args.include_ext)} or None
    exclude = DEFAULT_EXCLUDE_DIRS | set(args.exclude_dir)

    summary = Summary()
    for path, display in iter_files(roots, exclude, include,
                                    args.follow_symlinks):
        rep = count_file(path, display)
        if rep is not None:
            summary.files.append(rep)
    summary.files.sort(key=lambda f: f.path)

    fmt = "json" if args.json else args.format
    if fmt == "json":
        rendered = json.dumps(summary.as_dict(args.repeat_threshold),
                              indent=2, ensure_ascii=False)
    elif fmt == "csv":
        rendered = render_csv(summary)
    else:
        rendered = render_table(summary, args.per_file, args.top)

    if args.output:
        Path(args.output).write_text(rendered + "\n", encoding="utf-8")
    else:
        print(rendered)

    total = summary.totals().get("code_lines", 0)
    if args.fail_under is not None and total < args.fail_under:
        print(f"FAIL: real LOC {total} < required {args.fail_under}",
              file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
