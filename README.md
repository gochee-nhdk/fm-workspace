<div align="center">

  <img src="docs/logo.png" alt="FM Workspace Logo" width="112" height="112" />

  # FM Workspace

  **Trợ Lý Thu Mua & Không Gian Làm Việc Cá Nhân (Local-First Work OS)**
  *Xây dựng riêng cho đội ngũ Thu mua & Vận hành — Farmers Market Việt Nam*

  **[Truy cập ứng dụng trực tuyến: https://fm-workspace.vercel.app/](https://fm-workspace.vercel.app/)**

  [Giới Thiệu](#giới-thiệu-dự-án) •
  [Tính Năng Cốt Lõi](#hệ-sinh-thái-tính-năng) •
  [Kiến Trúc & Công Nghệ](#kiến-trúc-hệ-thống--công-nghệ) •
  [Bảo Mật](#tiêu-chuẩn-bảo-mật--quyền-riêng-tư) •
  [Phím Tắt](#bảng-phím-tắt) •
  [Cấu Trúc Mã Nguồn](#cấu-trúc-dự-án) •
  [Cài Đặt & Kiểm Thử](#cài-đặt-phát-triển--kiểm-thử)

</div>

---

## Giới Thiệu Dự Án

**FM Workspace** là nền tảng làm việc cá nhân (**Personal Work OS**) theo kiến trúc **100% Local-First**, giúp nhân sự Thu mua & Vận hành quản lý tập trung toàn bộ liên kết nghiệp vụ, tài khoản phần mềm (SAP, POS, Base, Mail…), danh bạ hệ thống cửa hàng/kho, ghi chú công việc, danh sách việc cần làm và nhắc hẹn đa kênh ngay trên trình duyệt — **phản hồi dưới 50ms**, hoạt động ổn định cả khi mất kết nối mạng và tối ưu đồng thời cho cả **Desktop** lẫn **Mobile**.

### Nguyên lý thiết kế cốt lõi
- **Thẩm mỹ Apple Liquid Glass & Dark Pro Studio:** Sử dụng bộ font gốc **SF Pro Display / SF Pro Text**, cơ chế vật lý lò xo **120 FPS ProMotion**, hệ phân tầng z-index thống nhất và hai chế độ Sáng / Tối (kèm tự động theo giờ & hệ thống).
- **100% Local-First Privacy:** Toàn bộ dữ liệu nghiệp vụ, mật khẩu, ghi chú và tệp đính kèm lưu cục bộ trên **IndexedDB** của người dùng; không có máy chủ trung gian lưu trữ dữ liệu nhạy cảm.
- **Thích ứng máy cấu hình yếu:** Tích hợp **Chế độ máy yếu (Low-Power Mode)** tắt sạch hiệu ứng chuyển động, `backdrop-filter` và tác vụ nền khi bật, và mở toàn bộ hiệu ứng 120 FPS mượt mà khi tắt.

---

## Hệ Sinh Thái Tính Năng

### 1. Bàn Làm Việc Thống Nhất (Unified Workspace)
Quản lý tập trung 3 nhóm dữ liệu tác nghiệp chính trên cùng một giao diện trực quan:
- **Tài khoản (Account Vault):** Lưu thông tin đăng nhập phần mềm nội bộ, ẩn/hiện mật khẩu, sao chép 1 chạm với cơ chế tự động xóa clipboard sau **45 giây**.
- **Links nghiệp vụ:** Phân loại theo nhóm danh mục, **ghim Yêu thích (`★`) tự động lên đầu danh sách**, tìm kiếm tức thì và mở liên kết trực tiếp.
- **Danh sách Cửa hàng (Store Directory):** Tra cứu nhanh mã cửa hàng/kho (`DC`, `FM`, `FF`…), địa chỉ, phân loại khu vực và **xem bản đồ trực quan** ngay trong ứng dụng.
- **Thao tác linh hoạt:** Kéo-thả sắp xếp thứ tự mượt trên cả chuột, cảm ứng lẫn bàn phím (`Alt + ↑ / ↓`), chọn nhiều dòng để thao tác hàng loạt; tự động chuyển đổi giữa **Bảng Desktop sắc nét** và **Mobile Card** trên màn hình nhỏ (`< 1024px`).

### 2. Tìm Kiếm Toàn Năng — FM Spotlight (`Ctrl + K`)
- Tra cứu tức thì (`< 10ms`) xuyên suốt Tài khoản, Links, Danh bạ cửa hàng và các mục cài đặt.
- Điều hướng bàn phím đầy đủ 100%: `↑` / `↓` / `Home` / `End` di chuyển, `Tab` chuyển bộ lọc, `Enter` mở ngay mục đang chọn, `Esc` đóng nhanh.

### 3. Ghi Chú Nhanh (`Alt + N`) & Quản Lý To-do
- **Cửa sổ nổi chuẩn macOS:** Hỗ trợ chế độ ghim góc (Docked), cửa sổ nổi thu gọn kéo thả tự do (Compact) và toàn màn hình chuẩn Mobile (`100dvh`).
- **Soạn thảo Rich-Text & Math Notes:** Hỗ trợ đầy đủ định dạng (`B`, `I`, `U`, `S`, `H1–H3`, danh sách dấu chấm/đánh số), tự động tính toán biểu thức ngay trong dòng khi gõ dấu `=` (ví dụ: `150 * 32000 = 4,800,000`).
- **Danh sách việc cần làm (To-do):** Theo dõi tiến độ hoàn thành theo `%`, sắp xếp ưu tiên và gắn nhắc hẹn.
- **Đính kèm đa phương tiện & Khóa ghi chú riêng:** Dán/kéo thả ảnh trực tiếp, chụp vùng màn hình tích hợp (Snipping Tool), đính kèm tệp và khóa bảo vệ từng ghi chú nhạy cảm.

### 4. Trợ Lý Viết Thương Mại AI (Writing Tools Intelligence)
Tích hợp **9 công cụ biên tập chuyên biệt** trên nền tảng **Google Gemini Flash** (tự động chọn model ổn định mới nhất, hỗ trợ **failover nhiều API Key** và kiểm tra sức khỏe key theo thời gian thực):

| Công cụ | Tác dụng |
|---|---|
| **Tóm tắt nội dung** | Chắt lọc thông tin trọng tâm (ai, việc gì, số lượng, thời hạn, lưu ý) |
| **Rút ra ý chính** | Hệ thống hóa thành các gạch đầu dòng mạch lạc, dễ theo dõi |
| **Viết chuyên nghiệp** | Chuẩn hóa email/thông báo gửi nhà cung cấp và đối tác theo văn phong công vụ |
| **Viết ngắn gọn, súc tích** | Lược bỏ từ đệm, giữ nguyên 100% thông điệp cốt lõi |
| **Sửa chính tả & câu từ** | Hiệu đính ngữ pháp, dấu câu và chính tả tiếng Việt tự nhiên |
| **Mở rộng & phát triển ý** | Bổ sung ngữ cảnh thực tế cho quy trình thu mua & vận hành bán lẻ |
| **Liệt kê việc cần làm** | Tự động chuyển đoạn văn bản thành checklist hành động |
| **Dịch sang tiếng Anh / Việt** | Dịch song ngữ chuẩn thuật ngữ thương mại, hợp đồng và logistics |

### 5. Live Text OCR Tức Thì (Phong Cách Zalo Desktop)
- **Hiển thị tức thì 0ms (`getCachedLiveTextSync`):** Tự động quét ngầm ảnh trong ghi chú ở trạng thái rảnh (`prefetchImagesLiveText`) và lưu cache bền vững trên IndexedDB (`fm_live_text_cache` v3) kèm cơ chế chống quét trùng (`inFlightScans`).
- **Hiệu ứng Spotlight Cutout (SVG Mask):** Phủ lớp làm dịu nền nhẹ và khoét sáng nguyên bản 100% các vùng chữ/ô đã nhận diện; tối ưu độ phân giải `1600px` và thuật toán tách cột ngang cho bảng tính Excel (tách riêng từng ô mã SKU, mã vạch, tên sản phẩm, ĐVT, số lượng).
- **Sao chép siêu tốc:** Bôi đen bất kỳ đoạn chữ nào trực tiếp trên ảnh để hiện nút kính tối **Sao chép**, hoặc **nhấp đúp** vào bất kỳ ô/dòng nào để copy ngay lập tức.

### 6. Trình Sửa Ảnh Apple Pro Studio
- **Độ sắc nét HiDPI Retina 2×:** Tự động nâng bộ đệm vẽ theo `devicePixelRatio` giúp chữ, dấu tiếng Việt và đường nét luôn sắc nét trên mọi màn hình.
- **Bộ công cụ chú thích đầy đủ:** Con trỏ chọn, bút vẽ, bút dạ quang, 5 hình học (chữ nhật, bo góc, tròn/elip, tam giác, ngôi sao) với khung chọn vừa khít hình thực tế, mũi tên, tẩy, cắt ảnh (Crop theo tỷ lệ) và xoay 90°.
- **Hộp văn bản WYSIWYG chuẩn tiếng Việt:** Hỗ trợ gõ tiếng Việt **Telex / VNI** mượt 100% không nhảy chữ, tự giãn chiều cao không cắt chữ dài, khung trong suốt 100%, tay nắm kéo di chuyển riêng bên trái (120 FPS không re-render), nút xóa nhanh `×`, tùy biến font **SF Pro**, hiệu ứng đổ bóng / viền chữ / làm mờ và bảng màu tối giản kèm hút màu (Eyedropper).

### 7. Nhắc Việc Đa Kênh & Gửi Email Tự Động (Gmail SMTP)
- Bộ chọn ngày giờ kiểu Apple (Date & Time Picker) với các mốc gợi ý nhanh.
- **3 kênh nhắc hẹn đồng thời:** Âm thanh **Apple Chime**, thông báo hệ thống (Desktop Notification) và gửi **Email tự động qua Gmail SMTP** với bố cục tối giản chuẩn Apple, cá nhân hóa theo bộ nhận diện **Farmers Market** (Navy & Gold).

### 8. Sao Lưu, Khôi Phục & Tương Thích Excel
- **Tệp sao lưu toàn vẹn `.fmbackup` (v1.1):** Lưu toàn bộ Links, Tài khoản, Cửa hàng, Ghi chú (kèm ảnh/tệp đính kèm), To-do và Cài đặt; xác thực toàn vẹn **SHA-256** và hỗ trợ mã hóa **AES-GCM-256** bằng mật khẩu cá nhân.
- **Đồng bộ Excel 6 Sheet:** Nhập và xuất đầy đủ `TỔNG QUAN`, `LINK`, `ACCOUNT`, `DS CH`, `GHI CHÚ`, `VIỆC CẦN LÀM`; mặc định **ẩn mật khẩu (`••••`)** khi xuất Excel để tránh lộ thông tin nhạy cảm.
- **Snapshot tự động siêu nhẹ:** Tự động lưu tối đa 3 bản phục hồi trong `FM_AUTO_SNAPSHOTS_DB` chỉ chứa dữ liệu văn bản nhẹ (tách riêng tệp nhị phân đính kèm để không làm phình bộ nhớ máy yếu).

---

## Kiến Trúc Hệ Thống & Công Nghệ

```mermaid
flowchart TD
    User(["Người dùng: https://fm-workspace.vercel.app/"]) --> Frontend["Frontend SPA — Vercel Edge\nReact 18 • TypeScript • Vite 5 • Tailwind CSS • Zustand"]

    subgraph LocalStorage ["Lưu Trữ Cục Bộ 100% Local-First (IndexedDB)"]
        Frontend --> MainDB[("FM_Workspace_DB\nLinks • Accounts • Stores • Notes • Todos • Attachments")]
        Frontend --> SnapDB[("FM_AUTO_SNAPSHOTS_DB\n3 bản snapshot văn bản tự động")]
        Frontend --> OcrDB[("fm_live_text_cache (v3)\nCache OCR 0ms • Tesseract.js WASM Worker")]
    end

    subgraph StatelessServices ["Dịch Vụ Ngoại Vi Stateless (Không Lưu Dữ Liệu)"]
        Frontend -->|HTTPS /api/notifications/*| SmtpRelay["Vercel Serverless Functions / Express Relay\nNodemailer Gmail SMTP TLS • Rate Limiting"]
        Frontend -->|HTTPS x-goog-api-key| Gemini["Google Gemini Flash API\nWriting Tools • AI Vietnamese OCR Refinement"]
    end
```

### Ngăn xếp công nghệ (Tech Stack)
- **Frontend:** React 18, TypeScript 5, Vite 5, Tailwind CSS, Zustand, `sf-symbols-lib`, `react-hot-toast`, `dompurify`, `xlsx-js-style` (lazy-loaded), `tesseract.js` (self-hosted WASM worker).
- **Backend / Serverless Relay:** Vercel Serverless Functions (`api/notifications/[action].js`) & Node.js Express (`server/`) với `nodemailer`, `helmet`, `cors`, rate limiting và cơ chế che bí mật trong log (`redactSecrets`).
- **Hạ tầng triển khai:** Vercel Production (`https://fm-workspace.vercel.app/`).

---

## Tiêu Chuẩn Bảo Mật & Quyền Riêng Tư

- **Mã hóa & Toàn vẹn dữ liệu:** Tệp `.fmbackup` mã hóa đối xứng **AES-GCM-256** (dẫn xuất khóa PBKDF2) kết hợp kiểm tra **SHA-256 checksum**, chống Prototype Pollution (`safeJsonParse`) và giới hạn kích thước tệp an toàn.
- **Khóa màn hình cục bộ (Privacy Shield):** Mã PIN 6 số băm **SHA-256**, giới hạn số lần nhập sai (anti brute-force backoff), mã khôi phục **Recovery Key** và tự khóa khi không hoạt động.
- **Bảo vệ Clipboard & XSS:** Tự động xóa mật khẩu khỏi clipboard sau **45 giây**; toàn bộ HTML ghi chú và tệp sao lưu được làm sạch bằng **DOMPurify** trước khi hiển thị.
- **HTTP Security Headers chuẩn Production (`vercel.json`):** Thiết lập chặt chẽ `Content-Security-Policy` (tương thích hoàn toàn WASM OCR, Blob/Canvas và API HTTPS), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` và `Permissions-Policy`.

---

## Bảng Phím Tắt

| Phím tắt | Tác vụ | Phạm vi |
|---|---|---|
| `Ctrl + K` | Mở tìm kiếm nhanh FM Spotlight | Toàn ứng dụng |
| `Alt + N` / `Ctrl + J` | Mở hoặc thu gọn cửa sổ Ghi chú nhanh | Toàn ứng dụng |
| `Ctrl + \` | Thu gọn / mở rộng thanh điều hướng Sidebar | Toàn ứng dụng |
| `/` | Đưa con trỏ vào thanh lọc dữ liệu hiện tại | Bàn làm việc |
| `Alt + ↑` / `Alt + ↓` | Sắp xếp vị trí dòng lên / xuống | Bảng Workspace |
| `Phép tính + =` | Tự động tính nhẩm và chèn kết quả | Nội dung Ghi chú |
| `Ctrl + Shift + C` | Sao chép toàn bộ chữ nhận diện được trên ảnh | Lightbox xem ảnh |
| `E` | Mở nhanh Trình sửa ảnh từ ảnh đang xem | Lightbox xem ảnh |
| `Ctrl + Z` / `Ctrl + Y` | Hoàn tác / Làm lại thao tác | Trình sửa ảnh |
| `Esc` | Đóng nhanh modal, Spotlight hoặc cửa sổ đang mở | Toàn ứng dụng |

---

## Cấu Trúc Dự Án

```text
fm-workspace/
├── api/                        # Vercel Serverless Functions (Gmail SMTP relay)
├── client/                     # Ứng dụng Frontend SPA (React + TypeScript + Vite)
│   ├── api/                    # Bản đồng bộ Serverless Functions cho root client
│   ├── public/                 # Favicon, PWA manifest, OCR WASM worker & fonts SF Pro
│   └── src/
│       ├── app/                # Root App, Routes, ThemeSync, LowPowerSync, Toaster HUD
│       ├── components/
│       │   ├── layout/         # AppShell, Sidebar, Header, Mobile Drawer
│       │   ├── notes/          # QuickNoteWindow, ImageEditorModal, LiveTextOverlay, SnippingTool
│       │   └── ui/             # AppleLiquidDialog, CommandPalette, AppleDateTimePicker, Controls
│       ├── features/
│       │   ├── workspace/      # UnifiedWorkspacePage, WorkspaceTables, Drag & Drop, MapPreview
│       │   └── settings/       # AppearanceTab, ShieldTab, BackupTab, AiKeysTab, SmtpTab
│       ├── services/           # dataService, backupService, excelService, liveTextService, writingToolsService
│       └── stores/             # Zustand stores (ui-store, note-store, auth/lock state)
├── server/                     # Express stateless SMTP relay & test suite
├── docs/                       # Logo nhận diện dự án
├── vercel.json                 # Cấu hình Rewrite & HTTP Security Headers / CSP
└── package.json                # Script điều phối monorepo (setup, dev, lint, test, build)
```

---

## Cài Đặt, Phát Triển & Kiểm Thử

### Yêu cầu môi trường
- **Node.js** `>= 18.x`
- **npm** `>= 9.x`

### 1. Cài đặt & chạy cục bộ
```bash
# Clone kho mã nguồn
git clone https://github.com/gochee-nhdk/fm-workspace.git
cd fm-workspace

# Cài đặt toàn bộ dependencies cho cả Client & Server
npm run setup

# Khởi chạy đồng thời Frontend (Vite) và Backend Relay (Express)
npm run dev
```

### 2. Kiểm định chất lượng & đóng gói Production
```bash
# Kiểm tra TypeScript (tsc --noEmit) & cú pháp Server
npm run lint

# Chạy toàn bộ bộ kiểm thử tự động (Server + 7 bộ test Client)
npm test

# Chạy bộ kiểm thử riêng cho Live Text OCR Engine
npx --prefix client tsx client/src/services/liveTextService.test.ts

# Kiểm tra lỗ hổng bảo mật thư viện Production
npm --prefix server audit --omit=dev
npm --prefix client audit --omit=dev

# Biên dịch gói Production tối ưu
npm run build
```

---

<div align="center">
  <p><b>FM Workspace</b> — Thiết kế & phát triển cho đội ngũ Thu mua và Vận hành <b>Farmers Market Việt Nam</b>.</p>
  <p>© 2026 Farmers Market Việt Nam. All rights reserved.</p>
</div>
