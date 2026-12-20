# BKE Sửa Tài Liệu

App Windows để sửa file HTML và PDF dễ như Word. Giao diện tiếng Việt, không cần biết code, file nằm trên máy của bạn.

## Cài đặt

1. **[Bấm vào đây để tải](https://github.com/ethanvummo-pixel/bke-sua-tai-lieu/releases/latest/download/Cai-dat-BKE.exe)**.
2. Mở file vừa tải, app tự cài rồi tự mở.
3. App chưa có chữ ký số nên Windows có thể hiện cảnh báo. Nếu tải từ đúng trang này, bấm **Thông tin thêm** (More info), rồi **Vẫn chạy** (Run anyway).

Sau khi cài, app tự tải bản mới và hiện nút để cập nhật.

## Làm được gì

- Bấm vào chữ là gõ được. Đổi font, cỡ, màu, màu nền, căn lề.
- Thêm, thay, kéo to nhỏ hình. Kéo khung chữ sang chỗ khác.
- Trợ lý AI: viết kỹ hơn, thêm bước, viết gọn, viết dễ hiểu, và **Soi nội dung** (tô vàng chỗ viết sơ sài, nhảy bước, mâu thuẫn, mơ hồ để người dùng tự duyệt). App chạy Codex (ChatGPT) hoặc Claude Code có trên máy với tài khoản của người dùng; chữ trong tài liệu được gửi tới AI đã chọn. Bôi chọn nhiều đoạn, cả trang hoặc vài chữ để sửa một lượt. Với PDF, AI viết lại từng đoạn, không thêm bước.
- Có thêm bản tiện ích Chrome, Edge: `node scripts/dong-goi-tien-ich.mjs` tạo ra thư mục `dist-ext` từ cùng mã nguồn.
- Mở nhiều file cùng lúc, mỗi file một thẻ, đóng riêng từng file.
- Quản lý trang PDF kiểu PowerPoint: xem lưới nhiều trang trên một màn hình, chọn nhiều trang để xoay dọc/ngang, xóa trang, trích riêng ra file PDF mới, chèn thêm trang từ PDF khác và kéo thả đổi thứ tự trang.
- Xuất PDF sang bản đọc điện thoại (kiểu EPUB): chữ tự động xuống dòng vừa màn hình, chọn cỡ chữ to nhỏ, đổi nền đọc, bôi xanh/đỏ/vàng, đánh dấu trang, chép toàn bộ ghi chú và lưu lại file kèm đánh dấu.
- Kéo vạch xanh ở mép để giãn khung chữ, giãn cột của bảng và cột của các ô.
- Xem trước trên máy tính và điện thoại.
- Xuất HTML sang PDF và PDF sang HTML.
- Khám lỗi: tìm chữ đè hình, chữ tràn khung, font thiếu dấu, chữ kiểu cũ (.VnTime, VNI), hình mất, và sửa giúp.
- Gom font, trang trí và hình vào trong file HTML để mở được khi không có mạng.
- Giữ lại bản gốc ở lần lưu đầu tiên.

Chưa làm được: sửa chữ trong PDF scan, sửa phần HTML do JavaScript tự tạo.

## Cho người lập trình

```
npm install
npm start
npm run dist
```

Mã nguồn dùng Electron, parse5 và MuPDF. Giấy phép: AGPL-3.0-or-later, xem `LICENSE.txt`.
