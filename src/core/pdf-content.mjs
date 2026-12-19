// Đọc dòng lệnh vẽ của trang PDF để tìm và sửa đúng lệnh vẽ hình.
export const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]
export function inv(m) {
  const d = m[0] * m[3] - m[1] * m[2]
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]
}
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
export const num = v => (Math.abs(v) < 1e-6 ? '0' : String(+v.toFixed(5)))
export function unitBox(m) {
  const p = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => apply(m, x, y)), xs = p.map(q => q[0]), ys = p.map(q => q[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

const WS = /[\0\t\n\f\r ]/, DELIM = /[\0\t\n\f\r ()<>[\]{}/%]/
// Trả về mọi lệnh "/Tên Do" cùng vị trí trong chuỗi và ma trận tại đó
export function findDo(s, base = [1, 0, 0, 1, 0, 0]) {
  const out = [], stack = []
  let ctm = base, args = [], i = 0
  const n = s.length
  while (i < n) {
    const c = s[i]
    if (WS.test(c)) { i++; continue }
    const from = i
    if (c === '%') { while (i < n && s[i] !== '\n' && s[i] !== '\r') i++; continue }
    if (c === '(') {
      let d = 0
      do { if (s[i] === '\\') i++; else if (s[i] === '(') d++; else if (s[i] === ')') d--; i++ } while (i < n && d)
      args.push({ from }); continue
    }
    if (c === '<' && s[i + 1] !== '<') { while (i < n && s[i] !== '>') i++; i++; args.push({ from }); continue }
    if (c === '<' || c === '>') { i += 2; continue }
    if ('[]{}'.includes(c)) { i++; continue }
    if (c === ')') { i++; continue }
    i++
    while (i < n && !DELIM.test(s[i])) i++
    const t = s.slice(from, i)
    if (c === '/') { args.push({ from, name: t.slice(1) }); continue }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) { args.push({ from, v: +t }); continue }
    if (t === 'q') stack.push(ctm)
    else if (t === 'Q') { if (stack.length) ctm = stack.pop() }
    else if (t === 'cm') { const m = args.slice(-6).map(a => a.v); if (m.length === 6 && m.every(Number.isFinite)) ctm = mul(m, ctm) }
    else if (t === 'Do') { const a = args.at(-1); if (a?.name) out.push({ from: a.from, to: i, name: a.name.replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), ctm }) }
    else if (t === 'ID') { const m = /[\s]EI(?=[\s]|$)/.exec(s.slice(i)); i = m ? i + m.index + 3 : n }
    args = []
  }
  return out
}
