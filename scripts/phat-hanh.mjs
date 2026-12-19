// Phát hành bản mới: node scripts/phat-hanh.mjs "Nội dung thay đổi"
// Kiểm tra, đóng gói, thử trên bản đóng gói, rồi mới đưa lên GitHub.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const tag = 'v' + pkg.version, notes = process.argv[2]
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', ...o })
const out = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8' }).trim()
const stop = t => { console.error('DỪNG: ' + t); process.exit(1) }

if (!notes) stop('cần ghi nội dung thay đổi')
if (out('git', ['status', '--porcelain'])) stop('còn thay đổi chưa commit')
if (out('git', ['ls-remote', '--tags', 'origin', tag])) stop(`bản ${tag} đã phát hành, hãy tăng version trong package.json`)

fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true })
const job = args => new Promise((ok, no) => spawn(process.execPath, args, { cwd: root, stdio: 'inherit' }).on('exit', c => (c ? no(new Error('Trượt: ' + args.join(' '))) : ok())))
const tested = fs.existsSync(path.join(root, 'test'))
// Đóng gói và kiểm tra phần lõi không phụ thuộc nhau nên chạy cùng lúc
await Promise.all([job(['node_modules/electron-builder/cli.js', '--win', 'nsis', '--publish', 'never']), tested && job(['--test', 'test/*.test.mjs'])])
if (tested) {
  // Các bài này điều khiển cửa sổ thật nên phải chạy lần lượt
  for (const t of ['run', 'kham-loi', 'mo-lai']) run(process.execPath, [`test/e2e/${t}.mjs`], { env: { ...process.env, BKE_EXE: path.join(root, 'dist/win-unpacked', pkg.build.productName + '.exe') } })
} else console.warn('Không có thư mục test: bỏ qua phần kiểm tra')

const exe = `dist/Cai-dat-BKE-Sua-Tai-Lieu-${pkg.version}.exe`
const files = [exe, exe + '.blockmap', 'dist/latest.yml']
for (const f of files) if (!fs.existsSync(path.join(root, f))) stop('thiếu ' + f)
run('git', ['push', 'origin', 'HEAD'])
// Đưa đủ file lên bản nháp rồi mới công bố, để không máy nào thấy bản dở dang
run('gh', ['release', 'create', tag, ...files, '--draft', '--title', `Bản ${pkg.version}`, '--notes', notes, '--target', out('git', ['rev-parse', 'HEAD'])])
run('gh', ['release', 'edit', tag, '--draft=false', '--latest'])
console.log('Đã phát hành ' + tag)
