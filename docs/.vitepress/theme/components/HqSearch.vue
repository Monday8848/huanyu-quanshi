<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { search, warmUp, isReady, searchBooks, loadBooks, type SearchHit, type BookHit } from '../search-engine'

const SECTION: Record<string, string> = {
  books: '书籍',
  characters: '角色',
  concepts: '概念',
  events: '事件',
  factions: '势力',
  items: '物品',
  locations: '地点',
  tags: '标签'
}

const open = ref(false)
const query = ref('')
const results = ref<SearchHit[]>([])
const selected = ref(0)
// 索引没就绪时不能直接说「没有找到」——那正是用户以为搜不到的原因
const loading = ref(false)
// 书籍原文是第二份索引，只有用户点了才会下载
const bookHits = ref<BookHit[]>([])
const bookState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
const bookFor = ref('')
const inputEl = ref<HTMLInputElement>()
const listEl = ref<HTMLElement>()

let timer: ReturnType<typeof setTimeout> | undefined
let bookTimer: ReturnType<typeof setTimeout> | undefined
let seq = 0

// 原文里已经找到时，就别再顶着「没有找到词条」——两句话互相打脸
const showEmpty = computed(
  () => !results.value.length && !(bookState.value === 'ready' && bookHits.value.length)
)
const emptyText = computed(() => {
  const q = query.value.trim()
  if (loading.value) return '正在载入搜索索引…'
  if (bookState.value === 'ready') return `词条与书籍原文里都没有找到「${q}」`
  return `没有找到词条「${q}」`
})

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function highlight(text: string) {
  const needle = query.value.trim()
  if (!needle) return esc(text)
  const at = text.toLowerCase().indexOf(needle.toLowerCase())
  if (at < 0) return esc(text)
  return (
    esc(text.slice(0, at)) +
    '<mark>' +
    esc(text.slice(at, at + needle.length)) +
    '</mark>' +
    esc(text.slice(at + needle.length))
  )
}

/** 把命中的词包成 <mark>，用于原文摘要 */
function mark(text: string, needle: string) {
  const q = needle.toLowerCase()
  if (!q) return esc(text)
  const lower = text.toLowerCase()
  let out = ''
  let i = 0
  for (;;) {
    const at = lower.indexOf(q, i)
    if (at < 0) {
      out += esc(text.slice(i))
      break
    }
    out += esc(text.slice(i, at)) + '<mark>' + esc(text.slice(at, at + q.length)) + '</mark>'
    i = at + q.length
  }
  return out
}

// 多词查询在摘要里未必整串出现，退一步只高亮第一个词
function markSnippet(snippet: string) {
  const q = bookFor.value
  if (q && snippet.toLowerCase().includes(q.toLowerCase())) return mark(snippet, q)
  const first = q.split(/\s+/)[0]
  return first ? mark(snippet, first) : esc(snippet)
}

/** 下载书籍原文索引并在其中检索 */
async function runBooks() {
  const q = query.value.trim()
  if (q.length < 2) return
  bookState.value = 'loading'
  try {
    await loadBooks()
    const hits = await searchBooks(q)
    if (q !== query.value.trim()) return
    bookHits.value = hits
    bookFor.value = q
    bookState.value = 'ready'
  } catch {
    bookState.value = 'error'
  }
}

function openModal() {
  open.value = true
  warmUp()
  nextTick(() => inputEl.value?.focus())
}

function close() {
  open.value = false
  query.value = ''
  results.value = []
  selected.value = 0
  bookHits.value = []
  bookFor.value = ''
  bookState.value = 'idle'
}

watch(query, (value) => {
  clearTimeout(timer)
  clearTimeout(bookTimer)
  const current = ++seq
  if (!value.trim()) {
    results.value = []
    loading.value = false
    bookHits.value = []
    bookFor.value = ''
    bookState.value = 'idle'
    return
  }
  // 已经展开过原文检索的，继续跟着输入走；字数不够就收起
  if (value.trim().length < 2) {
    bookHits.value = []
    bookFor.value = ''
    bookState.value = 'idle'
  } else if (bookState.value !== 'idle') {
    bookTimer = setTimeout(runBooks, 260)
  }
  // 索引没就绪时立刻显示「载入中」，不要先闪一句「没有找到」
  loading.value = !isReady()
  timer = setTimeout(async () => {
    const slow = setTimeout(() => {
      if (current === seq) loading.value = true
    }, 200)
    try {
      const hits = await search(value)
      if (current !== seq) return
      results.value = hits
      selected.value = 0
    } catch {
      if (current !== seq) return
      results.value = []
    } finally {
      clearTimeout(slow)
      if (current === seq) loading.value = false
    }
  }, 100)
})

function move(delta: number) {
  if (!results.value.length) return
  selected.value = (selected.value + delta + results.value.length) % results.value.length
  nextTick(() => {
    listEl.value?.querySelector<HTMLElement>('.hq-item.selected')?.scrollIntoView({ block: 'nearest' })
  })
}

function onInputKey(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    move(1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    move(-1)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const hit = results.value[selected.value]
    if (hit) window.location.href = hit.id
  } else if (e.key === 'Escape') {
    close()
  }
}

function onGlobalKey(e: KeyboardEvent) {
  const target = e.target as HTMLElement | null
  const typing =
    !!target &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

  // 主题自带的搜索也监听 Ctrl+K 与 /，用捕获阶段拦下来，
  // 否则两个弹窗会同时打开
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    e.stopPropagation()
    open.value ? close() : openModal()
  } else if (e.key === '/' && !typing && !open.value) {
    e.preventDefault()
    e.stopPropagation()
    openModal()
  } else if (e.key === 'Escape' && open.value) {
    e.stopPropagation()
    close()
  }
}

onMounted(() => window.addEventListener('keydown', onGlobalKey, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onGlobalKey, true))
</script>

<template>
  <div class="hq-search">
    <button
      class="hq-search-button"
      type="button"
      aria-label="搜索"
      @click="openModal"
      @pointerenter="warmUp()"
      @focus="warmUp()"
    >
      <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.6" />
        <path d="M12.5 12.5 17 17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
      </svg>
      <span class="hq-search-text">搜索</span>
      <span class="hq-search-keys"><kbd>Ctrl</kbd><kbd>K</kbd></span>
    </button>
  </div>

  <Teleport to="body">
    <div v-if="open" class="hq-modal" role="dialog" aria-modal="true" aria-label="站内搜索">
      <div class="hq-backdrop" @click="close" />
      <div class="hq-panel">
        <div class="hq-field">
          <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true" class="hq-icon">
            <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.6" />
            <path d="M12.5 12.5 17 17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          </svg>
          <input
            ref="inputEl"
            v-model="query"
            type="search"
            placeholder="搜索词条、人物、地点、书籍"
            autocomplete="off"
            spellcheck="false"
            @keydown="onInputKey"
          />
          <button class="hq-close" type="button" aria-label="关闭" @click="close">
            <span class="hq-close-key">Esc</span>
            <span class="hq-close-text">取消</span>
          </button>
        </div>

        <div class="hq-body">
          <div v-if="query.trim() && showEmpty" class="hq-empty">
            {{ emptyText }}
          </div>

          <ul v-if="results.length" ref="listEl" class="hq-list">
            <li
              v-for="(hit, index) in results"
              :key="hit.id"
              class="hq-item"
              :class="{ selected: index === selected }"
            >
              <a :href="hit.id" @click="close" @mouseenter="selected = index">
                <span class="hq-hit" v-html="highlight(hit.title)" />
                <span v-if="SECTION[hit.section]" class="hq-hit-tag">{{ SECTION[hit.section] }}</span>
              </a>
            </li>
          </ul>

          <div v-if="query.trim().length >= 2" class="hq-full">
            <button v-if="bookState === 'idle'" type="button" class="hq-full-open" @click="runBooks">
              <span class="hq-full-open-main">在书籍原文中搜索「{{ query.trim() }}」</span>
              <span class="hq-full-open-hint">收录全部书籍正文 · 约 1 MB · 仅首次下载</span>
            </button>

            <div v-else-if="bookState === 'loading'" class="hq-full-state">正在载入书籍原文…</div>

            <div v-else-if="bookState === 'error'" class="hq-full-state">
              原文索引没取到，<button type="button" class="hq-link" @click="runBooks">重试</button>
            </div>

            <template v-else>
              <div class="hq-full-head">
                书籍原文
                <span v-if="bookFor === query.trim()">{{ bookHits.length ? ` · ${bookHits.length} 条` : ' · 没有找到' }}</span>
              </div>
              <ul class="hq-full-list">
                <li v-for="hit in bookHits" :key="hit.id">
                  <a :href="hit.id + '?hl=' + encodeURIComponent(bookFor)" @click="close">
                    <span class="hq-full-title">{{ hit.title }}</span>
                    <span class="hq-full-snippet" v-html="markSnippet(hit.snippet)" />
                  </a>
                </li>
              </ul>
            </template>
          </div>
        </div>

        <div class="hq-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
          <span><kbd>↵</kbd> 打开</span>
          <span><kbd>Esc</kbd> 关闭</span>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.hq-search-button {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-alt);
  color: var(--vp-c-text-2);
  font-size: 13px;
  cursor: pointer;
  transition: border-color 0.2s, color 0.2s;
}

.hq-search-button:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-text-1);
}

.hq-search-keys {
  display: flex;
  gap: 2px;
  margin-left: 4px;
}

.hq-search-keys kbd {
  padding: 1px 4px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 4px;
  background: var(--vp-c-bg);
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
  line-height: 16px;
}

.hq-modal {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 10vh 16px 16px;
}

.hq-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
}

.hq-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(620px, 100%);
  max-height: 72vh;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  background: var(--vp-c-bg);
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.32);
  overflow: hidden;
}

.hq-field {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--vp-c-divider);
}

.hq-icon {
  flex: none;
  color: var(--vp-c-text-3);
}

.hq-field input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--vp-c-text-1);
  font-size: 15px;
}

.hq-field input::-webkit-search-cancel-button {
  display: none;
}

.hq-close-text {
  display: none;
}

.hq-close {
  flex: none;
  padding: 2px 6px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 4px;
  background: var(--vp-c-bg-alt);
  color: var(--vp-c-text-3);
  font-size: 11px;
  cursor: pointer;
}

.hq-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.hq-list {
  margin: 0;
  padding: 6px;
  list-style: none;
}

.hq-item a {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border-radius: 8px;
  color: var(--vp-c-text-1);
  text-decoration: none;
}

.hq-item.selected a {
  background: var(--vp-c-brand-soft, var(--vp-c-bg-alt));
}

.hq-hit {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hq-hit :deep(mark) {
  background: transparent;
  color: var(--vp-c-brand-1);
  font-weight: 600;
}

.hq-hit-tag {
  flex: none;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--vp-c-bg-alt);
  color: var(--vp-c-text-3);
  font-size: 11px;
}

.hq-empty {
  padding: 24px 16px;
  color: var(--vp-c-text-3);
  font-size: 13px;
  text-align: center;
}

/* ---- 书籍原文（按需加载） ---- */
.hq-full {
  margin: 4px 6px 10px;
  padding-top: 6px;
  border-top: 1px solid var(--vp-c-divider);
}

.hq-full-open {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 9px 10px;
  border: 1px dashed var(--vp-c-divider);
  border-radius: 8px;
  background: transparent;
  color: var(--vp-c-text-2);
  text-align: left;
  cursor: pointer;
}

.hq-full-open:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-text-1);
}

.hq-full-open-main {
  font-size: 13px;
}

.hq-full-open-hint {
  color: var(--vp-c-text-3);
  font-size: 11px;
}

.hq-full-state {
  padding: 14px 10px;
  color: var(--vp-c-text-3);
  font-size: 12px;
}

.hq-full-head {
  padding: 8px 10px 4px;
  color: var(--vp-c-text-3);
  font-size: 11px;
}

.hq-full-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.hq-full-list a {
  display: block;
  padding: 8px 10px;
  border-radius: 8px;
  text-decoration: none;
}

.hq-full-list a:hover {
  background: var(--vp-c-bg-alt);
}

.hq-full-title {
  display: block;
  margin-bottom: 2px;
  color: var(--vp-c-text-1);
  font-size: 13px;
}

.hq-full-snippet {
  display: block;
  color: var(--vp-c-text-2);
  font-size: 12px;
  line-height: 1.55;
}

.hq-full-snippet :deep(mark) {
  background: transparent;
  color: var(--vp-c-brand-1);
  font-weight: 600;
}

.hq-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--vp-c-brand-1);
  font-size: 12px;
  text-decoration: underline;
  cursor: pointer;
}

.hq-foot {
  display: flex;
  gap: 14px;
  padding: 8px 14px;
  border-top: 1px solid var(--vp-c-divider);
  color: var(--vp-c-text-3);
  font-size: 11px;
}

.hq-foot kbd {
  margin-right: 2px;
  padding: 0 4px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 3px;
  font-family: var(--vp-font-family-mono);
  font-size: 10px;
}

@media (max-width: 767px) {
  .hq-search-text,
  .hq-search-keys,
  .hq-close-key {
    display: none;
  }

  .hq-close-text {
    display: inline;
    font-size: 13px;
  }

  .hq-close {
    padding: 4px 10px;
  }

  .hq-field {
    padding: calc(14px + env(safe-area-inset-top)) 16px 14px;
  }

  .hq-item a {
    padding: 12px 12px;
  }

  .hq-search-button {
    padding: 0 8px;
  }

  .hq-modal {
    padding: 0;
  }

  .hq-panel {
    width: 100%;
    max-height: 100vh;
    height: 100%;
    border: 0;
    border-radius: 0;
  }

  .hq-foot {
    display: none;
  }
}
</style>
