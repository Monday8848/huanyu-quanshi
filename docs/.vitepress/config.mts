import { defineConfig } from 'vitepress'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { autoLinkPlugin } from './plugins/auto-link'

const base = process.env.DOCS_BASE || '/'
const here = path.dirname(fileURLToPath(import.meta.url))

/* ---------- 站内搜索 ----------
 *
 * VitePress 默认的 MiniSearch 按空白与标点切词，中文没有空格，
 * 一整段中文会变成一个 token，只有落在段首的词才可能命中。
 * 这里改成：汉字按二元组切（任意两个字都能被搜到），拉丁字母与数字按词切。
 *
 * 这些函数会被序列化后下发到浏览器（VitePress 用 toString 传递函数），
 * 因此必须自包含，不能引用外部变量。
 */

const searchTokenize = (text: string): string[] => {
  const tokens: string[] = []
  const latin = text.toLowerCase().match(/[\p{Script=Latin}\p{N}]+/gu)
  if (latin) tokens.push(...latin)
  const cjk = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3005]+/gu)
  if (cjk) {
    for (const run of cjk) {
      if (run.length === 1) {
        tokens.push(run)
        continue
      }
      for (let i = 0; i < run.length - 1; i++) tokens.push(run.slice(i, i + 2))
    }
  }
  return tokens
}

// 按页面类型加权：设定词条优先，书籍与物品降权，
// 否则搜「公司」会先出一条遗器，搜「贝洛伯格」会先出遗器套装
const searchBoostDocument = (id: string): number => {
  const path = id.split('#')[0]
  if (path.includes('/books/')) return 0.45
  if (path.includes('/items/')) return 1.1
  if (path.includes('/events/')) return 1
  if (path.includes('/tags')) return 0.6
  if (/\/$/.test(path) || path.endsWith('.html')) return 0.6
  return 1.3
}

// 词条的 aliases 只存在于 frontmatter，默认不会进索引。
// 渲染索引副本时把别名插到一级标题之后，让「公司」「Kafka」这类别名也能命中词条本身。
// 注意：这里不能用 gray-matter，函数会被序列化下发到浏览器，必须自包含。
const searchRender = (mdSrc: string, env: any, md: any) => {
  const aliases: string[] = []
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(mdSrc)
  if (fm) {
    const block = fm[1]
    if (/^search:[ \t]*false[ \t]*$/m.test(block)) return ''
    // aliases 可能是行内数组，也可能是列表；列表项还常写成折叠块（- >- 换行取值），
    // 直接按 `- xxx` 取会拿到 `>-` 本身，这里逐行扫，遇到块标记就取下一行
    let inAliases = false
    let pending = false
    for (const line of block.split(/\r?\n/)) {
      if (!line.trim()) continue
      if (/^[A-Za-z_]/.test(line)) {
        inAliases = /^aliases:/.test(line)
        pending = false
        const inline = /^aliases:[ \t]*\[(.+)\]/.exec(line)
        if (inline) {
          for (const v of inline[1].split(',')) {
            const t = v.trim().replace(/^["']|["']$/g, '')
            if (t) aliases.push(t)
          }
        }
        continue
      }
      if (!inAliases) continue
      let v = line.trim().replace(/^-[ \t]*/, '')
      if (/^[>|][-+]?$/.test(v)) {
        pending = true
        continue
      }
      v = v.replace(/^["']|["']$/g, '').trim()
      if (!v) continue
      // 只有列表项或折叠块的值才算别名
      if (pending || /^[ \t]*-/.test(line)) {
        aliases.push(v)
        pending = false
      }
    }
  }
  let src = mdSrc
  if (aliases.length) {
    // 别名紧跟一级标题，而不是等到第一个二级标题之前。
    // 索引只截每页开头一小段，别名放在摘要之后就会被截掉，靠后的别名搜不到。
    const aliasBlock =
      '\n\n' +
      aliases.map((a) => '<span class="hq-alias">' + a + '</span>').join('') +
      '\n\n'
    const h1 = /^# .+$/m.exec(src)
    if (h1) {
      const end = h1.index + h1[0].length
      src = src.slice(0, end) + aliasBlock + src.slice(end)
    } else {
      const at = src.search(/^## /m)
      src = at >= 0 ? src.slice(0, at) + aliasBlock + src.slice(at) : src + aliasBlock
    }
  }
  return md.render(src, env)
}

// 索引切分：默认每个标题一节，词条页会碎成十几个文档，
// 既拖慢索引加载，也让「搜词条名」散落在各个小节里。
// 这里改成整页一条；只有内容极长的聚合册（几十本阅读物合成一页）才按二级标题切。
const searchSplitSections = (file: string, html: string) => {
  // 别名单独用 span 标出来：正文只截开头一小段，别名不能跟着被截掉，
  // 否则「实验报告•其三」这类靠后别名就搜不到。
  const aliasParts: string[] = []
  html = html.replace(/<span class="hq-alias">([\s\S]*?)<\/span>/g, (_m, t) => {
    aliasParts.push(String(t).trim())
    return ''
  })
  const aliasList = aliasParts.filter(Boolean)
  const headingRegex = /<h(\d*).*?>(.*?<a.*? href="#.*?".*?>.*?<\/a>)<\/h\1>/gi
  const headingContentRegex = /(.*?)<a.*? href="#(.*?)".*?>.*?<\/a>/i
  // 基本信息是 fixed 表格，进索引只会让「星际和平公司」「3027」这类值挤掉正文
  const skip = /^(相关条目|关联条目|相关词条|参见|导航|目录|未知|基本信息)$/
  const isBook = file.includes('/books/')
  const parts = html.split(headingRegex)
  parts.shift()

  const items: { level: number; anchor: string; title: string; text: string; prose: boolean }[] = []
  for (let i = 0; i < parts.length; i += 3) {
    const level = parseInt(parts[i], 10) - 1
    const heading = parts[i + 1]
    const m = headingContentRegex.exec(heading)
    const title = (m?.[1] ?? '').replace(/<[^>]*>/g, '').trim()
    const anchor = m?.[2] ?? ''
    // 词条开头常是一段游戏内引文，占满索引额度却很少被拿来搜；
    // 优先索引引文之后的正文，只有整节几乎全是引文时才退回引文本身。
    const raw = parts[i + 2] ?? ''
    const prose = raw.replace(/<blockquote[\s\S]*?<\/blockquote>/gi, '').replace(/<[^>]*>/g, '')
    const quoted = raw.replace(/<[^>]*>/g, '')
    const hasProse = prose.trim().length >= 24
    const text = hasProse ? prose : quoted
    if (!title || skip.test(title)) continue
    items.push({ level, anchor, title, text, prose: hasProse })
  }
  if (!items.length) return []

  const pageTitle = items.find((s) => s.level === 0)?.title ?? ''
  const total = items.reduce((n, s) => n + s.text.length, 0)

  // 常规页面：整页一条，命中即进词条
  if (total <= 24000) {
    // 引文页常常整段都是 blockquote，若把引文也算进额度，正文会被挤掉；
    // 有正文的页面就只用正文，整页都是引文时才退回引文。
    const source = items.some((s) => s.prose) ? items.filter((s) => s.prose) : items
    let body = source.map((s) => s.text).join('\n').trim()
    // 索引体积直接决定搜索框要等多久：2.8 MB 的索引在桌面端解析就要 1 秒，
    // 手机上打开搜索会卡好几秒。这里只留每页开头一段（标题、别名、摘要、导语），
    // 足够按词条名与关键名词命中；书籍只留完整别名，不再索引正文。
    if (isBook) body = ''
    else {
      const limit = file.includes('/items/') ? 72 : 120
      if (body.length > limit) body = body.slice(0, limit)
    }
    // 别名放进 titles 字段（检索权重 4），比混在正文里（权重 1）更容易命中：
    // 搜「毁灭」时纳努克不该被绝灭大君压下去。
    return [{ anchor: '', titles: [...aliasList, pageTitle || items[0].title], text: body }]
  }

  // 长聚合册：按二级及以上的标题分节，节内只留开头
  const sections: { anchor: string; titles: string[]; text: string }[] = []
  const parents: string[] = []
  for (const it of items) {
    if (it.level > 1) continue
    const titles =
      it.level === 0 ? [...aliasList, it.title] : [pageTitle, it.title].filter(Boolean)
    parents.length = 0
    parents.push(...titles)
    let text = it.text
    if (text.length > 120) text = text.slice(0, 120)
    sections.push({ anchor: it.level === 0 ? '' : it.anchor, titles, text })
  }
  return sections
}

/* ---------- 构建期读取条目数据，生成侧栏 ---------- */

const DATA_FILE = new URL('./data/entries.json', import.meta.url)

type Entry = {
  slug: string
  path: string
  title: string
  type: string
  tags: Record<string, string[]>
}

type EntriesData = {
  total: number
  dims: Record<string, string>
  entries: Entry[]
  tagIndex: Record<string, Record<string, string[]>>
  typeIndex: Record<string, { label: string; items: string[] }>
}

function loadData(): EntriesData {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) as EntriesData
  } catch {
    return { total: 0, dims: {}, entries: [], tagIndex: {}, typeIndex: {} }
  }
}

const data = loadData()

const DIRS = [
  { dir: 'characters', label: '人物', type: 'character', dims: ['faction', 'location'] },
  { dir: 'factions', label: '势力', type: 'faction', dims: ['path', 'group'] },
  { dir: 'locations', label: '地点', type: 'location', dims: ['location', 'faction'] },
  { dir: 'concepts', label: '概念', type: 'concept', dims: ['group'] },
  { dir: 'events', label: '事件', type: 'event', dims: ['location', 'faction'] },
  { dir: 'items', label: '物品', type: 'item', dims: ['group', 'location'] },
  { dir: 'books', label: '书籍', type: 'book', dims: ['kind', 'location'] }
]

function buildSidebar() {
  const sidebar: Record<string, unknown[]> = {}

  // 全站导航：不论当前在哪一页，都能回首页、切到任意分类、进标签索引。
  // 移动端没有独立的顶部导航，抽屉就是唯一入口，这一组必须放在最上面。
  const siteGroup = {
    text: '全站导航',
    items: [
      { text: '首页', link: '/' },
      ...DIRS.map(d => ({ text: d.label, link: `/${d.dir}/` })),
      { text: '标签索引', link: '/tags/' }
    ]
  }

  for (const { dir, label, type, dims } of DIRS) {
    const count = data.typeIndex[type]?.items.length || 0

    // 本类条目直接列进目录，不要让人先点总览再找
    // 下属组织（parentSlug 非空）在 entries 中已紧跟上级，这里只加缩进前缀，
    // 避免「石心十人」这类部门与「星际和平公司」在目录里看起来平级。
    const own = data.entries
      .filter(e => e.slug.startsWith(dir + '/'))
      .map(e => ({ text: e.parentSlug ? `　└ ${e.title}` : e.title, link: e.path }))

    const groups: unknown[] = [
      siteGroup
    ]

    if (dir === 'books') {
      // 书籍 688 条不适合平铺：按文体分组折叠，组内再列条目
      const kindMap = new Map<string, typeof own>()
      for (const e of data.entries) {
        if (!e.slug.startsWith(dir + '/')) continue
        for (const k of e.tags?.kind || []) {
          if (!kindMap.has(k)) kindMap.set(k, [])
          kindMap.get(k)!.push({ text: e.parentSlug ? `　└ ${e.title}` : e.title, link: e.path })
        }
      }
      const sorted = [...kindMap.entries()].sort(
        ([a], [b]) => (kindMap.get(b)!.length - kindMap.get(a)!.length)
      )
      groups.push({
        text: `${label} · ${count} 条`,
        items: [{ text: '总览', link: `/${dir}/` }]
      })
      for (const [k, items] of sorted) {
        groups.push({
          text: `${k} · ${items.length}`,
          collapsed: true,
          items
        })
      }
    } else if (dir === 'items') {
      // 物品同样量大（光锥 150+）：按集合分组折叠，零散单件并入「其他」
      const groupMap = new Map<string, typeof own>()
      for (const e of data.entries) {
        if (!e.slug.startsWith(dir + '/')) continue
        const gs = e.tags?.group?.length ? e.tags.group : ['其他']
        for (const k of gs) {
          if (!groupMap.has(k)) groupMap.set(k, [])
          groupMap.get(k)!.push({ text: e.parentSlug ? `　└ ${e.title}` : e.title, link: e.path })
        }
      }
      const big: Array<{ text: string; items: typeof own }> = []
      const misc: typeof own = []
      for (const [k, items] of [...groupMap.entries()].sort(
        ([a], [b]) => (groupMap.get(b)!.length - groupMap.get(a)!.length)
      )) {
        if (items.length >= 3 && k !== '其他')
          big.push({ text: `${k} · ${items.length}`, items })
        else misc.push(...items)
      }
      groups.push({
        text: `${label} · ${count} 条`,
        items: [{ text: '总览', link: `/${dir}/` }]
      })
      for (const g of big) {
        groups.push({ text: g.text, collapsed: true, items: g.items })
      }
      if (misc.length) {
        groups.push({ text: `其他 · ${misc.length}`, collapsed: true, items: misc })
      }
    } else {
      groups.push({
        text: `${label} · ${count} 条`,
        items: [{ text: '总览', link: `/${dir}/` }, ...own]
      })
    }

    // 当前目录下出现过的标签，每个维度按条目数取前 6 个
    const seen = new Map<string, { dim: string; name: string; count: number }>()
    for (const e of data.entries) {
      if (!e.slug.startsWith(dir + '/')) continue
      for (const dim of dims) {
        for (const name of e.tags?.[dim] || []) {
          const key = dim + '\u0000' + name
          const hit = seen.get(key)
          if (hit) hit.count++
          else seen.set(key, { dim, name, count: 1 })
        }
      }
    }

    const sorted = [...seen.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh')
    )

    // 严格按 dims 声明顺序分组，组内按条目数排序
    // 书籍的 kind 已用词条列表分组呈现，这里只保留地区标签组
    const dimList = dir === 'books' ? dims.filter(d => d !== 'kind') : dims
    for (const dim of dimList) {
      const group = sorted.filter(t => t.dim === dim).slice(0, 6)
      if (!group.length) continue
      groups.push({
        text: `按${data.dims[dim] || dim}`,
        collapsed: false,
        items: group.map(t => ({
          text: `${t.name} ${t.count}`,
          link: `/tags/#tag-${encodeURIComponent(t.name)}`
        }))
      })
    }

    sidebar[`/${dir}/`] = groups
  }

  sidebar['/tags'] = [
    siteGroup,
    {
      text: '标签索引',
      items: [
        { text: '全部标签', link: '/tags/' },
        ...Object.entries(data.dims).map(([dim, dimLabel]) => ({
          text: `${dimLabel}（${Object.keys(data.tagIndex[dim] || {}).length}）`,
          link: `/tags/#dim-${dim}`
        }))
      ]
    }
  ]

  return sidebar
}

/* ---------- 书籍全文索引 ----------
 * 主索引只收标题、别名与正文开头，书籍正文完全不进——否则索引 2.8 MB，
 * 手机上打开搜索要卡好几秒。代价是书里某句原文搜不到。
 * 这里另生成一份只含书籍正文的 search-books.json，用户明确点「搜索书籍原文」
 * 时才下载（约 1.1 MB），首屏与主搜索都不受影响。
 */
function bookFulltext() {
  let payload = ''

  const pickTitle = (fm: string, fallback: string) => {
    const lines = fm.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      if (!/^title:/.test(lines[i])) continue
      let value = lines[i].slice(6).trim()
      // 折叠块写法：title: >- 换行再写值
      if (!value || /^[>|]-?$/.test(value)) {
        for (let j = i + 1; j < lines.length; j++) {
          const next = lines[j].trim()
          if (next) {
            value = next
            break
          }
        }
      }
      value = value.replace(/^['"]|['"]$/g, '').trim()
      if (value) return value
    }
    return fallback
  }

  // 正文里的 Markdown 标记不能带进索引，否则搜「星神论」会连带搜到链接语法
  const plain = (line: string) =>
    line
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\*\*?([^*]+)\*\*?/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/<[^>]*>/g, '')

  const build = () => {
    const dir = path.join(here, '..', 'books')
    const rows: [string, string, string][] = []
    for (const name of fs.readdirSync(dir).sort()) {
      if (!name.endsWith('.md') || name === 'index.md') continue
      const src = fs.readFileSync(path.join(dir, name), 'utf-8')
      const slug = name.slice(0, -3)
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(src)
      const title = pickTitle(fm?.[1] ?? '', slug)
      const body = fm ? src.slice(fm[0].length) : src
      const lines: string[] = []
      for (const raw of body.split(/\r?\n/)) {
        const line = raw.trim()
        if (!line) continue
        // 表格、标题、容器、注释都不是原文
        if (line.startsWith('|') || line.startsWith('#') || line.startsWith(':::') || line.startsWith('<!--')) continue
        if (/版权归米哈游|本站仅作学习研究/.test(line)) continue
        const text = plain(line.replace(/^>\s?/, '')).trim()
        if (text) lines.push(text)
      }
      const text = lines.join('\n')
      if (text) rows.push([slug, title, text])
    }
    return JSON.stringify({ v: 1, books: rows })
  }

  return {
    name: 'hq-book-fulltext',
    buildStart() {
      payload = build()
    },
    generateBundle(this: any) {
      this.emitFile({ type: 'asset', fileName: 'search-books.json', source: payload })
    },
    configureServer(server: any) {
      server.middlewares.use((req: any, res: any, next: any) => {
        const url = String(req.url || '').split('?')[0]
        if (!url.endsWith('/search-books.json')) return next()
        if (!payload) payload = build()
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(payload)
      })
    }
  }
}

export default defineConfig({
  lang: 'zh-CN',
  title: '寰宇百科',
  titleTemplate: ':title · 星穹铁道设定百科',
  description: '《崩坏：星穹铁道》设定百科：官方记载为基准，玩家推测为补充',
  base,
  vite: { plugins: [bookFulltext()] },
  cleanUrls: true,
  lastUpdated: true,
  appearance: 'dark',

  head: [
    ['link', { rel: 'icon', type: 'image/png', sizes: '32x32', href: `${base}favicon-32.png` }],
    ['link', { rel: 'icon', type: 'image/png', sizes: '16x16', href: `${base}favicon-16.png` }],
    ['link', { rel: 'icon', type: 'image/png', sizes: '64x64', href: `${base}favicon-64.png` }],
    ['link', { rel: 'apple-touch-icon', sizes: '180x180', href: `${base}apple-touch-icon.png` }],
    ['meta', { name: 'theme-color', content: '#0a0e1a' }],
    ['meta', { name: 'apple-mobile-web-app-title', content: '寰宇百科' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:site_name', content: '寰宇百科' }],
    ['meta', { property: 'og:title', content: '寰宇百科 · 星穹铁道设定百科' }],
    [
      'meta',
      {
        property: 'og:description',
        content: '以官方记载为基准、玩家推测为补充的《崩坏：星穹铁道》设定百科'
      }
    ]
  ],

  markdown: {
    // 游戏内阅读物大量用单换行分行（诗句、名单、条目），
    // 默认的软换行会把这些行塌成一段，这里改为硬换行
    breaks: true,
    config: md => {
      md.use(autoLinkPlugin)
    }
  },

  // 百科条目之间没有线性顺序，全站关掉「上一条 / 下一条」
  transformPageData(pageData) {
    pageData.frontmatter.prev = false
    pageData.frontmatter.next = false
  },

  themeConfig: {
    logo: '/logo.png',
    siteTitle: '寰宇百科',

    nav: [
      { text: '首页', link: '/' },
      { text: '人物', link: '/characters/' },
      { text: '势力', link: '/factions/' },
      { text: '地点', link: '/locations/' },
      { text: '概念', link: '/concepts/' },
      { text: '事件', link: '/events/' },
      { text: '物品', link: '/items/' },
      { text: '书籍', link: '/books/' },
      { text: '标签', link: '/tags/' }
    ],

    sidebar: buildSidebar(),

    search: {
      provider: 'local',
      options: {
        // 索引渲染与切分由 VitePress 直接从 options 上取
        _render: searchRender,
        miniSearch: {
          _splitIntoSections: searchSplitSections,
          options: {
            tokenize: searchTokenize
          },
          searchOptions: {
            // boostDocument 属于检索参数，不随索引构建走
            boostDocument: searchBoostDocument,
            // 中文按二元组切分后，AND 近似于「原文包含这个词组」
            combineWith: 'AND',
            prefix: false,
            fuzzy: false,
            // b 越小越不惩罚长正文；0.6 让词条页不被短小的书摘压过去
            bm25: { k: 1.2, b: 0.6, d: 0.5 },
            boost: { title: 8, titles: 4, text: 1 }
          }
        },
        translations: {
          button: { buttonText: '搜索', buttonAriaLabel: '搜索' },
          modal: {
            noResultsText: '没有找到结果',
            resetButtonTitle: '清除',
            footer: {
              selectText: '选择',
              navigateText: '切换',
              closeText: '关闭'
            }
          }
        }
      }
    },

    outline: { label: '本页目录', level: [2, 3] },
    docFooter: { prev: '上一条', next: '下一条' },
    lastUpdated: { text: '最后更新于' },
    darkModeSwitchLabel: '主题',
    lightModeSwitchTitle: '切换到浅色模式',
    darkModeSwitchTitle: '切换到深色模式',
    sidebarMenuLabel: '目录',
    returnToTopLabel: '回到顶部',
    langMenuLabel: '语言'
  }
})
