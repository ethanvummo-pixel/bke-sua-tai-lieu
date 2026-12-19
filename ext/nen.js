// Bấm biểu tượng: đang xem file HTML hoặc PDF thì mở luôn file đó để sửa, còn lại thì mở trang trống
chrome.action.onClicked.addListener(tab => {
  let file = ''
  try { const u = new URL(tab.url || ''); if (/^(file|https?):$/.test(u.protocol) && /\.(html?|pdf)$/i.test(decodeURIComponent(u.pathname))) file = u.origin === 'null' ? 'file://' + u.pathname : u.origin + u.pathname + u.search } catch { /* trang trống */ }
  chrome.tabs.create({ url: chrome.runtime.getURL('index.html') + (file ? '#' + encodeURIComponent(file) : ''), index: tab.index + 1 })
})
