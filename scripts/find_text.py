#!/usr/bin/env python3
"""按片段反查原文：先在 BWIKI 与 TextMap 中定位，再打印上下文。

用法: python3 scripts/find_text.py 关键词片段 [--win 120] [--limit 5]
"""
import argparse
import glob
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def norm(s):
    s = re.sub(r"<[^<>]{0,40}>", "", s)
    return re.sub(r"[^\u4e00-\u9fff0-9A-Za-z]", "", s)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("needle")
    ap.add_argument("--win", type=int, default=150)
    ap.add_argument("--limit", type=int, default=6)
    args = ap.parse_args()
    n = norm(args.needle)
    shown = 0

    for p in glob.glob(os.path.join(ROOT, "raw/bwiki/*.txt")):
        raw = open(p, encoding="utf-8", errors="ignore").read()
        if n in norm(raw):
            for field in raw.split("\n"):
                if n in norm(field):
                    print(f"[BWIKI {os.path.basename(p)}]")
                    for seg in re.split(r"<br\s*/?>", field):
                        if n in norm(seg):
                            print("  ", seg.strip()[:400])
                    shown += 1
                    break
        if shown >= args.limit:
            return

    tm = json.load(open(os.path.join(ROOT, "raw/gamedata/TextMapCHS.json"), encoding="utf-8"))
    for k, v in tm.items():
        if not isinstance(v, str):
            continue
        if n in norm(v):
            print(f"[TextMap {k[:8]}] {v[:600]}")
            shown += 1
            if shown >= args.limit:
                return
    if not shown:
        print("（未找到）")


if __name__ == "__main__":
    main()
