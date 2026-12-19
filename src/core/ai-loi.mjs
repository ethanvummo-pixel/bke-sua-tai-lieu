// Các lỗi của Trợ lý AI, nói bằng câu người dùng hiểu được
export class AiError extends Error { constructor(code, text) { super(text); this.code = code } }
const SAY = {
  'chua-cai': ai => `Máy chưa có chương trình để dùng ${ai}.`,
  'chua-cai-duoc': ai => `Chưa cài được chương trình để dùng ${ai}. Hãy kiểm tra mạng rồi thử lại.`,
  'chua-cau-noi': () => 'Cần cài thêm phần nối với AI. Hãy bấm đúp file Cai-BKE-vao-Chrome.exe rồi quay lại đây.',
  'dang-nhap': ai => `${ai} chưa được đăng nhập. Hãy bấm Dùng ${ai}.`,
  'het-luot': ai => `Gói ${ai} của bạn đã dùng hết lượt. Hãy thử lại sau.`,
  goi: ai => `Tài khoản ${ai} này chưa dùng được ở đây. Có thể cần gói trả phí.`,
  mang: ai => `Không kết nối được tới ${ai}. Hãy kiểm tra mạng rồi thử lại.`,
  cham: ai => `${ai} trả lời quá lâu. Hãy thử lại, hoặc chọn đoạn ngắn hơn.`,
  dung: () => 'Đã dừng.',
  loi: ai => `${ai} chưa viết được phần này. Hãy thử lại hoặc đổi cách yêu cầu.`,
}
export const aiError = (code, ai = 'AI') => new AiError(code, (SAY[code] || SAY.loi)(ai))
