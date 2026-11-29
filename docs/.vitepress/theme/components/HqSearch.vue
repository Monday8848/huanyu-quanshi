<script setup lang="ts">
import { ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { search, warmUp, isReady, type SearchHit } from '../search-engine'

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
const inputEl = ref<HTMLInputElement>()
const listEl = ref<HTMLElement>()

let timer: ReturnType<typeof setTimeout> | undefined
let seq = 0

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
}

watch(query, (value) => {
  clearTimeout(timer)
  const current = ++seq
  if (!value.trim()) {
    results.value = []
    loading.value = false
    return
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

        <div v-if="query.trim() && !results.length" class="hq-empty">
          <template v-if="loading">正在载入搜索索引…</template>
          <template v-else>没有找到「{{ query.trim() }}」</template>
        </div>

        <ul v-if="results.length" ref="listEl" class="hq-list">
          <li
            v-for="(hit, index) in results"
            :key="hit.id"
            class="hq-item"
            :class="{ selected: index === selected }"
          >
            <a :href="hit.id" @click="close" @mouseenter="selected = index">
              <span class="hq-title" v-html="highlight(hit.title)" />
              <span v-if="SECTION[hit.section]" class="hq-tag">{{ SECTION[hit.section] }}</span>
            </a>
          </li>
        </ul>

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

.hq-list {
  margin: 0;
  padding: 6px;
  overflow-y: auto;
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

.hq-title {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hq-title :deep(mark) {
  background: transparent;
  color: var(--vp-c-brand-1);
  font-weight: 600;
}

.hq-tag {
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
