#!/usr/bin/env python3
"""事件页字段核对：docs/events/*.md 的「类型 / 版本 / 地点」对 BWIKI 任务页头部。

BWIKI 任务页有两种模板：{{系列任务 ...}} 与 {{任务 ...}}，字段名为
任务类型 / 所属版本 / 任务地区。只比对能同名的页，找不到就跳过。
"""
import glob
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def wiki_fields(name):
    path = os.path.join(ROOT, "raw/bwiki", name + ".txt")
    if not os.path.exists(path):
        return None
    head = open(path, encoding="utf-8", errors="ignore").read(3000)
    if "{{系列任务" not in head and "{{任务" not in head:
        return None
    out = {}
    for src, dst in (("任务类型", "类型"), ("所属版本", "版本"), ("任务地区", "地点")):
        m = re.search(rf"\|{src}=([^\n|}}]*)", head)
        if m and m.group(1).strip():
            out[dst] = m.group(1).strip()
    return out or None


def main():
    n = bad = 0
    for p in sorted(glob.glob(os.path.join(ROOT, "docs/events/*.md"))):
        raw = open(p, encoding="utf-8").read()
        m = re.search(r"^title:\s*(.+)$", raw, re.M)
        if not m:
            continue
        title = m.group(1).strip().strip("'\"")
        w = wiki_fields(title)
        if not w:
            continue
        table = dict(re.findall(r"^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|$", raw, re.M))
        n += 1
        for k in ("类型", "版本", "地点"):
            if k in w and k in table:
                a = re.sub(r"\s", "", table[k])
                b = re.sub(r"\s", "", w[k])
                if a == b or a in b or b in a:
                    continue
                print(f"[{title}] {k}: 站点「{table[k]}」 / BWIKI「{w[k]}」")
                bad += 1
    print(f"\n核对 {n} 个事件页，不一致 {bad} 项")


if __name__ == "__main__":
    main()
