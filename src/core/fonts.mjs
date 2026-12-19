// Danh mục font cài trên máy Windows, đọc thẳng từ file font.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const DIRS = [
  path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts'),
  path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Microsoft', 'Windows', 'Fonts'),
]
const VIET = [...'ưỡệộẵỷĐ'].map(c => c.codePointAt(0))

function readAt(fd, pos, len) {
  const b = Buffer.alloc(len)
  const n = fs.readSync(fd, b, 0, len, pos)
  return b.subarray(0, n)
}

function cmapHas(b, cp) {
  let best = 0
  for (let i = 0, n = b.readUInt16BE(2); i < n; i++) {
    const pid = b.readUInt16BE(4 + i * 8), eid = b.readUInt16BE(6 + i * 8), off = b.readUInt32BE(8 + i * 8)
    if ((pid === 3 && (eid === 1 || eid === 10)) || pid === 0) if (b.readUInt16BE(off) === 4) best = off
  }
  if (!best) return false
  const seg = b.readUInt16BE(best + 6) / 2, end = best + 14, start = end + seg * 2 + 2
  for (let i = 0; i < seg; i++) if (cp <= b.readUInt16BE(end + i * 2)) {
    if (cp < b.readUInt16BE(start + i * 2)) return false
    const delta = b.readUInt16BE(start + seg * 2 + i * 2), rp = start + seg * 4 + i * 2, ro = b.readUInt16BE(rp)
    if (!ro) return ((cp + delta) & 0xffff) !== 0
    return b.readUInt16BE(rp + ro + (cp - b.readUInt16BE(start + i * 2)) * 2) !== 0
  }
  return false
}

function readFace(fd, base, file, index) {
  const num = readAt(fd, base, 12).readUInt16BE(4), dir = readAt(fd, base + 12, num * 16), t = {}
  for (let i = 0; i < num; i++) t[dir.toString('latin1', i * 16, i * 16 + 4)] = [dir.readUInt32BE(i * 16 + 8), dir.readUInt32BE(i * 16 + 12)]
  if (!t.name || !t.cmap || !(t.glyf || t['CFF '])) return null
  const nb = readAt(fd, ...t.name), names = {}, str = nb.readUInt16BE(4)
  for (let i = 0, n = nb.readUInt16BE(2); i < n; i++) {
    const o = 6 + i * 12, id = nb.readUInt16BE(o + 6)
    if (nb.readUInt16BE(o) !== 3 || ![1, 2, 4, 6, 16, 17].includes(id)) continue
    const s = Buffer.from(nb.subarray(str + nb.readUInt16BE(o + 10), str + nb.readUInt16BE(o + 10) + nb.readUInt16BE(o + 8))).swap16().toString('utf16le')
    if (!names[id] || nb.readUInt16BE(o + 4) === 0x409) names[id] = s
  }
  let weight = 400, italic = false
  if (t['OS/2']) { const b = readAt(fd, t['OS/2'][0], 64); weight = b.readUInt16BE(4); italic = !!(b.readUInt16BE(62) & 1) }
  const cmap = readAt(fd, ...t.cmap)
  return { file, index, ps: names[6] || '', family: names[16] || names[1] || '', legacy: names[1] || '', weight, italic, viet: VIET.every(c => cmapHas(cmap, c)) }
}

let faces
export function allFaces() {
  if (faces) return faces
  faces = []
  for (const d of DIRS) {
    let list = []
    try { list = fs.readdirSync(d) } catch { continue }
    for (const f of list) {
      if (!/\.(ttf|otf|ttc)$/i.test(f)) continue
      let fd
      try {
        fd = fs.openSync(path.join(d, f), 'r')
        const h = readAt(fd, 0, 12)
        const offs = h.toString('latin1', 0, 4) === 'ttcf'
          ? Array.from({ length: h.readUInt32BE(8) }, (_, i) => readAt(fd, 12 + i * 4, 4).readUInt32BE(0)) : [0]
        offs.forEach((o, i) => { const x = readFace(fd, o, path.join(d, f), i); if (x) faces.push(x) })
      } catch { /* file font hỏng thì bỏ qua */ } finally { if (fd !== undefined) fs.closeSync(fd) }
    }
  }
  return faces
}

// Trong trình duyệt, danh sách font do tiện ích đưa vào
export const setFaces = list => { faces = list; memos.forEach(m => m.clear()) }

// Các họ font gõ được đủ dấu tiếng Việt
export const vietFamilies = () => [...new Set(allFaces().filter(f => f.viet && f.family).map(f => f.family))].sort((a, b) => a.localeCompare(b))

const norm = s => s.toLowerCase().replace(/[\s_,-]|mt$|^ps/g, '')
export const cleanName = n => n.replace(/^[A-Z]{6}\+/, '')

const memos = []
const memo = fn => { const m = new Map(); memos.push(m); return (...a) => { const k = a.join('|'); if (!m.has(k)) m.set(k, fn(...a)); return m.get(k) } }

export const pickFace = memo((family, bold, italic) => {
  const n = norm(family)
  const set = allFaces().filter(f => norm(f.family) === n || norm(f.legacy) === n)
  const want = bold ? 700 : 400
  return set.sort((a, b) => (a.italic !== italic) - (b.italic !== italic) || Math.abs(a.weight - want) - Math.abs(b.weight - want))[0]
})

// Tên họ font trong PDF, bỏ phần đậm nghiêng
export const pdfFamily = memo(n => norm(cleanName(n || '').replace(/PSMT|PS|MT$/g, '')).replace(/(semi|demi|extra|ultra)?(bold|black|heavy|regular|medium|light|thin|roman|book)?(italic|oblique)?$/, ''))

// Tìm font trên máy ứng với tên font ghi trong PDF
export const faceForPdf = memo(pdfName => {
  const raw = cleanName(pdfName || ''), n = norm(raw)
  if (!n) return undefined
  const exact = allFaces().find(f => norm(f.ps) === n)
  if (exact) return exact
  const bold = /bold|black|heavy/i.test(raw), italic = /italic|oblique/i.test(raw)
  const fam = raw.replace(/PSMT|PS|MT$/g, '').replace(/[-,]?(semi|demi|extra)?(bold|black|heavy|regular|medium|light)?(italic|oblique)?$/i, '')
  return pickFace(fam, bold, italic)
})
