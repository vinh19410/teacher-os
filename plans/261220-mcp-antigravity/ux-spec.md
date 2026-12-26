# Đặc tả UX/UI — Kết nối MCP hỗ trợ Claude Desktop & Google Antigravity

> **Worktree tham chiếu:** `/data/projects/teacher-os-feat-mcp-antigravity`  
> **Nhánh:** `feat/mcp-antigravity` (nền `origin/develop` @ `34d37100`)  
> **File sở hữu duy nhất:** `plans/261220-mcp-antigravity/ux-spec.md`  
> **Phạm vi tài liệu:** Chỉ đặc tả UX/UI cho Đợt 1. Không chỉnh sửa mã nguồn, test, `DESIGN.md` hay `REVIEW.md`; không chạy `pnpm install`/`pnpm test`; không commit git.  
> **Dữ liệu mẫu & bảo mật:** Mọi ví dụ trong tài liệu là dữ liệu giả lập (VD: `tos_mcp_demo01`, `https://api.teacheros.io.vn/mcp`, `MacBook Cô Mỹ`, `tok-demo-1`). Không chứa token thật, UUID thật, email hay PII.  
> **Nguồn tham chiếu đã đối chiếu:**
> - Hệ thống thiết kế & checklist: `DESIGN.md`, `REVIEW.md`, `packages/ui/src/styles/globals.css`
> - Shell & UI primitives: `packages/ui/src/components/app-shell/app-shell.tsx`, `packages/ui/src/components/web-kit/{card,button,section-label}.tsx`, `apps/web/src/components/ui/{tabs,badge}.tsx`
> - Trang & component hiện hữu: `apps/web/src/routes/_auth/profile.tsx`, `apps/web/src/components/profile/mcp-token-card.tsx`, `apps/web/src/components/profile/mcp-token-card.test.tsx`, `apps/web/src/routes/_auth/profile.test.tsx`, `apps/web/src/components/ui/tabs-scroll.test.tsx`
> - Contract & backend: `apps/web/src/lib/repos/mcp-tokens.ts`, `packages/api/src/mcp-token-contracts.ts`, `apps/server/src/routes/mcp.ts`
> - Nguyên tắc khóa phạm vi: giữ nguyên cơ chế PAT hiện có (0 DB migration, tối đa 10 mã hoạt động, chọn thời hạn 30/90/365/Không hết hạn, xác nhận thu hồi 2 bước), giữ tương thích 100% với **Claude Desktop** và toàn bộ **14** `data-testid` cũ của `McpTokenCard`.

---

## Phần 1 — Tổng quan UX, Cấu trúc thẻ & Copy chuẩn hóa

### 1.1. Wireframe ASCII trong cột phải `1fr` của `/teacher/profile`

Thẻ `McpTokenCard` nằm bên dưới `BankLinkPanel` trong cột phải `lg:grid-cols-[1.4fr_1fr]` của `apps/web/src/routes/_auth/profile.tsx`.

#### Trạng thái A — Mặc định (đã có mã hoặc chưa có mã, chưa mở khung reveal)

```text
┌──────────────────────────────────────────────────────────┐
│ Kết nối AI (MCP)                            [ 2/10 mã ]  │
│ Kết nối Claude Desktop & Antigravity                     │
│ Tạo mã truy cập cá nhân dùng chung cho Claude Desktop    │
│ và Google Antigravity để soạn đề 6 kỹ năng, ghép Full    │
│ Test, tạo bộ từ vựng và giao bài tập trực tiếp vào       │
│ Teacher OS.                                              │
│                                                          │
│ ┌─ Form tạo mã (bg-muted/30, border-border) ───────────┐ │
│ │ Tên thiết bị                       Thời hạn          │ │
│ │ [ VD: MacBook Cô Mỹ            ]   [ 90 ngày    ▾ ]  │ │
│ │ [ Tạo mã kết nối ]                                   │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ [▸ Xem Server URL & hướng dẫn kết nối             ⌄ ]    │  ← mặc định ĐÓNG (1 dòng)
│                                                          │
│ Mã đang lưu (2)                                          │
│ ┌──────────────────────────────────────────────────────┐ │
│ │ MacBook Cô Mỹ  [tos_mcp_demo01…]         [ Thu hồi ] │ │
│ │ Tạo: … · Chưa dùng lần nào · Hết hạn: …              │ │
│ └──────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘
```

#### Trạng thái B — Sau khi tạo mã (đang mở `mcp-token-reveal-panel`)

```text
┌──────────────────────────────────────────────────────────┐
│ (Header + Form tạo mã giữ nguyên như Trạng thái A)       │
│                                                          │
│ ┌─ mcp-token-reveal-panel (bg-muted/50, border-border) ┐ │
│ │ Mã mới tạo (chỉ hiển thị một lần duy nhất)  [Hiện mã]│ │
│ │ [ tos_mcp_demo01•••••••••••••••••••• ] [Sao chép mã] │ │
│ │                                                      │ │
│ │ Cấu hình theo ứng dụng                               │ │
│ │ ┌──────────────────┬──────────────────┐              │ │
│ │ │ Claude Desktop   │ Antigravity      │  ← <Tabs>    │ │
│ │ └──────────────────┴──────────────────┘              │ │
│ │                                                      │ │
│ │ (role="tabpanel" theo tab đang chọn — xem Phần 3/4)  │ │
│ │                                                      │ │
│ │ [ Đã lưu, đóng khung này ]                           │ │
│ └──────────────────────────────────────────────────────┘ │
│                                                          │
│ (ẨN nút thu gọn "Xem Server URL & hướng dẫn kết nối")    │
│                                                          │
│ Mã đang lưu (3)                                          │
│ ...                                                      │
└──────────────────────────────────────────────────────────┘
```

### 1.2. Bảng Copy chuẩn hóa (`profile.tsx` & `McpTokenCard`)

| Vị trí | Copy cũ | Copy mới đề xuất | Ghi chú kiểm thử / hành vi |
| :--- | :--- | :--- | :--- |
| `profile.tsx` (`PageHead` `lead`, dòng 69) | `"Tên hiển thị, ảnh đại diện, liên kết Google, tài khoản ngân hàng nhận học phí và kết nối Claude Desktop (MCP)."` | `"Tên hiển thị, ảnh đại diện, liên kết Google, tài khoản ngân hàng nhận học phí và kết nối MCP (Claude Desktop & Antigravity)."` | Nêu rõ cả 2 client; không ảnh hưởng `profile.test.tsx` hay `profile.spec.ts`. |
| Eyebrow đầu thẻ (`text-primary text-sm font-medium`) | `"Claude Desktop (MCP)"` | `"Kết nối AI (MCP)"` | Ngắn (~120px) để luôn nằm gọn 1 hàng với badge `10/10 mã` cả ở `320px`. |
| `SectionLabel` (`<h2>`) | `"Kết nối Claude Desktop (MCP)"` | `"Kết nối Claude Desktop & Antigravity"` | Khớp thứ tự tab mặc định `Claude Desktop` → `Antigravity`. |
| Mô tả ngắn dưới `SectionLabel` | `"Tạo mã truy cập cá nhân để soạn đề 6 kỹ năng vào Ngân hàng đề và ghép Full Test trực tiếp từ Claude Desktop."` | `"Tạo mã truy cập cá nhân dùng chung cho Claude Desktop và Google Antigravity để soạn đề 6 kỹ năng, ghép Full Test, tạo bộ từ vựng và giao bài tập trực tiếp vào Teacher OS."` | Phản ánh đầy đủ nhóm tool MCP hiện có (`server.ts`, `vocab-tools.ts`, `class-assignment-tools.ts`) và nêu rõ 1 PAT dùng chung cho 2 client. |
| Badge đếm góc phải trên | `"{activeCount}/{maxActive} mã"` | `"{activeCount}/{maxActive} mã"` *(thêm class `tabular-nums`)* | Giữ nguyên chuỗi để pass assertion `/\d+\/\d+ mã/` trong `mcp-token-card.test.tsx`. |
| Placeholder ô Tên thiết bị | `"VD: MacBook Cô Mỹ"` | `"VD: MacBook Cô Mỹ"` *(giữ nguyên)* | Gọn, không bị cắt cụt trên cột hẹp; 1 mã PAT đặt theo thiết bị và dùng chung được cho cả 2 client. |
| Toast tạo mã thành công | `"Đã tạo mã kết nối Claude Desktop"` | `"Đã tạo mã kết nối MCP"` | `liveStatus`: `` `Đã tạo mã kết nối ${res.token.name}.` `` |
| Toast lỗi validation tên | `"Tên thiết bị phải từ 1 đến 80 ký tự."` | *(giữ nguyên)* | Validation client hiện có (`1..80` ký tự sau `.trim()`). |
| Toast lỗi `LIMIT_REACHED` | `` `Đã đạt tối đa ${maxActive} mã đang hoạt động. Hãy thu hồi bớt mã cũ trước khi tạo thêm.` `` | *(giữ nguyên)* | Giữ nguyên contract `MCP_TOKEN_ERROR_CODES.LIMIT_REACHED`. |
| Toast lỗi tạo mã `403` (`mcp-token-card.tsx:119`) | `"Tài khoản của bạn không có quyền tạo mã kết nối Claude Desktop."` | `"Tài khoản của bạn không có quyền tạo mã kết nối MCP."` | **Bắt buộc cập nhật** 1 dòng assertion tại `mcp-token-card.test.tsx:239`. |
| Toast lỗi tạo mã khác | `"Không tạo được mã kết nối. Vui lòng thử lại."` | *(giữ nguyên)* | Trung tính, không lộ chi tiết hệ thống. |
| Toast thu hồi thành công | `"Đã thu hồi mã kết nối"` | *(giữ nguyên)* | Khớp assertion trong `mcp-token-card.test.tsx:155`. `liveStatus`: `"Đã thu hồi mã kết nối."`. |
| Toast lỗi thu hồi `403` (`mcp-token-card.tsx:147`) | `"Tài khoản của bạn không có quyền quản lý mã kết nối Claude Desktop."` | `"Tài khoản của bạn không có quyền quản lý mã kết nối MCP."` | **Bắt buộc cập nhật** 1 dòng assertion tại `mcp-token-card.test.tsx:263`. |
| Toast lỗi thu hồi khác | `"Không thu hồi được mã kết nối. Vui lòng thử lại."` | *(giữ nguyên)* | Trung tính. |
| Toast & `liveStatus` copy mã PAT | `"Đã sao chép mã MCP"` | Toast: `"Đã sao chép mã MCP"` · `liveStatus`: `"Đã sao chép mã MCP."` | Dùng chung cho cả 2 tab. |
| Toast & `liveStatus` copy Claude JSON | `"Đã sao chép cấu hình Claude Desktop"` | Toast: `"Đã sao chép cấu hình Claude Desktop"` · `liveStatus`: `"Đã sao chép cấu hình Claude Desktop."` | Không đổi để giữ tương thích thói quen cũ. |
| Toast & `liveStatus` copy Server URL (Antigravity / Guide) | *(mới)* | Toast: `"Đã sao chép Server URL MCP"` · `liveStatus`: `"Đã sao chép Server URL MCP."` | Dùng chung cho `mcp-antigravity-copy-url` và `mcp-guide-copy-url`. |
| Toast & `liveStatus` copy Antigravity JSON | *(mới)* | Toast: `"Đã sao chép cấu hình Antigravity JSON"` · `liveStatus`: `"Đã sao chép cấu hình Antigravity JSON."` | Copy JSON chứa **token thật**. |
| Toast & `liveStatus` copy Antigravity CLI | *(mới)* | Toast: `"Đã sao chép lệnh Antigravity CLI"` · `liveStatus`: `"Đã sao chép lệnh Antigravity CLI."` | Copy lệnh `agy mcp add` chứa **token thật**. |
| Toast lỗi clipboard | `"Trình duyệt không cho phép sao chép tự động."` | *(giữ nguyên)* | Khi `navigator.clipboard.writeText` bị từ chối. |
| Thông báo TA `403` trung tính (`mcp-token-forbidden-notice`) | `"Tài khoản trợ giảng (TA) chưa có quyền tạo hoặc quản lý mã kết nối Claude Desktop (MCP). Chỉ giáo viên có quyền soạn bài mới có thể sử dụng tính năng này."` | `"Tài khoản trợ giảng (TA) chưa có quyền tạo hoặc quản lý mã kết nối MCP (Claude Desktop & Antigravity). Chỉ giáo viên có quyền soạn bài mới có thể sử dụng tính năng này."` | Giữ class trung tính `rounded-lg border border-border bg-muted/30 p-3 text-muted-foreground text-xs leading-relaxed`. **Tuyệt đối không dùng `text-destructive`**. |
| Trạng thái loading | `"Đang tải danh sách…"` | *(giữ nguyên)* | Ẩn form, badge đếm và khối hướng dẫn thu gọn khi đang tải. |
| Lỗi tải non-403 | `"Không tải được danh sách mã kết nối."` + nút `"Thử lại"` | *(giữ nguyên)* | Ẩn form, badge đếm và khối hướng dẫn thu gọn khi lỗi tải. |
| Empty state (`tokens.length === 0`) | `"Chưa có mã kết nối nào. Tạo mã đầu tiên để kết nối Claude Desktop."` | `"Chưa có mã kết nối nào. Tạo mã đầu tiên ở trên để kết nối Claude Desktop hoặc Google Antigravity."` | Nói rõ thứ gì thuộc về đây + hành động đầu tiên theo `DESIGN.md`. |
| Nhãn phụ bộ chuyển đổi client | *(mới)* | `"Cấu hình theo ứng dụng"` | `font-medium text-muted-foreground text-xs` đặt ngay phía trên `<Tabs>`. |
| Nút hướng dẫn thu gọn (khi chưa có reveal) | *(mới)* | `"Xem Server URL & hướng dẫn kết nối"` | `aria-expanded={guideOpen}`, icon `<ChevronDown aria-hidden="true" />`. |

---

## Phần 2 — Bộ chuyển đổi Client (`Claude Desktop` | `Antigravity`) trong khung Reveal

### 2.1. Tái sử dụng & mở rộng tương thích ngược `Tabs` (`apps/web/src/components/ui/tabs.tsx`)

Hiện trạng `TabsProps` chỉ gồm `{ tabs: { id: string; label: string }[]; active: string; onChange: (id: string) => void; className?: string }`, chưa có `aria-label`, `aria-controls`, `id`, `data-testid` hay phím mũi tên. Để đáp ứng a11y (`REVIEW.md`, `role="tabpanel"`) mà **không gây breaking change** cho 9 callsite hiện có và `tabs-scroll.test.tsx`, đề xuất mở rộng toàn bộ prop mới là **optional**:

```ts
export interface TabItem {
	id: string;
	label: string;
	testId?: string;
	panelId?: string;
}

export interface TabsProps {
	tabs: TabItem[];
	active: string;
	onChange: (id: string) => void;
	ariaLabel?: string;
	idPrefix?: string;
	className?: string;
}
```

Hành vi khi truyền `idPrefix` / `ariaLabel` / `testId`:
- `role="tablist"` gắn `aria-label={ariaLabel}` (nếu có).
- Mỗi `<button type="button" role="tab">`:
  - `id={idPrefix ? `${idPrefix}-tab-${t.id}` : undefined}`
  - `aria-controls={t.panelId ?? (idPrefix ? `${idPrefix}-panel-${t.id}` : undefined)}`
  - `data-testid={t.testId}`
  - Giữ nguyên style segmented v2 từ `DESIGN.md`: track `bg-muted rounded-lg p-[3px]`, item active `bg-background text-foreground shadow-sm dark:border-input dark:bg-input/30`, focus ring `focus-visible:ring-[3px] focus-visible:ring-ring/50`.
- Bổ sung `onKeyDown` cho `role="tablist"` hỗ trợ điều hướng mũi tên chuẩn WAI-ARIA:
  - `ArrowRight` → chuyển sang tab kế (wrap vòng tròn) và `.focus()` nút tab mới.
  - `ArrowLeft` → chuyển sang tab trước (wrap vòng tròn) và `.focus()` nút tab mới.
  - `Home` → tab đầu tiên + `.focus()`.
  - `End` → tab cuối cùng + `.focus()`.
  - Giữ nguyên tất cả nút tab focusable qua `Tab` và kích hoạt bằng `Enter`/`Space` (khớp `REVIEW.md` và không làm vỡ `tabs-scroll.test.tsx`).

Cách gọi trong `McpTokenCard`:

```tsx
<Tabs
	ariaLabel="Chọn ứng dụng AI kết nối MCP"
	idPrefix="mcp-client"
	className="mb-0"
	tabs={[
		{
			id: "claude-desktop",
			label: "Claude Desktop",
			testId: "mcp-client-tab-claude-desktop",
		},
		{
			id: "antigravity",
			label: "Antigravity",
			testId: "mcp-client-tab-antigravity",
		},
	]}
	active={activeClient}
	onChange={(id) => setActiveClient(id as McpClientId)}
/>
```

> **Lưu ý spacing:** Truyền `className="mb-0"` để ghi đè `mb-6` mặc định của `Tabs`, giữ nhịp `gap-3` đồng nhất bên trong `mcp-token-reveal-panel`.

### 2.2. Chốt tab mặc định: `Claude Desktop` (`"claude-desktop"`)

Quyết định dứt khoát: **tab mặc định khi mở trang là `"claude-desktop"` (`Claude Desktop`)**, với 3 lý do:

1. **Zero-regression cho test hiện hữu:** Các test hiện có trong `mcp-token-card.test.tsx` (test 1 và test 7) thao tác tạo mã rồi truy vấn ngay `mcp-token-config-preview` và `mcp-token-copy-json` mà không bấm chuyển tab. Mặc định `Claude Desktop` giúp cả hai test pass 100% nguyên trạng.
2. **An toàn thao tác (Principle of Least Surprise):** Giáo viên đang quen dùng Claude Desktop bấm nhanh *"Sao chép cấu hình JSON"* ngay sau khi tạo mã sẽ không dán nhầm JSON định dạng `serverUrl` của Antigravity vào `claude_desktop_config.json`.
3. **Nhất quán thứ tự đọc:** Khớp đúng thứ tự nhãn `"Claude Desktop & Antigravity"` trên `SectionLabel`, mô tả thẻ và `PageHead` `lead`.

**Quy tắc quản lý trạng thái phiên:**
- `activeClient` khởi tạo là `"claude-desktop"` khi mount.
- Khi người dùng chuyển sang `Antigravity`, đóng khung reveal (`mcp-token-dismiss-secret`), rồi tạo tiếp mã thứ 2 trong cùng lần mở trang → **giữ nguyên tab `Antigravity`** (không ép quay lại tab mặc định).
- Riêng `revealed` luôn **reset về `false`** mỗi khi tạo mã mới hoặc đóng khung reveal (giữ nguyên chuẩn bảo mật hiện tại).

### 2.3. Phân tách phần dùng chung vs phần theo tab trong `mcp-token-reveal-panel`

| Vùng | Nội dung | Lý do đặt ở đây |
| :--- | :--- | :--- |
| **Phần chung phía trên `<Tabs>`** | Tiêu đề `"Mã mới tạo (chỉ hiển thị một lần duy nhất)"` + nút `Hiện mã`/`Ẩn mã` (`mcp-token-toggle-reveal`, thêm `aria-pressed={revealed}`) + khối mã PAT (`mcp-token-secret-value` + `mcp-token-copy-raw`). | 1 mã PAT dùng chung cho mọi client. Đặt trên `<Tabs>` để người dùng không bị mất nút `Hiện mã`/`Ẩn mã` khi chuyển tab và giáo viên dùng Antigravity App UI copy mã thô + Server URL liên tiếp thuận tiện. |
| **Bộ chuyển đổi** | Nhãn phụ `"Cấu hình theo ứng dụng"` + `<Tabs>`. | Rõ phạm vi: tab chỉ đổi hướng dẫn và snippet cấu hình, không sinh mã mới. |
| **Panel nội dung (`role="tabpanel"`)** | `<div role="tabpanel" id={\`mcp-client-panel-${activeClient}\`} aria-labelledby={\`mcp-client-tab-${activeClient}\`} data-testid={\`mcp-client-panel-${activeClient}\`} className="flex min-w-0 flex-col gap-3">` | Render duy nhất panel đang chọn (unmount panel còn lại) để cột phải `1fr` gọn, tránh trùng lặp heading/button trong accessibility tree. |
| **Phần chung phía dưới panel** | Nút `Button variant="outline" size="sm" className="self-start"` `"Đã lưu, đóng khung này"` (`mcp-token-dismiss-secret`). | Đóng khung reveal và xóa `createdSecret` khỏi bộ nhớ UI/DOM. |

### 2.4. Ma trận trạng thái Mask / Reveal / Copy

| Trường dữ liệu | `data-testid` preview / copy | Mặc định (`revealed = false`) | Khi bấm `Hiện mã` (`revealed = true`) | Giá trị chép vào clipboard khi bấm Copy |
| :--- | :--- | :--- | :--- | :--- |
| **Mã PAT thô** | `mcp-token-secret-value` / `mcp-token-copy-raw` | `tos_mcp_demo01••••••••••••••••••••` (`maskToken(prefix)`) | `rawToken` đầy đủ | **Luôn `rawToken` thật** |
| **Claude Desktop JSON** | `mcp-token-config-preview` / `mcp-token-copy-json` | JSON chứa `displayedToken` (đã che) | JSON chứa `rawToken` | **Luôn JSON với `rawToken` thật** |
| **Antigravity Server URL** | `mcp-antigravity-url-preview` / `mcp-antigravity-copy-url` | URL đầy đủ (`https://api.teacheros.io.vn/mcp`) — *không chứa bí mật* | URL đầy đủ (`https://api.teacheros.io.vn/mcp`) | **URL đầy đủ** |
| **Antigravity `mcp_config.json`** | `mcp-antigravity-config-preview` / `mcp-antigravity-copy-json` | JSON có `"Authorization": "Bearer tos_mcp_demo01••••••••••"` | JSON có `"Authorization": "Bearer <rawToken>"` | **Luôn JSON với `rawToken` thật** |
| **Antigravity CLI command** | `mcp-antigravity-cli-preview` / `mcp-antigravity-copy-cli` | Lệnh có `-H "Authorization: Bearer tos_mcp_demo01••••••••••"` | Lệnh có `-H "Authorization: Bearer <rawToken>"` | **Luôn lệnh với `rawToken` thật** |

> **An toàn hiển thị:** Tuyệt đối không đưa `rawToken` vào `title`, `aria-label`, `liveStatus` hay toast. Khi người dùng bấm `Hiện mã` / `Ẩn mã`, cập nhật `liveStatus`: `"Đã hiện mã MCP."` / `"Đã ẩn mã MCP."`.

---

## Phần 3 — Chi tiết nội dung Tab `Antigravity`

### 3.1. Wireframe bên trong `mcp-client-panel-antigravity`

```text
┌─ ● Kết nối trực tiếp (Streamable HTTP) ───────────────┐
│   Antigravity hỗ trợ gốc, không cần cài Node.js hay   │  ← mcp-antigravity-native-badge
│   mcp-remote.                                         │
└───────────────────────────────────────────────────────┘

Server URL (dùng cho Antigravity App)     [Sao chép URL]
┌───────────────────────────────────────────────────────┐
│ https://api.teacheros.io.vn/mcp                       │  ← mcp-antigravity-url-preview
└───────────────────────────────────────────────────────┘
Header xác thực: Authorization = Bearer <mã MCP>

Cấu hình mcp_config.json                 [Sao chép JSON]
┌───────────────────────────────────────────────────────┐
│ {                                                     │
│   "mcpServers": {                                     │
│     "teacher-os": {                                   │  ← mcp-antigravity-config-preview
│       "serverUrl": "https://api.teacheros.io.vn/mcp", │
│       "headers": {                                    │
│         "Authorization": "Bearer tos_mcp_demo01••••…" │
│       }                                               │
│     }                                                 │
│   }                                                   │
│ }                                                     │
└───────────────────────────────────────────────────────┘

Lệnh nhanh Antigravity CLI           [Sao chép lệnh CLI]
┌───────────────────────────────────────────────────────┐
│ agy mcp add --type http -H "Authorization: Bearer …"  │  ← mcp-antigravity-cli-preview
└───────────────────────────────────────────────────────┘

Cách kết nối theo giao diện
• Antigravity App: Plugins → Installed → MCP Servers →
  Add MCP Server (+) → + Custom → đặt tên teacher-os,
  dán Server URL, bấm + Add extra header (Authorization
  / Bearer <mã MCP>) → Add.
  Lưu ý giao diện: Nếu đang dùng Knowledge Work và chưa
  thấy MCP Servers, vào Settings → General → Interface
  Layout chuyển sang Software Engineering.
• Antigravity IDE: Bấm … ở góc bảng agent side panel →
  MCP Servers → Manage MCP Servers → View raw config,
  dán JSON ở trên và lưu (toàn cục: ~/.gemini/config/
  mcp_config.json; workspace: <workspace>/.agents/
  mcp_config.json).
• Antigravity CLI: Chạy lệnh trên trong terminal, sau
  đó dùng /mcp để kiểm tra và quản lý kết nối.
```

### 3.2. Chi tiết kỹ thuật & copy 4 khối

#### Khối 0 — Dải nhấn mạnh ưu điểm (`mcp-antigravity-native-badge`)
- **Markup & Token:**
  ```tsx
  <div
  	className="flex items-start gap-2 rounded-md border border-border bg-background px-2.5 py-2 text-xs leading-relaxed"
  	data-testid="mcp-antigravity-native-badge"
  >
  	<span
  		aria-hidden="true"
  		className="mt-1.5 size-1.5 shrink-0 rounded-full bg-success"
  	/>
  	<p className="min-w-0 text-muted-foreground">
  		<strong className="font-medium text-foreground">
  			Kết nối trực tiếp (Streamable HTTP)
  		</strong>{" "}
  		— Antigravity hỗ trợ gốc, không cần cài Node.js hay{" "}
  		<code className="font-mono text-[11px]">mcp-remote</code>.
  	</p>
  </div>
  ```
- **Tuân thủ `DESIGN.md`:** Dùng chấm emerald `bg-success` kèm chữ `text-foreground` / `text-muted-foreground` (không dùng nền màu sặc sỡ hay chữ xanh trực tiếp trên nền tint làm giảm tương phản ở Light/Dark).

#### Khối 1 — Server URL (không chứa bí mật, phục vụ Antigravity App UI)
- Header `flex flex-wrap items-center justify-between gap-2`:
  - Nhãn trái: `<span className="font-medium text-xs">Server URL <span className="font-normal text-muted-foreground">(dùng cho Antigravity App)</span></span>`
  - Nút phải: `<Button variant="outline" size="sm" data-testid="mcp-antigravity-copy-url">Sao chép URL</Button>` (copy URL qua `copyText(mcpUrl, "Server URL MCP")`).
- Giá trị hiển thị: `buildMcpServerUrl(baseUrl, data?.mcpPath ?? "/mcp")` (chuẩn hóa bỏ dấu `/` cuối của `baseUrl`, nối `mcpPath` mặc định `"/mcp"`, VD: `https://api.teacheros.io.vn/mcp`).
- Khung `<code data-testid="mcp-antigravity-url-preview">` class:
  `block w-full max-w-full overflow-x-auto whitespace-nowrap rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-[11px] leading-relaxed`
- Dòng gợi ý bên dưới (`text-[11px] text-muted-foreground`):
  `Header xác thực: Authorization = Bearer <mã MCP>` *(không in token thật để bảo toàn trạng thái mask)*.

#### Khối 2 — Cấu hình `mcp_config.json` (Remote Streamable HTTP)
- Header `flex flex-wrap items-center justify-between gap-2`:
  - Nhãn trái: `<span className="font-medium text-xs">Cấu hình <code>mcp_config.json</code></span>`
  - Nút phải: `<Button variant="secondary" size="sm" data-testid="mcp-antigravity-copy-json">Sao chép JSON</Button>` (phân cấp secondary nổi bật ngang nút copy JSON của Claude Desktop; copy chuỗi `realAntigravityConfigJson` chứa **token thật**).
- Định dạng JSON chính thức (`buildAntigravityConfigJson(baseUrl, token, mcpPath)`):

  ```json
  {
    "mcpServers": {
      "teacher-os": {
        "serverUrl": "https://api.teacheros.io.vn/mcp",
        "headers": {
          "Authorization": "Bearer tos_mcp_demo01••••••••••••••••••••"
        }
      }
    }
  }
  ```

- Khung `<pre data-testid="mcp-antigravity-config-preview">` class:
  `w-full max-w-full overflow-x-auto rounded-md border border-input bg-background p-2.5 font-mono text-[11px] leading-relaxed`

#### Khối 3 — Lệnh nhanh Antigravity CLI
- Header `flex flex-wrap items-center justify-between gap-2`:
  - Nhãn trái: `<span className="font-medium text-xs">Lệnh nhanh Antigravity CLI</span>`
  - Nút phải: `<Button variant="outline" size="sm" data-testid="mcp-antigravity-copy-cli">Sao chép lệnh CLI</Button>` (copy `realAntigravityCli` chứa **token thật**).
- Định dạng lệnh (`buildAntigravityCliCommand(baseUrl, token, mcpPath)`):

  ```sh
  agy mcp add --type http -H "Authorization: Bearer tos_mcp_demo01••••••••••••••••••••" teacher-os https://api.teacheros.io.vn/mcp
  ```

- Khung `<pre data-testid="mcp-antigravity-cli-preview">` class:
  `w-full max-w-full overflow-x-auto whitespace-pre rounded-md border border-input bg-background p-2.5 font-mono text-[11px] leading-relaxed`
- **Lưu ý UX:** Dùng `whitespace-pre overflow-x-auto` (không dùng `break-all`) để tránh bẻ đôi cờ `--type`, `-H` hay URL khi giáo viên đọc hoặc chọn tay trong terminal.

#### Khối 4 — Hướng dẫn từng bước ngắn gọn (App, IDE, CLI)
Tiêu đề nhỏ: `<div className="font-medium text-foreground text-xs">Cách kết nối theo giao diện</div>`  
Danh sách `<ul className="space-y-2 text-muted-foreground text-xs leading-relaxed">` (dùng dấu chấm hoặc card con `border-l-2 border-border pl-2.5` gọn mắt, không lồng thêm hộp border dày làm chật cột `1fr`):

1. **Antigravity App:** Mở **Plugins → Installed → MCP Servers → Add MCP Server (+) → + Custom** → đặt tên `teacher-os`, dán **Server URL**, bấm **+ Add extra header** (`Authorization` / `Bearer <mã MCP>`) → bấm **Add**.
   - *Lưu ý giao diện:* Nếu đang dùng **Knowledge Work** và chưa thấy *MCP Servers*, vào **Settings → General → Interface Layout** chuyển sang **Software Engineering**.
2. **Antigravity IDE:** Bấm **…** ở góc bảng agent side panel → **MCP Servers → Manage MCP Servers → View raw config**, dán JSON ở trên và lưu lại (toàn cục: `<code class="break-all">~/.gemini/config/mcp_config.json</code>`; theo workspace: `<code class="break-all">&lt;workspace&gt;/.agents/mcp_config.json</code>`).
3. **Antigravity CLI:** Chạy lệnh CLI ở trên trong terminal, sau đó dùng `/mcp` để kiểm tra và quản lý kết nối.

---

## Phần 4 — Chi tiết nội dung Tab `Claude Desktop`

Panel `id="mcp-client-panel-claude-desktop"`, `aria-labelledby="mcp-client-tab-claude-desktop"`, `data-testid="mcp-client-panel-claude-desktop"` (`role="tabpanel"`).

**Giữ nguyên 100% nội dung, logic và `data-testid` hiện có** để bảo toàn trải nghiệm và test cũ:
1. Header `flex flex-wrap items-center justify-between gap-2`:
   - Nhãn: `Cấu hình <code>claude_desktop_config.json</code>`
   - Nút: `Button variant="secondary" size="sm"` `"Sao chép cấu hình JSON"` (`data-testid="mcp-token-copy-json"`) — copy `realConfigJson` chứa `rawToken`.
2. Khung `<pre data-testid="mcp-token-config-preview">` class `w-full max-w-full overflow-x-auto rounded-md border border-input bg-background p-2.5 font-mono text-[11px] leading-relaxed` — hiển thị `buildClaudeDesktopConfigJson(baseUrl, displayedToken)` (`npx -y mcp-remote`).
3. Danh sách `<ol className="list-decimal space-y-1 pl-4 text-muted-foreground text-xs leading-relaxed">`:
   1. Cài sẵn Node.js ≥ 20 trên máy, rồi mở **Claude → Settings → Developer → Edit Config** (macOS: `<code className="break-all">~/Library/Application Support/Claude/claude_desktop_config.json</code>`; Windows: `<code className="break-all">%APPDATA%\Claude\claude_desktop_config.json</code>`).
   2. Dán đoạn cấu hình JSON vừa sao chép ở trên và lưu lại.
   3. Khởi động lại Claude Desktop rồi thử prompt tạo bài tập IELTS.

*(Không thêm banner mới hay đổi tên nút trong tab `Claude Desktop` để giữ cột phải `1fr` gọn và tránh xáo trộn test hiện hữu.)*

---

## Phần 5 — Đánh giá & Thiết kế Khối Hướng dẫn / Server URL thu gọn

### 5.1. Đánh giá độ gọn cột phải `1fr` & Khuyến nghị dứt khoát

| Phương án | Ưu điểm | Nhược điểm | Kết luận |
| :--- | :--- | :--- | :--- |
| **A. Không hiển thị gì ngoài khung reveal** | Ngắn nhất. | Giáo viên đã có mã PAT (hoặc đã đạt `10/10 mã`) muốn thiết lập thêm trên Antigravity App/IDE/CLI không có chỗ lấy **Server URL** hay xem lưu ý *Knowledge Work → Software Engineering* nếu không thu hồi/tạo mã mới. | **Loại** |
| **B. Luôn mở sẵn khối hướng dẫn & Server URL** | Thấy ngay URL. | Làm cột phải `1fr` (`~454px` trên `1440px`, dưới `BankLinkPanel`) dài thêm ~250–320px, đẩy danh sách `Mã đang lưu` xuống sâu và lặp thông tin khi đang mở khung reveal. | **Loại** |
| **C. Khối thu gọn mặc định ĐÓNG (tự ẩn khi đang mở reveal)** | Mặc định chỉ chiếm **1 dòng (~36px)** nên hầu như không tăng chiều cao cột phải; giáo viên đã có mã vẫn tra được Server URL + copy 1-click + hướng dẫn cả 2 client bất cứ lúc nào; **0 lặp nội dung** khi mở reveal. | Thêm 1 control toggle nhỏ giữa form và danh sách. | **CHỌN** |

**Khuyến nghị dứt khoát: NÊN CÓ**, triển khai theo Phương án C.

### 5.2. Lựa chọn thành phần: Button disclosure thay cho `<details>` gốc

Dùng `<button type="button" aria-expanded={guideOpen} aria-controls="mcp-setup-guide-panel" data-testid="mcp-guide-toggle">` + `<ChevronDown aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-150", guideOpen && "rotate-180")} />` thay cho `<details>/<summary>` gốc để:
- Dùng đồng bộ focus ring (`focus-visible:ring-[3px] focus-visible:ring-ring/50`) và vùng chạm trên iOS/Safari/Chrome.
- Đồng nhất pattern đóng/mở đang dùng trong `DESIGN.md` (`placement-grading-fields.tsx`, `changelog-page.tsx`, `courses/index.tsx`).
- Không xuất hiện tam giác mặc định lệch phong cách neutral của shadcn.

### 5.3. Quy tắc hiển thị & Nội dung khi mở

- **Điều kiện render:** chỉ render khi `!isForbidden && !isLoading && !error && !createdSecret`. Khi người dùng tạo mã mới (`createdSecret !== null`), khối này tự ẩn để nhường chỗ cho `mcp-token-reveal-panel`.
- **Vị trí:** giữa `<form>` tạo mã và khu vực `Mã đang lưu ({tokens.length})`.
- **Trạng thái mặc định:** `guideOpen = false` (đóng).
- **Nội dung trong `<div id="mcp-setup-guide-panel" data-testid="mcp-guide-panel">` (`mt-2 flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-muted/20 p-3 text-xs leading-relaxed`):**
  1. **Dòng Server URL + nút copy nhanh:**
     - Nhãn `"Server URL"` + `Button variant="outline" size="sm"` `"Sao chép URL"` (`data-testid="mcp-guide-copy-url"`).
     - `<code data-testid="mcp-guide-url-preview">` hiển thị `https://api.teacheros.io.vn/mcp` (overflow-x-auto, nowrap).
  2. **Ghi chú bảo mật 1 câu:**
     - *"Dùng mã MCP bạn đã lưu trước đó (hoặc tạo mã mới ở trên nếu đã quên — vì lý do bảo mật, mã cũ không hiển thị lại)."*
  3. **Tóm tắt nhanh Antigravity (không chứa token thật):**
     - *"Không cần Node.js hay `mcp-remote`."*
     - **App:** `Plugins → Installed → MCP Servers → + → + Custom` (tên `teacher-os`, header `Authorization` / `Bearer <mã MCP>`). *Nếu đang dùng **Knowledge Work**, chuyển **Interface Layout** sang **Software Engineering** trong `Settings → General`.*
     - **IDE:** `…` ở side panel → `MCP Servers → Manage MCP Servers → View raw config` (`~/.gemini/config/mcp_config.json` hoặc `<workspace>/.agents/mcp_config.json`).
     - **CLI:** `<code class="block overflow-x-auto whitespace-pre rounded border border-input bg-background px-2 py-1 font-mono text-[11px]">agy mcp add --type http -H "Authorization: Bearer &lt;mã MCP&gt;" teacher-os {mcpUrl}</code>` rồi quản lý bằng `/mcp`.
  4. **Tóm tắt nhanh Claude Desktop:**
     - Cài Node.js ≥ 20, mở **Claude → Settings → Developer → Edit Config**, cấu hình qua `npx -y mcp-remote` trỏ tới Server URL ở trên với header `Authorization:Bearer <mã MCP>`, rồi khởi động lại.

> **An toàn:** Khối thu gọn này **tuyệt đối không** lưu hay hiển thị token thật; placeholder luôn viết rõ `<mã MCP>`.

---

## Phần 6 — Responsive 3 Viewport, Token màu Light/Dark & Accessibility

### 6.1. Ngân sách chiều rộng thực tế (đo từ `app-shell.tsx` + `profile.tsx` + `card.tsx`)

| Viewport | Layout trang `/teacher/profile` | Độ rộng `<main>` inner | Độ rộng `McpTokenCard` | Vùng nội dung Card (`p-6` + viền) | Vùng trong `reveal-panel` (`p-3` + viền) | Bố cục form tạo mã & `<Tabs>` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`1440×900`** (Desktop) | Sidebar `256px` + 2 cột `1.4fr_1fr` (`gap-5`) | `1110px` | `~454px` | `~404px` | `~378px` | Form 2 cột (`1fr 140px`); 2 tab vừa gọn 1 hàng (`~232px`). |
| **`1024×768`** *(Edge case `lg:` min)* | Sidebar `256px` + 2 cột `1.4fr_1fr` (`gap-5`) | `694px` | `~281px` | `~231px` | `~205px` | **Xem khuyến nghị `@container` bên dưới:** Form tự xếp 1 cột; `<Tabs>` cuộn ngang nội bộ (~27px dư cuộn). |
| **`768×1024`** (Tablet) | 1 cột (`max-lg:flex-col`) | `720px` | `720px` | `~670px` | `~644px` | Form 2 cột (`1fr 140px`); 2 tab và URL/CLI hiển thị thoáng. |
| **`375×812`** (Mobile) | 1 cột (`p-4`) | `343px` | `343px` | `~293px` | `~267px` | Form 1 cột (dễ chạm trên mobile); 2 tab (`~232px`) vừa gọn 1 hàng. |
| **`320×568`** *(WCAG 1.4.10 Reflow)* | 1 cột (`p-4`) | `288px` | `288px` | `~238px` | `~212px` | Form 1 cột; `<Tabs>` cuộn ngang nội bộ qua `overflow-x-auto`, **0 tràn ngang toàn trang**. |

> **Khuyến nghị kỹ thuật quan trọng cho `1024×768` (`@container`):**  
> Code hiện tại trong `mcp-token-card.tsx:231` dùng `sm:grid-cols-[1fr_140px]`. Tại `1024px`, viewport thỏa `sm:` nhưng cột phải thực tế chỉ có `231px` nội dung → trừ `140px` select + `12px` gap thì ô `Tên thiết bị` bị ép còn **`~79px`**.  
> **Đề xuất Đợt 2:** thêm `@container` vào `<Card>` của `McpTokenCard` và đổi grid form thành `grid gap-3 @[340px]:grid-cols-[1fr_140px]` (bám đúng quy ước `@container` trong `DESIGN.md` `#1081`, `#1196`, `#1256`). Kết quả:
> - `1440×900` (`404px`) và `768×1024` (`670px`): giữ nguyên 2 cột.
> - `1024×768` (`231px`), `375×812` (`293px`), `320×568` (`238px`): xếp 1 cột dễ nhập, không bị bóp hẹp input.

### 6.2. Quy tắc chống tràn ngang từng phần tử

- Mọi wrapper flex/grid trong `McpTokenCard`, `reveal-panel`, `role="tabpanel"` và `mcp-guide-panel` bắt buộc gắn **`min-w-0`**.
- Mọi hàng header có tiêu đề/nhãn + nút hành động (eyebrow + badge, tiêu đề reveal + nút Hiện/Ẩn, nhãn block + nút Copy, hàng token + nút Thu hồi / Xác nhận thu hồi + Huỷ) bắt buộc gắn **`flex-wrap`**.
- **Mã PAT (`mcp-token-secret-value`):** `min-w-[min(100%,11rem)] flex-1 overflow-x-auto rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs` (giữ nguyên hợp đồng test cũ).
- **Server URL (`mcp-antigravity-url-preview`, `mcp-guide-url-preview`):** `block w-full max-w-full overflow-x-auto whitespace-nowrap`.
- **JSON config (`mcp-token-config-preview`, `mcp-antigravity-config-preview`):** `w-full max-w-full overflow-x-auto`.
- **Lệnh CLI (`mcp-antigravity-cli-preview` và bản trong guide):** `w-full max-w-full overflow-x-auto whitespace-pre` (cuộn ngang cục bộ, không cắt giữa flag).
- **Đường dẫn file trong văn bản hướng dẫn** (`~/.gemini/config/mcp_config.json`, `<workspace>/.agents/mcp_config.json`, `~/Library/Application Support/Claude/claude_desktop_config.json`, `%APPDATA%\Claude\claude_desktop_config.json`): gắn **`break-all`** trên thẻ `<code>`.
- **Tên thiết bị 80 ký tự không dấu cách:** giữ `min-w-0 max-w-full truncate font-semibold text-sm` kèm `title={item.name}` (khớp test 7 trong `mcp-token-card.test.tsx`).
- **Tạo/sửa control input:** dùng `<Input>` / `<Select>` có sẵn (`text-base md:text-sm` = 16px trên mobile, tránh iOS Safari tự zoom khi focus).

### 6.3. Token màu, Typography & Spacing (theo `DESIGN.md` & `globals.css`)

| Thành phần UI | Class / Token sử dụng | Ghi chú Light & Dark |
| :--- | :--- | :--- |
| Thẻ ngoài `McpTokenCard` | `Card variant="white"` (`rounded-xl border bg-card p-6 text-card-foreground shadow-sm`) | Tự động đảo màu theo `:root` / `.dark`. |
| Form tạo mã | `rounded-lg border border-border bg-muted/30 p-3` | Nền chìm nhẹ chuẩn neutral. |
| Khung reveal | `rounded-lg border border-border bg-muted/50 p-3` | Tách lớp rõ so với nền card. |
| Khối hướng dẫn thu gọn | `rounded-lg border border-border bg-muted/20 p-3` | Nhẹ hơn khung reveal để phân cấp thị giác rõ. |
| Dải nhấn mạnh *Native Streamable HTTP* | `rounded-md border border-border bg-background px-2.5 py-2` + chấm `bg-success` (`aria-hidden="true"`) | Contrast chữ `text-foreground` > 15:1; chấm emerald đạt ≥ 3:1 trên cả 2 theme. |
| Khung preview secret / URL / JSON / CLI | `border border-input bg-background font-mono` | Ranh giới `--input` đo 4.73:1 (light) / 7.63:1 (dark) ≥ 3:1 (WCAG 1.4.11). |
| `<Tabs>` switcher | Track `bg-muted rounded-lg p-[3px]`, active `bg-background text-foreground shadow-sm dark:border-input dark:bg-input/30` | Theo đúng `DESIGN.md` và `tabs.tsx` hiện có. |
| Chữ phụ / hướng dẫn / TA 403 | `text-muted-foreground` | Light `oklch(0.45 0 0)` đo 7.44:1 trên background, 6.82:1 trên muted. |
| Cảnh báo token hết hạn | `Badge variant="warn"` | Giữ nguyên component hiện có. |
| Nút xác nhận thu hồi | `Button variant="destructive"` | Đỏ `--destructive` **chỉ** dùng cho hành động phá hủy. |
| Typography | `Be Vietnam Pro` (`font-sans`), `Geist Mono Variable` (`font-mono`), `tabular-nums` cho badge `X/10 mã` | Không hard-code hex hay font ngoài scale. |
| Motion | `duration-150` (`--motion-fast`), chỉ `transition-transform` (chevron) / `color, box-shadow` (`Tabs`) | Tuân thủ `DESIGN.md` (≤ 300ms, không entrance animation). |

### 6.4. Accessibility & Điều hướng bàn phím

1. **Thứ tự `Tab`:**
   - Ô `Tên thiết bị` → select `Thời hạn` → nút `Tạo mã kết nối`
   - *(Khi mở reveal)*: nút `Hiện mã`/`Ẩn mã` → `Sao chép mã` → Tab `Claude Desktop` / `Antigravity` → nút copy trong tab đang chọn (`Sao chép cấu hình JSON` hoặc `Sao chép URL` → `Sao chép JSON` → `Sao chép lệnh CLI`) → `Đã lưu, đóng khung này`
   - *(Khi đóng reveal)*: nút `Xem Server URL & hướng dẫn kết nối` → *(nếu mở)* `Sao chép URL`
   - Từng hàng mã đang lưu: nút `Thu hồi` (khi mở xác nhận: `Xác nhận thu hồi` → `Huỷ`).
2. **Semantics `Tabs` & `tabpanel`:**
   - `role="tablist"` + `aria-label="Chọn ứng dụng AI kết nối MCP"`.
   - `role="tab"` + `aria-selected` + `aria-controls="mcp-client-panel-<id>"` + `id="mcp-client-tab-<id>"`.
   - `role="tabpanel"` + `id="mcp-client-panel-<id>"` + `aria-labelledby="mcp-client-tab-<id>"`.
   - Hỗ trợ đầy đủ `ArrowLeft`, `ArrowRight`, `Home`, `End` (chuyển tab + chuyển focus) và `Tab`/`Enter`/`Space`.
3. **Trạng thái toggle:**
   - `mcp-token-toggle-reveal`: gắn `aria-pressed={revealed}`.
   - `mcp-guide-toggle`: gắn `aria-expanded={guideOpen}` và `aria-controls="mcp-setup-guide-panel"`.
4. **Live region duy nhất:** Giữ đúng **1** thẻ `<div aria-live="polite" className="sr-only">{liveStatus}</div>` bên trong `McpTokenCard` (không tạo thêm `aria-live` thứ hai trong tabpanel hoặc guide). Thông báo đủ cho: tạo mã, thu hồi, bật/tắt Hiện mã, và tất cả 5 thao tác copy.
5. **Focus ring & nhãn nút:**
   - Mọi nút/tab/toggle dùng focus ring hệ thống (`focus-visible:ring-[3px] focus-visible:ring-ring/50` / `--focus-ring`), thấy rõ ở cả Light & Dark.
   - Nhãn accessible name của mọi nút copy trong cùng màn hình phân biệt rõ (`"Sao chép mã"`, `"Sao chép URL"`, `"Sao chép JSON"`, `"Sao chép lệnh CLI"`, `"Sao chép cấu hình JSON"`).
   - Icon trang trí (`ChevronDown`) và chấm màu (`bg-success`) bắt buộc gắn `aria-hidden="true"`.

---

## Phần 7 — Bảng tổng hợp `data-testid` & Ma trận tương thích Test

### 7.1. Bảng `data-testid` cũ giữ nguyên 100% (14 mục)

| `data-testid` | Phần tử | Đang được khóa ở |
| :--- | :--- | :--- |
| `mcp-token-name-input` | Input nhập tên thiết bị (1–80 ký tự) | `mcp-token-card.test.tsx:97, 199, 233, 297` |
| `mcp-token-expiry-select` | Select thời hạn (30/90/365/Không hết hạn) | `mcp-token-card.test.tsx:100` |
| `mcp-token-create-btn` | Button submit tạo mã | `mcp-token-card.test.tsx:103, 172, 187, 200, 219, 236, 300` |
| `mcp-token-reveal-panel` | Khung reveal sau khi tạo mã | `mcp-token-card.test.tsx:134` |
| `mcp-token-secret-value` | `<code>` hiển thị PAT (mask/raw) | `mcp-token-card.test.tsx:114, 130, 301` |
| `mcp-token-copy-raw` | Button sao chép PAT thô | `mcp-token-card.tsx:303` (giữ hợp đồng) |
| `mcp-token-copy-json` | Button sao chép JSON Claude Desktop | `mcp-token-card.test.tsx:121` |
| `mcp-token-config-preview` | `<pre>` xem trước JSON Claude Desktop | `mcp-token-card.test.tsx:117, 302` |
| `mcp-token-toggle-reveal` | Button Hiện mã / Ẩn mã (dùng chung) | `mcp-token-card.test.tsx:129` |
| `mcp-token-dismiss-secret` | Button đóng khung reveal & xóa secret khỏi DOM | `mcp-token-card.test.tsx:133` |
| `mcp-token-forbidden-notice` | Khung thông báo TA 403 trung tính | `mcp-token-card.test.tsx:197, 218, 243, 267` |
| `mcp-token-item-${id}` | `<li>` từng mã đang lưu | `mcp-token-card.tsx:387` (giữ hợp đồng) |
| `mcp-token-revoke-${id}` | Button bước 1 thu hồi mã | `mcp-token-card.test.tsx:144, 252, 285` |
| `mcp-token-confirm-revoke-${id}` | Button bước 2 xác nhận thu hồi mã | `mcp-token-card.test.tsx:148, 260, 286` |

### 7.2. Bảng `data-testid` mới đề xuất (15 mục)

| `data-testid` | Phần tử | Mục đích kiểm thử |
| :--- | :--- | :--- |
| `mcp-client-tab-claude-desktop` | `<button role="tab">` | Chuyển sang tab Claude Desktop (mặc định `aria-selected="true"`). |
| `mcp-client-tab-antigravity` | `<button role="tab">` | Chuyển sang tab Antigravity. |
| `mcp-client-panel-claude-desktop` | `<div role="tabpanel">` | Khung nội dung cấu hình & hướng dẫn Claude Desktop. |
| `mcp-client-panel-antigravity` | `<div role="tabpanel">` | Khung nội dung cấu hình & hướng dẫn Antigravity. |
| `mcp-antigravity-native-badge` | `<div>` dải thông tin | Kiểm chứng hiển thị ưu điểm *"Không cần Node.js / `mcp-remote`"*. |
| `mcp-antigravity-url-preview` | `<code>` | Kiểm chứng Server URL luôn hiển thị đầy đủ kể cả khi đang ẩn mã. |
| `mcp-antigravity-copy-url` | `<button>` | Kiểm chứng sao chép Server URL (không chứa token). |
| `mcp-antigravity-config-preview` | `<pre>` | Kiểm chứng JSON `serverUrl` + `headers.Authorization` bị che mặc định và hiện khi toggle. |
| `mcp-antigravity-copy-json` | `<button>` | Kiểm chứng sao chép JSON Antigravity lấy **token thật**. |
| `mcp-antigravity-cli-preview` | `<pre>` | Kiểm chứng lệnh `agy mcp add` bị che mặc định và hiện khi toggle. |
| `mcp-antigravity-copy-cli` | `<button>` | Kiểm chứng sao chép lệnh CLI lấy **token thật**. |
| `mcp-guide-toggle` | `<button aria-expanded>` | Kiểm chứng đóng/mở khối hướng dẫn khi chưa mở reveal và ẩn khi mở reveal. |
| `mcp-guide-panel` | `<div>` | Khung hướng dẫn / Server URL thu gọn cho giáo viên đã có mã sẵn. |
| `mcp-guide-url-preview` | `<code>` | Server URL trong khối thu gọn. |
| `mcp-guide-copy-url` | `<button>` | Sao chép Server URL từ khối thu gọn. |

### 7.3. Ma trận ảnh hưởng test hiện có & test mới cần thêm ở Đợt 2

| File test | Ảnh hưởng | Chi tiết |
| :--- | :--- | :--- |
| `apps/web/src/components/profile/mcp-token-card.test.tsx` | **Cập nhật 2 dòng** + thêm test mới | - **Dòng 239:** đổi chuỗi kỳ vọng toast 403 tạo mã từ `"Tài khoản của bạn không có quyền tạo mã kết nối Claude Desktop."` → `"Tài khoản của bạn không có quyền tạo mã kết nối MCP."`.<br>- **Dòng 263:** đổi chuỗi kỳ vọng toast 403 thu hồi mã từ `"Tài khoản của bạn không có quyền quản lý mã kết nối Claude Desktop."` → `"Tài khoản của bạn không có quyền quản lý mã kết nối MCP."`.<br>- **Các test còn lại:** pass 100% nguyên trạng (nhờ tab mặc định là `Claude Desktop`).<br>- **Test case cần bổ sung Đợt 2:** chuyển tab `Antigravity` → xác nhận dải `mcp-antigravity-native-badge`, Server URL không bị mask, JSON & CLI mask mặc định → copy URL/JSON/CLI (JSON & CLI phải chứa `rawToken`) → toggle `Hiện mã` đồng bộ cả JSON & CLI → điều hướng bàn phím `ArrowRight`/`ArrowLeft`/`Home`/`End` trên `<Tabs>` → mở/đóng `mcp-guide-toggle` và xác nhận guide tự ẩn khi `mcp-token-reveal-panel` mở, tự ẩn trên 403/loading/error → ghi nhớ tab đang chọn khi đóng reveal rồi tạo mã tiếp → kiểm tra class `overflow-x-auto`/`max-w-full` trên URL/JSON/CLI ở tên thiết bị 80 ký tự. |
| `apps/web/src/routes/_auth/profile.test.tsx` | **0 thay đổi** | Mock `McpTokenCard` giữ nguyên; không khóa chuỗi `lead`. |
| `apps/web/src/components/ui/tabs-scroll.test.tsx` | **0 thay đổi** | Các prop mới trên `Tabs` đều optional, tương thích ngược 100%. |
| `apps/e2e/specs/profile.spec.ts` | **0 thay đổi** | Không kiểm tra nội dung `McpTokenCard`. |

---

## Phần 8 — Checklist kiểm thử trực quan & QA Gate cho Đợt 3

Bám sát `REVIEW.md` trước khi ship PR:

### Viewports & Tràn ngang
- [ ] **`1440×900`:** Cột phải `1fr` cân đối dưới `BankLinkPanel`; form tạo mã 2 cột; 2 tab nằm 1 hàng; không tràn ngang trang (`scrollWidth <= clientWidth`).
- [ ] **`1024×768`** *(edge case `lg:` min với sidebar mở)*: Form tạo mã tự xếp 1 cột nhờ `@container` (ô Tên thiết bị không bị bóp hẹp); `<Tabs>` cuộn ngang nội bộ nếu cần, không tràn ngang trang.
- [ ] **`768×1024`:** Xếp 1 cột; form 2 cột; URL/JSON/CLI đọc thoáng, không chữ cắt/chồng.
- [ ] **`375×812`:** Xếp 1 cột; form 1 cột; 2 tab nằm gọn 1 hàng; không tràn ngang, input không gây zoom iOS.
- [ ] **`320×568` (reflow):** Không horizontal scroll cấp trang; URL/JSON/CLI/secret cuộn ngang nội bộ; đường dẫn file bẻ dòng bằng `break-all`; eyebrow `"Kết nối AI (MCP)"` và badge `"10/10 mã"` vẫn gọn đẹp (tự wrap sạch nếu font lớn).

### Light / Dark & Token màu
- [ ] Chụp screenshot cả **Light (mặc định)** và **Dark** tại `1440×900` và `375×812` (thêm `768×1024`) cho 4 trạng thái:
  1. Mặc định (có mã sẵn, guide thu gọn đang đóng).
  2. Đang mở khối hướng dẫn thu gọn (`mcp-guide-panel`).
  3. Đang mở reveal — tab **Claude Desktop** (mask + reveal).
  4. Đang mở reveal — tab **Antigravity** (mask + reveal).
- [ ] Kiểm độ tương phản focus ring (`--focus-ring` / `ring-ring/50`), viền `--input` của ô URL/JSON/CLI và chấm `bg-success` ở cả 2 theme.
- [ ] Xác nhận không có hex cứng hoặc class màu ngoài token (`DESIGN.md`); đỏ `--destructive` chỉ xuất hiện ở nút `"Xác nhận thu hồi"`.

### Hành vi Mask / Copy & Trạng thái đặc biệt
- [ ] Mặc định sau khi tạo mã: PAT, JSON Claude Desktop, JSON Antigravity và lệnh CLI đều **che token**; **Server URL** luôn hiển thị đầy đủ.
- [ ] Bấm `Hiện mã`: đồng bộ lộ `rawToken` trên PAT, JSON (cả 2 tab) và lệnh CLI; bấm `Ẩn mã`: che lại đồng loạt.
- [ ] Bấm copy ở trạng thái **đang che**: JSON Claude Desktop, JSON Antigravity và lệnh CLI đều chép **`rawToken` thật**; copy URL chỉ chép URL sạch.
- [ ] Đạt `10/10 mã`: nút tạo mã `disabled`, vẫn mở được `mcp-guide-toggle` để lấy Server URL & hướng dẫn Antigravity.
- [ ] Empty state `0/10 mã`: copy nhắc cả Claude Desktop & Google Antigravity.
- [ ] TA `403`: hiển thị `mcp-token-forbidden-notice` trung tính (không `text-destructive`), ẩn form, badge, guide và danh sách mã.
- [ ] Tên thiết bị 80 ký tự không dấu cách + xác nhận thu hồi 2 bước (`Xác nhận thu hồi` / `Huỷ`): cắt `truncate` có `title`, nút wrap sạch không đè chữ.

### Bàn phím & Accessibility
- [ ] Đi xuyên suốt bằng `Tab`/`Shift+Tab`, kích hoạt toggle/button bằng `Enter`/`Space`.
- [ ] Trên `<Tabs>`: `ArrowRight`/`ArrowLeft`/`Home`/`End` chuyển tab đúng và mang focus theo nút tab active.
- [ ] Kiểm `aria-selected`, `aria-controls`, `role="tabpanel"`, `aria-labelledby`, `aria-pressed` (`mcp-token-toggle-reveal`), `aria-expanded` (`mcp-guide-toggle`).
- [ ] Xác nhận chỉ tồn tại **1** vùng `aria-live="polite"` trong `McpTokenCard`.

### Gates kiểm tra tự động (Đợt 2–3)
- [ ] `pnpm design:compare` (exit 0) kèm screenshot 3 viewport (`1440×900`, `768×1024`, `375×812`) + 2 theme trong PR.
- [ ] `pnpm --filter web test`
- [ ] `pnpm check`
- [ ] `pnpm run check-types`
