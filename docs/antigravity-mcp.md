# Kết nối Google Antigravity qua MCP (App, IDE, Extensions & CLI)

Tài liệu hướng dẫn giáo viên kết nối **Google Antigravity** với hệ thống Teacher OS qua giao thức **Remote Streamable HTTP MCP** (`/mcp` và `/mcp/`). Antigravity hỗ trợ gốc HTTP từ xa bằng header `Authorization: Bearer <token>`, **không cần cài Node.js hay `npx mcp-remote`**.

> [!TIP]
> Nếu dùng **Claude Desktop**, xem hướng dẫn riêng tại [Claude Desktop MCP](./claude-desktop-mcp.md). Cả hai ứng dụng dùng chung cùng một mã truy cập cá nhân (PAT) trên `/teacher/profile`.

---

## 1. Yêu cầu trước khi kết nối

- Có tài khoản giáo viên hợp lệ trên Teacher OS (ví dụ API host production: `https://api.msmy.io.vn`, staging: `https://api.staging.teacheros.io.vn`; Server URL chuẩn là `https://<api-host>/mcp`, đồng thời server cũng chấp nhận dạng có dấu `/` cuối `https://<api-host>/mcp/`).
- Đã cài một trong 4 bề mặt của **Google Antigravity**:
  - **Antigravity App** (ứng dụng desktop).
  - **Antigravity IDE** (trình soạn thảo mã tích hợp agent).
  - **Antigravity IDE Extensions** (VS Code, JetBrains, Android Studio, Visual Studio, Zed, Xcode, Eclipse).
  - **Antigravity CLI** (`agy`).
- **Không cần Node.js hay cầu nối `mcp-remote`.**

---

## 2. Tạo mã truy cập cá nhân (PAT) trên Teacher OS

1. Đăng nhập Teacher OS → mở **Hồ sơ** (`/teacher/profile`).
2. Tại thẻ **Kết nối Claude Desktop & Antigravity**:
   - Nhập tên gợi nhớ thiết bị (ví dụ: `Antigravity MacBook`).
   - Chọn thời hạn mã (`30 ngày`, `90 ngày`, `1 năm`, hoặc `Không hết hạn`) rồi bấm **Tạo mã kết nối**.
   - Mỗi tài khoản giữ tối đa **10 mã đang hoạt động**.
3. Trong khung **Mã mới tạo (chỉ hiển thị một lần duy nhất)**, chuyển sang tab **Antigravity** để lấy sẵn:
   - **Server URL** (`https://<api-host>/mcp`).
   - **Cấu hình `mcp_config.json`** (dùng khóa chính thức `serverUrl` + `headers.Authorization`).
   - **Lệnh nhanh Antigravity CLI** (`agy mcp add --type http ...`).
   - Token luôn được che mặc định ở mọi khối preview; bấm **Sao chép JSON** / **Sao chép lệnh CLI** / **Sao chép mã** vẫn sao chép token thật vào clipboard.
4. Nếu bạn đã tạo mã trước đó và chỉ cần xem lại Server URL cùng tóm tắt thiết lập, mở mục **Xem Server URL & hướng dẫn kết nối** nằm dưới form tạo mã.

---

## 3. Hướng dẫn cài đặt trên 4 bề mặt Antigravity

> [!IMPORTANT]
> Trong `mcp_config.json`, hãy dùng khóa chính thức **`"serverUrl"`** (không dùng `"httpUrl"` hay `"sseUrl"` vì giao thức cũ không được hỗ trợ). Đặt tên server là `"teacher-os"`.

### 3.1. Antigravity App (giao diện desktop)

1. Mở **Plugins → Installed → MCP Servers → Add MCP Server (+) → + Custom**.
   - **Lưu ý giao diện *Knowledge Work*:** Nếu đang sử dụng layout **Knowledge Work** và chưa thấy mục **MCP Servers**, vào **Settings → General → Interface Layout** rồi chuyển sang **Software Engineering**.
2. Điền thông tin:
   - **Name:** `teacher-os`
   - **Server URL:** `https://<api-host>/mcp` (hoặc `/mcp/`)
   - Bấm **+ Add extra header** và nhập:
     - Key: `Authorization`
     - Value: `Bearer tos_mcp_<token>`
3. Bấm **Add** để hoàn tất kết nối.

### 3.2. Antigravity IDE (`View raw config`)

1. Bấm biểu tượng **…** ở góc trên bảng agent side panel → **MCP Servers → Manage MCP Servers → View raw config**.
2. Dán cấu hình sau (hoặc bấm **Sao chép JSON** trên `/teacher/profile` ở tab **Antigravity**):

```json
{
  "mcpServers": {
    "teacher-os": {
      "serverUrl": "https://<api-host>/mcp",
      "headers": {
        "Authorization": "Bearer tos_mcp_<token>"
      }
    }
  }
}
```

3. Lưu file và làm mới danh sách MCP Servers (nếu file đã có server khác, chỉ ghép thêm mục `"teacher-os"` vào trong `"mcpServers"`).

### 3.3. IDE Extensions (VS Code, JetBrains, Zed, v.v.)

Các IDE Extensions dùng chung định dạng `mcp_config.json` tại một trong hai vị trí:

- **Toàn cục (khuyến nghị):** `~/.gemini/config/mcp_config.json`
- **Theo workspace:** `<workspace>/.agents/mcp_config.json`

> [!WARNING]
> **Tuyệt đối không commit `<workspace>/.agents/mcp_config.json` chứa token vào Git.** Khuyến nghị lưu cấu hình ở file toàn cục `~/.gemini/config/mcp_config.json`; nếu bắt buộc dùng file theo workspace, hãy thêm `.agents/mcp_config.json` vào `.gitignore`. Lưu ý thêm: các file workspace sẽ bị bỏ qua khi IDE mở ở chế độ **Workspace Restricted Mode**.

### 3.4. Antigravity CLI (`agy`)

Chạy lệnh sau trong terminal (hoặc sao chép trực tiếp từ tab **Antigravity** trên `/teacher/profile`):

```sh
agy mcp add --type http -H "Authorization: Bearer tos_mcp_<token>" teacher-os https://<api-host>/mcp
```

Các lệnh quản lý hữu ích khác:

- Mở trình quản lý tương tác trong CLI: `/mcp`
- Liệt kê / bật / tắt / gỡ kết nối: `agy mcp list`, `agy mcp enable teacher-os`, `agy mcp disable teacher-os`, `agy mcp remove teacher-os`

> [!WARNING]
> Truyền token trực tiếp qua `-H` có thể lưu lại lệnh vào **shell history** (`~/.zsh_history`, `~/.bash_history`, PowerShell `PSReadLine`). Để tránh lưu token trong lịch sử lệnh, hãy ưu tiên dán JSON trực tiếp vào `~/.gemini/config/mcp_config.json` (hoặc thêm một dấu cách đầu lệnh trên bash/zsh khi bật `HISTCONTROL=ignorespace`).

---

## 4. Lazy-loading & `instructions.md` tự động nạp

Mặc định, Google Antigravity áp dụng **lazy-loading** cho toàn bộ tool MCP (không nhồi toàn bộ schema 23 tools vào system prompt ở mỗi lượt hội thoại). Khi kết nối tới `/mcp` hoặc `/mcp/`:

- Antigravity ghi schema của từng tool vào `<app-data-dir>/mcp/teacher-os/<toolName>.json`.
- Teacher OS gửi kèm chuỗi hướng dẫn súc tích (`TEACHER_MCP_INSTRUCTIONS`) trong phản hồi `initialize.instructions`, và Antigravity tự lưu thành file `instructions.md` cạnh các schema tool.
- Nhờ đó, trợ lý AI tự nắm rõ trình tự bắt buộc của 3 nhóm tool (*Assignments & Full Tests*, *Vocab Bank*, *Class Session Assignments*) cùng ranh giới an toàn ngay từ lượt gọi đầu tiên mà không cần bật `eager: true`.

---

## 5. Ví dụ prompt & giới hạn an toàn

### Ví dụ prompt cho 3 nhóm workflow

- **Assignments & Full Tests (mặc định lưu nháp):**
  > "Hãy tạo 1 đề IELTS Reading Passage 1 band 6.5 chủ đề Solar Microgrids gồm 5 câu True/False/Not Given kèm giải thích đáp án, lưu ở trạng thái nháp."
  > "Soạn đủ 3 Passage Reading chủ đề Renewable Energy rồi ghép thành 1 Full Test Reading hoàn chỉnh (60 phút, trạng thái nháp)."
- **Speaking kèm `wordBank`:**
  > "Tạo 1 đề Speaking Part 1 dạng hometown, đưa 6 cụm chunks gợi ý vào `wordBank` và ghi lưu ý luyện nói rõ ràng cho học viên ở `note`."
- **Ngân hàng từ vựng (`/teacher/vocab`):**
  > "Soạn 2 bộ từ vựng (mỗi bộ 15 mục word/chunk, đủ IPA, từ loại, nghĩa tiếng Việt và ví dụ) về Urbanisation rồi import vào nhóm IELTS Writing trong Ngân hàng từ vựng."
- **Giao bài tập cho buổi học của lớp:**
  > "Kiểm tra các buổi học sắp tới của lớp IELTS 6.5 Tối 2-4, xem buổi 2 đã có bài tập nào chưa, rồi đề xuất giao đề Reading 'Solar Microgrids' (ready) với hạn nộp 2026-12-10 lúc 21:30 để tôi xác nhận trước khi giao."

### Giới hạn an toàn bắt buộc

- **Duyệt thao tác (`Ask`):** Nên giữ nguyên cơ chế duyệt mặc định (`Ask`) của Antigravity cho `mcp(teacher-os/*)`, đặc biệt với tool `assign_prompt_to_class_session` vì thao tác giao bài áp dụng cho **toàn bộ học viên đang học (1–100 học viên)**, gửi thông báo trong cổng học viên + email **ngay lập tức** và **không thể hoàn tác qua MCP**.
- **Nháp mặc định & media:** Đề tạo mới mặc định là `draft`; Listening thiếu audio hoặc Diagram/Map thiếu ảnh + tọa độ pin luôn giữ ở `draft`. Đề đã có học viên làm bài bị khóa nội dung (`PROMPT_CONTENT_LOCKED` / `TEST_PARTS_LOCKED`).
- **Vocab Bank:** Chỉ thao tác bộ từ của trung tâm (`classId = null`), không chỉnh sửa bộ từ đã giao lớp hoặc tiến độ SRS; khuyến nghị gửi 100–200 từ/lần (hoặc CSV) trong giới hạn body **512 KiB**.
- **Không có tool xoá, không PII, không upload file:** MCP không có tool xóa/gỡ dữ liệu, không trả tên/email/ID học viên hay học phí, và không hỗ trợ tải file audio/ảnh (mở đường dẫn `editUrl`, `vocabBankUrl`, `classUrl` trên web để hoàn tất).
- **Quyền dùng chung:** Mọi PAT hiện dùng chung cả 3 nhóm quyền (`assignments:write`, `vocab:write`, `classes:assign`). Khi nghi ngờ lộ token hoặc đổi thiết bị, vào `/teacher/profile` bấm **Thu hồi** ngay để vô hiệu hóa tức thì.

---

## 6. Xử lý sự cố (Troubleshooting)

| Triệu chứng | Nguyên nhân & Cách xử lý |
| --- | --- |
| Không thấy mục **MCP Servers** trong Antigravity App | Đang ở layout **Knowledge Work**. Vào **Settings → General → Interface Layout**, chuyển sang **Software Engineering** (hoặc dùng `/mcp` trong CLI). |
| Antigravity hiện nút **Authenticate** / yêu cầu **OAuth** sau khi gặp lỗi `401` | Teacher OS **không** dùng OAuth 2.0 cho MCP — **tuyệt đối KHÔNG bấm Authenticate OAuth**. Hãy kiểm tra lại header `Authorization: Bearer tos_mcp_<token>` (đúng chính tả, có dấu cách sau `Bearer`), hoặc tạo mã mới tại `/teacher/profile` nếu mã cũ đã hết hạn/bị thu hồi. |
| Lỗi `401 unauthorized` | Thiếu header `Authorization`, sai định dạng `Bearer`, hoặc token đã hết hạn / bị thu hồi. Tạo mã mới tại `/teacher/profile` và cập nhật lại cấu hình. |
| Lỗi `403` (`forbidden_role`, `forbidden_teacher`, `forbidden_membership`) | Tài khoản trợ giảng (TA), học viên, admin app-level, email chưa xác thực, hoặc email không nằm trong `TEACHER_EMAILS` không được dùng MCP. |
| Lỗi `403 origin not allowed` | Request gửi kèm header `Origin` không nằm trong allowlist `CORS_ORIGIN`. Đảm bảo kết nối trực tiếp từ Antigravity App/IDE/CLI, không qua proxy trình duyệt lạ. |
| Cấu hình `<workspace>/.agents/mcp_config.json` không được nạp | Kiểm tra IDE có đang ở **Workspace Restricted Mode** không, hoặc chuyển cấu hình sang file toàn cục `~/.gemini/config/mcp_config.json`. |
| Vừa cập nhật JSON nhưng tool chưa hiện hoặc vẫn báo lỗi cũ | Đóng/mở lại MCP panel hoặc khởi động lại server `teacher-os` trong **Manage MCP Servers** (hoặc `/mcp` trên CLI) và kiểm tra `serverUrl` đúng khóa chính thức. |
| Lỗi `413 request body too large` | Payload vượt trần **512 KiB** (thường gặp khi import từ vựng quá lớn). Chia nhỏ thành nhiều lượt 100–200 từ hoặc chuyển sang định dạng CSV. |
