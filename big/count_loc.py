#!/usr/bin/env python3
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
EXTS = {".js", ".paw", ".py"}


def real_loc(path):
    count = 0
    in_block = False
    for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        s = raw.strip()
        if not s:
            continue
        if in_block:
            if "*/" in s:
                in_block = False
                s = s.split("*/", 1)[1].strip()
                if not s:
                    continue
            else:
                continue
        if s.startswith("/*"):
            if "*/" not in s[2:]:
                in_block = True
            continue
        if s.startswith("//") or s.startswith("#"):
            continue
        count += 1
    return count


def main():
    files = [p for p in ROOT.rglob("*") if p.is_file() and p.suffix in EXTS]
    by_ext = Counter()
    total = 0
    size = 0
    for p in sorted(files):
        n = real_loc(p)
        by_ext[p.suffix] += n
        total += n
        size += p.stat().st_size
    print(f"real_loc={total}")
    print(f"files={len(files)}")
    print(f"bytes={size}")
    for ext in sorted(by_ext):
        print(f"{ext}={by_ext[ext]}")
    print("PASS" if total >= 100000 else "FAIL")
    return 0 if total >= 100000 else 1


if __name__ == "__main__":
    sys.exit(main())
