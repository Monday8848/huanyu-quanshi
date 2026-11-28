#!/usr/bin/env python3
"""统一 tags.location 取值：消除同义写法，使侧栏/分组聚合不再碎裂。
兼容两种 YAML 写法：`- 值` 与 `- >-\n      值`
"""
import glob, re, os, sys

BASE = "/workspace/寰宇全事/docs"

# 值归一化映射（单向，可重复执行）
MAP = {
    "罗浮": "仙舟「罗浮」",
    "曜青": "仙舟「曜青」",
    "玉阙": "仙舟「玉阙」",
    "朱明": "仙舟「朱明」",
    "方壶": "仙舟「方壶」",
    "仙舟「虚陵」": "仙舟「虚陵」",
    "雅利洛-VI": "雅利洛-Ⅵ",
    "雅利洛-Ⅵ-磐岩镇": "雅利洛-Ⅵ",
    "黑塔空间站": "空间站「黑塔」",
    "贝洛伯格": "雅利洛-Ⅵ",
    "神悟树庭": "翁法罗斯",
    "斯缇科西亚": "翁法罗斯",
    "晨昏之眼": "翁法罗斯",
    "雅努萨波利斯": "翁法罗斯",
    "悬锋城": "翁法罗斯",
    "奥赫玛": "翁法罗斯",
    "哀丽秘榭": "翁法罗斯",
    "千星城": "二相乐园",
    "二维市": "二相乐园",
}
# 含顿号的多值单条 → 拆成多条
SPLIT = {
    "匹诺康尼、仙舟「罗浮」": ["匹诺康尼", "仙舟「罗浮」"],
    "空间站「黑塔」、雅利洛-Ⅵ": ["空间站「黑塔」", "雅利洛-Ⅵ"],
}

changed = []

def fix_block(text):
    """处理 frontmatter 中的 location 列表"""
    m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    if not m:
        return text, False
    fm = m.group(1)
    lines = fm.split("\n")
    out = []
    i = 0
    in_loc = False
    mod = False
    while i < len(lines):
        ln = lines[i]
        # 进入 tags 下的 location 子块（缩进 2）
        if re.match(r"^  location:\s*$", ln):
            in_loc = True
            out.append(ln)
            i += 1
            continue
        # 退出 location 子块：缩进 <=2 的其他键
        if in_loc and re.match(r"^ {0,2}[A-Za-z\u4e00-\u9fa5]+:", ln):
            in_loc = False
        if in_loc:
            mm = re.match(r"^( {4})- (?:(>-)\s*)?(.*)$", ln)
            if mm:
                ind, fold, val = mm.group(1), mm.group(2), mm.group(3).strip()
                if fold:
                    # 值在下一行（缩进 6）
                    nxt = lines[i + 1] if i + 1 < len(lines) else ""
                    raw = nxt.strip()
                    new = MAP.get(raw, raw)
                    vals = SPLIT.get(new)
                    if vals:
                        for v in vals:
                            out.append(f"{ind}- {v}")
                        mod = True
                        i += 2
                        continue
                    if new != raw:
                        out.append(f"{ind}- {new}")
                        mod = True
                    else:
                        out.append(ln)
                        out.append(nxt)
                    i += 2
                    continue
                new = MAP.get(val, val)
                vals = SPLIT.get(new)
                if vals:
                    for v in vals:
                        out.append(f"{ind}- {v}")
                    mod = True
                    i += 1
                    continue
                if new != val:
                    out.append(f"{ind}- {new}")
                    mod = True
                else:
                    out.append(ln)
                i += 1
                continue
        out.append(ln)
        i += 1
    if not mod:
        return text, False
    return "---\n" + "\n".join(out) + "\n---\n" + text[m.end():], True

for p in glob.glob(f"{BASE}/**/*.md", recursive=True):
    if "/.vitepress/" in p:
        continue
    s = open(p, encoding="utf-8").read()
    ns, ok = fix_block(s)
    if ok:
        open(p, "w", encoding="utf-8").write(ns)
        changed.append(os.path.relpath(p, BASE))

print(f"修改 {len(changed)} 个文件")
for c in changed[:40]:
    print("  ", c)
