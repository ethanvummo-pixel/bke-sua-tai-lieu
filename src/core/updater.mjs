// Tự kiểm tra và tải bản mới. Chỉ cài khi người dùng bấm nút, hoặc khi họ đóng app.
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import updaterPkg from 'electron-updater'

const { autoUpdater } = updaterPkg
const EVERY = 4 * 60 * 60 * 1000
const reopenFile = () => path.join(app.getPath('userData'), 'mo-lai.json')

export const update = { state: 'idle', version: null }

let tell = () => {}
function change(state, version = update.version) { Object.assign(update, { state, version }); tell(update) }

export function startUpdater(notify) {
  if (!app.isPackaged) return
  tell = notify
  const set = change
  autoUpdater.logger = null
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('update-available', i => set('loading', i.version))
  autoUpdater.on('update-downloaded', i => set('ready', i.version))
  autoUpdater.on('error', () => { if (update.state === 'installing') set('ready'); else if (update.state !== 'ready') set('idle', null) })
  const check = () => { if (update.state === 'idle') autoUpdater.checkForUpdates().catch(() => {}) }
  setTimeout(check, 3000)
  setInterval(check, EVERY).unref()
}

// Người dùng tự bấm kiểm tra: trả về câu trả lời để hiện ra
export async function checkNow() {
  if (!app.isPackaged) return { text: 'Bản đang chạy thử không tự cập nhật.' }
  if (update.state === 'ready') return { text: `Bản ${update.version} đã tải xong. Bấm nút cập nhật ở phía trên.` }
  if (update.state === 'loading') return { text: `Đang tải bản ${update.version}. Tải xong sẽ có nút báo ở phía trên.` }
  try {
    const r = await autoUpdater.checkForUpdates()
    return { text: r?.isUpdateAvailable ? `Có bản ${r.updateInfo.version}, đang tải. Tải xong sẽ có nút báo ở phía trên.` : 'Bạn đang dùng bản mới nhất.' }
  } catch { return { text: 'Chưa kiểm tra được bản mới. Hãy xem lại kết nối mạng rồi thử lại.' } }
}

// App chỉ đóng khi cửa sổ của bộ cài đã hiện, để người dùng luôn thấy có việc đang chạy
export async function installNow(files) {
  if (update.state !== 'ready') return false
  const flag = path.join(path.dirname(autoUpdater.installerPath), 'da-hien.txt')
  fs.rmSync(flag, { force: true })
  try { fs.writeFileSync(reopenFile(), JSON.stringify(files)) } catch { /* không mở lại được file thì thôi */ }
  change('installing')
  if (!autoUpdater.install(true, true)) change('ready')
  for (const end = Date.now() + 15000; update.state === 'installing' && Date.now() < end && !fs.existsSync(flag);) await new Promise(r => setTimeout(r, 60))
  if (update.state !== 'installing') { fs.rmSync(reopenFile(), { force: true }); return false }
  app.quit()
  return true
}

// Các file đang mở trước khi cập nhật
export function takeReopen() {
  try {
    const list = JSON.parse(fs.readFileSync(reopenFile(), 'utf8'))
    fs.rmSync(reopenFile(), { force: true })
    return Array.isArray(list) ? list.filter(f => typeof f === 'string' && fs.existsSync(f)) : []
  } catch { return [] }
}
