const $ = id => document.getElementById(id)
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(Boolean)); return e }
const bke = window.bke
let doc = null, sel = null, mode = 'edit'
const pdf = { pages: [], views: new Map(), zoom: 1, gridZoom: 1, grid: false, wasGrid: false, gridSel: new Set(), gridLast: -1, flow: false, sel: null, typing: null, placing: false, seen: null }

// ---- Thông báo ----
let toastTimer
function toast(text, action) {
  const t = $('toast')
  t.replaceChildren(Object.assign(document.createElement('span'), { textContent: text }))
  if (action) t.append(Object.assign(document.createElement('button'), { textContent: action.label, onclick: () => { t.classList.remove('show'); action.run() } }))
  t.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 9000 : 5000)
}
// Gọi phần lõi; có lỗi thì hiện cho người dùng và trả về undefined
async function ask(p) {
  const r = await p
  if (r?.error) { toast(r.error); return undefined }
  return r
}
const agent = msg => ask(bke.agent(msg))

// ---- Thanh công cụ ----
const isPdf = () => doc?.kind === 'pdf'
const TEXT = ['font', 'size', 'smaller', 'bigger', 'bold', 'italic', 'underline', 'left', 'center', 'right']
function tools() {
  const on = !!doc, editing = on && mode === 'edit', ok = editing && sel?.id != null
  for (const b of document.querySelectorAll('.doc')) b.disabled = !on
  $('save').disabled = !on
  const textual = ok && (sel.kind === 'text' || sel.kind === 'box')
  for (const b of TEXT) $(b).disabled = !textual
  $('underline').disabled = !textual || isPdf()
  if (ok && sel.kind === 'svgtext') for (const b of ['font', 'size', 'smaller', 'bigger', 'bold', 'italic']) $(b).disabled = false
  $('color').disabled = !(textual || (ok && sel.kind === 'svgtext'))
  $('bg').disabled = !textual || isPdf()
  $('image').disabled = $('addText').disabled = !editing
  $('image').querySelector('span').textContent = ok && sel.kind === 'image' ? 'Thay hình' : 'Chèn hình'
  $('undo').disabled = !editing || !(doc.undo || doc.dirty)
  $('redo').disabled = !editing || !doc.redo
  for (const b of ['bold', 'italic', 'underline']) $(b).classList.toggle('on', !!(ok && sel[b]))
  const al = { start: 'left', justify: 'left', end: 'right' }[sel?.align] || sel?.align
  for (const b of ['left', 'center', 'right']) $(b).classList.toggle('on', ok && al === b)
  if (document.activeElement !== $('size')) $('size').value = ok && sel.size ? Math.round(sel.size * 10) / 10 : ''
  $('color').style.setProperty('--c', sel?.color || '#20302e')
  $('bg').style.setProperty('--c', sel?.bg || 'transparent')
  const f = $('font')
  f.querySelector('.extra')?.remove()
  if (ok && sel.font && ![...f.options].some(o => o.value === sel.font)) f.prepend(Object.assign(new Option(sel.font, sel.font), { className: 'extra' }))
  f.value = ok ? sel.font || '' : ''
  for (const b of document.querySelectorAll('[data-for]')) b.hidden = b.dataset.for !== doc?.kind
  $('restore').disabled = !doc?.original
  $('name').textContent = doc ? (doc.dirty ? '• ' : '') + doc.name : ''
  $('name').title = doc?.file || ''
  // Hàng thứ hai luôn cao bằng nhau để trang không bị nhảy khi bấm vào chữ
  $('tools').hidden = !on
  const fmt = document.querySelector('.fmt')
  const grid = isPdf() && pdf.grid && editing
  $('gridBtn').classList.toggle('on', grid)
  $('gridBtn').setAttribute('aria-pressed', grid)
  $('gridTools').hidden = !grid
  $('editTools').hidden = grid
  if (grid) {
    const nSel = pdf.gridSel.size, total = pdf.pages.length
    fmt.hidden = true
    $('pageRotL').disabled = $('pageRotR').disabled = $('pageExtract').disabled = !nSel
    $('pageDelete').disabled = !nSel || nSel >= total
    $('pageExtract').querySelector('span').textContent = nSel > 1 ? `Trích ${nSel} trang` : 'Trích ra file mới'
    $('pageDelete').querySelector('span').textContent = nSel > 1 ? `Xóa ${nSel} trang` : 'Xóa trang'
    $('pageInsert').querySelector('span').textContent = nSel === 1 ? `Chèn sau tr.${[...pdf.gridSel][0] + 1}` : 'Chèn trang'
    $('pageAll').textContent = nSel === total && total > 0 ? 'Bỏ chọn' : 'Chọn hết'
    $('zoomBox').hidden = false
    $('zoom').textContent = Math.round(pdf.gridZoom * 100) + '%'
    $('hint').hidden = false
    $('hint').textContent = nSel
      ? `Đang chọn ${nSel}/${total} trang — kéo để đổi chỗ, bấm đúp vào trang để sửa`
      : `Có ${total} trang — bấm chọn trang (Ctrl/Shift chọn nhiều), bấm đúp để sửa`
    return
  }
  fmt.hidden = !ok || sel.kind === 'image'
  $('underline').hidden = $('bg').hidden = isPdf()
  $('block').hidden = !ok || isPdf()
  $('remove').hidden = !ok
  $('zoomBox').hidden = !isPdf()
  $('zoom').textContent = Math.round(pdf.zoom * 100) + '%'
  $('hint').hidden = !fmt.hidden
  $('hint').textContent = pdf.placing ? 'Bấm vào chỗ muốn đặt chữ trên trang'
    : ok ? (isPdf() ? 'Kéo hình để dời chỗ, kéo góc để đổi cỡ' : 'Kéo ô vuông ở góc để đổi cỡ hình')
      : 'Bấm vào chữ hoặc hình để sửa'
}

bke.onState(s => {
  drawTabs(s)
  if (!doc || s.tab !== doc.tab) return // đang chuyển sang file khác
  Object.assign(doc, s); if (ai.result && !ai.busy && !s.ai) closeResult(); tools()
})
bke.onEvent(e => {
  if (e.type === 'select') {
    if (e.sel?.id !== sel?.id) closePalette()
    sel = e.sel
    if (sel?.kind !== 'svgtext') $('svgEdit').hidden = true
    tools(); aiScope()
  } else if (e.type === 'picks') { ai.picks = e.ids; ai.all = e.all; aiScope() } else if (e.type === 'svgtext') { $('svgEdit').hidden = false; $('svgText').value = sel.text; $('svgText').focus(); $('svgText').select() }
  else if (e.type === 'locked') toast('Phần này do code của trang tự tạo, bản này chưa sửa được.')
  else if (e.type === 'note') toast(e.text)
  else if (e.type === 'key') key(e.key, e.shift)
  else if (e.type === 'image') useImage(e)
  else if (e.type === 'dropFile') open(e.path)
  else if (e.type === 'loaded') { const at = places.get(doc?.tab); if (at?.y || at?.x) agent({ cmd: 'goScroll', ...at }); if (check.auto) autoCheck(); sel = null; if (mode !== 'edit') agent({ cmd: 'mode', mode }); if (ai.open) { ai.picks = []; agent({ cmd: 'aiPick', on: true, multi: ai.multi }); showAuditMarks() } tools(); aiScope(); if (ai.result) agent({ cmd: 'news', ids: ai.result.touched }) }
})

// ---- Mở, lưu, xuất ----
// Mở, chuyển, đóng file chạy lần lượt để không chồng lên nhau
let turn = Promise.resolve()
const inTurn = fn => (turn = turn.then(fn).catch(e => toast(e.message)))
const places = new Map() // chỗ đang xem của từng thẻ
const audits = new Map() // kết quả Soi nội dung của từng thẻ
const open = file => inTurn(async () => {
  await settleDoc()
  const r = await ask(bke.open(file))
  if (r) show(r)
})
// Ghi xong chữ đang gõ và nhớ chỗ đang xem trước khi rời file
async function settleDoc() {
  cancelColor()
  if (!doc) return
  if (ai.audit || ai.mode !== 'sua') audits.set(doc.tab, { mode: ai.mode, audit: ai.audit, skip: new Set(ai.auditSkip) })
  else audits.delete(doc.tab)
  if (isPdf()) { await finishTyping(); places.set(doc.tab, { zoom: check.zoom || pdf.zoom, grid: pdf.grid, gridZoom: pdf.gridZoom, top: $('pdf').scrollTop }); return }
  if (!$('svgEdit').hidden) await svgDone()
  const at = await bke.agent({ cmd: 'where' })
  if (at && !at.error) places.set(doc.tab, at)
}
async function goTab(id) {
  if (!doc || id === doc.tab) return
  await settleDoc()
  const wasAi = ai.open
  if (check.open) togglePanel(false)
  if (ai.open) toggleAi(false)
  const r = await ask(bke.tabGo(id))
  if (!r) return
  show(r)
  if (wasAi) await toggleAi(true)
}
const closeTab = id => inTurn(async () => {
  if (!doc) return
  // Chưa lưu thì mở ra cho thấy rồi mới hỏi
  if (id !== doc.tab && doc.tabs.find(t => t.id === id)?.dirty) await goTab(id)
  if (id === doc.tab) { await settleDoc(); if (check.open) togglePanel(false); if (ai.open) toggleAi(false) }
  const r = await ask(bke.tabClose(id))
  if (!r) return
  places.delete(id)
  audits.delete(id)
  if (!r.tab) showNone(); else if (r.tab !== doc.tab) show(r)
})
function showNone() {
  audits.clear()
  closePalette(); resetCheck(); resetAi()
  doc = null; sel = null; mode = 'edit'
  $('toast').classList.remove('show')
  $('svgEdit').hidden = true
  $('frame').src = $('readerFrame').src = 'about:blank'
  $('pdf').replaceChildren(); Object.assign(pdf, { pages: [], views: new Map(), grid: false, wasGrid: false, flow: false, sel: null, typing: null }); pdf.gridSel.clear()
  $('frame').hidden = $('readerFrame').hidden = $('pdf').hidden = true; $('empty').hidden = false
  tools()
}
let tabsDrawn = ''
function drawTabs({ tab, tabs = [] }) {
  const key = JSON.stringify([tab, tabs])
  if (key === tabsDrawn) return
  tabsDrawn = key
  $('tabs').hidden = !tabs.length
  $('tabs').replaceChildren(...tabs.map(t => {
    const d = el('div', { className: 'tab' + (t.id === tab ? ' on' : ''), onauxclick: e => { if (e.button === 1) closeTab(t.id) } },
      el('button', { className: 'name', textContent: (t.dirty ? '• ' : '') + t.name, title: t.file + (t.dirty ? ' (chưa lưu)' : ''), onclick: () => inTurn(() => goTab(t.id)) }),
      el('button', { className: 'x', textContent: '×', title: 'Đóng file này', onclick: () => closeTab(t.id) }))
    d.firstChild.setAttribute('aria-current', t.id === tab); d.lastChild.setAttribute('aria-label', 'Đóng ' + t.name)
    return d
  }), el('button', { className: 'more', textContent: '+', title: 'Mở thêm file', ariaLabel: 'Mở thêm file', onclick: () => open() }))
  $('tabs').querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
bke.onOpenFile(f => open(f))
// Đóng cửa sổ khi nhiều file chưa lưu: hỏi từng file
bke.onLeave(() => inTurn(async () => {
  let ok = true
  for (const t of doc?.tabs.filter(t => t.dirty).map(t => t.id) || []) { await goTab(t); if (!(await ask(bke.leaveAsk()))) { ok = false; break } }
  await bke.leaveDone(ok)
}))
function show(r) {
  closePalette()
  resetCheck(); resetAi()
  const kept = audits.get(r.tab)
  if (kept) { ai.mode = kept.mode; ai.audit = kept.audit; ai.auditSkip = new Set(kept.skip) }
  if (doc) $('toast').classList.remove('show')
  doc = r; sel = null; mode = 'edit'
  $('svgEdit').hidden = true
  $('empty').hidden = true
  $('readerFrame').hidden = true; $('readerFrame').src = 'about:blank'; pdf.flow = false
  $('frame').hidden = r.kind !== 'html'; $('pdf').hidden = r.kind !== 'pdf'
  if (r.kind === 'html') { if (bke.frame) bke.frame($('frame')); else $('frame').src = r.url + '?t=' + Date.now() }
  else {
    $('frame').src = 'about:blank'
    const at = places.get(r.tab)
    pdf.grid = !!at?.grid; pdf.gridZoom = at?.gridZoom || 1; pdf.gridSel.clear(); pdf.gridLast = -1
    openPdf(r.info)
    if (at?.zoom) { pdf.zoom = at.zoom; layoutPdf(); $('pdf').scrollTop = at.top }
    else if (at?.top) $('pdf').scrollTop = at.top
    autoCheck()
    if (r.info.scan) toast('PDF này là ảnh chụp (scan) nên chưa sửa chữ được. Vẫn thêm chữ và hình lên trên được.')
  }
  drawTabs(r); tools(); drawAi(); drawAudit()
}
async function save() {
  if (!doc) return
  cancelColor()
  if (isPdf()) await finishTyping()
  else if (!$('svgEdit').hidden) await svgDone()
  const r = await ask(bke.save())
  const todo = r?.todo ? `Còn ${r.todo} chỗ ghi "[cần bổ sung]" chưa điền. ` : ''
  if (r?.ok) toast(todo + (r.note || (r.first ? `Đã lưu. Bản gốc được giữ ở file "${r.original}".` : 'Đã lưu.')))
}
$('open').onclick = $('openBig').onclick = () => open()
$('save').onclick = save
$('saveAs').onclick = async () => { if (isPdf()) await finishTyping(); const r = await ask(bke.saveAs()); if (r) { show(r); toast(`Đang sửa file mới "${r.name}".`) } }
$('restore').onclick = async () => { const was = doc?.tab; const r = await ask(bke.restore()); if (r) { audits.delete(was); show(r); toast('Đã quay lại bản gốc.') } }
for (const b of document.querySelectorAll('[data-export]')) b.onclick = async () => {
  if (isPdf()) await finishTyping()
  toast('Đang xuất file...')
  const r = await ask(bke.exportAs(b.dataset.export, b.dataset.paper))
  if (r) toast(`Đã xuất "${r.name}".`, r.file && { label: 'Mở xem', run: () => bke.openOutside(r.file) })
  else if (r === null) $('toast').classList.remove('show')
}
for (const b of document.querySelectorAll('[data-menu]')) b.onclick = e => {
  e.stopPropagation()
  const m = b.parentElement, was = m.classList.contains('open')
  closeMenus()
  m.classList.toggle('open', !was)
}
const closeMenus = () => document.querySelectorAll('.menu.open').forEach(m => m.classList.remove('open'))
document.addEventListener('click', closeMenus)
window.addEventListener('blur', closeMenus)

// ---- Đổi kiểu ----
// Giữ con trỏ trong trang khi bấm nút trên thanh công cụ
$('bar').addEventListener('mousedown', e => { if (e.target.closest('button') && !e.target.closest('[data-menu],.list')) e.preventDefault() })
const style = s => (isPdf() ? pdfStyle(s) : agent({ cmd: 'style', style: s }))
const setSize = v => { v = Math.round(Math.max(4, Math.min(300, v)) * 10) / 10; if (Number.isFinite(v)) style({ 'font-size': v + 'px' }) }
$('font').onchange = e => style({ 'font-family': isPdf() ? e.target.value : `'${e.target.value}',sans-serif` })
$('smaller').onclick = () => setSize(sel.size - (sel.size > 30 ? 2 : 1))
$('bigger').onclick = () => setSize(sel.size + (sel.size >= 30 ? 2 : 1))
$('size').onchange = e => setSize(parseFloat(e.target.value.replace(',', '.')))
$('size').onkeydown = e => { if (e.key === 'Enter') e.target.blur() }
$('bold').onclick = () => style({ 'font-weight': sel.bold ? '400' : '700' })
$('italic').onclick = () => style({ 'font-style': sel.italic ? 'normal' : 'italic' })
$('underline').onclick = () => style({ 'text-decoration': sel.underline ? 'none' : 'underline' })

// ---- Bảng màu: xem trước ngay trên trang, bấm Chọn mới đổi thật ----
const COLORS = ['#000000', '#404040', '#7f7f7f', '#bfbfbf', '#e6e6e6', '#f5f5f5', '#ffffff', '#f4f1ea',
  '#a61b1b', '#c2410c', '#b7791f', '#3f7d20', '#0b5d57', '#0c5f94', '#4338a8', '#9d2463',
  '#e5483f', '#f58a2c', '#f2c230', '#6cb33f', '#1fa79a', '#2f8fd8', '#7a6be0', '#e0559a',
  '#fbe1de', '#fde8d3', '#fdf1c7', '#e3f4e1', '#d9f0ed', '#dcedfa', '#e8e5fb', '#fbe0ed']
let pal = null
const rgbOf = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16))
function toHsv(x) {
  const [r, g, b] = rgbOf(x).map(v => v / 255), mx = Math.max(r, g, b), d = mx - Math.min(r, g, b)
  const t = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return { h: t * 60, s: mx ? d / mx : 0, v: mx }
}
const fromHsv = ({ h, s, v }) => '#' + [5, 3, 1].map(n => { const k = (n + h / 60) % 6; return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0') }).join('')
const swatches = (box, list) => box.replaceChildren(...list.map(c => {
  const b = document.createElement('button')
  b.style.setProperty('--s', c); b.dataset.c = c; b.title = c; b.setAttribute('aria-label', 'Màu ' + c)
  b.onclick = () => setColor(c); b.ondblclick = () => { setColor(c); acceptColor() }
  return b
}))
swatches($('swAll'), COLORS)
async function openPalette(kind, button) {
  if (pal?.kind === kind) return cancelColor()
  cancelColor()
  const now = kind === 'bg' ? sel.bg : sel.color
  const p = pal = { kind, value: now || null, live: null }
  $('palName').textContent = kind === 'bg' ? 'Màu nền' : 'Màu chữ'
  $('colorNone').hidden = kind !== 'bg'
  $('palUsed').hidden = true; $('palMore').open = false
  $('palette').hidden = false
  const r = button.getBoundingClientRect()
  $('palette').style.left = Math.max(8, Math.min(r.left, innerWidth - 332)) + 'px'
  $('palette').style.top = r.bottom + 6 + 'px'
  $('palette').style.maxHeight = innerHeight - r.bottom - 14 + 'px'; $('palette').style.overflow = 'auto'
  paintPalette(toHsv(now || '#f2c230'))
  $('palette').focus()
  const used = isPdf() ? [...new Set([...pdf.views.values()].flatMap(v => v.texts.map(t => t.color)))] : (await agent({ cmd: 'colors' }))?.colors || []
  if (pal !== p || !used.length) return
  swatches($('swUsed'), used.slice(0, 8)); $('palUsed').hidden = false
  paintPalette()
}
function paintPalette(hsv) {
  if (hsv) pal.hsv = hsv
  const v = pal.value, { h, s, v: l } = pal.hsv
  $('palette').style.setProperty('--h', h)
  $('hue').value = h
  $('sv').firstElementChild.style.cssText = `left:${s * 100}%;top:${(1 - l) * 100}%`
  if (document.activeElement !== $('hex')) $('hex').value = v && v !== 'transparent' ? v : ''
  $('palNow').style.background = v === 'transparent' || !v ? 'repeating-conic-gradient(#ccc 0 25%,#fff 0 50%) 0 0/14px 14px' : v
  for (const b of $('palette').querySelectorAll('[data-c]')) b.classList.toggle('on', b.dataset.c === v)
  $('colorNone').classList.toggle('on', v === 'transparent')
}
function setColor(c, hsv) {
  if (!pal) return
  pal.value = c; pal.touched = true
  paintPalette(hsv || (c === 'transparent' ? null : toHsv(c)))
  showColor()
}
// Gửi lần lượt, chỉ giữ màu mới nhất khi kéo nhanh
async function showColor() {
  const p = pal
  if (isPdf()) { if (pdf.typing) pdf.typing.el.style.color = p.value; return }
  if (p.busy) return
  p.busy = true
  while (pal === p && p.live !== p.value) { p.live = p.value; await agent({ cmd: 'preview', style: { [p.kind === 'bg' ? 'background' : 'color']: p.live } }) }
  p.busy = false
}
function closePalette() { pal = null; $('palette').hidden = true }
function cancelColor() {
  if (!pal) return
  const p = pal
  closePalette()
  if (isPdf()) { if (pdf.typing) pdf.typing.el.style.color = pdf.typing.o.color } else if (p.touched) agent({ cmd: 'preview' })
}
async function acceptColor() {
  if (!pal) return
  const { kind, value, touched } = pal
  closePalette()
  if (touched && value) await style(kind === 'bg' ? { background: value } : { color: value })
}
$('color').onclick = e => { e.stopPropagation(); closeMenus(); openPalette('color', $('color')) }
$('bg').onclick = e => { e.stopPropagation(); closeMenus(); openPalette('bg', $('bg')) }
$('colorOk').onclick = acceptColor
$('colorCancel').onclick = cancelColor
$('colorNone').onclick = () => setColor('transparent')
$('hue').oninput = e => { const h = { ...pal.hsv, h: +e.target.value }; if (h.s < 0.05) h.s = 0.8; if (h.v < 0.15) h.v = 0.8; setColor(fromHsv(h), h) }
$('hex').oninput = e => { const v = '#' + e.target.value.trim().replace('#', '').toLowerCase(); if (/^#[0-9a-f]{6}$/.test(v)) setColor(v) }
$('sv').onpointerdown = e => { e.preventDefault(); $('sv').setPointerCapture(e.pointerId); svMove(e); $('sv').onpointermove = svMove }
$('sv').onpointerup = () => { $('sv').onpointermove = null }
function svMove(e) {
  const r = $('sv').getBoundingClientRect(), lim = v => Math.max(0, Math.min(1, v))
  const h = { h: pal.hsv.h, s: lim((e.clientX - r.left) / r.width), v: 1 - lim((e.clientY - r.top) / r.height) }
  setColor(fromHsv(h), h)
}
// Bấm nút trong bảng không làm mất chỗ chữ đang bôi đen
$('palette').addEventListener('mousedown', e => { if (!e.target.closest('input')) e.preventDefault() })
$('palette').addEventListener('click', e => e.stopPropagation())
$('palette').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.target.closest('button,summary')) acceptColor()
  else if (e.key === 'Escape') { e.stopPropagation(); cancelColor() }
})
document.addEventListener('click', cancelColor)

for (const a of ['left', 'center', 'right']) $(a).onclick = () => style({ 'text-align': a })

const RUN = { up: { op: 'move', dir: -1 }, down: { op: 'move', dir: 1 }, duplicate: { op: 'duplicate' }, remove: { op: 'remove' } }
for (const b of document.querySelectorAll('[data-run]')) b.onclick = () => {
  if (isPdf()) return removePdf()
  agent(b.dataset.run === 'parent' ? { cmd: 'parent' } : { cmd: 'run', op: RUN[b.dataset.run] })
}
const svgDone = async () => { $('svgEdit').hidden = true; if (sel?.kind === 'svgtext' && $('svgText').value !== sel.text) await agent({ cmd: 'run', op: { op: 'text', text: $('svgText').value } }) }
$('svgOk').onclick = svgDone
$('svgText').onkeydown = e => { if (e.key === 'Enter') svgDone(); else if (e.key === 'Escape') $('svgEdit').hidden = true }

// ---- Hình ----
// Thu nhỏ hình quá lớn; PDF chỉ nhận PNG và JPEG nên đổi các loại khác
async function prepare({ mime, data }, onlyBasic) {
  const url = URL.createObjectURL(new Blob([data], { type: mime })), im = new Image()
  try {
    im.src = url
    try { await im.decode() } catch { throw new Error('Không đọc được hình này') }
    const w = im.naturalWidth || 800, h = im.naturalHeight || 600, k = Math.min(1, 2200 / Math.max(w, h))
    const keep = k === 1 && (onlyBasic ? /png|jpeg/.test(mime) : true)
    if (keep) return { mime, data: new Uint8Array(data), width: w }
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(w * k), height: Math.round(h * k) })
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height)
    const out = mime === 'image/jpeg' ? 'image/jpeg' : 'image/png'
    const b = await new Promise(r => c.toBlob(r, out, 0.9))
    return { mime: out, data: new Uint8Array(await b.arrayBuffer()), width: c.width }
  } finally { URL.revokeObjectURL(url) }
}
const dataUrl = i => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(new Blob([i.data], { type: i.mime })) })
async function useImage(raw) {
  if (!doc || mode !== 'edit') return
  try {
    const i = await prepare(raw, isPdf())
    if (isPdf()) return pdfImage(i)
    if (!sel?.id) return toast('Hãy bấm vào hình muốn thay, hoặc bấm vào chỗ muốn chèn hình trước.')
    await agent({ cmd: 'image', src: await dataUrl(i), width: i.width })
  } catch (e) { toast(e.message) }
}
$('image').onclick = async () => {
  if (!isPdf() && !sel?.id) return toast('Hãy bấm vào chỗ muốn chèn hình trước.')
  const r = await ask(bke.pickImage())
  if (r) useImage(r)
}
$('addText').onclick = async () => {
  if (isPdf()) { await finishTyping(); pickPdf(null); setPlacing(true); return }
  if (!sel?.id) return toast('Hãy bấm vào chỗ muốn thêm chữ trước. Chữ mới sẽ nằm ngay dưới.')
  agent({ cmd: 'addText' })
}

// ---- Chế độ ----
async function setMode(m) {
  if (!doc) return
  if (isPdf()) { await finishTyping(); pickPdf(null); setPlacing(false); $('pdf').classList.toggle('preview', m === 'preview') } else await agent({ cmd: 'mode', mode: m })
  mode = m; sel = null
  $('svgEdit').hidden = true
  tools()
}
const viewing = () => document.body.classList.contains('viewing')
function device(phone) {
  document.body.classList.toggle('phone', phone)
  for (const [b, on] of [['pc', !phone], ['phone', phone]]) { $(b).classList.toggle('on', on); $(b).setAttribute('aria-pressed', on) }
}
async function setReadFlow(on) {
  if (!isPdf() || !viewing()) on = false
  pdf.flow = on
  for (const [b, yes] of [['readOrig', !on], ['readFlow', on]]) { $(b).classList.toggle('on', yes); $(b).setAttribute('aria-pressed', yes) }
  $('readerFrame').hidden = !on
  $('pdf').hidden = !isPdf() || on
  if (!on) { $('readerFrame').src = 'about:blank'; if (isPdf()) layoutPdf(); return }
  const r = await ask(bke.pdfReader())
  if (!r || !pdf.flow) return
  if (bke.readerFrame) await bke.readerFrame($('readerFrame'), r.html)
  else $('readerFrame').src = r.url
}
async function view(on) {
  cancelColor()
  if (doc && on !== viewing()) fitFrame(on)
  if (!doc || on === viewing()) return
  if (on && !$('svgEdit').hidden) await svgDone()
  if (isPdf() && on && pdf.grid) { pdf.wasGrid = true; await setGrid(false) }
  await setMode(on ? 'preview' : 'edit')
  device(false)
  $('toast').classList.remove('show')
  document.body.classList.toggle('viewing', on)
  $('pdfReadMode').hidden = !(on && isPdf())
  if (!on) await setReadFlow(false)
  else {
    pdf.flow = false
    for (const [b, yes] of [['readOrig', true], ['readFlow', false]]) { $(b).classList.toggle('on', yes); $(b).setAttribute('aria-pressed', yes) }
  }
  await bke.fullscreen(on)
  if (!on && isPdf() && pdf.wasGrid) { pdf.wasGrid = false; await setGrid(true) }
  if (on && !isPdf()) $('frame').focus()
  if (isPdf() && !pdf.grid) setTimeout(layoutPdf, 250)
}
$('view').onclick = () => view(true)
$('back').onclick = () => view(false)
const pickDevice = phone => { device(phone); if (isPdf()) { if (!pdf.flow) { layoutPdf(); $('pdf').scrollTop = 0 } } else $('frame').focus() }
$('pc').onclick = () => pickDevice(false)
$('phone').onclick = () => pickDevice(true)
$('readOrig').onclick = () => setReadFlow(false)
$('readFlow').onclick = () => setReadFlow(true)

const undo = async () => { if (isPdf()) { await finishTyping(); pdfRun('undo') } else agent({ cmd: 'undo' }) }
const redo = async () => { if (isPdf()) { await finishTyping(); pdfRun('redo') } else agent({ cmd: 'redo' }) }
$('undo').onclick = undo; $('redo').onclick = redo

function key(k, shift) {
  if (k === 's') save()
  else if (k === 'o') open()
  else if (k === 'w' && doc) closeTab(doc.tab)
  else if (k === 'tab' && doc) inTurn(() => { const l = doc.tabs, i = l.findIndex(t => t.id === doc.tab); return goTab(l[(i + (shift ? l.length - 1 : 1)) % l.length].id) })
  else if (k === 'f5' || k === 'f11') view(!viewing())
  else if (k === 'escape') view(false)
  else if (!doc || mode !== 'edit') return
  else if (k === 'z' && !shift) undo()
  else if (k === 'y' || k === 'z') redo()
  else if (k === 'b') $('bold').click()
  else if (k === 'i') $('italic').click()
  else if (k === 'u') $('underline').click()
}
window.addEventListener('keydown', e => {
  if (!$('updating').hidden) return e.preventDefault()
  const k = e.key.toLowerCase(), typing = e.target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)
  if (k === 'escape' && pal) return cancelColor()
  if (e.ctrlKey && ['s', 'o', 'w', 'tab'].includes(k)) { e.preventDefault(); key(k, e.shiftKey) }
  else if (e.ctrlKey && k === 'g' && isPdf() && mode === 'edit' && !typing) { e.preventDefault(); setGrid(!pdf.grid) }
  else if (e.ctrlKey && k === 'a' && isPdf() && pdf.grid && mode === 'edit' && !typing) { e.preventDefault(); pdf.gridSel = new Set(pdf.pages.map((_, i) => i)); paintGridSel() }
  else if (e.ctrlKey && ['z', 'y'].includes(k) && !typing) { e.preventDefault(); key(k, e.shiftKey) }
  else if (e.ctrlKey && ['b', 'i'].includes(k) && sel?.id != null) { e.preventDefault(); key(k) }
  else if (k === 'f5' || k === 'f11') { e.preventDefault(); key(k) }
  else if (k === 'escape') {
    if (viewing()) view(false)
    else if (pdf.placing) setPlacing(false)
    else if (pdf.typing) finishTyping()
    else if (isPdf() && pdf.grid) { if (pdf.gridSel.size) { pdf.gridSel.clear(); paintGridSel() } else setGrid(false) }
    else if (isPdf()) pickPdf(null)
  }
  else if ((k === 'delete' || k === 'backspace') && !typing && isPdf() && pdf.grid && pdf.gridSel.size) { e.preventDefault(); deleteSelectedPages() }
  else if (k === 'delete' && !typing && isPdf() && sel) removePdf()
})
window.addEventListener('paste', async e => {
  const f = [...e.clipboardData.files].find(x => x.type.startsWith('image/'))
  if (f) { e.preventDefault(); useImage({ mime: f.type, data: await f.arrayBuffer() }) }
})
window.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drop') })
window.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop') })
window.addEventListener('drop', e => {
  e.preventDefault()
  document.body.classList.remove('drop')
  ;[...e.dataTransfer.files].map((f, k) => bke.pathOf(f, k)).forEach(f => open(f))
})

// ---- PDF ----
const PT = 96 / 72
const scale = i => {
  const p = pdf.pages[i]
  if (pdf.grid && !viewing()) return Math.max(0.2, Math.min(0.85, (235 * pdf.gridZoom) / Math.max(p.w, p.h)))
  if (!viewing()) return PT * pdf.zoom
  const w = $('pdf').clientWidth - (document.body.classList.contains('phone') ? 12 : 40), h = $('pdf').clientHeight - 36
  if (document.body.classList.contains('phone')) return w / p.w // như mở trên điện thoại: vừa bề ngang
  // Trang ngang hiện trọn một màn hình, trang dọc hiện đủ rộng để đọc
  return p.w > p.h ? Math.min(w / p.w, h / p.h) : Math.min(w, 1000) / p.w
}
const watcher = new IntersectionObserver(list => {
  for (const x of list) {
    x.target.near = x.isIntersecting
    if (x.isIntersecting) draw(+x.target.dataset.i)
  }
}, { root: $('pdf'), rootMargin: '600px' })

function makePageEl(i) {
  const d = document.createElement('div')
  d.className = 'page'; d.dataset.i = i
  d.append(Object.assign(new Image(), { alt: 'Trang ' + (i + 1) }),
    el('div', { className: 'pfoot' }, el('span', { className: 'pchk', textContent: '✓', title: 'Chọn hoặc bỏ chọn trang này' }), el('span', { className: 'pnum', textContent: 'Trang ' + (i + 1) })))
  d.addEventListener('pointerdown', e => pageDown(e, +d.dataset.i))
  d.addEventListener('dblclick', e => { if (pdf.grid && !e.target.closest('.pchk')) setGrid(false, +d.dataset.i) })
  return d
}
function openPdf(info) {
  Object.assign(pdf, { pages: info.pages, views: new Map(), sel: null, typing: null, rev: info.rev })
  setPlacing(false)
  $('pdf').classList.remove('preview')
  watcher.disconnect()
  $('pdf').replaceChildren(...info.pages.map((_, i) => makePageEl(i)))
  const fit = ($('pdf').clientWidth - 60) / (Math.max(...info.pages.map(p => p.w)) * PT)
  pdf.zoom = Math.max(0.4, Math.min(1.4, Math.floor(fit * 10) / 10))
  $('pdf').scrollTop = 0
  layoutPdf()
  for (const d of $('pdf').children) watcher.observe(d)
}
const pageEl = i => $('pdf').children[i]
function paintGridSel() {
  for (let i = 0; i < $('pdf').children.length; i++) pageEl(i).classList.toggle('picked', pdf.grid && pdf.gridSel.has(i))
  tools()
}
function layoutPdf() {
  const grid = pdf.grid && !viewing()
  $('pdf').classList.toggle('grid', grid)
  if (grid) {
    $('pdf').style.setProperty('--card-w', Math.round(210 * pdf.gridZoom) + 'px')
    $('pdf').style.setProperty('--card-h', Math.round(235 * pdf.gridZoom) + 'px')
  }
  for (const [i, p] of pdf.pages.entries()) {
    const d = pageEl(i), im = d.querySelector('img'), k = scale(i)
    d.dataset.i = i
    im.alt = d.querySelector('.pnum').textContent = 'Trang ' + (i + 1)
    d.classList.toggle('picked', grid && pdf.gridSel.has(i))
    if (grid) {
      im.style.aspectRatio = `${p.w} / ${p.h}`
      im.style.width = Math.round(p.w * k) + 'px'
    } else {
      im.style.aspectRatio = ''; im.style.width = ''
      d.style.width = p.w * k + 'px'; d.style.height = p.h * k + 'px'
    }
    d.done = null
    if (d.near) draw(i)
  }
  tools()
}
async function draw(i) {
  const d = pageEl(i)
  if (!d) return
  const gridOnly = pdf.grid && !viewing(), k = scale(i), want = pdf.rev + '@' + (gridOnly ? 'g' : 'e') + k.toFixed(3)
  if (d.done === want) return pdf.views.get(i)
  d.done = want
  const v = await ask(bke.pdfPage(i, k * devicePixelRatio, gridOnly))
  if (!v || d.done !== want || !d.isConnected) return
  const im = d.querySelector('img'), old = im.src
  im.src = URL.createObjectURL(new Blob([v.png], { type: 'image/png' }))
  im.decode().catch(() => {}).then(() => { if (old) URL.revokeObjectURL(old) })
  d.querySelectorAll('.hit').forEach(x => x.remove())
  if (gridOnly) { d.querySelectorAll('.mark').forEach(x => x.remove()); return v }
  pdf.views.set(i, v)
  const hit = (o, kind) => {
    const h = document.createElement('div')
    h.className = 'hit ' + (kind === 'image' ? 'img' : '')
    h.dataset.n = o.n
    h.style.cssText = `left:${o.box[0] * k - 2}px;top:${o.box[1] * k - 2}px;width:${(o.box[2] - o.box[0]) * k + 4}px;height:${(o.box[3] - o.box[1]) * k + 4}px`
    h.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); if (kind === 'image') return grabImage(e, i, o, h); if (!ai.open || mode !== 'edit' || e.button) return typeAt(i, o, e); const more = e.ctrlKey || ai.multi; pickDown(e, u => { if (more) return togglePick(i, o); clearPicks(); typeAt(i, o, u) }) })
    d.append(h)
    return h
  }
  const area = o => (o.box[2] - o.box[0]) * (o.box[3] - o.box[1])
  for (const o of [...v.images].sort((a, b) => area(b) - area(a))) {
    const h = hit(o, 'image')
    if (pdf.sel?.kind === 'image' && pdf.sel.i === i && pdf.sel.o.n === o.n) markImage(h)
  }
  for (const o of v.texts) hit(o, 'text')
  markPage(i)
  return v
}
function markImage(h) {
  h.classList.add('on')
  h.append(Object.assign(document.createElement('div'), { className: 'grip' }))
}
function pickPdf(s) {
  closePalette()
  document.querySelectorAll('.hit.on').forEach(h => { h.classList.remove('on'); h.querySelector('.grip')?.remove() })
  pdf.sel = s; pdf.part = ''
  const o = s?.o
  sel = !s ? null : s.kind === 'image' ? { id: o.n, kind: 'image' }
    : { id: o.n, kind: 'text', font: o.family, size: o.size / 0.75, bold: o.bold, italic: o.italic, color: o.color, align: o.align }
  tools(); aiScope()
}

// Đồng bộ lại danh sách trang khi xoay, xóa, chèn, đổi chỗ hoặc hoàn tác
async function syncPages(pages, rev) {
  pdf.rev = rev; ai.picks = []; pdf.views.clear()
  if (pages) {
    const oldLen = pdf.pages.length
    pdf.pages = pages
    while ($('pdf').children.length < pages.length) {
      const d = makePageEl($('pdf').children.length)
      $('pdf').append(d); watcher.observe(d)
    }
    while ($('pdf').children.length > pages.length) {
      const last = $('pdf').lastElementChild
      watcher.unobserve(last); last.remove()
    }
    for (const x of [...pdf.gridSel]) if (x >= pages.length) pdf.gridSel.delete(x)
    if (pdf.gridLast >= pages.length) pdf.gridLast = pages.length - 1
    if (pages.length !== oldLen && check.list.length) { check.list = []; showCount(); if (check.open) drawIssues() }
  }
  layoutPdf()
  await Promise.all([...$('pdf').children].map((d, i) => (d.near ? draw(i) : null)))
}

// Chạy một lệnh rồi vẽ lại; trả về kết quả của lệnh
async function pdfRun(name, ...a) {
  const r = await ask(bke.pdfOp(name, ...a))
  if (!r || r.empty) return r
  if (name === 'undo' || name === 'redo') pickPdf(null)
  if (r.pages) await syncPages(r.pages, r.rev)
  else await redraw(r.rev)
  return r
}
async function redraw(rev) {
  pdf.rev = rev; ai.picks = [] // trang đã đổi nên số thứ tự các đoạn không còn đúng
  pdf.views.clear()
  await Promise.all([...$('pdf').children].map((d, i) => (d.near ? draw(i) : null)))
}
function setPlacing(on) { pdf.placing = on; $('pdf').classList.toggle('placing', on); tools() }

function visiblePageIndex() {
  const v = $('pdf').getBoundingClientRect(), mid = v.top + v.height / 2
  return Math.max(0, [...$('pdf').children].findIndex(d => d.getBoundingClientRect().bottom > mid))
}
async function setGrid(on, focusIdx) {
  if (!isPdf()) return
  await finishTyping(); pickPdf(null); setPlacing(false)
  if (on === pdf.grid) { if (focusIdx !== undefined) pageEl(focusIdx)?.scrollIntoView({ block: 'start' }); return }
  const target = focusIdx ?? (on ? visiblePageIndex() : ([...pdf.gridSel].sort((a, b) => a - b)[0] ?? 0))
  if (on && !pdf.gridSel.size && pdf.pages.length) { pdf.gridSel = new Set([target]); pdf.gridLast = target }
  pdf.grid = on
  layoutPdf()
  pageEl(Math.min(target, pdf.pages.length - 1))?.scrollIntoView({ block: on ? 'center' : 'start' })
}
$('gridBtn').onclick = () => setGrid(!pdf.grid)
$('pageAll').onclick = () => {
  if (pdf.gridSel.size === pdf.pages.length) pdf.gridSel.clear()
  else pdf.gridSel = new Set(pdf.pages.map((_, i) => i))
  paintGridSel()
}
async function rotateSelectedPages(deg) {
  const list = [...pdf.gridSel].sort((a, b) => a - b)
  if (list.length) await pdfRun('rotatePages', list, deg)
}
$('pageRotL').onclick = () => rotateSelectedPages(-90)
$('pageRotR').onclick = () => rotateSelectedPages(90)
async function deleteSelectedPages() {
  const list = [...pdf.gridSel].sort((a, b) => a - b)
  if (!list.length) return
  if (list.length >= pdf.pages.length) return toast('Không thể xóa hết tất cả các trang.')
  const next = Math.max(0, Math.min(list[0], pdf.pages.length - list.length - 1))
  pdf.gridSel = new Set([next]); pdf.gridLast = next
  const r = await pdfRun('deletePages', list)
  if (r) toast(`Đã xóa ${list.length} trang. Bấm Hoàn tác (Ctrl + Z) để lấy lại nếu cần.`)
}
$('pageDelete').onclick = deleteSelectedPages
$('pageExtract').onclick = async () => {
  const list = [...pdf.gridSel].sort((a, b) => a - b)
  if (!list.length) return
  toast('Đang trích trang...')
  const r = await ask(bke.pdfExtract(list))
  if (r) toast(`Đã trích ${r.count} trang ra "${r.name}".`, r.file && { label: 'Mở xem', run: () => bke.openOutside(r.file) })
  else if (r === null) $('toast').classList.remove('show')
}
$('pageInsert').onclick = async () => {
  const sorted = [...pdf.gridSel].sort((a, b) => a - b)
  const at = sorted.length === 1 ? sorted[0] + 1 : sorted.length > 1 ? sorted.at(-1) + 1 : pdf.pages.length
  const r = await ask(bke.pdfInsert(at))
  if (!r) return
  pdf.gridSel = new Set(Array.from({ length: r.added }, (_, k) => r.at + k))
  pdf.gridLast = r.at
  await syncPages(r.pages, r.rev)
  pageEl(r.at)?.scrollIntoView({ block: 'nearest' })
  toast(`Đã chèn thêm ${r.added} trang.`)
}

function gridDown(e, i) {
  if (e.button !== 0) return
  e.preventDefault()
  const onChk = !!e.target.closest('.pchk')
  if (e.shiftKey && pdf.gridLast >= 0) {
    const lo = Math.min(pdf.gridLast, i), hi = Math.max(pdf.gridLast, i)
    const next = e.ctrlKey || e.metaKey ? new Set(pdf.gridSel) : new Set()
    for (let k = lo; k <= hi; k++) next.add(k)
    pdf.gridSel = next; paintGridSel()
    return
  }
  if (onChk || e.ctrlKey || e.metaKey) {
    if (pdf.gridSel.has(i)) pdf.gridSel.delete(i); else pdf.gridSel.add(i)
    pdf.gridLast = i; paintGridSel()
    return
  }
  const wasIn = pdf.gridSel.has(i), x0 = e.clientX, y0 = e.clientY
  if (!wasIn) { pdf.gridSel = new Set([i]); pdf.gridLast = i; paintGridSel() }
  let moved = false, targetIdx = -1, after = false
  const clearDrop = () => document.querySelectorAll('#pdf.grid .drop-before,#pdf.grid .drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'))
  const move = m => {
    if (!moved && Math.hypot(m.clientX - x0, m.clientY - y0) < 8) return
    if (!moved) {
      moved = true
      for (const k of pdf.gridSel) pageEl(k)?.classList.add('dragging')
    }
    clearDrop()
    const card = document.elementFromPoint(m.clientX, m.clientY)?.closest('#pdf.grid .page')
    if (!card) { targetIdx = -1; return }
    targetIdx = +card.dataset.i
    const rect = card.getBoundingClientRect()
    after = m.clientX > rect.left + rect.width / 2
    card.classList.add(after ? 'drop-after' : 'drop-before')
  }
  const stop = async () => {
    window.removeEventListener('pointermove', move)
    for (const t of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(t, stop)
    clearDrop()
    document.querySelectorAll('#pdf.grid .dragging').forEach(x => x.classList.remove('dragging'))
    if (!moved) {
      if (wasIn && pdf.gridSel.size > 1) { pdf.gridSel = new Set([i]); pdf.gridLast = i; paintGridSel() }
      return
    }
    if (targetIdx < 0) return
    const moving = [...pdf.gridSel].sort((a, b) => a - b), moveSet = new Set(moving)
    const slot = targetIdx + (after ? 1 : 0), rest = []
    let insertAt = 0
    for (let k = 0; k < pdf.pages.length; k++) {
      if (k === slot) insertAt = rest.length
      if (!moveSet.has(k)) rest.push(k)
    }
    if (slot >= pdf.pages.length) insertAt = rest.length
    const order = [...rest.slice(0, insertAt), ...moving, ...rest.slice(insertAt)]
    if (order.every((v, idx) => v === idx)) return
    pdf.gridSel = new Set(moving.map((_, idx) => insertAt + idx)); pdf.gridLast = insertAt
    const r = await pdfRun('reorderPages', order)
    if (r && !r.empty) toast(moving.length > 1 ? `Đã dời ${moving.length} trang.` : 'Đã đổi thứ tự trang.')
  }
  window.addEventListener('pointermove', move)
  for (const t of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(t, stop)
}

const point = (e, i) => { const r = pageEl(i).getBoundingClientRect(); return [(e.clientX - r.left) / scale(i), (e.clientY - r.top) / scale(i)] }
async function pageDown(e, i) {
  if (mode !== 'edit') return
  if (pdf.grid) return gridDown(e, i)
  if (ai.open && !pdf.placing && !e.button && !e.target.closest('.mover')) pickDown(e, e.target.closest('.typing') || ai.multi ? null : () => { clearPicks(); aiScope() })
  if (e.target.closest('.typing,.mover') || (ai.open && ai.multi)) return
  const at = point(e, i), placing = pdf.placing
  await finishTyping()
  pickPdf(null)
  if (!placing) return
  setPlacing(false)
  const r = await pdfRun('addText', i, at[0], at[1], 'Gõ chữ vào đây')
  if (r) { const o = findNear(i, r.near); if (o) { await typeAt(i, o); getSelection().selectAllChildren(pdf.typing.el) } }
}
const findNear = (i, p) => p && pdf.views.get(i)?.texts.map(o => [Math.hypot(o.box[0] - p[0], o.box[1] - p[1]), o]).sort((a, b) => a[0] - b[0])[0]?.[1]

async function typeAt(i, o, e) {
  if (mode !== 'edit') return
  const at = e && [e.clientX, e.clientY]
  if (pdf.typing) {
    const p = [o.box[0], o.box[1]]
    await finishTyping()
    o = findNear(i, p) || o
  }
  if (o.old) toast('Đoạn này dùng font tiếng Việt kiểu cũ nên chữ có thể hiện sai. Hãy xóa và gõ lại cả đoạn.')
  const k = scale(i), el = document.createElement('div'), light = parseInt(o.color.slice(1, 3), 16) * 0.3 + parseInt(o.color.slice(3, 5), 16) * 0.59 + parseInt(o.color.slice(5), 16) * 0.11 > 150
  el.className = 'typing'; el.contentEditable = 'plaintext-only'; el.spellcheck = false
  el.textContent = o.text
  const lead = (o.multi ? o.leading : o.size * 1.35) * k, top = o.multi ? o.box[1] * k : ((o.box[1] + o.box[3]) / 2) * k - lead / 2
  el.style.cssText = `left:${o.box[0] * k - 2}px;top:${top}px;font:${o.italic ? 'italic ' : ''}${o.bold ? 700 : 400} ${o.size * k}px/${lead}px "${o.family}","Segoe UI",sans-serif;color:${o.color};background:${light ? '#31403e' : '#fff'};text-align:${o.align};` +
    (o.multi ? `width:${(o.box[2] - o.box[0]) * k + 8}px` : `max-width:${(pdf.pages[i].w - o.box[0] - 8) * k}px;min-width:${(o.box[2] - o.box[0]) * k + 4}px`)
  const mover = document.createElement('div')
  mover.className = 'mover'; mover.title = 'Kéo để dời khung chữ'
  mover.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>'
  pageEl(i).append(el, mover)
  mover.style.left = el.offsetLeft - 2 + 'px'
  mover.style.top = (el.offsetTop >= 30 ? el.offsetTop - 30 : el.offsetTop + el.offsetHeight + 2) + 'px'
  mover.addEventListener('pointerdown', ev => grabText(ev, mover))
  pdf.typing = { el, mover, i, o, text: o.text }
  pickPdf({ kind: 'text', i, o })
  el.addEventListener('input', () => bke.typing(true))
  el.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); finishTyping().then(() => pickPdf(null)) } })
  el.focus({ preventScroll: true })
  const r = at && document.caretRangeFromPoint(...at), s = getSelection()
  if (r && el.contains(r.startContainer)) { s.removeAllRanges(); s.addRange(r) } else { s.selectAllChildren(el); s.collapseToEnd() }
}
function tell(r) {
  if (!r) return
  if (r.overflow) toast('Chữ dài hơn chỗ trống nên có thể đè lên phần khác. Hãy bớt chữ hoặc giảm cỡ chữ.')
  else if (r.missing?.length) toast(`Máy không có font "${r.missing[0]}" nên đã dùng font gần giống.`)
}
const dropTyping = t => { t?.el.remove(); t?.mover.remove() }
function grabText(e, mover) {
  e.preventDefault(); e.stopPropagation()
  const { el, i, o, text } = pdf.typing, k = scale(i), x0 = e.clientX, y0 = e.clientY, p = pdf.pages[i]
  let dx = 0, dy = 0
  mover.setPointerCapture(e.pointerId)
  mover.onpointermove = m => {
    // Không cho kéo ra ngoài trang
    const keep = (v, lo, hi) => Math.max(Math.min(lo, hi), Math.min(Math.max(lo, hi), v))
    dx = keep((m.clientX - x0) / k, -o.box[0], p.w - o.box[2]); dy = keep((m.clientY - y0) / k, -o.box[1], p.h - o.box[3])
    el.style.transform = mover.style.transform = `translate(${dx * k}px,${dy * k}px)`
  }
  mover.onpointerup = mover.onpointercancel = async () => {
    mover.onpointermove = mover.onpointerup = mover.onpointercancel = null
    if (Math.hypot(dx, dy) * k < 2) return
    const now = el.innerText.replace(/\n$/, ''), t = pdf.typing
    pdf.typing = null
    const r = now === text ? await pdfRun('moveText', i, o.n, dx, dy, pdf.rev) : await pdfRun('editText', i, o.n, { text: now, dx, dy, rev: pdf.rev })
    dropTyping(t)
    tell(r)
    const n = r && findNear(i, r.near)
    if (n) await typeAt(i, n); else pickPdf(null)
  }
}
let finishing = null
function finishTyping() {
  if (finishing) return finishing
  if (!pdf.typing) return Promise.resolve()
  const t = pdf.typing, { el, i, o, text } = t, now = el.innerText.replace(/\n$/, '')
  pdf.typing = null
  finishing = (async () => {
    if (now === text) bke.typing(false)
    else {
      const r = await pdfRun('editText', i, o.n, { text: now, rev: pdf.rev })
      tell(r)
      const n = r && findNear(i, r.near)
      pickPdf(n ? { kind: 'text', i, o: n } : null)
    }
    dropTyping(t)
  })().finally(() => { finishing = null })
  return finishing
}
async function pdfStyle(s) {
  if (pdf.sel?.kind !== 'text') return
  const { i } = pdf.sel, t = pdf.typing, el = t?.el, text = el ? el.innerText.replace(/\n$/, '') : pdf.sel.o.text, st = {}
  if (s['font-size']) st.size = parseFloat(s['font-size']) * 0.75
  if (s['font-family']) st.family = s['font-family']
  if (s['font-weight']) st.bold = +s['font-weight'] >= 600
  if (s['font-style']) st.italic = s['font-style'] === 'italic'
  if (s.color) st.color = s.color
  pdf.typing = null
  const r = await pdfRun('editText', i, pdf.sel.o.n, { text, style: st, align: s['text-align'], rev: pdf.rev })
  dropTyping(t)
  tell(r)
  const o = r && findNear(i, r.near)
  pickPdf(o ? { kind: 'text', i, o: s['text-align'] ? { ...o, align: s['text-align'] } : o } : null)
}
async function removePdf() {
  const s = pdf.sel
  if (!s) return
  dropTyping(pdf.typing); pdf.typing = null
  if (s.kind === 'image') await pdfRun('removeImage', s.i, s.o.n, pdf.rev)
  else await pdfRun('editText', s.i, s.o.n, { text: '', rev: pdf.rev })
  pickPdf(null)
}
const imageAt = (i, box) => pdf.views.get(i)?.images.map(o => [o.box.reduce((a, v, k) => a + Math.abs(v - box[k]), 0), o]).sort((a, b) => a[0] - b[0])[0]?.[1]
function selectImage(i, box) {
  const o = box && imageAt(i, box)
  if (!o) return pickPdf(null)
  pickPdf({ kind: 'image', i, o })
  const h = pageEl(i).querySelector(`.hit.img[data-n="${o.n}"]`)
  if (h && !h.classList.contains('on')) markImage(h)
}
async function grabImage(e, i, o, h) {
  if (mode !== 'edit') return
  const grip = e.target.classList.contains('grip'), x0 = e.clientX, y0 = e.clientY, k = scale(i)
  h.setPointerCapture(e.pointerId)
  const typing = !!pdf.typing
  let box = null
  if (!typing) selectImage(i, o.box)
  h.onpointermove = m => {
    const dx = (m.clientX - x0) / k, dy = (m.clientY - y0) / k
    if (!box && Math.hypot(dx, dy) * k < 4) return
    const b = o.box, w = b[2] - b[0], t = b[3] - b[1]
    if (grip) { const nw = Math.max(12, w + dx); box = [b[0], b[1], b[0] + nw, b[1] + (nw * t) / w] } else box = [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy]
    Object.assign(h.style, { left: box[0] * k - 2 + 'px', top: box[1] * k - 2 + 'px', width: (box[2] - box[0]) * k + 4 + 'px', height: (box[3] - box[1]) * k + 4 + 'px' })
  }
  h.onpointerup = h.onpointercancel = async () => {
    h.onpointermove = h.onpointerup = h.onpointercancel = null
    if (typing) { await finishTyping(); selectImage(i, o.box); return }
    if (box && (await pdfRun('placeImage', i, o.n, box, pdf.rev))) selectImage(i, box)
  }
}
async function pdfImage(img) {
  await finishTyping()
  if (pdf.sel?.kind === 'image') {
    const { i, o } = pdf.sel
    if (await pdfRun('replaceImage', i, o.n, img.data, pdf.rev)) selectImage(i, o.box)
    return
  }
  // Đặt vào giữa phần trang đang nhìn thấy
  const v = $('pdf').getBoundingClientRect(), mid = v.top + v.height / 2
  const i = Math.max(0, [...$('pdf').children].findIndex(d => d.getBoundingClientRect().bottom > mid)), r = pageEl(i).getBoundingClientRect()
  const y = (mid - r.top) / scale(i) - 80, x = pdf.pages[i].w * 0.3
  const done = await pdfRun('addImage', i, x, y, img.data)
  if (done) selectImage(i, done.box)
}
const zoomTo = async z => {
  await finishTyping()
  if (pdf.grid) pdf.gridZoom = Math.max(0.6, Math.min(1.8, Math.round(z * 10) / 10))
  else pdf.zoom = Math.max(0.3, Math.min(3, Math.round(z * 10) / 10))
  layoutPdf()
}
$('zoomIn').onclick = () => zoomTo((pdf.grid ? pdf.gridZoom : pdf.zoom) + 0.1)
$('zoomOut').onclick = () => zoomTo((pdf.grid ? pdf.gridZoom : pdf.zoom) - 0.1)
$('pdf').addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); zoomTo((pdf.grid ? pdf.gridZoom : pdf.zoom) + (e.deltaY < 0 ? 0.1 : -0.1)) } }, { passive: false })

// ---- Khám lỗi ----
const check = { open: false, list: [], skip: new Set(), auto: true, run: 0, done: null, hidden: false }
const NAMES = {
  hinh: ['Chữ đè lên hình', 'Dời chữ ra khỏi hình'], chu: ['Chữ đè lên chữ khác', 'Dời ra chỗ trống'], dong: ['Các dòng chữ đè lên nhau', 'Giãn khoảng cách dòng'],
  khung: ['Chữ tràn ra ngoài khung', 'Cho chữ nằm gọn trong khung'], cat: ['Chữ bị khung cắt mất', 'Nới khung cho đủ chữ'], trang: ['Chữ tràn ra ngoài trang', 'Cho chữ nằm gọn trong trang'],
  ngoai: ['Chữ nằm ngoài mép giấy', 'Đưa chữ vào trong trang'], hinhmat: ['Hình không hiện được'], mahoa: ['Chữ tiếng Việt bị hỏng mã', 'Khôi phục dấu tiếng Việt'], mat: ['Chữ đã mất dấu'],
  tachdau: ['Dấu tiếng Việt bị tách khỏi chữ', 'Ghép dấu lại'], tachchu: ['Chữ cái trong từ bị tách rời', 'Ghép lại thành từ'], gian: ['Chữ cách xa nhau', 'Đưa về khoảng cách thường'],
  dinh: ['Chữ dính sát vào nhau', 'Đưa về khoảng cách thường'], lech: ['Chữ to nhỏ không đều', 'Làm đều cỡ và font chữ'],
  cu: ['Font tiếng Việt kiểu cũ', 'Chuyển sang font hiện nay'], thieudau: ['Font thiếu dấu tiếng Việt', 'Đổi sang font đủ dấu'], khongfont: ['Máy không có font này', 'Đổi sang font có sẵn'],
  mo: ['Chữ gần như trùng màu nền', 'Đổi màu chữ cho dễ đọc'], mang: ['Cần có mạng mới hiện đúng', 'Gom mọi thứ vào trong file'], bangma: ['Dễ lỗi dấu khi mở bằng Chrome', 'Khai báo chữ tiếng Việt'], roi: ['Font không nằm trong file PDF'],
}
function explain(i) {
  const n = i.count > 1 ? `${i.count} chỗ. ` : ''
  switch (i.type) {
    case 'chu': return i.over ? `Đang đè lên: "${i.over}"` : ''
    case 'hinhmat': return 'File hình đã bị dời, đổi tên hoặc không tải được. Bấm vào đây rồi bấm "Thay hình".'
    case 'mat': return n + 'Dấu đã mất hẳn trong file nên không tự khôi phục được. Hãy bấm vào và gõ lại.'
    case 'cu': return n + (i.name ? `Đang dùng font "${i.name}". ` : '') + 'Máy không có font này sẽ thấy chữ lạ.'
    case 'thieudau': return n + `Font "${i.name}" không đủ chữ có dấu, nên nét chữ bị lẫn lộn.`
    case 'khongfont': return n + `Trang cần font "${i.name}" nhưng máy này không có, nên đang hiện bằng font khác.`
    case 'lech': return n + 'Trong cùng một câu có chữ khác cỡ hoặc khác font.'
    case 'mahoa': return n + 'Chữ bị đọc sai bảng mã.'
    case 'mang': return `Trang lấy ${i.count} thứ từ Internet như font, trang trí hoặc hình. Mất mạng là lệch bố cục.`
    case 'bangma': return 'File chưa ghi rõ dùng chữ tiếng Việt (UTF-8).'
    case 'roi': return `${i.names.slice(0, 4).join(', ')}. Máy khác mở ra có thể thấy font khác.`
    default: return n
  }
}

// Giữ nguyên bề rộng trang khi mở bảng bên phải: thu nhỏ cả trang thay vì làm nó hẹp lại
function fitFrame(view = viewing()) {
  const f = $('frame'), main = f.parentElement, on = (check.open || ai.open) && !view && doc?.kind === 'html'
  if (!on) { f.style.cssText = ''; return }
  const k = main.clientWidth / $('stage').clientWidth
  f.style.cssText = `width:${100 / k}%;height:${100 / k}%;transform:scale(${k});transform-origin:0 0`
}
window.addEventListener('resize', () => fitFrame())

function resetCheck() {
  check.run++
  Object.assign(check, { list: [], skip: new Set(), auto: true, done: null, hidden: false, zoom: 0 })
  showCount(); togglePanel(false)
}
function togglePanel(on) {
  if (on) toggleAi(false)
  check.open = on
  $('panel').hidden = !on
  $('check').classList.toggle('on', on); $('check').setAttribute('aria-expanded', on)
  fitFrame(); showMarks()
  fitPdf(on)
}
// Thu trang PDF vừa phần còn lại khi mở bảng bên phải, đóng bảng thì trả về cỡ cũ
function fitPdf(on) {
  if (!isPdf() || !pdf.pages.length || pdf.grid) return
  if (on) {
    const fit = Math.floor((($('pdf').clientWidth - 40) / (Math.max(...pdf.pages.map(p => p.w)) * PT)) * 10) / 10
    check.zoom = pdf.zoom
    if (fit < pdf.zoom) zoomTo(fit)
  } else if (check.zoom) { zoomTo(check.zoom); check.zoom = 0 }
}
const openIssues = () => check.list.filter(i => !check.skip.has(i.key))
function showCount() { const n = openIssues().length; $('checkCount').hidden = !n; $('checkCount').textContent = n; showMarks() }
// Tô vàng những chỗ có lỗi trong lúc bảng đang mở
function showMarks() {
  if (isPdf()) [...$('pdf').children].forEach((_, i) => markPage(i))
  else if (doc) bke.agent({ cmd: 'marks', on: check.open, skip: [...check.skip] })
}
function markPage(i) {
  const d = pageEl(i), k = scale(i)
  if (!d) return
  d.querySelectorAll('.mark').forEach(x => x.remove())
  if (pdf.grid) return
  const on = (list, cls) => (list || []).filter(x => x.page === i).map(x => [x.box, cls])
  const auditBoxes = ai.open && ai.mode === 'soi' && ai.audit?.marks ? ai.audit.marks.filter(x => !ai.auditSkip.has(x.key) && x.page === i).map(x => [x.box, '']) : []
  for (const [b, cls] of [...(check.open ? openIssues().filter(x => x.page === i).flatMap(x => x.boxes || []).map(b => [b, '']) : []), ...auditBoxes, ...on(ai.result?.marks, ' fresh'), ...on(ai.picks, ' pick')]) {
    const m = el('div', { className: 'mark' + cls })
    m.style.cssText = `left:${b[0] * k - 3}px;top:${b[1] * k - 2}px;width:${(b[2] - b[0]) * k + 6}px;height:${(b[3] - b[1]) * k + 4}px`
    d.append(m)
  }
}

async function findIssues() {
  const run = ++check.run, list = []
  if (isPdf()) {
    for (let i = 0; ; i++) {
      const r = await bke.pdfCheck(i)
      if (check.run !== run) return null
      if (!r || r.error) break
      if (r.done) { if (r.fonts.length) list.push({ key: 'roi', type: 'roi', names: r.fonts }); break }
      list.push(...r.list)
    }
    check.hidden = false
  } else {
    const r = await bke.agent({ cmd: 'scan' })
    if (check.run !== run || !r || r.error) return null
    if (r.facts.charset) list.push({ key: 'bangma', type: 'bangma', fix: true })
    if (r.facts.web.length) list.push({ key: 'mang', type: 'mang', count: r.facts.web.length, fix: true })
    list.push(...r.list)
    check.hidden = r.hidden
  }
  check.list = list
  showCount()
  return list
}
// Khám ngầm một lần khi mở file để hiện số lỗi trên nút
async function autoCheck() {
  check.auto = false
  const d = doc
  await new Promise(r => setTimeout(r, isPdf() ? 600 : 1200))
  if (doc === d && !check.open && mode === 'edit' && !sel && !pdf.typing && (!isPdf() || pdf.pages.length <= 30)) await findIssues()
}
async function runCheck() {
  if (isPdf()) await finishTyping()
  check.done = null
  $('panelSum').textContent = 'Đang khám...'
  $('fixAll').hidden = true
  if (await findIssues()) drawIssues()
}
$('check').onclick = async () => { if (check.open) return togglePanel(false); cancelColor(); togglePanel(true); $('issues').replaceChildren(); await runCheck() }
$('panelClose').onclick = () => togglePanel(false)
$('rescan').onclick = runCheck

function drawIssues() {
  const list = openIssues()
  $('panelSum').textContent = (list.length ? `Tìm thấy ${list.length} chỗ cần xem. Bấm vào từng mục để tới đúng chỗ.` : check.done ? 'Không còn lỗi nào khác.' : 'Không tìm thấy lỗi nào.') + (check.hidden ? ' App chỉ khám phần đang hiện. Hãy mở các thẻ khác rồi bấm "Khám lại".' : '')
  const cards = list.map(i => {
    const [name, act] = NAMES[i.type], more = explain(i)
    const btn = (label, fn, cls = '') => el('button', { textContent: label, className: cls, onclick: e => { e.stopPropagation(); fn(e.target) } })
    const c = el('div', { className: 'issue', tabIndex: 0 }, el('h3', { textContent: name + (i.page !== undefined ? ` (trang ${i.page + 1})` : '') }),
      more && el('p', { textContent: more }), i.after && i.after !== i.text && el('p', { className: 'quote', textContent: `Sẽ thành: "${i.after}"` }), i.text && el('p', { className: 'quote', textContent: `"${i.text.length > 70 ? i.text.slice(0, 67) + '...' : i.text}"` }),
      el('div', { className: 'acts' }, i.fix && btn(act, b => fix(i, b), 'main'), btn('Bỏ qua', () => { check.skip.add(i.key); showCount(); drawIssues() })))
    c.dataset.key = i.key
    c.onclick = () => goIssue(i, c)
    c.onkeydown = e => { if (e.key === 'Enter' && e.target === c) goIssue(i, c) }
    return c
  })
  if (check.done) cards.unshift(check.done)
  $('issues').replaceChildren(...cards)
  const n = list.filter(i => i.fix).length
  $('fixAll').hidden = !n
  $('fixAll').textContent = `Sửa toàn bộ (${n})`
}
async function goIssue(i, card) {
  document.querySelectorAll('.issue.on').forEach(x => x.classList.remove('on')); card?.classList.add('on')
  if (isPdf()) { if (i.page !== undefined) await showPdf(i.page, i.box) } else if (!/^(mang|bangma)$/.test(i.type)) await agent({ cmd: 'goto', key: i.key })
}
async function showPdf(i, box) {
  if (pdf.grid) await setGrid(false, i)
  await finishTyping(); pickPdf(null)
  const d = pageEl(i), k = scale(i)
  if (!d) return
  $('pdf').scrollTop = d.offsetTop + (box ? box[1] * k : 0) - $('pdf').clientHeight / 2
  await draw(i)
  if (!box) return
  const mark = el('div', { className: 'hit on' })
  mark.style.cssText = `left:${box[0] * k - 4}px;top:${box[1] * k - 4}px;width:${(box[2] - box[0]) * k + 8}px;height:${(box[3] - box[1]) * k + 8}px;pointer-events:none`
  d.append(mark); setTimeout(() => mark.remove(), 2500)
}

const undoSteps = n => (isPdf() ? pdfRun('undo', n) : agent({ cmd: 'undoMany', n }))
const settle = () => new Promise(r => setTimeout(r, 900)) // trang HTML nạp lại sau khi đổi phần đầu file

// Sửa hết một lượt, gom thành một lần giữ hoặc trả lại
$('fixAll').onclick = async () => {
  const skip = [...check.skip], has = t => openIssues().some(i => i.type === t && i.fix), all = [$('fixAll'), $('rescan')]
  all.forEach(b => { b.disabled = true })
  $('fixAll').textContent = 'Đang sửa...'
  $('panelSum').textContent = 'Đang sửa toàn bộ, xin chờ một chút...'
  let steps = 0, fixed = 0, extra = ''
  try {
    await new Promise(r => setTimeout(r, 30)) // cho chữ "Đang sửa" kịp hiện
    if (isPdf()) { const r = await pdfRun('fixAll', skip); if (r) ({ steps, fixed } = r) } else {
      const charset = has('bangma'), web = has('mang'), r = await agent({ cmd: 'fixAll', skip })
      if (r) ({ steps, fixed } = r)
      if (charset && (await agent({ cmd: 'charset' }))) { steps++; fixed++; await settle() }
      if (web) {
        $('panelSum').textContent = 'Đang tải và gom những thứ cần mạng vào file...'
        const b = await ask(bke.bundle())
        if (b) { steps++; fixed++; if (b.failed.length) extra = ` Còn ${b.failed.length} thứ không tải được nên vẫn cần mạng.`; await settle() }
      }
    }
  } finally { all.forEach(b => { b.disabled = false }) }
  if (await findIssues()) {
    const left = openIssues().length
    check.done = steps ? doneCard(`Đã sửa ${fixed} chỗ`, `${left ? `Còn ${left} chỗ bạn cần tự xem.` : 'Không còn lỗi nào.'}${extra} Hãy lướt lại tài liệu trước khi lưu.`, steps) : null
    if (!steps) toast('Chưa tự sửa được chỗ nào. Hãy bấm vào từng mục để tự chỉnh.')
    drawIssues(); $('issues').scrollTop = 0
  }
}
function doneCard(title, text, steps, slow) {
  const finish = async back => {
    check.done = null
    if (back) await undoSteps(steps)
    if (back || slow) await settle()
    await runCheck()
  }
  return el('div', { className: 'issue done' }, el('h3', { textContent: title }), el('p', { textContent: text }),
    el('div', { className: 'acts' }, el('button', { className: 'main', textContent: 'Giữ lại', onclick: () => finish(false) }), el('button', { textContent: 'Trả lại như cũ', onclick: () => finish(true) })))
}

// Sửa xong cho người dùng xem kết quả rồi chọn giữ lại hoặc trả lại như cũ
async function fix(i, button) {
  button.disabled = true
  const name = NAMES[i.type][0]
  let steps = 1, extra = ''
  if (isPdf()) {
    const r = await pdfRun('fixIssue', i)
    if (!r) return drawIssues()
    if (!r.steps) return cannot()
    steps = r.steps; tell(r); await showPdf(i.page, i.box && r.near ? [...r.near, r.near[0] + i.box[2] - i.box[0], r.near[1] + i.box[3] - i.box[1]] : i.box)
  } else if (i.type === 'mang') {
    toast('Đang tải về và gom vào file, có thể mất một lúc...')
    const r = await ask(bke.bundle())
    if (!r) return drawIssues()
    $('toast').classList.remove('show')
    extra = r.failed.length ? `Còn ${r.failed.length} thứ không tải được nên vẫn cần mạng.` : 'Giờ file mở được khi không có mạng.'
  } else if (i.type === 'bangma') { if (!(await agent({ cmd: 'charset' }))) return drawIssues() } else {
    const r = await agent({ cmd: 'fix', key: i.key })
    if (!r) return drawIssues()
    if (!r.ok) return r.gone ? runCheck() : cannot()
    await agent({ cmd: 'goto', key: i.key })
  }
  function cannot() {
    toast(isPdf() ? 'Chưa tìm được chỗ trống phù hợp. Hãy bấm vào chữ và kéo ô xanh để tự dời.' : 'Chưa tự sửa được chỗ này. Hãy kéo ô xanh để dời, hoặc đổi cỡ chữ.')
    i.fix = false; drawIssues()
  }
  check.list = check.list.filter(x => x !== i); showCount()
  check.done = doneCard('Đã sửa: ' + name.toLowerCase(), extra || 'Xem lại trên trang. Bạn có ưng không?', steps, /^(mang|bangma)$/.test(i.type))
  drawIssues()
  $('issues').scrollTop = 0
}

// ---- Trợ lý AI ----
const ai = { open: false, agreed: null, found: null, lack: '', busy: false, result: null, scope: null, n: 0, picks: [], multi: false, mode: 'sua', audit: null, auditSkip: new Set() }
const AI_NAME = { chatgpt: 'ChatGPT', claude: 'Claude' }
const AUDIT_LABEL = { so_sai: 'Sơ sài', nhay_buoc: 'Nhảy bước', mau_thuan: 'Mâu thuẫn', mo_ho: 'Mơ hồ' }
function drawAi() {
  const part = ai.busy ? 'aiBusy' : !ai.agreed ? 'aiStart' : ai.result ? 'aiDone' : 'aiWork'
  for (const p of ['aiStart', 'aiWork', 'aiBusy', 'aiDone']) $(p).hidden = p !== part
  $('aiFoot').hidden = !ai.agreed || ai.busy
  $('aiUsing').textContent = ai.agreed ? 'Đang dùng ' + AI_NAME[ai.agreed] : ''
  $('aiRecheck').hidden = !ai.lack
  for (const b of document.querySelectorAll('[data-noi]')) { const k = b.dataset.noi, has = !ai.found || ai.found[k]; b.disabled = !ai.found; b.hidden = !!ai.lack; b.classList.toggle('main', !!has); b.textContent = has ? 'Dùng ' + AI_NAME[k] : `Cài và dùng ${AI_NAME[k]}` }
  for (const b of document.querySelectorAll('[data-ai-mode]')) { const on = b.dataset.aiMode === ai.mode; b.classList.toggle('on', on); b.setAttribute('aria-selected', on) }
  const soiBtn = document.querySelector('[data-ai-mode="soi"]')
  if (soiBtn) { const left = activeAuditItems().length; soiBtn.textContent = left ? `Soi nội dung (${left})` : 'Soi nội dung' }
  $('aiEditBox').hidden = ai.mode !== 'sua'
  $('aiAuditBox').hidden = ai.mode !== 'soi'
  $('aiWider').hidden = isPdf() || ai.picks.length > 0
  $('aiNone').hidden = !ai.picks.length
  $('aiMulti').classList.toggle('on', ai.multi); $('aiMulti').setAttribute('aria-pressed', ai.multi)
  $('aiStepNote').hidden = !isPdf()
  const s = ai.scope
  $('aiTarget').replaceChildren(s ? (s.count > 1 ? `Đang chọn ${s.count} phần: ` : s.part ? 'Chỉ sửa cụm chữ: ' : s.all ? 'Đang chọn ' : 'Đang sửa: ') : ai.multi ? 'Bấm từng đoạn trên trang để thêm hoặc bớt.' : 'Bấm vào một đoạn trên trang, hoặc kéo chuột qua nhiều đoạn để bôi chọn.', ...(s ? [el('b', { textContent: s.all ? 'cả tài liệu' : `"${s.label}"` })] : []))
  $('aiWider').disabled = $('aiSend').disabled = $('aiAuditPick').disabled = !s
  for (const b of document.querySelectorAll('[data-ai]')) b.disabled = isPdf() && b.dataset.ai === 'buoc'
}
function activeAuditItems() { return (ai.audit?.items || []).filter(x => !ai.auditSkip.has(x.key)) }
function showAuditMarks(go) {
  if (!doc) return
  if (isPdf()) { markAll(); return }
  const ids = ai.open && ai.mode === 'soi' ? activeAuditItems().map(x => x.id) : []
  bke.agent({ cmd: 'audit', ids, go })
}
function setAiMode(m) {
  if (ai.mode === m) return
  ai.mode = m
  drawAi(); drawAudit(); showAuditMarks()
}
for (const b of document.querySelectorAll('[data-ai-mode]')) b.onclick = () => setAiMode(b.dataset.aiMode)
function drawAudit() {
  const sum = $('aiAuditSum'), box = $('aiAuditList'), soiBtn = document.querySelector('[data-ai-mode="soi"]')
  if (soiBtn) { const left = activeAuditItems().length; soiBtn.textContent = left ? `Soi nội dung (${left})` : 'Soi nội dung' }
  if (!ai.audit) { sum.hidden = true; box.replaceChildren(); return }
  const list = activeAuditItems()
  sum.hidden = false
  sum.textContent = (list.length ? `${ai.audit.summary || `Tìm thấy ${list.length} chỗ nên xem lại.`}` : 'Nội dung rõ ràng, không còn điểm nào cần xem.') + (ai.audit.cut ? ' (Tài liệu rất dài nên AI mới soi phần đầu.)' : '')
  box.replaceChildren(...list.map(it => {
    const goHere = async () => {
      box.querySelectorAll('.issue.on').forEach(x => x.classList.remove('on'))
      c.classList.add('on')
      if (isPdf()) await showPdf(it.page, it.box)
      else await agent({ cmd: 'audit', ids: activeAuditItems().map(x => x.id), go: it.id })
    }
    const useAi = async e => {
      e.stopPropagation()
      setAiMode('sua')
      if (isPdf()) {
        await showPdf(it.page, it.box)
        const v = pdf.views.get(it.page), o = v?.texts[it.n] || findNear(it.page, [it.box[0], it.box[1]])
        if (o) pickPdf({ kind: 'text', i: it.page, o })
      } else {
        await agent({ cmd: 'audit', ids: [], go: it.id })
      }
      $('aiNote').value = it.suggest
      drawHints()
      $('aiNote').focus()
      $('aiNote').setSelectionRange($('aiNote').value.length, $('aiNote').value.length)
    }
    const goRelated = async e => {
      e.stopPropagation()
      if (isPdf() && it.relatedPage !== undefined) await showPdf(it.relatedPage, it.relatedBox)
      else if (it.related != null) await agent({ cmd: 'audit', ids: activeAuditItems().map(x => x.id), go: it.related })
    }
    const skip = e => { e.stopPropagation(); ai.auditSkip.add(it.key); drawAudit(); showAuditMarks() }
    const c = el('div', { className: 'issue', tabIndex: 0 },
      el('h3', {}, el('span', { className: 'audit-tag ' + it.type, textContent: AUDIT_LABEL[it.type] || it.type }), it.page !== undefined ? `Trang ${it.page + 1}` : 'Cần xem lại'),
      el('p', { className: 'quote', textContent: `"${it.quote.length > 90 ? it.quote.slice(0, 87) + '...' : it.quote}"` }),
      el('p', { textContent: it.reason }),
      el('div', { className: 'acts' },
        el('button', { className: 'main', textContent: 'Nhờ AI xử lý', onclick: useAi }),
        it.type === 'mau_thuan' && (it.related != null || it.relatedPage !== undefined) && el('button', { textContent: 'Xem chỗ đối chiếu', onclick: goRelated }),
        el('button', { textContent: 'Bỏ qua', onclick: skip })))
    c.onclick = goHere
    c.onkeydown = e => { if (e.key === 'Enter' && e.target === c) goHere() }
    return c
  }))
}
async function runAudit(onlyPicked) {
  if (isPdf()) await finishTyping()
  const d = doc.file
  let payload = {}
  if (onlyPicked) {
    if (isPdf()) {
      const at = ai.picks.length ? ai.picks.map(({ page, n }) => ({ page, n })) : pdf.sel?.kind === 'text' ? [{ page: pdf.sel.i, n: pdf.sel.o.n }] : []
      if (!at.length) return toast('Hãy bấm vào đoạn chữ muốn soi trước.')
      payload = { at }
    } else {
      const ids = ai.picks.length ? ai.picks : sel?.id != null ? [sel.id] : []
      if (!ids.length) return toast('Hãy bấm vào đoạn chữ muốn soi trước.')
      payload = { ids }
    }
  }
  const r = await aiRun('AI đang đọc và soi nội dung...', () => bke.aiAudit(payload))
  if (!r || doc.file !== d) return
  ai.audit = r; ai.auditSkip = new Set()
  drawAudit(); showAuditMarks()
}
$('aiAuditAll').onclick = () => runAudit(false)
$('aiAuditPick').onclick = () => runAudit(true)
async function aiScope() {
  if (!ai.open) return
  const n = ++ai.n, short = (t, m = 90) => (t.length > m ? t.slice(0, m - 3).trimEnd() + '...' : t), join = l => (l.length > 1 ? short(l.slice(0, 3).map(t => short(t, 32)).join('", "') + (l.length > 3 ? '", ...' : ''), 130) : short(l[0]))
  if (isPdf()) {
    const o = pdf.sel?.kind === 'text' && pdf.sel.o, list = ai.picks.length ? ai.picks.map(p => p.text) : o && o.text.trim() ? [o.text] : [], part = ai.picks.length ? '' : pdf.part
    ai.scope = list.length ? { count: list.length, part, label: part ? short(part) : join(list) } : null
    return drawAi()
  }
  const ok = sel?.id != null && (sel.kind === 'text' || sel.kind === 'box'), part = ai.picks.length ? '' : sel?.part || ''
  const s = ai.picks.length || ok ? await bke.aiScope(ai.picks.length ? ai.picks : [sel.id]) : null
  if (n !== ai.n) return
  ai.scope = s?.length ? { count: s.length, part, all: ai.picks.length && ai.all, label: part ? short(part) : join(s.map(x => x.label)) } : null
  drawAi()
}
async function toggleAi(on) {
  if (on === ai.open) return
  if (on && check.open) togglePanel(false)
  if (!on && ai.busy) bke.aiStop()
  if (!on && ai.result) closeResult()
  ai.open = on
  $('aiPanel').hidden = !on
  $('ai').classList.toggle('on', on); $('ai').setAttribute('aria-expanded', on)
  fitFrame(); fitPdf(on)
  if (!on) { ai.multi = false; clearPicks(); showAuditMarks() }
  if (!isPdf() && doc) bke.agent({ cmd: 'aiPick', on, multi: false })
  if (!on) return
  $('aiStartNote').textContent = ''
  ai.found = null; drawAi(); drawAudit(); showAuditMarks() // khóa nút tới khi tìm xong AI trên máy
  await aiLook(); aiScope()
}
function resetAi() { ai.result = null; ai.scope = null; ai.picks = []; ai.multi = false; ai.mode = 'sua'; ai.audit = null; ai.auditSkip = new Set(); $('aiNote').value = ''; drawHints(); drawAudit(); toggleAi(false) }
$('ai').onclick = () => { cancelColor(); toggleAi(!ai.open) }
$('aiClose').onclick = () => toggleAi(false)
async function aiLook() {
  const s = await ask(bke.aiState())
  if (!s) { ai.found ||= {}; return drawAi() }
  Object.assign(ai, s)
  if (ai.lack) $('aiStartNote').textContent = ai.lack
  else if ($('aiStartNote').textContent.includes('cầu nối')) $('aiStartNote').textContent = 'Đã có cầu nối. Chọn AI bạn muốn dùng.'
  drawAi()
}
// Cài xong chương trình của AI rồi quay lại app thì tự nhận ra
window.addEventListener('focus', () => { if (ai.open && !ai.agreed && !ai.busy) aiLook() })
$('aiRecheck').onclick = aiLook

// Chạy một việc có màn hình chờ; trả về null nếu bị dừng hoặc lỗi
async function aiRun(text, p) {
  const t0 = Date.now(), tick = () => { const s = Math.round((Date.now() - t0) / 1000); $('aiBusyText').textContent = text + (s > 2 ? ` ${s} giây` : '') }
  $('toast').classList.remove('show')
  ai.busy = true; tick(); drawAi()
  const timer = setInterval(tick, 1000)
  let r
  try { r = await p() } finally { clearInterval(timer); ai.busy = false }
  if (r?.error) toast(r.error)
  else if (r?.stop) {
    if (r.stop !== 'dung') toast(r.text)
    if (/^(dang-nhap|chua-cai|chua-cau-noi|goi)$/.test(r.stop)) { ai.agreed = null; $('aiStartNote').textContent = r.text; aiLook() }
  }
  drawAi()
  return !r || r.error || r.stop ? null : r
}
for (const b of document.querySelectorAll('[data-noi]')) b.onclick = async () => {
  const k = b.dataset.noi
  $('aiStartNote').textContent = ''
  if (!ai.found[k]) {
    const [tool, from] = k === 'claude' ? ['Claude Code', 'Anthropic'] : ['Codex', 'OpenAI']
    if (!(await aiRun(`Đang tải và cài ${tool} từ ${from}. Chỉ làm một lần, có thể mất vài phút.`, () => bke.aiInstall(k)))) { $('aiStartNote').replaceChildren(`Nếu vẫn chưa được, `, el('button', { textContent: `mở trang tải ${tool}`, onclick: () => ask(bke.openAiPage(k)) })); return }
    ai.found[k] = true
  }
  if (!(await aiRun(`Đang kết nối. Nếu trình duyệt mở trang đăng nhập ${AI_NAME[k]}, hãy đăng nhập ở đó.`, () => bke.aiConnect(k)))) return
  ai.agreed = k; drawAi(); aiScope()
}
$('aiForget').onclick = async () => {
  if (ai.result) closeResult()
  await ask(bke.aiForget())
  $('aiStartNote').textContent = 'Đã ngắt. App không gửi gì tới AI nữa. Tài khoản của bạn trên máy vẫn giữ nguyên.'
  ai.agreed = null
  drawAi()
}
$('aiStop').onclick = () => bke.aiStop()
$('aiWider').onclick = () => agent({ cmd: 'parent' })

// ---- Chọn nhiều phần ----
function clearPicks() {
  const had = ai.picks.length
  ai.picks = []; ai.all = false
  if (isPdf()) { if (had) markAll() } else if (had && doc) bke.agent({ cmd: 'aiPick', on: ai.open, multi: ai.multi, clear: true })
}
const markAll = () => [...$('pdf').children].forEach((_, i) => markPage(i))
$('aiMulti').onclick = async () => {
  ai.multi = !ai.multi
  if (!isPdf()) await agent({ cmd: 'aiPick', on: true, multi: ai.multi })
  else if (ai.multi) { const s = pdf.sel; await finishTyping(); if (s?.kind === 'text' && !ai.picks.length) setPicks(pdf.sel?.kind === 'text' ? [asPick(pdf.sel.i, pdf.sel.o)] : []) }
  drawAi()
}
$('aiNone').onclick = () => { clearPicks(); aiScope() }
$('aiAll').onclick = async () => {
  if (!isPdf()) return agent({ cmd: 'aiAll' })
  // Trang đang chiếm giữa màn hình
  await finishTyping()
  const v = $('pdf').getBoundingClientRect(), mid = v.top + v.height / 2, i = Math.max(0, [...$('pdf').children].findIndex(d => d.getBoundingClientRect().bottom > mid)), page = await draw(i)
  setPicks([...(ai.multi ? ai.picks.filter(p => p.page !== i) : []), ...page.texts.filter(usable).map(o => asPick(i, o))])
}
const usable = o => o.text.trim() && !o.old
const asPick = (page, o) => ({ page, n: o.n, text: o.text, box: o.box })
const samePick = (a, b) => a.page === b.page && a.n === b.n
function setPicks(list) {
  ai.picks = list.sort((a, b) => a.page - b.page || a.n - b.n)
  if (list.length) pickPdf(null)
  markAll(); aiScope()
}
// PDF: nhấn chuột khi bảng AI đang mở. Kéo thì bôi chọn các đoạn, chỉ bấm thì như thường
function pickDown(e, click) {
  const box = $('pdf'), add = e.ctrlKey || ai.multi, home = pdf.typing?.el.contains(e.target) ? pdf.typing.el : null, at = [e.clientX + box.scrollLeft, e.clientY + box.scrollTop]
  const s = pdf.sel
  let on = false, base = [], x = e.clientX, y = e.clientY, timer = 0, area
  const paint = () => {
    const r = [Math.min(at[0] - box.scrollLeft, x), Math.min(at[1] - box.scrollTop, y), Math.max(at[0] - box.scrollLeft, x), Math.max(at[1] - box.scrollTop, y)]
    area.style.cssText = `left:${r[0]}px;top:${r[1]}px;width:${r[2] - r[0]}px;height:${r[3] - r[1]}px`
    const hit = [...base]
    for (const [i, v] of pdf.views) {
      const d = pageEl(i).getBoundingClientRect(), k = scale(i)
      if (d.bottom < r[1] || d.top > r[3]) continue
      for (const o of v.texts) if (usable(o) && d.left + o.box[0] * k < r[2] && d.left + o.box[2] * k > r[0] && d.top + o.box[1] * k < r[3] && d.top + o.box[3] * k > r[1]) { const p = asPick(i, o); if (!hit.some(q => samePick(p, q))) hit.push(p) }
    }
    if (hit.length === ai.picks.length && hit.every((p, k) => samePick(p, ai.picks[k]))) return
    ai.picks = hit; markAll()
  }
  const move = async m => {
    x = m.clientX; y = m.clientY
    if (!on) {
      // Bôi trong đoạn đang gõ là bôi vài chữ; ra khỏi đoạn đó mới thành chọn nhiều đoạn
      const r = home?.getBoundingClientRect()
      if (Math.hypot(x + box.scrollLeft - at[0], y + box.scrollTop - at[1]) < 6 || (r && x > r.left - 4 && x < r.right + 4 && y > r.top - 4 && y < r.bottom + 4)) return
      on = true
      base = add ? (ai.picks.length ? ai.picks : s?.kind === 'text' ? [asPick(s.i, s.o)] : []) : []
      ai.picks = []
      await finishTyping(); pickPdf(null)
      area = el('div', { className: 'area' }); document.body.append(area)
      timer = setInterval(() => { const v = box.getBoundingClientRect(), d = y < v.top + 30 ? -22 : y > v.bottom - 30 ? 22 : 0; if (d) { box.scrollTop += d; paint() } }, 30)
    }
    getSelection().removeAllRanges()
    if (area) paint()
  }
  const stop = u => {
    window.removeEventListener('pointermove', move)
    for (const t of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(t, stop)
    clearInterval(timer)
    if (!on) { if (u.type === 'pointerup') click?.(u) } else { area?.remove(); setPicks([...ai.picks]) }
  }
  window.addEventListener('pointermove', move)
  for (const t of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(t, stop)
}
function togglePick(i, o) {
  const p = asPick(i, o), s = pdf.sel, list = ai.picks.length ? ai.picks : s?.kind === 'text' ? [asPick(s.i, s.o)] : []
  if (usable(o)) setPicks(list.some(q => samePick(p, q)) ? list.filter(q => !samePick(p, q)) : [...list, p])
}
// Nhớ cụm chữ đang bôi trong đoạn PDF, kể cả khi bấm sang khung yêu cầu
document.addEventListener('selectionchange', () => {
  const s = getSelection(), t = pdf.typing
  if (!ai.open || !t || !t.el.contains(s.anchorNode) || !t.el.contains(s.focusNode)) return
  const part = s.toString().trim()
  if (part !== (pdf.part || '')) { pdf.part = part === t.el.innerText.trim() ? '' : part; aiScope() }
})
async function aiWrite(o) {
  const d = doc.file, r = await aiRun('AI đang viết...', () => bke.aiWrite(o))
  if (!r || doc.file !== d) return false
  ai.result = { ...r, ask: o }
  $('aiSummary').textContent = r.summary + (r.todo ? ` Còn ${r.todo} chỗ tô vàng cần bạn điền thông tin.` : '') + (r.cut ? ' Tài liệu rất dài nên AI chỉ đọc phần quanh chỗ này.' : '') + (r.kept ? ` Có ${r.kept} đoạn không đủ chỗ hoặc dùng font cũ nên giữ nguyên.` : '')
  ai.multi = false; ai.picks = []; ai.all = false
  $('aiMore').value = ''
  if (isPdf()) { pickPdf(null); await redraw(r.rev); if (r.missing?.length) toast(`Máy không có font "${r.missing[0]}" nên đã dùng font gần giống.`) }
  if (!ai.open) { closeResult(); return true }
  drawAi()
  if (isPdf()) { const m = r.marks.reduce((a, b) => (b.page < a.page || (b.page === a.page && b.box[1] < a.box[1]) ? b : a)); await showPdf(m.page, m.box) } else { await agent({ cmd: 'aiPick', on: true, multi: false, clear: true }); await agent({ cmd: 'news', ids: r.touched }) }
  return true
}
// Chỗ đang chọn, kèm chữ vừa gõ dở
async function aiAsk(o) {
  const part = ai.scope?.part || undefined
  if (!isPdf()) return aiWrite({ ids: ai.picks.length ? ai.picks : [sel?.id], part, ...o })
  await finishTyping()
  const at = ai.picks.length ? ai.picks.map(({ page, n }) => ({ page, n })) : pdf.sel?.kind === 'text' ? [{ page: pdf.sel.i, n: pdf.sel.o.n }] : []
  return at.length > 0 && aiWrite({ at, part, ...o })
}
// Gợi ý chỉ điền sẵn câu vào khung; người dùng viết thêm rồi mới gửi
const HINTS = { ky: 'Viết kỹ hơn, giải thích rõ và thêm ví dụ.', buoc: 'Thêm những bước còn thiếu để người mới làm theo được.', gon: 'Viết gọn lại, giữ đủ ý chính.', de: 'Viết dễ hiểu hơn, bỏ từ chuyên môn.' }
const hintIn = () => Object.keys(HINTS).find(k => $('aiNote').value.startsWith(HINTS[k]))
function drawHints() { const on = hintIn(); for (const b of document.querySelectorAll('[data-ai]')) { b.classList.toggle('on', b.dataset.ai === on); b.setAttribute('aria-pressed', b.dataset.ai === on) } }
for (const b of document.querySelectorAll('[data-ai]')) b.onclick = () => {
  // Đổi gợi ý hay bỏ gợi ý đều giữ lại phần người dùng tự viết
  const k = b.dataset.ai, old = hintIn(), box = $('aiNote'), own = (old ? box.value.slice(HINTS[old].length) : box.value).trim()
  box.value = old === k ? own : HINTS[k] + ' ' + own
  drawHints(); box.focus(); box.setSelectionRange(box.value.length, box.value.length)
}
$('aiNote').oninput = drawHints
$('aiSend').onclick = async () => {
  const want = $('aiNote').value.trim()
  if (!want) return $('aiNote').focus()
  const k = hintIn()
  if (await aiAsk(k ? { task: k, more: want.slice(HINTS[k].length).trim() } : { task: 'khac', want })) { $('aiNote').value = ''; drawHints() }
}
// Enter là gửi luôn, Shift + Enter để xuống dòng
for (const [box, button] of [['aiNote', 'aiSend'], ['aiMore', 'aiAgain']]) $(box).onkeydown = e => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
  e.preventDefault()
  if (e.repeat) return
  if ($(button).disabled) toast('Hãy bấm vào đoạn chữ muốn sửa trên trang trước.'); else $(button).click()
}
// Giữ kết quả: bỏ tô màu, chọn lại chỗ vừa làm. Người dùng sửa tiếp trên trang cũng tính là giữ
function closeResult(scope) {
  ai.result = null
  drawAi()
  if (isPdf()) return markAll()
  return agent({ cmd: 'news', ids: [], pick: scope?.length === 1 ? scope[0] : undefined })
}
async function aiUndo() {
  ai.busy = true // lần hoàn tác này không phải do người dùng tự sửa
  try {
    const r = await ask(bke.aiBack())
    if (r?.ok && isPdf()) { pickPdf(null); await redraw(r.rev) }
    if (r?.changed) toast('Trang đã được sửa thêm nên không tự trả lại được. Hãy dùng nút Hoàn tác.')
    return !!r?.ok
  } finally { ai.busy = false }
}
$('aiKeep').onclick = () => closeResult(ai.result.scope)
$('aiBack').onclick = async () => { const at = ai.result.scope; await aiUndo(); closeResult(at) }
$('aiAgain').onclick = async () => {
  const old = ai.result, note = $('aiMore').value
  if (!(await aiUndo())) return closeResult(old.scope)
  await closeResult()
  if (await aiWrite({ ...old.ask, scope: old.scope, before: { tom_tat: old.summary, viec: old.items }, note })) return
  // Không viết lại được thì đưa bản vừa rồi trở về
  if (!doc.redo) return
  if (isPdf()) for (let k = 0; k < old.steps; k++) await pdfRun('redo'); else await agent({ cmd: 'redo' })
  toast('Chưa viết lại được nên vẫn giữ bản vừa rồi. Không ưng thì bấm Hoàn tác.')
}

// ---- Bản mới ----
let wantNow = false, installing = false // wantNow: người dùng đã bấm kiểm tra, có bản mới là cài luôn
function showUpdate(u) {
  if (wantNow && u.state === 'idle') { wantNow = false; toast('Chưa tải được bản mới. Hãy xem lại kết nối mạng rồi thử lại.') }
  const loading = wantNow && u.state === 'loading', closing = u.state === 'installing'
  $('update').hidden = u.state !== 'ready' || wantNow
  $('update').textContent = 'Có bản mới, bấm để cập nhật'
  $('update').title = `Cài bản ${u.version}. App sẽ tự mở lại.`
  $('updating').hidden = !loading && !closing
  $('updatingName').textContent = loading ? 'Đang tải bản mới' : 'Đang cập nhật'
  $('updatingTo').textContent = `Lên bản ${u.version}` + (loading && u.percent ? `, đã tải ${u.percent}%` : '')
  $('updatingBar').classList.toggle('real', loading && u.percent > 0)
  $('updatingBar').style.width = loading && u.percent ? u.percent + '%' : ''
  $('updatingHint').textContent = loading ? 'Tải xong app sẽ tự cập nhật rồi mở lại. Bạn không cần bấm gì.' : 'App sẽ đóng trong giây lát rồi tự mở lại. Bạn không cần bấm gì.'
  $('updateLater').hidden = !loading
  if (wantNow && u.state === 'ready') { wantNow = false; installUpdate(u) }
}
let lastUpdate = null
bke.onUpdate(u => { lastUpdate = u; showUpdate(u) })
async function installUpdate(u) {
  if (installing) return
  installing = true
  try {
    cancelColor()
    if (isPdf()) await finishTyping()
    else if (doc) await agent({ cmd: 'commit' })
    await ask(bke.installUpdate())
  } finally { installing = false; if (u?.state === 'ready') $('update').hidden = false }
}
$('update').onclick = () => installUpdate()
$('checkUpdate').onclick = async () => {
  wantNow = true
  toast('Đang kiểm tra...')
  const r = await ask(bke.checkUpdate())
  if (!r?.found) { wantNow = false; if (r) toast(r.text); return }
  $('toast').classList.remove('show')
  if (wantNow && lastUpdate) showUpdate(lastUpdate)
}
$('updateLater').onclick = () => { wantNow = false; showUpdate(lastUpdate); toast('App tải tiếp ở phía sau. Tải xong sẽ có nút vàng để bạn cập nhật lúc nào tiện.') }

// ---- Khởi động ----
const first = await bke.ready()
$('version').firstElementChild.textContent = 'Phiên bản ' + first.version
lastUpdate = first.update
showUpdate(first.update)
if (first.updated) toast(`Đã cập nhật xong. Bạn đang dùng bản ${first.version}.`)
$('font').replaceChildren(...first.fonts.map(f => Object.assign(new Option(f, f), { style: `font-family:"${f}"` })))
$('font').value = ''
tools()
for (const f of first.files) open(f)
