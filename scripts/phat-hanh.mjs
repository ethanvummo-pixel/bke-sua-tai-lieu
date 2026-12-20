// Phát hành bản mới: node scripts/phat-hanh.mjs "Nội dung thay đổi"
// Kiểm tra, đóng gói, thử trên bản đóng gói, rồi mới đưa lên GitHub.
// node scripts/phat-hanh.mjs --kiem   chỉ kiểm tra; lần phát hành sau dùng lại kết quả nếu mã nguồn chưa đổi
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const tag = 'v' + pkg.version, only = process.argv[2] === '--kiem', notes = only ? 'kiểm tra' : process.argv[2]
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', ...o })
const out = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8' }).trim()
const stop = t => { console.error('DỪNG: ' + t); process.exit(1) }

if (!notes) stop('cần ghi nội dung thay đổi')
if (out('git', ['status', '--porcelain'])) stop('còn thay đổi chưa commit')
if (out('git', ['ls-remote', '--tags', 'origin', tag])) stop(`bản ${tag} đã phát hành, hãy tăng version trong package.json`)

const exe = `dist/Cai-dat-BKE-Sua-Tai-Lieu-${pkg.version}.exe`
const files = [exe, exe + '.blockmap', 'dist/latest.yml']
const stamp = path.join(root, 'dist/da-kiem.json')
const sign = () => JSON.stringify({ commit: out('git', ['rev-parse', 'HEAD']), files: files.map(f => createHash('sha512').update(fs.readFileSync(path.join(root, f))).digest('hex')) })
let ready = false
try { ready = fs.readFileSync(stamp, 'utf8') === sign() } catch { /* chưa kiểm tra lần nào */ }
if (ready) console.log('Dùng lại bản đã kiểm tra, mã nguồn và bộ cài chưa đổi')
else {
  fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true })
  const job = args => new Promise((ok, no) => spawn(process.execPath, args, { cwd: root, stdio: 'inherit' }).on('exit', c => (c ? no(new Error('Trượt: ' + args.join(' '))) : ok())))
  const tested = fs.existsSync(path.join(root, 'test'))
  // Đóng gói và kiểm tra phần lõi không phụ thuộc nhau nên chạy cùng lúc
  await Promise.all([job(['node_modules/electron-builder/cli.js', '--win', 'nsis', '--publish', 'never']), tested && job(['--test', 'test/*.test.mjs'])])
  if (tested) {
    // Các bài này điều khiển cửa sổ thật nên phải chạy lần lượt
    for (const t of ['run', 'kham-loi', 'co-dan', 'tro-ly-ai', 'the-file', 'mo-lai', 'trang-pdf', 'doc-dien-thoai']) run(process.execPath, [`test/e2e/${t}.mjs`], { env: { ...process.env, BKE_EXE: path.join(root, 'dist/win-unpacked', pkg.build.productName + '.exe') } })
  } else console.warn('Không có thư mục test: bỏ qua phần kiểm tra')
  for (const f of files) if (!fs.existsSync(path.join(root, f))) stop('thiếu ' + f)
  if (tested) fs.writeFileSync(stamp, sign())
}
if (only) { console.log('Đã kiểm tra xong, chưa phát hành'); process.exit(0) }
run('git', ['push', 'origin', 'HEAD'])
// Đưa đủ file lên bản nháp rồi mới công bố, để không máy nào thấy bản dở dang
// Bản sao tên cố định, để link tải trực tiếp không đổi qua các phiên bản
const fixed = path.join(root, 'dist/Cai-dat-BKE.exe')
fs.copyFileSync(path.join(root, exe), fixed)
run('gh', ['release', 'create', tag, ...files, fixed, '--draft', '--title', `Bản ${pkg.version}`, '--notes', notes, '--target', out('git', ['rev-parse', 'HEAD'])])
run('gh', ['release', 'edit', tag, '--draft=false', '--latest'])
console.log('Đã phát hành ' + tag)
