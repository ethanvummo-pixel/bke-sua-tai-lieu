// Trợ lý AI chỉ thấy và chỉ đụng được tới chữ: tài liệu chia thành khối có mã số, mỗi khối có các ô chữ.
// AI trả về danh sách việc; ở đây kiểm tra từng việc rồi mới ghi vào mã nguồn.
import { parse } from 'parse5'
import { ATTR, strip, escText } from './html-engine.mjs'

const INLINE = new Set(['b', 'strong', 'i', 'em', 'u', 's', 'span', 'a', 'small', 'sub', 'sup', 'br', 'code', 'kbd', 'mark', 'font'])
const SKIP = new Set(['script', 'style', 'svg', 'template', 'noscript', 'head', 'select', 'textarea'])
// Các phần tử này chỉ đứng được cạnh đúng loại của mình
const STRICT = new Set(['li', 'tr']), FIXED = new Set(['td', 'th', 'thead', 'tbody', 'tfoot', 'caption', 'summary', 'main', 'body', 'html'])
const LIMIT = 200000

const kids = n => n.childNodes || []
const attr = (n, k) => n.attrs?.find(a => a.name === k)?.value
const slotsOf = n => kids(n).flatMap(c => (c.nodeName === '#text' ? (c.value.trim() && c.sourceCodeLocation ? [c] : []) : SKIP.has(c.tagName) ? [] : slotsOf(c)))
const hasText = n => kids(n).some(c => c.nodeName === '#text' && c.value.trim())
export const clean = s => s.replace(/\s+/g, ' ').trim()

export function outline(src) {
  const map = new Map()
  const look = (n, parent) => {
    if (SKIP.has(n.tagName)) return
    const id = +attr(n, ATTR), l = n.sourceCodeLocation, slots = id && l ? slotsOf(n) : []
    if (slots.length) {
      const inner = kids(n).filter(c => c.tagName && !SKIP.has(c.tagName) && slotsOf(c).length)
      // Nhiều mẩu đứng cạnh nhau mà không có chữ xen giữa (số thứ tự, nhãn) là các khối riêng
      const block = hasText(n) || (inner.length === 1 && INLINE.has(inner[0].tagName))
      map.set(id, { id, tag: n.tagName, cls: attr(n, 'class') || '', slots, parent, block, only: !block && inner.length === 1, from: l.startOffset, to: l.endOffset })
      if (block) return
      parent = id
    }
    kids(n).forEach(c => look(c, parent))
  }
  look(parse(src, { sourceCodeLocationInfo: true }), null)
  return map
}

const words = b => b.slots.map(s => clean(s.value))
export const label = b => { const t = words(b).join(' '); return t.length > 90 ? t.slice(0, 87).trimEnd() + '...' : t }

export function describe(map, pick, limit = LIMIT) {
  const shown = b => !b.only || b.id === pick
  const depth = b => { let d = 0; for (let p = map.get(b.parent); p; p = map.get(p.parent)) d += shown(p); return d }
  const list = [...map.values()].filter(shown), at = list.findIndex(b => b.id === pick)
  const lines = list.map(b => `${'  '.repeat(depth(b))}[${b.id}]${pick === b.id ? ' <<< VÙNG ĐANG CHỌN' : ''} ${b.tag} ${b.block ? JSON.stringify(words(b)) : `(khung, tổng ${b.slots.length} ô)`}`)
  // Vùng đang chọn luôn được gửi đủ; tài liệu quá dài thì chỉ kèm phần ở gần
  let a = at, z = at
  while (z < lines.length - 1 && list[z + 1].from < list[at].to) z++
  let size = lines.slice(a, z + 1).join('\n').length
  if (size > limit) throw new Error('Phần đang chọn quá dài. Hãy chọn một đoạn ngắn hơn.')
  for (let up = true, down = true; up || down;) {
    up &&= a > 0 && size + lines[a - 1].length < limit
    if (up) size += lines[--a].length + 1
    down &&= z < lines.length - 1 && size + lines[z + 1].length < limit
    if (down) size += lines[++z].length + 1
  }
  return { text: lines.slice(a, z + 1).join('\n'), cut: a > 0 || z < lines.length - 1 }
}

// Bấm vào một dòng trong một bước thì "Thêm bước" phải hiểu là cả danh sách các bước
export function listAround(map, id) {
  const total = Math.max(...[...map.values()].map(b => b.slots.length))
  for (let b = map.get(id); b; b = map.get(b.parent)) {
    const up = map.get(b.parent)
    if (!up) break
    if (/^(p|h[1-6]|td|th)$/.test(b.tag) || INLINE.has(b.tag)) continue
    if ([...map.values()].filter(x => x.parent === b.parent && x.tag === b.tag && x.cls === b.cls).length < 2) continue
    // Gần như cả trang thì không còn là một danh sách
    return total > 20 && up.slots.length > total * 0.6 ? id : up.id
  }
  return id
}

export function checkAnswer(answer, map, pick) {
  const bad = t => { throw new Error(t) }
  let a
  try { a = JSON.parse(answer.trim().replace(/^```(json)?\s*|\s*```$/g, '')) } catch { bad('không phải JSON') }
  if (!Array.isArray(a?.viec) || typeof a.tom_tat !== 'string') bad('thiếu tom_tat hoặc viec')
  const scope = map.get(pick), inside = b => b && b.from >= scope.from && b.to <= scope.to, used = new Set(), numbers = s => clean(s).replace(/\d+/g, '#')
  for (const v of a.viec) {
    if (v?.loai !== 'sua' && v?.loai !== 'them') bad('loại việc lạ')
    if (!Array.isArray(v.chu) || v.chu.some(s => typeof s !== 'string' || /<\/?[a-z][^>]*>/i.test(s))) bad('chu phải là chữ thường, không có mã HTML')
    const b = map.get(v.loai === 'sua' ? v.khoi : v.khuon)
    if (!b) bad('mã khối không có thật')
    if (v.chu.length !== b.slots.length) bad(`khối ${b.id} có ${b.slots.length} ô nhưng chu có ${v.chu.length} phần tử`)
    if (v.loai === 'sua') {
      if (!b.block) bad(`${b.id} là khung, hãy sửa từng khối bên trong`)
      if (used.has(b.id)) bad(`sửa khối ${b.id} hai lần`)
      used.add(b.id)
      // Ngoài vùng chọn chỉ được đánh lại số ở phía sau
      if (!inside(b) && !(b.from >= scope.to && b.slots.every((s, k) => numbers(s.value) === numbers(v.chu[k])))) bad(`khối ${b.id} nằm ngoài vùng đang chọn`)
    } else {
      const after = map.get(v.sau)
      if (!inside(after)) bad('chỗ thêm nằm ngoài vùng đang chọn')
      if (FIXED.has(b.tag) || FIXED.has(after.tag) || ((STRICT.has(b.tag) || STRICT.has(after.tag)) && b.tag !== after.tag)) bad(`không đặt được ${b.tag} sau ${after.tag}`)
      if (v.chu.every(s => !s.trim())) bad('khối mới không có chữ')
    }
  }
  return { summary: a.tom_tat, items: a.viec }
}

// Ghi các việc đã kiểm tra vào mã nguồn còn mã số
export function applyItems(src, items, map) {
  const cuts = []
  const put = (slot, t) => {
    const l = slot.sourceCodeLocation, raw = src.slice(l.startOffset, l.endOffset)
    return /^\s*/.exec(raw)[0] + escText(clean(t)) + /\s*$/.exec(raw)[0]
  }
  items.forEach((v, i) => {
    if (v.loai === 'sua') {
      map.get(v.khoi).slots.forEach((s, k) => { if (clean(s.value) !== clean(v.chu[k])) cuts.push([s.sourceCodeLocation.startOffset, s.sourceCodeLocation.endOffset, i, put(s, v.chu[k])]) })
      return
    }
    const b = map.get(v.khuon), at = map.get(v.sau).to
    let h = src.slice(b.from, b.to)
    for (let k = b.slots.length - 1; k >= 0; k--) {
      const l = b.slots[k].sourceCodeLocation
      h = h.slice(0, l.startOffset - b.from) + put(b.slots[k], v.chu[k]) + h.slice(l.endOffset - b.from)
    }
    cuts.push([at, at, i, strip(h)])
  })
  // Từ dưới lên; cùng một chỗ thì việc sau chèn trước để giữ thứ tự
  cuts.sort((x, y) => y[0] - x[0] || y[1] - x[1] || y[2] - x[2])
  for (const [f, t, , h] of cuts) src = src.slice(0, f) + h + src.slice(t)
  return src
}
