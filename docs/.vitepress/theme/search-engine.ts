/**
 * 站内搜索：直接读 VitePress 生成的索引，自己建倒排表。
 *
 * 为什么不用 MiniSearch：它的 loadJSON 要把十几万条 posting 重建成内部
 * 的树结构，2.5MB 的索引在桌面上要 1 秒、手机上更久，用户点开搜索就是白屏。
 * 这里只做一次哈希建表（几十毫秒），查询走 Map 累加，够用且快得多。
 */

export interface SearchHit {
  id: string
  title: string
  section: string
  score: number
}

interface RawIndex {
  documentIds: Record<string, string>
  fieldIds: Record<string, number>
  storedFields: Record<string, { title: string; titles: string[] }>
  index: [string, Record<string, Record<string, number>>][]
}

interface Engine {
  ids: string[]
  stored: RawIndex['storedFields']
  postings: Map<string, Int32Array>
}

// 文档 id 带站点 base（/huanyu-quanshi/xxx），取分类前先剥掉
const BASE = import.meta.env.BASE_URL

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3005]+/gu
const LATIN = /[\p{Script=Latin}\p{N}]+/gu

/** 汉字按二元组切，拉丁与数字按词切，和构建索引时保持一致 */
export function tokenize(text: string): string[] {
  const out: string[] = []
  const lower = text.toLowerCase()
  const latin = lower.match(LATIN)
  if (latin) out.push(...latin)
  const cjk = lower.match(CJK)
  if (cjk) {
    for (const run of cjk) {
      if (run.length === 1) {
        out.push(run)
        continue
      }
      for (let i = 0; i < run.length - 1; i++) out.push(run.slice(i, i + 2))
    }
  }
  return out
}

// 页面类型加权：设定词条优先，书籍与物品降权
function pageWeight(path: string): number {
  if (path.includes('/books/')) return 0.45
  if (path.includes('/items/')) return 1.1
  if (path.includes('/events/')) return 1
  if (path.includes('/tags')) return 0.6
  if (/\/$/.test(path)) return 0.6
  return 1.3
}

function build(raw: RawIndex): Engine {
  const ids: string[] = []
  for (const k of Object.keys(raw.documentIds)) ids[+k] = raw.documentIds[k]

  const titleField = String(raw.fieldIds?.title ?? 0)
  const titlesField = String(raw.fieldIds?.titles ?? 1)
  const postings = new Map<string, Int32Array>()

  for (const [term, byField] of raw.index) {
    const acc = new Map<number, number>()
    for (const field in byField) {
      const boost = field === titleField ? 8 : field === titlesField ? 4 : 1
      const bucket = byField[field]
      for (const d in bucket) {
        const id = +d
        acc.set(id, (acc.get(id) ?? 0) + bucket[d] * boost)
      }
    }
    const flat = new Int32Array(acc.size * 2)
    let i = 0
    for (const [id, score] of acc) {
      flat[i++] = id
      flat[i++] = score
    }
    postings.set(term, flat)
  }

  return { ids, stored: raw.storedFields, postings }
}

let enginePromise: Promise<Engine> | null = null
let ready = false

/** 索引是否已经建好表；搜索框据此区分「还在载入」和「确实没有结果」 */
export function isReady(): boolean {
  return ready
}

function loadIndex(): Promise<Engine> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const mod: any = await import('@localSearchIndex')
      const r = await mod.default.root()
      const json: string = typeof r === 'string' ? r : (r?.default ?? '')
      const engine = build(JSON.parse(json) as RawIndex)
      ready = true
      return engine
    })().catch((err) => {
      // 网络失败时别把 rejected promise 永久缓存，下次打开还能重试
      enginePromise = null
      throw err
    })
  }
  return enginePromise
}

/** 空闲时预先建表，打开搜索时只查表 */
export function warmUp(): Promise<Engine> {
  return loadIndex()
}

export async function search(query: string, limit = 16): Promise<SearchHit[]> {
  const q = query.trim()
  if (q.length < 1) return []
  const engine = await loadIndex()

  const tokens = [...new Set(tokenize(q))]
  if (!tokens.length) return []

  // term -> doc 累加；同时统计每个文档命中了几个查询词
  const scores = new Map<number, number>()
  const hits = new Map<number, number>()
  for (const t of tokens) {
    const posting = engine.postings.get(t)
    if (!posting) continue
    for (let i = 0; i < posting.length; i += 2) {
      const id = posting[i]
      scores.set(id, (scores.get(id) ?? 0) + posting[i + 1])
      hits.set(id, (hits.get(id) ?? 0) + 1)
    }
  }

  // 先要全部词都命中；结果太少时放宽到六成，避免一个生僻字把整条结果筛没
  let cand = [...scores.keys()].filter((id) => (hits.get(id) ?? 0) === tokens.length)
  if (cand.length < 3) {
    const need = Math.ceil(tokens.length * 0.6)
    cand = [...scores.keys()].filter((id) => (hits.get(id) ?? 0) >= need)
  }

  const needle = q.toLowerCase()
  const hitsOut: SearchHit[] = cand.map((id) => {
    const path = engine.ids[id] ?? ''
    const title = engine.stored[String(id)]?.title ?? ''
    const lower = title.toLowerCase()
    let score = scores.get(id) ?? 0
    // 标题等于查询词的，几乎一定是用户想找的那个词条
    if (lower === needle) score *= 6
    else if (lower.includes(needle)) score *= 2.5
    // 别名（titles 字段里除去页面标题的部分）完全等于查询词时同样加权，
    // 否则搜「稽神篇」会被正文里反复提到它的星神词条压过去
    const aliases = engine.stored[String(id)]?.titles ?? []
    if (aliases.some((a) => a && a.toLowerCase() === needle)) score *= 4
    // 标题越长越可能是杂项页面
    score /= 1 + Math.max(0, title.length - 6) * 0.04
    return {
      id: path,
      title,
      section: (path.startsWith(BASE) ? path.slice(BASE.length) : path.replace(/^\/+/, ''))
        .split('/')[0] || '',
      score: score * pageWeight(path)
    }
  })

  hitsOut.sort((a, b) => b.score - a.score || a.title.length - b.title.length)
  return hitsOut.slice(0, limit)
}

/* ---------- 书籍全文（按需下载） ----------
 * 主索引里书籍只有标题和别名，正文不在里面，书里某句原文搜不到。
 * 这份索引单独生成、单独下载，只有用户明确点「搜索书籍原文」才会拉，
 * 首屏体积与主搜索速度都不受影响。
 */

interface BookRow {
  slug: string
  title: string
  text: string
  lower: string
}

let booksPromise: Promise<BookRow[]> | null = null
let booksReady = false

/** 全文索引是否已经取回；UI 据此决定按钮文案 */
export function booksLoaded(): boolean {
  return booksReady
}

export function loadBooks(): Promise<BookRow[]> {
  if (!booksPromise) {
    booksPromise = fetch(`${BASE}search-books.json`)
      .then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status)
        return r.json()
      })
      .then((d: any) =>
        (d.books as [string, string, string][]).map(([slug, title, text]) => ({
          slug,
          title,
          text,
          lower: text.toLowerCase()
        }))
      )
      .then((rows) => {
        booksReady = true
        return rows
      })
      .catch((err) => {
        // 失败不要把 rejected promise 永久缓存，用户点重试还能再拉
        booksPromise = null
        throw err
      })
  }
  return booksPromise
}

export interface BookHit {
  id: string
  title: string
  snippet: string
  hits: number
}

/** 在书籍正文里找原句；多词按「空格」分开，要求全部出现 */
export async function searchBooks(query: string, limit = 12): Promise<BookHit[]> {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
  if (!terms.length) return []

  const books = await loadBooks()
  const out: BookHit[] = []

  for (const book of books) {
    let first = -1
    let count = 0
    let ok = true
    for (const term of terms) {
      const at = book.lower.indexOf(term)
      if (at < 0) {
        ok = false
        break
      }
      if (first < 0 || at < first) first = at
      let from = 0
      while (count < 500) {
        const next = book.lower.indexOf(term, from)
        if (next < 0) break
        count++
        from = next + term.length
      }
    }
    if (!ok || first < 0) continue

    const start = Math.max(0, first - 26)
    const end = Math.min(book.text.length, first + 84)
    const snippet =
      (start > 0 ? '…' : '') +
      book.text.slice(start, end).replace(/\s*\n\s*/g, ' ') +
      (end < book.text.length ? '…' : '')

    out.push({ id: `${BASE}books/${book.slug}`, title: book.title, snippet, hits: count })
  }

  out.sort((a, b) => b.hits - a.hits || a.title.length - b.title.length || a.title.localeCompare(b.title, 'zh'))
  return out.slice(0, limit)
}
