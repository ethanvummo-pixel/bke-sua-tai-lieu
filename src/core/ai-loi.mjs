// Các lỗi của Trợ lý AI, nói bằng câu người dùng hiểu được
export class AiError extends Error { constructor(code, text) { super(text); this.code = code } }
const SAY = {
  'chua-cai': 'Máy chưa có Claude Code.',
  'chua-cau-noi': 'Máy này chưa có cầu nối với Claude. Hãy bấm đúp file 1-Bam-dup-Cau-noi-Claude.exe đi kèm tiện ích, rồi quay lại đây.',
  'dang-nhap': 'Claude chưa được đăng nhập. Hãy bấm Kết nối Claude.',
  'het-luot': 'Gói Claude của bạn đã dùng hết lượt. Hãy thử lại sau.',
  mang: 'Không kết nối được tới Claude. Hãy kiểm tra mạng rồi thử lại.',
  cham: 'Claude trả lời quá lâu. Hãy thử lại, hoặc chọn đoạn ngắn hơn.',
  dung: 'Đã dừng.',
  loi: 'Claude chưa viết được phần này. Hãy thử lại hoặc đổi cách yêu cầu.',
}
export const aiError = code => new AiError(code, SAY[code])
