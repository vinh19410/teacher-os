# Đặc tả Sản phẩm (PO Spec) — Mở rộng Teacher OS MCP hỗ trợ Google Antigravity

- **Feature / Nhánh:** `feat/mcp-antigravity` (nền `origin/develop @ 34d37100`)
- **Phụ trách PO Spec:** Thảo (Product Owner)
- **Ngày lập:** `2026-12-20`
- **Trạng thái:** `Wave 1 — Ready for Architect (Khoa) / UX (Linh) / QA (Trang)`
- **Đối chiếu mã nguồn & tài liệu chính:**
  - **Backend:** `apps/server/src/app.ts`, `apps/server/src/routes/mcp.ts`, `apps/server/src/routes/mcp-tokens.ts`, `apps/server/src/lib/mcp/server.ts`, `apps/server/src/lib/mcp/vocab-tools.ts`, `apps/server/src/lib/mcp/class-assignment-tools.ts`, `apps/server/src/lib/mcp/token-service.ts`, `apps/server/src/lib/mcp/helpers.ts`, `packages/api/src/mcp-token-contracts.ts`
  - **Frontend:** `apps/web/src/lib/repos/mcp-tokens.ts`, `apps/web/src/components/profile/mcp-token-card.tsx`, `apps/web/src/routes/_auth/profile.tsx`
  - **Tests hiện hữu:** `apps/server/src/routes/mcp.test.ts`, `apps/server/src/routes/mcp-vocab.test.ts`, `apps/server/src/routes/mcp-class-assignments.test.ts`, `apps/server/src/routes/mcp-tokens.test.ts`, `apps/web/src/lib/repos/mcp-tokens.test.ts`, `apps/web/src/components/profile/mcp-token-card.test.tsx`
  - **Docs:** `docs/claude-desktop-mcp.md`, `docs/index.md`, `docs/system-architecture.md`, `docs/production-release-runbook.md`
  - **Tài liệu chuẩn client đã xác minh:** Google Antigravity MCP Docs (`https://antigravity.google/docs/mcp.md`, `https://antigravity.google/docs/build-mcp-servers.md`)

> [!NOTE]
> Tài liệu không chứa UUID thật, email thật, số điện thoại, token thật hay dữ liệu cá nhân (PII). Mọi giá trị minh họa như `tos_mcp_<token>`, `https://api.msmy.io.vn/mcp`, `https://<api-host>/mcp`, `"MacBook Giáo viên"` đều là dữ liệu mẫu trung tính.

---

## 1. Bối cảnh, Mục tiêu sản phẩm & Quy ước mặc định

### 1.1. Bối cảnh & Vấn đề hiện tại

Teacher OS đã vận hành Remote Streamable HTTP MCP server (`@modelcontextprotocol/server` v2.4.0) tại `/mcp` với xác thực SHA-256 Teacher Personal Access Token (`Authorization: Bearer tos_mcp_...`), phục vụ **23 tools, 2 resources và 4 prompts** chia làm 3 nhóm nghiệp vụ:

| Nhóm nghiệp vụ | Tools | Resources | Prompts |
| --- | --- | --- | --- |
| **Assignments & Full Tests** (`10` tools, `1` resource, `2` prompts) | `get_assignment_catalog`, `list_assignment_prompts`, `get_assignment_prompt`, `create_assignment_prompt`, `update_assignment_prompt`, `list_assignment_tests`, `get_assignment_test`, `create_assignment_test`, `update_assignment_test`, `set_assignment_test_parts` | `teacheros://catalog/assignments` (`assignment-catalog`) | `create_ielts_prompt`, `create_ielts_full_test` |
| **Vocabulary Bank** (`9` tools, `1` resource, `1` prompt) | `get_vocab_catalog`, `list_vocab_groups`, `create_vocab_group`, `list_vocab_decks`, `get_vocab_deck`, `import_vocab_decks`, `append_vocab_words`, `update_vocab_deck`, `upsert_vocab_word` | `teacheros://catalog/vocab` (`vocab-catalog`) | `import_vocab_decks` |
| **Class Session Assignment** (`4` tools, `0` resource, `1` prompt) | `list_classes`, `list_class_sessions`, `list_class_assignments`, `assign_prompt_to_class_session` | — | `assign_homework_to_session` |

Khi mở rộng sang **Google Antigravity** (App, IDE, CLI `agy`, và IDE Extensions dùng chung `mcp_config.json`), mã nguồn hiện có **3 khoảng trống tương thích** phía backend cùng hạn chế copy/UI phía frontend và tài liệu:

1. **Đường dẫn có dấu `/` cuối (`/mcp/`):** Hono hiện chỉ match `/mcp` và trả `404 Not Found` cho `/mcp/`, đồng thời `apps/server/src/app.ts` chỉ bỏ qua global cookie `corsMiddleware` cho `c.req.path === "/mcp"` (chưa có `"/mcp/"`). Tài liệu chính thức của Google Antigravity dùng ví dụ `"serverUrl": "https://api.example.com/mcp/"` có dấu `/` cuối.
2. **Thiếu `instructions` trên `McpServer`:** `buildTeacherMcpServer` (`apps/server/src/lib/mcp/server.ts`) khởi tạo `new McpServer({ name: "teacher-os-mcp", version: "1.0.0" })` nhưng chưa truyền `instructions`. Antigravity **lazy-load** toàn bộ MCP tool mặc định (chỉ đưa tên tool vào system prompt và ghi `instructions.md` từ trường `instructions` trong phản hồi `initialize`), nên trợ lý AI thiếu ngữ cảnh quy trình bắt buộc của 3 nhóm tool và ranh giới an toàn.
3. **4 MCP prompts gắn cứng tên client:** `description` của `create_ielts_prompt`, `create_ielts_full_test`, `import_vocab_decks`, `assign_homework_to_session` đang ghi cứng `"Hướng dẫn Claude ..."`.
4. **UI `/teacher/profile` & Tài liệu (`docs/`):** `apps/web/src/lib/repos/mcp-tokens.ts` chỉ có `buildClaudeDesktopConfigJson` (qua `npx -y mcp-remote`); `mcp-token-card.tsx` và `profile.tsx` toàn bộ copy, toast, thông báo TA 403, khung reveal và hướng dẫn đều chỉ nhắc `Claude Desktop`; trong khi Antigravity hỗ trợ gốc **Remote Streamable HTTP** (`serverUrl` + `headers`), không cần cài Node.js hay `mcp-remote`.

### 1.2. Mục tiêu sản phẩm

- Cho phép giáo viên kết nối và sử dụng Teacher OS MCP mượt mà trên cả **Google Antigravity** (App, IDE, CLI `agy`, IDE Extensions) lẫn **Claude Desktop**.
- Tái sử dụng nguyên bảng `mcp_token` và cơ chế Teacher PAT hiện tại (**0 DB migration**, giữ nguyên giới hạn tối đa **10 mã đang hoạt động/tài khoản**).
- Bảo toàn 100% tương thích ngược với Claude Desktop và mọi ranh giới bảo mật hiện hành (TA `403`, `TEACHER_EMAILS`, `assumeEmailVerified`, `Origin`, `Cache-Control: no-store`, giới hạn 512 KiB, không có tool xoá, không lộ PII học viên).

### 1.3. Quy ước & Quyết định mặc định đã chốt (Wave 1 Product Defaults)

- **URL chuẩn hiển thị trong UI:** giữ dạng không dấu `/` cuối (`https://<api-host>/mcp`, khớp `mcpPath: "/mcp"`), đồng thời backend chấp nhận tương đương cả `/mcp` lẫn `/mcp/` để giáo viên dán URL có dấu `/` cuối (theo mẫu tài liệu Antigravity) vẫn hoạt động bình thường.
- **Bộ chuyển đổi client trên `/teacher/profile`:** bên trong khung reveal mã mới tạo có 2 tab đặt cạnh nhau — **`Google Antigravity`** (tab mặc định vì hỗ trợ Remote Streamable HTTP trực tiếp, không cần Node.js) và **`Claude Desktop`** (chuyển 1 chạm sang cấu hình `mcp-remote`). Chuyển tab giữ nguyên trạng thái Ẩn/Hiện mã và không đóng khung secret.
- **Đường dẫn tài liệu:** giữ nguyên đường dẫn `docs/claude-desktop-mcp.md` để không làm gãy các liên kết/bookmark cũ, nhưng mở rộng tiêu đề và nội dung cho cả Google Antigravity lẫn Claude Desktop; đồng bộ mô tả liên kết tại `docs/index.md`, `docs/system-architecture.md`, và `docs/production-release-runbook.md`.
- **Cấu hình chuẩn cho Google Antigravity:** dùng khóa `"serverUrl"` (khóa chính thức theo tài liệu Antigravity; không dùng `httpUrl` hay `sseUrl` vì không được hỗ trợ) kèm `"headers": { "Authorization": "Bearer <token>" }`, tên server `"teacher-os"`, lệnh CLI `agy mcp add --type http -H "Authorization: Bearer <token>" teacher-os <mcpUrl>`.

---

## 2. Quy tắc Nghiệp vụ & Ràng buộc Tương thích (Business Rules)

| Mã Rule | Tên quy tắc | Nguyên tắc bắt buộc |
| --- | --- | --- |
| `BR-MCP-01` | Chuẩn hóa endpoint `/mcp` & `/mcp/` | Chấp nhận cả `/mcp` và `/mcp/` với hành vi hoàn toàn tương đương trên mọi HTTP method của Remote Streamable HTTP. Cả hai cùng bỏ qua global cookie `corsMiddleware` và `bootstrapMiddleware`, cùng áp dụng kiểm tra `Origin`, giới hạn body `512 KiB`, xác thực Bearer PAT SHA-256, `TEACHER_EMAILS`, `assumeEmailVerified`, `canPublishGrade` và `Cache-Control: no-store`. Mọi subpath khác (`/mcp/foo`, `/mcp//`) trả `404 Not Found`. |
| `BR-MCP-02` | Server `instructions` tối ưu cho lazy-loading | `McpServer` truyền chuỗi `instructions` ngắn gọn (`<= 2.500` ký tự), trung lập theo client (không nhắc cứng `"Claude"`), nêu rõ quy trình bắt buộc của 3 nhóm tool: (1) *Assignments/Full Tests* gọi `get_assignment_catalog` trước, mặc định `draft`, không gắn hybrid writing cho prompt Full Test, Speaking đặt chunks trong `wordBank` thay vì `note`; (2) *Vocab Bank* chỉ thao tác `classId = null`, khuyến nghị batch 100–200 từ hoặc CSV, báo cảnh báo trùng tiêu đề; (3) *Class Session Assignment* theo chuỗi `list_classes → list_class_sessions → list_class_assignments → list_assignment_prompts(status='ready') → assign_prompt_to_class_session`, hạn nộp theo giờ VN (`Asia/Ho_Chi_Minh`), bắt buộc xác nhận với giáo viên khi lớp/buổi/hạn nộp chưa rõ vì áp dụng toàn lớp, gửi thông báo + email ngay và không hoàn tác qua MCP; cùng nguyên tắc an toàn (không có tool xoá, không lộ PII học viên). |
| `BR-MCP-03` | Prompts client-agnostic & bất biến hợp đồng | Đổi `description` của 4 prompts từ `"Hướng dẫn Claude ..."` sang `"Hướng dẫn trợ lý AI ..."`. Giữ nguyên 100% tên, `argsSchema`, quy trình nội dung của 4 prompts, 23 tools và 2 resources. Giữ nguyên `GET /api/mcp-tokens` trả `mcpPath: "/mcp"`. Không thêm DB migration. |
| `BR-MCP-04` | Che token mặc định & sao chép token thật | Trong khung reveal mã mới tạo, token bị che mặc định (`tos_mcp_xxxxxx••••••••••••••••••••`) ở mọi vùng hiển thị (dòng mã trần, JSON Antigravity, lệnh CLI Antigravity, JSON Claude Desktop). Mọi nút sao chép (mã trần, JSON, lệnh CLI) phải sao chép **token thật** kể cả khi đang ẩn. Nút Hiện/Ẩn mã bật/tắt đồng bộ tất cả khối preview ở cả hai tab. Đóng khung reveal hoặc gặp `403` phải xoá `rawToken` khỏi DOM/state. |
| `BR-MCP-05` | Phân quyền & trải nghiệm TA 403 trung tính | Chỉ vai trò giáo viên thỏa `canPublishGrade` (và nằm trong `TEACHER_EMAILS` nếu cấu hình) mới được tạo/xem/thu hồi mã và gọi `/mcp` hoặc `/mcp/`. Tài khoản TA bị chặn `403`; UI hiển thị thông báo trung tính (không dùng `text-destructive`), ẩn form/badge/danh sách và dùng ngôn ngữ tổng quát cho kết nối trợ lý AI (MCP). |

---

## 3. Cây Ticket (Initiative → Epic → User Stories theo chuẩn EARS)

- **Initiative:** `INIT-TEACHER-AI-MCP` — Mở rộng hệ sinh thái trợ lý AI kết nối Teacher OS qua chuẩn Remote MCP
- **Epic:** `EPIC-MCP-ANTIGRAVITY` — Hỗ trợ kết nối và vận hành Teacher OS MCP trên Google Antigravity (song song Claude Desktop)

### `US-AGY-01` — Kết nối Teacher OS MCP từ Google Antigravity (App / IDE / CLI / Extensions)
> **Là** giáo viên dùng Google Antigravity, **tôi muốn** kết nối Teacher OS MCP trực tiếp bằng URL từ xa và mã truy cập cá nhân qua App UI, file `mcp_config.json` hoặc CLI `agy`, **để** soạn đề, quản lý từ vựng và giao bài buổi học mà không cần cài Node.js hay cầu nối `mcp-remote`.

- **Event-driven:** Khi giáo viên kết nối từ Antigravity App (`Plugins → Installed → MCP Servers → Add MCP Server (+) → + Custom`), Antigravity IDE (`View raw config` / `~/.gemini/config/mcp_config.json` hoặc `<workspace>/.agents/mcp_config.json`), IDE Extensions hoặc CLI (`agy mcp add --type http -H "Authorization: Bearer <token>" teacher-os <mcpUrl>`), hệ thống phải hoàn tất handshake Streamable HTTP với cả đường dẫn `/mcp` lẫn `/mcp/`.
- **State-driven:** Khi giáo viên đang sử dụng giao diện *Knowledge Work* trên Antigravity App, hướng dẫn trong UI và `docs/` phải chỉ rõ cách chuyển `Settings → General → Interface Layout` sang *Software Engineering* để mở mục MCP Servers (hoặc dùng `/mcp` trong CLI).
- **Unwanted Behavior:** Hệ thống không được trả `404` cho `/mcp/` và không được yêu cầu Node.js hoặc `npx mcp-remote` trong hướng dẫn cấu hình Antigravity.

### `US-AGY-02` — Duy trì 100% trải nghiệm Claude Desktop
> **Là** giáo viên đang dùng Claude Desktop, **tôi muốn** cấu hình `claude_desktop_config.json` và toàn bộ công cụ MCP tiếp tục hoạt động y nguyên sau bản cập nhật, **để** không phải tạo lại token hay cấu hình lại máy đang dạy.

- **Ubiquitous:** Hệ thống phải giữ nguyên helper `buildClaudeDesktopConfigJson`, toàn bộ token `mcp_token` hiện có, endpoint `/mcp`, `mcpPath: "/mcp"` và hành vi của 23 tools, 2 resources, 4 prompts.
- **Event-driven:** Khi giáo viên chuyển sang tab `Claude Desktop` trong khung reveal mã mới tạo trên `/teacher/profile`, UI phải hiển thị đúng cấu hình `npx -y mcp-remote <mcpUrl> --header "Authorization:Bearer <token>"` kèm hướng dẫn 3 bước cài đặt hiện hành.

### `US-AGY-03` — Trợ lý AI nắm rõ quy trình qua `instructions` và prompts trung lập
> **Là** giáo viên sử dụng trợ lý AI trong Antigravity (lazy-loading mặc định), **tôi muốn** trợ lý nắm được quy trình bắt buộc của 3 nhóm tool và quy tắc an toàn ngay từ bước khởi tạo kết nối, **để** AI gọi đúng trình tự và không tự ý giao bài khi thông tin còn mơ hồ.

- **Event-driven:** Khi client gọi `initialize`, server phải trả về `instructions` súc tích, không nhắc cứng tên `"Claude"`, mô tả đầy đủ quy trình 3 nhóm tool và các ranh giới an toàn.
- **Ubiquitous:** Mô tả (`description`) của 4 MCP prompts phải dùng `"Hướng dẫn trợ lý AI ..."` thay vì `"Hướng dẫn Claude ..."`, giữ nguyên tên, `argsSchema` và nội dung tin nhắn.

### `US-AGY-04` — Quản trị token, sao chép cấu hình an toàn & chặn TA 403 trên `/teacher/profile`
> **Là** giáo viên (hoặc trợ giảng TA bị giới hạn quyền), **tôi muốn** màn hình `/teacher/profile` hỗ trợ chuyển đổi linh hoạt giữa Google Antigravity và Claude Desktop với token được che mặc định và thông báo quyền rõ ràng, **để** thao tác nhanh, không lộ mã khi chia sẻ màn hình và TA hiểu đúng giới hạn tài khoản.

- **State-driven:** Khi khung reveal mã mới tạo mở ra, tab `Google Antigravity` phải được chọn mặc định, token ở trạng thái bị che trên mọi khối preview và người dùng có thể bật/tắt `Hiện mã`/`Ẩn mã` đồng bộ cho cả hai tab.
- **Event-driven:** Khi giáo viên bấm bất kỳ nút sao chép nào (mã trần, Server URL, JSON Antigravity, lệnh CLI Antigravity, JSON Claude Desktop), clipboard phải nhận đúng giá trị thật (gồm token thật với các khối chứa token) kèm toast và cập nhật `aria-live="polite"` nêu đúng loại dữ liệu vừa sao chép.
- **If-then:** Nếu API `/api/mcp-tokens` (GET, POST hoặc DELETE) trả `403`, UI phải hiển thị thông báo trung tính bằng ngôn ngữ MCP tổng quát, ẩn form/badge/danh sách và xoá secret đang hiển thị (nếu có).
- **Ubiquitous:** Thu hồi mã phải qua xác nhận 2 bước; nút tạo mã phải bị khoá khi đạt `10/10` mã đang hoạt động.

### `US-AGY-05` — Tài liệu giáo viên & vận hành (`docs/`)
> **Là** giáo viên hoặc người vận hành hệ thống, **tôi muốn** tài liệu hướng dẫn, kiến trúc và runbook cập nhật đồng bộ cho cả Google Antigravity lẫn Claude Desktop, **để** tự cấu hình, xử lý sự cố và deploy/rollback an toàn với 0 DB migration.

- **Ubiquitous:** Bộ 4 tài liệu (`docs/claude-desktop-mcp.md`, `docs/index.md`, `docs/system-architecture.md`, `docs/production-release-runbook.md`) phải phản ánh đúng kiến trúc `/mcp` & `/mcp/`, `instructions`, prompts trung lập, quy trình kết nối Antigravity/Claude Desktop và hướng dẫn vận hành không có migration mới.

---

## 4. Acceptance Criteria (AC) kiểm chứng được

### 4.1. Backend (`/mcp`, `/mcp/`, `instructions`, 4 prompts & bảo mật)

| Mã AC | Tiêu chí chấp nhận | Cách kiểm chứng (Test / Review) |
| --- | --- | --- |
| `AC-BE-01` | Endpoint `/mcp` và `/mcp/` hoạt động tương đương khi kết nối qua Streamable HTTP MCP client (`initialize`, `tools/list`, `resources/list`, `prompts/list`, gọi tối thiểu 1 tool đọc và 1 tool ghi thành công). | Vitest integration test trong `apps/server/src/routes/mcp.test.ts` mở client tới cả `http://localhost:8000/mcp` và `http://localhost:8000/mcp/`. |
| `AC-BE-02` | Các subpath khác (`/mcp/foo`, `/mcp//`) trả `404 Not Found`. | Vitest assertion gửi request tới `/mcp/foo`, `/mcp//` và kiểm tra status `404`. |
| `AC-BE-03` | Bảo mật & middleware parity cho cả `/mcp` lẫn `/mcp/`: bỏ qua global cookie `corsMiddleware` (không gắn `Access-Control-Allow-Credentials: true` từ CORS chung) và bỏ qua `bootstrapMiddleware`; `Origin` ngoài allowlist → `403`; thiếu/sai/hết hạn/thu hồi token → `401` kèm `WWW-Authenticate: Bearer realm="teacher-os-mcp"`; vai trò TA / student / admin / ngoài `TEACHER_EMAILS` / email chưa xác thực (khi `assumeEmailVerified !== true`) → `403`; body > `512 KiB` → `413`; mọi response (lỗi & thành công) mang `Cache-Control: no-store` (hoặc `no-store, no-transform` nếu upstream có `no-transform`). | Vitest integration test lặp kiểm tra bảo mật cho cả `"/mcp"` và `"/mcp/"`, đối chiếu code `apps/server/src/app.ts` và `apps/server/src/routes/mcp.ts`. |
| `AC-BE-04` | Phản hồi `initialize` chứa `instructions` khác rỗng, độ dài `<= 2.500` ký tự, không chứa chuỗi `"Claude"`, bao quát quy trình bắt buộc của cả 3 nhóm tool (*Assignments/Full Tests*, *Vocab Bank*, *Class Session Assignment*) và ranh giới an toàn (không xoá, không PII, xác nhận trước khi giao bài toàn lớp). | Vitest đọc `client.getInstructions()` sau `connect` ở cả `/mcp` và `/mcp/`, kiểm tra độ dài, từ khóa bắt buộc và không có `"Claude"`. |
| `AC-BE-05` | 4 prompts (`create_ielts_prompt`, `create_ielts_full_test`, `import_vocab_decks`, `assign_homework_to_session`) có `description` bắt đầu bằng `"Hướng dẫn trợ lý AI"`, không còn chuỗi `"Claude"`, giữ nguyên tên, `title`, `argsSchema` và nội dung `messages`. | Vitest gọi `listPrompts()` và `getPrompt(...)` cho cả 4 prompts; review diff trên `server.ts`, `vocab-tools.ts`, `class-assignment-tools.ts`. |
| `AC-BE-06` | Bất biến bề mặt MCP: trả đúng **23 tools**, **2 resources** và **4 prompts** với đầy đủ tên, schema, annotations và hành vi nghiệp vụ như trước; không thêm tool xoá, không lộ PII học viên, giữ nguyên lazy `deps.mailer` getter. | Đối chiếu danh sách tại Mục 1.1 bằng `tools/list`, `resources/list`, `prompts/list` và chạy toàn bộ `mcp.test.ts`, `mcp-vocab.test.ts`, `mcp-class-assignments.test.ts`. |
| `AC-BE-07` | Bất biến hợp đồng REST & schema DB: `GET /api/mcp-tokens` vẫn trả `mcpPath: "/mcp"` và `maxActiveTokens: 10`; **0 file migration D1 mới** trong `packages/db/src/migrations/`. | Chạy `mcp-tokens.test.ts` và kiểm tra `git diff --stat origin/develop -- packages/db/`. |

### 4.2. Frontend UI `/teacher/profile`

| Mã AC | Tiêu chí chấp nhận | Cách kiểm chứng (Test / Review) |
| --- | --- | --- |
| `AC-UI-01` | Copy tổng quát tại `ProfileRoute` (`PageHead` lead) và `McpTokenCard` (tiêu đề thẻ, `SectionLabel`, mô tả, trạng thái danh sách rỗng) đề cập rõ kết nối trợ lý AI (MCP) cho cả Google Antigravity và Claude Desktop, bao quát đủ 4 việc chính (đề 6 kỹ năng, Full Test, Ngân hàng từ vựng, giao bài buổi học). | Unit test / review `apps/web/src/routes/_auth/profile.tsx` và `apps/web/src/components/profile/mcp-token-card.tsx`. |
| `AC-UI-02` | Pure builders trong `apps/web/src/lib/repos/mcp-tokens.ts`: giữ nguyên `buildClaudeDesktopConfigJson(apiBaseUrl, token)`; bổ sung `buildMcpServerUrl(apiBaseUrl)` → `${normalizedBase}/mcp`; `buildAntigravityConfigJson(apiBaseUrl, token)` trả JSON hợp lệ chứa `mcpServers["teacher-os"] = { serverUrl: mcpUrl, headers: { Authorization: "Bearer <token>" } }` (không có `command`/`args`/`mcp-remote`/`httpUrl`/`sseUrl`); `buildAntigravityCliCommand(apiBaseUrl, token)` trả `agy mcp add --type http -H "Authorization: Bearer <token>" teacher-os <mcpUrl>`. Mọi builder đều cắt dấu `/` thừa cuối `apiBaseUrl`. | Unit test trong `apps/web/src/lib/repos/mcp-tokens.test.ts` với URL có và không có nhiều dấu `/` cuối. |
| `AC-UI-03` | Khung reveal (`mcp-token-reveal-panel`) có bộ chuyển đổi 2 tab `Google Antigravity` (mặc định đang chọn) và `Claude Desktop` với ngữ nghĩa A11y (`role="tablist"`, `role="tab"`, `aria-selected`, `role="tabpanel"`). Chuyển tab không làm mất `createdSecret` và giữ nguyên trạng thái `revealed`. | Unit test `apps/web/src/components/profile/mcp-token-card.test.tsx` kiểm tra `aria-selected`, chuyển tab qua lại và giữ trạng thái reveal. |
| `AC-UI-04` | Tab `Google Antigravity` hiển thị 3 khối sao chép 1 chạm: (1) **Server URL** (`${base}/mcp`) + nút sao chép URL; (2) **Cấu hình `mcp_config.json`** + nút sao chép JSON; (3) **Lệnh Antigravity CLI (`agy`)** + nút sao chép CLI; kèm hướng dẫn ngắn gọn cho App UI (`Plugins → Installed → MCP Servers → Add MCP Server (+) → + Custom`, lưu ý chuyển *Knowledge Work* sang *Software Engineering* tại `Settings → General → Interface Layout`), IDE (`… → MCP Servers → Manage MCP Servers → View raw config`, file `~/.gemini/config/mcp_config.json` & `<workspace>/.agents/mcp_config.json`), và CLI (`agy mcp add` & `/mcp`), nêu rõ không cần Node.js. | Unit test kiểm tra sự hiện diện các khối, nội dung hướng dẫn, và review UI thực tế. |
| `AC-UI-05` | Tab `Claude Desktop` giữ nguyên khối preview `claude_desktop_config.json`, nút sao chép JSON, và hướng dẫn 3 bước cài đặt (Node.js ≥ 20, đường dẫn macOS/Windows, khởi động lại Claude Desktop). | Unit test chuyển sang tab `Claude Desktop`, kiểm tra JSON `mcp-remote` và hướng dẫn 3 bước. |
| `AC-UI-06` | Che token mặc định & sao chép token thật: ngay sau khi tạo mã (`revealed = false`), raw token **không** xuất hiện trong DOM ở mã trần, preview JSON Antigravity, preview lệnh CLI Antigravity hay preview JSON Claude Desktop. Bấm nút sao chép ở bất kỳ khối nào có chứa token đều ghi chuỗi chứa **raw token thật** vào clipboard; nút sao chép URL ghi đúng `${base}/mcp`. Bấm `Hiện mã`/`Ẩn mã` cập nhật đồng bộ toàn bộ preview trên cả 2 tab. Bấm `Đã lưu, đóng khung này` xoá hoàn toàn `createdSecret` khỏi DOM. | Unit test mock `navigator.clipboard.writeText` và kiểm tra cả hai trạng thái `revealed = false/true` trên cả hai tab. |
| `AC-UI-07` | Toast & `aria-live="polite"`: tạo mã, thu hồi mã, sao chép từng loại (nhãn phân biệt rõ `Server URL`, `cấu hình Google Antigravity`, `lệnh Antigravity CLI`, `cấu hình Claude Desktop`, `mã MCP`) và lỗi `403` giữa phiên đều hiển thị toast & cập nhật `liveStatus` rõ ràng bằng copy MCP tổng quát (không hard-code `"Claude Desktop"` cho thông báo dùng chung). | Unit test assert nội dung `toast.success`/`toast.error` và vùng `aria-live="polite"`. |
| `AC-UI-08` | TA `403`, quản trị mã & Responsive/Theme: khi `403` từ GET/POST/DELETE, hiển thị `mcp-token-forbidden-notice` trung tính (không `text-destructive`), ẩn form/badge/danh sách với câu chữ MCP tổng quát; thu hồi mã xác nhận 2 bước; giới hạn `10/10` mã khoá nút tạo; không tràn ngang tại `320px`, `375px`, `768px`, `1440px` (tên thiết bị 80 ký tự liền mạch dùng `min-w-0 max-w-full truncate`, khối JSON/CLI/URL dùng `max-w-full overflow-x-auto`) và đảm bảo tương phản Light/Dark mode. | Unit test `mcp-token-card.test.tsx` + kiểm tra trực quan Playwright/browser của QA ở 4 viewport và 2 theme. |

### 4.3. Tài liệu giáo viên & vận hành (`docs/`)

| Mã AC | Tiêu chí chấp nhận | Cách kiểm chứng (Test / Review) |
| --- | --- | --- |
| `AC-DOC-01` | `docs/claude-desktop-mcp.md` (giữ nguyên tên file) cập nhật tiêu đề và hướng dẫn đầy đủ cho cả **Google Antigravity** (App UI + lưu ý layout *Knowledge Work* → *Software Engineering*, IDE `View raw config`, CLI `agy mcp add` & `/mcp`, đường dẫn `~/.gemini/config/mcp_config.json` & `<workspace>/.agents/mcp_config.json`, lưu ý Workspace Trust & không commit token vào Git, xử lý sự cố đặc thù Antigravity: không thấy mục MCP Servers / `401` / `403` / restart server) và **Claude Desktop** (giữ nguyên đầy đủ hướng dẫn cũ), kèm phần ví dụ prompt, phạm vi quyền và giới hạn an toàn. | Review nội dung tài liệu, đối chiếu chính xác với UI và tài liệu chính thức Google Antigravity. |
| `AC-DOC-02` | `docs/index.md` cập nhật mô tả dòng liên kết tới `./claude-desktop-mcp.md` nêu rõ hỗ trợ cả Claude Desktop và Google Antigravity. | Review `docs/index.md`. |
| `AC-DOC-03` | `docs/system-architecture.md` cập nhật mục Remote Streamable HTTP MCP phản ánh `/mcp` & `/mcp/`, `instructions` hỗ trợ lazy-loading, 4 prompts client-agnostic và chọn client trên `/teacher/profile`. | Review `docs/system-architecture.md`. |
| `AC-DOC-04` | `docs/production-release-runbook.md` ghi rõ đợt mở rộng Google Antigravity có **0 DB migration** (dùng chung `mcp_token` từ `0099`), không đổi `/readyz`, rollback Worker độc lập an toàn, và bổ sung checklist smoke check sau deploy cho cả `/mcp` lẫn `/mcp/`. | Review `docs/production-release-runbook.md`. |

---

## 5. Ngoài phạm vi (Non-goals)

Các hạng mục dưới đây **cố ý KHÔNG thực hiện** trong đợt này:

- Xây dựng OAuth 2.0 Authorization Server (`/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, Dynamic Client Registration RFC 7591, CIMD `https://antigravity.google/oauth/client-metadata.json`, hay hỗ trợ OAuth cho Antigravity Remote Agents).
- Tách quyền / scope riêng cho từng token (`assignments:write`, `vocab:write`, `classes:assign` vẫn cấp chung cho Teacher PAT).
- Thay đổi DB schema hoặc thêm migration D1 mới.
- Thêm tool xoá/gỡ bất kỳ dữ liệu nào (prompt, full test, vocab group/deck/word, bài đã giao) hoặc mở rộng API trả PII học viên.
- Xây dựng MCP Apps interactive HTML UI (`ui://`), đóng gói Antigravity Marketplace Plugin hoặc viết wrapper Python SDK.
- Đổi tên hoặc phá vỡ tương thích ngược của 23 tools, 2 resources, 4 prompts hiện hữu.
- Mở quyền MCP cho trợ giảng (`ta`), học viên (`student`) hoặc admin app-level (`admin`).
- Hỗ trợ giao thức cũ HTTP+SSE (`httpUrl` / `sseUrl`).

---

## 6. Rủi ro & Lưu ý Bảo mật

| # | Rủi ro | Mức độ | Biện pháp giảm thiểu |
| --- | --- | --- | --- |
| 1 | Lộ Teacher PAT khi giáo viên lưu vào `<workspace>/.agents/mcp_config.json` rồi lỡ commit lên Git, hoặc lưu lại trong shell history khi chạy `agy mcp add -H`. | Cao | Khuyến nghị dùng cấu hình toàn cục `~/.gemini/config/mcp_config.json` hoặc Antigravity App UI `+ Custom`; cảnh báo rõ không commit token vào Git trong tài liệu; giữ tuỳ chọn hạn dùng `30/90` ngày và khả năng thu hồi tức thì trên `/teacher/profile`. |
| 2 | Sơ hở CORS / DNS rebinding khi mở thêm route `/mcp/`. | Cao | Bắt buộc bỏ qua global cookie `corsMiddleware` cho cả `"/mcp"` và `"/mcp/"` trong `apps/server/src/app.ts`; dùng chung router `mcpRoutes` với kiểm `Origin` (`403`), Bearer PAT và `Cache-Control: no-store`. |
| 3 | Lộ token trần trên màn hình khi giáo viên chia sẻ màn hình / giảng dạy hoặc khi chuyển tab UI. | Trung bình | Mặc định che token ở mọi khối hiển thị trên cả 2 tab; mọi nút copy vẫn sao chép token thật; xoá ngay `rawToken` khỏi DOM/state khi đóng khung reveal hoặc gặp `403`. |
| 4 | AI trên Antigravity gọi nhầm thao tác tác động rộng (nhất là `assign_prompt_to_class_session` gửi thông báo + email toàn lớp ngay và không hoàn tác qua MCP). | Cao | Nhúng quy tắc xác nhận bắt buộc vào `initialize.instructions` và `assign_homework_to_session`; giữ mặc định cơ chế duyệt `Ask` (`mcp(teacher-os/*)`) của Antigravity trong tài liệu hướng dẫn. |
| 5 | `instructions` quá dài gây phình context window ở mỗi phiên Antigravity. | Thấp | Giới hạn ngắn gọn `<= 2.500` ký tự, chỉ chứa quy trình cốt lõi và nguyên tắc an toàn. |
| 6 | Lỗi hồi quy ở bộ test MCP hiện hữu khi cập nhật copy UI tổng quát. | Thấp | Chỉ cập nhật có kiểm soát assertion copy trong `mcp-token-card.test.tsx`; không nới lỏng bất kỳ assertion bảo mật, phân quyền hay hợp đồng REST/MCP nào. |

---

## 7. Checklist Tiêu chí Bàn giao (Definition of Done) cho Đợt 2 / 3 / 4

- **Đợt 2 — Architect (Khoa) & UX (Linh):**
  - [ ] Chốt thiết kế routing `/mcp` + `/mcp/` (không bỏ sót bypass `corsMiddleware`), nội dung chuỗi `instructions` (`<= 2.500` ký tự) và chữ ký pure builders trong `apps/web/src/lib/repos/mcp-tokens.ts`.
  - [ ] Chốt thiết kế UI/UX, tab switcher A11y, hành vi Ẩn/Hiện đồng bộ và layout responsive `320px/375px/768px/1440px` (Light/Dark) cho `McpTokenCard` khớp `AC-UI-01..08`.
- **Đợt 3 — Dev (Hải):**
  - [ ] Hoàn thành chỉnh sửa tối thiểu đúng phạm vi: backend (`app.ts`, `routes/mcp.ts`, `lib/mcp/server.ts`, `vocab-tools.ts`, `class-assignment-tools.ts`), frontend (`lib/repos/mcp-tokens.ts`, `components/profile/mcp-token-card.tsx`, `routes/_auth/profile.tsx`), tests tương ứng và 4 file `docs/`.
  - [ ] Xác nhận **0 file migration D1 mới** trong `packages/db/src/migrations/`.
  - [ ] Pass toàn bộ lint/format (`biome`), `typecheck` và bộ unit/integration test MCP cũ & mới trên `apps/server` và `apps/web`.
- **Đợt 4 — QA (Trang) & PR/Release (Đức):**
  - [ ] Nghiệm thu đầy đủ `AC-BE-01..07`, `AC-UI-01..08`, `AC-DOC-01..04`.
  - [ ] Kiểm tra UI thực tế ở `320px`, `375px`, `768px`, `1440px`, cả Light & Dark mode, trên vai trò `teacher` (tạo/ẩn/hiện/chuyển tab/copy/thu hồi) và `ta` (chặn `403` trung tính).
  - [ ] Smoke test Streamable HTTP client vào cả `/mcp` và `/mcp/` (xác nhận `instructions`, đúng 23 tools / 2 resources / 4 prompts, headers `Cache-Control: no-store`, `401`/`403`/`404`).
  - [ ] PR sạch, CI xanh, sẵn sàng promote theo `docs/production-release-runbook.md`.
