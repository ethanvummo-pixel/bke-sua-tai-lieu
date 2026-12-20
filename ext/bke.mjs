// Phần việc mà app Windows giao cho main.mjs, làm lại bằng khả năng của trình duyệt.
// Giao diện (src/ui/app.js) gọi window.bke giống hệt như trong app.
import { HtmlDoc } from '../src/core/html-engine.mjs'
import { bundle } from '../src/core/bundle.mjs'
import { tidy } from '../src/core/vietnamese.mjs'
import { setFaces } from '../src/core/fonts.mjs'
import { assist, assistPdf, auditHtml, auditPdf } from '../src/core/ai.mjs'
import { connect, install, NGUON, PAGES } from '../src/core/nguon-ai.mjs'
import { AiError, aiError } from '../src/core/ai-loi.mjs'
import { found } from './chay.mjs'
import { Tabs } from '../src/core/the-file.mjs'
import { store } from './thay-the.mjs'
import { loadFonts, loadWanted, allowed, commonFonts } from './font-may.mjs'

const APP = 'BKE Sửa Tài Liệu', $ = id => document.getElementById(id)
const st = { name: null, kind: null, handle: null, html: null, pdf: null, waits: new Map(), n: 0, editing: false, assets: new Map() }
const tabs = new Tabs(st, ['name', 'kind', 'handle', 'base', 'dir', 'html', 'pdf', 'editing', 'signOk', 'assets', 'stamp', 'original', 'aiAfter', 'aiSteps'])
const on = { state: [], event: [] }
let PdfDoc = null

// ---- Mở và đọc file ----
const kindOf = f => (/\.pdf$/i.test(f) ? 'pdf' : /\.html?$/i.test(f) ? 'html' : null)
function decodeHtml(b) {
  const as = (t, o) => new TextDecoder(t, o).decode(b)
  if (b[0] === 0xff && b[1] === 0xfe) return { text: as('utf-16le'), bom: true }
  if (b[0] === 0xfe && b[1] === 0xff) return { text: as('utf-16be'), bom: true }
  try { return { text: as('utf-8', { fatal: true }), bom: b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf } } catch { return { text: as('windows-1258'), bom: true } }
}
const stampOf = f => f.lastModified + ':' + f.size
const TYPES = { html: { description: 'Trang HTML', accept: { 'text/html': ['.html', '.htm'] } }, pdf: { description: 'Tài liệu PDF', accept: { 'application/pdf': ['.pdf'] } } }
const giveUp = e => { if (e.name === 'AbortError') return null; throw e }

const isDirty = () => st.editing || !!(st.html?.dirty || st.pdf?.dirty)
const aiNow = () => (st.html ? st.html.s : st.pdf && 'pdf:' + st.pdf.rev)
const status = () => ({
  tab: st.tab, tabs: tabs.map((x, id) => ({ id, name: x.name || '', file: x.name, dirty: tabs.dirty(id) })),
  file: st.name, name: st.name, kind: st.kind, dirty: isDirty(), original: st.original,
  ai: !!st.aiAfter && aiNow() === st.aiAfter,
  undo: st.html ? st.html.undoStack.length > 0 : !!st.pdf?.depth, redo: st.html ? st.html.redoStack.length > 0 : !!st.pdf?.ahead,
})
function refresh() {
  document.title = (isDirty() ? '• ' : '') + (st.name ? st.name + ' - ' : '') + APP
  const s = status()
  for (const fn of on.state) fn(s)
}
window.addEventListener('beforeunload', e => { if (tabs.unsaved.length) e.preventDefault() })

// Hộp hỏi; trả về số thứ tự nút được bấm
function box({ message, detail = '', buttons = ['Đã hiểu'], cancelId = buttons.length - 1 }) {
  return new Promise(done => {
    const d = document.createElement('dialog'), h = document.createElement('h2'), p = document.createElement('p'), f = document.createElement('div')
    d.className = 'hoi'; h.textContent = message; p.textContent = detail
    const end = i => { d.close(); d.remove(); done(i) }
    f.append(...buttons.map((t, i) => Object.assign(document.createElement('button'), { textContent: t, className: i ? '' : 'main', onclick: () => end(i) })))
    d.append(h, p, f)
    d.addEventListener('cancel', e => { e.preventDefault(); end(cancelId) })
    document.body.append(d); d.showModal()
  })
}
async function confirmLeave() {
  if (!isDirty()) return true
  const r = await box({ message: 'Bạn có muốn lưu thay đổi không?', detail: st.name, buttons: ['Lưu', 'Không lưu', 'Quay lại'] })
  return r === 1 || (r === 0 && (await save()).ok)
}

const view = () => ({ ...status(), info: st.pdf ? { ...st.pdf.info(), scan: st.pdf.isScan() } : undefined })
// File đã có thẻ thì sang thẻ đó
async function openFile(src) {
  let same = null
  for (const [id, h, base] of tabs.map((x, id) => [id, x.handle, x.base])) if ((src.handle && h && (await h.isSameEntry(src.handle).catch(() => false))) || (src.base && src.base === base)) same = id
  if (same === null) return load(src)
  st.job?.abort()
  tabs.enter(same)
  if (!tabs.dirty(same) && src.handle && stampOf(src.file) !== st.stamp) return load({ ...src, base: st.base, dir: st.dir }, true)
  refresh()
  return view()
}

// src: { file, handle?, base? }. base là địa chỉ để lấy hình nằm cạnh file
// replace: thay nội dung thẻ đang xem thay vì mở thẻ mới
async function load({ file, handle = null, base = null, dir = null }, replace) {
  const kind = kindOf(file.name)
  if (!kind) throw new Error('Chỉ mở được file HTML và PDF')
  const buf = new Uint8Array(await file.arrayBuffer())
  let html = null, pdf = null
  if (kind === 'html') { const d = decodeHtml(buf); html = new HtmlDoc(d.text); html.bom = d.bom } else {
    PdfDoc ||= (await import('../src/core/pdf-engine.mjs')).PdfDoc
    try { pdf = new PdfDoc(buf) } catch (e) { throw /mật khẩu/.test(e.message) ? e : new Error('File PDF này bị hỏng hoặc không đọc được') }
  }
  const own = { aiAfter: null, name: file.name, kind, handle, base, dir, html, pdf, editing: false, signOk: false, assets: new Map(), stamp: stampOf(file), original: !!(await findOriginal(handle)) }
  st.job?.abort()
  if (replace) st.pdf?.doc.destroy(); else tabs.add()
  Object.assign(st, own)
  if (html) await findAssets()
  // Đọc font ngầm nếu đã được phép, không bắt người dùng chờ mới thấy trang
  else if (!store.ready && (await allowed())) useFonts().catch(() => {})
  refresh()
  return view()
}

// ---- Hình, kiểu dáng nằm cùng thư mục với file HTML ----
const ASSET = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|css|js|mjs|woff2?|ttf|otf|mp4|webm|mp3|wav|ogg)(?:[?#].*)?$/i
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon', bmp: 'image/bmp', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg' }
const REF = /(\s(?:src|href|poster)\s*=\s*)(["'])([^"'<>]+)\2|url\(\s*(["']?)([^"')]+)\4\s*\)/gi
const near = u => ASSET.test(u) && !/^([a-z][a-z\d+.-]*:|\/|#)/i.test(u.trim())
const refs = t => [...new Set([...t.matchAll(REF)].map(m => m[3] ?? m[5]).filter(near))]
const swap = (t, map) => t.replace(REF, (m, a, q, u, q2, v) => { const d = map.get(u ?? v); return !d ? m : a ? a + q + d + q : `url("${d}")` })
async function readNear(rel) {
  const parts = decodeURIComponent(rel.replace(/[?#].*$/, '')).split(/[\\/]/).filter(p => p && p !== '.')
  if (st.dir && !parts.includes('..')) {
    let d = st.dir
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p)
    return (await d.getFileHandle(parts.at(-1))).getFile()
  }
  if (!st.base) throw new Error('chưa biết thư mục')
  const u = new URL(rel, st.base)
  // Chỉ đọc trong thư mục chứa file đang mở
  if (!u.href.startsWith(new URL('.', st.base).href)) throw new Error('ngoài thư mục')
  const r = await fetch(u)
  if (!r.ok && u.protocol !== 'file:') throw new Error('HTTP ' + r.status)
  return r.blob()
}
const dataUrl = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob) })
async function findAssets() {
  const list = refs(st.html.source), missing = []
  await Promise.all(list.map(async u => {
    try {
      const type = MIME[ASSET.exec(u)[1].toLowerCase()]
      let b = await readNear(u)
      if (type === 'text/css') {
        const t = await b.text(), map = new Map(), dir = u.replace(/[^\\/]*$/, '')
        await Promise.all(refs(t).map(async v => { try { map.set(v, await dataUrl(new Blob([await readNear(dir + v)], { type: MIME[ASSET.exec(v)[1].toLowerCase()] }))) } catch { /* thiếu thì thôi */ } }))
        b = swap(t, map)
      }
      st.assets.set(u, await dataUrl(new Blob([b], { type })))
    } catch { missing.push(u) }
  }))
  if (!missing.length || st.dir || !window.showDirectoryPicker) return
  if (await box({ message: `Trang này cần ${missing.length} file nằm cùng thư mục`, detail: `Ví dụ: ${missing.slice(0, 3).join(', ')}. Hãy chọn thư mục chứa file HTML để hiện đủ hình và kiểu dáng.`, buttons: ['Chọn thư mục', 'Bỏ qua'] })) return
  st.dir = await showDirectoryPicker({ mode: 'read', ...(st.handle && { startIn: st.handle }) }).catch(giveUp)
  if (st.dir) await findAssets()
}
const local = t => (st.assets.size ? swap(t, st.assets) : t)
function localPatch(p) {
  if (!p) return p
  if (p.type === 'many') return { ...p, list: p.list.map(localPatch) }
  if (p.html) return { ...p, html: local(p.html) }
  if (p.set) return { ...p, set: Object.fromEntries(Object.entries(p.set).map(([k, v]) => [k, st.assets.get(v) || v])) }
  return p
}

// ---- Trang đang sửa ----
let port = null, showing = 0
// Chèn phần điều khiển ngay đầu trang, trước mọi code của trang
function withAgent(html) {
  const tag = /<head(\s[^>]*)?>/i.exec(html) || /<html(\s[^>]*)?>/i.exec(html) || /<!doctype[^>]*>/i.exec(html), at = tag ? tag.index + tag[0].length : 0
  return html.slice(0, at) + `<script src="${chrome.runtime.getURL('agent.js')}"></script>` + html.slice(at)
}
function fill(frame, html, hear) {
  return new Promise(done => {
    const ready = e => {
      if (e.source !== frame.contentWindow || e.data !== 'bke-san-sang') return
      removeEventListener('message', ready)
      const c = new MessageChannel()
      c.port1.onmessage = m => hear(m.data, c.port1)
      frame.contentWindow.postMessage({ html }, '*', [c.port2])
      done(c.port1)
    }
    addEventListener('message', ready)
    frame.src = 'trang.html?' + ++showing
  })
}
async function showFrame(frame) {
  // Trang của file vừa rời đi không được ghi vào file đang xem
  if (port) { port.onmessage = null; port.close() }
  port = null
  st.reloading ??= new Promise(r => { st.reloaded = r; setTimeout(r, 10000) })
  port = await fill(frame, withAgent(local(st.html.s)), hear)
}

const replies = {
  'html:op': op => { const r = st.html.run(op); if (op.op === 'inner') st.editing = false; refresh(); return { ...r, patch: localPatch(r.patch) } },
  'html:tidy': list => list.map(s => { const r = tidy(s); return r.kinds.length ? r : null }),
  'html:facts': () => ({ charset: st.html.needsCharset, web: st.html.external().filter(x => x.kind !== 'hint').map(x => x.url || 'trong phần trang trí') }),
  'html:text': id => ({ text: st.html.textOf(id) }),
}
function hear({ channel, value: v, args, n }, from) {
  if (from !== port && port) return
  if (n) {
    let value
    try { value = replies[channel](...args) ?? null } catch (e) { console.error(channel, e); value = { error: e.message } }
    return from.postMessage({ re: n, value })
  }
  if (channel === 'agent:reload') return showFrame($('frame'))
  if (channel === 'agent:reply') { st.waits.get(v.n)?.(v.res); st.waits.delete(v.n); return }
  if (v.type === 'dragin') return dragging(true)
  if (v.type === 'typing') { if (st.editing !== v.on) { st.editing = v.on; refresh() } return }
  if (v.type === 'link') { if (/^https?:\/\//i.test(v.href)) window.open(v.href, '_blank', 'noopener'); return }
  if (v.type === 'reloading') { st.reloading = new Promise(r => { st.reloaded = r; setTimeout(r, 10000) }); return }
  if (v.type === 'loaded') {
    st.reloaded?.(); st.reloading = null
    for (const [k, done] of st.waits) { st.waits.delete(k); done(/^(commit|mode|undo|redo|undoMany|marks|patch)$/.test(done.cmd) ? { ok: true } : { error: 'Trang vừa nạp lại, hãy thử lại' }) }
  }
  for (const fn of on.event) fn(v)
}
async function ask(msg, wait = msg.cmd === 'fixAll' ? 180000 : 15000) {
  await st.reloading
  if (!port) return null
  return new Promise((res, rej) => {
    const n = ++st.n, timer = setTimeout(() => { st.waits.delete(n); rej(new Error('Trang không phản hồi')) }, wait)
    st.waits.set(n, Object.assign(r => { clearTimeout(timer); r?.error ? rej(new Error(r.error)) : res(r) }, { cmd: msg.cmd }))
    port.postMessage({ agent: { n, msg } })
  })
}
const commit = () => (st.kind === 'html' ? ask({ cmd: 'commit' }) : null)

// ---- Kho giữ bản gốc, nằm trong trình duyệt ----
const db = new Promise((ok, no) => { const r = indexedDB.open('bke', 1); r.onupgradeneeded = () => r.result.createObjectStore('goc', { autoIncrement: true }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const deal = async (mode, fn) => { const t = (await db).transaction('goc', mode), r = fn(t.objectStore('goc')); return new Promise((ok, no) => { t.oncomplete = () => ok(r?.result); t.onerror = () => no(t.error) }) }
async function findOriginal(handle) {
  if (!handle) return null
  const keys = await deal('readonly', s => s.getAllKeys()), all = await deal('readonly', s => s.getAll())
  for (let k = all.length - 1; k >= 0; k--) if (await handle.isSameEntry(all[k].handle).catch(() => false)) return { ...all[k], key: keys[k] }
  return null
}
async function keepOriginal(handle, file) {
  if (await findOriginal(handle)) return
  await deal('readwrite', s => s.add({ name: file.name, handle, data: file.slice(), at: Date.now() }))
  const keys = await deal('readonly', s => s.getAllKeys())
  if (keys.length > 60) await deal('readwrite', s => { for (const k of keys.slice(0, keys.length - 60)) s.delete(k) })
}

// ---- Lưu ----
const content = () => (st.html ? new TextEncoder().encode((st.html.bom ? '\ufeff' : '') + st.html.source) : new Uint8Array(st.pdf.save()))
function verify(data) {
  if (!st.pdf) return
  const t = new PdfDoc(data.slice()), ok = t.count === st.pdf.count
  t.doc.destroy()
  if (!ok) throw new Error('Bản lưu bị thiếu trang')
}
async function writeTo(handle, data) {
  if ((await handle.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('Bạn chưa cho phép lưu vào file này.')
  // Trình duyệt ghi ra bản nháp, đóng lại trọn vẹn mới thay file cũ
  const w = await handle.createWritable()
  try { await w.write(data); await w.close() } catch (e) { await w.abort().catch(() => {}); throw e }
}
const pickPlace = (name, kind) => {
  if (!window.showSaveFilePicker) throw new Error('Trình duyệt này chưa cho lưu thẳng vào máy. Hãy dùng Chrome hoặc Edge trên máy tính.')
  return showSaveFilePicker({ suggestedName: name, types: [TYPES[kind]] }).catch(giveUp)
}
const rename = (suffix, ext) => st.name.replace(/\.[^.]+$/, '') + suffix + '.' + ext

async function save() {
  if (!st.name) return { ok: false }
  try {
    await commit()
    const fresh = !st.handle, handle = st.handle || (await pickPlace(st.name, st.kind))
    if (!handle) return { ok: false }
    const now = await handle.getFile().catch(() => null)
    if (!fresh && now && stampOf(now) !== st.stamp && (await box({ message: 'File này vừa bị chương trình khác thay đổi.', detail: 'Lưu đè sẽ mất thay đổi đó.', buttons: ['Lưu đè', 'Quay lại'] }))) return { ok: false }
    if (st.pdf?.signed && !st.signOk) {
      if (await box({ message: 'File PDF này có chữ ký số.', detail: 'Lưu thay đổi sẽ làm chữ ký mất hiệu lực. Bản gốc vẫn được giữ lại.', buttons: ['Vẫn lưu', 'Quay lại'] })) return { ok: false }
      st.signOk = true
    }
    const data = content()
    verify(data)
    if (now?.size) await keepOriginal(handle, now)
    await writeTo(handle, data)
    ;(st.html || st.pdf).markSaved()
    Object.assign(st, { handle, name: handle.name, editing: false, stamp: stampOf(await handle.getFile()), original: !!(await findOriginal(handle)) })
    refresh()
    return { ok: true, todo: st.html ? st.html.source.split('[cần bổ sung:').length - 1 : 0, note: 'Đã lưu. Muốn lấy lại bản ban đầu, bấm ▾ cạnh nút Lưu.' }
  } catch (e) {
    console.error('save', e)
    await box({ message: 'Chưa lưu được file.', detail: e.message })
    return { ok: false }
  }
}

// ---- Xuất HTML ra PDF qua hộp thoại in của trình duyệt ----
const PAPER = { doc: [8.27, 11.69], ngang: [11.69, 8.27], slide: [13.333, 7.5] }
async function print(paper) {
  const snap = await ask({ cmd: 'snapshot' }), [w, h] = PAPER[paper] || PAPER.doc, m = paper === 'slide' ? 0 : 0.3
  const k = Math.max(0.5, Math.min(1, ((w - m * 2) * 96) / snap.width))
  const css = snap.pageRule ? '' : `<style>@page{size:${w}in ${h}in;margin:${m}in}html{zoom:${k};-webkit-print-color-adjust:exact;print-color-adjust:exact}</style>`
  document.querySelector('.in')?.remove()
  const f = Object.assign(document.createElement('iframe'), { className: 'in' })
  f.style.width = snap.width + 'px'
  document.body.append(f)
  const tail = `${css}<script src="${chrome.runtime.getURL('in.js')}"></script>`
  await new Promise(done => fill(f, /<\/head>/i.test(snap.html) ? snap.html.replace(/<\/head>/i, () => tail + '</head>') : tail + snap.html, done))
}

// ---- Sửa PDF: thiếu font nào thì tải font đó rồi làm lại ----
async function useFonts() {
  const list = await loadFonts(), f = $('font'), now = f.value
  f.replaceChildren(...list.map(x => Object.assign(new Option(x, x), { style: `font-family:"${x}"` })))
  f.value = now
  st.pdf?.pages.clear() // tên font của từng đoạn chữ phải tính lại
}
const PDF_OPS = new Set(['fixIssue', 'fixAll', 'editText', 'moveText', 'addText', 'removeImage', 'placeImage', 'replaceImage', 'addImage', 'rotatePages', 'deletePages', 'reorderPages', 'undo', 'redo'])
async function pdfOp(name, ...a) {
  if (!PDF_OPS.has(name)) throw new Error('Lệnh không hỗ trợ')
  const p = st.pdf, { depth, rev } = p
  for (let k = 0; ; k++) {
    store.asked = false; store.wanted.clear()
    if (!store.ready) setFaces(undefined) // quên danh sách rỗng đã nhớ lúc vẽ trang
    let r, err
    try { r = p[name](...a) } catch (e) { err = e }
    const noFonts = !store.ready && store.asked && /^(fix|edit|add)Text|^fix/.test(name)
    const again = (noFonts || store.wanted.size) && k < 12
    // Làm dở thì lùi hết; trang lại y như trước nên giữ số hiệu cũ để giao diện không tưởng là trang đã đổi
    if ((again || err) && name !== 'undo' && name !== 'redo') { if (p.depth > depth) p.undo(p.depth - depth); p.rev = rev }
    if (again) {
      if (noFonts) {
        if (!(await allowed()) && (await box({ message: 'Cho phép đọc font trên máy', detail: 'Để chữ mới giống chữ cũ, tiện ích cần đọc các font có trên máy bạn. Trình duyệt sẽ hỏi lại một lần, hãy bấm Cho phép (Allow).', buttons: ['Tiếp tục', 'Để sau'] }))) throw new Error('Chưa sửa được chữ vì chưa được đọc font trên máy.')
        for (const fn of on.event) fn({ type: 'note', text: 'Đang đọc danh sách font trên máy, chỉ phải chờ lần đầu...' })
        await useFonts().catch(e => { throw e.name === 'NotAllowedError' || e.name === 'SecurityError' ? new Error('Bạn chưa cho phép đọc font. Bấm biểu tượng cạnh thanh địa chỉ để cho phép rồi thử lại.') : e })
      } else await loadWanted()
      continue
    }
    if (err) throw err
    st.editing = false; refresh()
    return r
  }
}

// ---- Trợ lý AI ----
// AI mà người dùng đã chọn và đồng ý gửi chữ tới
const agreed = () => { const a = localStorage.getItem('tro-ly-ai'); return a in NGUON ? a : null }
async function job(fn) {
  st.job?.abort()
  const me = st.job = new AbortController()
  try { return await fn(me.signal) } catch (e) { if (e instanceof AiError) return { stop: e.code, text: e.message }; throw e } finally { if (st.job === me) st.job = null }
}
const ai = {
  aiState: async () => {
    try { return { agreed: agreed(), found: await found(), lack: '' } } catch (e) { return { agreed: null, found: {}, lack: e.message } }
  },
  aiConnect: which => job(async signal => {
    await connect(which, signal)
    localStorage.setItem('tro-ly-ai', which)
    return { ok: true }
  }),
  aiInstall: which => job(async signal => { await install(which, signal); return { ok: true } }),
  aiForget: () => localStorage.removeItem('tro-ly-ai'),
  aiStop: () => { st.job?.abort() },
  aiScope: ids => st.html?.scopes(ids),
  aiWrite: o => job(async signal => {
    const ai = agreed()
    if (!ai) throw aiError('dang-nhap')
    if (st.pdf) {
      const r = await assistPdf(o, { ai, signal, pdf: () => st.pdf, edit: (i, n, e) => pdfOp('editText', i, n, e), back: n => { st.pdf.undo(n); st.pdf.ahead = 0 } }).finally(refresh)
      st.aiAfter = aiNow(); st.aiSteps = r.steps
      refresh()
      return r
    }
    return assist(o, { ai, signal, commit, doc: () => st.html, show: async (doc, patch) => { st.aiAfter = doc.s; refresh(); await ask({ cmd: 'patch', patch: localPatch(patch) }) } })
  }),
  aiAudit: o => job(async signal => {
    const ai = agreed()
    if (!ai) throw aiError('dang-nhap')
    if (st.pdf) return auditPdf(o, { ai, signal, pdf: () => st.pdf })
    return auditHtml(o, { ai, signal, commit, doc: () => st.html })
  }),
  aiBack: async () => {
    await commit()
    if (!st.aiAfter || aiNow() !== st.aiAfter) return { changed: true }
    st.aiAfter = null
    if (st.pdf) { const r = st.pdf.undo(st.aiSteps); refresh(); return { ok: true, rev: r.rev } }
    await ask({ cmd: 'undoMany', n: 1 })
    return { ok: true }
  },
  openAiPage: which => { if (PAGES[which]) window.open(PAGES[which], '_blank', 'noopener') },
}

// ---- Kéo thả file vào trang ----
let dropped = []
function dragging(yes) { $('frame').style.pointerEvents = yes ? 'none' : ''; document.body.classList.toggle('drop', yes) }
window.addEventListener('drop', e => { dropped = [...e.dataTransfer.items].map(i => i.getAsFileSystemHandle?.().catch(() => null)); dragging(false) }, true)
window.addEventListener('dragleave', e => { if (!e.relatedTarget) dragging(false) }, true)
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('viewing')) $('back').click() })

async function openAddress(url) {
  const name = decodeURIComponent(new URL(url).pathname.split('/').pop())
  if (url.startsWith('file:')) {
    if (!(await chrome.extension.isAllowedFileSchemeAccess())) {
      if (!(await box({ message: 'Chọn lại file để sửa', detail: `Trình duyệt chưa cho tiện ích đọc thẳng file trên máy. Bạn chọn lại file "${name}" là sửa được ngay.`, buttons: ['Chọn file', 'Để sau'] }))) return pickFile()
      return null
    }
  } else {
    const origins = [new URL(url).origin + '/*']
    if (await box({ message: 'Mở tài liệu từ trang web này?', detail: `${name}, lấy từ ${new URL(url).hostname}. Khi lưu, bạn chọn chỗ lưu trên máy.`, buttons: ['Mở', 'Để sau'] })) return null
    if (!(await chrome.permissions.request({ origins }))) return null
  }
  const r = await fetch(url).catch(() => { throw new Error('Không đọc được file này. Hãy bấm Mở để chọn file.') })
  return openFile({ file: new File([await r.blob()], name), base: url })
}
async function pickFile() {
  if (!window.showOpenFilePicker) throw new Error('Hãy dùng Chrome hoặc Edge trên máy tính.')
  const got = await showOpenFilePicker({ multiple: true, types: [{ description: 'HTML và PDF', accept: { 'text/html': ['.html', '.htm'], 'application/pdf': ['.pdf'] } }] }).catch(giveUp)
  if (!got) return null
  let last, bad
  for (const handle of got) try { last = await openFile({ file: await handle.getFile(), handle }) } catch (e) { bad = e }
  if (!last) throw bad
  return last
}

// Lỗi được trả về thành chữ để giao diện hiện cho người dùng, như trong app
const call = fn => async (...a) => { try { return (await fn(...a)) ?? null } catch (e) { console.error(e); return { error: e.message } } }
const breathe = () => new Promise(r => setTimeout(r)) // nhường cho giao diện vẽ
const manifest = chrome.runtime.getManifest()

window.bke = {
  ...Object.fromEntries(Object.entries(ai).map(([k, fn]) => [k, call(fn)])),
  ready: call(() => ({ fonts: commonFonts(), files: location.hash.length > 1 ? [decodeURIComponent(location.hash.slice(1))] : [], version: manifest.version, update: { state: 'idle' } })),
  agent: call(ask),
  open: call(async x => {
    await commit()
    if (!x) return pickFile()
    if (typeof x === 'string') return openAddress(x)
    const handle = await x.handle
    return openFile({ file: x.file, handle: handle?.kind === 'file' ? handle : null })
  }),
  tabGo: call(async id => { await commit(); st.job?.abort(); tabs.enter(id); refresh(); return view() }),
  tabClose: call(async id => {
    if (id === st.tab) {
      await commit()
      if (!(await confirmLeave())) return null
      st.job?.abort()
    } else if (tabs.dirty(id)) throw new Error('File này chưa lưu')
    const pdf = tabs.get(id)?.pdf
    tabs.remove(id)
    pdf?.doc.destroy()
    refresh()
    return view()
  }),
  onOpenFile: () => {}, onLeave: () => {},
  frame: showFrame,
  save,
  saveAs: call(async () => {
    await commit()
    const h = await pickPlace(rename(' - bản mới', st.kind), st.kind)
    if (!h) return null
    const data = content()
    verify(data); await writeTo(h, data)
    return load({ file: await h.getFile(), handle: h, base: st.base, dir: st.dir }, true)
  }),
  restore: call(async () => {
    if (await box({ message: 'Quay lại bản gốc?', detail: 'Mọi thay đổi đã lưu trong file này sẽ mất.', buttons: ['Quay lại bản gốc', 'Không'] })) return null
    const o = await findOriginal(st.handle)
    if (!o) throw new Error('Không còn giữ bản gốc của file này')
    await writeTo(st.handle, o.data)
    return load({ file: await st.handle.getFile(), handle: st.handle, base: st.base, dir: st.dir }, true)
  }),
  exportAs: call(async (kind, paper) => {
    await commit()
    if (kind === 'pdf' && st.html) { await print(paper); return null }
    const reader = kind === 'reader', ext = reader ? 'html' : kind
    const h = await pickPlace(rename(reader ? ' - đọc điện thoại' : '', ext), ext)
    if (!h) return null
    if (st.handle && (await h.isSameEntry(st.handle))) throw new Error('Hãy chọn tên khác với file đang mở')
    const baseName = st.name.replace(/\.[^.]+$/, '')
    const data = reader ? new TextEncoder().encode(st.pdf.toReaderHtml(baseName))
      : kind === st.kind ? content() : new TextEncoder().encode(st.pdf.toHtml(baseName))
    await writeTo(h, data)
    return { name: h.name }
  }),
  pickImage: call(async () => {
    const got = await showOpenFilePicker({ types: [{ description: 'Hình', accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp'] } }] }).catch(giveUp)
    if (!got) return null
    const f = await got[0].getFile()
    return { mime: f.type, data: await f.arrayBuffer() }
  }),
  fullscreen: call(yes => (yes ? document.documentElement.requestFullscreen() : document.fullscreenElement && document.exitFullscreen())),
  typing: call(yes => { if (st.editing !== yes) { st.editing = yes; refresh() } }),
  pdfPage: call(async (i, scale, onlyPng) => { await breathe(); return !st.pdf || i >= st.pdf.count ? null : onlyPng ? { png: st.pdf.render(i, Math.min(4, scale)), rev: st.pdf.rev } : { png: st.pdf.render(i, Math.min(4, scale)), ...st.pdf.view(i) } }),
  pdfCheck: call(async i => { await breathe(); return i < st.pdf.count ? { list: st.pdf.check(i) } : { done: true, fonts: st.pdf.looseFonts() } }),
  pdfOp: call(pdfOp),
  pdfInsert: call(async at => {
    if (!st.pdf) return null
    const got = await showOpenFilePicker({ multiple: true, types: [TYPES.pdf] }).catch(giveUp)
    if (!got?.length) return null
    let pos = Number.isInteger(at) ? at : st.pdf.count, added = 0, last = null
    for (const h of got) {
      const f = await h.getFile()
      last = st.pdf.insertPages(pos, new Uint8Array(await f.arrayBuffer()))
      pos += last.added; added += last.added
    }
    st.editing = false; refresh()
    return { rev: last.rev, pages: last.pages, added, at: pos - added }
  }),
  pdfExtract: call(async indices => {
    if (!st.pdf) return null
    const list = (indices || []).filter(i => Number.isInteger(i) && i >= 0 && i < st.pdf.count)
    if (!list.length) throw new Error('Hãy chọn trang muốn trích ra')
    const suffix = list.length === 1 ? ` - trang ${list[0] + 1}` : ` - trích ${list.length} trang`
    const h = await pickPlace(rename(suffix, 'pdf'), 'pdf')
    if (!h) return null
    if (st.handle && (await h.isSameEntry(st.handle))) throw new Error('Hãy chọn tên khác với file đang mở')
    await writeTo(h, new Uint8Array(st.pdf.extractPages(list)))
    return { name: h.name, count: list.length }
  }),
  pdfReader: call(async () => {
    await breathe()
    if (!st.pdf) return null
    return { html: st.pdf.toReaderHtml(st.name.replace(/\.[^.]+$/, '')) }
  }),
  readerFrame: (frame, html) => fill(frame, html, () => {}),
  bundle: call(async () => {
    const origins = ['https://*/*', 'http://*/*']
    if (!(await chrome.permissions.contains({ origins })) && !(await chrome.permissions.request({ origins }))) throw new Error('Cần cho phép tải từ các trang web thì mới gom được.')
    await commit()
    const before = st.html.s, got = await bundle(st.html.external(), url => fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(25000) }))
    if (st.html.s !== before) throw new Error('Tài liệu vừa thay đổi, hãy thử lại')
    if (!got.items.length) throw new Error('Chưa tải được gì. Hãy kiểm tra kết nối mạng.')
    const r = st.html.run({ op: 'resources', items: got.items })
    refresh()
    await ask({ cmd: 'patch', patch: localPatch(r.patch) })
    return { failed: got.failed, left: st.html.external().length }
  }),
  pathOf: (file, k = 0) => ({ file, handle: dropped[k] }),
  onState: fn => on.state.push(fn), onEvent: fn => on.event.push(fn), onUpdate: () => {},
  checkUpdate: call(() => ({ text: '' })), installUpdate: call(() => {}), openOutside: call(() => {}),
}
