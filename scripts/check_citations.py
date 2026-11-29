#!/usr/bin/env python3
"""引文与专名核对：把每个词条的引文、书名、专名对照 TextMap 与 BWIKI 原文。

用法：
    python3 scripts/check_citations.py            # 全量报告
    python3 scripts/check_citations.py --zero     # 只看完全无据的引文

判定口径：
- 引文先去掉标点再比对（游戏原文里 <br>、换行、省略号写法不统一）
- 整段命中即通过；否则按 40/30/24/20/16/12 字滑窗找最长可核片段
- 最长片段为 0 的列为「完全无据」，需要人工确认是改写还是漏抓资料
"""
import argparse
import glob
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def norm(s: str) -> str:
    # TextMap 里的换行是字面 "\n"（反斜杠 + n），不先去掉会在 blob 里留下字母 n
    s = s.replace("\\n", "").replace("\\r", "")
    # 剥掉 <br> <i> <s> 这类标签，否则标签里的字母会在 blob 里留下残渣
    s = re.sub(r"<[^<>]{0,40}>", "", s)
    # 注音只取表面文字：游戏内 {RUBY_B#读音}表面{RUBY_E#}，BWIKI {{注音|表面|读音}}
    s = re.sub(r"\{RUBY_B#[^}]*\}", "", s).replace("{RUBY_E#}", "")
    s = re.sub(r"\{\{注音\|([^|}]*)\|[^}]*\}\}", r"\1", s)
    s = re.sub(r"\{\{黑幕\|([^}]*)\}\}", r"\1", s)
    return re.sub(r"[^\u4e00-\u9fff0-9A-Za-z]", "", s)


def load_corpus():
    tm = json.load(open(os.path.join(ROOT, "raw/gamedata/TextMapCHS.json"), encoding="utf-8"))
    text = norm("\x00".join(v for v in tm.values() if isinstance(v, str)))
    wiki = norm("\x00".join(
        open(p, encoding="utf-8", errors="ignore").read()
        for p in glob.glob(os.path.join(ROOT, "raw/bwiki/*.txt"))
    ))
    return text, wiki


def longest_hit(n: str, hit) -> int:
    for length in (40, 30, 24, 20, 16, 12):
        for start in range(0, max(1, len(n) - length + 1), 4):
            if hit(n[start:start + length]):
                return length
    return 0


def quoted_blocks(path: str):
    """按整段引用块提取引号内文本，避免跨行引文被截断。"""
    lines = open(path, encoding="utf-8").read().split("\n")
    i = 0
    while i < len(lines):
        if lines[i].strip().startswith(">"):
            j, buf = i, []
            while j < len(lines) and lines[j].strip().startswith(">"):
                buf.append(lines[j].strip().lstrip(">").strip())
                j += 1
            body = " ".join(buf).replace("**", "")
            for q in re.findall(r"[「『]([^」』]{8,})[」』]", body):
                yield i + 1, q
            i = j
        else:
            i += 1


def inline_quotes(path: str):
    """正文（非引用块）里的「」『』短引，用来抓叙述中夹杂的转述引文。"""
    lines = open(path, encoding="utf-8").read().split("\n")
    for i, line in enumerate(lines, 1):
        if line.strip().startswith(">") or line.strip().startswith("|"):
            continue
        body = line.replace("**", "")
        body = re.sub(r"\[([^\]]*)\]\([^)]*\)", "", body)  # 去掉站内链接，避免链接文字被当成引文
        for q in re.findall(r"[「『]([^」』]{10,})[」』]", body):
            yield i, q


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--zero", action="store_true", help="只输出完全无据的引文")
    ap.add_argument("--inline", action="store_true", help="另外检查正文里的短引")
    args = ap.parse_args()

    text, wiki = load_corpus()

    def hit(s: str) -> bool:
        return s in text or s in wiki

    books = {os.path.splitext(os.path.basename(p))[0]
             for p in glob.glob(os.path.join(ROOT, "docs/books/*.md"))}

    pages = [p for p in glob.glob(os.path.join(ROOT, "docs/**/*.md"), recursive=True)
             if "/books/" not in p and "/dist/" not in p]

    zero, partial, book_refs = [], [], []
    for path in pages:
        rel = os.path.relpath(path, ROOT)
        raw = open(path, encoding="utf-8").read()

        for title in set(re.findall(r"《([^》]{1,30})》", raw)):
            if title in books or hit(norm(title)) or title == "崩坏：星穹铁道":
                continue
            book_refs.append((rel, title))

        for lineno, q in quoted_blocks(path):
            n = norm(q)
            if len(n) < 8 or hit(n):
                continue
            span = longest_hit(n, hit)
            (zero if span == 0 else partial).append((rel, lineno, span, q[:60]))

        if args.inline:
            for lineno, q in inline_quotes(path):
                n = norm(q)
                if len(n) < 10 or hit(n):
                    continue
                span = longest_hit(n, hit)
                (zero if span == 0 else partial).append((rel, lineno, span, q[:60]))

    print(f"书名号存疑 {len(book_refs)}  引文完全无据 {len(zero)}  引文部分匹配 {len(partial)}\n")
    if not args.zero:
        for rel, title in book_refs[:20]:
            print(f"[书名] {rel} 《{title}》")
    for rel, lineno, _span, snippet in zero[:40]:
        print(f"[无据] {rel}:{lineno} {snippet}")
    if not args.zero:
        for rel, lineno, span, snippet in partial[:40]:
            print(f"[部分 {span}字] {rel}:{lineno} {snippet}")


if __name__ == "__main__":
    main()
