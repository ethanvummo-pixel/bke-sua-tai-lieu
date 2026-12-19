// Chạy Claude Code nguyên bản có trên máy. Người dùng đăng nhập trong chính Claude Code;
// app không đọc, không giữ phiên đăng nhập. Mọi công cụ đều tắt nên nó chỉ nhận chữ và trả chữ.
import { aiError } from './ai-loi.mjs'
import { run } from './chay-claude.mjs'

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
