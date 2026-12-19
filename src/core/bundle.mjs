// Gom những gì trang lấy từ Internet vào trong file, để mở được khi không có mạng.
const MAX_ONE = 15e6, MAX_ALL = 45e6
const LOCAL = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[|0\.)/i

const dataUri = (buf, mime) => `data:${mime};base64,${buf.toString('base64')}`
const abs = (u, base) => { try { return new URL(u, base).href } catch { return null } }

export async function bundle(list, fetcher) {
  const cache = new Map(), failed = new Set()
  let total = 0
  const get = url => {
    if (!cache.has(url)) cache.set(url, (async () => {
      const u = new URL(url)
      if (!/^https?:$/.test(u.protocol) || LOCAL.test(u.hostname)) throw new Error('địa chỉ không hợp lệ')
      const r = await fetcher(url)
      if (!r.ok) throw new Error('HTTP ' + r.status)
      const buf = Buffer.from(await r.arrayBuffer())
      total += buf.length
      if (buf.length > MAX_ONE || total > MAX_ALL) throw new Error('quá lớn')
      return { buf, mime: (r.headers.get('content-type') || '').split(';')[0].trim() }
    })())
    return cache.get(url).catch(e => { failed.add(url); throw e })
  }

  async function css(text, base, depth = 0) {
    // Google Fonts chia font theo bảng chữ; chỉ giữ chữ Latin và tiếng Việt
    text = text.replace(/@font-face\s*\{[^}]*\}/g, f => {
      const range = /unicode-range:\s*([^;}]+)/i.exec(f)?.[1]
      return !range || /U\+0000|U\+00-|U\+0-|U\+0100|U\+0102|U\+1EA0/i.test(range) ? f : ''
    })
    // Cùng một file font cho nhiều độ đậm thì gộp lại, tránh chép nhiều lần
    const groups = new Map()
    text = text.replace(/@font-face\s*\{[^}]*\}/g, f => {
      const key = f.replace(/font-weight:\s*[\d ]+;?/i, ''), w = (/font-weight:\s*([\d ]+)/i.exec(f)?.[1] || '400').trim().split(/\s+/).map(Number)
      const g = groups.get(key)
      if (g) { g.w.push(...w); return '' }
      groups.set(key, { f, w })
      return `@@FACE${groups.size - 1}@@`
    })
    const faces = [...groups.values()].map(({ f, w }) => (w.length > 1 && /font-weight/i.test(f) ? f.replace(/font-weight:\s*[\d ]+/i, `font-weight:${Math.min(...w)} ${Math.max(...w)}`) : f))
    text = text.replace(/@@FACE(\d+)@@/g, (_, i) => faces[i])
    if (depth < 4) text = await replaceAsync(text, /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?([^;]*);/g, async (m, u, media) => {
      const full = abs(u, base)
      if (!full || !/^https?:/.test(full)) return m
      try { const c = await css((await get(full)).buf.toString('utf8'), full, depth + 1); return media.trim() ? `@media ${media.trim()}{${c}}` : c } catch { return m }
    })
    return replaceAsync(text, /url\(\s*(["']?)([^"')]+)\1\s*\)/g, async (m, _q, u) => {
      if (/^(data:|#|blob:)/i.test(u)) return m
      const full = abs(u, base)
      if (!full || !/^https?:/.test(full)) return m
      try { const r = await get(full); return `url(${dataUri(r.buf, r.mime || 'application/octet-stream')})` } catch { return `url("${full}")` }
    })
  }

  const items = []
  await Promise.all(list.map(async x => {
    try {
      if (x.kind === 'hint') items.push({ id: x.id, html: '' })
      else if (x.kind === 'image') { const r = await get(x.url); items.push({ id: x.id, attrs: { src: dataUri(r.buf, r.mime || 'image/png'), srcset: null, sizes: null } }) }
      else if (x.kind === 'css') {
        const t = (await css((await get(x.url)).buf.toString('utf8'), x.url)).replace(/<\/style/gi, '<\\/style')
        items.push({ id: x.id, html: `<style${x.media ? ` media="${x.media.replace(/"/g, '&quot;')}"` : ''}>${t}</style>` })
      } else if (x.kind === 'script') {
        const r = await get(x.url)
        // Code chạy sau hoặc kiểu module phải giữ cách nạp cũ; còn lại chép thẳng vào trang
        if (x.later) items.push({ id: x.id, attrs: { src: dataUri(r.buf, 'text/javascript'), integrity: null, crossorigin: null } })
        else items.push({ id: x.id, html: `<script>${r.buf.toString('utf8').replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--')}</script>` })
      } else if (x.kind === 'style') { const t = await css(x.text, 'https://khong-co.invalid/'); if (t !== x.text) items.push({ id: x.id, inner: t }) }
      else if (x.kind === 'attr') { const t = await css(x.text, 'https://khong-co.invalid/'); if (t !== x.text) items.push({ id: x.id, attrs: { style: t } }) }
    } catch { /* đã ghi vào danh sách chưa lấy được */ }
  }))
  return { items, failed: [...failed] }
}

async function replaceAsync(s, re, fn) {
  const all = [...s.matchAll(re)], out = await Promise.all(all.map(m => fn(...m)))
  let r = '', last = 0
  all.forEach((m, i) => { r += s.slice(last, m.index) + out[i]; last = m.index + m[0].length })
  return r + s.slice(last)
}
