// App Windows: chạy thẳng Claude Code hoặc Codex có trên máy
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { aiError } from './ai-loi.mjs'

const TEN = { claude: 'Claude', chatgpt: 'ChatGPT' }
const CODEX_NPM = ['@openai/codex/node_modules/@openai/codex-win32-x64', '@openai/codex-win32-x64', '@openai/codex'].map(d => `npm/node_modules/${d}/vendor/x86_64-pc-windows-msvc/bin/codex.exe`)
export function find(which) {
  const test = process.env[which === 'claude' ? 'BKE_CLAUDE' : 'BKE_CODEX']
  if (test !== undefined) return test || null // bài thử dùng bản giả
  const name = which === 'claude' ? 'claude.exe' : 'codex.exe', { PATH = '', APPDATA = '', LOCALAPPDATA = '' } = process.env
  const list = [path.join(os.homedir(), '.local/bin', name), ...PATH.split(path.delimiter).filter(Boolean).map(d => path.join(d, name))]
  if (which !== 'claude') list.unshift(path.join(LOCALAPPDATA, 'Programs/OpenAI/Codex/bin/codex.exe'), ...CODEX_NPM.map(f => path.join(APPDATA, f)))
  return list.find(f => path.isAbsolute(f) && fs.existsSync(f)) || null
}
export const found = () => ({ claude: !!find('claude'), chatgpt: !!find('chatgpt') })

export function run(which, args, { input = '', files = {}, wait, signal } = {}) {
  const exe = find(which)
  return exe ? start(which, exe, args, { input, files, wait, signal }) : Promise.reject(aiError('chua-cai', TEN[which]))
}
// Chạy đúng lệnh cài mà OpenAI và Anthropic công bố; trình cài của họ tự kiểm tra file tải về
export async function install(which, signal) {
  const url = which === 'claude' ? 'https://claude.ai/install.ps1' : 'https://chatgpt.com/codex/install.ps1'
  const exe = process.env.BKE_CAI || path.join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe') // bài thử dùng bản giả
  if (!find(which)) await start(which, exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `[Net.ServicePointManager]::SecurityProtocol = 'Tls12'; irm ${url} | iex`], { wait: 1200000, signal, env: { CODEX_NON_INTERACTIVE: '1' } })
  if (!find(which)) throw aiError('chua-cai-duoc', TEN[which])
}

function start(which, exe, args, { input = '', files = {}, wait, signal, env = {} }) {
  if (signal?.aborted) return Promise.reject(aiError('dung'))
  // Thư mục tạm riêng để nó không đọc cấu hình của dự án nào
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'bke-ai-')), script = exe.endsWith('.mjs')
  for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(cwd, n), t)
  args = args.map(a => a.replace('{tep}', cwd.replace(/\\/g, '/')))
  return new Promise((ok, no) => {
    const p = spawn(script ? process.execPath : exe, script ? [exe, ...args] : args, { cwd, windowsHide: true, env: { ...process.env, ...env, ...(script && { ELECTRON_RUN_AS_NODE: '1' }) } })
    const out = [], err = []
    let why = null
    const stop = code => { why ??= code; if (process.platform === 'win32') spawn('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }).on('error', () => p.kill()); else p.kill() }, onAbort = () => stop('dung'), timer = setTimeout(() => stop('cham'), wait)
    const end = fn => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); fs.rm(cwd, { recursive: true, force: true, maxRetries: 3 }, () => {}); fn() }
    signal?.addEventListener('abort', onAbort)
    p.stdout.on('data', c => out.push(c))
    p.stderr.on('data', c => err.push(c))
    p.on('error', e => end(() => { console.error(which, e.message); no(aiError('loi', TEN[which])) }))
    p.on('close', code => end(() => (why ? no(aiError(why, TEN[which])) : ok({ code, out: Buffer.concat(out).toString('utf8'), err: Buffer.concat(err).toString('utf8') }))))
    p.stdin.on('error', () => {})
    p.stdin.end(input)
  })
}
