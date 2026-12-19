// Mở, lưu an toàn và giữ bản gốc.
import fs from 'node:fs/promises'
import path from 'node:path'

export const kindOf = f => (/\.pdf$/i.test(f) ? 'pdf' : /\.html?$/i.test(f) ? 'html' : null)

export function decodeHtml(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buf), bom: true }
  if (buf[0] === 0xfe && buf[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(buf), bom: true }
  const bom = buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), bom } }
  // File kiểu cũ: lưu lại bằng UTF-8 có dấu hiệu đầu file để mọi trình duyệt đọc đúng
  catch { return { text: new TextDecoder('windows-1258').decode(buf), bom: true } }
}
export const encodeHtml = (text, bom) => Buffer.from((bom ? '\ufeff' : '') + text, 'utf8')

export function originalPath(file) {
  const p = path.parse(file)
  return path.join(p.dir, `${p.name}.goc${p.ext}`)
}

export async function stamp(file) {
  try { const s = await fs.stat(file); return s.mtimeMs + ':' + s.size } catch { return null }
}

export async function safeWrite(file, data, verify) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`)
  try {
    await fs.writeFile(tmp, data)
    const back = await fs.readFile(tmp)
    if (!back.equals(data)) throw new Error('Ghi file không trọn vẹn')
    if (verify) await verify(back)
    await fs.rename(tmp, file)
  } finally { await fs.rm(tmp, { force: true }) }
}

// Chép bản gốc đúng một lần, không bao giờ ghi đè
export async function keepOriginal(file) {
  try { await fs.copyFile(file, originalPath(file), fs.constants.COPYFILE_EXCL); return true }
  catch (e) { if (e.code === 'EEXIST') return false; throw e }
}
export const hasOriginal = file => fs.access(originalPath(file)).then(() => true, () => false)
