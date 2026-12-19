// Tiện ích: nhờ cầu nối trên máy chạy Claude Code. Thay cho src/core/chay-claude.mjs của app
import { aiError } from '../src/core/ai-loi.mjs'

const HOST = 'vn.bke.cau_noi'
export function send(message, signal) {
  return new Promise((ok, no) => {
    if (signal?.aborted) return no(aiError('dung'))
    const port = chrome.runtime.connectNative(HOST)
    // Ngắt cầu nối là Claude dừng theo
    const stop = () => { port.disconnect(); no(aiError('dung')) }, end = fn => { signal?.removeEventListener('abort', stop); fn() }
    signal?.addEventListener('abort', stop)
    port.onMessage.addListener(r => end(() => { port.disconnect(); r.loi ? no(aiError(r.loi)) : ok(r) }))
    port.onDisconnect.addListener(() => end(() => { const why = chrome.runtime.lastError?.message || ''; console.error('cầu nối', why); no(aiError(/not found|forbidden/i.test(why) ? 'chua-cau-noi' : 'loi')) }))
    port.postMessage(message)
  })
}
// Cầu nối chỉ nhận vài việc cố định, không nhận tham số tùy ý
export function run(args, { input = '', signal } = {}) {
  if (args[0] === 'auth') return send({ viec: args[1] === 'login' ? 'dang-nhap' : 'trang-thai' }, signal)
  const after = k => args[args.indexOf(k) + 1]
  return send({ viec: 'viet', quy_tac: after('--system-prompt'), khuon: after('--json-schema'), chu: input }, signal)
}
