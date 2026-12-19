// Khung cách ly: tài liệu chạy ở đây không chạm được tới tiện ích hay các trang khác
addEventListener('message', e => {
  if (e.source !== parent || !e.ports[0]) return
  Object.defineProperty(window, '__bke', { value: e.ports[0], configurable: true })
  const { html } = e.data
  document.open()
  document.write(html)
  document.close()
}, { once: true })
parent.postMessage('bke-san-sang', '*')
