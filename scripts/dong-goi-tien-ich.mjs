// Đóng gói tiện ích Chrome từ cùng mã nguồn với app: node scripts/dong-goi-tien-ich.mjs [thư mục ra]
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..'), ext = path.join(root, 'ext'), out = path.resolve(process.argv[2] || path.join(root, 'dist-ext'))
const read = f => fs.readFileSync(path.join(root, f), 'utf8'), write = (f, t) => fs.writeFileSync(path.join(out, f), t), must = (ok, t) => { if (!ok) throw new Error(t) }
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(path.join(out, 'mupdf'), { recursive: true })
const pkg = JSON.parse(read('package.json'))

// Phần lõi gọi Node thì trỏ sang bản thay thế cho trình duyệt; mupdf để riêng vì đi kèm file wasm
const swap = {
  name: 'thay-the',
  setup(b) {
    b.onResolve({ filter: /\/chay\.mjs$/ }, () => ({ path: path.join(ext, 'chay.mjs') }))
    b.onResolve({ filter: /^mupdf$/ }, () => ({ path: './mupdf/mupdf.js', external: true }))
    b.onResolve({ filter: /^node:/ }, a => ({ path: a.path, namespace: 'node' }))
    b.onLoad({ filter: /.*/, namespace: 'node' }, a => ({ resolveDir: ext, contents: a.path === 'node:path' ? "import { pathLike } from './thay-the.mjs'; export default pathLike" : a.path === 'node:os' ? "export default { homedir: () => '' }" : "export { default } from './thay-the.mjs'" }))
  },
}
fs.writeFileSync(path.join(ext, '.bo.mjs'), "export { Buffer, process } from './thay-the.mjs'\n")
try {
  await build({
    stdin: { contents: "import './bke.mjs'\nimport '../src/ui/app.js'\n", resolveDir: ext, sourcefile: 'index.mjs' },
    bundle: true, splitting: true, format: 'esm', target: 'chrome122', outdir: out, entryNames: 'tien-ich', chunkNames: 'phan-[hash]', charset: 'utf8', legalComments: 'inline', plugins: [swap], inject: [path.join(ext, '.bo.mjs')], logLevel: 'warning',
  })
} finally { fs.rmSync(path.join(ext, '.bo.mjs'), { force: true }) }
for (const f of ['mupdf.js', 'mupdf-wasm.js', 'mupdf-wasm.wasm']) fs.copyFileSync(path.join(root, 'node_modules/mupdf/dist', f), path.join(out, 'mupdf', f))

// Phần chạy trong trang lấy nguyên từ preload.cjs của app
const pre = read('src/preload.cjs'), at = pre.indexOf('function startAgent()')
must(at > 0 && pre.split('location.reload()').length === 2, 'preload.cjs đã đổi cấu trúc')
write('agent.js', `(() => {\n${read('ext/agent-dau.js')}\n${pre.slice(at).replace('location.reload()', "ipcRenderer.send('agent:reload')")}\nstartAgent()\n})()\n`)

const csp = /<meta http-equiv="Content-Security-Policy"[^>]*>\n/
let html = read('src/ui/index.html')
must(csp.test(html) && html.includes('<script src="app.js" type="module">'), 'index.html đã đổi cấu trúc')
html = html.replace(csp, '').replace('<script src="app.js" type="module">', '<script src="tien-ich.js" type="module">').replace('href="style.css">', 'href="style.css">\n<link rel="icon" href="icon48.png">')
  .replace(' <button id="checkUpdate">Kiểm tra bản mới</button>', '<button id="checkUpdate" hidden></button>')
  .replace('<p>Bấm nút bên dưới, hoặc kéo file từ thư mục thả vào đây.</p>', '<p>Bấm nút bên dưới, hoặc kéo file từ thư mục thả vào đây.<br>File nằm trên máy của bạn, không tải lên mạng.</p>')
write('index.html', html)
write('style.css', read('src/ui/style.css') + read('ext/them.css'))
write('trang.html', '<!DOCTYPE html><meta charset="utf-8"><script src="trang.js"></script>\n')
for (const f of ['nen.js', 'trang.js', 'in.js', 'icon16.png', 'icon48.png', 'icon128.png']) fs.copyFileSync(path.join(ext, f), path.join(out, f))
write('manifest.json', JSON.stringify({ ...JSON.parse(read('ext/manifest.json')), version: pkg.version }, null, 2))
fs.copyFileSync(path.join(root, 'LICENSE.txt'), path.join(out, 'LICENSE.txt'))
// File cài duy nhất: chứa cả tiện ích và cầu nối với AI, biên dịch bằng công cụ có sẵn trong Windows
const csc = path.join(process.env.WINDIR || '', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
if (fs.existsSync(csc)) {
  const to = path.join(root, 'dist-cau-noi'), zip = path.join(to, 'tien-ich.zip'), net = path.dirname(csc), src = path.join(ext, 'cau-noi')
  fs.rmSync(to, { recursive: true, force: true }); fs.mkdirSync(to, { recursive: true })
  execFileSync('powershell', ['-NoProfile', '-Command', 'Add-Type -A System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:TU, $env:DEN)'], { env: { ...process.env, TU: out, DEN: zip }, stdio: 'inherit' })
  execFileSync(csc, ['/nologo', '/codepage:65001', '/target:winexe', '/optimize+', '/out:' + path.join(to, 'Cai-BKE-vao-Chrome.exe'), '/win32icon:' + path.join(src, 'bke.ico'), '/win32manifest:' + path.join(src, 'app.manifest'), '/resource:' + zip + ',tien-ich.zip', ...['buoc-2', 'buoc-3a', 'buoc-3b'].map(x => `/resource:${path.join(src, x)}.png,${x}.png`),
    ...['System.Web.Extensions', 'System.Windows.Forms', 'System.Drawing', 'System.IO.Compression', 'System.IO.Compression.FileSystem'].map(x => '/r:' + path.join(net, x + '.dll')), path.join(src, 'CauNoi.cs')], { stdio: 'inherit' })
  fs.rmSync(zip)
}
const size = d => fs.readdirSync(d, { withFileTypes: true }).reduce((n, f) => n + (f.isDirectory() ? size(path.join(d, f.name)) : fs.statSync(path.join(d, f.name)).size), 0)
console.log(`Tiện ích ${pkg.version}: ${out}, ${(size(out) / 1e6).toFixed(1)} MB`)
