// Bộ sửa HTML. Bản đang làm việc là mã nguồn gốc có chèn thêm mã số cho từng phần tử.
// Mọi lệnh chỉ thay đúng đoạn mã liên quan; khi lưu thì bỏ mã số, phần còn lại y nguyên.
import { parse } from 'parse5'
import { recode } from './vietnamese.mjs'
import { outline, applyItems, listAround, label, tidyPicks } from './outline.mjs'

export const ATTR = 'data-bke-id'
const STRIP = new RegExp(` ${ATTR}="\\d+"`, 'g')
const RAW_TEXT = new Set(['script', 'style', 'template', 'noscript'])
const NEW_TAGS = new Set(['span', 'b', 'strong', 'i', 'em', 'u', 's', 'br', 'div', 'p', 'a', 'li', 'sub', 'sup', 'font'])
const VOID = new Set(['br', 'img', 'hr', 'input', 'wbr'])
// Chèn vào bên trong các ô này thay vì phía sau chúng
const INSERT_INSIDE = new Set(['td', 'th', 'li', 'body'])

const GRID_ID = 'bke-cot'

export const strip = s => s.replace(STRIP, '')
export const escText = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u00a0/g, '&nbsp;')
export const escAttr = t => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;')

export function parseStyle(css) {
  const out = []
  let depth = 0, quote = '', cur = ''
  for (const ch of css || '') {
    if (quote) { if (ch === quote) quote = '' }
    else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === ';' && !depth) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  out.push(cur)
  return out.map(s => s.trim()).filter(Boolean).map(s => {
    const i = s.indexOf(':')
    return i < 0 ? [s, ''] : [s.slice(0, i).trim(), s.slice(i + 1).trim()]
  })
}

export function mergeStyle(css, changes) {
  let list = parseStyle(css)
  for (const [k, v] of Object.entries(changes)) {
    list = list.filter(([n]) => n.toLowerCase() !== k)
    if (v !== null && v !== '') list.push([k, v])
  }
  return list.map(([k, v]) => `${k}:${v}`).join(';')
}

function walk(node, fn, parent = null) {
  fn(node, parent)
  for (const c of node.childNodes || []) walk(c, fn, node)
}

function elements(src) {
  const list = []
  walk(parse(src, { sourceCodeLocationInfo: true }), (n, p) => {
    if (n.tagName && n.sourceCodeLocation) {
      const l = n.sourceCodeLocation
      list.push({ node: n, parent: p, tag: n.tagName, start: l.startTag || l, end: l.endTag, from: l.startOffset, to: l.endOffset })
    }
  })
  return list
}

export class HtmlDoc {
  constructor(source) {
    this.next = 1
    this.undoStack = []
    this.redoStack = []
    this.s = this.#number(source)
    this.saved = this.s
  }

  get source() { return strip(this.s) }
  get dirty() { return this.s !== this.saved }
  markSaved() { this.saved = this.s }

  // Gắn mã số cho phần tử chưa có
  #number(src) {
    const at = new Map()
    for (const e of elements(src)) {
      if (e.node.attrs.some(a => a.name === ATTR)) continue
      const m = /^<[^\s/>]+/.exec(src.slice(e.start.startOffset, e.start.endOffset))
      if (m) at.set(e.start.startOffset + m[0].length, true)
    }
    let out = '', last = 0
    for (const pos of [...at.keys()].sort((a, b) => a - b)) {
      out += src.slice(last, pos) + ` ${ATTR}="${this.next++}"`
      last = pos
    }
    return out + src.slice(last)
  }

  #index(src = this.s) {
    if (this.cache?.src === src) return this.cache.map
    const map = new Map()
    for (const e of elements(src)) {
      const id = e.node.attrs.find(a => a.name === ATTR)?.value
      if (id && !map.has(id)) map.set(id, { ...e, id, innerFrom: e.start.endOffset, innerTo: e.end ? e.end.startOffset : e.to })
    }
    this.cache = { src, map }
    return map
  }

  #get(id) {
    const e = this.#index().get(String(id))
    if (!e) throw new Error('Không tìm thấy phần tử trong file gốc')
    return e
  }

  has(id) { return this.#index().has(String(id)) }

  // Chữ nằm sẵn trong file của một phần tử, để so với chữ đang hiển thị
  textOf(id) {
    const e = this.#index().get(String(id))
    if (!e) return null
    let t = ''
    const rec = n => {
      if (n.nodeName === '#text') t += n.value
      else if (!RAW_TEXT.has(n.tagName)) (n.childNodes || []).forEach(rec)
    }
    rec(e.node)
    return t
  }

  // Khối chữ mà Trợ lý AI sẽ làm việc khi đang chọn phần tử này
  scope(id, whole) {
    if (!this.textOf(id)?.trim()) return null
    const map = outline(this.s)
    for (let e = this.#index().get(String(id)); e; e = this.#index().get(this.#attrOf(e.parent))) {
      if (!map.has(+e.id)) continue
      const at = whole ? listAround(map, +e.id) : +e.id
      return { id: at, label: label(map.get(at)) }
    }
    return null
  }

  // Nhiều chỗ chọn cùng lúc, đã bỏ chỗ trùng nhau
  scopes(ids, whole) {
    const map = outline(this.s)
    return tidyPicks(map, ids.map(id => this.scope(id, whole)?.id)).map(id => ({ id, label: label(map.get(id)) }))
  }

  #startTag(e, changes) {
    const base = e.start.startOffset
    let tag = this.s.slice(base, e.start.endOffset)
    const locs = e.start.attrs || e.node.sourceCodeLocation.attrs || {}
    const cuts = []
    let add = ''
    for (const [name, value] of Object.entries(changes)) {
      const l = locs[name]
      const text = value === null ? '' : `${name}="${escAttr(value)}"`
      if (l) {
        let from = l.startOffset - base
        if (value === null) while (/\s/.test(tag[from - 1])) from--
        cuts.push([from, l.endOffset - base, text])
      } else if (value !== null) add += ' ' + text
    }
    cuts.sort((a, b) => b[0] - a[0])
    for (const [a, b, t] of cuts) tag = tag.slice(0, a) + t + tag.slice(b)
    if (add) {
      const m = /^<[^\s/>]+/.exec(tag)[0].length
      tag = tag.slice(0, m) + add + tag.slice(m)
    }
    return tag
  }

  #cuts(list) {
    let s = this.s
    for (const [a, b, t] of list.sort((x, y) => y[0] - x[0])) s = s.slice(0, a) + t + s.slice(b)
    return s
  }

  #attr(e, name) { return e.node.attrs.find(a => a.name === name)?.value }

  // Dựng lại mã từ cây chữ đang sửa, tận dụng mã gốc của mọi phần tử cũ
  #fromTree(list, owner, used) {
    const originals = owner ? owner.node.childNodes.filter(n => n.nodeName === '#text' && n.sourceCodeLocation) : []
    return list.map(n => {
      if (typeof n === 'string') {
        const i = originals.findIndex(o => o.value === n)
        if (i >= 0) {
          const l = originals.splice(i, 1)[0].sourceCodeLocation
          return this.s.slice(l.startOffset, l.endOffset)
        }
        return escText(n)
      }
      if (n.comment !== undefined) return `<!--${n.comment.replace(/--+>?/g, '')}-->`
      if (n.id !== undefined) {
        const e = this.#index().get(String(n.id))
        if (!e) return n.c ? this.#fromTree(n.c, null, used) : ''
        const copy = used.has(n.id)
        used.add(n.id)
        const fix = s => (copy ? strip(s) : s)
        if (n.raw) return fix(this.s.slice(e.from, e.to))
        const start = this.#startTag(e, n.style !== undefined ? { style: n.style || null } : {})
        const end = e.end ? this.s.slice(e.end.startOffset, e.end.endOffset) : VOID.has(e.tag) ? '' : `</${e.tag}>`
        return fix(start) + this.#fromTree(n.c || [], e, used) + end
      }
      const inner = this.#fromTree(n.c || [], null, used)
      if (!NEW_TAGS.has(n.tag)) return inner
      const attrs = ['style', 'color', 'href'].filter(k => n.a?.[k] && !/^\s*javascript:/i.test(n.a[k])).map(k => ` ${k}="${escAttr(n.a[k])}"`).join('')
      return VOID.has(n.tag) ? `<${n.tag}${attrs}>` : `<${n.tag}${attrs}>${inner}</${n.tag}>`
    }).join('')
  }

  #siblings(e) {
    const skip = new Set(['script', 'style', 'link', 'meta', 'template'])
    const map = this.#index()
    return (e.parent?.childNodes || [])
      .filter(n => n.tagName && !skip.has(n.tagName))
      .map(n => map.get(n.attrs.find(a => a.name === ATTR)?.value)).filter(Boolean)
  }

  // Trả về { patch, select }: patch để cập nhật trang đang xem, select là phần tử nên chọn tiếp
  run(op) {
    const before = this.s
    let next = before, select = op.id ?? null
    const splice = (a, b, t) => before.slice(0, a) + t + before.slice(b)
    const replaceStart = (e, ch) => splice(e.start.startOffset, e.start.endOffset, this.#startTag(e, ch))
    switch (op.op) {
      case 'inner': {
        const e = this.#get(op.id)
        const old = before.slice(e.innerFrom, e.innerTo)
        let inner = this.#fromTree(op.tree, e, new Set([op.id]))
        // Trình duyệt bỏ khoảng trắng thừa ở hai đầu khi gõ; trả lại cách xuống dòng của mã gốc
        const head = /^\s*\n\s*/.exec(old)?.[0], tail = /\s*\n\s*$/.exec(old)?.[0]
        if (old.trim() && head && !/^\s/.test(inner)) inner = head + inner
        if (old.trim() && tail && !/\s$/.test(inner)) inner += tail
        next = splice(e.innerFrom, e.innerTo, inner)
        break
      }
      case 'text': {
        const e = this.#get(op.id)
        next = splice(e.innerFrom, e.innerTo, escText(op.text))
        break
      }
      case 'style': {
        const e = this.#get(op.id)
        next = replaceStart(e, { style: mergeStyle(this.#attr(e, 'style'), op.style) || null })
        break
      }
      case 'image': {
        const e = this.#get(op.id)
        if (e.tag === 'img') {
          next = replaceStart(e, { src: op.src, srcset: null, sizes: null, style: mergeStyle(this.#attr(e, 'style'), op.style || {}) || null })
        } else {
          const style = mergeStyle('', op.style || {})
          next = splice(e.from, e.to, `<img src="${escAttr(op.src)}" alt="" style="${escAttr(style)}">`)
          select = null
        }
        break
      }
      case 'remove': {
        const e = this.#get(op.id)
        if (['html', 'head', 'body'].includes(e.tag)) throw new Error('Không xóa được toàn bộ trang')
        next = splice(e.from, e.to, '')
        select = null
        break
      }
      case 'duplicate': {
        const e = this.#get(op.id)
        if (['html', 'head', 'body'].includes(e.tag)) throw new Error('Không nhân đôi được toàn bộ trang')
        next = splice(e.to, e.to, strip(before.slice(e.from, e.to)))
        break
      }
      case 'move': {
        const e = this.#get(op.id)
        const sib = this.#siblings(e), i = sib.findIndex(x => x.id === e.id), o = sib[i + op.dir]
        if (!o) return { patch: null, select, edge: true }
        const [a, b] = op.dir < 0 ? [o, e] : [e, o]
        next = before.slice(0, a.from) + before.slice(b.from, b.to) + before.slice(a.to, b.from) + before.slice(a.from, a.to) + before.slice(b.to)
        break
      }
      case 'insert': {
        let e = this.#get(op.id)
        while (['tr', 'tbody', 'thead', 'tfoot', 'colgroup', 'caption'].includes(e.tag) && e.parent?.attrs) e = this.#get(this.#attrOf(e.parent))
        const pos = INSERT_INSIDE.has(e.tag) ? e.innerTo : e.to
        next = splice(pos, pos, op.html)
        break
      }
      // Đổi kiểu nhiều phần tử trong một lần hoàn tác
      case 'multi': {
        next = this.#cuts(op.items.map(x => { const e = this.#get(x.id); return [e.start.startOffset, e.start.endOffset, this.#startTag(e, { style: mergeStyle(this.#attr(e, 'style'), x.style) || null })] }))
        break
      }
      case 'retext': {
        const cuts = []
        for (const x of op.items) {
          const e = this.#get(x.id)
          for (const n of e.node.childNodes) if (n.nodeName === '#text' && n.sourceCodeLocation) {
            const t = recode(n.value, x.how, x.font)
            if (t !== n.value) cuts.push([n.sourceCodeLocation.startOffset, n.sourceCodeLocation.endOffset, escText(t)])
          }
          if (x.style) cuts.push([e.start.startOffset, e.start.endOffset, this.#startTag(e, { style: mergeStyle(this.#attr(e, 'style'), x.style) || null })])
        }
        next = this.#cuts(cuts)
        break
      }
      case 'resources': {
        const cuts = [], byId = new Map()
        for (const x of op.items) byId.set(x.id, { ...byId.get(x.id), ...x })
        for (const x of byId.values()) {
          const e = this.#get(x.id)
          if (x.html !== undefined) cuts.push([e.from, e.to, x.html])
          else {
            if (x.attrs) cuts.push([e.start.startOffset, e.start.endOffset, this.#startTag(e, x.attrs)])
            if (x.inner !== undefined) cuts.push([e.innerFrom, e.innerTo, x.inner])
          }
        }
        next = this.#cuts(cuts)
        break
      }
      // Bề rộng các cột của bảng, tính theo phần trăm
      case 'cols': {
        const e = this.#get(op.id), old = e.node.childNodes.filter(n => n.tagName === 'colgroup' && n.sourceCodeLocation)
        const cap = e.node.childNodes.find(n => n.tagName === 'caption' && n.sourceCodeLocation), at = old[0]?.sourceCodeLocation.startOffset ?? cap?.sourceCodeLocation.endOffset ?? e.innerFrom
        const cuts = old.map((n, k) => [n.sourceCodeLocation.startOffset, n.sourceCodeLocation.endOffset, k ? '' : this.#colgroup(op.widths)])
        if (!old.length) cuts.push([at, at, this.#colgroup(op.widths)])
        cuts.push([e.start.startOffset, e.start.endOffset, this.#startTag(e, { style: mergeStyle(this.#attr(e, 'style'), op.style) })])
        next = this.#cuts(cuts)
        break
      }
      // Chia lại cột của lưới ô, chỉ khi màn hình đủ rộng để điện thoại vẫn tự xếp dọc
      case 'grid': {
        const list = op.ids.map(id => this.#get(id)), map = this.#index(), kept = [...map.values()].find(e => e.tag === 'style' && this.#attr(e, 'id') === GRID_ID)
        let css = kept ? before.slice(kept.innerFrom, kept.innerTo) : ''
        const classes = e => (this.#attr(e, 'class') || '').split(/\s+/).filter(Boolean), own = classes(list[0]).find(c => /^bke-cot-\d+$/.test(c))
        const name = own && list.every(e => classes(e).includes(own)) ? own : 'bke-cot-' + (Math.max(0, ...[...css.matchAll(/\.bke-cot-(\d+)/g)].map(m => +m[1])) + 1)
        css = css.split('\n').filter(l => l && !l.includes(`.${name}{`)).concat(`@media(min-width:${op.min}px){.${name}{grid-template-columns:${op.columns}!important}}`).join('\n')
        const cuts = list.map(e => [e.start.startOffset, e.start.endOffset, this.#startTag(e, { class: [...classes(e).filter(c => !/^bke-cot-\d+$/.test(c)), name].join(' ') })])
        if (kept) cuts.push([kept.innerFrom, kept.innerTo, css])
        else {
          const head = [...map.values()].find(e => e.tag === 'head'), at = head ? head.innerTo : list[0].from
          cuts.push([at, at, `<style id="${GRID_ID}">${css}</style>`])
        }
        next = this.#cuts(cuts)
        break
      }
      case 'ai': next = applyItems(before, op.items, outline(before)); break
      case 'charset': {
        const head = [...this.#index().values()].find(e => e.tag === 'head'), at = head ? head.innerFrom : /^\s*(<!doctype[^>]*>)?/i.exec(before)[0].length
        next = splice(at, at, '<meta charset="utf-8">')
        break
      }
      case 'undo': case 'redo': {
        const [from, to] = op.op === 'undo' ? [this.undoStack, this.redoStack] : [this.redoStack, this.undoStack]
        if (!from.length) return { patch: null, select: null, empty: true }
        for (let k = op.n || 1; k > 0 && from.length; k--) { to.push(this.s); this.s = from.pop() }
        return { patch: this.#patch(before, this.s), select: null }
      }
      default: throw new Error('Lệnh không hỗ trợ: ' + op.op)
    }
    const firstNew = this.next
    next = this.#number(next)
    if (next === before) return { patch: null, select }
    this.undoStack.push(before)
    if (this.undoStack.length > 300) this.undoStack.shift()
    this.redoStack = []
    this.s = next
    if (op.op === 'insert' || op.op === 'duplicate' || (op.op === 'image' && select === null)) select = String(firstNew)
    if (op.op === 'ai') return { select: null, ...this.#aiPatch(op.items, firstNew) }
    return { patch: this.#patch(before, next), select }
  }

  // Chỉ động vào đúng các khối AI sửa hoặc thêm, trang không bị nạp lại
  #aiPatch(items, firstNew) {
    const map = this.#index(), list = [], touched = [], edited = new Set(items.filter(v => v.loai === 'sua').map(v => String(v.khoi))), fresh = n => +this.#attrOf(n) >= firstNew
    for (const e of map.values()) {
      if (edited.has(e.id)) { list.push({ type: 'inner', id: e.id, html: this.s.slice(e.innerFrom, e.innerTo) }); touched.push(e.id) }
      if (!fresh(e.node) || fresh(e.parent)) continue
      const around = e.parent.childNodes.filter(n => n.tagName)
      list.push({ type: 'after', id: this.#attrOf(around[around.indexOf(e.node) - 1]), html: this.s.slice(e.from, e.to) })
      touched.push(e.id)
    }
    return { patch: { type: 'many', list }, touched }
  }

  #colgroup(widths) { return `<colgroup>${widths.map(w => `<col style="width:${w}%">`).join('')}</colgroup>` }
  // Những gì trang phải lấy từ Internet
  external() {
    const web = u => (/^(https?:)?\/\//i.test(u || '') ? u.replace(/^\/\//, 'https://') : null), out = []
    for (const e of this.#index().values()) {
      const a = Object.fromEntries(e.node.attrs.map(x => [x.name, x.value])), text = () => e.node.childNodes.map(n => n.value || '').join('')
      if (e.tag === 'script' && web(a.src)) out.push({ id: e.id, kind: 'script', url: web(a.src), later: 'defer' in a || 'async' in a || a.type === 'module' })
      else if (e.tag === 'link' && web(a.href)) {
        const rel = (a.rel || '').toLowerCase()
        if (/\bstylesheet\b/.test(rel)) out.push({ id: e.id, kind: 'css', url: web(a.href), media: a.media })
        else if (/preconnect|dns-prefetch|preload|prefetch/.test(rel)) out.push({ id: e.id, kind: 'hint', url: web(a.href) })
      } else if (e.tag === 'img' && web(a.src)) out.push({ id: e.id, kind: 'image', url: web(a.src) })
      else if (e.tag === 'style' && /(url\(\s*["']?|@import\s+["'])https?:/i.test(text())) out.push({ id: e.id, kind: 'style', text: text() })
      if (a.style && /url\(\s*["']?https?:/i.test(a.style)) out.push({ id: e.id, kind: 'attr', text: a.style })
    }
    return out
  }

  // Có chữ ngoài tiếng Anh mà không khai báo bảng mã thì Chrome dễ hiện sai dấu
  get needsCharset() {
    if (this.bom || !/[^\x00-\x7f]/.test(this.s)) return false
    for (const e of this.#index().values()) if (e.tag === 'meta' && (this.#attr(e, 'charset') || /charset=/i.test(this.#attr(e, 'content') || ''))) return false
    return true
  }

  #attrOf(node) { return node?.attrs?.find(a => a.name === ATTR)?.value }

  #fine(A, B, b) {
    if (A.size !== B.size || [...A.keys()].join() !== [...B.keys()].join()) return null
    const list = [], words = e => e.node.childNodes.filter(n => n.nodeName === '#text').map(n => n.value).join('\0')
    let skip = -1
    for (const [id, x] of A) {
      const y = B.get(id)
      if (y.from < skip) continue
      const set = {}, old = Object.fromEntries(x.node.attrs.map(t => [t.name, t.value])), now = Object.fromEntries(y.node.attrs.map(t => [t.name, t.value]))
      for (const k of Object.keys(now)) if (now[k] !== old[k]) set[k] = now[k]
      for (const k of Object.keys(old)) if (!(k in now)) set[k] = null
      if (Object.keys(set).length) list.push({ type: 'attrs', id, set })
      if (words(x) !== words(y)) {
        if (RAW_TEXT.has(x.tag)) return null
        list.push({ type: 'inner', id, html: b.slice(y.innerFrom, y.innerTo) }); skip = y.innerTo
      }
    }
    return list
  }

  // Tìm phần tử nhỏ nhất bao trọn chỗ khác nhau giữa hai bản
  #patch(a, b) {
    if (a === b) return null
    // Phần chia cột nằm ở đầu file: thay riêng để trang không phải nạp lại
    const grid = src => { const e = [...this.#index(src).values()].find(x => x.tag === 'style' && this.#attr(x, 'id') === GRID_ID); return { id: e?.id, text: e ? src.slice(e.innerFrom, e.innerTo) : '', rest: e ? src.slice(0, e.from) + src.slice(e.to) : src } }
    const ga = grid(a), gb = grid(b)
    if (ga.text !== gb.text) {
      const rest = this.#patch(ga.rest, gb.rest)
      return rest?.type === 'reload' ? rest : { type: 'many', list: [...(rest ? [rest] : []), { type: 'style', id: gb.id || ga.id, name: GRID_ID, text: gb.text }] }
    }
    const A = new Map(this.#index(a)), B = this.#index(b)
    let p = 0
    const min = Math.min(a.length, b.length)
    while (p < min && a[p] === b[p]) p++
    let q = 0
    while (q < min - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++
    const ea = a.length - q, eb = b.length - q
    let best = null
    for (const [id, x] of A) {
      const y = B.get(id)
      if (!y) continue
      if (x.innerFrom <= p && ea <= x.innerTo && y.innerFrom <= p && eb <= y.innerTo) {
        if (!best || x.innerTo - x.innerFrom <= best.size) best = { type: 'inner', id, size: x.innerTo - x.innerFrom, html: b.slice(y.innerFrom, y.innerTo) }
      }
      if (x.start.startOffset < p && ea <= x.start.endOffset && y.start.startOffset < p && eb <= y.start.endOffset) {
        const set = {}, old = Object.fromEntries(x.node.attrs.map(t => [t.name, t.value])), now = Object.fromEntries(y.node.attrs.map(t => [t.name, t.value]))
        for (const k of Object.keys(now)) if (now[k] !== old[k]) set[k] = now[k]
        for (const k of Object.keys(old)) if (!(k in now)) set[k] = null
        return { type: 'attrs', id, set }
      }
    }
    // Nhiều chỗ sửa rải rác: vá từng chỗ để không làm mất trạng thái của trang
    if (!best || best.size > 1500 || ['html', 'head', 'body'].includes(A.get(best.id).tag)) { const list = this.#fine(A, B, b); if (list) return { type: 'many', list } }
    if (!best || ['html', 'head', 'body'].includes(A.get(best.id).tag)) return { type: 'reload' }
    return { type: 'inner', id: best.id, html: best.html }
  }
}
