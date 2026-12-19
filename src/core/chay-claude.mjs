// App Windows: chạy thẳng Claude Code có trên máy
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { aiError } from './ai-loi.mjs'

export function findClaude() {
  if (process.env.BKE_CLAUDE) return process.env.BKE_CLAUDE // bài thử dùng bản giả
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude'
  return [path.join(os.homedir(), '.local', 'bin'), ...(process.env.PATH || '').split(path.delimiter)].filter(Boolean).map(d => path.join(d, name)).find(f => fs.existsSync(f)) || null
}

export function run(args, { input = '', wait, signal } = {}) {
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
