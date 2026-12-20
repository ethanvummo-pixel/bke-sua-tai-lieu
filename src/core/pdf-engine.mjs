// Bộ sửa PDF. Sửa thẳng trên trang: xóa thật chữ cũ, ghi chữ mới, phần còn lại giữ nguyên.
import fs from 'node:fs'
import * as mupdf from 'mupdf'
import { faceForPdf, pickFace, cleanName, pdfFamily } from './fonts.mjs'
import { oldKind, recode, tidy } from './vietnamese.mjs'
import { findDo, mul, inv, num, unitBox } from './pdf-content.mjs'
import { toReaderHtml } from './pdf-reader.mjs'

const RGB = mupdf.ColorSpace.DeviceRGB
const EMOJI = /\p{Extended_Pictographic}|[\ufe0f\u200d\u{1f1e6}-\u{1f1ff}]/u
const FALLBACK = ['Segoe UI', 'Segoe UI Symbol', 'Arial', 'Times New Roman']
const bytes = s => new Uint8Array(Buffer.from(s, 'latin1'))
const latin = buf => Buffer.from(buf.asUint8Array()).toString('latin1')
const rgb = c => (c.length === 1 ? [c[0], c[0], c[0]] : c.length === 3 ? c : [0, 1, 2].map(i => (1 - c[i]) * (1 - c[3])))
const hex = c => '#' + rgb(c).map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('')
const unhex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
const touch = (a, b) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5
const sameStyle = (a, b) => a.font === b.font && a.size === b.size && a.color === b.color && a.family === b.family && a.bold === b.bold && a.italic === b.italic

export class PdfDoc {
  constructor(data) {
    mupdf.emptyStore()
    this.base = data
    this.doc = mupdf.Document.openDocument(data, 'application/pdf')
    if (this.doc.needsPassword()) throw new Error('File PDF này có mật khẩu. Hãy gỡ mật khẩu rồi mở lại.')
    this.fonts = new Map(); this.refs = new Map(); this.fontRound = new Map(); this.pages = new Map()
    this.rev = 0; this.depth = 0; this.ahead = 0; this.savedAt = 0; this.missing = new Set(); this.touchedFonts = false
    // Sổ thao tác: thư viện không hoàn tác được qua một lần lưu, nên phải tự chạy lại khi cần
    this.log = []; this.floor = 0; this.redoable = 0; this.replaying = false
    this.doc.enableJournal()
  }

  get dirty() { return this.depth !== this.savedAt }
  get count() { return this.doc.countPages() }
  get signed() {
    const f = this.doc.getTrailer().get('Root').get('AcroForm')
    return !f.isNull() && f.get('SigFlags').isNumber() && (f.get('SigFlags').asNumber() & 1) === 1
  }

  info() {
    const pages = []
    for (let i = 0; i < this.count; i++) pages.push(this.#size(i))
    return { pages, signed: this.signed, rev: this.rev }
  }

  #withPage(i, fn) {
    const p = this.doc.loadPage(i)
    try { return fn(p) } finally { p.destroy() }
  }
  #size(i) { return this.#withPage(i, p => { const b = p.getBounds(); return { w: b[2] - b[0], h: b[3] - b[1] } }) }

  render(i, scale) {
    return this.#withPage(i, p => {
      const pix = p.toPixmap(mupdf.Matrix.scale(scale, scale), RGB, false, true)
      const out = Buffer.from(pix.asPNG()); pix.destroy()
      return out
    })
  }

  // Cắt một vùng trên trang thành ảnh gọn (PNG hoặc JPEG tùy bên nào nhẹ hơn)
  crop(i, box = null, scale = 2) {
    return this.#withPage(i, p => {
      const pb = p.getBounds()
      const b = box ? [Math.max(pb[0], box[0]), Math.max(pb[1], box[1]), Math.min(pb[2], box[2]), Math.min(pb[3], box[3])] : pb
      const x0 = Math.floor(b[0] * scale), y0 = Math.floor(b[1] * scale)
      const x1 = Math.max(x0 + 1, Math.ceil(b[2] * scale)), y1 = Math.max(y0 + 1, Math.ceil(b[3] * scale))
      const pix = new mupdf.Pixmap(RGB, [x0, y0, x1, y1], false)
      pix.clear(255)
      const dev = new mupdf.DrawDevice(mupdf.Matrix.scale(scale, scale), pix)
      p.run(dev, mupdf.Matrix.identity)
      dev.close(); dev.destroy()
      const png = pix.asPNG(), jpg = pix.asJPEG(84, false)
      const [type, raw] = png.length <= jpg.length ? ['png', png] : ['jpeg', jpg]
      const data = Buffer.from(raw)
      pix.destroy()
      return { type, data, w: x1 - x0, h: y1 - y0 }
    })
  }

  // Mọi thứ bấm được trên trang: đoạn chữ và hình
  items(i) {
    const c = this.pages.get(i)
    if (c) return c
    const r = this.#withPage(i, p => ({ texts: this.#paras(p), images: this.#images(p) }))
    this.pages.set(i, r)
    return r
  }

  view(i) {
    const { texts, images } = this.items(i)
    return {
      rev: this.rev,
      texts: texts.map((t, n) => ({ n, track: t.track, box: t.box, text: t.text, size: t.style.size, color: t.style.color, bold: t.style.bold, italic: t.style.italic, family: t.style.shown, align: t.align, multi: t.lines.length > 1, leading: t.leading, old: t.old })),
      images: images.map((m, n) => ({ n, box: m.box })),
    }
  }

  isScan() {
    for (let i = 0; i < Math.min(this.count, 3); i++) { const t = this.items(i); if (t.texts.length || !t.images.length) return false }
    return this.count > 0
  }

  #segments(page) {
    // Chỉ lấy dấu cách có thật; chỗ thiếu thì tự thêm theo khoảng hở, vì chữ giãn rất dễ bị đoán nhầm
    const st = page.toStructuredText('preserve-whitespace,inhibit-spaces')
    // Bộ duyệt ký tự cắt mất phần cao của biểu tượng, nên lấy mã ký tự đầy đủ từ JSON
    const full = JSON.parse(st.asJSON()).blocks.filter(b => b.type === 'text').flatMap(b => b.lines).map(l => [...l.text])
    const segs = []
    let block = -1, ln = -1, chars = [], flat = true
    st.walk({
      beginTextBlock: () => { block++ },
      beginLine: (b, w, d) => { ln++; chars = []; flat = !w && Math.abs(d[1]) < 0.01 && d[0] > 0 },
      onChar: (c, o, f, size, q, color) => {
        const name = f.getName()
        chars.push({ c, x: o[0], y: o[1], r: Math.max(q[2], q[6]), top: Math.min(q[1], q[3]), bottom: Math.max(q[5], q[7]), name, size: +size.toFixed(2), color: hex(color), bold: f.isBold() || /bold|black|heavy/i.test(name), italic: f.isItalic() || /italic|oblique/i.test(name) })
      },
      endLine: () => {
        if (!flat) return
        const cps = full[ln]
        if (cps?.length === chars.length) chars.forEach((c, k) => { c.c = cps[k] })
        let cur = [], skipped = false
        const flush = end => {
          while (cur.length && /\s/.test(cur[0].c)) cur.shift()
          while (cur.length && /\s/.test(cur.at(-1).c)) cur.pop()
          if (cur.length) segs.push({ block, ln, chars: cur, from: !skipped && !segs.some(s => s.ln === ln), to: end === 'hết dòng' })
          cur = []
        }
        for (const c of chars) {
          if (EMOJI.test(c.c) || /type ?3/i.test(c.name) || !c.name || c.size < 0.5) { flush(); skipped = true; continue }
          const last = cur.findLast(x => !/\s/.test(x.c))
          if (last && !/\s/.test(c.c) && (c.x - last.r > 1.5 * c.size || Math.abs(c.y - last.y) > 0.6 * c.size)) flush()
          cur.push(c)
        }
        flush('hết dòng')
      },
    })
    st.destroy()
    this.#rejoin(segs)
    for (const s of segs) {
      Object.assign(s, this.#spaced(s.chars))
      s.box = [s.chars[0].x, Math.min(...s.chars.map(c => c.top)), Math.max(...s.chars.map(c => c.r)), Math.max(...s.chars.map(c => c.bottom))]
      s.y = s.chars[0].y
      s.size = Math.max(...s.chars.map(c => c.size))
    }
    return segs
  }

  // Dòng giãn chữ rộng bị thư viện cắt thành nhiều mảnh ở mỗi khoảng hở giữa hai từ: nối lại, rồi đánh số dòng lại
  #rejoin(segs) {
    const inner = s => { const g = s.chars.slice(1).map((b, k) => (b.x - s.chars[k].r) / b.size).sort((a, b) => a - b); return g.length ? g[g.length >> 1] : 0 }
    let line = -1
    for (let k = 0, prev = null, old = null; k < segs.length; k++) {
      const s = segs[k], a = prev?.chars.at(-1), b = s.chars[0], ln = s.ln
      const level = a && Math.abs(a.y - b.y) < 0.1 * b.size && b.x > a.x
      if (level && ln !== old && prev.to && s.from && Math.abs(a.size - b.size) < 0.1) {
        const t = Math.max(inner(prev), inner(s)), gap = (b.x - a.r) / b.size
        if (t > 0.1 && gap <= 2 * t + 0.45) { prev.chars.push(...s.chars); prev.to = s.to; old = ln; segs.splice(k--, 1); continue }
      }
      if (!level || (ln !== old && s.block !== prev?.block)) line++
      old = ln; s.ln = line; prev = s
    }
  }

  // Độ giãn chữ của một dòng, và dòng đó sau khi thêm dấu cách ở những khoảng hở giữa hai từ
  #spaced(chars) {
    const gap = (a, b) => (b.x - a.r) / a.size, blank = c => /\s/.test(c.c)
    // Chỉ đo giữa hai chữ kề nhau, không đo qua dấu cách có thật
    const gaps = chars.slice(1).flatMap((b, k) => (blank(b) || blank(chars[k]) ? [] : [gap(chars[k], b)])).sort((a, b) => a - b)
    const track = gaps.length >= 4 ? gaps[gaps.length >> 1] : Math.min(0.12, gaps[0] ?? 0)
    const out = []
    chars.forEach((c, k) => {
      const a = chars[k - 1]
      if (a && !/\s/.test(a.c) && !/\s/.test(c.c) && gap(a, c) > Math.max(0, track) + 0.15) out.push({ ...a, c: ' ', x: a.r, r: c.x })
      out.push(c)
    })
    return { chars: out, track: gaps.length >= 4 && Math.abs(track) > 0.03 ? track : 0 }
  }

  // Ghép các dòng liền nhau của cùng một đoạn để sửa một lượt như trong Word
  #paras(page) {
    const segs = this.#segments(page), perLine = new Map()
    for (const s of segs) perLine.set(s.ln, (perLine.get(s.ln) || 0) + 1)
    const groups = []
    for (const s of segs) {
      const g = groups.at(-1), p = g?.at(-1)
      if (p && p.block === s.block && s.ln === p.ln + 1 && perLine.get(s.ln) === 1 && perLine.get(p.ln) === 1 &&
        Math.abs(p.size - s.size) < 0.1 && s.y - p.y > 0.5 * s.size && s.y - p.y < 2 * s.size) {
        const left = Math.min(...g.map(x => x.box[0]), s.box[0]), right = Math.max(...g.map(x => x.box[2]), s.box[2])
        const word = s.chars.findIndex(c => /\s/.test(c.c)), w = (word < 0 ? s.box[2] : s.chars[word].x) - s.box[0]
        const start = Math.abs(p.box[0] - s.box[0]) < 1.5, mid = Math.abs(p.box[0] + p.box[2] - s.box[0] - s.box[2]) < 3
        // Dòng trên phải đầy thì dòng dưới mới là phần nối tiếp
        if ((start || mid) && right - left > 6 * s.size && (p.box[2] - p.box[0]) + w > (right - left) * 0.98) { g.push(s); continue }
      }
      groups.push([s])
    }
    return groups.map(lines => {
      const chars = []
      lines.forEach((l, k) => { if (k) chars.push({ ...l.chars[0], c: ' ' }); chars.push(...l.chars) })
      const box = lines.map(l => l.box).reduce(union), count = new Map()
      for (const c of chars) count.set(c.name + c.size, (count.get(c.name + c.size) || 0) + 1)
      const top = [...count].sort((a, b) => b[1] - a[1])[0][0], main = chars.find(c => c.name + c.size === top)
      const face = faceForPdf(main.name)
      const centered = lines.length > 1 && lines.some(l => Math.abs(l.box[0] - lines[0].box[0]) > 1.5)
      return {
        lines, chars, box, text: chars.map(c => c.c).join(''), align: centered ? 'center' : 'left',
        leading: lines.length > 1 ? (lines.at(-1).y - lines[0].y) / (lines.length - 1) : main.size * 1.35,
        style: { size: main.size, color: main.color, bold: main.bold, italic: main.italic, shown: face?.family || cleanName(main.name) },
        old: oldKind(main.name), font: main.name, track: lines.every(l => Math.abs(l.track - lines[0].track) < 0.05) ? lines[0].track : 0,
      }
    })
  }

  #contents(obj) {
    const c = obj.get('Contents')
    if (c.isArray()) { let s = ''; for (let i = 0; i < c.length; i++) s += latin(c.get(i).readStream()) + '\n'; return s }
    return c.isNull() ? '' : latin(c.readStream())
  }

  #images(page) {
    const ctm = page.getTransform(), out = []
    const scan = (holder, res, s, base, path, depth) => {
      const xo = res.get('XObject')
      if (xo.isNull()) return
      for (const d of findDo(s, base)) {
        const x = xo.get(d.name)
        if (x.isNull()) continue
        const sub = x.get('Subtype').isName() ? x.get('Subtype').asName() : ''
        if (sub === 'Image') {
          const box = unitBox(d.ctm)
          if (box[2] - box[0] > 4 && box[3] - box[1] > 4) out.push({ box, ctm: d.ctm, from: d.from, to: d.to, path, ref: x })
        } else if (sub === 'Form' && depth < 5) {
          const m = x.get('Matrix').isArray() ? [0, 1, 2, 3, 4, 5].map(i => x.get('Matrix').get(i).asNumber()) : [1, 0, 0, 1, 0, 0]
          const r = x.get('Resources')
          scan(x, r.isNull() ? res : r, latin(x.readStream()), mul(m, d.ctm), x, depth + 1)
        }
      }
    }
    const o = page.getObject(), res = o.getInheritable('Resources')
    if (!res.isNull()) scan(o, res, this.#contents(o), ctm, null, 0)
    return out
  }

  #op(method, args, fn) {
    this.doc.beginOperation(method)
    let r
    try { r = fn() } catch (e) {
      this.doc.endOperation(); this.doc.undo(); this.#forgetFonts(); this.#reset()
      throw e
    }
    this.doc.endOperation()
    if (!this.replaying && this.savedAt > this.depth) this.savedAt = -1
    if (!this.replaying) { this.log.length = this.depth; this.log.push([method, args]); this.ahead = 0 }
    this.depth++; this.redoable = 0
    this.#reset()
    return { rev: this.rev, ...r }
  }
  // Bộ đệm của thư viện đầy lên thì mọi thao tác chậm hẳn, nên dọn định kỳ
  #reset() { this.pages.clear(); if (++this.rev % 20 === 0) mupdf.emptyStore() }

  // Lấy nội dung hiện tại; sau lệnh này thư viện không lùi được các bước cũ nữa
  #bytes() {
    const b = this.doc.saveToBuffer('compress').asUint8Array().slice()
    this.floor = this.depth; this.redoable = 0
    return b
  }

  #replay([method, args]) {
    this.replaying = true
    try { this[method](...args) } finally { this.replaying = false }
  }

  undo(n = 1) {
    if (!this.depth) return { empty: true }
    n = Math.min(n, this.depth)
    if (this.depth - n >= this.floor) for (let k = 0; k < n; k++) { this.doc.undo(); this.depth--; this.redoable++ }
    else {
      // Lùi qua một lần lưu: dựng lại từ file lúc mở và chạy lại các bước còn giữ
      const keep = this.depth - n, old = this.doc
      this.doc = mupdf.Document.openDocument(this.base, 'application/pdf')
      this.doc.enableJournal()
      old.destroy()
      this.depth = 0; this.floor = 0; this.redoable = 0; this.#forgetFonts(true); this.#reset()
      for (const x of this.log.slice(0, keep)) this.#replay(x)
    }
    this.ahead += n; this.#forgetFonts(); this.#reset()
    return { rev: this.rev, pages: this.info().pages }
  }
  redo() {
    if (!this.ahead) return { empty: true }
    if (this.redoable) { this.doc.redo(); this.depth++; this.redoable-- } else this.#replay(this.log[this.depth])
    this.ahead--; this.#forgetFonts(); this.#reset()
    return { rev: this.rev, pages: this.info().pages }
  }

  // Thư viện nhận ra font cũ theo nội dung và dùng lại bản đã nhúng, kể cả khi bản đó vừa bị hoàn tác mất,
  // làm chữ mới không hiện. Thêm vài byte thừa ở cuối để sau mỗi lần hoàn tác nó nhúng lại từ đầu
  #fontData(face) {
    const data = fs.readFileSync(face.file), b = new Uint8Array(data.length + 4)
    b.set(data); new DataView(b.buffer).setUint32(data.length, this.fontRound.get(face.file + '#' + face.index) || 0)
    return b
  }
  // Font nhúng ở bước nào thì mất khi lùi qua bước đó. all: tài liệu vừa được dựng lại từ đầu
  #forgetFonts(all) {
    for (const [key, x] of this.refs) if (all || x.at > this.depth) { this.refs.delete(key); this.fonts.delete(key); this.fontRound.set(key, (this.fontRound.get(key) || 0) + 1) }
  }

  #face(face) {
    const key = face.file + '#' + face.index
    if (!this.fonts.has(key)) this.fonts.set(key, { key, face, font: new mupdf.Font(face.ps || face.family, this.#fontData(face), face.index) })
    return this.fonts.get(key)
  }

  // Chọn font thật trên máy cho một kiểu chữ, đổi sang font khác nếu thiếu ký tự
  #glyph(ch, st) {
    const tries = []
    if (!st.family) { const f = faceForPdf(st.name); if (f) tries.push(f); else this.missing.add(cleanName(st.name)) }
    else tries.push(pickFace(st.family, st.bold, st.italic))
    for (const n of FALLBACK) tries.push(pickFace(n, st.bold, st.italic))
    for (const f of tries) {
      if (!f) continue
      const e = this.#face(f), gid = e.font.encodeCharacter(ch.codePointAt(0))
      if (gid) return { e, gid, w: e.font.advanceGlyph(gid) * st.size }
    }
    return null
  }

  #append(page, content) {
    const o = page.getObject(), old = o.get('Contents'), arr = this.doc.newArray()
    arr.push(this.doc.addStream(bytes('q\n'), {}))
    if (old.isArray()) for (let i = 0; i < old.length; i++) arr.push(old.get(i)); else if (!old.isNull()) arr.push(old)
    arr.push(this.doc.addStream(bytes('\nQ\n' + content), {}))
    o.put('Contents', arr)
  }

  // Trang có thể dùng chung bảng tài nguyên, nên chép riêng trước khi thêm
  #resource(holder, kind, prefix, ref) {
    let res = holder.getInheritable ? holder.getInheritable('Resources') : holder.get('Resources')
    const copy = this.doc.newDictionary()
    if (!res.isNull()) res.forEach((v, k) => copy.put(k, v))
    const sub = this.doc.newDictionary()
    const old = copy.get(kind)
    if (!old.isNull()) old.forEach((v, k) => sub.put(k, v))
    let n = 1
    while (!sub.get(prefix + n).isNull()) n++
    sub.put(prefix + n, ref)
    copy.put(kind, sub)
    holder.put('Resources', copy)
    return prefix + n
  }

  #layout(chars, width) {
    const lines = []
    let line = [], w = 0, brk = -1
    const push = l => { while (l.length && l.at(-1).c === ' ') l.pop(); lines.push(l) }
    for (const c of chars) {
      if (c.c === '\n') { push(line); line = []; w = 0; brk = -1; continue }
      line.push(c); w += c.w
      if (c.c === ' ') brk = line.length
      if (w > width + 0.5 && c.c !== ' ' && brk > 0) {
        const rest = line.splice(brk)
        push(line); line = rest; w = rest.reduce((a, b) => a + b.w, 0); brk = -1
      }
    }
    push(line)
    return lines
  }

  #draw(page, lines, x, y, width, align, leading) {
    const back = inv(page.getTransform()), names = new Map()
    let out = '', box = null
    lines.forEach((l, k) => {
      const w = l.reduce((a, c) => a + c.w, 0), by = y + k * leading
      let cx = align === 'center' ? x + (width - w) / 2 : align === 'right' ? x + width - w : x
      if (l.length) { const s = Math.max(...l.map(c => c.st.size)), b = [cx, by - s * 0.9, cx + w, by + s * 0.25]; box = box ? union(box, b) : b }
      for (let i = 0; i < l.length;) {
        const a = l[i]; let j = i, run = '', rw = 0
        while (j < l.length && l[j].e === a.e && l[j].st.size === a.st.size && l[j].st.color === a.st.color && l[j].st.track === a.st.track) { run += l[j].gid.toString(16).padStart(4, '0'); rw += l[j].w; j++ }
        if (!names.has(a.e)) {
          if (!this.refs.has(a.e.key)) this.refs.set(a.e.key, { ref: this.doc.addFont(a.e.font), at: this.depth + 1 })
          names.set(a.e, this.#resource(page.getObject(), 'Font', 'BKE', this.refs.get(a.e.key).ref))
          this.touchedFonts = true
        }
        const m = mul([1, 0, 0, -1, cx, by], back)
        out += `BT /${names.get(a.e)} ${num(a.st.size)} Tf ${unhex(a.st.color).map(num).join(' ')} rg ${num((a.st.track || 0) * a.st.size)} Tc ${m.map(num).join(' ')} Tm <${run}> Tj ET\n`
        cx += rw; i = j
      }
    })
    if (out) this.#append(page, `q\n0 Tr 0 Tc 0 Tw 100 Tz 0 Ts\n${out}Q\n`)
    return box
  }

  #measure(list) {
    const out = []
    for (const { c, st } of list) {
      if (c === '\n') { out.push({ c }); continue }
      const ch = /[\t\u00a0\r]/.test(c) ? ' ' : c, g = this.#glyph(ch, st)
      if (g) out.push({ c: ch, st, ...g, w: g.w + (st.track || 0) * st.size })
    }
    return out
  }

  // Phần chữ giữ nguyên thì giữ kiểu cũ; phần gõ thêm theo kiểu của chữ bên cạnh
  #restyle(old, text, style, track = 0) {
    const now = [...text], a = old.map(c => c.c)
    let p = 0; while (p < a.length && p < now.length && a[p] === now[p]) p++
    let q = 0; while (q < Math.min(a.length, now.length) - p && a[a.length - 1 - q] === now[now.length - 1 - q]) q++
    return now.map((c, i) => {
      const o = i < p ? old[i] : i >= now.length - q ? old[old.length - (now.length - i)] : old[Math.max(0, Math.min(p, old.length) - 1)]
      const st = { track, name: o.name, size: o.size, color: o.color, bold: o.bold, italic: o.italic }
      if (style.size) st.size = style.size
      if (style.color) st.color = style.color
      if (style.family || style.bold !== undefined || style.italic !== undefined) {
        st.family = style.family || faceForPdf(o.name)?.family || 'Segoe UI'
        if (style.bold !== undefined) st.bold = style.bold
        if (style.italic !== undefined) st.italic = style.italic
      }
      return { c, st }
    })
  }

  // Dời đoạn chữ mà giữ đúng nét chữ gốc, kể cả khi máy không có font đó:
  // nhân bản trang, bỏ hết trừ đoạn này, rồi đặt bản còn lại vào chỗ mới.
  #lift(i, t) {
    const at = this.count
    const src = this.#withPage(i, p => {
      const o = p.getObject(), copy = this.doc.newDictionary()
      o.forEach((v, k) => { if (!['Annots', 'Parent', 'B', 'StructParents'].includes(k)) copy.put(k, v) })
      for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) { const v = o.getInheritable(k); if (!v.isNull()) copy.put(k, v) }
      return this.doc.addObject(copy)
    })
    this.doc.insertPage(-1, src)
    try {
      return this.#withPage(at, p => {
        const b = p.getBounds(), keep = t.lines.map(l => [l.box[0], l.y - l.size * 0.9, l.box[2], l.y + l.size * 0.3])
        this.#dropLayers(p, this.#layers(p).filter(l => !touch(l.box, t.box)))
        p.createAnnotation('Redact').setRect([b[0] - 5, b[1] - 5, b[2] + 5, b[3] + 5])
        p.applyRedactions(false, 1, 2, 1)
        const st = p.toStructuredText('preserve-whitespace'), own = new Set(t.lines.flatMap(l => l.chars.map(c => c.x.toFixed(1) + ',' + c.y.toFixed(1))))
        let n = 0
        st.walk({ onChar: (c, o, f, size, q) => {
          if (own.has(o[0].toFixed(1) + ',' + o[1].toFixed(1)) || /\s/.test(c)) return
          const x = (q[0] + q[2] + q[4] + q[6]) / 4, y = (q[1] + q[3] + q[5] + q[7]) / 4
          p.createAnnotation('Redact').setRect([x - 0.4, y - 0.4, x + 0.4, y + 0.4]); n++
        } })
        st.destroy()
        if (n) p.applyRedactions(false, 0, 0, 0)
        // Còn sót gì ngoài đoạn chữ (ví dụ nền chuyển màu) thì không dùng cách này
        const pix = p.toPixmap(mupdf.Matrix.identity, RGB, false, true), w = pix.getWidth(), h = pix.getHeight(), px = pix.getPixels(), step = pix.getStride(), pad = t.style.size
        let ink = 0, stray = 0
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const k = y * step + x * 3
          if (px[k] > 250 && px[k + 1] > 250 && px[k + 2] > 250) continue
          const X = x + b[0], Y = y + b[1]
          if (keep.some(r => X > r[0] - pad && X < r[2] + pad && Y > r[1] - pad && Y < r[3] + pad)) ink++; else stray++
        }
        pix.destroy()
        const white = t.chars.every(c => /^#f[b-f]f[b-f]f[b-f]$/.test(c.color))
        if (stray || (!ink && !white)) return null
        // Nền chuyển màu nằm gọn quanh chữ cũng phải loại
        if (ink > keep.reduce((a, r) => a + (r[2] - r[0]) * (r[3] - r[1]), 0) * 0.85) return null
        const o = p.getObject(), media = o.getInheritable('MediaBox'), res = o.getInheritable('Resources')
        const form = this.doc.newDictionary()
        form.put('Type', this.doc.newName('XObject')); form.put('Subtype', this.doc.newName('Form')); form.put('BBox', media)
        if (!res.isNull()) form.put('Resources', res)
        const q = unitBox(mul([t.box[2] - t.box[0], 0, 0, t.box[3] - t.box[1], t.box[0], t.box[1]], inv(p.getTransform()))), box = this.doc.newArray()
        for (const v of q) box.push(v)
        form.put('BKEBox', box)
        return this.doc.addStream(bytes(this.#contents(o)), form)
      })
    } finally { this.doc.deletePage(at) }
  }

  // Các lớp chữ do lần dời trước tạo ra, kèm khung hiện tại của từng lớp
  #layers(page) {
    const o = page.getObject(), xo = o.getInheritable('Resources').get('XObject'), s = this.#contents(o), m = page.getTransform()
    if (xo.isNull()) return []
    return findDo(s).flatMap(d => {
      const ref = xo.get(d.name), b = ref.isNull() ? ref : ref.get('BKEBox')
      if (b.isNull() || !b.isArray()) return []
      const [x, y, X, Y] = [0, 1, 2, 3].map(k => b.get(k).asNumber()), [, , , , e, f] = d.ctm
      return [{ ...d, ref, box: unitBox(mul([X - x, 0, 0, Y - y, x + e, y + f], m)) }]
    })
  }
  #dropLayers(page, list) {
    if (!list.length) return
    const o = page.getObject()
    let s = this.#contents(o)
    for (const l of [...list].sort((a, b) => b.from - a.from)) s = s.slice(0, l.from) + s.slice(l.to)
    o.put('Contents', this.doc.addStream(bytes(s), {}))
  }

  moveText(i, n, dx, dy, rev) {
    this.#check(rev)
    const t = this.items(i).texts[n]
    if (!t) throw new Error('Không tìm thấy đoạn chữ này')
    let ok = true
    const same = l => l.box.every((v, k) => Math.abs(v - t.box[k]) < 1.5)
    const r = this.#op('moveText', [i, n, dx, dy], () => {
      // Đã từng dời: chỉ đổi vị trí của lớp có sẵn, không bọc thêm lớp mới
      const again = this.#withPage(i, page => {
        const l = this.#layers(page).find(same)
        if (!l) return false
        const m = inv(page.getTransform())
        this.#dropLayers(page, [l])
        this.#append(page, `q 1 0 0 1 ${num(l.ctm[4] + dx * m[0] + dy * m[2])} ${num(l.ctm[5] + dx * m[1] + dy * m[3])} cm /${l.name} Do Q\n`)
        return true
      })
      if (again) return { near: [t.box[0] + dx, t.box[1] + dy] }
      const form = this.#lift(i, t)
      if (!form) { ok = false; return {} }
      this.#withPage(i, page => {
        this.#erase(page, t)
        const inside = l => l.box[0] > t.box[0] - 2 && l.box[1] > t.box[1] - 2 && l.box[2] < t.box[2] + 2 && l.box[3] < t.box[3] + 2
        this.#dropLayers(page, this.#layers(page).filter(inside)) // lớp cũ giờ đã rỗng
        const name = this.#resource(page.getObject(), 'XObject', 'BKET', form), m = inv(page.getTransform())
        this.#append(page, `q 1 0 0 1 ${num(dx * m[0] + dy * m[2])} ${num(dx * m[1] + dy * m[3])} cm /${name} Do Q\n`)
      })
      return { near: [t.box[0] + dx, t.box[1] + dy] }
    })
    if (ok) return r
    // Không tách được thì viết lại bằng font trên máy
    this.undo(); this.ahead = 0; this.log.length = this.depth; this.redoable = 0
    return this.editText(i, n, { text: t.text, dx, dy })
  }

  #erase(page, t) {
    for (const l of t.lines) page.createAnnotation('Redact').setRect([l.box[0] + 0.2, l.y - l.size * 0.4, l.box[2] - 0.2, l.y - l.size * 0.1])
    page.applyRedactions(false, 0, 0, 0)
  }

  // ---- Khám lỗi ----
  #lineBoxes(i) {
    return this.items(i).texts.flatMap((t, n) => t.lines.map(l => ({ n, text: l.chars.map(c => c.c).join(''), box: [l.box[0], l.y - l.size * 0.72, l.box[2], l.y + l.size * 0.06] })))
  }
  #clash(lines, images) {
    const area = b => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]), cross = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]
    const out = []
    lines.forEach((a, k) => {
      for (const b of lines.slice(k + 1)) {
        if (a.n === b.n) continue
        const c = cross(a.box, b.box), h = Math.min(a.box[3] - a.box[1], b.box[3] - b.box[1])
        // Hai chữ giống hệt chồng nhau là cách tạo nét đậm, không phải lỗi
        if (c[2] - c[0] > 2 && c[3] - c[1] > h * 0.25 && a.text !== b.text) out.push({ type: 'chu', n: b.n, other: a.box, text: b.text, over: a.text })
      }
      for (const m of images) {
        const part = area(cross(a.box, m)) / area(a.box)
        if (part > 0.08 && part < 0.92) out.push({ type: 'hinh', n: a.n, other: m, text: a.text })
      }
    })
    return out
  }

  check(i) {
    const { texts, images } = this.items(i), { w, h } = this.#size(i), lines = this.#lineBoxes(i), out = [], seen = new Set()
    const pics = images.map(m => m.box).filter(b => (b[2] - b[0]) * (b[3] - b[1]) > 400 && (b[2] - b[0]) * (b[3] - b[1]) < w * h * 0.85)
    const push = (type, n, o) => { const key = `${i}:${type}:${n}`; if (!seen.has(key)) { seen.add(key); out.push({ key, page: i, type, n, box: texts[n]?.box, boxes: [texts[n]?.box].filter(Boolean), ...o }) } }
    for (const c of this.#clash(lines, pics)) push(c.type, c.n, { text: c.text, over: c.over, fix: true })
    for (const l of lines) if (l.box[2] > w + 3 || l.box[0] < -3 || l.box[3] > h + 3 || l.box[1] < -3) push('ngoai', l.n, { text: l.text, fix: true })
    const old = texts.map((t, n) => [t, n]).filter(([t]) => t.old)
    if (old.length) push('cu', old[0][1], { text: recode(old[0][0].text, old[0][0].old, old[0][0].font), count: old.length, boxes: old.map(([t]) => t.box), fix: true })
    texts.forEach((t, n) => { if (/\ufffd/.test(t.text)) push('mat', n, { text: t.text }) })
    const sick = texts.map((t, n) => ({ n, ...this.#uneven(t) })).filter(x => x.type)
    for (const type of ['tachdau', 'tachchu', 'gian', 'lech']) {
      const l = sick.filter(x => x.type === type)
      if (l.length) push(type, l[0].n, { text: texts[l[0].n].text, after: l[0].after, count: l.length, boxes: l.map(x => texts[x.n].box), fix: true })
    }
    return out
  }

  // Một đoạn có chữ bị tách, giãn rộng, hoặc trộn nhiều cỡ và font trong cùng một từ
  #uneven(t) {
    if (t.old) return {}
    const L = c => /\p{L}/u.test(c.c), gaps = []
    let mixed = 0
    for (const l of t.lines) {
      const c = l.chars.filter(x => !/\s/.test(x.c))
      c.forEach((a, k) => {
        const b = c[k + 1]
        if (!b || !L(a) || !L(b)) return
        gaps.push((b.x - a.r) / a.size)
        if (l.chars[l.chars.indexOf(a) + 1] === b && (pdfFamily(a.name) !== pdfFamily(b.name) || Math.abs(a.size / b.size - 1) > 0.05)) mixed++
      })
    }
    const r = tidy(t.text)
    if (r.kinds.length) return { type: r.kinds[0], after: r.text }
    if (mixed) return { type: 'lech' }
    // Chữ hoa giãn rộng là cách trình bày tiêu đề, chỉ báo khi quá mức
    const upper = t.text === t.text.toUpperCase()
    return gaps.length >= 6 && t.track > (upper ? 0.5 : 0.13) ? { type: 'gian' } : {}
  }

  // Font không nằm trong file: máy khác mở ra sẽ thấy font khác
  looseFonts() {
    const bad = new Set(), std = /^(Times|Helvetica|Courier|Symbol|ZapfDingbats)/
    for (let i = 0; i < this.count; i++) this.#withPage(i, p => {
      const f = p.getObject().getInheritable('Resources').get('Font')
      if (f.isNull()) return
      f.forEach(v => {
        const d = v.get('DescendantFonts').isArray() ? v.get('DescendantFonts').get(0) : v, name = v.get('BaseFont')
        if (!name.isName() || (v.get('Subtype').isName() && v.get('Subtype').asName() === 'Type3')) return
        const de = d.get('FontDescriptor')
        if (!std.test(name.asName()) && (de.isNull() || ['FontFile', 'FontFile2', 'FontFile3'].every(k => de.get(k).isNull()))) bad.add(cleanName(name.asName()))
      })
    })
    return [...bad]
  }

  // Tìm chỗ trống gần nhất: vùng chỉ có một màu nền, không chữ, không hình, không nét vẽ
  #emptySpot(i, t) {
    return this.#withPage(i, page => {
      const pix = page.toPixmap(mupdf.Matrix.identity, RGB, false, true), b = page.getBounds(), w = pix.getWidth(), h = pix.getHeight(), px = pix.getPixels(), step = pix.getStride()
      // Bảng cộng dồn số điểm khác màu với điểm kế bên, để xét một vùng chỉ tốn vài phép tính
      const sum = new Uint32Array((w + 1) * (h + 1)), at = (x, y) => y * step + x * 3
      const differ = (p, q) => Math.abs(px[p] - px[q]) + Math.abs(px[p + 1] - px[q + 1]) + Math.abs(px[p + 2] - px[q + 2]) > 18
      for (let y = 0; y < h; y++) for (let x = 0, row = 0; x < w; x++) {
        const p = at(x, y)
        if ((x + 1 < w && differ(p, at(x + 1, y))) || (y + 1 < h && differ(p, at(x, y + 1)))) row++
        sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row
      }
      const bright = (r, g, c) => (r * 0.3 + g * 0.59 + c * 0.11) / 255, ink = bright(...unhex(t.style.color).map(v => v * 255))
      const box = [t.box[0] - b[0], t.box[1] - b[1], t.box[2] - b[0], t.box[3] - b[1]], gap = Math.max(3, t.style.size * 0.25)
      const free = (dx, dy) => {
        const x0 = Math.floor(box[0] + dx - gap), y0 = Math.floor(box[1] + dy - gap), x1 = Math.ceil(box[2] + dx + gap), y1 = Math.ceil(box[3] + dy + gap)
        if (x0 < 4 || y0 < 4 || x1 > w - 4 || y1 > h - 4) return false
        if (sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0]) return false
        const p = at(x0, y0)
        return Math.abs(bright(px[p], px[p + 1], px[p + 2]) - ink) > 0.35
      }
      const spots = []
      for (let dy = -300; dy <= 300; dy += 3) for (let dx = -300; dx <= 300; dx += 6) spots.push([dx, dy])
      // Chữ ở ngoài trang có thể phải dời xa hơn lưới tìm
      const inX = Math.max(0, 12 - box[0]) - Math.max(0, box[2] - (w - 12)), inY = Math.max(0, 12 - box[1]) - Math.max(0, box[3] - (h - 12))
      if (inX || inY) for (let d = -150; d <= 150; d += 3) spots.push([inX, inY + d])
      // Ưu tiên dời lên xuống, ít lệch ngang
      spots.sort((p, q) => Math.hypot(p[0] * 1.5, p[1]) - Math.hypot(q[0] * 1.5, q[1]))
      const found = spots.find(s => free(...s)) || null
      pix.destroy()
      return found
    })
  }

  // Sửa mọi lỗi sửa được, trừ những mục người dùng đã bỏ qua
  fixAll(skip = []) {
    const start = this.depth, no = new Set(skip)
    let fixed = 0
    for (let i = 0; i < this.count; i++) {
      const tried = new Set()
      for (;;) {
        const x = this.check(i).find(c => c.fix && !no.has(c.key) && !tried.has(c.key))
        if (!x) break
        tried.add(x.key)
        if (this.fixIssue(x).steps) fixed += x.count || 1
      }
    }
    return { steps: this.depth - start, fixed, rev: this.rev }
  }

  // Sửa một lỗi; trả về số bước để giao diện có thể trả lại như cũ
  fixIssue({ page: i, type, n }) {
    const start = this.depth
    if (type === 'cu') {
      for (let k = 0; k < this.items(i).texts.length; k++) {
        const t = this.items(i).texts[k]
        if (t.old) { const serif = /time|book|garamond|schoolbook|century/i.test(t.font); this.editText(i, k, { text: recode(t.text, t.old, t.font), style: { family: serif ? 'Times New Roman' : 'Arial', bold: t.style.bold, italic: t.style.italic } }) }
      }
      return { steps: this.depth - start, rev: this.rev }
    }
    if (/^(tachdau|tachchu|gian|lech)$/.test(type)) {
      const lost = new Set()
      for (let k = 0; k < this.items(i).texts.length; k++) {
        const t = this.items(i).texts[k], u = this.#uneven(t)
        if (u.type !== type) continue
        // Cả đoạn dùng một cỡ và một font đủ dấu tiếng Việt
        const face = faceForPdf(t.font), style = { size: t.style.size, bold: t.style.bold, italic: t.style.italic, family: face?.viet ? face.family : 'Segoe UI' }
        if (!face) lost.add(cleanName(t.font))
        this.editText(i, k, { text: u.after || t.text, style: type === 'gian' ? { ...style, track: 0 } : style })
      }
      return { steps: this.depth - start, rev: this.rev, missing: [...lost] }
    }
    const t = this.items(i).texts[n], to = this.#emptySpot(i, t)
    if (!to) return { steps: 0, rev: this.rev }
    const r = this.moveText(i, n, ...to)
    return { steps: this.depth - start, rev: this.rev, near: r.near }
  }

  #check(rev) { if (rev !== undefined && rev !== this.rev) throw new Error('Trang vừa thay đổi, hãy bấm lại vào chỗ cần sửa') }

  editText(i, n, { text, style = {}, align, dx = 0, dy = 0, rev }) {
    this.#check(rev)
    const { texts } = this.items(i), t = texts[n]
    if (!t) throw new Error('Không tìm thấy đoạn chữ này')
    this.missing.clear()
    const { text: given } = arguments[2]
    return this.#op('editText', [i, n, { text: given, style, align, dx, dy }], () => this.#withPage(i, page => {
      const b = page.getBounds()
      this.#erase(page, t)
      text = text.replace(/\r/g, '')
      if (!text.trim()) return { removed: true }
      const chars = this.#measure(this.#restyle(t.chars, text, style, style.track ?? t.track))
      const how = align || t.align
      const m = [t.box[0] + dx, t.box[1] + dy, t.box[2] + dx, t.box[3] + dy] // khung ở chỗ mới
      let x = m[0], w = m[2] - m[0]
      if (t.lines.length === 1) {
        // Một dòng thì được dài ra tới chữ kế bên hoặc mép trang
        const same = texts.filter(o => o !== t && o.box[1] < m[3] - 2 && o.box[3] > m[1] + 2)
        const right = Math.min(b[2] - 12, ...same.filter(o => o.box[0] >= m[2] - 1).map(o => o.box[0] - 4))
        const left = Math.max(b[0] + 12, ...same.filter(o => o.box[2] <= m[0] + 1).map(o => o.box[2] + 4))
        if (how === 'left') w = Math.max(w, right - x)
        else if (how === 'right') { w = Math.max(w, x + w - left); x = m[2] - w }
        else { const c = (m[0] + m[2]) / 2, h = Math.max(w / 2, Math.min(c - left, right - c)); x = c - h; w = h * 2 }
      } else if (how === 'left') w += 2
      const k = (style.size || t.style.size) / t.style.size
      const box = this.#draw(page, this.#layout(chars, w), x, t.lines[0].y + dy, w, how, t.leading * k)
      const hit = box && box[3] > t.box[3] + dy + t.style.size * 0.4 && texts.some(o => o !== t && touch(box, o.box))
      return { box, overflow: !!hit || (box && box[3] > b[3]), missing: [...this.missing], near: box && [box[0], box[1]] }
    }))
  }

  addText(i, x, y, text, style = {}) {
    const st = { size: 14, color: '#000000', family: 'Segoe UI', bold: false, italic: false, ...style }
    return this.#op('addText', [i, x, y, text, style], () => this.#withPage(i, page => {
      const b = page.getBounds(), w = Math.max(60, b[2] - 12 - x)
      const box = this.#draw(page, this.#layout(this.#measure([...text].map(c => ({ c, st }))), w), x, y + st.size * 0.9, w, 'left', st.size * 1.35)
      return { box, near: box && [box[0], box[1]] }
    }))
  }

  #writeContents(page, m, replacement) {
    const holder = m.path || page.getObject()
    const s = m.path ? latin(m.path.readStream()) : this.#contents(holder)
    const next = bytes(s.slice(0, m.from) + replacement + s.slice(m.to))
    if (m.path) m.path.writeStream(next); else holder.put('Contents', this.doc.addStream(next, {}))
  }
  #image(i, n, rev) {
    this.#check(rev)
    const m = this.items(i).images[n]
    if (!m) throw new Error('Không tìm thấy hình này')
    return m
  }

  removeImage(i, n, rev) {
    const m = this.#image(i, n, rev)
    return this.#op('removeImage', [i, n], () => this.#withPage(i, p => { this.#writeContents(p, m, ' ') }))
  }

  // Đặt hình vào khung mới; hình được đưa lên trên cùng của trang
  placeImage(i, n, box, rev) {
    const m = this.#image(i, n, rev)
    return this.#op('placeImage', [i, n, box], () => this.#withPage(i, page => {
      this.#writeContents(page, m, ' ')
      const name = this.#resource(page.getObject(), 'XObject', 'BKEI', m.ref), o = m.box
      const sx = (box[2] - box[0]) / (o[2] - o[0]), sy = (box[3] - box[1]) / (o[3] - o[1])
      const to = mul(mul(m.ctm, [sx, 0, 0, sy, box[0] - o[0] * sx, box[1] - o[1] * sy]), inv(page.getTransform()))
      this.#append(page, `q ${to.map(num).join(' ')} cm /${name} Do Q\n`)
      return { box }
    }))
  }

  replaceImage(i, n, data, rev) {
    const m = this.#image(i, n, rev)
    return this.#op('replaceImage', [i, n, data], () => this.#withPage(i, page => {
      const img = new mupdf.Image(data), ref = this.doc.addImage(img)
      const bw = Math.hypot(m.ctm[0], m.ctm[1]), bh = Math.hypot(m.ctm[2], m.ctm[3]), r = img.getWidth() / img.getHeight()
      const sx = Math.min(1, (bh * r) / bw), sy = Math.min(1, bw / r / bh)
      const holder = m.path || page.getObject(), name = this.#resource(holder, 'XObject', 'BKEI', ref)
      this.#writeContents(page, m, `q ${[sx, 0, 0, sy, (1 - sx) / 2, (1 - sy) / 2].map(num).join(' ')} cm /${name} Do Q`)
    }))
  }

  addImage(i, x, y, data) {
    return this.#op('addImage', [i, x, y, data], () => this.#withPage(i, page => {
      const img = new mupdf.Image(data), b = page.getBounds(), name = this.#resource(page.getObject(), 'XObject', 'BKEI', this.doc.addImage(img))
      const r = img.getWidth() / img.getHeight(), w = Math.min((b[2] - b[0]) * 0.4, img.getWidth() * 0.75), h = w / r
      x = Math.max(b[0], Math.min(x, b[2] - w)); y = Math.max(b[1], Math.min(y, b[3] - h))
      const m = mul([w, 0, 0, -h, x, y + h], inv(page.getTransform()))
      this.#append(page, `q ${m.map(num).join(' ')} cm /${name} Do Q\n`)
      return { box: [x, y, x + w, y + h] }
    }))
  }

  // ---- Quản lý cấp trang: xoay, xóa, đổi thứ tự, chèn, trích xuất ----
  rotatePages(indices, deg = 90) {
    const list = [...new Set(indices || [])].filter(i => Number.isInteger(i) && i >= 0 && i < this.count)
    if (!list.length) throw new Error('Hãy chọn trang muốn xoay')
    if (!deg || deg % 90) throw new Error('Góc xoay phải là bội của 90 độ')
    return this.#op('rotatePages', [list, deg], () => {
      for (const i of list) this.#withPage(i, p => {
        const o = p.getObject(), r = o.getInheritable('Rotate'), cur = r.isNumber() ? r.asNumber() : 0
        o.put('Rotate', ((cur + deg) % 360 + 360) % 360)
      })
      return { pages: this.info().pages }
    })
  }

  deletePages(indices) {
    const list = [...new Set(indices || [])].filter(i => Number.isInteger(i) && i >= 0 && i < this.count)
    if (!list.length) throw new Error('Hãy chọn trang muốn xóa')
    if (list.length >= this.count) throw new Error('Không thể xóa hết tất cả các trang')
    return this.#op('deletePages', [list], () => {
      const drop = new Set(list), keep = []
      for (let i = 0; i < this.count; i++) if (!drop.has(i)) keep.push(i)
      this.doc.rearrangePages(keep)
      return { pages: this.info().pages }
    })
  }

  reorderPages(order) {
    if (!Array.isArray(order) || order.length !== this.count || new Set(order).size !== this.count || order.some(i => !Number.isInteger(i) || i < 0 || i >= this.count)) {
      throw new Error('Thứ tự trang không hợp lệ')
    }
    if (order.every((v, i) => v === i)) return { empty: true, rev: this.rev, pages: this.info().pages }
    return this.#op('reorderPages', [[...order]], () => {
      this.doc.rearrangePages(order)
      return { pages: this.info().pages }
    })
  }

  insertPages(at, srcBytes, srcIndices = null) {
    const raw = srcBytes instanceof Uint8Array ? srcBytes.slice() : new Uint8Array(srcBytes)
    let src
    try { src = mupdf.Document.openDocument(raw, 'application/pdf') } catch { throw new Error('File PDF chèn vào bị hỏng hoặc không đọc được') }
    try {
      if (src.needsPassword()) throw new Error('File PDF chèn vào có mật khẩu. Hãy gỡ mật khẩu trước.')
      const total = src.countPages()
      const picks = srcIndices ? srcIndices.filter(i => Number.isInteger(i) && i >= 0 && i < total) : Array.from({ length: total }, (_, i) => i)
      if (!picks.length) throw new Error('File PDF chèn vào không có trang nào hợp lệ')
      const pos = Math.max(0, Math.min(this.count, Number.isInteger(at) ? at : this.count))
      return this.#op('insertPages', [pos, raw, srcIndices ? [...picks] : null], () => {
        const map = this.doc.newGraftMap()
        try { picks.forEach((k, d) => map.graftPage(pos + d, src, k)) } finally { map.destroy() }
        return { pages: this.info().pages, added: picks.length, at: pos }
      })
    } finally { src.destroy() }
  }

  extractPages(indices) {
    const list = (indices || []).filter(i => Number.isInteger(i) && i >= 0 && i < this.count)
    if (!list.length) throw new Error('Hãy chọn trang muốn trích ra')
    const out = new mupdf.PDFDocument(), map = out.newGraftMap()
    try {
      for (const i of list) map.graftPage(-1, this.doc, i)
      if (this.touchedFonts) out.subsetFonts()
      return Buffer.from(out.saveToBuffer('garbage=3,compress').asUint8Array())
    } finally { map.destroy(); out.destroy() }
  }

  // Xuất thành 1 file HTML tự xuống dòng để đọc trên điện thoại như sách EPUB
  toReaderHtml(title = 'Tài liệu') {
    return toReaderHtml(this, title)
  }

  // Ghi ra file. Dọn dẹp trên một bản sao để bản đang sửa vẫn hoàn tác được.
  save() {
    const raw = this.#bytes()
    const copy = mupdf.Document.openDocument(raw, 'application/pdf')
    if (this.touchedFonts) copy.subsetFonts()
    const out = Buffer.from(copy.saveToBuffer('garbage=3,compress').asUint8Array())
    copy.destroy()
    return out
  }
  markSaved() { this.savedAt = this.depth }

  // Mỗi trang PDF thành một trang HTML: nền là ảnh, chữ là chữ thật sửa được
  toHtml(title = 'Tài liệu') {
    const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    const work = mupdf.Document.openDocument(this.#bytes(), 'application/pdf')
    const out = []
    for (let i = 0; i < work.countPages(); i++) {
      const p = work.loadPage(i), b = p.getBounds(), texts = this.items(i).texts
      const f = v => +v.toFixed(2)
      for (const l of texts.flatMap(t => t.lines)) p.createAnnotation('Redact').setRect([l.box[0] + 0.2, l.y - l.size * 0.4, l.box[2] - 0.2, l.y - l.size * 0.1])
      if (texts.length) p.applyRedactions(false, 0, 0, 0)
      const pix = p.toPixmap(mupdf.Matrix.scale(2, 2), RGB, false, true), png = pix.asPNG(), jpg = pix.asJPEG(88, false)
      const [type, img] = png.length <= jpg.length ? ['png', png] : ['jpeg', jpg]
      let h = `<section style="width:${f(b[2] - b[0])}pt;height:${f(b[3] - b[1])}pt;background-image:url(data:image/${type};base64,${Buffer.from(img).toString('base64')})">\n`
      for (const t of texts) {
        let inner = ''
        for (let k = 0; k < t.chars.length;) {
          const c = t.chars[k]; let j = k, s = ''
          while (j < t.chars.length && t.chars[j].name === c.name && t.chars[j].size === c.size && t.chars[j].color === c.color) s += t.chars[j++].c
          const face = faceForPdf(c.name), fam = face?.family || cleanName(c.name), w = face?.weight || (c.bold ? 700 : 400)
          const css = `font:${c.italic ? 'italic ' : ''}${w} ${f(c.size)}pt/1 '${fam.replace(/['"<>;]/g, '')}','Segoe UI',sans-serif;color:${c.color}`
          inner += `<span style="${esc(css)}">${esc(s)}</span>`
          k = j
        }
        const multi = t.lines.length > 1, w = t.box[2] - t.box[0], lead = multi ? t.leading : t.style.size * 1.35
        // Đường chân chữ nằm khoảng 0.35 cỡ chữ phía dưới giữa dòng
        const top = t.lines[0].y - lead / 2 - t.style.size * 0.33
        h += `<p style="left:${f(t.box[0])}pt;top:${f(top)}pt;line-height:${f(lead)}pt;${multi ? `width:${f(w + 3)}pt;text-align:${t.align}` : 'white-space:pre'}${t.track ? `;letter-spacing:${f(t.track)}em` : ''}">${inner}</p>\n`
      }
      out.push(h + '</section>')
      pix.destroy(); p.destroy()
    }
    const s0 = this.#size(0)
    work.destroy()
    return `<!DOCTYPE html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${esc(title)}</title>
<style>
@page{size:${s0.w.toFixed(2)}pt ${s0.h.toFixed(2)}pt;margin:0}
body{margin:0;background:#8b8f8e}
section{position:relative;margin:0 auto 12pt;background-color:#fff;background-size:100% 100%;overflow:hidden}
section p{position:absolute;margin:0}
section p span{line-height:inherit!important}
@media print{body{background:none}section{margin:0;break-after:page}}
</style></head><body>
${out.join('\n')}
</body></html>
`
  }
}
