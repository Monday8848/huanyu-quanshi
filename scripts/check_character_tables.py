#!/usr/bin/env python3
"""角色基本信息表核对：拿 docs/characters/*.md 的表格字段对 BWIKI 角色图鉴字段。

对照项：外文名、称号、所属（阵营）、命途、属性、稀有度、种族、配音、实装版本。
输出只打不一致项，人工判断是站点写错还是 BWIKI 缺失。
"""
import glob
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIELDS = {
    "外文名": "外文名",
    "称号": "称号",
    "所属": "阵营",
    "命途": "命途",
    "属性": "元素属性",
    "稀有度": "稀有度",
    "种族": "种族",
    "配音": "中文CV",
    "实装版本": "实装版本",
}


def parse_wiki(path):
    head = open(path, encoding="utf-8", errors="ignore").read(4000)
    if "{{角色图鉴" not in head:
        return None
    data = {}
    for key in FIELDS.values():
        m = re.search(rf"\|{key}=([^\n|]*)", head)
        if m:
            data[key] = m.group(1).strip()
    data["名称"] = (re.search(r"\|名称=([^\n|]*)", head) or [None, ""])[1].strip() \
        if re.search(r"\|名称=([^\n|]*)", head) else ""
    return data


def norm(s):
    return re.sub(r"[\s　]+", "", s or "")


def main():
    wiki = {}
    for p in glob.glob(os.path.join(ROOT, "raw/bwiki/*.txt")):
        d = parse_wiki(p)
        if d and d.get("名称"):
            wiki.setdefault(d["名称"], d)

    bad = 0
    checked = 0
    for p in glob.glob(os.path.join(ROOT, "docs/characters/*.md")):
        raw = open(p, encoding="utf-8").read()
        m = re.search(r"^title:\s*(.+)$", raw, re.M)
        if not m:
            continue
        name = m.group(1).strip().strip("'\"")
        if name not in wiki:
            continue
        d = wiki[name]
        table = dict(re.findall(r"^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|$", raw, re.M))
        checked += 1
        for site_key, wiki_key in FIELDS.items():
            if wiki_key not in d or site_key not in table:
                continue
            a, b = norm(table[site_key]), norm(d[wiki_key])
            a = a.replace("星", "星").replace("·", "")
            if not a or not b:
                continue
            if a != b:
                # 站点常把阵营写成「仙舟「罗浮」」这类含书名引号的写法，宽松比对
                if a.replace("「", "").replace("」", "").startswith(b.replace("「", "").replace("」", "")):
                    continue
                if b in a or a in b:
                    continue
                print(f"[{name}] {site_key}: 站点「{table[site_key]}」 / BWIKI「{d[wiki_key]}」")
                bad += 1
    print(f"\n核对 {checked} 个角色页，不一致 {bad} 项")


if __name__ == "__main__":
    main()
