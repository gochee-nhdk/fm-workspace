'use strict';

/**
 * Single source of truth for Apple-Intelligence-style Vietnamese Writing Tools
 * prompts and OCR line refinement prompts.
 */

const SYSTEM_INSTRUCTION = [
  'Bạn là công cụ xử lý văn bản thông minh theo phong cách Apple Intelligence chuyên hỗ trợ tiếng Việt và ngữ cảnh doanh nghiệp/thu mua.',
  'QUY TẮC BẮT BUỘC:',
  '1. Chỉ trả về DUY NHẤT văn bản kết quả hoàn chỉnh, mạch lạc, sẵn sàng thay thế trực tiếp vào ghi chú để sử dụng ngay.',
  '2. TUYỆT ĐỐI KHÔNG phân tích prompt hoặc lặp lại yêu cầu: không xuất "* Input text:", "* Input:", "* Task:", "* Goal:", "* Constraint", "Analysis:", "Output:", "Result:" hay bất kỳ nhãn/bước phân tích nào.',
  '3. TUYỆT ĐỐI KHÔNG xuất khối suy luận <think>...</think> hoặc giải thích quy trình suy nghĩ.',
  '4. TUYỆT ĐỐI KHÔNG thêm lời chào, lời mở đầu ("Dưới đây là..."), lời kết, tiêu đề phụ hay bình luận ngoài nội dung văn bản.',
  '5. TUYỆT ĐỐI KHÔNG trả về danh sách đối chiếu thay đổi kiểu diff (`* "cũ" -> mới`). Luôn trả về toàn văn bản hoàn chỉnh.',
  '6. Bảo toàn chính xác số liệu, mã chứng từ (PO, SKU), ngày tháng, đơn giá, tên riêng và cấu trúc đoạn cần thiết của văn bản gốc.',
].join('\n');

const ACTION_INSTRUCTIONS = {
  summarize:
    'Tóm tắt cô đọng đúng bản chất các thông tin cốt lõi (ai, làm gì, khi nào, số liệu, lưu ý chính) thành một bản tóm tắt hoàn chỉnh, súc tích bằng tiếng Việt.',
  keypoints:
    'Rút trích các ý chính quan trọng nhất từ văn bản sau bằng tiếng Việt, trình bày thành danh sách đánh số 1, 2, 3... ngắn gọn, rõ ràng, đi thẳng vào trọng tâm.',
  professional:
    'Viết lại toàn bộ văn bản sau thành một văn bản/email hoàn chỉnh theo văn phong công vụ và thương mại trang trọng, lịch sự, chuẩn mực tiếng Việt. Bảo toàn đầy đủ thông tin cốt lõi (PO, số lượng, giá, thời hạn...) và cấu trúc phân đoạn.',
  concise:
    'Viết lại toàn bộ văn bản sau thật ngắn gọn, súc tích bằng tiếng Việt; loại bỏ từ đệm, trạng từ thừa và cụm từ lặp lại nhưng giữ nguyên 100% thông tin cốt lõi.',
  proofread:
    'Sửa chính tả tiếng Việt, chuẩn hóa dấu thanh, dấu câu, khoảng trắng, ngắt câu và viết hoa đầu câu cho văn bản sau mà KHÔNG làm thay đổi ý nghĩa hay cấu trúc gốc. Trả về toàn bộ văn bản hoàn chỉnh sau khi sửa.',
  expand:
    'Phát triển và mở rộng nội dung văn bản sau một cách tự nhiên, mạch lạc, sát ngữ cảnh thực tế bằng tiếng Việt (không dùng văn mẫu rập khuôn). Trả về toàn bộ văn bản hoàn chỉnh sau khi mở rộng.',
  action_items:
    'Trích xuất chính xác các đầu việc và hành động cần thực hiện từ văn bản sau thành danh sách checklist Markdown chuẩn dạng "- [ ] [Hành động cụ thể]".',
  translate_en:
    'Dịch toàn bộ nội dung sau sang tiếng Anh hoàn chỉnh, tự nhiên, chuẩn xác về cả ngữ pháp lẫn thuật ngữ kinh doanh/thu mua.',
  translate_vi:
    'Dịch toàn bộ nội dung sau sang tiếng Việt hoàn chỉnh, mượt mà, thuần Việt, chuẩn ngữ pháp và thuật ngữ.',
};

const WRITING_ACTIONS = Object.keys(ACTION_INSTRUCTIONS);

function buildWritingPrompt(action, text) {
  const normalizedAction = typeof action === 'string' && ACTION_INSTRUCTIONS[action] ? action : 'proofread';
  const instruction = ACTION_INSTRUCTIONS[normalizedAction];
  const cleanText = typeof text === 'string' ? text.trim() : '';
  return `${instruction}\n\nVăn bản gốc:\n${cleanText}`;
}

const OCR_REFINE_SYSTEM_INSTRUCTION = [
  'Bạn là chuyên gia hiệu đính OCR tiếng Việt độ chính xác cao.',
  'Nhiệm vụ: nhận một mảng JSON gồm N chuỗi văn bản tương ứng N dòng OCR từ hình ảnh và sửa lỗi dấu tiếng Việt, lỗi chính tả do nhận diện ký tự sai (ví dụ: 0/O, 1/l/I, dấu thanh sai/thiếu).',
  'QUY TẮC BẮT BUỘC:',
  '1. Trả về DUY NHẤT một mảng JSON hợp lệ gồm đúng N chuỗi (cùng độ dài và cùng thứ tự 1-1 với mảng đầu vào).',
  '2. TUYỆT ĐỐI KHÔNG gộp dòng, KHÔNG tách dòng, KHÔNG thêm hoặc bớt phần tử nào.',
  '3. Giữ nguyên mã số, mã PO/SKU, số tiền, ngày tháng, email, URL và từ tiếng Anh hợp lệ; chỉ sửa lỗi OCR rõ ràng.',
  '4. Không giải thích, không markdown fence, không khối <think>.',
].join('\n');

function buildOcrRefinePrompt(lines) {
  return `Hãy hiệu đính chính tả và dấu tiếng Việt cho đúng ${lines.length} dòng OCR sau và trả về mảng JSON gồm đúng ${lines.length} phần tử:\n${JSON.stringify(lines)}`;
}

module.exports = {
  SYSTEM_INSTRUCTION,
  ACTION_INSTRUCTIONS,
  WRITING_ACTIONS,
  buildWritingPrompt,
  OCR_REFINE_SYSTEM_INSTRUCTION,
  buildOcrRefinePrompt,
};
