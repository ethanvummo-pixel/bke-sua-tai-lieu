// Chuyển chữ tiếng Việt kiểu cũ hoặc bị đọc sai mã về Unicode.
const pairs = (from, to) => [...from].map((c, i) => [c, [...to][i]])
const TCVN = new Map([
  ...pairs('µ¸¶·¹', 'àáảãạ'), ...pairs('¨»¾¼½Æ', 'ăằắẳẵặ'), ...pairs('©ÇÊÈÉË', 'âầấẩẫậ'), ['®', 'đ'],
  ...pairs('ÌÐÎÏÑ', 'èéẻẽẹ'), ...pairs('ªÒÕÓÔÖ', 'êềếểễệ'), ...pairs('×ÝØÜÞ', 'ìíỉĩị'),
  ...pairs('ßãáâä', 'òóỏõọ'), ...pairs('«åèæçé', 'ôồốổỗộ'), ...pairs('¬êíëìî', 'ơờớởỡợ'),
  ...pairs('ïóñòô', 'ùúủũụ'), ...pairs('\u00adõøö÷ù', 'ưừứửữự'), ...pairs('úýûüþ', 'ỳýỷỹỵ'),
  ...pairs('¡¢§£¤¥¦', 'ĂÂĐÊÔƠƯ'),
])

const VNI = new Map()
const add = (base, marks, out) => [...marks].forEach((m, i) => {
  const o = [...out][i]
  VNI.set(base + m, o)
  for (const b of [base.toUpperCase()]) for (const k of [m, m.toUpperCase()]) VNI.set(b + k, o.toUpperCase())
})
add('a', 'øùûõïâêàáåãäèéúüë', 'àáảãạâăầấẩẫậằắẳẵặ')
add('e', 'øùûõïâàáåãä', 'èéẻẽẹêềếểễệ')
add('o', 'øùûõïâàáåãä', 'òóỏõọôồốổỗộ')
add('u', 'øùûõï', 'ùúủũụ')
add('y', 'øùûõ', 'ỳýỷỹ')
add('ô', 'øùûõï', 'ờớởỡợ')
add('ö', 'øùûõï', 'ừứửữự')
for (const [a, b] of [['ô', 'ơ'], ['ö', 'ư'], ['ñ', 'đ'], ['æ', 'ỉ'], ['ó', 'ĩ'], ['ò', 'ị'], ['î', 'ỵ']]) { VNI.set(a, b); VNI.set(a.toUpperCase(), b.toUpperCase()) }

export function oldKind(font) {
  const f = (font || '').replace(/^[A-Z]{6}\+/, '')
  return /^\.?vn[a-z]/i.test(f) && !/^vni/i.test(f) ? 'tcvn3' : /^vni/i.test(f) ? 'vni' : null
}
// Họ font kiểu cũ tên kết thúc bằng H là font chữ hoa
const capsFont = f => /^\.?vn\w*[a-z]h\b/i.test((f || '').replace(/^[A-Z]{6}\+/, '')) && /H\b/.test(f)

const CP1252 = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ'
export function fixUtf8(s) {
  // Từng cụm ký tự bị đọc sai được giải mã riêng, phần chữ đúng giữ nguyên
  return s.replace(/[\u0080-\u00ff\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013-\u2122]+/g, part => {
    const bytes = []
    for (const c of part) {
      const n = c.codePointAt(0), i = CP1252.indexOf(c)
      if (i >= 0) bytes.push(0x80 + i); else if (n < 256) bytes.push(n); else return part
    }
    try { return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)) } catch { return part }
  })
}

export function recode(s, how, font = '') {
  if (how === 'utf8') return fixUtf8(s)
  if (how === 'tcvn3') { const t = [...s].map(c => TCVN.get(c) ?? c).join(''); return capsFont(font) ? t.toUpperCase() : t }
  if (how === 'vni') {
    let out = ''
    for (let i = 0; i < s.length; i++) {
      const two = VNI.get(s.slice(i, i + 2))
      if (two) { out += two; i++ } else out += VNI.get(s[i]) ?? s[i]
    }
    return out
  }
  return s
}
