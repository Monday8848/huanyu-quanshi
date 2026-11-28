#!/usr/bin/env python3
"""区域词条素材聚合：为每个待开区域收集
1) TextMap 中含该区域名的长文本（官方描述候选）
2) 现有事件/书籍/角色词条中提到该区域的（自动内链候选）
输出 /tmp/region_material.json
"""
import json, re, os, glob

BASE = "/workspace/寰宇全事"
tm = json.load(open(f"{BASE}/raw/gamedata/TextMapCHS.json", encoding="utf-8"))

REGIONS = {
    "黑塔空间站": ["主控舱段", "基座舱段", "收容舱段", "支援舱段", "禁闭舱段"],
    "雅利洛-Ⅵ": ["行政区", "边缘通路", "城郊雪原", "残响回廊", "大矿区", "铆钉镇",
                "机械聚落", "永冬岭", "造物之柱", "磐岩镇", "铁卫禁区", "旧武器试验场"],
    "罗浮": ["星槎海中枢", "流云渡", "迴星港", "丹鼎司", "太卜司", "金人巷",
            "绥园", "工造司", "长乐天"],
    "匹诺康尼": ["黄金的时刻", "稚子的梦", "朝露公馆", "筑梦边境", "克劳克影视乐园",
              "流梦礁", "匹诺康尼大剧院"],
    "翁法罗斯": ["云石天宫"],
}

def clean(t):
    t = re.sub(r"<[^>]+>", "", t)
    t = t.replace("\\n", "\n")
    t = re.sub(r"/\*|\*/", "", t)
    return t.strip()

def fm_title(s):
    """兼容 title: 单行值 与 title: >- 折叠标量两种写法"""
    m = re.search(r"^title:\s*(>-|[|][-+]?)\s*\n([ \t]+)(.+)$", s, re.M)
    if m:
        return m.group(3).strip()
    m = re.search(r"^title:\s*(?!>-)(.+)$", s, re.M)
    return m.group(1).strip() if m else None

# 预建：每个 md 文件的正文（事件/书籍/角色）
def load_docs(sub):
    out = {}
    for p in glob.glob(f"{BASE}/docs/{sub}/*.md"):
        name = os.path.basename(p)[:-3]
        if name == "index":
            continue
        s = open(p, encoding="utf-8").read()
        body = s.split("---", 2)[-1] if s.startswith("---") else s
        out[name] = {"title": fm_title(s) or name, "body": body}
    return out

events = load_docs("events")
books = load_docs("books")
chars = load_docs("characters")
concepts = load_docs("concepts")

result = {}
for parent, names in REGIONS.items():
    for n in names:
        # 1) TextMap 官方文本候选：含区域名、长度 25-500，按「描述性」排序
        cands = []
        for h, t in tm.items():
            ct = clean(t)
            if n not in ct or len(ct) < 25 or len(ct) > 520:
                continue
            # 描述性加权：含「位于/是/地区/这里/此处/区域/城市/镇」等
            score = 0
            for kw in ["位于", "地区", "区域", "这里是", "此处", "这座城市", "小镇", "街区", "港口", "停泊", "通往"]:
                if kw in ct:
                    score += 2
            if ct.startswith(n) or f"「{n}」" in ct:
                score += 3
            cands.append({"h": h, "score": score, "len": len(ct), "text": ct})
        cands.sort(key=lambda x: (-x["score"], -x["len"]))
        seen = set()
        top = []
        for c in cands:
            key = c["text"][:40]
            if key in seen:
                continue
            seen.add(key)
            top.append(c)
            if len(top) >= 12:
                break

        # 2) 关联词条
        def refs(docs, limit=8):
            hit = []
            for slug, d in docs.items():
                if n in d["body"]:
                    hit.append({"slug": slug, "title": d["title"]})
            return hit[:limit]

        result[n] = {
            "parent": parent,
            "official": top,
            "events": refs(events, 10),
            "books": refs(books, 6),
            "characters": refs(chars, 8),
            "concepts": refs(concepts, 6),
        }
        print(f"{parent}/{n}: 官方候选 {len(top)}, 事件 {len(result[n]['events'])}, 书籍 {len(result[n]['books'])}")

json.dump(result, open("/tmp/region_material.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"\n共 {len(result)} 个区域素材 → /tmp/region_material.json")
