// Tiện ích: nhờ cầu nối trên máy chạy Claude Code hoặc Codex. Thay cho src/core/chay.mjs của app
import { aiError } from '../src/core/ai-loi.mjs'

const HOST = 'vn.bke.cau_noi', TEN = { claude: 'Claude', chatgpt: 'ChatGPT' }
export function send(message, signal) {
  return new Promise((ok, no) => {
    if (signal?.aborted) return no(aiError('dung'))
    const port = chrome.runtime.connectNative(HOST), ten = TEN[message.ai]
    // Ngắt cầu nối là AI dừng theo
    const stop = () => { port.disconnect(); no(aiError('dung')) }, end = fn => { signal?.removeEventListener('abort', stop); fn() }
    signal?.addEventListener('abort', stop)
    port.onMessage.addListener(r => end(() => { port.disconnect(); r.loi ? no(aiError(r.loi, ten)) : ok(r) }))
    port.onDisconnect.addListener(() => end(() => { const why = chrome.runtime.lastError?.message || ''; console.error('cầu nối', why); no(aiError(/not found|forbidden/i.test(why) ? 'chua-cau-noi' : 'loi', ten)) }))
    port.postMessage(message)
  })
}
// Cầu nối bản cũ chỉ biết Claude thì coi như chưa có, để mời cài lại
export async function found() {
  const r = await send({ viec: 'co-khong' })
  if (r.chatgpt === undefined) throw aiError('chua-cau-noi')
  return { claude: r.claude, chatgpt: r.chatgpt }
}
// Cầu nối chỉ nhận vài việc cố định, không nhận tham số tùy ý
export function run(ai, args, { input = '', files = {}, signal } = {}) {
  const after = k => args[args.indexOf(k) + 1]
  if (args[0] === 'auth' || args[0] === 'login') return send({ ai, viec: args[1] === 'status' ? 'trang-thai' : 'dang-nhap' }, signal)
  return send({ ai, viec: 'viet', quy_tac: files['quy-tac.md'] ?? after('--system-prompt'), khuon: files['khuon.json'] ?? after('--json-schema'), chu: input }, signal)
}
export const install = (ai, signal) => send({ ai, viec: 'cai' }, signal)
