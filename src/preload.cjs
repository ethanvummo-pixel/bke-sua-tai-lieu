const { contextBridge, ipcRenderer, webUtils } = require('electron')

if (process.isMainFrame) {
  const call = name => (...a) => ipcRenderer.invoke(name, ...a)
  contextBridge.exposeInMainWorld('bke', {
    ready: call('ready'), tabGo: call('tab:go'), tabClose: call('tab:close'), leaveAsk: call('leave:ask'), leaveDone: call('leave:done'), agent: call('agent'), open: call('open'), save: call('save'), saveAs: call('saveAs'), restore: call('restore'),
    exportAs: call('export'), openOutside: call('openOutside'), pickImage: call('pickImage'), fullscreen: call('fullscreen'),
    pdfPage: call('pdf:page'), pdfOp: call('pdf:op'), pdfInsert: call('pdf:insert'), pdfExtract: call('pdf:extract'), pdfReader: call('pdf:reader'), typing: call('typing'),
    checkUpdate: call('update:check'), installUpdate: call('update:install'),
    onUpdate: fn => ipcRenderer.on('update', (_e, s) => fn(s)),
    pdfCheck: call('pdf:check'), bundle: call('html:bundle'),
    aiState: call('ai:state'), aiConnect: call('ai:connect'), aiInstall: call('ai:install'), aiForget: call('ai:forget'), aiStop: call('ai:stop'), aiScope: call('ai:scope'), aiWrite: call('ai:write'), aiAudit: call('ai:audit'), aiBack: call('ai:back'), openAiPage: call('openAiPage'),
    pathOf: f => webUtils.getPathForFile(f),
    onState: fn => ipcRenderer.on('state', (_e, s) => fn(s)),
    onOpenFile: fn => ipcRenderer.on('openFile', (_e, f) => fn(f)), onLeave: fn => ipcRenderer.on('leave', () => fn()),
    onEvent: fn => ipcRenderer.on('agent:event', (_e, s) => fn(s)),
  })
} else if (location.protocol === 'bke-doc:' && !location.pathname.startsWith('/__doc_dt__') && window.parent === window.top) {
  startAgent()
}

// Phần chạy bên trong trang HTML đang sửa, tách biệt với code của trang
function startAgent() {
  const ID = 'data-bke-id'
  const send = e => ipcRenderer.send('agent:event', e)
  const note = text => send({ type: 'note', text })
  const call = async (...a) => { const r = await ipcRenderer.invoke(...a); if (r?.error) throw new Error(r.error); return r }
  let mode = 'edit', sel = null, hover = null, edit = null, drag = null, move = null, queue = Promise.resolve()
  // Mọi việc chạy lần lượt để thao tác nhanh không chồng lên nhau
  const then = fn => { queue = queue.then(fn).catch(e => note(e.message)); return queue }

  const idOf = el => {
    const id = el?.getAttribute?.(ID)
    return id && document.querySelectorAll(`[${ID}="${id}"]`).length === 1 ? id : null
  }
  const byId = id => document.querySelector(`[${ID}="${id}"]`)
  const liveText = el => {
    let t = ''
    const rec = n => {
      if (n.nodeType === 3) t += n.data
      else if (n.nodeType === 1 && !/^(script|style|template|noscript)$/i.test(n.nodeName)) n.childNodes.forEach(rec)
    }
    rec(el)
    return t
  }
  const hasText = el => [...el.childNodes].some(n => n.nodeType === 3 && n.data.trim())
  const isPage = el => el === document.body || el === document.documentElement

  // ---- Khung chọn, vẽ trong lớp riêng để không lẫn vào trang ----
  const host = document.createElement('div'), root = host.attachShadow({ mode: 'closed' })
  const css = (el, o) => { for (const k in o) el.style.setProperty(k, o[k], 'important') }
  css(host, { all: 'initial', position: 'fixed', left: '0', top: '0', width: '0', height: '0', 'z-index': '2147483647', display: 'block' })
  const mk = o => {
    const d = document.createElement('div')
    css(d, { position: 'fixed', display: 'none', 'box-sizing': 'border-box', 'pointer-events': 'none', ...o })
    if (/rgba\(255,212/.test(o.background)) root.prepend(d); else root.append(d)
    return d
  }
  const hoverBox = mk({ border: '1px dashed #1b7fd1' }), selBox = mk({ border: '2px solid #1b7fd1' })
  const grip = mk({ width: '14px', height: '14px', background: '#1b7fd1', border: '2px solid #fff', cursor: 'nwse-resize', 'pointer-events': 'auto' })
  const mover = mk({ width: '28px', height: '28px', background: '#1b7fd1', cursor: 'move', 'pointer-events': 'auto', 'border-radius': '5px 5px 0 0', 'touch-action': 'none', padding: '4px' })
  mover.title = 'Kéo để dời khung'
  {
    const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path')
    s.setAttribute('viewBox', '0 0 24 24')
    css(s, { display: 'block', width: '20px', height: '20px', fill: 'none', stroke: '#fff', 'stroke-width': '2' })
    p.setAttribute('d', 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3')
    s.append(p); mover.append(s)
  }
  // Tay kéo ở mép trái, phải để co dãn khung chữ hoặc cột
  const sides = ['trai', 'phai'].map(side => { const d = mk({ width: '12px', height: '34px', background: '#1b7fd1', border: '2px solid #fff', 'border-radius': '6px', cursor: 'ew-resize', 'pointer-events': 'auto', 'touch-action': 'none' }); d.title = 'Kéo để co dãn'; return { side, d } })
  const tap = mk({ height: '36px', padding: '0 14px', background: '#20302e', color: '#fff', font: '600 15px/36px "Segoe UI",sans-serif', cursor: 'pointer', 'pointer-events': 'auto', 'border-radius': '6px', 'white-space': 'nowrap' })
  // Phần tử bấm được (nút, thẻ, liên kết) chứa chỗ đang chọn
  function clicker(el) {
    const own = el?.closest('button,a[href],summary,[role=button],[role=tab],[onclick],input[type=checkbox],input[type=radio],label')
    if (own) return own
    let n = null
    for (let x = el; x && !isPage(x) && getComputedStyle(x).cursor === 'pointer'; x = x.parentElement) n = x
    return n
  }
  const tapName = n => {
    if (n.matches('a[href]') && /^https?:/i.test(n.href)) return 'Mở liên kết'
    return /tab/i.test([n.id, n.getAttribute('role'), n.getAttribute('onclick'), n.className].join(' ')) ? 'Mở thẻ này' : 'Bấm nút này'
  }
  const put = (box, el, pad) => {
    if (!el?.isConnected) return css(box, { display: 'none' })
    const r = el.getBoundingClientRect()
    css(box, { display: r.width || r.height ? 'block' : 'none', left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' })
    return r
  }
  const pool = [], span = document.createRange()
  let painted = 0
  function paintMarks() {
    let n = 0
    if (mode === 'edit') for (const m of [...marks, ...news, ...picks, ...audits]) {
      if (n >= 400) break
      const el = m.el.isConnected ? m.el : m.id && byId(m.id)
      if (!el) continue
      // Ôm sát chữ thay vì phủ cả bề ngang của khối
      if (m.range?.collapsed) continue
      if (!m.range) span.selectNodeContents(el)
      const t = (m.range || span).getBoundingClientRect(), r = t.width && t.height ? t : el.getBoundingClientRect()
      if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth || !r.width || !r.height) continue
      const box = pool[n] || (pool[n] = mk({ background: 'rgba(255,212,0,.42)', outline: '2px solid #e0a800' }))
      n++
      css(box, m.pick ? { background: 'rgba(27,127,209,.22)', outline: '2px solid #1b7fd1' } : m.fresh ? { background: 'rgba(64,180,90,.2)', outline: '2px solid #4a9e42' } : { background: 'rgba(255,212,0,.42)', outline: '2px solid #e0a800' })
      put(box, { isConnected: true, getBoundingClientRect: () => r }, 2)
    }
    for (let k = n; k < painted; k++) css(pool[k], { display: 'none' })
    painted = n
  }
  let drawn = false
  const draw = () => {
    if (marks.length || news.length || picks.length || audits.length || painted) { if (!host.isConnected) document.documentElement?.append(host); paintMarks() }
    if (mode === 'edit' && (sel || hover || drawn)) {
      if (!host.isConnected) document.documentElement?.append(host)
      put(hoverBox, hover !== sel?.el ? hover : null, 1)
      const r = put(selBox, sel?.el, 3)
      const canSize = r && sel.id && !edit && (sel.kind === 'image' || sel.kind === 'box')
      css(grip, { display: canSize ? 'block' : 'none', left: (r?.right ?? 0) - 7 + 'px', top: (r?.bottom ?? 0) - 7 + 'px' })
      const fit = sel?.id && sel.fit?.el.isConnected && !move ? sel.fit : null, f = fit?.el.getBoundingClientRect()
      for (const { side, d } of sides) {
        const on = fit?.[side] && f.width, top = on && Math.max(f.top, 0), bottom = on && Math.min(f.bottom, innerHeight)
        css(d, on && bottom > top ? { display: 'block', left: Math.max(0, Math.min(innerWidth - 12, (side === 'trai' ? f.left : f.right) - 6)) + 'px', top: (top + bottom) / 2 - 17 + 'px' } : { display: 'none' })
      }
      const canMove = r && sel.id && sel.kind !== 'svgtext'
      css(mover, { display: canMove ? 'block' : 'none', left: Math.max(0, (r?.left ?? 0) - 3) + 'px', top: (r && r.top < 31 ? Math.min(r.bottom + 3, innerHeight - 28) : (r?.top ?? 0) - 31) + 'px' })
      const c = r && sel.click?.isConnected && !drag && !move ? sel.click.getBoundingClientRect() : null
      if (c) css(tap, { left: Math.max(4, Math.min(c.left, innerWidth - 150)) + 'px', top: (c.bottom + 46 < innerHeight ? c.bottom + 8 : c.top - 78) + 'px' })
      css(tap, { display: c ? 'block' : 'none' })
      drawn = !!(sel || hover)
    } else if (drawn) { for (const b of [hoverBox, selBox, grip, mover, tap, ...sides.map(s => s.d)]) css(b, { display: 'none' }); drawn = false }
    requestAnimationFrame(draw)
  }
  requestAnimationFrame(draw)

  // ---- Chọn ----
  function target(el) {
    let svg = el.closest('svg')
    if (svg) {
      const t = el.closest('text')
      if (t) return { el: t, kind: 'svgtext' }
      while (svg.parentElement?.closest('svg')) svg = svg.parentElement.closest('svg')
      return { el: svg, kind: 'image' }
    }
    if (/^(img|canvas|video)$/i.test(el.nodeName)) return { el, kind: 'image' }
    let t = null
    const flows = n => /^inline/.test(getComputedStyle(n).display)
    for (let n = el; n && !isPage(n); n = n.parentElement) {
      // Đoạn chữ chỉ gồm các mẩu chữ liền nhau thì sửa cả đoạn
      if (hasText(n) || (t && [...n.children].every(flows))) t = n
      if (!flows(n) || /^(button|a|td|th|li|label|summary)$/i.test(n.nodeName)) break
    }
    return t ? { el: t, kind: 'text' } : { el, kind: 'box' }
  }

  const hex = c => {
    const m = c.match(/[\d.]+/g)
    if (!m || !/^rgb/.test(c) || (m.length > 3 && +m[3] === 0)) return null
    return '#' + m.slice(0, 3).map(v => Math.round(+v).toString(16).padStart(2, '0')).join('')
  }
  const rangeIn = () => {
    const s = getSelection()
    return !!edit && s.rangeCount > 0 && !s.isCollapsed && edit.el.contains(s.anchorNode) && edit.el.contains(s.focusNode)
  }
  function report() {
    if (!sel) return send({ type: 'select', sel: null })
    let el = sel.el
    if (!drag) sel.fit = sizing()
    if (edit) {
      const f = getSelection().focusNode, n = f?.nodeType === 1 ? f : f?.parentElement
      if (n && edit.el.contains(n)) el = n
    }
    const c = getComputedStyle(el), svg = sel.kind === 'svgtext'
    send({
      type: 'select', sel: {
        id: sel.id, kind: sel.kind, editing: !!edit, range: rangeIn(),
        font: c.fontFamily.split(',')[0].replace(/["']/g, '').trim(), size: Math.round(parseFloat(c.fontSize) * 10) / 10,
        bold: +c.fontWeight >= 600, italic: c.fontStyle === 'italic', underline: /underline/.test(c.textDecorationLine), align: c.textAlign,
        part: rangeIn() ? getSelection().toString() : '', color: hex(svg ? c.fill : c.color), bg: hex(getComputedStyle(sel.el).backgroundColor), text: svg ? sel.el.textContent.trim() : undefined,
      },
    })
  }
  // ---- Co dãn: tìm thứ nên thay đổi bề rộng khi kéo mép của chỗ đang chọn ----
  const num = v => parseFloat(v) || 0
  const inside = (p, c = getComputedStyle(p)) => p.clientWidth - num(c.paddingLeft) - num(c.paddingRight)
  const fills = n => n.getBoundingClientRect().width >= inside(n.parentElement) - 3
  // Các cột của lưới ô và cột mà ô này đang chiếm
  function gridOf(item) {
    const g = item.parentElement, c = g && !isPage(g) && getComputedStyle(g)
    if (!c || !/grid$/.test(c.display) || !idOf(g) || /absolute|fixed/.test(getComputedStyle(item).position)) return null
    const cols = c.gridTemplateColumns.split(' ').map(num), gap = num(c.columnGap)
    if (cols.length < 2 || cols.some(w => w < 1)) return null
    const r = item.getBoundingClientRect()
    let x = g.getBoundingClientRect().left + num(c.borderLeftWidth) + num(c.paddingLeft), from = -1, to = -1
    cols.forEach((w, i) => { if (r.left < x + w - 2 && from < 0) from = i; if (r.right > x + 2) to = i; x += w + gap })
    return from < 0 || to < from ? null : { el: item, type: 'luoi', grid: g, cols, from, to, trai: from > 0, phai: to < cols.length - 1 }
  }
  function sizing() {
    if (!sel?.id || sel.kind === 'image' || sel.kind === 'svgtext') return null
    let el = sel.el
    while (/^(inline|contents)$/.test(getComputedStyle(el).display) && !isPage(el.parentElement)) el = el.parentElement
    const cell = el.closest('td,th'), table = cell?.closest('table')
    if (table && idOf(table)) {
      const a = cell.getBoundingClientRect(), b = table.getBoundingClientRect()
      return { el: cell, type: 'cot', table, trai: a.left > b.left + 8, phai: a.right < b.right - 8 }
    }
    for (let n = el; n.parentElement && !isPage(n); n = n.parentElement) { const g = gridOf(n); if (g) return g; if (!fills(n)) break }
    // Khung chỉ bọc đúng đoạn này thì giãn cả khung
    const text = n => liveText(n).trim().length
    while (fills(el) && !isPage(el.parentElement) && idOf(el.parentElement) && text(el.parentElement) === text(el)) el = el.parentElement
    return idOf(el) ? { el, type: 'khung', phai: true } : null
  }
  // Bảng có ô gộp: dò xem mỗi ô nằm ở cột nào
  function columnsOf(table) {
    const taken = [], cells = []
    ;[...table.rows].forEach((row, y) => {
      let x = 0
      for (const c of row.cells) {
        while (taken[y]?.[x]) x++
        for (let j = 0; j < c.rowSpan; j++) for (let i = 0; i < c.colSpan; i++) (taken[y + j] ||= [])[x + i] = true
        cells.push({ c, x, n: c.colSpan }); x += c.colSpan
      }
    })
    const count = Math.max(...cells.map(k => k.x + k.n)), w = Array(count).fill(0)
    for (const k of cells) if (k.n === 1) w[k.x] = Math.max(w[k.x], k.c.getBoundingClientRect().width)
    const rest = w.filter(v => !v).length, left = table.getBoundingClientRect().width - w.reduce((a, b) => a + b, 0)
    return { cells, widths: w.map(v => v || Math.max(20, left / rest)) }
  }
  // Trang tự đổi số cột khi màn hình hẹp thì chỉ áp dụng cho màn hình rộng. 0: luôn áp dụng
  function wideFrom(g) {
    let min = 0
    const look = (rules, from) => {
      for (const r of rules) {
        if (r.media) { const m = r.conditionText.match(/\((min|max)-width:\s*([\d.]+)(px|r?em)\)/); look(r.cssRules, m ? num(m[2]) * (m[3] === 'px' ? 1 : 16) + (m[1] === 'max' ? 1 : 0) : from); continue }
        const v = r.style?.gridTemplateColumns || r.style?.gridTemplate
        if (v) { try { if (g.matches(r.selectorText)) min = Math.max(min, from, /auto-fi/.test(v) ? 641 : 0) } catch { /* bộ chọn lạ */ } }
        if (r.cssRules && !r.style) look(r.cssRules, from)
      }
    }
    for (const s of document.styleSheets) { if (s.ownerNode?.id === 'bke-cot') continue; try { look(s.cssRules, 0) } catch { min = Math.max(min, 641) } }
    if (/auto-fi/.test(g.style.gridTemplateColumns)) min = Math.max(min, 641)
    return Math.min(Math.ceil(min), innerWidth)
  }

  function select(el, kind) {
    endTrial()
    sel = el ? { el, kind, id: idOf(el), click: clicker(el) } : null
    if (sel?.click) tap.textContent = tapName(sel.click)
    report()
    if (sel && !sel.id && !sel.click) send({ type: 'locked' })
  }

  // ---- Gõ chữ ----
  async function startEdit(el, id, pt) {
    const src = await call('html:text', id), flat = s => (s || '').replace(/\r/g, '')
    // Chữ đang hiện khác chữ trong file: do code của trang tự viết ra
    if (flat(liveText(el)) !== flat(src.text)) { sel.id = null; report(); send({ type: 'locked' }); return }
    if (!el.isConnected || sel?.el !== el) return
    edit = {
      el, id, html: el.innerHTML, attr: el.getAttribute('contenteditable'), styleAttr: el.getAttribute('style'),
      styles: new Map([...el.querySelectorAll(`[${ID}]`)].map(x => [x, x.getAttribute('style')])),
    }
    el.contentEditable = 'true'
    el.style.setProperty('user-select', 'text', 'important')
    el.style.setProperty('outline', 'none', 'important')
    el.focus({ preventScroll: true })
    const r = pt && document.caretRangeFromPoint(pt[0], pt[1]), s = getSelection()
    if (r && el.contains(r.startContainer)) { s.removeAllRanges(); s.addRange(r) } else { s.selectAllChildren(el); s.collapseToEnd() }
    report()
  }
  function tree(el, styles) {
    const out = []
    for (const n of el.childNodes) {
      if (n.nodeType === 3) { if (n.data) out.push(n.data) } else if (n.nodeType === 8) out.push({ comment: n.data })
      else if (n.nodeType === 1) {
        const id = n.getAttribute(ID)
        if (id && /^(svg|script|style|img|video|audio|canvas|iframe|select|textarea|object|picture|br|hr|input|template|noscript|math)$/i.test(n.nodeName)) out.push({ id, raw: true })
        else if (id) {
          const x = { id, c: tree(n, styles) }, now = n.getAttribute('style')
          if (styles.get(n) !== now) x.style = now || ''
          out.push(x)
        } else {
          const a = {}
          for (const k of ['style', 'color', 'href']) if (n.hasAttribute(k)) a[k] = n.getAttribute(k)
          out.push({ tag: n.nodeName.toLowerCase(), a, c: tree(n, styles) })
        }
      }
    }
    return out
  }
  const putBack = (el, name, v) => (v === null ? el.removeAttribute(name) : el.setAttribute(name, v))
  // Màu đang xem thử chỉ nằm trên màn hình, luôn gỡ ra trước khi làm việc khác
  let trial = null
  function endTrial() { if (trial) putBack(trial.el, 'style', trial.style); trial = null }
  function tryStyle(props) {
    endTrial()
    if (!props || !sel?.id || rangeIn()) return
    trial = { el: sel.el, style: sel.el.getAttribute('style') }
    if (sel.kind === 'svgtext' && props.color) props = { fill: props.color }
    for (const k in props) sel.el.style.setProperty(k, props[k])
  }
  function usedColors() {
    const n = new Map()
    for (const el of [...document.body.querySelectorAll('*')].slice(0, 3000)) {
      if (el === host) continue
      const c = getComputedStyle(el), r = el.getBoundingClientRect()
      if (!r.width || !r.height) continue
      for (const v of [hasText(el) && c.color, c.backgroundColor]) { const x = v && hex(v); if (x) n.set(x, (n.get(x) || 0) + 1) }
    }
    return [...n].sort((a, b) => b[1] - a[1]).slice(0, 8).map(x => x[0])
  }
  async function commit() {
    endTrial()
    if (!edit) return
    const e = edit, changed = e.el.innerHTML !== e.html, t = changed && tree(e.el, e.styles)
    edit = null
    putBack(e.el, 'contenteditable', e.attr)
    putBack(e.el, 'style', e.styleAttr)
    getSelection().removeAllRanges()
    if (changed) await op({ op: 'inner', id: e.id, tree: t })
    else { send({ type: 'typing', on: false }); report() }
  }

  // ---- Chạy lệnh rồi cập nhật trang theo bản vá ----
  const reload = () => { send({ type: 'reloading' }); location.reload() }
  function patchPage(p) {
    if (p.type === 'style') {
      let s = document.getElementById(p.name)
      if (!s) { s = document.createElement('style'); s.id = p.name; document.head.append(s) }
      s.setAttribute(ID, p.id); s.textContent = p.text
      return true
    }
    if (p.type === 'many') return p.list.every(patchPage)
    const el = p.type !== 'reload' && byId(p.id)
    if (!el) return false
    if (p.type === 'inner') el.innerHTML = p.html
    else if (p.type === 'after') el.insertAdjacentHTML('afterend', p.html)
    else for (const [k, v] of Object.entries(p.set)) putBack(el, k, v)
    return true
  }
  async function op(o) {
    if (picks.length) setPicks([])
    const r = await call('html:op', o), p = r.patch
    if (p && !patchPage(p)) { reload(); return r }
    if (r.select) {
      const el = byId(r.select), k = el && target(el)
      select(el, k?.el === el ? k.kind : 'box')
    } else if (sel && !sel.el.isConnected) select(sel.id && byId(sel.id), sel.kind)
    else report()
    return r
  }

  function inline(k, v) {
    document.execCommand('styleWithCSS', false, true)
    if (k === 'font-size') {
      // Trình duyệt không nhận cỡ px, nên đánh dấu bằng cỡ 7 rồi đổi lại
      document.execCommand('fontSize', false, '7')
      for (const n of edit.el.querySelectorAll('span,font')) if (n.style.fontSize === 'xxx-large' || n.getAttribute('size') === '7') { n.removeAttribute('size'); n.style.fontSize = v }
    } else if (k === 'color') document.execCommand('foreColor', false, v)
    else if (k === 'font-family') document.execCommand('fontName', false, v)
    else document.execCommand({ 'font-weight': 'bold', 'font-style': 'italic', 'text-decoration': 'underline' }[k])
  }
  async function style(props) {
    endTrial()
    if (!sel?.id) return
    if (rangeIn() && Object.keys(props).every(k => /^(color|font-|text-decoration)/.test(k))) {
      edit.el.focus({ preventScroll: true })
      for (const [k, v] of Object.entries(props)) inline(k, v)
      send({ type: 'typing', on: true }); report()
      return
    }
    await commit()
    if (!sel?.id) return
    if (sel.kind === 'svgtext' && props.color) props = { fill: props.color }
    await op({ op: 'style', id: sel.id, style: props })
  }

  function snapshot() {
    const Q = 'canvas,input,textarea', live = [...document.querySelectorAll(Q)], de = document.documentElement.cloneNode(true)
    ;[...de.querySelectorAll(Q)].forEach((c, i) => {
      const l = live[i]
      if (l.nodeName === 'CANVAS') {
        try {
          const im = document.createElement('img')
          im.src = l.toDataURL(); im.setAttribute('style', `width:${l.clientWidth}px;height:${l.clientHeight}px`)
          c.replaceWith(im)
        } catch { /* khung vẽ lấy hình từ trang khác thì không chép được */ }
      } else if (l.nodeName === 'INPUT') { c.setAttribute('value', l.value); c.toggleAttribute('checked', l.checked) } else c.textContent = l.value
    })
    // Kiểu dáng do code của trang thêm vào không nằm trong mã, phải ghi ra
    const copies = [...de.querySelectorAll('style')]
    ;[...document.querySelectorAll('style')].forEach((s, i) => {
      if (!s.textContent.trim() && s.sheet?.cssRules.length) copies[i].textContent = [...s.sheet.cssRules].map(r => r.cssText).join('\n')
    })
    de.querySelectorAll('script,noscript,meta[http-equiv]').forEach(n => n.remove())
    for (const n of [de, ...de.querySelectorAll(`[${ID}]`)]) n.removeAttribute(ID)
    const all = copies.map(s => s.textContent).join('\n'), extra = document.createElement('style')
    extra.textContent = 'html,body{height:auto!important;overflow:visible!important}*{animation:none!important;transition:none!important}img,svg,tr,h1,h2,h3,h4{break-inside:avoid}h1,h2,h3,h4{break-after:avoid}'
    ;(de.querySelector('head') || de).append(extra)
    return { html: '<!DOCTYPE html>' + de.outerHTML, width: innerWidth, pageRule: /@page[^{]*\{[^}]*size\s*:/.test(all) }
  }

  // ---- Khám lỗi: đọc trang đang hiển thị, không thay đổi gì ----
  const area = b => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1])
  const cross = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]
  const boxOf = r => [r.left + scrollX, r.top + scrollY, r.right + scrollX, r.bottom + scrollY]
  const join = l => l.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])])
  const VIET = /[ăâđêôơưĂÂĐÊÔƠƯ\u1ea0-\u1ef9]/
  const brief = s => { s = s.replace(/\s+/g, ' ').trim(); return s.length > 60 ? s.slice(0, 57) + '...' : s }
  let found = new Map(), marks = [], news = [], picks = [], audits = []
  // ---- Chọn nhiều đoạn cho Trợ lý AI: kéo chuột để bôi, Ctrl hoặc nút Chọn nhiều phần để thêm bớt ----
  const picking = { on: false, multi: false }
  let areaEnd = null // kết thúc lần bôi chọn đang làm
  const areaBox = mk({ background: 'rgba(27,127,209,.1)', border: '1px solid #1b7fd1' })
  const pickOf = el => ({ el, id: idOf(el), pick: true })
  function setPicks(list, all = false) {
    const ids = new Set()
    picks = list.filter(p => p.id && !ids.has(p.id) && ids.add(p.id))
    send({ type: 'picks', ids: picks.map(p => p.id), all })
  }
  // Mọi đoạn chữ đang hiện, kèm khung ôm sát chữ theo toạ độ của trang
  function passages() {
    const seen = new Map(), w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n; (n = w.nextNode());) {
      const el = n.parentElement
      if (!n.data.trim() || el.closest('script,style,svg,noscript,template,select,textarea') || !el.checkVisibility({ checkVisibilityCSS: true })) continue
      const t = target(el)
      if (t.kind !== 'text' || seen.has(t.el) || !idOf(t.el)) continue
      span.selectNodeContents(t.el)
      const r = span.getBoundingClientRect()
      if (r.width && r.height) seen.set(t.el, boxOf(r))
    }
    return [...seen].map(([el, box]) => ({ ...pickOf(el), box }))
  }
  function startArea(e) {
    const inEdit = edit?.el.contains(elOf(e)) ? edit.el : null, add = e.ctrlKey || picking.multi, at = [e.clientX + scrollX, e.clientY + scrollY]
    let on = false, list = null, base = [], x = e.clientX, y = e.clientY, timer = 0
    const paint = () => {
      const a = [Math.min(at[0], x + scrollX), Math.min(at[1], y + scrollY), Math.max(at[0], x + scrollX), Math.max(at[1], y + scrollY)]
      css(areaBox, { display: 'block', left: a[0] - scrollX + 'px', top: a[1] - scrollY + 'px', width: a[2] - a[0] + 'px', height: a[3] - a[1] + 'px' })
      picks = [...base, ...list.filter(p => p.box[0] < a[2] && p.box[2] > a[0] && p.box[1] < a[3] && p.box[3] > a[1] && !base.some(b => b.id === p.id))]
    }
    const move = m => {
      x = m.clientX; y = m.clientY
      if (!on) {
        // Bôi trong đoạn đang gõ là bôi vài chữ; ra khỏi đoạn đó mới thành chọn nhiều đoạn
        const r = inEdit?.getBoundingClientRect()
        if (Math.hypot(x + scrollX - at[0], y + scrollY - at[1]) < 6 || (r && x > r.left - 4 && x < r.right + 4 && y > r.top - 4 && y < r.bottom + 4)) return
        on = true; hover = null
        drag = { area: true }
        // Đợi chữ đang gõ dở ghi xong rồi mới đo vị trí các đoạn
        then(async () => {
          await commit()
          if (!drag?.area) return
          base = add ? (picks.length ? picks : sel?.id ? [pickOf(sel.el)] : []) : []
          select(null); list = passages(); paint()
          timer = setInterval(() => { const d = y < 30 ? -18 : y > innerHeight - 30 ? 18 : 0; if (d) { scrollBy(0, d); paint() } }, 30)
        })
      }
      getSelection().removeAllRanges()
      if (list) paint()
    }
    const stop = () => {
      window.removeEventListener('pointermove', move, true)
      areaEnd = null
      if (!on) return
      dropped = true
      then(() => { clearInterval(timer); drag = null; css(areaBox, { display: 'none' }); setPicks(picks) })
    }
    areaEnd?.()
    areaEnd = stop
    window.addEventListener('pointermove', move, true)
  }
  function togglePick(el) {
    const id = idOf(el), list = picks.length ? picks : sel?.id ? [pickOf(sel.el)] : []
    select(null)
    setPicks(list.some(p => p.id === id) ? list.filter(p => p.id !== id) : [...list, pickOf(el)])
  }
  // Tô xanh chỗ AI vừa viết, tô vàng chỗ AI để trống cho người dùng điền
  function showNews(ids, pick) {
    const els = ids.map(id => [id, byId(id)]).filter(x => x[1])
    news = els.map(([id, el]) => ({ el, id, fresh: true }))
    for (const [, el] of els) {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n; (n = w.nextNode());) for (const m of n.data.matchAll(/\[cần bổ sung:[^\]]*\]/g)) { const range = document.createRange(); range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length); news.push({ el, range }) }
    }
    const at = pick && byId(pick), t = at && target(at)
    select(at || null, t?.el === at ? t?.kind : 'box')
    const top = e => e.getBoundingClientRect().top, first = els.map(x => x[1]).sort((a, b) => top(a) - top(b))[0]
    if (first && (top(first) < 0 || top(first) > innerHeight * 0.7)) first.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
  // Tô vàng mọi chỗ có lỗi khi bảng Khám lỗi đang mở
  function setMarks(on, skip = []) {
    marks = !on ? [] : [...found.values()].filter(i => !skip.includes(i.key)).flatMap(i => i.els.map(el => ({ el, id: idOf(el) })))
  }
  // Tô vàng các điểm AI Soi nội dung và nhảy tới một khối khi người dùng bấm thẻ
  function showAudit(ids, go) {
    audits = (ids || []).map(id => [String(id), byId(String(id))]).filter(x => x[1]).map(([id, el]) => ({ el, id }))
    if (go !== undefined && go !== null) {
      const el = byId(String(go))
      if (el) {
        el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
        const t = target(el)
        select(el, t.el === el ? t.kind : 'box')
      }
    }
  }

  // Mọi phần tử có chữ đang hiện, kèm khung của từng dòng
  function texts() {
    const map = new Map(), w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let n, count = 0
    while ((n = w.nextNode()) && count < 6000) {
      const el = n.parentElement
      if (!n.data.trim() || !el || /^(script|style|noscript|template|option|select|textarea|title)$/i.test(el.nodeName) || el === host) continue
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue
      const range = document.createRange()
      range.selectNodeContents(n)
      const rects = [...range.getClientRects()].filter(r => r.width > 1 && r.height > 1).map(boxOf)
      if (!rects.length) continue
      count++
      const x = map.get(el) || { el, rects: [], text: '' }
      x.rects.push(...rects); x.text += n.data
      map.set(el, x)
    }
    const out = []
    for (const x of map.values()) {
      const chain = []
      for (let p = x.el; p && !isPage(p); p = p.parentElement) chain.push([p, getComputedStyle(p)])
      x.cs = chain[0]?.[1] || getComputedStyle(x.el)
      x.chain = chain
      x.floating = chain.some(([, c]) => /fixed|sticky/.test(c.position))
      // Trong vùng cuộn thì phần khuất là bình thường
      x.scroll = chain.some(([, c]) => /auto|scroll/.test(c.overflowX + c.overflowY))
      const clip = chain.filter(([, c]) => c.overflowX !== 'visible' || c.overflowY !== 'visible').map(([p]) => boxOf(p.getBoundingClientRect()))
      // Khung bao quanh nét chữ, bớt khoảng trống trên dưới của dòng
      x.lines = x.rects.map(r => { const h = r[3] - r[1]; return clip.reduce(cross, [r[0], r[1] + h * 0.2, r[2], r[3] - h * 0.2]) }).filter(r => r[2] - r[0] > 1 && r[3] - r[1] > 1)
      out.push(x)
    }
    return out
  }
  const pictures = () => [...document.querySelectorAll('img,svg,canvas,video')].filter(e => !e.parentElement?.closest('svg') && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && +getComputedStyle(e).opacity > 0.3)
    .map(el => ({ el, box: boxOf(el.getBoundingClientRect()) })).filter(p => p.box[2] - p.box[0] >= 40 && p.box[3] - p.box[1] >= 40)
  const related = (a, b) => a.contains(b) || b.contains(a)

  function layoutIssues(T = texts()) {
    const P = pictures(), out = [], pageW = document.documentElement.clientWidth
    const push = (type, x, o) => { if (!out.some(i => i.type === type && i.el === x.el)) out.push({ type, el: x.el, text: brief(x.text), ...o }) }
    const flow = T.filter(x => !x.floating && x.lines.length)
    // Chữ với hình: nằm trọn trong hình thường là cố ý, nằm một nửa là lỗi
    for (const x of flow) for (const p of P) {
      if (related(x.el, p.el)) continue
      for (const r of x.lines) { const part = area(cross(r, p.box)) / area(r); if (part > 0.08 && part < 0.92 && area(cross(r, p.box)) > 12) { push('hinh', x, { other: p.box }); break } }
    }
    // Chữ với chữ: quét từ trên xuống
    const L = flow.flatMap(x => x.lines.map(r => ({ x, r }))).sort((a, b) => a.r[1] - b.r[1])
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length && L[j].r[1] < L[i].r[3]; j++) {
      const a = L[i], b = L[j], c = cross(a.r, b.r), h = Math.min(a.r[3] - a.r[1], b.r[3] - b.r[1])
      if (c[2] - c[0] < 4 || c[3] - c[1] < h * (a.x === b.x ? 0.12 : 0.3)) continue
      if (a.x === b.x) push('dong', a.x, {})
      else { const [m, k] = a.x.el.compareDocumentPosition(b.x.el) & 4 ? [b.x, a.x] : [a.x, b.x]; push('chu', m, { other: join(k.lines), over: brief(k.text) }) }
    }
    // Chữ ra khỏi khung có viền hoặc nền
    for (const x of T) {
      if (x.scroll || x.floating || /ellipsis/.test(x.cs.textOverflow) || x.chain.some(([, c]) => c.webkitLineClamp !== 'none')) continue
      const u = join(x.rects), tall = x.rects[0][3] - x.rects[0][1]
      let frame = null, cutter = null
      for (const [p, c] of x.chain) {
        if (c.display === 'inline' || c.display === 'contents') continue
        const has = c.backgroundImage !== 'none' || !/, 0\)$|transparent/.test(c.backgroundColor) || ['Top', 'Right', 'Bottom', 'Left'].filter(s => parseFloat(c[`border${s}Width`]) > 0 && c[`border${s}Style`] !== 'none').length > 1
        if (!cutter && (c.overflowX === 'hidden' || c.overflowX === 'clip' || c.overflowY === 'hidden' || c.overflowY === 'clip')) cutter = p
        if (has || cutter) { frame = p; break }
        if (/absolute/.test(c.position) || c.transform !== 'none') break
      }
      if (frame) {
        const f = boxOf(frame.getBoundingClientRect())
        if (f[2] - f[0] > 8 && f[3] - f[1] > 8 && (u[2] > f[2] + 3 || u[0] < f[0] - 3 || u[3] > f[3] + tall * 0.3 || u[1] < f[1] - tall * 0.3)) { push(cutter ? 'cat' : 'khung', x, { frame }); continue }
      }
      if (!cutter && u[2] > pageW + 4 && u[0] < pageW) push('trang', x, {})
    }
    return out
  }

  // ---- Khoảng cách và cỡ chữ không đều ----
  function uneven(T, fixable) {
    const gian = [], dinh = [], lech = [], put = (l, x, id, style) => { const had = l.find(i => i.el === x.el); if (had) had.items.push({ id, style }); else l.push({ el: x.el, text: x.text, items: [{ id, style }] }) }
    const letters = s => (s.match(/\p{L}/gu) || []).length
    const outer = (el, test) => { let t = el; for (let p = el.parentElement; p && !isPage(p) && test(getComputedStyle(p)) && idOf(p); p = p.parentElement) t = p; return t }
    for (const x of T) {
      if (!fixable(x) || letters(x.text) < 4) continue
      const size = parseFloat(x.cs.fontSize), ls = parseFloat(x.cs.letterSpacing) / size || 0, ws = parseFloat(x.cs.wordSpacing) / size || 0
      const upper = x.cs.textTransform === 'uppercase' || x.text === x.text.toUpperCase()
      // Chữ hoa giãn rộng thường là cố ý trang trí
      if (ls > (upper ? 0.45 : 0.11) || ws > 0.6) { const t = outer(x.el, c => c.letterSpacing === x.cs.letterSpacing && c.wordSpacing === x.cs.wordSpacing); put(gian, x, idOf(t), { 'letter-spacing': 'normal', 'word-spacing': 'normal' }); continue }
      if (ls < -0.07) { put(dinh, x, idOf(outer(x.el, c => c.letterSpacing === x.cs.letterSpacing)), { 'letter-spacing': 'normal' }); continue }
      // Căn đều hai bên trong khung hẹp làm từ cách xa nhau
      if (/^justify/.test(x.cs.textAlign) && x.rects.length > 1) {
        let wide = 0, seen = 0
        for (const n of x.el.childNodes) if (n.nodeType === 3) for (const m of n.data.matchAll(/(?<=\S)[ \n]+(?=\S)/g)) {
          if (++seen > 400) break
          const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length)
          const w = r.getClientRects(); if (w.length === 1 && w[0].width > size * 0.95) wide++
        }
        if (wide >= 2) put(gian, x, idOf(outer(x.el, c => c.textAlign === x.cs.textAlign)), { 'text-align': 'left' })
      }
    }
    // Một từ, một câu bị chia thành nhiều mẩu khác cỡ, khác font
    const blocks = new Map()
    for (const x of T) {
      if (x.el.closest('svg,code,pre')) continue
      let b = x.el
      while (!isPage(b) && /^inline$/.test(getComputedStyle(b).display)) b = b.parentElement
      if (!isPage(b)) blocks.set(b, (blocks.get(b) || []).concat(x))
    }
    const SMALL = 'sup,sub,small,code,kbd,a,button', sizeOf = e => parseFloat(getComputedStyle(e).fontSize), famOf = e => families(getComputedStyle(e))[0]
    for (const [b, list] of blocks) {
      if (list.length < 2) continue
      const parts = [], w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT), own = new Set(list.map(x => x.el))
      for (let n; (n = w.nextNode());) if (own.has(n.parentElement) && n.data) parts.push({ el: n.parentElement, s: n.data })
      // Cỡ và font chiếm nhiều chữ nhất trong đoạn là chuẩn
      const main = f => { const m = new Map(); for (const p of parts) m.set(f(p.el), (m.get(f(p.el)) || 0) + letters(p.s)); return [...m].sort((p, q) => q[1] - p[1])[0][0] }
      const size = main(sizeOf), fam = main(famOf), off = new Set()
      const differs = e => Math.abs(sizeOf(e) / size - 1) > 0.04 || famOf(e) !== fam
      parts.forEach((p, k) => {
        const q = parts[k + 1]
        if (!q || !/\p{L}$/u.test(p.s) || !/^\p{L}/u.test(q.s) || p.el.closest(SMALL) || q.el.closest(SMALL)) return
        const word = /\p{L}+$/u.exec(p.s)[0] + /^\p{L}+/u.exec(q.s)[0]
        if (VIET.test(word) || word.length > 2) for (const e of [p.el, q.el]) if (differs(e)) off.add(e)
      })
      // Nhiều mẩu trong cùng câu lệch nhẹ mỗi mẩu một cỡ: do máy tạo chứ không phải nhấn mạnh
      const near = parts.filter(p => p.s.trim() && p.el !== b && !p.el.closest(SMALL) && differs(p.el) && sizeOf(p.el) / size > 0.7 && sizeOf(p.el) / size < 1.4)
      if (near.length >= 2 && new Set(near.map(p => sizeOf(p.el) + famOf(p.el))).size >= 2) near.forEach(p => off.add(p.el))
      const items = [...off].filter(e => e !== b && idOf(e)).map(e => ({ id: idOf(e), style: { 'font-size': size === sizeOf(b) ? 'inherit' : size + 'px', 'font-family': fam === famOf(b) ? 'inherit' : `"${fam}"` } }))
      if (items.length) lech.push({ el: b, text: b.textContent, items })
    }
    return { gian, dinh, lech }
  }

  // ---- Font ----
  const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-.*|math|emoji|-apple-system|blinkmacsystemfont|inherit|initial)$/i
  const pen = document.createElement('canvas').getContext('2d')
  const widths = (f, s) => ['monospace', 'serif'].map(g => { pen.font = `72px "${f}",${g}`; return pen.measureText(s).width })
  const plain = s => ['monospace', 'serif'].map(g => { pen.font = `72px ${g}`; return pen.measureText(s).width })
  const hasFont = f => { const s = 'mmmwwliiQ@', a = widths(f, s), b = plain(s); return a[0] !== b[0] || a[1] !== b[1] }
  const lacks = (f, chars) => [...chars].some(c => { const [a, b] = widths(f, c), [x, y] = plain(c); return x !== y && a === x && b === y })
  const families = c => c.fontFamily.split(',').map(s => s.trim().replace(/^["']|["']$/g, ''))

  // ---- Màu ----
  const rgba = c => { const m = c.match(/[\d.]+/g); return m && /^rgb/.test(c) ? [+m[0], +m[1], +m[2], m[3] === undefined ? 1 : +m[3]] : null }
  const light = c => { const f = c.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2] }
  const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
  function backOf(x, P) {
    if (P.some(p => !related(x.el, p.el) && x.lines.some(r => area(cross(r, p.box)) > 0))) return null
    for (const [, c] of x.chain) {
      if (c.backgroundImage !== 'none' || /absolute|fixed/.test(c.position) && rgba(c.backgroundColor)?.[3] !== 1 || +c.opacity < 1) return null
      const b = rgba(c.backgroundColor)
      if (!b) return null
      if (b[3] === 1) return b
      if (b[3] > 0) return null
    }
    for (const el of [document.body, document.documentElement]) { const c = getComputedStyle(el), b = rgba(c.backgroundColor); if (c.backgroundImage !== 'none' || !b) return null; if (b[3] === 1) return b; if (b[3] > 0) return null }
    return [255, 255, 255, 1]
  }

  const badUtf8 = /Ã[\u0080-\u00bf]|á[º»][\u0080-\u00bf\u0152-\u2122]|Ä[\u0080-\u0091‘]|Æ[°¡]|â€/
  const oldFont = f => (/^vni/i.test(f) ? 'vni' : /^\.?vn[a-z]/i.test(f) ? 'tcvn3' : null)

  async function scan() {
    endTrial()
    await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))])
    const T = texts(), P = pictures(), list = []
    const add = (type, el, o) => { const id = el && idOf(el); list.push({ key: type + ':' + (o.name || id || list.length), type, el, id, els: el ? [el] : [], ...o }) }
    const fixable = x => idOf(x.el) && x.el.nodeName !== 'TEXT' && !x.el.closest('svg')

    for (const i of layoutIssues(T)) add(i.type, i.el, { text: i.text, over: i.over, frame: i.frame && idOf(i.frame), fix: !!idOf(i.el) && !i.el.closest('svg') && 'bo-cuc' })
    for (const im of document.images) if (im.getAttribute('src') !== null && im.complete && !im.naturalWidth && im.checkVisibility()) add('hinhmat', im, { text: im.alt ? brief(im.alt) : '', fix: false })

    const bad = T.filter(x => badUtf8.test(x.text) && fixable(x))
    if (bad.length) add('mahoa', bad[0].el, { name: 'utf8', els: bad.map(x => x.el), count: bad.length, text: brief(bad[0].text), fix: 'chu', items: bad.map(x => ({ id: idOf(x.el), how: 'utf8' })) })
    const lost = T.filter(x => /\ufffd/.test(x.text))
    if (lost.length) add('mat', lost[0].el, { els: lost.map(x => x.el), text: brief(lost[0].text), count: lost.length, fix: false })

    // Chữ tiếng Việt bị tách: dấu rời khỏi chữ, hoặc có dấu cách chen giữa từ
    const fixed = await call('html:tidy', T.map(x => x.text))
    for (const kind of ['tachdau', 'tachchu']) {
      const hit = T.map((x, k) => [x, fixed[k]]).filter(([x, r]) => r?.kinds.includes(kind) && (kind === 'tachdau' || !r.kinds.includes('tachdau')))
      if (hit.length) add(kind, hit[0][0].el, { name: 'viet', els: hit.map(([x]) => x.el), count: hit.length, text: brief(hit[0][0].text), after: brief(hit[0][1].text), fix: hit.some(([x]) => fixable(x)) && 'chu', items: hit.filter(([x]) => fixable(x)).map(([x]) => ({ id: idOf(x.el), how: 'viet' })) })
    }
    for (const [type, l] of Object.entries(uneven(T, fixable))) if (l.length) add(type, l[0].el, { name: 'deu', els: l.map(i => i.el), count: l.length, text: brief(l[0].text), fix: 'kieu', items: l.flatMap(i => i.items) })

    const groups = new Map()
    for (const x of T) {
      const f = families(x.cs)[0]
      if (!f || GENERIC.test(f)) continue
      const g = groups.get(f) || { list: [], chars: new Set(), css: x.cs.fontFamily }
      g.list.push(x); for (const c of x.text) if (VIET.test(c)) g.chars.add(c)
      groups.set(f, g)
    }
    for (const [f, g] of groups) {
      const old = oldFont(f), ok = g.list.filter(fixable), to = /serif/i.test(g.css) && !/sans-serif/i.test(g.css) || /time|book/i.test(f) ? "'Times New Roman',serif" : "'Segoe UI',Arial,sans-serif"
      if (old && g.list.some(x => /[\u0080-\u00ff]/.test(x.text))) { add('cu', g.list[0].el, { name: f, els: g.list.map(x => x.el), count: g.list.length, text: brief(g.list[0].text), fix: ok.length > 0 && 'chu', items: ok.map(x => ({ id: idOf(x.el), how: old, font: f, style: { 'font-family': to } })) }); continue }
      const has = hasFont(f), miss = has && g.chars.size && lacks(f, g.chars)
      if (has && !miss) continue
      // Chỉ đặt font ở phần tử ngoài cùng dùng font này, phần trong tự theo
      const tops = new Set()
      for (const x of ok) { let t = x.el; for (let p = t.parentElement; p && p !== document.documentElement && families(getComputedStyle(p))[0] === f; p = p.parentElement) if (idOf(p)) t = p; tops.add(idOf(t)) }
      add(miss ? 'thieudau' : 'khongfont', g.list[0].el, { name: f, els: g.list.map(x => x.el), count: g.list.length, text: brief(g.list[0].text), fix: tops.size > 0 && 'kieu', items: [...tops].map(id => ({ id, style: { 'font-family': to } })) })
    }

    for (const x of T) {
      const c = rgba(x.cs.color), b = c && c[3] === 1 && x.lines.length && !x.el.closest('svg') && x.text.replace(/[\p{Extended_Pictographic}\ufe0f\s]/gu, '') && backOf(x, P)
      if (b && ratio(c, b) < 2) add('mo', x.el, { text: brief(x.text), fix: !!idOf(x.el) && 'kieu', items: [{ id: idOf(x.el), style: { color: ratio([32, 48, 46], b) >= ratio([255, 255, 255], b) ? '#20302e' : '#ffffff' } }] })
    }
    found = new Map(list.map(i => [i.key, i]))
    const hidden = [...document.querySelectorAll('[role=tabpanel],[class*=tab-],[id*=tab-],section,details:not([open])')].some(e => (e.nodeName === 'DETAILS' || !e.checkVisibility()) && e.textContent.trim().length > 40)
    return { list: list.map(({ el, els, items, ...i }) => ({ ...i, fix: !!i.fix })), hidden }
  }

  function goTo(key) {
    const i = found.get(key), el = i && (i.el?.isConnected ? i.el : i.id && byId(i.id))
    if (!el) return false
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    const t = target(el)
    select(el, t.el === el ? t.kind : 'box')
    return true
  }

  // Sửa mọi lỗi sửa được: chữ và font trước, bố cục sau vì sửa chữ làm bố cục thay đổi
  async function fixAll(skip = []) {
    const first = ['mahoa', 'cu', 'tachdau', 'tachchu', 'thieudau', 'khongfont', 'gian', 'dinh', 'lech'], rank = i => (first.indexOf(i.type) + 1 || 99), tried = new Set(skip)
    let steps = 0, fixed = 0
    while (steps < 250) {
      const { list } = await scan(), i = list.filter(x => x.fix && !tried.has(x.key)).sort((a, b) => rank(a) - rank(b))[0]
      if (!i) break
      tried.add(i.key)
      if ((await fixIssue(i.key)).ok) { steps++; fixed += i.count || 1 }
    }
    select(null)
    return { steps, fixed }
  }

  // Thử lần lượt vài cách, chỉ nhận cách làm hết lỗi này mà không sinh lỗi khác
  async function fixIssue(key) {
    const i = found.get(key)
    if (!i?.fix) return { ok: false }
    await commit()
    if (i.fix === 'kieu') { await op({ op: 'multi', items: i.items }); return { ok: true } }
    if (i.fix === 'chu') { await op({ op: 'retext', items: i.items }); return { ok: true } }
    const el = byId(i.id), frame = i.frame && byId(i.frame), before = layoutIssues(), me = before.find(x => x.type === i.type && idOf(x.el) === i.id)
    if (!el || !me) return { ok: false, gone: !!el }
    const c = getComputedStyle(el), size = parseFloat(c.fontSize), tries = [], px = v => Math.round(v * 10) / 10 + 'px'
    const block = /^inline$/.test(c.display) ? null : el
    const shift = (dx, dy) => { const v = s => parseFloat(s) || 0, o = { left: Math.round(v(c.left) + dx) + 'px', top: Math.round(v(c.top) + dy) + 'px' }; if (/absolute|fixed/.test(c.position)) Object.assign(o, { right: 'auto', bottom: 'auto' }); else if (c.position === 'static') o.position = 'relative'; return o }
    if (i.type === 'dong') tries.push([el, { 'line-height': '1.35' }], [el, { 'line-height': '1.5' }])
    if (/khung|cat|trang/.test(i.type)) {
      const wrap = { 'white-space': 'normal', 'overflow-wrap': 'anywhere' }
      tries.push([el, wrap])
      // Nới chiều cao trước, đổi bề rộng là cách sau cùng
      if (frame) { const tall = { height: 'auto', 'max-height': 'none', 'min-height': px(parseFloat(getComputedStyle(frame).height) || 0) }; tries.push([frame, tall], [frame, { ...tall, ...wrap }]) }
      if (block) tries.push([el, { 'max-width': '100%', ...wrap }], [el, { width: 'auto', 'max-width': '100%', ...wrap }])
      for (const k of [0.92, 0.85, 0.78, 0.7]) tries.push([el, { 'font-size': px(size * k) }])
    }
    if (/hinh|chu/.test(i.type)) {
      // Lề âm là thủ phạm hay gặp
      for (const [p, s] of [[el, c], ...(el.parentElement && idOf(el.parentElement) ? [[el.parentElement, getComputedStyle(el.parentElement)]] : [])]) for (const m of ['margin-top', 'margin-left', 'margin-right', 'margin-bottom']) if (parseFloat(s.getPropertyValue(m)) < 0) tries.push([p, { [m]: '0' }])
      const own = join(texts().find(x => x.el === el).lines), o = me.other, g = size * 0.35
      const moves = [[0, o[3] - own[1] + g], [0, o[1] - own[3] - g], [o[2] - own[0] + g, 0], [o[0] - own[2] - g, 0]].sort((a, b) => Math.hypot(...a) - Math.hypot(...b))
      for (const [dx, dy] of moves) if (Math.hypot(dx, dy) < 420 && own[0] + dx >= 0 && own[1] + dy >= 0 && own[2] + dx <= document.documentElement.clientWidth) tries.push([el, shift(dx, dy)])
    }
    const sig = x => x.type + ':' + (idOf(x.el) || x.text), known = new Set(before.map(sig))
    for (const [node, s] of tries) {
      const id = idOf(node), old = node.getAttribute('style')
      if (!id) continue
      for (const k in s) node.style.setProperty(k, s[k])
      const now = layoutIssues(), good = !now.some(x => x.type === i.type && idOf(x.el) === i.id) && now.every(x => known.has(sig(x)))
      putBack(node, 'style', old)
      if (good) { await op({ op: 'style', id, style: s }); return { ok: true } }
    }
    return { ok: false }
  }

  const cmds = {
    scan: async () => { await commit(); return { ...await scan(), facts: await call('html:facts') } },
    goto: async m => { await commit(); return { ok: goTo(m.key) } },
    fix: m => fixIssue(m.key),
    fixAll: async m => { await commit(); return fixAll(m.skip) },
    marks: m => setMarks(m.on, m.skip),
    // Nhớ chỗ đang xem khi chuyển sang file khác
    where: async () => { await commit(); return { x: scrollX, y: scrollY } },
    goScroll: m => scrollTo({ left: m.x, top: m.y, behavior: 'instant' }),
    aiPick: async m => { picking.on = m.on; picking.multi = m.multi; if (m.clear || !m.on) setPicks([]) },
    aiAll: async () => { await commit(); select(null); setPicks(idOf(document.body) ? [pickOf(document.body)] : passages(), true) },
    news: async m => { await commit(); showNews(m.ids, m.pick) },
    audit: async m => { await commit(); showAudit(m.ids, m.go) },
    charset: async () => { await commit(); await op({ op: 'charset' }) },
    patch: m => { if (m.patch && !patchPage(m.patch)) setTimeout(() => reload(), 0) },
    commit,
    mode: async m => { await commit(); mode = m.mode; sel = hover = null; report() },
    style: m => style(m.style),
    preview: m => tryStyle(m.style),
    colors: () => ({ colors: usedColors() }),
    parent: async () => {
      await commit()
      let p = sel?.el.parentElement
      while (p && !isPage(p) && !idOf(p)) p = p.parentElement
      if (p && !isPage(p)) select(p, 'box'); else note('Đây đã là khối ngoài cùng')
    },
    run: async m => {
      await commit()
      if (!sel?.id) return
      const r = await op({ ...m.op, id: sel.id })
      if (r.edge) note('Không còn khối nào ở phía đó')
    },
    image: async m => {
      await commit()
      if (!sel?.id) return
      if (sel.kind === 'image') {
        const r = sel.el.getBoundingClientRect()
        await op({ op: 'image', id: sel.id, src: m.src, style: { width: Math.round(r.width) + 'px', height: Math.round(r.height) + 'px', 'max-width': '100%', 'object-fit': 'contain' } })
      } else await op({ op: 'insert', id: sel.id, html: `<img src="${m.src}" alt="" style="display:block;max-width:100%;width:${Math.min(m.width, 480)}px;height:auto;margin:12px 0">` })
      sel?.el.scrollIntoView({ block: 'nearest' })
    },
    addText: async () => {
      await commit()
      if (!sel?.id) return
      await op({ op: 'insert', id: sel.id, html: '<p>Gõ chữ vào đây</p>' })
      if (!sel?.id) return
      sel.kind = 'text'
      await startEdit(sel.el, sel.id)
      getSelection().selectAllChildren(sel.el)
    },
    undo: async () => {
      if (edit && edit.el.innerHTML !== edit.html && document.queryCommandEnabled('undo')) { edit.el.focus({ preventScroll: true }); document.execCommand('undo'); return }
      await commit(); await op({ op: 'undo' })
    },
    undoMany: async m => {
      await commit(); await op({ op: 'undo', n: m.n })
    },
    redo: async () => {
      if (edit && document.queryCommandEnabled('redo')) { document.execCommand('redo'); return }
      await commit(); await op({ op: 'redo' })
    },
    snapshot: async () => { await commit(); return snapshot() },
  }
  ipcRenderer.on('agent', (_e, { n, msg }) => {
    const reply = res => ipcRenderer.send('agent:reply', { n, res })
    queue = queue.then(() => cmds[msg.cmd](msg)).then(r => reply(['snapshot', 'where', 'colors', 'scan', 'goto', 'fix', 'fixAll'].includes(msg.cmd) ? r : { ok: true }), e => reply({ error: e.message }))
  })

  // ---- Chuột ----
  const mine = e => e.composedPath().includes(host)
  // Đăng ký trước bộ chặn chuột bên dưới, nếu không sẽ không nhận được lúc thả
  for (const t of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(t, e => { if (t !== 'blur' || e.target === window) areaEnd?.() }, true)
  window.addEventListener('pointerdown', e => { if (e.isTrusted && picking.on && mode === 'edit' && !e.button && !e.altKey && !mine(e) && !drag && !move) startArea(e) }, true)
  const elOf = e => (e.target.nodeType === 1 ? e.target : e.target.parentElement)
  for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'touchstart', 'touchend', 'submit', 'contextmenu']) {
    window.addEventListener(t, e => {
      if (!e.isTrusted) return
      if (t === 'pointerdown') dropped = false
      if (drag?.area) { if (t === 'click') dropped = false; e.preventDefault(); e.stopImmediatePropagation(); return } // thả chuột sau khi bôi chọn không phải là bấm vào trang
      if (mine(e) || drag || move) return
      // Cú bấm do thả chuột sau khi kéo thì không tính là chọn chỗ khác
      if (t === 'click' && dropped) { dropped = false; e.preventDefault(); e.stopImmediatePropagation(); return }
      const n = elOf(e)
      if (mode === 'preview' || e.altKey) { // giữ Alt để bấm thật trong lúc sửa
        const a = t === 'click' && n?.closest('a[href]')
        if (a && /^https?:/i.test(a.href)) { e.preventDefault(); send({ type: 'link', href: a.href }) }
        return
      }
      e.stopImmediatePropagation()
      if (edit?.el.contains(n)) { if (t === 'click' || t === 'submit') e.preventDefault(); return }
      e.preventDefault()
      if (t !== 'click' || !n) return
      const pt = [e.clientX, e.clientY], more = e.ctrlKey
      then(async () => {
        await commit()
        const x = target(n.isConnected ? n : document.elementFromPoint(...pt) || document.body)
        if (picking.on && x.kind === 'text' && idOf(x.el) && (more || picking.multi)) return togglePick(x.el)
        if (picks.length) setPicks([])
        if (isPage(x.el)) return select(null)
        select(x.el, x.kind)
        if (sel.id && x.kind === 'text') await startEdit(x.el, sel.id, pt)
        else if (sel.id && x.kind === 'svgtext') send({ type: 'svgtext' })
      })
    }, true)
  }
  window.addEventListener('pointermove', e => {
    if (mode !== 'edit' || drag || move || mine(e)) return
    const n = elOf(e), x = n && !isPage(n) && !edit?.el.contains(n) ? target(n).el : null
    hover = x && !isPage(x) ? x : null
  }, true)
  document.addEventListener('pointerleave', () => { hover = null })

  // Theo dõi chuột trên cả trang: dù bị ngắt giữa chừng thì lần kéo vẫn kết thúc trọn vẹn
  let dropped = false // vừa thả chuột sau khi kéo, chưa có lần nhấn mới
  function draggable(handle, start, go, end) {
    handle.addEventListener('mousedown', e => e.preventDefault())
    handle.addEventListener('pointerdown', e => {
      e.preventDefault()
      if (e.button || drag || move || !sel?.id) return
      start(e); hover = null
      try { handle.setPointerCapture(e.pointerId) } catch { /* vẫn còn theo dõi trên cả trang */ }
      const on = m => go(m), stop = () => {
        window.removeEventListener('pointermove', on, true)
        for (const t of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(t, stop, true)
        dropped = true; end()
      }
      window.addEventListener('pointermove', on, true)
      for (const t of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(t, stop, true)
    })
  }

  draggable(grip, e => {
    const r = sel.el.getBoundingClientRect()
    drag = { x: e.clientX, y: e.clientY, w: r.width, h: r.height, style: sel.el.getAttribute('style'), el: sel.el, id: sel.id, img: sel.kind === 'image' }
  }, e => {
    if (!drag) return
    const w = Math.max(16, drag.w + e.clientX - drag.x), h = drag.img ? (w * drag.h) / drag.w : Math.max(16, drag.h + e.clientY - drag.y)
    drag.size = { width: Math.round(w) + 'px', height: Math.round(h) + 'px', 'max-width': 'none' }
    for (const k in drag.size) drag.el.style.setProperty(k, drag.size[k])
  }, () => {
    const d = drag
    drag = null
    if (!d?.size) return
    putBack(d.el, 'style', d.style)
    then(() => op({ op: 'style', id: d.id, style: d.size }))
  })

  for (const { side, d } of sides) draggable(d, e => {
    const f = sel.fit, base = { x: e.clientX, fit: f, kept: [] }, keep = el => base.kept.push([el, el.getAttribute('style')])
    if (f.type === 'cot') {
      const { cells, widths } = columnsOf(f.table), me = cells.find(k => k.c === f.el), i = side === 'trai' ? me.x - 1 : me.x + me.n - 1, t = f.table
      const full = t.getBoundingClientRect().width, room = inside(t.parentElement)
      keep(t)
      base.style = { 'table-layout': 'fixed', width: full >= room * 0.97 ? '100%' : Math.round(full) + 'px', 'max-width': '100%', 'overflow-wrap': 'break-word' }
      const temp = document.createElement('colgroup'), old = [...t.children].filter(n => n.nodeName === 'COLGROUP')
      base.clean = () => { temp.remove(); old.forEach(n => (t.caption ? t.caption.after(n) : t.prepend(n))) }
      old.forEach(n => n.remove()); t.caption ? t.caption.after(temp) : t.prepend(temp)
      temp.append(...widths.map(() => document.createElement('col')))
      const sum = widths.reduce((a, b) => a + b, 0), show = w => { w.forEach((v, k) => { temp.children[k].style.width = (v / sum) * 100 + '%' }); base.w = w }
      for (const k in base.style) t.style.setProperty(k, base.style[k])
      show(widths)
      // Không thu hẹp tới mức chữ lòi ra khỏi ô
      const spill = () => cells.filter(k => k.x <= i + 1 && k.x + k.n > i).some(k => k.c.scrollWidth > k.c.clientWidth + 1), was = spill()
      base.go = dx => {
        const pair = widths[i] + widths[i + 1], low = Math.min(40, widths[i], widths[i + 1]), a = Math.max(low, Math.min(pair - low, widths[i] + dx)), last = base.w
        show(widths.map((v, k) => (k === i ? a : k === i + 1 ? pair - a : v)))
        if (!was && spill()) show(last)
      }
      base.op = () => { let left = 100; const p = base.w.map((v, k) => { const x = k === base.w.length - 1 ? left : (v / sum) * 100, r = Math.round(x * 100) / 100; left -= r; return r }); return { op: 'cols', id: idOf(t), widths: p, style: base.style } }
    } else if (f.type === 'luoi') {
      const { grid, cols } = f, i = side === 'trai' ? f.from - 1 : f.to, total = cols.reduce((a, b) => a + b, 0), min = wideFrom(grid)
      // Mỗi hàng là một lưới riêng thì đổi cả các hàng cùng kiểu cho thẳng cột
      const rows = [...grid.parentElement.children].filter(n => idOf(n) && n.className === grid.className && n.nodeName === grid.nodeName && getComputedStyle(n).gridTemplateColumns.split(' ').length === cols.length)
      const list = rows.includes(grid) ? rows : [grid]
      list.forEach(keep)
      const text = w => w.map(v => `minmax(0,${Math.round((v / total) * 1000) / 10}fr)`).join(' ')
      base.go = dx => {
        const pair = cols[i] + cols[i + 1], low = Math.min(40, cols[i], cols[i + 1]), a = Math.max(low, Math.min(pair - low, cols[i] + dx))
        base.columns = text(cols.map((v, k) => (k === i ? a : k === i + 1 ? pair - a : v)))
        for (const n of list) n.style.setProperty('grid-template-columns', base.columns, 'important')
      }
      const ids = list.map(idOf)
      base.op = () => (min ? { op: 'grid', ids, columns: base.columns, min } : { op: 'multi', items: ids.map(id => ({ id, style: { 'grid-template-columns': base.columns } })) })
    } else {
      const el = f.el, c = getComputedStyle(el), p = el.parentElement, w0 = el.getBoundingClientRect().width, extra = c.boxSizing === 'border-box' ? 0 : w0 - num(c.width), row = /flex$/.test(getComputedStyle(p).display) && /^row/.test(getComputedStyle(p).flexDirection)
      const room = /absolute|fixed/.test(c.position) ? document.documentElement.clientWidth - el.getBoundingClientRect().left : row ? el.getBoundingClientRect().width + Math.max(0, p.getBoundingClientRect().right - Math.max(...[...p.children].map(n => n.getBoundingClientRect().right))) : inside(p)
      keep(el)
      const set = w => { base.style = { width: Math.round(w - extra) + 'px', 'max-width': '100%', ...(c.height !== 'auto' && el.style.height ? { height: 'auto' } : {}), ...(row ? { flex: '0 0 auto' } : {}) }; for (const k in base.style) el.style.setProperty(k, base.style[k]) }
      // Khung canh giữa nở ra cả hai bên nên phải đi nhanh gấp đôi mới theo kịp chuột
      const k0 = el.getBoundingClientRect().right
      set(Math.max(30, w0 - 10)); const speed = Math.abs(k0 - el.getBoundingClientRect().right) > 7 ? 1 : 2
      set(w0); base.style = null
      base.go = dx => { base.full = w0 + dx * speed > room + 12; set(Math.max(30, Math.min(Math.max(room, w0), w0 + dx * speed))) }
      base.op = () => base.style && { op: 'style', id: idOf(el), style: base.style }
    }
    drag = base
  }, e => {
    if (!drag || (!drag.moved && Math.abs(e.clientX - drag.x) < 3)) return
    drag.moved = true
    drag.go(e.clientX - drag.x)
  }, () => {
    const b = drag
    const o = b?.moved && b.op()
    drag = null
    if (!b) return
    b.clean?.()
    for (const [el, s] of b.kept) putBack(el, 'style', s)
    if (b.full) note('Khung đã rộng hết chỗ. Muốn rộng hơn nữa, bấm Khối ▾ rồi Chọn khung lớn hơn.')
    if (o) then(async () => { await commit(); await op(o) })
  })

  tap.addEventListener('pointerdown', e => e.preventDefault())
  tap.addEventListener('click', () => then(async () => {
    const n = sel?.click, id = n && idOf(n)
    await commit()
    select(null)
    const now = n?.isConnected ? n : id && byId(id)
    if (!now) return
    if (now.matches('a[href]') && /^https?:/i.test(now.href)) send({ type: 'link', href: now.href }); else now.click()
  }))

  // Dời khung: phần tử giữ chỗ cũ trong dòng chảy nên phần khác không bị xô lệch
  draggable(mover, e => {
    const c = getComputedStyle(sel.el), abs = /absolute|fixed/.test(c.position), v = s => parseFloat(s) || 0
    move = { x: e.clientX, y: e.clientY, el: sel.el, id: sel.id, style: sel.el.getAttribute('style'), left: v(c.left), top: v(c.top), abs, pos: c.position }
  }, e => {
    if (!move) return
    const dx = e.clientX - move.x, dy = e.clientY - move.y
    if (!move.to && Math.hypot(dx, dy) < 3) return
    move.to = { left: Math.round(move.left + dx) + 'px', top: Math.round(move.top + dy) + 'px' }
    if (move.abs) Object.assign(move.to, { right: 'auto', bottom: 'auto' }); else if (move.pos === 'static') move.to.position = 'relative'
    for (const k in move.to) move.el.style.setProperty(k, move.to[k])
  }, () => {
    const m = move
    move = null
    if (!m?.to) return
    then(async () => {
      const typing = !!edit
      await commit() // trả lại kiểu cũ trước khi ghi vị trí mới
      if (!typing) putBack(m.el, 'style', m.style)
      await op({ op: 'style', id: m.id, style: m.to })
    })
  })

  // ---- Bàn phím ----
  window.addEventListener('keydown', e => {
    if (!e.isTrusted) return
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), pass = () => { e.preventDefault(); e.stopImmediatePropagation(); send({ type: 'key', key: k, shift: e.shiftKey }) }
    if ((ctrl && ['s', 'o', 'z', 'y', 'w', 'tab'].includes(k)) || k === 'f5' || k === 'f11') return pass()
    if (mode !== 'edit') { if (k === 'escape') send({ type: 'key', key: k }); return }
    e.stopImmediatePropagation()
    if (!edit) {
      if (sel?.id && (k === 'delete' || k === 'backspace')) { e.preventDefault(); then(() => op({ op: 'remove', id: sel.id })) } else if (k === 'escape') select(null)
      return
    }
    if (k === 'escape') { e.preventDefault(); then(commit) } else if (ctrl && ['b', 'i', 'u'].includes(k)) pass()
    else if (k === 'enter' && !e.isComposing) {
      e.preventDefault()
      if (edit.el.nodeName !== 'LI' || e.shiftKey) document.execCommand('insertLineBreak')
      else then(async () => { // thêm một gạch đầu dòng mới
        await commit()
        await op({ op: 'duplicate', id: sel.id })
        await op({ op: 'inner', id: sel.id, tree: [{ tag: 'br' }] })
        sel.kind = 'text'
        await startEdit(sel.el, sel.id)
      })
    } else if (k === ' ' && edit.el.closest('button,summary,label,a')) { e.preventDefault(); document.execCommand('insertText', false, ' ') }
  }, true)
  for (const t of ['keyup', 'keypress']) window.addEventListener(t, e => {
    if (mode !== 'edit') return
    e.stopImmediatePropagation()
    if (t === 'keyup' && e.key === ' ') e.preventDefault()
  }, true)
  window.addEventListener('input', e => { if (edit) { e.stopImmediatePropagation(); send({ type: 'typing', on: true }) } }, true)
  document.addEventListener('selectionchange', () => { if (edit) report() })
  window.addEventListener('paste', e => {
    if (mode !== 'edit') return
    e.preventDefault(); e.stopImmediatePropagation()
    const f = [...e.clipboardData.files].find(x => x.type.startsWith('image/'))
    if (f) f.arrayBuffer().then(b => send({ type: 'image', mime: f.type, data: new Uint8Array(b) }))
    else if (edit) document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\r/g, ''))
  }, true)
  for (const t of ['dragover', 'drop', 'dragstart']) window.addEventListener(t, e => {
    e.preventDefault(); e.stopImmediatePropagation()
    if (t === 'drop') for (const f of e.dataTransfer.files) { const p = webUtils.getPathForFile(f); if (p) send({ type: 'dropFile', path: p }) }
  }, true)
  window.addEventListener('DOMContentLoaded', () => { sel = edit = null; send({ type: 'loaded' }) })
}
