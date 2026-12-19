// Bấm biểu tượng: đang xem file HTML hoặc PDF thì mở luôn file đó để sửa, còn lại thì mở trang trống
chrome.action.onClicked.addListener(async tab => {
  // File trên máy đã là bản mới mà trình duyệt còn giữ bản cũ: nạp lại, trừ khi đang có tài liệu mở
  try {
    const { version } = await (await fetch('manifest.json', { cache: 'no-store' })).json()
    if (version !== chrome.runtime.getManifest().version && !(await chrome.runtime.getContexts({ contextTypes: ['TAB'] })).length) return chrome.runtime.reload()
  } catch { /* đang thay file, lần sau nạp */ }
  let file = ''
  try { const u = new URL(tab.url || ''); if (/^(file|https?):$/.test(u.protocol) && /\.(html?|pdf)$/i.test(decodeURIComponent(u.pathname))) file = u.origin === 'null' ? 'file://' + u.pathname : u.origin + u.pathname + u.search } catch { /* trang trống */ }
  chrome.tabs.create({ url: chrome.runtime.getURL('index.html') + (file ? '#' + encodeURIComponent(file) : ''), index: tab.index + 1 })
})
chrome.runtime.onInstalled.addListener(({ reason }) => { if (reason === 'install' || reason === 'update') chrome.tabs.create({ url: 'index.html' }) })
