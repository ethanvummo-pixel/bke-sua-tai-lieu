// Thay cho các phần của Node mà phần lõi dùng: Buffer, đọc file font
const enc = new TextEncoder()
export class Buffer extends Uint8Array {
  static from(x, how = 'utf8') {
    if (typeof x !== 'string') { const u = x instanceof ArrayBuffer ? new Uint8Array(x) : x, b = new Buffer(u.length); b.set(u); return b }
    if (how !== 'latin1') return Buffer.from(enc.encode(x))
    const b = new Buffer(x.length)
    for (let i = 0; i < x.length; i++) b[i] = x.charCodeAt(i)
    return b
  }
  toString(how = 'utf8') {
    if (how === 'utf8') return new TextDecoder('utf-8', { ignoreBOM: true }).decode(this)
    let s = ''
    for (let i = 0; i < this.length; i += 32768) s += String.fromCharCode(...new Uint8Array(this.buffer, this.byteOffset + i, Math.min(32768, this.length - i)))
    return how === 'base64' ? btoa(s) : s
  }
}
export const process = { env: {}, pid: 0 }

// Phần lõi đọc font kiểu "cần là có ngay", trình duyệt thì phải chờ. Nên: thiếu gì thì ghi lại, tải xong rồi chạy lại.
// asked: đã hỏi danh sách font khi chưa có. data: font đã tải trọn. wanted: font đang thiếu
export const store = { ready: false, asked: false, data: new Map(), wanted: new Set() }
export default {
  readdirSync: () => { store.asked = true; return [] },
  readFileSync: f => {
    if (!store.data.has(f)) { store.wanted.add(f); throw new Error('Font chưa tải') }
    return store.data.get(f)
  },
}
export const pathLike = { join: (...a) => a.join('/') }
