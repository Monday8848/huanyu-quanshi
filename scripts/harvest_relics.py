#!/usr/bin/env python3.11
"""BWIKI 遗器套装 → docs/items/relics/<套装名>.md

- Category:遗器 全量（含位面饰品）
- 模板 {{遗器套装|…}} 平衡解析
- 隧洞遗器四部位（头/手/躯干/脚），位面饰品两部位（位面球/连结绳）
- 故事文本本地缓存 raw/bwiki/relics，重试退避
"""
import json
import os
import re
import time
import urllib.parse
import urllib.request

API = "https://wiki.biligame.com/sr/api.php"
OUT = "/workspace/寰宇全事/docs/items/relics"
CACHE = "/workspace/寰宇全事/raw/bwiki/relics"
os.makedirs(OUT, exist_ok=True)
os.makedirs(CACHE, exist_ok=True)
WARN = []

# ---------- API ----------

def api_list_members(category):
    q = urllib.parse.urlencode({
        "action": "query", "list": "categorymembers",
        "cmtitle": f"Category:{category}", "cmlimit": "max", "format": "json",
    })
    d = None
    for a in range(4):
        try:
            req = urllib.request.Request(f"{API}?{q}", headers={"User-Agent": "hyq-harvest/1.0"})
            d = json.load(urllib.request.urlopen(req, timeout=60))
            break
        except Exception as e:
            print(f"列表拉取重试 {a+1}: {e}")
            time.sleep(4 * (a + 1))
    if d is None:
        raise RuntimeError("分类列表拉取失败")
    return [m["title"] for m in d["query"]["categorymembers"]]


def fetch_wikitext(title, tries=4):
    safe = re.sub(r'[\\/:*?"<>|]', "_", title)
    cpath = os.path.join(CACHE, safe + ".txt")
    if os.path.exists(cpath) and os.path.getsize(cpath) > 0:
        return open(cpath, encoding="utf-8").read()
    q = urllib.parse.urlencode({
        "action": "parse", "page": title, "prop": "wikitext",
        "format": "json", "redirects": 1,
    })
    last = None
    for a in range(tries):
        try:
            req = urllib.request.Request(f"{API}?{q}", headers={"User-Agent": "hyq-harvest/1.0"})
            d = json.load(urllib.request.urlopen(req, timeout=60))
            wt = d["parse"]["wikitext"]
            wt = wt if isinstance(wt, str) else wt.get("*", "")
            open(cpath, "w", encoding="utf-8").write(wt)
            return wt
        except Exception as e:
            last = e
            time.sleep(2.5 * (a + 1))
    raise RuntimeError(f"{title}: {last}")


# ---------- 解析 ----------

def parse_template(text, name):
    """返回 {{name|…}} 模板参数 dict。平衡计数防嵌套误切。"""
    start = None
    depth = 0
    i = 0
    while i < len(text) - 1:
        if text[i:i + 2] == "{{":
            if depth == 0 and re.match(r"\{\{\s*" + re.escape(name) + r"\s*(\||\n)", text[i:i + 40]):
                start = i
            depth += 1
            i += 2
        elif text[i:i + 2] == "}}":
            depth -= 1
            if depth == 0 and start is not None:
                return text[start + 2:i - 2 + 1]
            i += 2
        else:
            i += 1
    return None


def split_params(body):
    """按顶层 | 切参数，返回 {key: value}，重复键取首个。"""
    params = {}
    depth = 0
    cur = []
    parts = []
    i = 0
    while i < len(body):
        two = body[i:i + 2]
        if two == "{{" or two == "[[":
            depth += 1
            cur.append(two); i += 2
        elif two == "}}" or two == "]]":
            depth -= 1
            cur.append(two); i += 2
        elif body[i] == "|" and depth == 0:
            parts.append("".join(cur)); cur = []; i += 1
        else:
            cur.append(body[i]); i += 1
    parts.append("".join(cur))
    for p in parts:
        if "=" in p:
            k, _, v = p.partition("=")
            k = k.strip()
            if k and k not in params:
                params[k] = v.strip()
    return params


def clean_text(s):
    """wikitext → markdown 纯文本"""
    if not s:
        return ""
    # {{颜色|描述2|12%}} → 12%（取末参）
    s = re.sub(r"\{\{\s*颜色\s*\|[^{}]*\|([^{}]*)\}\}", r"\1", s)
    s = re.sub(r"\{\{\s*颜色\s*\|([^{}]*)\}\}", r"\1", s)
    # 其余裸模板剥壳保内容
    s = re.sub(r"\{\{\s*([^{}|]*)\|([^{}]*)\}\}", r"\2", s)
    s = re.sub(r"\{\{\s*([^{}|]*)\}\}", r"\1", s)
    # 内链 [[a|b]] → b；[[a]] → a
    s = re.sub(r"\[\[([^|\]]*)\|([^\]]*)\]\]", r"\2", s)
    s = re.sub(r"\[\[([^\]]*)\]\]", r"\1", s)
    # <br> 变体 → 段落换行
    s = re.sub(r"<br\s*/?>", "\n\n", s, flags=re.I)
    # 注释
    s = re.sub(r"<!--.*?-->", "", s, flags=re.S)
    # 剩余 HTML 标签剥壳
    s = re.sub(r"<[^>]+>", "", s)
    # 实体
    ENT = {"&nbsp;": " ", "&bull;": "·", "&amp;": "&", "&#x7c;": "|", "&#x27;": "'"}
    for k, v in ENT.items():
        s = s.replace(k, v)
    s = re.sub(r"[ \t]+\n", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def one_line(s, limit=110):
    """效果/描述压成一行；剥尾部句号避免拼接出「。；」「。。」"""
    s = clean_text(s).replace("\n", " ")
    s = re.sub(r"\s+", " ", s).strip()
    s = s.rstrip("。，；；.")
    return s[:limit]


# ---------- 生成 ----------

PART_CAVE = [("头部", "头部描述", "头部故事"), ("手部", "手部描述", "手部故事"),
             ("躯干", "躯干描述", "躯干故事"), ("脚部", "脚部描述", "脚部故事")]
PART_PLANAR = [("位面球", "位面球描述", "位面球故事"), ("连结绳", "连结绳描述", "连结绳故事")]

CREDIT = "\n---\n\n> 套装故事文字出自《崩坏：星穹铁道》游戏内遗器文案，版权归米哈游所有，本站仅作学习研究用途。\n"


def gen_entry(title, meta):
    name = clean_text(meta.get("名称") or "").strip()
    if not name or name in ("{{PAGENAME}}", ""):
        name = title.strip()
    kind = clean_text(meta.get("类别") or "").strip() or "遗器"
    ver = clean_text(meta.get("实装版本") or "").strip()
    tag = clean_text(meta.get("TAG") or "").strip()
    acquire = clean_text(meta.get("获取方式") or "").strip()
    e2 = clean_text(meta.get("两件套效果") or "").strip()
    e4 = clean_text(meta.get("四件套效果") or "").strip()
    parts = PART_CAVE if kind != "位面饰品" else PART_PLANAR
    # 部位实际有故事的数量
    has_story = [(pn, pd, ps) for pn, pd, ps in parts if clean_text(meta.get(ps) or "")]
    if not has_story:
        WARN.append(f"[无故事] {title}")
        return None

    lines = []
    lines.append("---")
    lines.append(f"title: {name}")
    lines.append("type: item")
    sum2 = one_line(e2, 60)
    sum4 = one_line(e4, 60)
    sm = f"{kind}套装。两件套：{sum2 or '—'}"
    if sum4:
        sm += f"；四件套：{sum4}"
    lines.append("summary: >-")
    lines.append(f"  {sm}")
    lines.append("tags:")
    lines.append("  group:")
    lines.append("    - 遗器")
    lines.append("  kind:")
    lines.append(f"    - {kind}")
    if ver:
        lines.append(f'version: "{ver}"')
    if acquire:
        lines.append(f"acquisition: {one_line(acquire, 40)}")
    lines.append("---")
    lines.append("")
    lines.append(f"# {name}")
    lines.append("")
    lines.append(f"> {kind}套装，实装于 {ver or '?'} 版本。两件套：{sum2 or '—'}" +
                 (f"；四件套：{sum4}。" if sum4 else "。"))
    lines.append("")
    lines.append("## 基本信息")
    lines.append("")
    lines.append("| 项目 | 内容 |")
    lines.append("|------|------|")
    lines.append(f"| 类别 | {kind} |")
    if ver:
        lines.append(f"| 实装版本 | {ver} |")
    if tag:
        lines.append(f"| 收词标签 | {one_line(tag, 60)} |")
    part_names = "、".join(clean_text(meta.get(pn) or "") for pn, _, _ in parts if clean_text(meta.get(pn) or ""))
    if part_names:
        lines.append(f"| 部位 | {one_line(part_names, 80)} |")
    if acquire:
        lines.append(f"| 获取方式 | {one_line(acquire, 60)} |")
    lines.append("")
    lines.append("## 套装效果")
    lines.append("")
    lines.append(f"- **两件套**：{e2 or '—'}")
    if e4:
        lines.append(f"- **四件套**：{e4}")
    lines.append("")
    lines.append("## 部位故事")
    for pn, pd, ps in has_story:
        pname = clean_text(meta.get(pn) or "") or pn
        pdesc = clean_text(meta.get(pd) or "")
        story = clean_text(meta.get(ps) or "")
        lines.append("")
        lines.append(f"### {pname}")
        lines.append("")
        if pdesc:
            lines.append(f"*{pdesc}*")
            lines.append("")
        lines.append(story)
    lines.append(CREDIT)
    return "\n".join(lines) + "\n"


def main():
    titles = api_list_members("遗器")
    print(f"遗器分类 {len(titles)} 页")
    done = 0
    for i, t in enumerate(titles):
        try:
            wt = fetch_wikitext(t)
        except Exception as e:
            WARN.append(f"[拉取失败] {e}")
            continue
        body = parse_template(wt, "遗器套装")
        if body is None:
            WARN.append(f"[无模板] {t}")
            continue
        meta = split_params(body)
        md = gen_entry(t, meta)
        if md is None:
            continue
        name = clean_text(meta.get("名称") or "").strip()
        if not name or "PAGENAME" in name.upper():
            name = t.strip()
        safe = re.sub(r'[\\/:*?"<>|]', "_", name)
        with open(os.path.join(OUT, safe + ".md"), "w", encoding="utf-8") as f:
            f.write(md)
        done += 1
        if i % 15 == 14:
            print(f"  …{i+1}/{len(titles)} 已生成 {done}")
    print(f"生成 {done} 条，警告 {len(WARN)}")
    for w in WARN[:20]:
        print(" ", w)


if __name__ == "__main__":
    main()
