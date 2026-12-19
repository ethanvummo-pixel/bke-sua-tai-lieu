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

// ---- Ghép lại chữ tiếng Việt bị tách ----
const ONSET = ['ngh', 'ng', 'nh', 'ch', 'gh', 'gi', 'kh', 'ph', 'qu', 'th', 'tr', ...'bcdđghklmnprstvx', '']
const RHYME = new Set(('a ac ach ai am an ang anh ao ap at au ay ăc ăm ăn ăng ăp ăt âc âm ân âng âp ât âu ây e ec em en eng eo ep et ê êch êm ên êng ênh êp êt êu ' +
  'i ia ich im in inh ip it iu iêc iêm iên iêng iêp iêt iêu o oa oac oach oai oam oan oang oanh oao oap oat oay oăc oăm oăn oăng oăt oc oe oen oeo oet oi om on ong oong op ot ' +
  'ô ôc ôi ôm ôn ông ôp ôt ơ ơi ơm ơn ơp ơt u ua uân uâng uât uây uc uê uêch uên uênh ui um un ung uơ up ut uy uya uych uynh uyên uyêt uyt uyn uyu uôc uôi uôm uôn uông uôt ' +
  'ư ưa ưc ưi ưm ưn ưng ưt ưu ươc ươi ươm ươn ương ươp ươt ươu y yêm yên yêng yêt yêu yt ych ynh yn').split(' '))
const TONES = /[\u0300\u0301\u0303\u0309\u0323]/g
const MARKED = /[ăâđêôơưĂÂĐÊÔƠƯ\u00c0-\u00c3\u00c8-\u00ca\u00cc\u00cd\u00d2-\u00d5\u00d9\u00da\u00dd\u00e0-\u00e3\u00e8-\u00ea\u00ec\u00ed\u00f2-\u00f5\u00f9\u00fa\u00fd\u0128\u0129\u0168\u0169\u1ea0-\u1ef9]/

// Một âm tiết tiếng Việt đúng chính tả
export function isSyllable(w) {
  const d = w.toLowerCase().normalize('NFD'), tones = d.match(TONES) || []
  if (tones.length > 1) return false
  const flat = d.replace(TONES, '').normalize('NFC')
  for (const o of ONSET) if (flat.startsWith(o)) {
    const r = flat.slice(o.length)
    // ngh, gh, k chỉ đứng trước i, e, ê, y; còn ng, g, c thì ngược lại
    if (/^(ngh|gh|k)$/.test(o) ? !/^[ieêy]/.test(r) : /^(ng|g|c)$/.test(o) && /^[ieêy]/.test(r)) continue
    // Âm kết thúc bằng c, ch, p, t chỉ đi với dấu sắc hoặc nặng
    if (RHYME.has(r) && (!/(c|ch|p|t)$/.test(r) || /[\u0301\u0323]/.test(tones[0] || ''))) return true
  }
  return /^gi$/.test(flat)
}

// "T i ế n g V i ệ t" mất cả ranh giới từ: cắt lại theo âm tiết, chữ hoa mở đầu từ mới
function cutSyllables(s) {
  const caps = s === s.toUpperCase(), best = [0]
  for (let i = 1; i <= s.length; i++) for (let j = Math.max(0, i - 7); j < i; j++) {
    const w = s.slice(j, i)
    if (best[j] === undefined || (!caps && /\p{Lu}/u.test(w.slice(1))) || !isSyllable(w)) continue
    const n = (best[j]?.n || 0) + 1
    if (best[i] === undefined || n < best[i].n) best[i] = { n, j }
  }
  if (!best[s.length]) return null
  const out = []
  for (let i = s.length; i > 0; i = best[i].j) out.unshift(s.slice(best[i].j, i))
  return out
}

// Sau các từ này hay có ký hiệu một chữ cái: "số m", "thứ i"
const BEFORE_SIGN = /^(số|độ|thứ|là|và|cỡ|hệ|tổ|cụ|lỗ|đó)$/i
function joinParts(p, sure) {
  const out = [], heads = []
  let strong = 0, weak = 0
  for (let i = 0; i < p.length;) {
    let n = 1
    for (let k = 2; k <= 4 && i + k <= p.length; k++) {
      const part = p.slice(i, i + k), w = part.join('')
      if (w.length > 7) break
      if (!(sure || MARKED.test(w)) || !isSyllable(w) || (w !== w.toUpperCase() && /\p{Lu}/u.test(w.slice(1)))) continue
      const odd = part.filter(x => !isSyllable(x)), tail = part.at(-1)
      // Chắc chắn: có mẩu không thể tự đứng thành từ, như "ng", "nă", "iệ"
      if (odd.some(x => x.length > 1) || (odd.length && k > 2)) { strong++; n = k; break }
      // Chưa chắc: chỉ một chữ cái đứng riêng, có thể là ký hiệu như "hằng số t", "thứ i", "phương án B ở"
      if (k === 2 && (sure || MARKED.test(w)) && (/^[cmnptouiy]$/i.test(tail) || (odd.length && part[0].length === 1))) { weak++; n = k; if (/^[a-z]$/.test(tail) && MARKED.test(part[0]) && !BEFORE_SIGN.test(part[0])) heads.push(part[0].toLowerCase()); break }
    }
    out.push(p.slice(i, i + n).join('')); i += n
  }
  return { out, strong, weak, heads }
}

// Trả về chữ đã ghép và loại lỗi gặp phải
export function tidy(s) {
  const kinds = new Set()
  // Dấu nằm rời sau chữ cái
  let t = s.replace(/([a-zA-Z\u00c0-\u01b0\u1ea0-\u1ef9\u0300-\u0323])[ \u00a0]([\u0300-\u0303\u0306\u0309\u031b\u0323])/g, '$1$2')
    .replace(/([aăâeêioôơuưyAĂÂEÊIOÔƠUƯY])([\u00b4\u02dc])(?=\p{L})/gu, (_, a, m) => a + (m === '\u00b4' ? '\u0301' : '\u0303')).normalize('NFC')
  if (t !== s) kinds.add('tachdau')
  const glued = t.replace(/(\p{L})[\u200b\ufeff\u2060]+(?=\p{L})/gu, '$1')
  // Con số, dấu phẩy chia câu thành nhiều mẩu nên phải gom dấu hiệu của cả câu: "Mỗi ngà y 30 phú t, trong 21 ngà y"
  const RUN = /\p{L}+(?: \p{L}+)+/gu, heads = (glued.match(RUN) || []).flatMap(r => joinParts(r.split(' '), false).heads)
  const split = new Set(heads).size >= 2 && heads.length * 5 >= glued.split(/\s+/).length
  const joined = glued
    // Từng chữ cái cách nhau một dấu cách
    .replace(/(?<![\p{L}\p{N}])\p{L}(?:[ \u00a0]\p{L}){3,}(?![\p{L}\p{N}])/gu, run => {
      const w = run.replace(/[ \u00a0]/g, ''), cut = MARKED.test(w) && cutSyllables(w)
      return cut && w.length / cut.length >= 2 ? cut.join(' ') : run
    })
    .replace(RUN, run => {
      const p = run.split(' ')
      const first = joinParts(p, false)
      if (!first.strong && split && first.weak) return first.out.join(' ')
      if (!first.strong && !(first.weak >= 3 && first.weak * 3 >= p.length)) return run
      // Đã chắc câu này bị tách thì ghép cả từ không dấu, như "N am"
      return joinParts(p, true).out.join(' ')
    })
  if (joined !== t) { kinds.add('tachchu'); t = joined }
  return { text: t, kinds: [...kinds] }
}

export function recode(s, how, font = '') {
  if (how === 'viet') return tidy(s).text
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
