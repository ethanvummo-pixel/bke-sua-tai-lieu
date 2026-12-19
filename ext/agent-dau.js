// Phần đầu của agent.js: thay cho cầu nối của app Windows. Phần còn lại lấy nguyên từ src/preload.cjs
const port = window.__bke
delete window.__bke
document.currentScript?.remove()

const waiting = new Map(), heard = []
let count = 0
port.onmessage = ({ data: m }) => {
  if (m.re) { waiting.get(m.re)?.(m.value); waiting.delete(m.re) } else for (const fn of heard) fn(null, m.agent)
}
const ipcRenderer = {
  send: (channel, value) => port.postMessage({ channel, value }),
  invoke: (channel, ...args) => new Promise(r => { waiting.set(++count, r); port.postMessage({ channel, args, n: count }) }),
  on: (_channel, fn) => heard.push(fn),
}
const webUtils = { getPathForFile: () => '' } // file thả vào được trang ngoài nhận

// Trang cách ly không có chỗ ghi nhớ; cho tài liệu một chỗ tạm để code của nó không bị lỗi
for (const name of ['localStorage', 'sessionStorage']) {
  try { window[name].length } catch {
    const m = new Map()
    Object.defineProperty(window, name, { configurable: true, value: { getItem: k => m.get(String(k)) ?? null, setItem: (k, v) => { m.set(String(k), String(v)) }, removeItem: k => { m.delete(String(k)) }, clear: () => m.clear(), key: i => [...m.keys()][i] ?? null, get length() { return m.size } } })
  }
}
try { document.cookie } catch { Object.defineProperty(document, 'cookie', { configurable: true, get: () => '', set: () => {} }) }

// Liên kết sang file khác sẽ làm mất trang đang sửa
window.addEventListener('click', e => {
  const a = e.target.closest?.('a[href]'), h = a?.getAttribute('href').trim()
  if (a && !/^(#|https?:|javascript:)/i.test(h)) e.preventDefault()
}, true)
window.addEventListener('dragenter', () => ipcRenderer.send('agent:event', { type: 'dragin' }), true)
