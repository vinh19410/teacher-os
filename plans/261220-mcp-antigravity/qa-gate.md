# QA Gate Report — Mở rộng Teacher OS MCP hỗ trợ Google Antigravity

- **Phán quyết (Gate Decision):** **`PASS`** (`0 P0 · 0 P1 · 0 P2 · 3 P3`)
- **Worktree:** `/data/projects/teacher-os-feat-mcp-antigravity`
- **Nhánh:** `feat/mcp-antigravity`
- **Commit kiểm định:** `3fa00b0b` (`3fa00b0b8450affe35a2980ca8204cf60f68ea55`)
- **Nền so sánh:** `origin/develop @ 34d37100`
- **Ngày kiểm định:** `2026-12-20`
- **Người kiểm định:** Trang (Test Architect)
- **Tài liệu đối chiếu:**
  - [po-spec.md](./po-spec.md)
  - [tech-spec.md](./tech-spec.md)
  - [ux-spec.md](./ux-spec.md)
  - 8 quyết định chốt đồng bộ `QĐ-1..QĐ-8` (ưu tiên cao nhất khi có khác biệt giữa 3 spec)
- **Phạm vi chỉnh sửa của QA:** Chỉ tạo duy nhất `plans/261220-mcp-antigravity/qa-gate.md`; **không** sửa mã nguồn, test hay `docs/`.

> [!NOTE]
> Báo cáo không chứa token thật, email thật, số điện thoại, UUID thật hay PII học viên. Mọi định danh như `tos_mcp_abc123FIRST_RAW_TOKEN` và `tos_mcp_abc123SECOND_RAW_TOKEN` là chuỗi fixture giả lập trong unit test.

---

## 1. Kết quả kiểm chứng độc lập trên commit `3fa00b0b`

Môi trường kiểm chứng: Node.js `v24.24.0`, pnpm `10.33.1`.

| # | Lệnh kiểm chứng | Exit code | Kết quả / Bằng chứng | Ghi chú |
| :---: | --- | :---: | --- | --- |
| 1 | `pnpm --filter server test src/routes/mcp.test.ts src/routes/mcp-tokens.test.ts src/routes/mcp-vocab.test.ts src/routes/mcp-class-assignments.test.ts` | `0` | **`4/4` test files, `22/22` tests pass** (`14.37s`) | Độc lập chạy lại trên `3fa00b0b`; bao gồm test `/mcp/` trailing slash, `TEACHER_MCP_INSTRUCTIONS`, 4 prompts, auth `401`/`403`, Origin/CORS, `413`, `405`, `202`, `404`, lazy `mailer`, D1 transaction rollback. |
| 2 | `pnpm --filter web test src/lib/repos/mcp-tokens.test.ts src/components/profile/mcp-token-card.test.tsx src/components/ui/tabs.test.tsx src/components/ui/tabs-scroll.test.tsx src/routes/_auth/profile.test.tsx` | `0` | **`5/5` test files, `39/39` tests pass** (`3.41s`) | Chi tiết: `mcp-tokens.test.ts` (`7/7`), `tabs.test.tsx` (`4/4`), `tabs-scroll.test.tsx` (`4/4`), `profile.test.tsx` (`15/15`), `mcp-token-card.test.tsx` (`9/9`). |
| 3 | *(Bổ sung)* `pnpm --filter @teacher-os/api test src/mcp-token-contracts.test.ts` | `0` | **`1/1` test file, `4/4` tests pass** (`420ms`) | Xác nhận hợp đồng wire schema (`mcpPath: z.literal("/mcp")`) không bị phá vỡ. |
| 4 | `pnpm check` (`biome check .`) | `0` | **`3,114` files checked (`6s`), `0` errors** (`194` warnings, `14` infos đều là cảnh báo có sẵn ngoài diff) | Chạy riêng `pnpm exec biome check` trên 13 file source/test thay đổi của nhánh: Exit `0`, **`0` errors / `0` warnings / `0` infos** (`83ms`). |
| 5 | `pnpm run check-types` | `0` | **`14/14` Turbo tasks pass** (`14` cached, `240ms`) | Chạy lại **uncached** `pnpm --filter server run check-types && pnpm --filter web run check-types`: Exit `0` (`tsc -b` và `tsc --noEmit`). |
| 6 | `pnpm build` | `0` | **`7/7` Turbo tasks pass** (`7` cached, `89ms`) | Chạy lại **uncached** `pnpm --filter server build` (`dist/index.mjs` `3.20 MB`, `1.08s`) và `pnpm --filter web build` (`3,888` modules, `8.11s`): Exit `0`. Xác minh bundle `apps/web/dist/assets/index-BrGkPIp0.css` có `.\@container{container-type:inline-size}` và `@container (width>=340px){...grid-template-columns:1fr 140px}`. |
| 7 | `git diff --stat origin/develop -- packages/db/ packages/api/ packages/infra/` | `0` | **Rỗng (`0` file thay đổi)** | Xác nhận **0 DB migration**, 0 thay đổi wire contract hay infra/bindings. |
| 8 | `pnpm design:compare` | *Không chạy* | Chưa chạy được trong phiên kiểm định này | `.cache/design-v2` chưa tồn tại nên script sẽ `gh repo clone` repo private `vinh19410/teacheros-design-v2`, boot stack E2E + Chromium và ghi đè ảnh/verdict tracked tại `plans/261020-1446-378-redesign-design-v2/screenshots/` (vượt phạm vi chỉ ghi `qa-gate.md`). Ngoài ra, màn `t-profile` trong `screens.json` chỉ chụp trạng thái mặc định. Đã thay bằng kiểm toán tĩnh toàn diện UI/CSS/tokens/responsive/a11y theo `DESIGN.md` & `REVIEW.md` + kiểm tra CSS biên dịch. |
| 9 | Full E2E suite | *Không chạy* | Chủ đích bỏ qua | Theo quy ước `AGENTS.md`: không chạy full E2E suite ở local. |

**Tổng hợp diff nhánh (`origin/develop...3fa00b0b`):** `22 files changed, 2929 insertions(+), 94 deletions(-)` (gồm `apps/server`, `apps/web`, `docs/`, và 3 file spec trong `plans/261220-mcp-antigravity/`).

---

## 2. Đối chiếu 8 Quyết định chốt đồng bộ (`QĐ-1..QĐ-8`)

| Mã QĐ | Nội dung chốt | Trạng thái | Bằng chứng file / dòng / test thực tế |
| :---: | --- | :---: | --- |
| `QĐ-1` | Tab mặc định là `Claude Desktop` (`"claude-desktop"`); nhớ tab đang chọn trong cùng phiên nhưng luôn reset `revealed = false` khi tạo mã mới hoặc đóng khung. | `PASS` | `apps/web/src/components/profile/mcp-token-card.tsx:74-75` (`useState<McpClientId>("claude-desktop")`), `:113-114` (tạo mới reset `revealed=false`, giữ `activeClient`), `:146-149` (thu hồi đúng token reset secret & `revealed`), `:345-363`, `:600-603` (đóng khung reset secret & `revealed`); test tại `mcp-token-card.test.tsx:314-441`. |
| `QĐ-2` | Helper trong `apps/web/src/lib/repos/mcp-tokens.ts`: `buildMcpEndpointUrl(apiBaseUrl, mcpPath = "/mcp")`, giữ nguyên byte-for-byte `buildClaudeDesktopConfigJson`, thêm `buildAntigravityConfigJson` (`serverUrl` + `headers.Authorization`, không `httpUrl`/`sseUrl`) và `buildAntigravityCliCommand` (`escapeDoubleQuotedShellArg`, strip `\r\n`, escape `\`, `"`, `$`, `` ` ``). | `PASS` | `apps/web/src/lib/repos/mcp-tokens.ts:88-167`; unit tests `apps/web/src/lib/repos/mcp-tokens.test.ts:91-200` (`7/7` pass). |
| `QĐ-3` | Đúng **14 `data-testid` cũ + 15 `data-testid` mới** theo `ux-spec.md` §7.1–§7.2; không thêm nút copy Bearer header thừa. | `PASS` | **14 cũ:** `mcp-token-card.tsx:239, 270, 277, 291, 306, 317, 326, 336, 389, 396, 602, 742, 779, 790`. **15 mới:** `mcp-token-card.tsx:354, 359` (qua `testId` của `Tabs`), `372, 433, 438, 465, 472, 495, 502, 522, 529, 615, 631, 643, 650`. Không tồn tại `mcp-token-copy-bearer-header` (assert tại `mcp-token-card.test.tsx:354`). |
| `QĐ-4` | Khối hướng dẫn / Server URL thu gọn `mcp-guide-toggle`/`mcp-guide-panel` (mặc định đóng, chỉ hiện khi `!isForbidden && !isLoading && !error && !createdSecret && data !== undefined`) + `@container` trên `<Card>` và `grid @[340px]:grid-cols-[1fr_140px]` + cảnh báo không commit `.agents/mcp_config.json` chứa token vào Git. | `PASS` | `mcp-token-card.tsx:76` (`guideOpen = false`), `:206` (`<Card variant="white" className="@container ...">`), `:263` (`grid @[340px]:grid-cols-[1fr_140px] gap-3`), `:577-582` & `:682-686` (cảnh báo `.agents/mcp_config.json`), `:608-724` (disclosure panel). Compiled CSS `index-BrGkPIp0.css` có `@container (width>=340px)`. Test tại `mcp-token-card.test.tsx:443-537`. |
| `QĐ-5` | `Tabs` tại `apps/web/src/components/ui/tabs.tsx` mở rộng prop optional (`ariaLabel`, `idPrefix`, `TabItem.testId`, `TabItem.panelId`) + phím `ArrowLeft`/`ArrowRight`/`Home`/`End`, 0 breaking change. | `PASS` | `apps/web/src/components/ui/tabs.tsx:8-102`; `tabs.test.tsx` (`4/4` pass) và `tabs-scroll.test.tsx` (`4/4` pass, 0 chỉnh sửa). |
| `QĐ-6` | Backend `/mcp` và `/mcp/` dùng `isMcpEndpointPath` bypass `corsMiddleware` và mount chung `mcpRouter` (`apps/server/src/app.ts`), `TEACHER_MCP_INSTRUCTIONS` (`<= 1,500` ký tự, không nhắc tên client) truyền vào `McpServer`, đổi `description` 4 prompts sang `"Hướng dẫn trợ lý AI ..."`, giữ nguyên 23 tools / 2 resources / 4 prompts / lazy `mailer` getter. | `PASS` | `apps/server/src/app.ts:369-371, 866, 1040-1042`; `apps/server/src/lib/mcp/server.ts:388-414` (`TEACHER_MCP_INSTRUCTIONS.length === 1398 <= 1500`, `hasClaude === false`), `:442`, `:480`; `vocab-tools.ts:209`; `class-assignment-tools.ts:113`; `routes/mcp.ts:75-77` (lazy `mailer` getter); `mcp.test.ts:1349-1802`. |
| `QĐ-7` | Tạo mới `docs/antigravity-mcp.md`, giữ nguyên đường dẫn `docs/claude-desktop-mcp.md` (thêm callout liên kết chéo), cập nhật `docs/index.md`, `docs/system-architecture.md`, `docs/production-release-runbook.md` (ghi rõ 0 DB migration + smoke `curl` `/mcp` & `/mcp/`), và `docs/codebase-summary.md`. | `PASS` | `docs/antigravity-mcp.md` (148 dòng, mới), `docs/claude-desktop-mcp.md` (+callout +cập nhật tên thẻ/tab), `docs/index.md:11-12`, `docs/system-architecture.md:40`, `docs/production-release-runbook.md:1052-1077`, `docs/codebase-summary.md:77`. |
| `QĐ-8` | **0 DB migration** — `packages/db/`, `packages/api/`, `packages/infra/` tuyệt đối không thay đổi. | `PASS` | `git diff --stat origin/develop -- packages/db/ packages/api/ packages/infra/` trả về rỗng. |

---

## 3. Bảng Traceability đầy đủ 19 Acceptance Criteria

### 3.1. Backend (`AC-BE-01..07`)

| Mã AC | Tiêu chí tóm tắt | Trạng thái | Bằng chứng file / dòng / test |
| :---: | --- | :---: | --- |
| `AC-BE-01` | `/mcp` và `/mcp/` hoạt động tương đương qua Streamable HTTP MCP client (`initialize`, `tools/list`, `resources/list`, `prompts/list`, đọc + ghi). | `PASS` | `app.ts:1040-1042` mount chung `mcpRouter`; `mcp.test.ts:1363-1450` gọi `connectMcpAt("/mcp")` và `connectMcpAt("/mcp/")`, kiểm tra `get_assignment_catalog` (đọc) và `create_vocab_group` (ghi). |
| `AC-BE-02` | Subpath khác (`/mcp/foo`, `/mcp//`, `/mcpfoo`, `/mcp-tokens`) trả `404 Not Found`. | `PASS` | `app.ts:369-371` khớp tuyệt đối `pathname === "/mcp" || pathname === "/mcp/"`; `mcp.test.ts:1764-1774` (`T-BE-08`). |
| `AC-BE-03` | Bảo mật & middleware parity trên `/mcp` và `/mcp/`: bypass global cookie `corsMiddleware` (không `Access-Control-Allow-Credentials: true`), `Origin` ngoài allowlist `403`, thiếu/sai/hết hạn/thu hồi `401` + `WWW-Authenticate`, TA/student/admin/outsider/unverified `403`, body > `512 KiB` `413`, mọi phản hồi có `Cache-Control: no-store`. | `PASS` | `app.ts:866`, `routes/mcp.ts:12-32, 92-139`, `token-service.ts:207-299`; `mcp.test.ts:1456-1761` (`T-BE-04`, `T-BE-05`, `T-BE-06`, `T-BE-07`). |
| `AC-BE-04` | `initialize` chứa `instructions` khác rỗng, không chứa `"Claude"`, bao quát 3 nhóm workflow và ranh giới an toàn. *(Đồng bộ `QĐ-6`: trần cứng `<= 1,500` ký tự thay vì `<= 2,500` của `po-spec.md`.)* | `PASS` | `server.ts:388-414` (`1,398` ký tự, `hasClaude === false`, đủ 3 workflow, 2 URI resource, draft-first, `wordBank`, `Asia/Ho_Chi_Minh`, `512 KiB`, 0 xoá, xác nhận trước khi giao bài, 0 PII); `mcp.test.ts:1351-1371` (`T-BE-01`, `T-BE-09`). |
| `AC-BE-05` | 4 prompts có `description` bắt đầu bằng `"Hướng dẫn trợ lý AI"`, không chứa `"Claude"`, giữ nguyên tên, `title`, `argsSchema`, `messages`. | `PASS` | `server.ts:442, 480`, `vocab-tools.ts:209`, `class-assignment-tools.ts:113`; grep `apps/server/src/lib/mcp/` cho `0` kết quả `"claude"`; `mcp.test.ts:1410-1450` (`T-BE-03`). |
| `AC-BE-06` | Bất biến đúng **23 tools**, **2 resources**, **4 prompts**, 0 tool xoá, 0 PII học viên, giữ nguyên lazy `deps.mailer` getter. | `PASS` | `routes/mcp.ts:75-77`; `mcp.test.ts:1372-1390` (`23` tools, `0` delete/remove), `:1776-1802` (`T-BE-10`, `mailerReads === 0`); toàn bộ `4/4` server MCP test files (`22/22` tests) pass. |
| `AC-BE-07` | `GET /api/mcp-tokens` vẫn trả `mcpPath: "/mcp"`, `maxActiveTokens: 10`; **0 migration D1 mới**. | `PASS` | `routes/mcp-tokens.ts:65-67`, `packages/api/src/mcp-token-contracts.ts:36`; `@teacher-os/api` test `4/4` pass; `git diff --stat origin/develop -- packages/db/ packages/api/ packages/infra/` rỗng. |

### 3.2. Frontend UI `/teacher/profile` (`AC-UI-01..08`)

| Mã AC | Tiêu chí tóm tắt | Trạng thái | Bằng chứng file / dòng / test |
| :---: | --- | :---: | --- |
| `AC-UI-01` | Copy tổng quát tại `ProfileRoute` (`PageHead` lead) và `McpTokenCard` (tiêu đề, `SectionLabel`, mô tả, empty state) nêu rõ Claude Desktop & Google Antigravity, bao quát đủ 4 nhóm việc. | `PASS` | `apps/web/src/routes/_auth/profile.tsx:69`; `mcp-token-card.tsx:209-221, 730-733`. |
| `AC-UI-02` | Pure builders trong `apps/web/src/lib/repos/mcp-tokens.ts`. *(Đồng bộ `QĐ-2`: tên `buildMcpEndpointUrl(apiBaseUrl, mcpPath = "/mcp")` thay vì `buildMcpServerUrl` trong `po-spec.md`; thêm `escapeDoubleQuotedShellArg` cho CLI command; giữ byte-for-byte `buildClaudeDesktopConfigJson`.)* | `PASS` | `apps/web/src/lib/repos/mcp-tokens.ts:88-167`; `mcp-tokens.test.ts:91-200` (`7/7` pass). |
| `AC-UI-03` | Khung reveal có 2 tab với semantics A11y (`tablist`, `tab`, `aria-selected`, `tabpanel`, `aria-controls`, `aria-labelledby`), phím mũi tên/`Home`/`End`; chuyển tab giữ `createdSecret` và `revealed`. *(Đồng bộ `QĐ-1`: tab mặc định là `Claude Desktop`, không phải `Google Antigravity` như bản nháp `po-spec.md`.)* | `PASS` | `apps/web/src/components/ui/tabs.tsx:8-102`; `mcp-token-card.tsx:74-75, 345-363, 368-373, 429-434`; `mcp-token-card.test.tsx:314-441`; `tabs.test.tsx` (`4/4`). |
| `AC-UI-04` | Tab `Antigravity` có dải native HTTP (không cần Node.js/`mcp-remote`), 3 khối sao chép (Server URL, `mcp_config.json`, CLI `agy`), hướng dẫn App UI (kèm lưu ý *Knowledge Work* → *Software Engineering*), IDE (`View raw config`, global & workspace kèm cảnh báo không commit `.agents/mcp_config.json`), CLI (`/mcp`). | `PASS` | `mcp-token-card.tsx:429-594`; `mcp-token-card.test.tsx:346-402`. |
| `AC-UI-05` | Tab `Claude Desktop` giữ nguyên preview `claude_desktop_config.json`, nút copy JSON và hướng dẫn 3 bước (Node.js ≥ 20, đường dẫn macOS/Windows, khởi động lại). | `PASS` | `mcp-token-card.tsx:368-427`; `mcp-token-card.test.tsx:81-131`. |
| `AC-UI-06` | Che token mặc định ở mọi preview trên cả 2 tab; mọi nút copy ghi **raw token thật** (và URL sạch cho nút copy URL); toggle `Hiện mã`/`Ẩn mã` đồng bộ cả 2 tab; đóng khung xoá hoàn toàn `createdSecret`. | `PASS` | `mcp-token-card.tsx:180-203, 314-339, 381-399, 459-532, 597-605`; `mcp-token-card.test.tsx:108-131, 356-441`. *(Xem ghi chú nhỏ `P3-1` về assertion riêng cho `mcp-token-copy-raw`.)* |
| `AC-UI-07` | Toast & `aria-live="polite"` phân biệt rõ từng thao tác bằng copy MCP tổng quát (không hard-code `"Claude Desktop"` cho thông báo dùng chung); 1 vùng `aria-live="polite"` duy nhất. | `PASS` | `mcp-token-card.tsx:116-117, 130, 150-151, 159, 168-179, 224-226`; `mcp-token-card.test.tsx:223-263, 376-402, 440` (`toHaveLength(1)`). *(Xem `P3-1`.)* |
| `AC-UI-08` | TA `403` hiển thị `mcp-token-forbidden-notice` trung tính (không `text-destructive`), ẩn form/badge/guide/danh sách; thu hồi 2 bước; khoá tạo ở `10/10`; class chống tràn (`@container`, `@[340px]:grid-cols-[1fr_140px]`, `min-w-0`, `max-w-full`, `truncate`, `overflow-x-auto`, `break-all`) và token màu Light/Dark. | `PASS` *(code/CSS; visual chưa chạy)* | `mcp-token-card.tsx:206, 237-244, 263, 394, 469, 500, 527, 750-753, 780-804`; `mcp-token-card.test.tsx:133-312, 443-537`. Kiểm tra trực quan trên trình duyệt ghi ở mục 6. |

### 3.3. Tài liệu (`AC-DOC-01..04`)

| Mã AC | Tiêu chí tóm tắt | Trạng thái | Bằng chứng file / dòng |
| :---: | --- | :---: | --- |
| `AC-DOC-01` | Hướng dẫn đầy đủ Google Antigravity + giữ nguyên đường dẫn `docs/claude-desktop-mcp.md`. *(Đồng bộ `QĐ-7`: tách file mới `docs/antigravity-mcp.md` và thêm callout liên kết chéo trong `docs/claude-desktop-mcp.md`.)* | `PASS` | `docs/antigravity-mcp.md` (148 dòng: yêu cầu, tạo PAT, 4 bề mặt App/IDE/Extensions/CLI, *Knowledge Work* → *Software Engineering*, cảnh báo `.agents/mcp_config.json` & shell history, lazy-loading & `instructions.md`, ví dụ prompt, giới hạn an toàn, bảng troubleshooting gồm OAuth `401` / `403` / `413` / Restricted Mode); `docs/claude-desktop-mcp.md:5-6, 19, 23`. |
| `AC-DOC-02` | `docs/index.md` cập nhật liên kết hỗ trợ cả Claude Desktop và Google Antigravity. | `PASS` | `docs/index.md:11-12` (giữ dòng `claude-desktop-mcp.md` và thêm dòng `antigravity-mcp.md`). |
| `AC-DOC-03` | `docs/system-architecture.md` phản ánh `/mcp` & `/mcp/`, `TEACHER_MCP_INSTRUCTIONS`, prompts client-agnostic và tabs trên `/teacher/profile`. | `PASS` | `docs/system-architecture.md:40` (và `docs/codebase-summary.md:77` theo `QĐ-7`). |
| `AC-DOC-04` | `docs/production-release-runbook.md` ghi rõ **0 DB migration**, tái sử dụng `mcp_token` (`0099`), không đổi `/readyz`, rollback Worker độc lập an toàn, kèm smoke `curl` cho `/mcp`, `/mcp/`, `GET /mcp/` (`405`) và `/mcpfoo` (`404`). | `PASS` | `docs/production-release-runbook.md:1052-1077`. |

---

## 4. Rà soát bảo mật & UI/A11y độc lập

### 4.1. Bảo mật Backend / Token / Secrets / PII

- **Bypass global cookie CORS & routing cô lập:** Grep toàn repo cho `"/mcp` xác nhận `apps/server/src/app.ts:369-371, 866, 1040-1042` là điểm kiểm tra endpoint MCP duy nhất. Cả `/mcp` và `/mcp/` bỏ qua `corsMiddleware` và không bao giờ trả `Access-Control-Allow-Credentials: true`; không khớp rộng `/mcpfoo`, `/mcp/foo`, `/mcp//`, `/mcp-tokens` (đều `404`).
- **Xác thực & phòng thủ DNS-rebinding:** `apps/server/src/routes/mcp.ts:92-139` áp dụng đầy đủ `Origin` check (`403`), trần body `512 KiB` (`413`), Bearer PAT SHA-256 (`401` + `WWW-Authenticate`), phân quyền 4 lớp (`forbidden_role`, `forbidden_teacher`, `forbidden_membership`), `405` (`GET`/`DELETE`/`OPTIONS` + `Allow: POST`), và `Cache-Control: no-store` trên mọi mã phản hồi (`buildMcpNoStoreResponse`).
- **Lazy `mailer` & log redaction:** `routes/mcp.ts:75-77` giữ nguyên getter lười (`mailerReads === 0` khi gọi read tools trên `/mcp/`); `apps/server/src/log-redaction.ts` giữ nguyên regex redact `tos_mcp_[A-Za-z0-9_-]{8,}`.
- **Giới hạn bề mặt dữ liệu:** Đúng **23 tools**, 0 tool `delete`/`remove`, 0 trả PII học viên; `TEACHER_MCP_INSTRUCTIONS` (`1,398` ký tự) không chứa secret, URL riêng tư hay tên client.
- **Bảo mật UI & Clipboard:** Không lưu `rawToken` vào `localStorage`/`sessionStorage`/URL/`console.*`; mọi preview chứa token (PAT, Claude JSON, Antigravity JSON, Antigravity CLI) mặc định bị che (`revealed = false`) và đồng bộ khi toggle; đóng khung, thu hồi token đang mở, hoặc gặp `403` đều xoá `createdSecret` và reset `revealed = false`.
- **Quét secret / email / SĐT / PII trên toàn diff ngoài `plans/`:** `0` secret thật, `0` email thật, `0` SĐT, `0` PII (regex chỉ bắt 2 chuỗi fixture test `tos_mcp_abc123FIRST_RAW_TOKEN` và `tos_mcp_abc123SECOND_RAW_TOKEN` trong `mcp-token-card.test.tsx:314-315`).
- **Chống shell injection:** `escapeDoubleQuotedShellArg` (`apps/web/src/lib/repos/mcp-tokens.ts:149-151`) loại bỏ `\r\n` và escape `\`, `"`, `$`, `` ` ``; URL có ký tự lạ ngoài `[A-Za-z0-9_.:/-]` được bọc ngoặc kép và escape.

### 4.2. Kiểm toán tĩnh UI / CSS / Tokens / Accessibility (`DESIGN.md` & `REVIEW.md`)

- **Token màu:** Quét diff `mcp-token-card.tsx`, `tabs.tsx`, `profile.tsx` → `0` `bg-white`, `0` `text-white`, `0` hex cứng (`#...`); `text-destructive` chỉ xuất hiện ở lỗi tải non-403 và nút phá hủy `Xác nhận thu hồi` (`mcp-token-forbidden-notice` giữ class trung tính `text-muted-foreground`). Dải native HTTP dùng chấm `bg-success` kèm chữ `text-foreground`/`text-muted-foreground`.
- **Responsive / Reflow:** `<Card>` có `@container`; form tạo mã dùng `grid @[340px]:grid-cols-[1fr_140px] gap-3` (đã xác minh rule có mặt trong bundle CSS đã biên dịch `index-BrGkPIp0.css`), tránh bóp hẹp ô Tên thiết bị ở `1024×768`. Khối URL/JSON/CLI có `max-w-full overflow-x-auto` (`whitespace-pre` cho CLI, `whitespace-nowrap` cho URL), đường dẫn file có `break-all`, tên thiết bị 80 ký tự có `min-w-0 max-w-full truncate` + `title`.
- **A11y:** Đúng `1` vùng `aria-live="polite"` trong `McpTokenCard`; `Tabs` có `role="tablist"`, `aria-label`, `role="tab"`, `aria-selected`, `aria-controls`, `role="tabpanel"`, `aria-labelledby` và điều hướng bàn phím `ArrowLeft`/`ArrowRight`/`Home`/`End`; `mcp-token-toggle-reveal` có `aria-pressed`; `mcp-guide-toggle` có `aria-expanded` + `aria-controls`; icon trang trí `ChevronDown` và chấm `bg-success` đều có `aria-hidden="true"`.

---

## 5. Danh sách phát hiện phân loại theo mức độ (`P0` / `P1` / `P2` / `P3`)

- **`P0` (Blocker):** `0`
- **`P1` (Critical / Required before merge):** `0`
- **`P2` (Major / Should fix soon):** `0`
- **`P3` (Minor / Non-blocking notes):** `3`
  1. **`P3-1` — Độ sâu assertion trong `mcp-token-card.test.tsx`:** Bộ test mới chưa có unit assertion trực tiếp cho (a) click `mcp-token-copy-raw`, (b) kịch bản thu hồi đúng token đang mở khung reveal để xác nhận tự đóng khung, và (c) kiểm nội dung text cụ thể trong `[aria-live="polite"]` sau từng thao tác. *(Tất cả đã được xác minh đúng qua rà soát mã nguồn tại `mcp-token-card.tsx:146-150, 168, 177, 333`.)*
  2. **`P3-2` — Ghi chú shell history chỉ nằm trong `docs/`:** Cảnh báo `agy mcp add -H` có thể lưu token vào shell history đã ghi rõ tại `docs/antigravity-mcp.md` (§3.4) và `docs/production-release-runbook.md` (dòng 1060). Trong UI gọn `mcp-token-card.tsx` chỉ giữ cảnh báo `.agents/mcp_config.json` (đúng `QĐ-4` và giúp cột phải `1fr` gọn mắt). Có thể cân nhắc thêm 1 dòng phụ nếu sau này nhận phản hồi giáo viên dùng CLI nhiều.
  3. **`P3-3` — Liên kết gãy cũ có sẵn ngoài phạm vi PR:** Kiểm tra toàn bộ liên kết cục bộ trong 6 file `docs/` đã chạm ghi nhận **0 liên kết gãy mới**. Có 1 liên kết cũ sẵn có trên `docs/codebase-summary.md` trỏ tới `../apps/web/src/lib/kernel-runtime.contract.test.ts` (pre-existing từ nền `origin/develop`, ngoài phạm vi đợt này).

---

## 6. Phần chưa kiểm chứng trực tiếp (Unverified)

1. **Kiểm thử trực quan / screenshot trên trình duyệt thật:** Chưa chạy `pnpm design:compare` / Playwright chụp screenshot tại `320px`, `375px`, `768px`, `1024px`, `1440px` trên 2 theme Light & Dark cho đủ các trạng thái (mặc định, mở guide, reveal Claude Desktop, reveal Antigravity, TA `403`, `10/10` mã).
2. **Smoke check live Staging / Production:** Chưa chạy `curl` thực tế vào Worker sau deploy (`POST /mcp`, `POST /mcp/`, `GET /mcp/`, `POST /mcpfoo`). Cần chạy theo checklist trong `docs/production-release-runbook.md:1061-1076` sau khi deploy staging/production.
3. **Kết nối ứng dụng Google Antigravity thật:** Chưa kiểm thử end-to-end với Antigravity App UI, IDE (`View raw config`), IDE Extensions hoặc CLI `agy` (`/mcp`) để xác nhận trực tiếp việc ghi `instructions.md` và lazy-loading ở client thực.
4. **Full E2E suite:** Không chạy ở local theo quy ước `AGENTS.md` (sẽ chạy trên GitHub Actions khi mở/deploy `main`).

---

## 7. Kết luận Gate

Nhánh `feat/mcp-antigravity` tại commit `3fa00b0b` đáp ứng đầy đủ **8/8 quyết định chốt `QĐ-1..QĐ-8`** và **19/19 Acceptance Criteria (`AC-BE-01..07`, `AC-UI-01..08`, `AC-DOC-01..04`)**, **0 DB migration**, toàn bộ test/lint/typecheck/build độc lập đều xanh với **0 P0 · 0 P1 · 0 P2 · 3 P3**.

**Phán quyết: `PASS`** — đủ điều kiện chuyển sang bước **PR & Release (Đức)** sau khi hoàn tất commit `qa-gate.md`.
