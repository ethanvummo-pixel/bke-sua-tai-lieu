const { contextBridge, ipcRenderer, webUtils } = require('electron')

if (process.isMainFrame) {
  const call = name => (...a) => ipcRenderer.invoke(name, ...a)
  contextBridge.exposeInMainWorld('bke', {
    ready: call('ready'), agent: call('agent'), open: call('open'), save: call('save'), saveAs: call('saveAs'), restore: call('restore'),
    exportAs: call('export'), openOutside: call('openOutside'), pickImage: call('pickImage'), fullscreen: call('fullscreen'),
    pdfPage: call('pdf:page'), pdfOp: call('pdf:op'), typing: call('typing'),
    checkUpdate: call('update:check'), installUpdate: call('update:install'),
    onUpdate: fn => ipcRenderer.on('update', (_e, s) => fn(s)),
    pathOf: f => webUtils.getPathForFile(f),
    onState: fn => ipcRenderer.on('state', (_e, s) => fn(s)),
    onEvent: fn => ipcRenderer.on('agent:event', (_e, s) => fn(s)),
  })
} else if (location.protocol === 'bke-doc:' && window.parent === window.top) {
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
    root.append(d)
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
  let drawn = false
  const draw = () => {
    if (mode === 'edit' && (sel || hover || drawn)) {
      if (!host.isConnected) document.documentElement?.append(host)
      put(hoverBox, hover !== sel?.el ? hover : null, 1)
      const r = put(selBox, sel?.el, 3)
      const canSize = r && sel.id && !edit && (sel.kind === 'image' || sel.kind === 'box')
      css(grip, { display: canSize ? 'block' : 'none', left: (r?.right ?? 0) - 7 + 'px', top: (r?.bottom ?? 0) - 7 + 'px' })
      const canMove = r && sel.id && sel.kind !== 'svgtext'
      css(mover, { display: canMove ? 'block' : 'none', left: Math.max(0, (r?.left ?? 0) - 3) + 'px', top: (r && r.top < 31 ? Math.min(r.bottom + 3, innerHeight - 28) : (r?.top ?? 0) - 31) + 'px' })
      const c = r && sel.click?.isConnected && !drag && !move ? sel.click.getBoundingClientRect() : null
      if (c) css(tap, { left: Math.max(4, Math.min(c.left, innerWidth - 150)) + 'px', top: (c.bottom + 46 < innerHeight ? c.bottom + 8 : c.top - 78) + 'px' })
      css(tap, { display: c ? 'block' : 'none' })
      drawn = !!(sel || hover)
    } else if (drawn) { for (const b of [hoverBox, selBox, grip, mover, tap]) css(b, { display: 'none' }); drawn = false }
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
        color: hex(svg ? c.fill : c.color), bg: hex(getComputedStyle(sel.el).backgroundColor), text: svg ? sel.el.textContent.trim() : undefined,
      },
    })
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
  async function op(o) {
    const r = await call('html:op', o), p = r.patch
    if (p) {
      const el = p.type !== 'reload' && byId(p.id)
      if (!el) { location.reload(); return r }
      if (p.type === 'inner') el.innerHTML = p.html
      else for (const [k, v] of Object.entries(p.set)) putBack(el, k, v)
    }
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

  const cmds = {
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
    redo: async () => {
      if (edit && document.queryCommandEnabled('redo')) { document.execCommand('redo'); return }
      await commit(); await op({ op: 'redo' })
    },
    snapshot: async () => { await commit(); return snapshot() },
  }
  ipcRenderer.on('agent', (_e, { n, msg }) => {
    const reply = res => ipcRenderer.send('agent:reply', { n, res })
    queue = queue.then(() => cmds[msg.cmd](msg)).then(r => reply(['snapshot', 'colors'].includes(msg.cmd) ? r : { ok: true }), e => reply({ error: e.message }))
  })

  // ---- Chuột ----
  const mine = e => e.composedPath().includes(host)
  const elOf = e => (e.target.nodeType === 1 ? e.target : e.target.parentElement)
  for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'touchstart', 'touchend', 'submit', 'contextmenu']) {
    window.addEventListener(t, e => {
      if (!e.isTrusted || mine(e)) return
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
      const pt = [e.clientX, e.clientY]
      then(async () => {
        await commit()
        const x = target(n.isConnected ? n : document.elementFromPoint(...pt) || document.body)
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

  grip.addEventListener('pointerdown', e => {
    e.preventDefault()
    const r = sel.el.getBoundingClientRect()
    drag = { x: e.clientX, y: e.clientY, w: r.width, h: r.height, style: sel.el.getAttribute('style'), el: sel.el, id: sel.id, img: sel.kind === 'image' }
    grip.setPointerCapture(e.pointerId)
  })
  grip.addEventListener('pointermove', e => {
    if (!drag) return
    const w = Math.max(16, drag.w + e.clientX - drag.x), h = drag.img ? (w * drag.h) / drag.w : Math.max(16, drag.h + e.clientY - drag.y)
    drag.size = { width: Math.round(w) + 'px', height: Math.round(h) + 'px', 'max-width': 'none' }
    for (const k in drag.size) drag.el.style.setProperty(k, drag.size[k])
  })
  grip.addEventListener('pointerup', () => {
    const d = drag
    drag = null
    if (!d?.size) return
    putBack(d.el, 'style', d.style)
    then(() => op({ op: 'style', id: d.id, style: d.size }))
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
  mover.addEventListener('pointerdown', e => {
    e.preventDefault()
    const c = getComputedStyle(sel.el), abs = /absolute|fixed/.test(c.position), v = s => parseFloat(s) || 0
    move = { x: e.clientX, y: e.clientY, el: sel.el, id: sel.id, style: sel.el.getAttribute('style'), left: v(c.left), top: v(c.top), abs, pos: c.position }
    mover.setPointerCapture(e.pointerId)
    hover = null
  })
  mover.addEventListener('pointermove', e => {
    if (!move) return
    const dx = e.clientX - move.x, dy = e.clientY - move.y
    if (!move.to && Math.hypot(dx, dy) < 3) return
    move.to = { left: Math.round(move.left + dx) + 'px', top: Math.round(move.top + dy) + 'px' }
    if (move.abs) Object.assign(move.to, { right: 'auto', bottom: 'auto' }); else if (move.pos === 'static') move.to.position = 'relative'
    for (const k in move.to) move.el.style.setProperty(k, move.to[k])
  })
  mover.addEventListener('pointerup', () => {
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
    if ((ctrl && ['s', 'o', 'z', 'y'].includes(k)) || k === 'f5' || k === 'f11') return pass()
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
    const f = t === 'drop' && e.dataTransfer.files[0], p = f && webUtils.getPathForFile(f)
    if (p) send({ type: 'dropFile', path: p })
  }, true)
  window.addEventListener('DOMContentLoaded', () => { sel = edit = null; send({ type: 'loaded' }) })
}
