# FM Workspace

**Trợ Lý Thu Mua & Không Gian Làm Việc Cá Nhân (Local-First Work OS) — Farmers Market Việt Nam**

- **Ứng dụng trực tuyến:** https://fm-workspace.vercel.app/
- **Ngôn ngữ thiết kế:** Apple Liquid Glass & Dark Pro Studio (SF Pro Display / SF Pro Text, 120 FPS ProMotion)
- **Lưu trữ:** 100% Local-First trên IndexedDB (hoạt động tức thì cả khi Offline, không lưu dữ liệu nhạy cảm lên máy chủ bên thứ ba)
- **Bảo mật:** Mã hóa sao lưu AES-GCM-256 + kiểm tra toàn vẹn SHA-256, khóa màn hình PIN 6 số, tự dọn clipboard sau 45 giây

---

## Tổng Quan Hệ Thống

FM Workspace hợp nhất toàn bộ công cụ tác nghiệp hàng ngày của đội ngũ Thu mua & Vận hành vào một không gian duy nhất, tối ưu đồng thời cho **Desktop (1024px–1920px+)** và **Mobile (360px–430px)**:

| Phân hệ | Mô tả ngắn gọn |
|---|---|
| **Bàn làm việc (Workspace)** | Quản lý tập trung **Tài khoản**, **Links nghiệp vụ** và **Danh sách Cửa hàng** (mã kho, địa chỉ, xem bản đồ trực quan). Hỗ trợ ghim Yêu thích lên đầu, kéo-thả sắp xếp thứ tự (chuột, cảm ứng & phím `Alt + ↑ / ↓`), chọn hàng loạt và giao diện Mobile Card gọn gàng. |
| **FM Spotlight (`Ctrl + K`)** | Tìm kiếm toàn năng đa danh mục `< 10ms` với điều hướng bàn phím đầy đủ (`↑`, `↓`, `Home`, `End`, `Tab`, `Enter`, `Esc`). |
| **Ghi chú nhanh (`Alt + N`) & To-do** | Cửa sổ ghi chú nổi chuẩn macOS hỗ trợ Rich-Text (`B`, `I`, `U`, `S`, `H1–H3`, danh sách), **Math Notes** tự tính phép toán kết thúc bằng `=`, khóa ghi chú riêng, đính kèm ảnh/tệp và danh sách việc cần làm theo tiến độ `%`. |
| **AI Writing Tools** | 9 công cụ biên tập thương mại (Tóm tắt, Rút ý chính, Viết chuyên nghiệp, Ngắn gọn, Sửa chính tả, Mở rộng ý, Liệt kê việc cần làm, Dịch Anh ⇄ Việt) chạy trên **Gemini Flash** kèm cơ chế tự động chuyển đổi (failover) đa API key & kiểm tra sức khỏe key theo thời gian thực. |
| **Live Text OCR tức thì** | Quét ngầm ảnh trong nền (`prefetchImagesLiveText`), mở ảnh hiển thị chữ ngay lập tức từ bộ nhớ đệm 0ms, hiệu ứng **Spotlight Cutout** khoét sáng từng ô chữ/bảng Excel, bôi đen hiện nút Sao chép nổi và nhấp đúp để copy nhanh 1 ô (mã SKU, mã vạch). |
| **Trình sửa ảnh Apple Pro Studio** | Canvas chuẩn **HiDPI Retina 2×**, hỗ trợ bút vẽ, dạ quang, 5 hình học vừa khít khung chọn, mũi tên, cắt ảnh theo tỷ lệ, xoay 90° và hộp chữ WYSIWYG trong suốt hỗ trợ gõ tiếng Việt Telex/VNI chuẩn, tay nắm kéo trái 120fps và nút xóa nhanh `×`. |
| **Nhắc việc đa kênh & Gmail SMTP** | Bộ chọn ngày giờ kiểu Apple, chuông nhắc Apple Chime, thông báo trình duyệt và gửi email nhắc việc tự động qua Gmail SMTP (template tối giản chuẩn Apple cá nhân hóa theo bộ nhận diện Farmers Market). |
| **Sao lưu, Bảo mật & Hiệu năng** | Xuất/nhập tệp `.fmbackup` v1.1 mã hóa **AES-GCM-256**, đồng bộ **Excel 6 sheet** (mặc định ẩn mật khẩu `••••`), snapshot tự động siêu nhẹ không nhân bản tệp nhị phân, khóa màn hình PIN 6 số (SHA-256 + Recovery Key) và **Chế độ máy yếu** tắt hoàn toàn animation & blur khi cần tối ưu máy cấu hình thấp. |

---

## Kiến Trúc Kỹ Thuật

```mermaid
flowchart TD
    User(["Người dùng: https://fm-workspace.vercel.app/"]) --> Frontend["Frontend SPA (Vercel)\nReact 18 + TypeScript + Vite 5 + Tailwind CSS + Zustand"]

    subgraph LocalFirst ["Lưu Trữ Cục Bộ Trình Duyệt (Local-First)"]
        Frontend --> MainDB[("IndexedDB: FM_Workspace_DB\nLinks, Accounts, Stores, Notes, Todos, Attachments")]
        Frontend --> SnapDB[("IndexedDB: FM_AUTO_SNAPSHOTS_DB\nTối đa 3 bản snapshot văn bản nhẹ")]
        Frontend --> OcrDB[("IndexedDB: fm_live_text_cache (v3)\nCache OCR 0ms + Worker Tesseract WASM")]
    end

    subgraph ServerlessRelay ["Tích Hợp Bên Ngoài (Stateless, Không Lưu Dữ Liệu)"]
        Frontend -->|HTTPS /api/notifications/*| VercelAPI["Vercel Serverless Functions / Express Relay\nGmail SMTP TLS + Rate Limiting"]
        Frontend -->|HTTPS x-goog-api-key| GeminiAPI["Google Gemini Flash API\nWriting Tools & AI OCR Refinement"]
    end
```

### Bảo mật & Quyền riêng tư
- **Dữ liệu 100% cục bộ:** Toàn bộ mật khẩu tài khoản, ghi chú, tệp đính kèm và khóa API lưu trong trình duyệt của người dùng.
- **Bảo vệ bản sao lưu:** Tệp `.fmbackup` v1.1 kiểm tra toàn vẹn bằng **SHA-256** và hỗ trợ mã hóa **AES-GCM-256**; xuất Excel mặc định che mật khẩu `••••`.
- **Chống XSS & HTTP Security Headers:** Nội dung HTML được lọc chặt qua `DOMPurify`; cấu hình `vercel.json` áp dụng đầy đủ `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` và `Permissions-Policy`.
- **Khóa màn hình (Privacy Shield):** PIN 6 số băm **SHA-256** kèm cơ chế khóa tạm khi nhập sai nhiều lần, mã khôi phục Recovery Key và tự động khóa theo thời gian không hoạt động.

---

## Phím Tắt Chính

| Phím tắt | Tác vụ | Phạm vi |
|---|---|---|
| `Ctrl + K` | Mở thanh tìm kiếm nhanh FM Spotlight | Toàn ứng dụng |
| `Alt + N` / `Ctrl + J` | Mở hoặc thu gọn cửa sổ Ghi chú nhanh | Toàn ứng dụng |
| `Ctrl + \` | Thu gọn / mở rộng thanh điều hướng Sidebar | Toàn ứng dụng |
| `Alt + ↑` / `Alt + ↓` | Di chuyển thứ tự dòng trên bảng dữ liệu | Bảng Workspace |
| `Phép tính + =` | Tự động tính toán kết quả ngay trong dòng | Nội dung Ghi chú |
| `Ctrl + Shift + C` | Sao chép toàn bộ văn bản nhận diện được từ ảnh | Lightbox xem ảnh |
| `Ctrl + Z` / `Ctrl + Y` | Hoàn tác / Làm lại | Trình sửa ảnh |
| `Esc` | Đóng nhanh modal, Spotlight hoặc cửa sổ nổi | Toàn ứng dụng |

---

## Cài Đặt & Phát Triển Cục Bộ

### Yêu cầu môi trường
- **Node.js** `>= 18.x`
- **npm** `>= 9.x`

### Khởi chạy phát triển
```bash
# Clone kho mã nguồn
git clone https://github.com/gochee-nhdk/fm-workspace.git
cd fm-workspace

# Cài đặt dependencies cho cả Client & Server
npm run setup

# Chạy đồng thời Client (Vite) và Server (Express)
npm run dev
```

### Kiểm định & Đóng gói Production
```bash
# Kiểm tra TypeScript & syntax cho cả Server và Client
npm run lint

# Chạy toàn bộ bộ kiểm thử tự động (Server + Client)
npm test

# Chạy kiểm thử Live Text OCR engine
npx --prefix client tsx client/src/services/liveTextService.test.ts

# Biên dịch bản production cho Client
npm run build
```

---

**FM Workspace** — Phát triển dành riêng cho đội ngũ Thu mua & Vận hành **Farmers Market Việt Nam**.
© 2026 Farmers Market Việt Nam.
