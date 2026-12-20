// Chuyển tài liệu PDF sang 1 file HTML đọc trên điện thoại như sách EPUB:
// chữ tự xuống dòng, chỉnh cỡ chữ to nhỏ, bôi xanh/đỏ/vàng, đánh dấu và chép ghi chú.

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function hashText(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(36)
}

const normEdge = s => s.trim().replace(/\d+/g, '#').replace(/\s+/g, ' ').toLowerCase()
const isPageNum = s => /^(?:trang|page|tr\.?)?\s*\d{1,4}(?:\s*[/|-]\s*\d{1,4})?$/i.test(s.trim())
const BULLET = /^\s*(?:[•●▪▸◦\-–—*]|\d{1,3}[.)]|[a-zA-Z][.)])\s+/

// Gom ký tự liên tiếp cùng kiểu đậm/nghiêng thành đoạn HTML sạch
function richRuns(chars) {
  if (!chars?.length) return ''
  let out = ''
  for (let i = 0; i < chars.length;) {
    const b = !!chars[i].bold, it = !!chars[i].italic
    let j = i, s = ''
    while (j < chars.length && !!chars[j].bold === b && !!chars[j].italic === it) s += chars[j++].c
    s = esc(s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''))
    if (b) s = `<b>${s}</b>`
    if (it) s = `<i>${s}</i>`
    out += s
    i = j
  }
  return out
}

// Sắp xếp thứ tự đọc trên 1 trang: nhận biết trang chia 2 cột rõ ràng
function orderItems(texts, figures, pageW) {
  const mid = pageW / 2
  const left = [], right = [], span = []
  for (const t of texts) {
    const w = t.box[2] - t.box[0]
    if (t.box[2] <= mid + 10 && w < pageW * 0.5) left.push(t)
    else if (t.box[0] >= mid - 10 && w < pageW * 0.5) right.push(t)
    else span.push(t)
  }
  const byY = (a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]
  const all = [...texts.map(t => ({ kind: 'text', box: t.box, t })), ...figures.map(f => ({ kind: 'image', box: f.box, f }))]
  if (left.length < 2 || right.length < 2) return all.sort(byY)

  // Chia trang thành các dải ngăn bởi tiêu đề/hình trải ngang cả 2 cột
  const dividers = [...span.map(t => ({ kind: 'text', box: t.box, t })), ...figures.filter(f => f.box[0] < mid - 12 && f.box[2] > mid + 12).map(f => ({ kind: 'image', box: f.box, f }))].sort(byY)
  const narrow = [...left.map(t => ({ kind: 'text', col: 0, box: t.box, t })), ...right.map(t => ({ kind: 'text', col: 1, box: t.box, t })),
    ...figures.filter(f => !(f.box[0] < mid - 12 && f.box[2] > mid + 12)).map(f => ({ kind: 'image', col: (f.box[0] + f.box[2]) / 2 < mid ? 0 : 1, box: f.box, f }))]
  const out = []
  let top = -Infinity
  for (const d of [...dividers, null]) {
    const bot = d ? d.box[1] : Infinity
    const band = narrow.filter(x => x.box[1] >= top && x.box[1] < bot)
    out.push(...band.filter(x => x.col === 0).sort(byY), ...band.filter(x => x.col === 1).sort(byY))
    if (d) { out.push(d); top = d.box[1] }
  }
  return out
}

export function extractReaderModel(pdfDoc, title = 'Tài liệu') {
  const info = pdfDoc.info(), count = info.pages.length
  const raw = []
  for (let i = 0; i < count; i++) raw.push({ size: info.pages[i], ...pdfDoc.items(i) })

  // Tìm dòng đầu trang / chân trang lặp lại để không ngắt mạch đọc
  const edgeHits = new Map()
  if (count >= 3) {
    raw.forEach((p, i) => {
      const seen = new Set()
      for (const t of p.texts) {
        if (t.lines.length !== 1 || t.text.length > 90) continue
        const zone = t.box[3] <= p.size.h * 0.085 ? 'T' : t.box[1] >= p.size.h * 0.915 ? 'B' : ''
        if (!zone) continue
        const key = zone + ':' + normEdge(t.text)
        if (!seen.has(key)) { seen.add(key); edgeHits.set(key, (edgeHits.get(key) || 0) + 1) }
      }
    })
  }
  const minRepeat = Math.max(2, Math.ceil(count * 0.55))
  const isEdgeNoise = (t, h) => {
    if (t.lines.length !== 1 || t.text.length > 90) return false
    const top = t.box[3] <= h * 0.09, bot = t.box[1] >= h * 0.905
    if (!top && !bot) return false
    if (count >= 2 && isPageNum(t.text)) return true
    const zone = t.box[3] <= h * 0.085 ? 'T' : t.box[1] >= h * 0.915 ? 'B' : ''
    return !!(zone && (edgeHits.get(zone + ':' + normEdge(t.text)) || 0) >= minRepeat)
  }

  // Cỡ chữ phổ biến nhất của phần thân bài
  const weights = new Map()
  raw.forEach(p => {
    for (const t of p.texts) {
      if (isEdgeNoise(t, p.size.h)) continue
      const sz = Math.round(t.style.size * 2) / 2
      weights.set(sz, (weights.get(sz) || 0) + t.text.trim().length)
    }
  })
  const bodySize = weights.size ? [...weights.entries()].sort((a, b) => b[1] - a[1])[0][0] : 11

  const blocks = [], toc = []
  let seq = 0
  for (let i = 0; i < count; i++) {
    const { size, texts, images } = raw[i], pageNo = i + 1
    const cleanTexts = texts.filter(t => t.text.trim() && !isEdgeNoise(t, size.h))

    // Trang scan hoặc trang thuần hình vẽ: giữ nguyên ảnh trang để không sót nội dung
    if (!cleanTexts.length && (images.length || count > 0)) {
      if (!texts.length && !images.length) continue
      const sc = Math.min(2, 1080 / Math.max(1, size.w))
      const c = pdfDoc.crop(i, null, sc)
      blocks.push({ id: 'b' + ++seq, type: 'image', page: pageNo, scan: true, src: `data:image/${c.type};base64,${c.data.toString('base64')}`, w: c.w, h: c.h })
      continue
    }

    // Lọc các hình minh họa thật trên trang (bỏ icon quá nhỏ và nền phủ kín trang)
    const figs = []
    for (const m of images) {
      const bw = m.box[2] - m.box[0], bh = m.box[3] - m.box[1]
      if (bw < 36 || bh < 36) continue
      if (bw > size.w * 0.92 && bh > size.h * 0.92 && cleanTexts.length > 2) continue
      if (figs.some(f => Math.max(0, Math.min(f.box[2], m.box[2]) - Math.max(f.box[0], m.box[0])) * Math.max(0, Math.min(f.box[3], m.box[3]) - Math.max(f.box[1], m.box[1])) > bw * bh * 0.75)) continue
      figs.push(m)
    }

    const ordered = orderItems(cleanTexts, figs, size.w)
    let pageMarked = false
    for (const item of ordered) {
      if (item.kind === 'image') {
        const bw = item.box[2] - item.box[0], bh = item.box[3] - item.box[1]
        if (bw < 16 || bh < 16) continue
        const sc = Math.min(2, 960 / Math.max(1, bw))
        const c = pdfDoc.crop(i, item.box, sc)
        blocks.push({ id: 'b' + ++seq, type: 'image', page: pageNo, firstOnPage: !pageMarked, src: `data:image/${c.type};base64,${c.data.toString('base64')}`, w: c.w, h: c.h })
        pageMarked = true
        continue
      }
      const t = item.t, txt = t.text.trim(), sz = t.style.size
      const h1 = sz >= bodySize * 1.5 && txt.length <= 160
      const h2 = !h1 && (sz >= bodySize * 1.22 || (sz >= bodySize * 1.1 && t.style.bold && t.lines.length <= 2)) && txt.length <= 180
      const li = !h1 && !h2 && BULLET.test(txt)
      const type = h1 ? 'h1' : h2 ? 'h2' : li ? 'li' : 'p'
      let html = richRuns(t.chars).trim()
      let plain = txt
      if (li) {
        const cut = txt.match(BULLET)[0].length
        plain = txt.slice(cut).trim()
        html = richRuns(t.chars.slice(cut)).trim() || esc(plain)
      }

      // Nối đoạn văn bị ngắt qua ranh giới hai trang liền nhau
      const prev = blocks.at(-1)
      if (!pageMarked && prev && prev.type === 'p' && type === 'p' && prev.page === pageNo - 1 &&
        Math.abs(prev.size - sz) < 0.6 && !/[.?!:;…»”"']\s*$/.test(prev.text) &&
        /^[a-zàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/.test(plain)) {
        prev.text += ' ' + plain
        prev.html += ' ' + html
        continue
      }

      const id = 'b' + ++seq
      blocks.push({ id, type, page: pageNo, firstOnPage: !pageMarked, size: sz, text: plain, html })
      if (h1 || h2) toc.push({ id, level: h1 ? 1 : 2, page: pageNo, text: plain })
      pageMarked = true
    }
  }
  const key = 'bke-dt-' + hashText(title + ':' + count + ':' + blocks.slice(0, 12).map(b => b.text || b.w).join('|'))
  return { title, count, blocks, toc, key }
}

export function toReaderHtml(pdfDoc, title = 'Tài liệu') {
  const m = extractReaderModel(pdfDoc, title)
  const body = []
  for (let i = 0; i < m.blocks.length; i++) {
    const b = m.blocks[i]
    const anchor = b.firstOnPage ? ` data-page-start="${b.page}"` : ''
    if (b.type === 'image') {
      body.push(`<figure id="${b.id}" class="blk fig${b.scan ? ' scan' : ''}" data-id="${b.id}" data-page="${b.page}"${anchor}><img src="${b.src}" width="${b.w}" height="${b.h}" alt="Hình trang ${b.page}" loading="lazy">${b.scan ? `<figcaption>Trang ${b.page} (ảnh gốc)</figcaption>` : ''}</figure>`)
    } else if (b.type === 'li') {
      const items = []
      while (i < m.blocks.length && m.blocks[i].type === 'li') {
        const x = m.blocks[i++]
        const a = x.firstOnPage ? ` data-page-start="${x.page}"` : ''
        items.push(`<li id="${x.id}" class="blk" data-id="${x.id}" data-page="${x.page}"${a}>${x.html}</li>`)
      }
      i--
      body.push(`<ul>${items.join('')}</ul>`)
    } else {
      const tag = b.type === 'h1' ? 'h2' : b.type === 'h2' ? 'h3' : 'p'
      body.push(`<${tag} id="${b.id}" class="blk" data-id="${b.id}" data-page="${b.page}"${anchor}>${b.html}</${tag}>`)
    }
  }
  const tocHtml = m.toc.length
    ? m.toc.map(t => `<button class="toc-item lv${t.level}" data-go="${t.id}"><span>${esc(t.text)}</span><b>Tr.${t.page}</b></button>`).join('')
    : '<p class="empty-note">Tài liệu này không có tiêu đề mục riêng. Bạn có thể nhảy nhanh theo số trang ở trên.</p>'

  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=5">
<title>${esc(title)} — Bản đọc điện thoại</title>
<style>
:root{--bg:#faf9f5;--paper:#ffffff;--ink:#1f2927;--soft:#60706c;--line:#dce3e0;--teal:#0b5d57;--hl-do:#ffd6d2;--hl-xanh:#ccf0e8;--hl-vang:#fff0a8;--fs:19px}
body[data-theme="am"]{--bg:#f4ecd8;--paper:#fbf5e6;--ink:#2c2216;--soft:#6e5d47;--line:#dfd3b8;--hl-do:#f9c6be;--hl-xanh:#bfe6d8;--hl-vang:#f6e28a}
body[data-theme="toi"]{--bg:#141a19;--paper:#1c2422;--ink:#e7eceb;--soft:#9aaab0;--line:#2d3a37;--teal:#3db8ad;--hl-do:#6e2420;--hl-xanh:#16534b;--hl-vang:#615014}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
[hidden]{display:none!important}
html,body{margin:0;padding:0;background:var(--bg);color:var(--ink);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
button,input,textarea{font:inherit;color:inherit}
button{cursor:pointer;border:1px solid var(--line);background:var(--paper);border-radius:8px;height:36px;padding:0 11px;display:inline-flex;align-items:center;justify-content:center;gap:5px}
button.on,button.main{background:var(--teal);border-color:var(--teal);color:#fff;font-weight:600}
body[data-theme="toi"] button.on,body[data-theme="toi"] button.main{color:#0e1716}

#top{position:sticky;top:0;z-index:15;display:flex;align-items:center;gap:6px;padding:8px 10px;background:var(--paper);border-bottom:1px solid var(--line);box-shadow:0 1px 6px #0000000d}
#title{flex:1;min-width:0;overflow:hidden}
#title strong{display:block;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#title span{display:block;font-size:12px;color:var(--soft)}
.sz{font-weight:700;min-width:36px;padding:0 8px}
#badge{min-width:19px;height:19px;padding:0 5px;border-radius:10px;background:#c62828;color:#fff;font-size:12px;line-height:19px}

#prefs{position:fixed;top:54px;right:10px;z-index:20;width:min(300px,calc(100vw - 20px));padding:12px;background:var(--paper);border:1px solid var(--line);border-radius:12px;box-shadow:0 10px 28px #0004;display:grid;gap:10px}
.pref-row{display:flex;align-items:center;justify-content:space-between;gap:6px}
.themes{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.themes button.active{outline:2px solid var(--teal);font-weight:600}

#book{max-width:680px;margin:0 auto;padding:18px 18px 120px;font-size:var(--fs);line-height:1.72;overflow-wrap:break-word;user-select:text;-webkit-user-select:text}
#book h2{font-size:1.36em;line-height:1.32;margin:1.3em 0 .5em;color:var(--teal)}
#book h3{font-size:1.15em;line-height:1.38;margin:1.15em 0 .45em}
#book p{margin:0 0 .88em;text-align:left}
#book ul{margin:0 0 .95em;padding-left:1.3em}
#book li{margin-bottom:.42em}
#book [data-page-start]::before{content:"Trang " attr(data-page-start);display:block;font-size:12px;font-weight:600;color:var(--soft);border-top:1px dashed var(--line);padding-top:8px;margin:18px 0 8px;user-select:none}
#book [data-page-start="1"]::before{border-top:0;margin-top:0;padding-top:0}
.blk.bookmarked{position:relative;padding-left:10px;border-left:3px solid var(--teal)}
.fig{margin:14px 0;text-align:center}
.fig img{max-width:100%;height:auto;border-radius:8px;border:1px solid var(--line);background:#fff}
.fig figcaption{font-size:13px;color:var(--soft);margin-top:4px}
mark.hl{color:inherit;padding:1px 0;border-radius:3px;cursor:pointer}
mark.hl-do{background:var(--hl-do);border-bottom:2px solid #d94336}
mark.hl-xanh{background:var(--hl-xanh);border-bottom:2px solid #0e8a74}
mark.hl-vang{background:var(--hl-vang);border-bottom:2px solid #d4a017}
mark.hl[data-has-note="1"]::after{content:"✎";font-size:.72em;vertical-align:super;margin-left:2px;opacity:.8}

#selBar{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:25;display:flex;align-items:center;gap:6px;padding:8px 10px;max-width:calc(100vw - 16px);overflow-x:auto;background:#1f2927;color:#fff;border-radius:999px;box-shadow:0 8px 26px #0006}
#selBar button{height:34px;border:0;border-radius:999px;background:#31403d;color:#fff;padding:0 11px;font-size:14px;white-space:nowrap}
.dot{width:13px;height:13px;border-radius:50%;display:inline-block;flex:none;border:1px solid #fff8}
.dot.do{background:#ff5c52}
.dot.xanh{background:#26c6a8}
.dot.vang{background:#ffd54f}

.sheet-bg{position:fixed;inset:0;z-index:30;background:#0006;display:flex;justify-content:flex-end}
.sheet{width:min(440px,100vw);height:100%;background:var(--paper);display:flex;flex-direction:column}
.sheet header{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid var(--line)}
.sheet header h2{margin:0;font-size:17px}
.sheet-body{flex:1;overflow:auto;padding:12px 14px}
.sheet footer{display:flex;flex-wrap:wrap;gap:8px;padding:10px 14px;border-top:1px solid var(--line)}
.sheet footer button{flex:1;min-height:40px}

.jump-page{display:flex;gap:6px;margin-bottom:12px}
.jump-page input{flex:1;height:38px;padding:0 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg)}
.toc-item{width:100%;height:auto;min-height:40px;padding:8px 10px;margin-bottom:6px;justify-content:space-between;text-align:left}
.toc-item.lv2{padding-left:22px}
.toc-item b{color:var(--soft);font-weight:500;font-size:13px;flex:none}
.filters{display:flex;gap:5px;overflow-x:auto;padding-bottom:10px;margin-bottom:8px;border-bottom:1px solid var(--line)}
.filters button{height:32px;font-size:13px;white-space:nowrap}
.note-card{padding:10px 12px;margin-bottom:10px;border:1px solid var(--line);border-radius:10px;background:var(--bg)}
.note-head{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px;color:var(--soft);margin-bottom:6px}
.tag{padding:2px 7px;border-radius:99px;font-weight:600;color:#1f2927}
.tag.do{background:#ffd6d2}.tag.xanh{background:#ccf0e8}.tag.vang{background:#fff0a8}.tag.bm{background:#dce7e5}
.note-quote{margin:0 0 6px;font-size:15px;line-height:1.45;cursor:pointer}
.note-input{width:100%;min-height:54px;padding:7px 9px;border:1px solid var(--line);border-radius:8px;background:var(--paper);resize:vertical;font-size:14px}
.empty-note{color:var(--soft);text-align:center;padding:24px 8px}

#noteDlg{position:fixed;inset:0;z-index:35;background:#0006;display:grid;place-items:center;padding:16px}
#noteDlg .box{width:min(400px,100%);background:var(--paper);border-radius:12px;padding:14px;display:grid;gap:10px}
#noteDlg textarea{width:100%;min-height:84px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg)}
#noteDlg .acts{display:flex;justify-content:flex-end;gap:8px}
#zoomImg{position:fixed;inset:0;z-index:40;background:#000d;display:grid;place-items:center;overflow:auto;padding:12px}
#zoomImg img{max-width:none;width:min(100%,980px);height:auto}
#msg{position:fixed;left:50%;top:62px;transform:translateX(-50%);z-index:45;background:#1f2927;color:#fff;padding:8px 14px;border-radius:99px;font-size:14px;box-shadow:0 6px 20px #0005}
</style>
</head>
<body data-key="${esc(m.key)}" data-pages="${m.count}">
<header id="top">
  <button id="tocBtn" title="Mục lục và nhảy trang">☰</button>
  <div id="title"><strong>${esc(title)}</strong><span id="pos">Trang 1 / ${m.count}</span></div>
  <button id="smaller" class="sz" title="Chữ nhỏ lại">A−</button>
  <button id="bigger" class="sz" title="Chữ to ra">A+</button>
  <button id="themeBtn" title="Màu nền đọc">◐</button>
  <button id="bmBtn" title="Đánh dấu chỗ đang đọc">☆</button>
  <button id="notesBtn" title="Xem chỗ đã bôi và ghi chú">✎<b id="badge" hidden>0</b></button>
</header>

<div id="prefs" hidden>
  <div class="pref-row"><span>Cỡ chữ: <b id="fsVal">19px</b></span><span>Trang gốc: ${m.count}</span></div>
  <div class="themes">
    <button data-set-theme="sang">Sáng</button>
    <button data-set-theme="am">Giấy ấm</button>
    <button data-set-theme="toi">Ban đêm</button>
  </div>
</div>

<main id="book">
${body.join('\n')}
</main>

<div id="selBar" hidden>
  <button data-hl="do"><i class="dot do"></i>Đỏ</button>
  <button data-hl="xanh"><i class="dot xanh"></i>Xanh</button>
  <button data-hl="vang"><i class="dot vang"></i>Vàng</button>
  <button id="noteHlBtn">✎ Ghi chú</button>
  <button id="copySelBtn">Chép</button>
  <button id="delHlBtn" hidden>Xóa bôi</button>
</div>

<div id="tocSheet" class="sheet-bg" hidden>
  <aside class="sheet">
    <header><h2>Mục lục & Nhảy trang</h2><button data-close="tocSheet">✕</button></header>
    <div class="sheet-body">
      <form id="jumpForm" class="jump-page">
        <input id="jumpInput" type="number" min="1" max="${m.count}" placeholder="Nhập số trang (1 - ${m.count})">
        <button type="submit" class="main">Tới trang</button>
      </form>
      <div id="tocList">${tocHtml}</div>
    </div>
  </aside>
</div>

<div id="notesSheet" class="sheet-bg" hidden>
  <aside class="sheet">
    <header><h2>Đã bôi & Ghi chú</h2><button data-close="notesSheet">✕</button></header>
    <div class="sheet-body">
      <div class="filters">
        <button data-flt="all" class="on">Tất cả</button>
        <button data-flt="do">Đỏ</button>
        <button data-flt="xanh">Xanh</button>
        <button data-flt="vang">Vàng</button>
        <button data-flt="bm">Đánh dấu</button>
      </div>
      <div id="notesList"></div>
    </div>
    <footer>
      <button id="copyNotes" class="main">Chép vào Ghi chú</button>
      <button id="saveMarked">Lưu bản kèm đánh dấu</button>
    </footer>
  </aside>
</div>

<div id="noteDlg" hidden>
  <div class="box">
    <strong>Ghi chú cho đoạn đã chọn</strong>
    <textarea id="noteText" placeholder="Nhập ghi chú của bạn..."></textarea>
    <div class="acts">
      <button id="noteCancel">Hủy</button>
      <button id="noteSave" class="main">Lưu ghi chú</button>
    </div>
  </div>
</div>

<div id="zoomImg" hidden><img alt="Phóng to hình"></div>
<div id="msg" hidden></div>
<script id="bke-data" type="application/json">{"highlights":[],"bookmarks":[],"fs":19,"theme":"sang"}</script>
<script>
(() => {
  const $ = id => document.getElementById(id)
  const KEY = document.body.dataset.key, TOTAL = +document.body.dataset.pages || 1
  const orig = new Map()
  for (const el of document.querySelectorAll('#book .blk[data-id]')) if (el.tagName !== 'FIGURE') orig.set(el.dataset.id, el.innerHTML)

  let embedded = { highlights: [], bookmarks: [], fs: 19, theme: 'sang' }
  try { embedded = { ...embedded, ...JSON.parse($('bke-data').textContent) } } catch {}
  let saved = null
  try { saved = JSON.parse(localStorage.getItem(KEY) || 'null') } catch {}
  const st = {
    highlights: saved?.highlights?.length ? saved.highlights : (embedded.highlights || []),
    bookmarks: saved?.bookmarks?.length ? saved.bookmarks : (embedded.bookmarks || []),
    fs: saved?.fs || embedded.fs || 19,
    theme: saved?.theme || embedded.theme || 'sang',
    pos: saved?.pos || '',
    flt: 'all',
  }
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify({ highlights: st.highlights, bookmarks: st.bookmarks, fs: st.fs, theme: st.theme, pos: st.pos })) } catch {} }

  let msgTimer
  function say(t) { $('msg').textContent = t; $('msg').hidden = false; clearTimeout(msgTimer); msgTimer = setTimeout(() => { $('msg').hidden = true }, 2400) }

  function applyPrefs() {
    document.documentElement.style.setProperty('--fs', st.fs + 'px')
    $('fsVal').textContent = st.fs + 'px'
    document.body.dataset.theme = st.theme
    for (const b of document.querySelectorAll('[data-set-theme]')) b.classList.toggle('active', b.dataset.setTheme === st.theme)
  }
  const setFs = v => { st.fs = Math.max(14, Math.min(30, v)); applyPrefs(); persist() }
  $('smaller').onclick = () => setFs(st.fs - 2)
  $('bigger').onclick = () => setFs(st.fs + 2)
  $('themeBtn').onclick = e => { e.stopPropagation(); $('prefs').hidden = !$('prefs').hidden }
  for (const b of document.querySelectorAll('[data-set-theme]')) b.onclick = () => { st.theme = b.dataset.setTheme; applyPrefs(); persist(); $('prefs').hidden = true }
  document.addEventListener('click', e => { if (!$('prefs').hidden && !e.target.closest('#prefs,#themeBtn')) $('prefs').hidden = true })

  // Vẽ các vết bôi màu lên một đoạn mà vẫn giữ nguyên chữ đậm/nghiêng gốc
  function paintBlock(id) {
    const el = document.getElementById(id)
    if (!el || !orig.has(id)) return
    el.innerHTML = orig.get(id)
    const list = st.highlights.filter(h => h.block === id).sort((a, b) => a.start - b.start || b.end - a.end)
    if (!list.length) return
    const nodes = []
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let pos = 0, n
    while ((n = w.nextNode())) { const len = n.data.length; if (len) nodes.push({ n, from: pos, to: pos + len }); pos += len }
    for (const h of list) {
      for (let k = nodes.length - 1; k >= 0; k--) {
        const seg = nodes[k]
        const s = Math.max(h.start, seg.from), e = Math.min(h.end, seg.to)
        if (s >= e || !seg.n.parentNode || seg.n.parentNode.closest?.('mark.hl')) continue
        let target = seg.n
        if (e < seg.to) { const tail = target.splitText(e - seg.from); nodes.splice(k + 1, 0, { n: tail, from: e, to: seg.to }); seg.to = e }
        if (s > seg.from) { const mid = target.splitText(s - seg.from); seg.to = s; target = mid; nodes.splice(k + 1, 0, { n: mid, from: s, to: e }) }
        const m = document.createElement('mark')
        m.className = 'hl hl-' + h.color; m.dataset.hid = h.id
        if (h.note) m.dataset.hasNote = '1'
        target.parentNode.replaceChild(m, target); m.appendChild(target)
      }
    }
  }
  function paintBookmarks() {
    const set = new Set(st.bookmarks.map(b => b.block))
    for (const el of document.querySelectorAll('#book .blk[data-id]')) el.classList.toggle('bookmarked', set.has(el.dataset.id))
    const cur = currentBlock()
    const on = !!(cur && set.has(cur.dataset.id))
    $('bmBtn').textContent = on ? '★' : '☆'
    $('bmBtn').classList.toggle('on', on)
  }
  function updateBadge() {
    const n = st.highlights.length + st.bookmarks.length
    $('badge').hidden = !n; $('badge').textContent = n
  }
  function paintAll() {
    for (const id of orig.keys()) paintBlock(id)
    paintBookmarks(); updateBadge()
  }

  function currentBlock() {
    const list = document.querySelectorAll('#book .blk[data-id]')
    for (const el of list) if (el.getBoundingClientRect().bottom > 70) return el
    return list[0] || null
  }
  function onScroll() {
    const cur = currentBlock()
    if (!cur) return
    $('pos').textContent = 'Trang ' + cur.dataset.page + ' / ' + TOTAL
    st.pos = cur.dataset.id
    const on = st.bookmarks.some(b => b.block === cur.dataset.id)
    $('bmBtn').textContent = on ? '★' : '☆'
    $('bmBtn').classList.toggle('on', on)
  }
  let scrollTick = 0
  window.addEventListener('scroll', () => {
    if (scrollTick) return
    scrollTick = requestAnimationFrame(() => { scrollTick = 0; onScroll(); persist() })
  }, { passive: true })

  $('bmBtn').onclick = () => {
    const cur = currentBlock()
    if (!cur) return
    const id = cur.dataset.id, idx = st.bookmarks.findIndex(b => b.block === id)
    if (idx >= 0) { st.bookmarks.splice(idx, 1); say('Đã bỏ đánh dấu') }
    else {
      const label = (cur.textContent || '').trim().slice(0, 90) || ('Hình trang ' + cur.dataset.page)
      st.bookmarks.push({ id: 'm' + Date.now().toString(36), block: id, page: +cur.dataset.page, text: label })
      say('Đã đánh dấu Trang ' + cur.dataset.page)
    }
    paintBookmarks(); updateBadge(); persist()
  }

  // Đo vị trí ký tự đang bôi chọn bên trong một khối chữ
  let pending = null, activeHid = null
  function offsetIn(root, node, off) {
    const r = document.createRange()
    r.selectNodeContents(root); r.setEnd(node, off)
    return r.toString().length
  }
  function readSelection() {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null
    const range = sel.getRangeAt(0), txt = range.toString().trim()
    if (!txt) return null
    const a = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)?.closest('#book .blk[data-id]')
    const b = (range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement)?.closest('#book .blk[data-id]')
    if (!a || a.tagName === 'FIGURE') return null
    if (b && a !== b) {
      const full = a.textContent.length, s0 = offsetIn(a, range.startContainer, range.startOffset)
      return { block: a.dataset.id, page: +a.dataset.page, start: s0, end: full, text: a.textContent.slice(s0).trim() }
    }
    const s0 = offsetIn(a, range.startContainer, range.startOffset), e0 = offsetIn(a, range.endContainer, range.endOffset)
    const start = Math.min(s0, e0), end = Math.max(s0, e0)
    return end > start ? { block: a.dataset.id, page: +a.dataset.page, start, end, text: a.textContent.slice(start, end) } : null
  }
  let selTimer
  function checkSel() {
    clearTimeout(selTimer)
    selTimer = setTimeout(() => {
      const got = readSelection()
      if (got) { pending = got; activeHid = null; $('delHlBtn').hidden = true; $('selBar').hidden = false }
      else if (!activeHid) { pending = null; $('selBar').hidden = true }
    }, 60)
  }
  document.addEventListener('selectionchange', checkSel)
  document.addEventListener('touchend', checkSel, { passive: true })
  document.addEventListener('mouseup', checkSel)

  // Chạm vào vết bôi có sẵn để đổi màu, thêm ghi chú hoặc xóa
  $('book').addEventListener('click', e => {
    const img = e.target.closest('.fig img')
    if (img) { $('zoomImg').firstElementChild.src = img.src; $('zoomImg').hidden = false; return }
    const mk = e.target.closest('mark.hl')
    if (mk) {
      const h = st.highlights.find(x => x.id === mk.dataset.hid)
      if (!h) return
      activeHid = h.id; pending = h
      $('delHlBtn').hidden = false; $('selBar').hidden = false
      return
    }
    if (!window.getSelection()?.toString().trim()) { activeHid = null; pending = null; $('selBar').hidden = true }
  })
  $('zoomImg').onclick = () => { $('zoomImg').hidden = true }

  function saveHighlight(color, note) {
    if (!pending) return null
    let h = activeHid && st.highlights.find(x => x.id === activeHid)
    if (h) { if (color) h.color = color; if (note !== undefined) h.note = note }
    else {
      // Gộp nếu trùng vùng trong cùng một khối
      h = st.highlights.find(x => x.block === pending.block && Math.max(x.start, pending.start) < Math.min(x.end, pending.end))
      if (h) { h.start = Math.min(h.start, pending.start); h.end = Math.max(h.end, pending.end); h.text = document.getElementById(h.block).textContent.slice(h.start, h.end); if (color) h.color = color; if (note !== undefined) h.note = note }
      else { h = { id: 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), block: pending.block, page: pending.page, start: pending.start, end: pending.end, text: pending.text, color: color || 'vang', note: note || '' }; st.highlights.push(h) }
    }
    paintBlock(h.block); updateBadge(); persist()
    window.getSelection()?.removeAllRanges()
    activeHid = null; pending = null; $('selBar').hidden = true
    return h
  }
  for (const b of document.querySelectorAll('[data-hl]')) b.onclick = () => {
    const h = saveHighlight(b.dataset.hl)
    if (h) say('Đã bôi ' + ({ do: 'đỏ', xanh: 'xanh', vang: 'vàng' }[h.color]))
  }
  $('delHlBtn').onclick = () => {
    if (!activeHid) return
    const idx = st.highlights.findIndex(x => x.id === activeHid)
    if (idx >= 0) { const blk = st.highlights[idx].block; st.highlights.splice(idx, 1); paintBlock(blk); updateBadge(); persist(); say('Đã xóa vết bôi') }
    activeHid = null; pending = null; $('selBar').hidden = true
  }

  async function copyText(t) {
    try {
      if (document.hasFocus() && navigator.clipboard?.writeText) { await navigator.clipboard.writeText(t); return true }
    } catch {}
    const ta = document.createElement('textarea')
    ta.value = t; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0'
    document.body.appendChild(ta); ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length)
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
  $('copySelBtn').onclick = async () => {
    if (!pending?.text) return
    await copyText(pending.text)
    window.getSelection()?.removeAllRanges()
    activeHid = null; pending = null; $('selBar').hidden = true
    say('Đã chép đoạn chữ')
  }

  let editingNoteFor = null
  $('noteHlBtn').onclick = () => {
    if (!pending) return
    const existing = activeHid && st.highlights.find(x => x.id === activeHid)
    editingNoteFor = existing || saveHighlight('do', '')
    $('noteText').value = editingNoteFor?.note || ''
    $('noteDlg').hidden = false; $('noteText').focus()
  }
  $('noteCancel').onclick = () => { $('noteDlg').hidden = true; editingNoteFor = null }
  $('noteSave').onclick = () => {
    if (editingNoteFor) { editingNoteFor.note = $('noteText').value.trim(); paintBlock(editingNoteFor.block); persist(); drawNotes(); say('Đã lưu ghi chú') }
    $('noteDlg').hidden = true; editingNoteFor = null
  }

  // Mục lục & Nhảy trang
  const goBlock = id => { const el = document.getElementById(id); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); $('tocSheet').hidden = $('notesSheet').hidden = true } }
  $('tocBtn').onclick = () => { $('tocSheet').hidden = false }
  $('tocList').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) goBlock(b.dataset.go) })
  $('jumpForm').onsubmit = e => {
    e.preventDefault()
    const p = Math.max(1, Math.min(TOTAL, +$('jumpInput').value || 1))
    const el = document.querySelector('#book .blk[data-page="' + p + '"]') || [...document.querySelectorAll('#book .blk[data-page]')].find(x => +x.dataset.page >= p)
    if (el) goBlock(el.id); else say('Không tìm thấy trang ' + p)
  }

  // Ngăn tổng hợp Đánh dấu & Ghi chú
  const COLOR_LABEL = { do: 'Đỏ', xanh: 'Xanh', vang: 'Vàng' }
  function filteredItems() {
    const f = st.flt
    const hls = (f === 'bm' ? [] : st.highlights.filter(h => f === 'all' || h.color === f)).map(h => ({ kind: 'hl', ...h }))
    const bms = (f === 'all' || f === 'bm' ? st.bookmarks : []).map(b => ({ kind: 'bm', ...b }))
    return [...hls, ...bms].sort((a, b) => a.page - b.page || parseInt(a.block.slice(1)) - parseInt(b.block.slice(1)))
  }
  function drawNotes() {
    for (const b of document.querySelectorAll('[data-flt]')) b.classList.toggle('on', b.dataset.flt === st.flt)
    const list = filteredItems(), box = $('notesList')
    if (!list.length) { box.innerHTML = '<p class="empty-note">Chưa có mục nào. Hãy quét chọn chữ trong bài để bôi Đỏ / Xanh hoặc bấm ☆ để đánh dấu trang.</p>'; return }
    box.replaceChildren(...list.map(it => {
      const card = document.createElement('div'); card.className = 'note-card'
      const head = document.createElement('div'); head.className = 'note-head'
      const tag = document.createElement('span'); tag.className = 'tag ' + (it.kind === 'bm' ? 'bm' : it.color)
      tag.textContent = (it.kind === 'bm' ? '★ Đánh dấu' : COLOR_LABEL[it.color]) + ' · Trang ' + it.page
      const del = document.createElement('button'); del.textContent = '✕'; del.style.cssText = 'height:26px;padding:0 7px'
      del.onclick = () => {
        if (it.kind === 'bm') { st.bookmarks = st.bookmarks.filter(x => x.id !== it.id); paintBookmarks() }
        else { st.highlights = st.highlights.filter(x => x.id !== it.id); paintBlock(it.block) }
        updateBadge(); persist(); drawNotes()
      }
      head.append(tag, del)
      const q = document.createElement('p'); q.className = 'note-quote'; q.textContent = '“' + it.text.trim() + '”'
      q.onclick = () => goBlock(it.block)
      card.append(head, q)
      if (it.kind === 'hl') {
        const inp = document.createElement('textarea'); inp.className = 'note-input'; inp.placeholder = 'Thêm ghi chú...'; inp.value = it.note || ''
        inp.onchange = () => { const h = st.highlights.find(x => x.id === it.id); if (h) { h.note = inp.value.trim(); paintBlock(h.block); persist() } }
        card.append(inp)
      }
      return card
    }))
  }
  $('notesBtn').onclick = () => { drawNotes(); $('notesSheet').hidden = false }
  for (const b of document.querySelectorAll('[data-flt]')) b.onclick = () => { st.flt = b.dataset.flt; drawNotes() }
  for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => { $(b.dataset.close).hidden = true }
  for (const id of ['tocSheet', 'notesSheet']) $(id).onclick = e => { if (e.target.id === id) $(id).hidden = true }

  $('copyNotes').onclick = async () => {
    const list = filteredItems()
    if (!list.length) return say('Chưa có ghi chú nào để chép')
    const lines = [document.querySelector('#title strong').textContent, '']
    for (const it of list) {
      const label = it.kind === 'bm' ? 'Đánh dấu' : 'Bôi ' + COLOR_LABEL[it.color]
      lines.push('[Trang ' + it.page + ' - ' + label + '] "' + it.text.trim() + '"')
      if (it.note) lines.push('→ Ghi chú: ' + it.note)
      lines.push('')
    }
    await copyText(lines.join('\\n').trim())
    say('Đã chép ' + list.length + ' mục vào bộ nhớ tạm')
  }

  $('saveMarked').onclick = () => {
    // Khôi phục DOM sạch trước khi xuất để file mới mở lên không bị lồng thẻ mark
    for (const [id, h] of orig) { const el = document.getElementById(id); if (el) el.innerHTML = h }
    $('bke-data').textContent = JSON.stringify({ highlights: st.highlights, bookmarks: st.bookmarks, fs: st.fs, theme: st.theme }).replace(/</g, '\\u003c')
    $('notesSheet').hidden = true
    const html = '<!DOCTYPE html>\\n' + document.documentElement.outerHTML
    paintAll()
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
    a.download = (document.querySelector('#title strong').textContent || 'Tai-lieu') + ' - da-danh-dau.html'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    say('Đã tải file kèm đánh dấu')
  }

  applyPrefs(); paintAll()
  if (st.pos && document.getElementById(st.pos)) document.getElementById(st.pos).scrollIntoView({ block: 'start' })
  onScroll()
})()
</script>
</body>
</html>
`
}
