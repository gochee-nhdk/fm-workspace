# FM Workspace — Zalo Web Sidekick Extension (Manifest V3)

Tiện ích nội bộ 0đ chạy cạnh **Zalo Web (`chat.zalo.me`)** bằng **Chrome Side Panel API**, đồng bộ cục bộ 2 chiều với **FM Workspace**.

## Nguyên tắc an toàn (0% rủi ro khóa tài khoản Zalo)
- **Không** đọc cookie, token hay gọi bất kỳ API không chính thức nào của Zalo.
- **Không** tự động gửi tin nhắn — nút **Chèn vào ô chat** chỉ điền văn bản vào khung soạn thảo để bạn tự kiểm tra và nhấn gửi.
- **Không** đồng bộ mật khẩu, tài khoản đăng nhập hay API Key từ FM Workspace sang Extension; chỉ đồng bộ siêu dữ liệu **Luật cứng NCC** và **Sự vụ đang mở**.

## Cài đặt trong 30 giây (Chrome / Edge / Cốc Cốc)
1. Mở trình duyệt, truy cập `chrome://extensions` (hoặc `edge://extensions`).
2. Bật **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
3. Bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `D:\FM_WORKSPACE\extension`.
4. Ghim biểu tượng **FM Zalo Sidekick** lên thanh công cụ.

## Cách dùng hằng ngày
1. Mở tab **FM Workspace** (`https://fm-workspace.vercel.app` hoặc `http://localhost:5173`) — Extension sẽ tự nhận danh sách **NCC** và **Sự vụ đang mở**.
2. Mở **Zalo Web** (`https://chat.zalo.me`) và bấm biểu tượng **FM Zalo Sidekick** để mở Side Panel bên phải.
3. Khi bấm vào nhóm/nick Zalo của NCC, Side Panel tự đối chiếu tên hội thoại với **Tên nhóm/nick Zalo** của NCC để hiện ngay **Mã SAP, Giờ chốt PO, MOQ, Quy định đổi date**, các **Sự vụ đang mở**, và **Mẫu câu Zalo 1-chạm**.
4. Bôi đen tin nhắn trên Zalo -> bấm **+ Ghim sự vụ** -> **Lấy chữ đang bôi đen trên Zalo** -> **Lưu về FM Workspace**.
