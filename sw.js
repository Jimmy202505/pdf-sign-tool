/**
 * Service Worker —— 让工具在弱网 / 断网下也能打开
 * ------------------------------------------------------------
 * 策略：预缓存（precache）+ 在线优先（network-first）
 *
 * 为什么不直接 cache-first？
 *   纯静态站点一旦 cache-first，更新发布后用户会长期拿到旧 JS，
 *   排查起来非常痛苦。这里采用「网络优先、失败回退缓存」：
 *   - 网络正常：永远拿最新的文件，同时顺手更新缓存
 *   - 网络失败（出差、高铁、电梯）：退回缓存，页面照样能打开，PDF 仍然本地处理
 *
 * 版本号改一次，下一次访问就会清掉旧缓存。
 *
 * 【第 2 版修正】v1.0.0 有个致命坑：
 *   页面已由旧 SW 接管，浏览器发起的子资源请求是 no-cors 模式，
 *   响应 type 为 'opaque'，status 为 0。若只缓存 status===200 && type==='basic'
 *   的资源，JS / CSS 永远不会入缓存 —— 结果就是断网能拿到 index.html，
 *   却拿不到 index.js，页面一片空白。
 *   现在：只要 status 为 0（opaque）或 200 都缓存，不再看 type。
 */

const VERSION = 'v1.0.4'
const CACHE = `pdf-sign-${VERSION}`

// 首屏必需资源（构建产物文件名带 hash，这里只能预缓存入口，
// 其余资源在首次访问时按需缓存）
const PRECACHE = ['./', './index.html', './manifest.webmanifest', './favicon.svg']

/** 是否值得写入缓存：200 正常响应，或 opaque（跨模式/被别的 SW 接管时出现） */
function cacheable(res) {
  if (!res) return false
  if (res.status === 200 && !res.redirected) return true
  if (res.type === 'opaque') return true
  return res.status === 200
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
      .catch(() => {
        /* 预缓存失败不阻塞安装，运行时再缓存 */
      })
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)
  // 只接管同源请求，避免干扰其他资源
  if (url.origin !== self.location.origin) return

  event.respondWith(
    fetch(req)
      .then((res) => {
        // 成功则顺手写入缓存（opaque 响应也要收，否则断网时 JS 缺失）
        if (cacheable(res)) {
          const copy = res.clone()
          caches
            .open(CACHE)
            .then((cache) => cache.put(req, copy))
            .catch(() => {})
        }
        return res
      })
      .catch(async () => {
        // 网络失败：优先精确匹配，其次回退到首页
        const cached = await caches.match(req)
        if (cached) return cached
        if (req.mode === 'navigate') {
          const shell = await caches.match('./index.html')
          if (shell) return shell
        }
        return new Response('网络不可用，且该资源尚未缓存。', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
      })
  )
})
