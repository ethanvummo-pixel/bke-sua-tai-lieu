// Chạy Claude Code nguyên bản có trên máy. Người dùng đăng nhập trong chính Claude Code;
// app không đọc, không giữ phiên đăng nhập. Mọi công cụ đều tắt nên nó chỉ nhận chữ và trả chữ.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export class AiError extends Error { constructor(code, text) { super(text); this.code = code } }
const SAY = {
  'chua-cai': 'Máy chưa có Claude Code.',
  'dang-nhap': 'Claude chưa được đăng nhập. Hãy bấm Kết nối Claude.',
  'het-luot': 'Gói Claude của bạn đã dùng hết lượt. Hãy thử lại sau.',
  mang: 'Không kết nối được tới Claude. Hãy kiểm tra mạng rồi thử lại.',
  cham: 'Claude trả lời quá lâu. Hãy thử lại, hoặc chọn đoạn ngắn hơn.',
  dung: 'Đã dừng.',
  loi: 'Claude chưa viết được phần này. Hãy thử lại hoặc đổi cách yêu cầu.',
}
export const aiError = code => new AiError(code, SAY[code])
export const codeOf = t => (/hit your|usage limit|limit reached|rate.?limit|\b429\b/i.test(t) ? 'het-luot'
  : /log ?in|authenticat|oauth|\b401\b|api key/i.test(t) ? 'dang-nhap'
    : /connect|network|ENOTFOUND|ECONN|ETIMEDOUT|fetch failed|offline/i.test(t) ? 'mang' : 'loi')

const SCHEMA = JSON.stringify({
  type: 'object', additionalProperties: false, required: ['tom_tat', 'viec'],
  properties: {
    tom_tat: { type: 'string' },
    viec: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['loai', 'chu'],
        properties: { loai: { type: 'string', enum: ['sua', 'them'] }, khoi: { type: 'integer' }, sau: { type: 'integer' }, khuon: { type: 'integer' }, chu: { type: 'array', items: { type: 'string' } } },
      },
    },
  },
})

export function findClaude() {
  if (process.env.BKE_CLAUDE) return process.env.BKE_CLAUDE // bài thử dùng bản giả
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude'
  return [path.join(os.homedir(), '.local', 'bin'), ...(process.env.PATH || '').split(path.delimiter)].filter(Boolean).map(d => path.join(d, name)).find(f => fs.existsSync(f)) || null
}

function run(args, { input = '', wait, signal } = {}) {
  const exe = findClaude()
  if (!exe) return Promise.reject(aiError('chua-cai'))
  if (signal?.aborted) return Promise.reject(aiError('dung'))
  // Thư mục trống để nó không đọc cấu hình của dự án nào
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'bke-ai-')), script = exe.endsWith('.mjs')
  return new Promise((ok, no) => {
    const p = spawn(script ? process.execPath : exe, script ? [exe, ...args] : args, { cwd, windowsHide: true, env: script ? { ...process.env, ELECTRON_RUN_AS_NODE: '1' } : process.env })
    const out = [], err = []
    let why = null
    const stop = code => { why ??= code; p.kill() }, onAbort = () => stop('dung'), timer = setTimeout(() => stop('cham'), wait)
    const end = fn => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); fs.rm(cwd, { recursive: true, force: true, maxRetries: 3 }, () => {}); fn() }
    signal?.addEventListener('abort', onAbort)
    p.stdout.on('data', c => out.push(c))
    p.stderr.on('data', c => err.push(c))
    p.on('error', e => end(() => { console.error('claude', e.message); no(aiError('loi')) }))
    p.on('close', code => end(() => (why ? no(aiError(why)) : ok({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }))))
    p.stdin.on('error', () => {})
    p.stdin.end(input)
  })
}

export async function loggedIn(signal) {
  const r = await run(['auth', 'status', '--json'], { wait: 30000, signal })
  try { return !!JSON.parse(r.out).loggedIn } catch { return false }
}

// Claude Code tự mở trang đăng nhập của Anthropic trên trình duyệt rồi tự nhận kết quả
export async function login(signal) {
  await run(['auth', 'login'], { wait: 600000, signal })
  if (!(await loggedIn(signal))) throw aiError('dang-nhap')
}

export async function askClaude({ rules, text, signal }) {
  const r = await run(['-p', '--safe-mode', '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--output-format', 'json', '--json-schema', SCHEMA, '--system-prompt', rules], { input: text, wait: 240000, signal })
  let j
  try { j = JSON.parse(r.out); if (Array.isArray(j)) j = j.findLast(x => x.type === 'result') } catch { /* xử lý ngay dưới */ }
  if (!j || j.is_error) {
    const why = String(j?.result || r.err || r.out).slice(0, 300)
    console.error('claude', r.code, why)
    throw aiError(codeOf(why))
  }
  return j.structured_output ? JSON.stringify(j.structured_output) : String(j.result ?? '')
}
