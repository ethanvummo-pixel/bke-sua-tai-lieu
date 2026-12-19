import { store } from './thay-the.mjs'
import { setFaces, vietFamilies } from '../src/core/fonts.mjs'

export const allowed = async () => { try { return (await navigator.permissions.query({ name: 'local-fonts' })).state === 'granted' } catch { return false } }

const pen = document.createElement('canvas').getContext('2d')
const width = (f, s) => { pen.font = `72px ${f}`; return pen.measureText(s).width }
const here = f => ['monospace', 'serif'].some(g => width(`"${f}",${g}`, 'mmmwwliiQ@') !== width(g, 'mmmwwliiQ@'))
// Thiếu chữ có dấu thì trình duyệt mượn font khác, bề rộng sẽ thay đổi theo font mượn
const viet = f => [...'ưỡệộẵỷĐ'].every(c => width(`"${f}",monospace`, c) === width(`"${f}",serif`, c) || width('monospace', c) === width('serif', c))

const WEIGHTS = [[/thin|hairline/i, 100], [/(extra|ultra) ?light/i, 200], [/semi ?light/i, 350], [/light/i, 300], [/medium/i, 500], [/(semi|demi) ?bold|demi/i, 600], [/(extra|ultra) ?bold/i, 800], [/black|heavy/i, 900], [/bold/i, 700]]
const fonts = new Map()

// Lần đầu trình duyệt sẽ hỏi; phải gọi ngay sau một cú bấm của người dùng. Chỉ lấy tên, chưa đọc nội dung font
let loading = null
export function loadFonts() {
  return loading ??= (async () => {
    if (!window.queryLocalFonts) throw new Error('Trình duyệt này chưa cho đọc font. Hãy dùng Chrome hoặc Edge trên máy tính.')
    const list = await queryLocalFonts()
    if (!list.length) throw new Error('Cần cho phép đọc font trên máy thì mới sửa được chữ trong PDF.')
    const ok = new Map()
    setFaces(list.map((f, k) => {
      const file = 'font:' + k, style = f.fullName.replace(f.family, '') + ' ' + f.style
      if (!ok.has(f.family)) ok.set(f.family, viet(f.family))
      fonts.set(file, f)
      return { file, index: 0, ps: f.postscriptName, family: f.family, legacy: f.family, weight: WEIGHTS.find(([re]) => re.test(style))?.[1] || 400, italic: /italic|oblique/i.test(style), viet: ok.get(f.family) }
    }))
    store.ready = true
    return vietFamilies()
  })().catch(e => { loading = null; throw e })
}

// Một file .ttc chứa nhiều font: tách đúng font cần dùng ra thành file riêng
function single(buf, ps) {
  const v = new DataView(buf)
  if (v.getUint32(0) !== 0x74746366) return new Uint8Array(buf)
  const tables = at => Array.from({ length: v.getUint16(at + 4) }, (_, i) => { const o = at + 12 + i * 16; return { tag: v.getUint32(o), sum: v.getUint32(o + 4), off: v.getUint32(o + 8), len: v.getUint32(o + 12) } })
  const nameOf = at => {
    const t = tables(at).find(x => x.tag === 0x6e616d65)
    for (let i = 0, n = v.getUint16(t.off + 2), s = t.off + v.getUint16(t.off + 4); i < n; i++) {
      const o = t.off + 6 + i * 12
      if (v.getUint16(o) === 3 && v.getUint16(o + 6) === 6) return new TextDecoder('utf-16be').decode(new Uint8Array(buf, s + v.getUint16(o + 10), v.getUint16(o + 8)))
    }
  }
  const starts = Array.from({ length: v.getUint32(8) }, (_, i) => v.getUint32(12 + i * 4)), at = starts.find(a => nameOf(a) === ps) ?? starts[0], list = tables(at)
  let end = 12 + list.length * 16
  const out = new Uint8Array(end + list.reduce((n, t) => n + ((t.len + 3) & ~3), 0)), w = new DataView(out.buffer)
  out.set(new Uint8Array(buf, at, 12))
  list.forEach((t, i) => {
    const o = 12 + i * 16
    w.setUint32(o, t.tag); w.setUint32(o + 4, t.sum); w.setUint32(o + 8, end); w.setUint32(o + 12, t.len)
    out.set(new Uint8Array(buf, t.off, t.len), end); end += (t.len + 3) & ~3
  })
  return out
}

// Tải trọn các font vừa được hỏi tới
export async function loadWanted() {
  const want = [...store.wanted]
  store.wanted.clear()
  await Promise.all(want.map(async k => store.data.set(k, single(await (await fonts.get(k).blob()).arrayBuffer(), fonts.get(k).postscriptName))))
}

// Font cho file HTML: chỉ cần biết máy có hay không, không phải xin quyền
const COMMON = ['Arial', 'Arial Narrow', 'Bahnschrift', 'Be Vietnam Pro', 'Book Antiqua', 'Bookman Old Style', 'Calibri', 'Cambria', 'Candara', 'Century Gothic', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel', 'Courier New', 'Garamond', 'Georgia', 'Inter', 'Lora', 'Merriweather', 'Montserrat', 'Noto Sans', 'Noto Serif', 'Nunito', 'Open Sans', 'Palatino Linotype', 'Playfair Display', 'Roboto', 'Segoe UI', 'Source Sans Pro', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana']
export const commonFonts = () => COMMON.filter(f => here(f) && viet(f))
