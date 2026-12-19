import { app, BrowserWindow, ipcMain, dialog, protocol, net, session, shell, Menu } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { HtmlDoc } from './core/html-engine.mjs'
import { PdfDoc } from './core/pdf-engine.mjs'
import { vietFamilies } from './core/fonts.mjs'
import { update, startUpdater, checkNow, installNow, takeReopen } from './core/updater.mjs'
import { bundle } from './core/bundle.mjs'
import { tidy } from './core/vietnamese.mjs'
import { assist, assistPdf } from './core/ai.mjs'
import { connect, install, NGUON, PAGES } from './core/nguon-ai.mjs'
import { found } from './core/chay.mjs'
import { AiError, aiError } from './core/ai-loi.mjs'
import { kindOf, decodeHtml, encodeHtml, safeWrite, keepOriginal, hasOriginal, originalPath, stamp } from './core/files.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const APP = 'BKE Sửa Tài Liệu'
// Trang đang sửa chỉ được đọc các file phụ kiểu này, trong cùng thư mục với nó
const ASSETS = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|css|js|mjs|woff2?|ttf|otf|mp4|webm|mp3|wav|ogg)$/i

protocol.registerSchemesAsPrivileged([{ scheme: 'bke-doc', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])
if (process.env.BKE_DATA) app.setPath('userData', process.env.BKE_DATA)
// App đã mở sẵn: nhường cho bản đang chạy và thoát ngay, không đụng vào dữ liệu chung
const only = app.requestSingleInstanceLock()
if (!only) app.exit(0)

const docs = new Map() // theo mã cửa sổ
const prints = new Map()
const docUrl = st => `bke-doc://d${st.id}/${encodeURIComponent(path.basename(st.file))}`

function serve(req) {
  const u = new URL(req.url), id = +u.hostname.slice(1), name = decodeURIComponent(u.pathname.slice(1))
  const html = t => new Response(t, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
  const none = () => new Response('', { status: 404 })
  const st = docs.get(id)
  if (name === '__in__' && prints.has(id)) return html(prints.get(id))
  if (!st?.file) return none()
  if (name === path.basename(st.file)) return st.html ? html(st.html.s) : none()
  const dir = path.dirname(st.file), file = path.resolve(dir, name)
  if (!file.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep) || !ASSETS.test(file)) return none()
  return net.fetch(pathToFileURL(file).href).catch(none)
}

const argFile = argv => argv.slice(1).find(a => !a.startsWith('-') && kindOf(a))

function createWindow(file) {
  const win = new BrowserWindow({
    width: 1360, height: 880, minWidth: 980, minHeight: 560, show: false, title: APP, backgroundColor: '#eef1f0',
    webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, spellcheck: false },
  })
  const wc = win.webContents, id = wc.id
  const st = { id, win, file: null, kind: null, html: null, pdf: null, waits: new Map(), n: 0, pending: file, editing: false }
  docs.set(id, st)
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-frame-navigate', e => {
    if (e.isMainFrame) return e.preventDefault()
    if (e.frame?.parent !== wc.mainFrame) return
    if (!st.file || !e.url.startsWith(docUrl(st))) e.preventDefault()
  })
  win.on('close', e => {
    if (st.force || !isDirty(st)) return
    e.preventDefault()
    confirmLeave(st).then(ok => { if (ok) { st.force = true; win.close() } }, err => fail(st, err))
  })
  win.on('closed', () => { st.job?.abort(); docs.delete(id) })
  win.on('page-title-updated', e => e.preventDefault())
  // Vừa cập nhật xong thì hiện cửa sổ ngay, đừng để màn hình trống
  if (process.argv.includes('--updated')) win.show(); else win.once('ready-to-show', () => win.show())
  win.loadFile(path.join(here, 'ui', 'index.html'))
}

const isDirty = st => st.editing || !!(st.html?.dirty || st.pdf?.dirty)
const aiNow = st => (st.html ? st.html.s : st.pdf && 'pdf:' + st.pdf.rev)
const status = st => ({
  file: st.file, name: st.file && path.basename(st.file), kind: st.kind, dirty: isDirty(st), original: st.original,
  ai: !!st.aiAfter && aiNow(st) === st.aiAfter, // trang vẫn đúng như lúc AI vừa viết xong
  undo: st.html ? st.html.undoStack.length > 0 : !!st.pdf?.depth, redo: st.html ? st.html.redoStack.length > 0 : !!st.pdf?.ahead,
})
function refresh(st) {
  st.win.setTitle((isDirty(st) ? '• ' : '') + (st.file ? path.basename(st.file) + ' - ' : '') + APP)
  st.win.webContents.send('state', status(st))
}
const box = (st, o) => dialog.showMessageBox(st.win, { noLink: true, ...o }).then(r => r.response)
const fail = (st, e) => box(st, { type: 'error', message: 'Chưa làm được việc này.', detail: e.message })

async function confirmLeave(st) {
  if (!isDirty(st)) return true
  const r = await box(st, { type: 'question', message: 'Bạn có muốn lưu thay đổi không?', detail: path.basename(st.file), buttons: ['Lưu', 'Không lưu', 'Quay lại'], defaultId: 0, cancelId: 2 })
  if (r === 2) return false
  return r === 1 || (await save(st)).ok
}

async function load(st, file) {
  const kind = kindOf(file)
  if (!kind) throw new Error('App chỉ mở được file HTML và PDF')
  const buf = await fs.readFile(file)
  let html = null, pdf = null, info
  if (kind === 'html') {
    const d = decodeHtml(buf)
    html = new HtmlDoc(d.text); html.bom = d.bom
  } else {
    try { pdf = new PdfDoc(new Uint8Array(buf)) } catch (e) { throw /mật khẩu/.test(e.message) ? e : new Error('File PDF này bị hỏng hoặc không đọc được') }
    info = { ...pdf.info(), scan: pdf.isScan() }
  }
  st.pdf?.doc.destroy()
  st.job?.abort()
  Object.assign(st, { aiAfter: null, file, kind, html, pdf, editing: false, signOk: false, stamp: await stamp(file), original: await hasOriginal(file) })
  refresh(st)
  return { ...status(st), url: html && docUrl(st), info }
}

const content = st => (st.html ? encodeHtml(st.html.source, st.html.bom) : st.pdf.save())
const commit = st => (st.kind === 'html' ? ask(st, { cmd: 'commit' }) : null)
function verifier(st) {
  if (!st.pdf) return undefined
  return buf => {
    const t = new PdfDoc(new Uint8Array(buf)), ok = t.count === st.pdf.count
    t.doc.destroy()
    if (!ok) throw new Error('Bản lưu bị thiếu trang')
  }
}

async function save(st) {
  if (!st.file) return { ok: false }
  await commit(st)
  const now = await stamp(st.file)
  if (now && now !== st.stamp) {
    if (await box(st, { type: 'warning', message: 'File này vừa bị chương trình khác thay đổi.', detail: 'Lưu đè sẽ mất thay đổi đó.', buttons: ['Lưu đè', 'Quay lại'], defaultId: 1, cancelId: 1 })) return { ok: false }
  }
  if (st.pdf?.signed && !st.signOk) {
    if (await box(st, { type: 'warning', message: 'File PDF này có chữ ký số.', detail: 'Lưu thay đổi sẽ làm chữ ký mất hiệu lực. Bản gốc vẫn được giữ lại.', buttons: ['Vẫn lưu', 'Quay lại'], defaultId: 1, cancelId: 1 })) return { ok: false }
    st.signOk = true
  }
  try {
    const first = now ? await keepOriginal(st.file) : false
    await safeWrite(st.file, content(st), verifier(st))
    ;(st.html || st.pdf).markSaved()
    st.editing = false; st.stamp = await stamp(st.file); st.original = await hasOriginal(st.file)
    refresh(st)
    return { ok: true, first, original: path.basename(originalPath(st.file)), todo: st.html ? st.html.source.split('[cần bổ sung:').length - 1 : 0 }
  } catch (e) {
    const busy = ['EBUSY', 'EPERM', 'EACCES'].includes(e.code)
    await box(st, { type: 'error', message: 'Chưa lưu được file.', detail: busy ? 'File đang được chương trình khác mở hoặc bị khóa. Hãy đóng chương trình đó rồi lưu lại, hoặc dùng "Lưu thành file mới".' : e.message })
    return { ok: false }
  }
}

// Gửi lệnh cho trang đang sửa và chờ trả lời
async function ask(st, msg, wait = msg.cmd === 'fixAll' ? 180000 : 15000) {
  await st.reloading
  const frame = st.win.webContents.mainFrame.frames.find(f => f.url.startsWith('bke-doc://'))
  if (!frame) return null
  return new Promise((res, rej) => {
    const n = ++st.n
    const timer = setTimeout(() => { st.waits.delete(n); rej(new Error('Trang không phản hồi')) }, wait)
    st.waits.set(n, Object.assign(r => { clearTimeout(timer); r?.error ? rej(new Error(r.error)) : res(r) }, { cmd: msg.cmd }))
    frame.send('agent', { n, msg })
  })
}

async function pickSave(st, ext, suffix = '') {
  const p = path.parse(st.file)
  let name = `${p.name}${suffix}.${ext}`, k = 2
  while (await fs.access(path.join(p.dir, name)).then(() => true, () => false)) name = `${p.name}${suffix} (${k++}).${ext}`
  const r = await dialog.showSaveDialog(st.win, { title: 'Chọn nơi lưu', defaultPath: path.join(p.dir, name), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] })
  if (r.canceled) return null
  if (path.resolve(r.filePath).toLowerCase() === path.resolve(st.file).toLowerCase()) throw new Error('Hãy chọn tên khác với file đang mở')
  return r.filePath
}

const PAPER = { doc: { w: 8.27, h: 11.69 }, ngang: { w: 11.69, h: 8.27 }, slide: { w: 13.333, h: 7.5 } }
async function htmlToPdf(st, paper) {
  const snap = await ask(st, { cmd: 'snapshot' })
  const win = new BrowserWindow({ show: false, width: snap.width, height: 900, webPreferences: { javascript: false, sandbox: true } })
  const id = win.webContents.id
  try {
    prints.set(id, snap.html)
    docs.set(id, { file: st.file }) // để hình cùng thư mục vẫn tải được
    await win.loadURL(`bke-doc://d${id}/__in__`)
    const size = PAPER[paper] || PAPER.doc, m = paper === 'slide' ? 0 : 0.3
    const scale = Math.max(0.5, Math.min(1, ((size.w - m * 2) * 96) / snap.width))
    return await win.webContents.printToPDF({ printBackground: true, pageSize: { width: size.w, height: size.h }, margins: { top: m, bottom: m, left: m, right: m }, scale: snap.pageRule ? 1 : scale, preferCSSPageSize: snap.pageRule })
  } finally { prints.delete(id); docs.delete(id); win.destroy() }
}

// Lỗi được trả về thành chữ để giao diện hiện cho người dùng
const handle = (name, fn) => ipcMain.handle(name, async (e, ...a) => {
  const st = docs.get(e.sender.id)
  if (!st) return { error: 'Cửa sổ đã đóng' }
  try { return (await fn(st, ...a)) ?? null } catch (err) { console.error(name, err); return { error: err.message } }
})

// Từ trang đang sửa
ipcMain.on('agent:reply', (e, { n, res }) => { const st = docs.get(e.sender.id); st?.waits.get(n)?.(res); st?.waits.delete(n) })
ipcMain.on('agent:event', (e, ev) => {
  const st = docs.get(e.sender.id)
  if (!st) return
  if (ev.type === 'typing') { if (st.editing !== ev.on) { st.editing = ev.on; refresh(st) } return }
  // Trang nạp lại: lệnh mới chờ nạp xong, lệnh đang chờ thì không còn ai trả lời
  if (ev.type === 'reloading') { st.reloading = new Promise(r => { st.reloaded = r; setTimeout(r, 10000) }); return }
  if (ev.type === 'loaded') {
    st.reloaded?.(); st.reloading = null
    for (const [n, done] of st.waits) { st.waits.delete(n); done(/^(commit|mode|undo|redo|undoMany|marks|patch)$/.test(done.cmd) ? { ok: true } : { error: 'Trang vừa nạp lại, hãy thử lại' }) }
  }
  if (ev.type === 'link') { if (/^https?:\/\//i.test(ev.href)) shell.openExternal(ev.href); return }
  st.win.webContents.send('agent:event', ev)
})
handle('html:op', (st, op) => { const r = st.html.run(op); if (op.op === 'inner') st.editing = false; refresh(st); return r })
handle('html:tidy', (_st, list) => list.map(s => { const r = tidy(s); return r.kinds.length ? r : null }))
handle('html:facts', st => ({ charset: st.html.needsCharset, web: st.html.external().filter(x => x.kind !== 'hint').map(x => x.url || 'trong phần trang trí') }))
handle('html:bundle', async st => {
  await commit(st)
  const before = st.html.s
  const got = await bundle(st.html.external(), url => net.fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(25000) }))
  if (st.html.s !== before) throw new Error('Tài liệu vừa thay đổi, hãy thử lại')
  if (!got.items.length) throw new Error('Chưa tải được gì. Hãy kiểm tra kết nối mạng.')
  const r = st.html.run({ op: 'resources', items: got.items })
  refresh(st)
  await ask(st, { cmd: 'patch', patch: r.patch })
  return { failed: got.failed, left: st.html.external().length }
})
handle('html:text', (st, id) => ({ text: st.html.textOf(id) }))

// ---- Trợ lý AI ----
const aiFile = () => path.join(app.getPath('userData'), 'tro-ly-ai.json')
// AI mà người dùng đã chọn và đồng ý gửi chữ tới
const agreed = () => fs.readFile(aiFile(), 'utf8').then(t => { const a = JSON.parse(t).agreed; return a in NGUON ? a : null }).catch(() => null)
// Mỗi cửa sổ chỉ chạy một việc AI; bấm Dừng thì hủy việc đó
async function job(st, fn) {
  st.job?.abort()
  const me = st.job = new AbortController()
  try { return await fn(me.signal) } catch (e) { if (e instanceof AiError) return { stop: e.code, text: e.message }; throw e } finally { if (st.job === me) st.job = null }
}
handle('ai:state', async () => ({ agreed: await agreed(), found: found(), lack: '' }))
handle('ai:connect', (st, which) => job(st, async signal => {
  if (await connect(which, signal)) st.win.focus()
  await fs.writeFile(aiFile(), JSON.stringify({ agreed: which }))
  return { ok: true }
}))
handle('ai:install', (st, which) => job(st, async signal => { await install(which, signal); return { ok: true } }))
handle('ai:forget', () => fs.rm(aiFile(), { force: true }))
handle('ai:stop', st => { st.job?.abort() })
handle('ai:scope', (st, ids) => st.html?.scopes(ids))
handle('ai:write', (st, o) => job(st, async signal => {
  const ai = await agreed()
  if (!ai) throw aiError('dang-nhap')
  if (st.pdf) {
    const r = await assistPdf(o, { ai, signal, pdf: () => st.pdf, edit: (i, n, e) => st.pdf.editText(i, n, e), back: n => { st.pdf.undo(n); st.pdf.ahead = 0 } }).finally(() => refresh(st))
    st.editing = false; st.aiAfter = aiNow(st); st.aiSteps = r.steps
    refresh(st)
    return r
  }
  return assist(o, { ai, signal, commit: () => commit(st), doc: () => st.html, show: async (doc, patch) => { st.aiAfter = doc.s; refresh(st); await ask(st, { cmd: 'patch', patch }) } })
}))
// Trả lại như cũ, chỉ khi từ lúc AI viết xong chưa ai sửa gì thêm
handle('ai:back', async st => {
  await commit(st)
  if (!st.aiAfter || aiNow(st) !== st.aiAfter) return { changed: true }
  st.aiAfter = null
  if (st.pdf) { const r = st.pdf.undo(st.aiSteps); refresh(st); return { ok: true, rev: r.rev } }
  await ask(st, { cmd: 'undoMany', n: 1 })
  return { ok: true }
})

// Từ giao diện
let fresh = process.argv.includes('--updated') // vừa được bộ cài mở lại sau khi cập nhật
handle('ready', st => { const file = st.pending; st.pending = null; const updated = fresh; fresh = false; return { fonts: vietFamilies(), file, version: app.getVersion(), update, updated } })
handle('agent', (st, msg) => ask(st, msg))
handle('open', async (st, file) => {
  if (!file) {
    const r = await dialog.showOpenDialog(st.win, { title: 'Mở file', filters: [{ name: 'HTML và PDF', extensions: ['html', 'htm', 'pdf'] }], properties: ['openFile'] })
    if (r.canceled) return null
    file = r.filePaths[0]
  }
  return (await confirmLeave(st)) ? load(st, file) : null
})
handle('save', save)
handle('update:check', checkNow)
handle('update:install', async () => {
  // Hỏi lưu ở mọi cửa sổ trước; chỉ cần một nơi chọn quay lại là chưa cài
  const all = [...docs.values()].filter(s => s.win)
  for (const s of all) if (!(await confirmLeave(s))) return
  for (const s of all) s.force = true
  if (await installNow(all.map(s => s.file).filter(Boolean))) return
  for (const s of all) s.force = false
  throw new Error('Chưa cập nhật được. App vẫn dùng bình thường, hãy thử lại sau.')
})
handle('saveAs', async st => {
  await commit(st)
  const to = await pickSave(st, st.kind, ' - bản mới')
  if (!to) return null
  await safeWrite(to, content(st), verifier(st))
  return load(st, to)
})
handle('restore', async st => {
  if (await box(st, { type: 'warning', message: 'Quay lại bản gốc?', detail: 'Mọi thay đổi đã lưu trong file này sẽ mất.', buttons: ['Quay lại bản gốc', 'Không'], defaultId: 1, cancelId: 1 })) return null
  await safeWrite(st.file, await fs.readFile(originalPath(st.file)))
  return load(st, st.file)
})
handle('export', async (st, kind, paper) => {
  await commit(st)
  const to = await pickSave(st, kind)
  if (!to) return null
  const data = kind === st.kind ? content(st) : kind === 'pdf' ? await htmlToPdf(st, paper) : Buffer.from(st.pdf.toHtml(path.parse(st.file).name))
  await safeWrite(to, Buffer.from(data))
  return { file: to, name: path.basename(to) }
})
handle('openOutside', async (st, file) => { if (kindOf(file)) await shell.openPath(file) })
handle('openAiPage', (_st, which) => { if (PAGES[which]) return shell.openExternal(PAGES[which]) })
handle('pickImage', async st => {
  const r = await dialog.showOpenDialog(st.win, { title: 'Chọn hình', filters: [{ name: 'Hình', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp'] }], properties: ['openFile'] })
  if (r.canceled) return null
  const ext = path.extname(r.filePaths[0]).slice(1).toLowerCase()
  return { mime: ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' ? 'image/jpeg' : 'image/' + ext, data: await fs.readFile(r.filePaths[0]) }
})
handle('fullscreen', (st, on) => { st.win.setFullScreen(on) })
handle('typing', (st, on) => { if (st.editing !== on) { st.editing = on; refresh(st) } })
handle('pdf:page', (st, i, scale) => ({ png: st.pdf.render(i, Math.min(4, scale)), ...st.pdf.view(i) }))
handle('pdf:check', (st, i) => (i < st.pdf.count ? { list: st.pdf.check(i) } : { done: true, fonts: st.pdf.looseFonts() }))
const PDF_OPS = new Set(['fixIssue', 'fixAll', 'editText', 'moveText', 'addText', 'removeImage', 'placeImage', 'replaceImage', 'addImage', 'undo', 'redo'])
handle('pdf:op', (st, name, ...a) => {
  if (!PDF_OPS.has(name)) throw new Error('Lệnh không hỗ trợ')
  const r = st.pdf[name](...a)
  st.editing = false; refresh(st)
  return r
})

app.on('second-instance', (_e, argv) => {
  const file = argFile(argv), open = [...docs.values()].find(s => s.win)
  if (file || !open) return createWindow(file)
  if (open.win.isMinimized()) open.win.restore()
  open.win.focus()
})
app.on('window-all-closed', () => app.quit())
app.whenReady().then(() => {
  if (!only) return
  Menu.setApplicationMenu(null)
  protocol.handle('bke-doc', serve)
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false))
  session.defaultSession.on('will-download', e => e.preventDefault())
  const first = argFile(process.argv), files = first ? [first] : takeReopen()
  for (const f of files.length ? files : [undefined]) createWindow(f)
  startUpdater(u => { for (const s of docs.values()) s.win?.webContents.send('update', u) })
})
