import DefaultTheme from 'vitepress/theme'
import type { Theme } from 'vitepress'
import { h } from 'vue'
import EntryFooter from './components/EntryFooter.vue'
import EntryList from './components/EntryList.vue'
import EntryGroups from './components/EntryGroups.vue'
import EntryCount from './components/EntryCount.vue'
import ProgressBar from './components/ProgressBar.vue'
import TagCloud from './components/TagCloud.vue'
import TagIndex from './components/TagIndex.vue'
import HqEmoji from './components/HqEmoji.vue'
import HqRandomEmoji from './components/HqRandomEmoji.vue'
import NotFound from './components/NotFound.vue'
import HqUid from './components/HqUid.vue'
import HqSearch from './components/HqSearch.vue'
import { warmUp as warmSearch } from './search-engine'
import './custom.css'

export default {
  extends: DefaultTheme,

  Layout() {
    return h(DefaultTheme.Layout, null, {
      // 自定义 404：主题内置的 not-found 插槽
      'not-found': () => h(NotFound),
      // 标签行、导航框与文末声明统一由组件渲染，条目页无需手写
      'doc-after': () => h(EntryFooter),
      // 主题自带的搜索每次打开都要重建十几万条索引，慢到不可用，
      // 换成读同一份索引、自己建表的实现
      'nav-bar-content-after': () => h(HqSearch)
    })
  },

  enhanceApp({ app, router }) {
    app.component('EntryList', EntryList)
    app.component('EntryGroups', EntryGroups)
    app.component('EntryCount', EntryCount)
    app.component('ProgressBar', ProgressBar)
    app.component('TagCloud', TagCloud)
    app.component('TagIndex', TagIndex)
    app.component('HqEmoji', HqEmoji)
    app.component('HqRandomEmoji', HqRandomEmoji)
    app.component('HqUid', HqUid)

    if (typeof window !== 'undefined') {
      // 搜索索引有几百 KB，等到用户点开搜索再下载就慢了。
      // 页面空闲时先取回来（走浏览器缓存，打开时直接解析），
      // 省流模式或 2G 网络下跳过，不抢正文带宽
      const conn = (navigator as any).connection
      const slow = conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || ''))
      if (!slow) {
        const warm = () => {
          warmSearch().catch(() => {})
        }
        const ric = (window as any).requestIdleCallback
        if (ric) ric(warm, { timeout: 1200 })
        else setTimeout(warm, 3500)
      }

      // 从「书籍原文」的检索结果点进来时会带 ?hl=原句：
      // 落地后选中第一个匹配，省去用户在一屏原文里自己找。
      // window.find 不是标准 API，但 Chromium、Safari、Firefox 都实现了；
      // 不支持就只是不选中，页面照常打开。
      const focusTerm = () => {
        const term = new URLSearchParams(window.location.search).get('hl')
        if (!term) return
        setTimeout(() => {
          try {
            ;(window as any).find(term, false, false, true)
          } catch {
            /* 忽略 */
          }
        }, 400)
      }
      router.onAfterRouteChanged = focusTerm
      focusTerm()
    }
  }
} satisfies Theme
