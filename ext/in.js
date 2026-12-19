// Bản in: đợi hình và font xong thì mở hộp thoại in, in xong báo để dọn khung
const port = window.__bke
addEventListener('load', async () => {
  await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))])
  print()
  port.postMessage({ xong: true })
})
