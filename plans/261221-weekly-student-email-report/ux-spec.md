# UX Spec — Báo cáo học tập hằng tuần của từng học viên gửi email giáo viên mỗi Thứ 7

> **Trạng thái:** Bản đề xuất Đợt 1 (UX) — sẵn sàng đối chiếu với PO (Thảo) và Architect (Khoa)  
> **Worktree:** `/data/projects/teacher-os-feat-weekly-student-email-report` (nhánh `feat/weekly-student-email-report`, nền `origin/develop @ 683b8f80` — đã gồm PR #1325 thống kê dạng bài)  
> **Lưu ý đồng bộ:** Tại thời điểm lập tài liệu, thư mục `plans/261221-weekly-student-email-report/` chưa có `po-spec.md` (Thảo) và `architecture.md` (Khoa). Toàn bộ đề xuất nghiệp vụ, công thức gắn nhãn và contract API trong tài liệu này đi kèm mặc định UX hợp lý và được liệt kê đầy đủ tại [Phần 6](#6-điểm-cần-đối-chiếu-với-po-thảo-và-architect-khoa) để chốt trước khi Dev triển khai.  
> **Bảo mật PII:** Toàn bộ wireframe, ví dụ cấu hình, lịch sử và email mẫu trong đặc tả này **chỉ sử dụng địa chỉ giả lập `teacher@example.com` và tên học viên mẫu** (`Nguyễn Minh An`, `Trần Gia Bảo`, `Lê Thu Hà`, `Phạm Khánh Linh`). Tuyệt đối không đưa email thật của giáo viên hoặc dữ liệu học viên thật vào spec, fixture tĩnh hay wireframe.

---

## 0. Tổng quan & Căn cứ thiết kế từ codebase

### Mục tiêu trải nghiệm

Giúp giáo viên nắm bức tranh học tập hằng tuần của **từng học viên đang học** vào mỗi cuối tuần (Thứ 7, múi giờ Việt Nam `Asia/Ho_Chi_Minh`, UTC+7) mà không phải mở lẻ từng hồ sơ lớp/học viên:

1. **Cấu hình tự động Thứ 7 (per-org):** Bật/tắt lịch gửi tự động, chọn email nhận riêng cho tổ chức (có gợi ý & fallback từ email chủ/giáo viên tổ chức), chọn giờ gửi Thứ 7 (mặc định `18:00` giờ VN) và chế độ đóng gói email.
2. **Xem trước báo cáo tuần hiện tại:** Quét nhanh 4 chỉ số tổng quan, lọc nhanh học viên `Cần chú ý` / theo lớp / theo tên, xem chi tiết từng học viên (chuyên cần, bài tập & Self Study Plan, top dạng bài hay sai từ PR #1325) và xem thử khung email HTML thực tế trong sandbox.
3. **Gửi báo cáo ngay:** Hộp xác nhận minh bạch (email đích, kỳ báo cáo, chế độ gửi, số học viên) trước khi kích hoạt gửi thủ công.
4. **Lịch sử gửi báo cáo tuần:** Tra cứu các lần gửi Tự động / Thủ công, trạng thái gửi, lỗi rút gọn đã sanitize (nếu có) và thao tác Gửi lại an toàn.

### Nguồn codebase đã đối chiếu thực tế

| File trong worktree | Quy ước / chi tiết tái sử dụng |
| --- | --- |
| `DESIGN.md` | Neutral oklch (`Light` mặc định `:root`, `.dark` override), Be Vietnam Pro + Geist Mono (`tabular-nums`), motion `150ms` `cubic-bezier(0.28,0,0.22,1)`, không entrance choreography, nút chính = `--primary` (mực), trạng thái chỉ dùng 3 màu `--success` / `--warn` / `--destructive` kèm chữ hoặc chấm màu. |
| `packages/ui/src/styles/globals.css` | Token màu Light/Dark (`--muted-foreground` `0.45` AA 7.44:1 trên trắng, `--input` `0.556` ≥ 3:1 light / `0.708` dark, `--success`, `--warn`, `--destructive`, bản `*-soft`, `--focus-ring`). |
| `REVIEW.md` | Viewports `1440×900`, `768×1024`, `375×812` + reflow `320px`; Light + Dark; bộ lọc gập được dưới `lg`; đồng bộ URL; debounce `300ms`; đúng 1 `aria-live="polite"`; badge đếm `aria-hidden="true"`; focus ring rõ ở cả 2 theme. |
| `apps/web/src/routes/_auth/analytics.tsx` & `analytics.test.tsx` | Route `/analytics` (PR #1325), `validateAnalyticsSearch` dùng `parseStatsFilterSearch`. Test hiện assert `heading` `"Thống kê dạng bài"` ở trạng thái mặc định không query param. |
| `apps/web/src/routes/_auth/notifications/index.tsx` | Màn **Nhật ký gửi thông báo (Email & In-app)** cho học viên; có mẫu `formatDeliveryError`, bảng cuộn ngang trong wrapper, modal khóa đóng khi mutation pending, phân trang `?page=` server-side. |
| `apps/web/src/components/notifications/notification-detail-dialog.tsx` | Mẫu dialog hiển thị chi tiết email/thông báo, định dạng giờ VN `Asia/Ho_Chi_Minh`. |
| `apps/web/src/lib/notification-error.ts` | Quy ước cắt ngắn lỗi gửi `≤ 80` ký tự kèm `title` xem đầy đủ (tái dùng tinh thần sanitize cho lịch sử báo cáo tuần). |
| `apps/web/src/routes/_auth/reports.tsx` & `apps/web/src/lib/features.ts` | `/reports` đang bị ẩn sau cờ `PARENT_REPORTS_ENABLED = false` cho báo cáo phụ huynh Zalo OA — **giữ nguyên tuyệt đối, không mở cờ, không tái sử dụng route**. |
| `apps/web/src/routes/_auth/profile.tsx` | Hồ sơ cá nhân giáo viên (tên, avatar, Google, ngân hàng học phí, MCP token) — không phù hợp đặt báo cáo học vụ cấp tổ chức & danh sách học viên. |
| `apps/web/src/components/layout/sidebar.tsx` & `app-shell.tsx` | `TEACHER_NAV` đang có **20 mục** hiển thị (`21` tính cả `/reports` đang tắt), `FINANCE_NAV_KEY_MAP`, `ACTIVE_KEY_BY_PREFIX`, `ROUTE_CRUMBS` đã có `"/_auth/analytics": ["Thống kê"]`. `basepath: "/teacher"` trong `apps/web/src/main.tsx`. |
| `apps/web/src/components/ui/tabs.tsx` | Segmented `<Tabs>` hỗ trợ `ArrowLeft`/`ArrowRight`/`Home`/`End`, `aria-selected`, `aria-controls`, `focus-visible:ring-[3px]`. |
| `apps/web/src/components/ui/modal.tsx` & `confirm-dialog.tsx` | `<Modal size="md" | "lg" | "xl" scrollableBody>` có focus trap `Tab`/`Shift+Tab`, stack `Escape`, restore focus khi đóng và guard `pointerdown` trên overlay. |
| `packages/ui/src/components/web-kit/card.tsx` & `field.tsx` | `Card` (`rounded-xl border bg-card shadow-sm p-6`), `StatCard` (DOM: số trước → nhãn sau → `sub?`), `Input`/`Field` (`text-base md:text-sm` chống iOS zoom, `aria-invalid`, `role="alert"`), `Select` (`.select-chevron pr-9` — **không truyền `px-*`/`p-*`**). |
| `apps/admin/src/components/feedback/feedback-rules-panel.tsx` | Pattern nút switch `role="switch"` (`h-6 w-11 rounded-full`, `border-primary bg-primary` khi bật, `border-input bg-muted` khi tắt, `focus-visible:shadow-[var(--focus-ring)]`). |
| `packages/api/src/email-html.ts` & `class-opening-email.ts` | Khung email chuẩn `renderBrandedEmailShell` (table-based, inline styles, `EMAIL_FONT_STACK`, `DEFAULT_BRAND_NAME`, `escapeEmailHtml`, `sanitizeSingleLine`, `isSafeEmailUrl`, Dark mode `@media (prefers-color-scheme: dark)` + `[data-ogsc]`). |
| `apps/server/src/lib/notifications/org-mail-sender.ts` | `resolveOrgMailSender` lấy tên org và email chủ/giáo viên sớm nhất (`role IN ("teacher", "owner")`) làm gợi ý/fallback email nhận báo cáo. |
| `apps/server/src/lib/scheduled.ts` | Cron trigger duy nhất `*/10 * * * *` (giữ dưới giới hạn 5 cron Cloudflare Workers Free); các tác vụ email chạy **trước** `runRecordingSyncCron` để tránh tải video nặng hủy job gửi mail. |
| `packages/auth/src/role.ts` | Hệ vai trò tổ chức (`teacher`, `owner`, `admin`, `class_teacher`, `ta`) và helper allowlist độc lập (`canAccessFinance`, `canReadAnalytics`, ...). |

---

## 1. Phân tích & Chốt điểm vào UI tự nhiên nhất

### So sánh 3 phương án đặt điểm vào

| Tiêu chí | Phương án A: Tab trong `/notifications` (`Nhật ký thông báo`) | Phương án B: Tab thứ 2 trong `/analytics` (`Thống kê`) **(Khuyến nghị)** | Phương án C: Mục Sidebar riêng (`/weekly-reports`) |
| --- | --- | --- | --- |
| **Mental model giáo viên** | Thấp — `/notifications` là nơi hậu kiểm nhật ký gửi cho **học viên** (mời lớp, trả điểm, học phí, đổi lịch). Giáo viên muốn xem tổng kết học tập cuối tuần sẽ không tìm vào nhật ký sự cố gửi mail. | **Cao nhất** — `/analytics` là trung tâm theo dõi chất lượng học tập; giáo viên xem xong dạng bài hay sai của tuần có thể chuyển ngay sang tab **Báo cáo email tuần** để xem trước & cấu hình gửi tổng hợp. | Trung bình — dễ thấy trên menu nhưng dễ gây hiểu lầm với mục `"Báo cáo"` (`/reports`, báo cáo phụ huynh Zalo OA) khi mở lại cờ `PARENT_REPORTS_ENABLED`. |
| **Độ sạch điều hướng (Sidebar)** | Không tăng số mục Sidebar. | **Không tăng số mục Sidebar** (giữ nguyên 20 mục hiển thị; tái dùng pattern 2 tab quen thuộc như `/vocab`: `Bộ từ vựng` \| `Tiến độ`). | Tăng lên 21 mục hiển thị; không xứng đáng chiếm slot điều hướng hằng ngày cho tác vụ xem/cấu hình 1 lần mỗi tuần. |
| **Liên kết dữ liệu PR #1325** | Tách rời khỏi thống kê dạng bài; phải chuyển route mới soi được lỗi. | **Liền mạch ngay trong 1 route** — tái dùng trực tiếp insight top dạng bài hay sai trong tuần của PR #1325. | Rời khỏi hub `/analytics`, lặp ngữ cảnh phân tích học tập ở 2 nơi. |
| **Tách biệt filter & phân trang** | Kém — `/notifications` đã có `q`, `event`, `status`, `page` riêng cho log học viên; nhét thêm config + preview thẻ học viên + history riêng làm loãng URL. | Sạch — tab mặc định `Thống kê dạng bài` giữ nguyên URL không có `?tab=`; tab 2 dùng riêng `?tab=weekly-report` và dọn sạch query của tab cũ khi chuyển. | Sạch nhưng tốn thêm route mới, `ROUTE_CRUMBS`, `ACTIVE_KEY_BY_PREFIX` và test sidebar. |
| **Tác động tới `/reports` (`PARENT_REPORTS_ENABLED`)** | Không đụng. | **Không đụng** — giữ nguyên cờ `PARENT_REPORTS_ENABLED = false` và route `/reports` cho báo cáo phụ huynh Zalo OA. | Không đụng về code nhưng **trùng ngữ nghĩa nhãn** `"Báo cáo"` trên Sidebar. |
| **Phù hợp phân quyền** | Nhật ký thông báo không gắn ngữ cảnh học vụ. | `analytics` **không** nằm trong `FINANCE_NAV_KEY_MAP` nên mọi vai trò giảng dạy đều mở được trang để xem báo cáo; chỉ các thao tác sửa cấu hình / gửi email bị khóa theo allowlist riêng. | Cần quản lý thêm điều kiện hiển thị nav riêng. |

### Quyết định chốt: Phương án B — Tab thứ 2 trong `/analytics`

Nâng route `/analytics` (`Thống kê`) thành hub học vụ gồm 2 tab `<Tabs>`:

| Tab | ID | Nhãn hiển thị | URL | `<h1>` (`PageHead title`) |
| --- | --- | --- | --- | --- |
| Tab 1 *(mặc định)* | `question-types` | `Thống kê dạng bài` | `/analytics` *(không gắn `?tab=`)* | **`Thống kê dạng bài`** *(giữ nguyên 100%)* |
| Tab 2 | `weekly-report` | `Báo cáo email tuần` | `/analytics?tab=weekly-report` | **`Báo cáo học tập hằng tuần`** |

### Tác động điều hướng, URL Search Params & tương thích ngược

1. **Không sửa `sidebar.tsx` và `app-shell.tsx`:**
   - Giữ nguyên `TEACHER_NAV` nhóm `IELTS` (`Bài tập`, `Chấm bài`, `Từ vựng`, `Thống kê`).
   - Giữ nguyên `FINANCE_NAV_KEY_MAP` (không thêm `"analytics"`).
   - Giữ nguyên `PARENT_REPORTS_ENABLED = false` trong `apps/web/src/lib/features.ts` và toàn bộ `apps/web/src/routes/_auth/reports.tsx`.
   - Giữ nguyên `ROUTE_CRUMBS["/_auth/analytics"] = ["Thống kê"]` và `ROUTE_CRUMBS["/_auth/analytics/"] = ["Thống kê"]`.
   - Mục `"Thống kê"` trên `⌘K` không đổi.
2. **Bảo toàn 100% test & deep-link hiện có:**
   - Khi `tab` vắng mặt (hoặc giá trị không hợp lệ rơi về mặc định `"question-types"`), `/analytics` render chính xác `<h1>` `"Thống kê dạng bài"` và bộ lọc cũ — **bảo toàn nguyên vẹn** `apps/web/src/routes/_auth/analytics.test.tsx` (đang `findByRole("heading", { name: "Thống kê dạng bài" })`) và các link quay về từ `/grading/$attemptId?from=analytics`.
3. **Contract `validateAnalyticsSearch` mở rộng (giữ helper thuần ngoài file route nếu cần tuân thủ `code-splitting-guard.test.ts`):**
   - `tab?: "weekly-report"` — mặc định `"question-types"` lược khỏi URL.
   - **Khi `tab === undefined` (`question-types`):** giữ nguyên 100% params cũ: `period`, `skill`, `mode`, `sortBy`, `metric`, `classId`, `studentId`.
   - **Khi `tab === "weekly-report"`:**
     | Param | Kiểu / Giá trị hợp lệ | Mặc định *(bỏ khỏi URL)* | Hành vi |
     | --- | --- | --- | --- |
     | `tab` | `"weekly-report"` | — | Bắt buộc có khi ở tab 2 |
     | `filter` | `"attention"` | `"all"` | Lọc nhanh học viên Cần chú ý |
     | `classId` | chuỗi ID `1..128` ký tự | `""` (`Tất cả lớp`) hoặc `"unassigned"` *(nếu có HV chưa xếp lớp)* | Lọc theo lớp trong danh sách xem trước |
     | `q` | chuỗi tìm tên `1..100` ký tự | `""` | Debounce **`300ms`** rồi mới đẩy lên URL (`REVIEW.md`) |
     | `historyPage` | số nguyên `>= 2` | `1` | Phân trang server-side bảng lịch sử gửi |
   - **Chuyển tab:** dùng `navigate({ to: "/analytics", search, replace: true, resetScroll: false })`, **dọn sạch** toàn bộ params đặc thù của tab cũ (`period`/`skill`/`mode`/`sortBy`/`metric`/`studentId` khi sang `weekly-report`; `filter`/`q`/`historyPage` khi về `question-types`).
4. **Đường dẫn liên kết từ Email về Teacher OS:** `apps/web/src/main.tsx` khai báo `basepath: "/teacher"`, vì vậy mọi link tuyệt đối trong email phải mang tiền tố `/teacher`:
   - Mở trang cấu hình & báo cáo tuần: `${teacherOrigin}/teacher/analytics?tab=weekly-report`
   - Mở hồ sơ học viên: `${teacherOrigin}/teacher/students/${studentId}`
   - Mở thống kê dạng bài 7 ngày của học viên: `${teacherOrigin}/teacher/students/${studentId}?tab=stats&period=7d`

---

## 2. Thiết kế chi tiết các khu vực UI

### Ánh xạ Token Design v2 (Light mặc định + Dark)

Mọi component dùng semantic token trong `packages/ui/src/styles/globals.css`, **không hard-code mã hex** trong app web.

| Vai trò UI | Class / Token Tailwind | Light (`:root`) | Dark (`.dark`) | Ghi chú tương phản |
| --- | --- | --- | --- | --- |
| Nền trang | `bg-background` | `oklch(1 0 0)` | `oklch(0.145 0 0)` | Light là mặc định |
| Nền Card / Modal | `bg-card border-border shadow-sm` | `oklch(1 0 0)` | `oklch(0.205 0 0)` | `rounded-xl border` |
| Nền chìm (segmented, banner phụ) | `bg-muted` | `oklch(0.97 0 0)` | `oklch(0.269 0 0)` | Không dùng đơn độc làm selected state |
| Chữ chính | `text-foreground` | `oklch(0.145 0 0)` | `oklch(0.985 0 0)` | — |
| Chữ phụ / metadata | `text-muted-foreground` | `oklch(0.45 0 0)` | `oklch(0.708 0 0)` | Light `7.44:1` trên trắng, `6.82:1` trên muted |
| Viền input / select / switch tắt | `border-input` | `oklch(0.556 0 0)` | `oklch(0.708 0 0)` | WCAG 1.4.11 (`4.73:1` light / `7.63:1` dark) |
| Nút chính / switch bật / chip chọn | `bg-primary text-primary-foreground border-primary` | `oklch(0.205 0 0)` / `0.985` | `oklch(0.922 0 0)` / `0.205` | Mực đậm trên light, sáng trên dark |
| Trạng thái tốt (`Đã gửi`, `Ổn định`) | `border-success/40 bg-success-soft text-foreground` + chấm `bg-success` | `--success: 0.42 0.12 165.6` | `0.765 0.177 163.223` | Chữ luôn `text-foreground` để giữ AA ≥ 4.5:1 |
| Trạng thái cảnh báo (`Đang gửi`, `Một phần`, fallback) | `border-warn/50 bg-warn-soft text-foreground` + chấm `bg-warn` | `--warn: 0.555 0.163 48.998` | `0.828 0.189 84.429` | Không dùng chữ màu warn đơn độc trên nền tint |
| Trạng thái lỗi / Cần chú ý (`Lỗi gửi`, `Cần chú ý`) | `border-destructive/40 bg-destructive-soft text-foreground` + chấm `bg-destructive` | `--destructive: 0.577 0.245 27.325` | `0.704 0.191 22.216` | Viền trái `border-l-[3px] border-l-destructive` trên thẻ HV Cần chú ý |
| Focus ring | `focus-visible:shadow-[var(--focus-ring)]` | `0 0 0 2px bg, 0 0 0 4px ring` | Tự đổi theo `.dark` | Input dùng `focus-visible:ring-[3px] ring-ring/50` |

### Typography, Spacing & Motion

- Font: `Be Vietnam Pro` cho UI; `Geist Mono Variable` + `tabular-nums` cho mọi số liệu KPI, tỷ lệ `%`, kích thước email (`KB`), ngày giờ chạy kế tiếp và phân trang.
- Input/Select: `text-base md:text-sm` (`16px` mobile, chặn iOS Safari tự zoom).
- Nút thao tác chính trên mobile: tối thiểu `min-h-10` (mục tiêu vùng chạm `≥ 40–44px` với nút icon/cạnh nhau).
- Chuyển trạng thái (switch, hover, xoay chevron): `150ms cubic-bezier(0.28,0,0.22,1)`; `motion-reduce:animate-none` cho skeleton.

---

### Wireframe 3 Viewport (`1440×900`, `768×1024`, `375×812`)

#### Desktop `1440×900` (nội dung trong `AppShell` `sidebar-07`, `max-w-7xl`)

```text
┌──────────────────────────────────────────────────────────────────────────────────┐
│ [Thống kê]                                                          [⌘K] [☾]    │
├──────────────────────────────────────────────────────────────────────────────────┤
│ Báo cáo học tập hằng tuần                                   [Gửi báo cáo ngay]   │
│ Tự động gửi tổng hợp tiến độ từng học viên cho giáo viên vào mỗi Thứ 7.          │
│                                                                                  │
│ ┌───────────────────────────────────────┐                                        │
│ │  Thống kê dạng bài  │ Báo cáo email*  │   ← <Tabs> segmented (bg-muted)        │
│ └───────────────────────────────────────┘                                        │
│                                                                                  │
│ ┌── Cấu hình gửi tự động Thứ 7 ────────────────────────────────────────────────┐ │
│ │ Tự động gửi mỗi Thứ 7    ● Đang bật · Thứ 7 18:00       [●───] Đang bật      │ │
│ │                                                                              │ │
│ │ Email nhận báo cáo (tổ chức)   │ Giờ gửi Thứ 7 (giờ VN) │ Chế độ đóng gói    │ │
│ │ [teacher@example.com         ] │ [18:00 (Khuyến nghị)▾] │ [1 email tổng hợp▾]│ │
│ │ Để trống để dùng mặc định:     │ Khung giờ Việt Nam     │ Tự chia phần nếu   │ │
│ │ teacher@example.com            │ (UTC+7)                │ > 85 KB (Gmail)    │ │
│ │ ──────────────────────────────────────────────────────────────────────────── │ │
│ │ Lần gửi tự động kế tiếp: Thứ 7, 26/12/2026 lúc 18:00 (CN 20/12 – T7 26/12)   │ │
│ │                                                [Hoàn tác] [Lưu cấu hình]     │ │
│ └──────────────────────────────────────────────────────────────────────────────┘ │
│                                                                                  │
│ Xem trước báo cáo tuần  [CN 20/12 – T7 26/12/2026]  [Xem khung email] [Làm mới]  │
│ ┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐ ┌───────────────┐ │
│ │ 24               │ │ 3                │ │ 41               │ │ 46 / 52       │ │
│ │ Học viên đang học│ │ Cần chú ý        │ │ Bài đã nộp tuần  │ │ Chuyên cần    │ │
│ │ 21 có hoạt động  │ │ 2 quá hạn·1 vắng │ │ 5 quá hạn chưa   │ │ 4 trễ · 2 vắng│ │
│ └──────────────────┘ └──────────────────┘ └──────────────────┘ └───────────────┘ │
│                                                                                  │
│ ┌── Bộ lọc danh sách xem trước (chỉ lọc trên màn hình) ───────── [Xóa bộ lọc] ─┐ │
│ │ [Tất cả 24] [Cần chú ý* 3]  │  [Tất cả lớp ▾]  │  [Tìm tên học viên…       ] │ │
│ └──────────────────────────────────────────────────────────────────────────────┘ │
│                                                                                  │
│ ┌▌Nguyễn Minh An · IELTS 6.5 Tối · Target 6.5                  [● Cần chú ý]   ┐ │
│ │ Lý do: 2 bài quá hạn · Vắng không bù 1 buổi tuần này                          │ │
│ │ Chuyên cần tuần        │ Bài tập & Self Study Plan  │ Top dạng bài hay sai    │ │
│ │ 1/2 buổi có mặt        │ 1/3 bài đã nộp (2 quá hạn) │ • TF/NG (Reading)       │ │
│ │ 1 vắng không bù        │ SSP: 4/6 bài · 1 chờ chấm  │   6/10 chưa đúng (60%)  │ │
│ │                        │ Điểm mới: 6.0 (Reading)    │ • Matching (Listening)  │ │
│ │                        │                            │   3/8 chưa đúng (37,5%) │ │
│ │                                        [Hồ sơ học viên]  [Thống kê dạng bài →] │ │
│ └──────────────────────────────────────────────────────────────────────────────┘ │
│ ┌ Trần Gia Bảo · IELTS Foundation · Target 5.5                  [● Ổn định]    ┐ │
│ │ ...                                             [Xem thêm học viên (còn 9)]    │ │
│ └──────────────────────────────────────────────────────────────────────────────┘ │
│                                                                                  │
│ Lịch sử gửi báo cáo tuần                                                         │
│ ┌──────────────────────────────────────────────────────────────────────────────┐ │
│ │ Thời gian gửi │ Kỳ báo cáo    │ Nguồn   │ Email nhận          │ HV │TT │ ... │ │
│ │ 19/12 18:01   │ 13/12 – 19/12 │ Tự động │ teacher@example.com │ 24 │●  │     │ │
│ │ 12/12 18:04   │ 06/12 – 12/12 │ Thủ công│ teacher@example.com │ 22 │✕  │↺ Gửi│ │
│ └──────────────────────────────────────────────────────────────────────────────┘ │
│ Trang 1 / 2 · 12 lượt gửi                              [Trang trước] [Trang sau] │
└──────────────────────────────────────────────────────────────────────────────────┘
```

#### Tablet `768×1024`

- Header `<PageHead>` giữ title + nút **`Gửi báo cáo ngay`** cùng hàng (xuống dòng gọn nếu hẹp).
- Card **Cấu hình gửi tự động**: lưới `md:grid-cols-2` (`Email nhận báo cáo` chiếm trọn hàng trên `md:col-span-2`, `Giờ gửi` + `Chế độ đóng gói` chia 2 cột bên dưới).
- Hàng **4 KPI**: lưới `grid-cols-2 gap-3`.
- **Bộ lọc xem trước**: dưới `lg` (`< 1024px`) **mặc định gập** thành 1 nút accordion `Bộ lọc [N]` kèm chuỗi tóm tắt ngắn (theo `REVIEW.md`).
- **Thẻ học viên**: Tầng 2 (`@md:grid-cols-3`) chia 3 cột hoặc tự rơi 1 cột khi bề rộng container thẻ hẹp (`@container`); 2 deep-link căn phải cùng hàng.
- **Lịch sử gửi (`>= md`)**: vẫn giữ `DataTable` trong wrapper `overflow-x-auto` (có thể cuộn ngang nhẹ nội bộ bảng nếu email dài, không bao giờ cuộn ngang toàn trang).

#### Mobile `375×812` *(và reflow `320px`)*

```text
┌──────────────────────────────────┐
│ [☰] Thống kê               [☾]   │
├──────────────────────────────────┤
│ Báo cáo học tập hằng tuần        │
│ Tự động gửi tiến độ mỗi Thứ 7.   │
│ [       Gửi báo cáo ngay       ] │ ← full-width min-h-10
│                                  │
│ [Thống kê dạng bài|Báo cáo emai▸]│ ← overflow-x-auto no-scrollbar
│                                  │
│ ┌─ Cấu hình tự động Thứ 7 ─────┐ │
│ │ Tự động gửi mỗi Thứ 7  [●──] │ │
│ │ ● Đang bật · Thứ 7 18:00     │ │
│ │ Email nhận báo cáo           │ │
│ │ [teacher@example.com       ] │ │ ← text-base (16px)
│ │ Giờ gửi Thứ 7 (giờ VN)       │ │
│ │ [18:00 (Khuyến nghị)      ▾] │ │
│ │ Chế độ đóng gói email        │ │
│ │ [1 email tổng hợp         ▾] │ │
│ │ Kế tiếp: T7, 26/12 lúc 18:00 │ │
│ │ [       Lưu cấu hình       ] │ │
│ └──────────────────────────────┘ │
│                                  │
│ Xem trước báo cáo tuần           │
│ [CN 20/12 – T7 26/12/2026]       │
│ [Xem khung email]  [Làm mới]     │
│                                  │
│ ┌──────────────┐ ┌─────────────┐ │ ← 375px: 2 cột
│ │ 24           │ │ 3           │ │   320px: 1 cột
│ │ HV đang học  │ │ Cần chú ý   │ │   (min-[360px]:grid-cols-2)
│ └──────────────┘ └─────────────┘ │
│ ┌──────────────┐ ┌─────────────┐ │
│ │ 41           │ │ 46 / 52     │ │
│ │ Bài nộp tuần │ │ Chuyên cần  │ │
│ └──────────────┘ └─────────────┘ │
│                                  │
│ [ Filter  Bộ lọc (1)         ▾ ] │ ← gập mặc định < lg
│                                  │
│ ┌▌Nguyễn Minh An     [● Chú ý] ┐ │ ← 1 cột xếp dọc
│ │ IELTS 6.5 Tối · Target 6.5   │ │
│ │ Lý do: 2 bài quá hạn · Vắng  │ │
│ │ Chuyên cần: 1/2 buổi (1 vắng)│ │
│ │ Bài tập: 1/3 nộp · 2 quá hạn │ │
│ │ SSP: 4/6 · 1 chờ chấm        │ │
│ │ Hay sai: TF/NG (6/10 · 60%)  │ │
│ │ [Hồ sơ]   [Thống kê dạng →]  │ │
│ └──────────────────────────────┘ │
│                                  │
│ Lịch sử gửi báo cáo tuần         │
│ ┌─ 12/12 18:04 ───── [● Lỗi] ──┐ │ ← Mobile card thay bảng
│ │ Kỳ: 06/12 – 12/12 · Thủ công │ │
│ │ Nhận: teacher@example.com    │ │ ← break-all
│ │ Số học viên: 22              │ │
│ │ E-010: SMTP timeout sau 3 lần│ │
│ │ [         Gửi lại          ] │ │ ← min-h-10
│ └──────────────────────────────┘ │
└──────────────────────────────────┘
```

- **Quy tắc reflow `320px`:** Hàng KPI hạ về 1 cột (`grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4`); nút action ở header xếp dọc `flex-col w-full`; email hiển thị `break-all`; không phần tử nào gây `document.documentElement.scrollWidth > innerWidth`.

---

### 2.1. Khu vực Cấu hình tự động Thứ 7 (`weekly-report-config-card`)

Đặt trong `<Card className="flex flex-col gap-5 p-4 sm:p-6">`.

| Thành phần | Quy cách UI & hành vi |
| --- | --- |
| **Header & Switch bật/tắt** | Tiêu đề `<h2>` `"Cấu hình gửi tự động Thứ 7"` + badge trạng thái (`● Đang bật · Thứ 7 18:00` dùng `--success` / `● Đang tắt` dùng `bg-muted text-muted-foreground`). Nút switch `role="switch"` + `aria-checked={enabled}` + `aria-label="Bật tự động gửi báo cáo học tập mỗi Thứ 7"` (kế thừa `h-6 w-11 rounded-full` từ `feedback-rules-panel.tsx`, kèm chữ `"Đang bật"` / `"Đang tắt"` ngay cạnh để không phụ thuộc màu). Khi tắt, 3 trường bên dưới vẫn cho phép chỉnh & lưu trước hoặc giữ nguyên giá trị đã lưu (gợi ý: vẫn cho chỉnh để chuẩn bị trước rồi bật sau). |
| **Email nhận báo cáo (per-org)** | `<Field label="Email nhận báo cáo">`: `<Input type="email" inputMode="email" autoComplete="email" maxLength={254} placeholder={orgFallbackEmail \|\| "teacher@example.com"} />`. <br>• **Khi để trống:** server fallback về email chủ/giáo viên tổ chức (`resolveOrgMailSender`). Dòng `help`: `"Đang dùng email mặc định của tổ chức: {orgFallbackEmail}"` (khi có fallback) hoặc cảnh báo amber nếu org **chưa có cả email tùy chỉnh lẫn email chủ org** (`"Chưa có email nhận báo cáo. Vui lòng nhập email trước khi bật tự động gửi."`).<br>• **Khi đang nhập email khác fallback:** hiển thị nút ghost inline **`Dùng email mặc định`** để xóa về rỗng (dùng lại fallback) nhanh 1 click.<br>• **Validate inline (trước khi Lưu):** `trim()`, kiểm tra định dạng email đơn (`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`), chặn khoảng trắng nội bộ & ký tự điều khiển (`\r`, `\n`, `\0`), độ dài `<= 254`. Báo lỗi qua `<Field error>` (`role="alert"`, `aria-invalid="true"`). Không tự trim khi đang gõ; chuẩn hóa khi blur/submit. |
| **Giờ gửi Thứ 7 (giờ VN)** | `<Field label="Giờ gửi Thứ 7 (giờ Việt Nam, UTC+7)" help="Hệ thống quét gửi theo lịch mỗi 10 phút.">` + `<Select>` *(không truyền `px-*`/`p-*` để bảo vệ `.select-chevron pr-9`)*. Các tùy chọn giờ chẵn tương thích cron `*/10 * * * *`: `08:00`, `12:00`, `17:00`, **`18:00` *(Mặc định khuyến nghị)***, `19:00`, `20:00`, `21:00`. |
| **Chế độ đóng gói email** | `<Field label="Chế độ đóng gói email" help={modeHelpText}>` + `<Select>`:<br>• Mặc định: **`1 email tổng hợp toàn bộ học viên`** (`digest`) — `help`: `"Gửi 1 email duy nhất (tự chia nhiều phần nếu vượt ngưỡng 85 KB của Gmail). Dự kiến hiện tại: {partCount} email."`<br>• Tùy chọn thứ 2 *(chỉ hiển thị nếu PO & Architect duyệt)*: **`Tách email theo từng lớp`** (`per_class`) — `help`: `"Mỗi lớp đang học nhận 1 email riêng; học viên chưa xếp lớp gom vào 1 email bổ sung."`<br>• *Lưu ý:* Nếu V1 chốt chỉ ship `digest`, hiển thị dạng ô text/badge tĩnh read-only thay vì `<Select>` 1 mục vô nghĩa. |
| **Footer & Thời điểm chạy kế tiếp** | Trái: nhãn **`Lần gửi tự động kế tiếp:`** + ngày giờ đầy đủ theo giờ VN (`tabular-nums`, ví dụ `"Thứ 7, 26/12/2026 lúc 18:00 · Kỳ CN 20/12 – T7 26/12/2026"`). Nếu switch đang tắt → `"Tự động gửi đang tắt — bật công tắc để hẹn lịch Thứ 7 kế tiếp."`. Nếu chưa có email nhận hợp lệ (cả custom lẫn fallback) → cảnh báo amber `"Chưa có email đích hợp lệ để tự động gửi."`<br>Phải: chấm chữ `"Có thay đổi chưa lưu"` (khi `isDirty`) + nút **`Hoàn tác`** (`variant="secondary"`, chỉ hiện khi `isDirty`) + nút **`Lưu cấu hình`** (`variant="primary"`, disabled khi `!isDirty`, có lỗi validate, đang `saving`, hoặc không có quyền). Khi `enabled === true` mà không có cả custom lẫn fallback email → **chặn lưu** và focus vào ô email. |

---

### 2.2. Khu vực Xem trước báo cáo tuần hiện tại (`weekly-report-preview-section`)

#### Header khu vực

- Tiêu đề `<h2>` `"Xem trước báo cáo tuần"` + pill kỳ báo cáo (`bg-muted rounded-full px-3 py-1 text-xs font-medium tabular-nums`, ví dụ `CN 20/12 – T7 26/12/2026 · Giờ VN`).
- Cụm nút bên phải (`flex flex-wrap gap-2`):
  - **`Xem khung email`** (`variant="outline"`, icon `Mail`) → mở Modal Xem trước khung email HTML thực tế. Disabled khi `0` học viên active.
  - **`Làm mới dữ liệu`** (`variant="secondary"`, icon `RefreshCw`, quay nhẹ chỉ khi `isFetching` và tôn trọng `motion-reduce`) → refetch snapshot tuần mới nhất.

#### Hàng 4 KPI tổng quan (`StatCard`)

Lưới: `grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 lg:grid-cols-4 sm:gap-4`. Tái dùng `StatCard` (DOM: số trước → nhãn sau → `sub?`, `tabular-nums`, `Intl.NumberFormat("vi-VN")`):

| # | `label` | Giá trị chính (`num`) | `sub` | Màu nhấn |
| --- | --- | --- | --- | --- |
| 1 | `Học viên đang học` | Số nguyên (vd. `24`) | `"{activeWithActivity} có hoạt động tuần này"` | Neutral |
| 2 | `Cần chú ý` | Số nguyên (vd. `3`) | `"{overdueCount} quá hạn · {absentCount} vắng"` *(hoặc `"Tất cả đều ổn định"` khi `0`)* | `hot={attentionCount > 0}` (`text-destructive` chỉ khi `> 0`) |
| 3 | `Bài đã nộp tuần` | Số nguyên (vd. `41`) | `"{overdueAssignments} bài quá hạn chưa nộp"` | Neutral |
| 4 | `Chuyên cần tuần` | `"{present}/{totalSessions}"` *(hoặc `"—"` khi 0 buổi)* | `"{late} đi muộn · {absent} vắng"` | Neutral |

#### Thanh bộ lọc nhanh

- **Desktop (`>= lg`):** mở sẵn 1 hàng gọn trong `<Card className="p-4">`:
  - `ChipFilter` trạng thái (`ariaLabel="Trạng thái học viên"`): **`Tất cả`** | **`Cần chú ý`** (truyền `counts` → badge số `aria-hidden="true"`).
  - `<Select>` **Lớp học** (`Tất cả lớp` + danh sách lớp đang có + `"Chưa xếp lớp"` nếu tồn tại HV active ngoài lớp).
  - `<Input type="search">` tìm theo tên học viên (debounce `300ms` lên URL `?q=`, `maxLength={100}`, nút xóa `✕` chỉ hiện khi có query).
  - Nút **`Xóa bộ lọc`** (`variant="ghost" size="sm"`) **chỉ hiện** khi có ít nhất 1 filter khác mặc định (`filter !== "all" || classId !== "" || q !== ""`).
- **Dưới `lg` (`768px`, `375px`, `320px`):** mặc định **gập** thành `<button type="button" aria-expanded={open} aria-controls="weekly-report-filter-panel">` hiển thị `Filter`, nhãn `"Bộ lọc"`, pill đếm số filter đang active (`aria-hidden="true"` trên số + `sr-only "đang áp dụng"`) và tóm tắt ngắn (vd. `"Cần chú ý · IELTS 6.5"`).
- **Dòng ghi chú minh bạch** (chữ `text-xs text-muted-foreground` ngay dưới bộ lọc): *"Bộ lọc chỉ áp dụng cho danh sách xem trước trên màn hình — email gửi đi luôn gồm toàn bộ học viên đang học."*

#### Danh sách Thẻ báo cáo từng học viên (`@container`)

- **Thứ tự sắp xếp mặc định:**
  1. Nhóm **`Cần chú ý`** nổi lên trước (xếp theo mức độ giảm dần: số cờ cảnh báo → số bài quá hạn → số buổi vắng không bù → tên `vi`).
  2. Nhóm **`Ổn định`** có hoạt động trong tuần (xếp theo tên `vi`).
  3. Nhóm **`Chưa có hoạt động`** trong tuần (xếp theo tên `vi`).
- **Phân lô hiển thị:** mặc định hiển thị `15` học viên/lượt (tránh phình DOM khi org đông); nút **`Xem thêm học viên (còn N)`** ở đáy danh sách mở thêm `15` học viên/lượt.
- **Cấu trúc từng thẻ** (`<article className="@container rounded-xl border bg-card p-4 sm:p-5 shadow-sm">`; thẻ `Cần chú ý` thêm `border-l-[3px] border-l-destructive`):
  - **Tầng 1 (Header):** Avatar (initials) + Tên học viên (`font-semibold text-base`) + metadata muted (`Lớp học · Target band` nếu lớp dùng band / `Chưa xếp lớp`) + Badge trạng thái (bên phải trên desktop, wrap xuống dưới trên `320px`):
    - `Cần chú ý`: `border-destructive/40 bg-destructive-soft text-foreground` + chấm `bg-destructive`
    - `Ổn định`: `border-success/40 bg-success-soft text-foreground` + chấm `bg-success`
    - `Chưa có hoạt động`: `border-border bg-muted text-muted-foreground` + chấm `bg-muted-foreground`
  - **Dòng lý do Cần chú ý** *(chỉ hiện khi `needsAttention`)*: hộp nền nhẹ `rounded-md bg-destructive-soft px-3 py-1.5 text-xs text-foreground`, nêu thẳng lý do cụ thể (vd. *"2 bài quá hạn chưa nộp · Vắng không bù 1 buổi · Tỉ lệ sai TF/NG 60%"*).
  - **Tầng 2 (`grid grid-cols-1 gap-3 @md:grid-cols-3`):**
    1. **Chuyên cần tuần:** `Có mặt / Tổng buổi diễn ra`, kèm chi tiết `Đi muộn`, `Vắng dời buổi`, `Vắng không bù`, `Bảo lưu buổi` (chỉ liệt kê loại `> 0`; nếu `0` buổi trong tuần ghi `"Không có lịch học tuần này"`).
    2. **Bài tập & Self Study Plan:** `Đã nộp / Đến hạn trong tuần`, số `Quá hạn chưa nộp`, tiến độ `Self Study Plan` (`X/Y bài`), số bài `Chờ chấm` và điểm mới chấm gần nhất trong tuần (ghi rõ band/điểm thật, không bịa).
    3. **Top dạng bài hay sai (từ PR #1325):** tối đa **3 dạng** có câu chưa đúng nhiều nhất trong kỳ tuần (chỉ tính bài tự chấm Reading, Listening, Grammar, Vocabulary): tên dạng bài + kỹ năng + `{incorrect}/{total} chưa đúng ({errorRate}%)` (`tabular-nums`). Kèm tag `"Ít dữ liệu"` khi `< 5` câu. Nếu tuần không có bài tự chấm → `"Chưa có bài tự chấm tuần này"`. Nếu 100% đúng → `"Không có câu sai (100% đúng)"`.
  - **Tầng 3 (Footer actions):** 2 link `variant="outline"` / `ghost` cỡ `sm` (giữ `min-h-9`, `flex flex-wrap justify-end gap-2`):
    - **`Hồ sơ học viên`** → `/students/$studentId`
    - **`Thống kê dạng bài`** (icon `ArrowRight`) → `/students/$studentId?tab=stats&period=7d`

#### Modal Xem trước khung email HTML thực tế (`weekly-report-email-preview-modal`)

Dùng `<Modal size="xl" scrollableBody title="Xem trước email báo cáo tuần">`:

- **Thanh meta phía trên iframe:**
  - `Người nhận:` `teacher@example.com` *(nhãn `"Tùy chỉnh"` hoặc `"Mặc định tổ chức"`)*
  - `Tiêu đề:` `[Báo cáo tuần] 20/12 – 26/12/2026 · 24 học viên (3 cần chú ý)`
  - `Kích thước ước tính:` ví dụ `42 KB` (`tabular-nums`). Nếu vượt ngưỡng an toàn **`85 KB`** → banner cảnh báo amber `border-warn/50 bg-warn-soft text-foreground`: *"Nội dung vượt 85 KB (ngưỡng Gmail tự cắt ở ~102 KB). Hệ thống sẽ tự chia thành {N} email nối tiếp (Phần 1/{N}… Phần {N}/{N})."* kèm bộ nút chọn **`Phần 1` | `Phần 2` | …** khi `N > 1`.
- **Thanh chuyển chế độ xem (2 nhóm segmented `<div role="group">`):**
  - Định dạng: **`HTML`** | **`Văn bản thuần`**
  - Khung thiết bị *(chỉ hiện khi xem `HTML`)*: **`Desktop (600px)`** | **`Mobile (375px)`**
- **Vùng hiển thị:**
  - Chế độ `HTML`: đặt `<iframe sandbox="" srcDoc={previewHtml} title="Xem trước nội dung email báo cáo tuần" />` bọc trong khung nền `bg-muted p-3 sm:p-6 rounded-lg` với chiều rộng `max-w-[620px]` (Desktop) hoặc `max-w-[375px]` (Mobile) căn giữa, `min-h-[480px]`. **Bắt buộc `sandbox=""` (rỗng)** — chặn hoàn toàn script, form submission và cô lập CSS email khỏi ứng dụng.
  - Chế độ `Văn bản thuần`: `<pre className="whitespace-pre-wrap break-words rounded-lg border bg-muted p-4 font-mono text-xs leading-relaxed text-foreground">`.
- **Footer modal:** **`Đóng`** (`variant="secondary"`) + **`Gửi báo cáo ngay`** (`variant="primary"`, chỉ hiện khi có quyền gửi và đang có `>= 1` học viên active).

---

### 2.3. Luồng Gửi báo cáo ngay (`weekly-report-send-now-modal`)

- **Điểm mở:** nút **`Gửi báo cáo ngay`** ở `<PageHead action>` (cũng có ở footer Modal xem trước email). Disabled khi `0` học viên active, không có email nhận hợp lệ (cả tùy chỉnh lẫn fallback), hoặc user không có quyền gửi.
- **Dialog xác nhận** (`<Modal size="md" title="Xác nhận gửi báo cáo tuần?">`):
  - Bảng `<dl>` tóm tắt 4 dòng rõ ràng trước khi bấm gửi:
    - **Email nhận:** `teacher@example.com` *(ghi rõ `"Email tùy chỉnh tổ chức"` hoặc `"Email mặc định của tổ chức"`)*
    - **Kỳ báo cáo:** `CN 20/12 – T7 26/12/2026 (giờ Việt Nam)`
    - **Chế độ gửi:** `1 email tổng hợp (1 phần)` *(hoặc `1 email tổng hợp · Tự tách thành 2 phần`, hoặc `Tách theo từng lớp · X email`)*
    - **Số học viên:** `24 học viên đang học (3 cần chú ý)`
  - **Cảnh báo ngữ cảnh (hộp amber `border-warn/50 bg-warn-soft text-foreground`, chỉ hiện khi khớp):**
    - Nếu form cấu hình đang có thay đổi chưa lưu (`isDirty`): *"Bạn có thay đổi cấu hình chưa lưu. Lượt gửi ngay sẽ dùng cấu hình đã lưu gần nhất ({savedEmail})."* (kèm ghi chú lưu cấu hình trước nếu muốn đổi email).
    - Nếu kỳ tuần hiện tại đã có lượt gửi `sent` trong lịch sử: *"Kỳ báo cáo này đã được gửi lúc {lastSentAt}. Xác nhận để gửi thêm 1 bản cập nhật thủ công."*
- **Trạng thái khi gửi (`isSending`):**
  - Khóa đóng modal (`onClose` no-op khi đang mutation, disable nút `Hủy` và nút `✕` theo chuẩn `notifications/index.tsx` & `RecallClassAssignmentModal`).
  - Nút xác nhận disabled, đổi nhãn thành **`Đang gửi báo cáo…`** kèm icon `Loader2` (`animate-spin motion-reduce:animate-none`).
- **Kết quả:**
  - **Thành công (`200`/`202`):** đóng modal, trả focus về nút kích hoạt, `toast.success("Đã gửi báo cáo tuần tới teacher@example.com (24 học viên).")` (hoặc `"Đã xếp hàng gửi N phần báo cáo tới …"` nếu bất đồng bộ/nhiều phần), invalidate query lịch sử gửi.
  - **Gửi một phần / lỗi một phần:** đóng modal, `toast.error` nêu rõ số phần đã gửi / lỗi ngắn gọn, invalidate lịch sử để hiển thị nút `Gửi lại`.
  - **Lỗi `429` (cooldown chống spam) / `400` / `403` / `500`:** giữ modal mở để người dùng đọc rõ lý do đã sanitize (`toast.error` hoặc alert inline trong modal), không reset form cấu hình.

---

### 2.4. Khu vực Lịch sử gửi báo cáo tuần (`weekly-report-history-section`)

- Tiêu đề `<h2>` `"Lịch sử gửi báo cáo tuần"` + dòng tổng số lượt gửi (`tabular-nums`).
- **Desktop & Tablet (`>= md`):** `DataTable` bọc trong `<div className="min-w-0 overflow-x-auto">` (giống `notifications/index.tsx`). **7 cột:**

| Cột | Nội dung & định dạng |
| --- | --- |
| `Thời gian gửi` | `dd/mm/yyyy HH:mm` (giờ VN, `tabular-nums`, `whitespace-nowrap`) |
| `Kỳ báo cáo` | `dd/mm – dd/mm/yyyy` (`tabular-nums`, `whitespace-nowrap`) |
| `Nguồn` | Badge trung tính `outline`: **`Tự động`** hoặc **`Thủ công`** |
| `Email nhận` | Email đích snapshot lúc gửi (`break-all` giới hạn `max-w-[220px]`). Nếu lỗi, hiển thị **lỗi rút gọn đã sanitize** ngay bên dưới (`text-xs text-destructive`, tối đa 80 ký tự theo tinh thần `formatDeliveryError`, `title` chứa bản sanitize đầy đủ — không bao giờ lộ stack trace/API key/header SMTP) |
| `Học viên` | Số nguyên `tabular-nums` (vd. `24`, kèm `(2 phần)` muted nếu email bị chia phần) |
| `Trạng thái` | Badge chấm màu + chữ `text-foreground` (bảng 4 trạng thái dưới đây) |
| `Thao tác` | Nút **`Gửi lại`** (`variant="outline" size="sm"`, icon `RotateCcw`) **chỉ** khi `status` là `failed` hoặc `partial_failed` **và** user có quyền gửi. `aria-label="Gửi lại báo cáo kỳ {period} tới {recipient}"` |

- **Mobile (`< md`, `375×812` & `320px`):** chuyển sang danh sách **Card xếp dọc** (`md:hidden flex flex-col gap-3`), mỗi card gồm:
  - Hàng 1: thời gian gửi (`tabular-nums`) + Badge trạng thái.
  - Hàng 2: Kỳ báo cáo · Nguồn (`Tự động` / `Thủ công`).
  - Hàng 3: `Nhận:` email (`break-all`) · `Số học viên:` N *(+ số phần nếu `> 1`)*.
  - Hàng 4 *(nếu lỗi)*: hộp lỗi rút gọn đã sanitize (`text-xs text-destructive`).
  - Hàng 5 *(nếu được phép Gửi lại)*: nút **`Gửi lại`** full-width `min-h-10`.

#### 4 Trạng thái badge Lịch sử gửi

| Trạng thái (`status`) | Nhãn UI | Token màu | Chú thích |
| --- | --- | --- | --- |
| `sent` | `Đã gửi` | `border-success/40 bg-success-soft text-foreground` + chấm `bg-success` | Đã gửi đủ các phần |
| `sending` / `queued` | `Đang gửi` | `border-warn/50 bg-warn-soft text-foreground` + chấm `bg-warn` | Đang xử lý trong hàng đợi |
| `partial_failed` | `Gửi một phần` | `border-warn/50 bg-warn-soft text-foreground` + chấm `bg-warn` | Một số phần gửi lỗi; cho phép bấm `Gửi lại` |
| `failed` | `Lỗi gửi` | `border-destructive/40 bg-destructive-soft text-foreground` + chấm `bg-destructive` | Kèm thông điệp lỗi đã sanitize; cho phép `Gửi lại` |

- **Xác nhận Gửi lại (`ConfirmDialog`):** khi bấm **`Gửi lại`** trên 1 dòng lịch sử, mở hộp xác nhận ngắn hiển thị kỳ báo cáo, email nhận snapshot (hoặc email cấu hình hiện tại nếu Architect chọn gửi theo cấu hình mới — xem Phần 6) và cảnh báo chỉ gửi lại bản ghi lỗi / phần chưa gửi. Khóa nút khi đang gửi lại.
- **Phân trang server-side:** giống `notifications/index.tsx` (mặc định `10` hoặc `20` dòng/trang), hiển thị `Trang X / Y · Z lượt gửi` + nút `Trang trước` / `Trang sau` (đồng bộ `?historyPage=`), **ẩn thanh phân trang** khi `pageCount <= 1`.

---

## 3. Trạng thái UI, Phân quyền & Quy tắc Focus / Keyboard / A11y

### Ma trận 4 nhóm trạng thái bắt buộc

| Nhóm trạng thái | Trường hợp cụ thể | Hiển thị UI chuẩn | Hành động khả dụng |
| --- | --- | --- | --- |
| **Loading (Skeleton)** | Đang tải cấu hình / xem trước tuần / lịch sử gửi (tách độc lập 3 khối để khối xong trước hiển thị trước) | Khung `animate-pulse motion-reduce:animate-none bg-muted rounded-md` đúng hình dáng card cấu hình, 4 ô KPI, 3 thẻ học viên giả lập và 4 dòng bảng lịch sử. Kèm `role="status"` + `<span className="sr-only">Đang tải báo cáo học tập hằng tuần…</span>`. | Không chặn chuyển tab `<Tabs>` về `Thống kê dạng bài`. |
| **Empty** *(4 biến thể)* | **(a) `0` học viên đang học** (org mới / chưa có enrollment `active`) | Card trắng giữa khối Xem trước: `"Chưa có học viên đang học"` + mô tả *"Thêm hoặc ghi danh học viên vào lớp để tạo báo cáo tuần."* + CTA **`Đi tới danh sách học viên`** (`/students`). | **Vẫn cho phép** cấu hình & lưu email/giờ gửi Thứ 7 sẵn. Khóa `Gửi báo cáo ngay` & `Xem khung email`. |
| | **(b) Có học viên active nhưng tuần `0` hoạt động** (0 buổi, 0 bài nộp, 0 bài tự chấm) | Banner trung tính `bg-muted`: *"Tuần này chưa ghi nhận buổi học hoặc bài nộp nào. Nếu gửi ngay, báo cáo vẫn liệt kê {N} học viên kèm trạng thái chưa có hoạt động."* Vẫn render 4 KPI (`0` / `—`) và danh sách thẻ học viên. | Vẫn cho xem khung email và gửi ngay nếu giáo viên muốn gửi xác nhận tuần nghỉ/trống. |
| | **(c) Bộ lọc xem trước trả về `0` kết quả** (vd. lọc `Cần chú ý` khi cả lớp ổn định, hoặc tìm tên không khớp) | Card rỗng: `"Không có học viên nào cần chú ý trong tuần này"` *(khi filter=`attention`)* hoặc `"Không tìm thấy học viên phù hợp với bộ lọc."` + nút **`Xóa bộ lọc`**. | Reset filter ngay tại chỗ. |
| | **(d) Chưa có lịch sử gửi** | Card rỗng: `"Chưa có lượt gửi báo cáo tuần nào"` + *"Khi đến lịch Thứ 7 tự động hoặc bạn bấm Gửi báo cáo ngay, lịch sử gửi sẽ xuất hiện tại đây."* | — |
| **Error** *(3 phạm vi cô lập)* | **(a) Lỗi tải API** (cấu hình, preview, hoặc lịch sử — **lỗi 1 khối không làm trắng cả trang**) | Card lỗi viền `border-destructive/40 bg-destructive-soft/40`: mô tả tiếng Việt ngắn gọn + nút **`Thử lại`** (`refetch()`). Nếu `HTTP 401` → gọi `reauth()` theo chuẩn `notifications/index.tsx`. | Tải lại đúng khối bị lỗi. |
| | **(b) Lỗi lưu cấu hình** | `400` email/giờ không hợp lệ → lỗi inline ngay dưới `<Field>` + focus vào ô lỗi. `403` / `500` → `toast.error` giữ nguyên giá trị người dùng đang nhập để thử lại. | Sửa & lưu lại. |
| | **(c) Lỗi gửi ngay / gửi lại** | Toast lỗi đã sanitize (vd. *"Không thể gửi email lúc này (máy chủ mail tạm gián đoạn)."*). Nếu `429` → thông báo thời gian chờ thử lại. Refresh lịch sử gửi nếu server đã tạo dòng `failed`. | Thử lại / bấm `Gửi lại` ở lịch sử. |
| **Permission restricted** | Vai trò không có quyền sửa cấu hình hoặc gửi email (đề xuất: **`ta`** và **`class_teacher`** bị chặn; chỉ `owner` / `admin` / `teacher` được cấu hình & gửi — chờ chốt tại Phần 6) | Banner đầu tab (`border-border bg-muted`, icon `Lock`): *"Chỉ chủ trung tâm hoặc quản trị viên mới có thể thay đổi cấu hình gửi email và gửi báo cáo thủ công. Bạn vẫn có thể xem trước tiến độ học tập tuần của học viên."*<br>• Switch, ô email, select giờ/chế độ: `disabled`.<br>• Ẩn nút **`Lưu cấu hình`**, **`Hoàn tác`**, **`Gửi báo cáo ngay`**, **`Gửi lại`**. | Vẫn xem được KPI, thẻ học viên (lọc/tìm kiếm/deep-link) và **Xem khung email** *(chờ chốt với Khoa/Thảo về việc ẩn/che email nhận đối với `ta`)*. |

### Checklist Focus / Keyboard / ARIA / Responsive / Theme (đối chiếu `REVIEW.md`)

- **Duy nhất 1 vùng `aria-live="polite"`** (`sr-only`, `data-testid="weekly-report-live-region"`) thông báo ngắn sau khi lọc/tải preview xong, ví dụ: `"Hiển thị 3 trên 24 học viên đang học."` Không nhân đôi `aria-live` ở KPI hay nút lọc.
- **Điều khiển bàn phím:**
  - `<Tabs>`: `Tab` vào tab đang chọn, `ArrowLeft`/`ArrowRight`/`Home`/`End` chuyển giữa `Thống kê dạng bài` và `Báo cáo email tuần`.
  - Switch `role="switch"`: kích hoạt bằng cả `Space` và `Enter`, có `focus-visible:shadow-[var(--focus-ring)]`.
  - Chip lọc (`ChipFilter`): `role="group" aria-label="Trạng thái học viên"`, `aria-pressed`, badge đếm mang `aria-hidden="true"` (để accessible name chính xác là `"Tất cả"`, `"Cần chú ý"`).
  - `<Modal>` (Xem trước email & Xác nhận gửi ngay) và `<ConfirmDialog>` (Gửi lại): focus vào control đầu tiên khi mở, bẫy `Tab`/`Shift+Tab`, đóng bằng `Escape` (trừ khi `isSending`), trả focus về đúng nút đã mở modal.
  - Accordion bộ lọc dưới `lg`: `aria-expanded` + `aria-controls`.
- **Không dùng màu đơn độc:** mọi badge trạng thái (ổn định, cần chú ý, đã gửi, lỗi, đang gửi, gửi một phần) đều gồm **chấm màu + nhãn chữ**.
- **Light + Dark & 4 bề rộng:** kiểm thử `1440×900`, `768×1024`, `375×812` và reflow `320px` ở cả Light mặc định lẫn `.dark`; không `bg-white` hay mã hex cứng trong app web; không tràn ngang trang.

---

## 4. Bảng `data-testid` chuẩn hóa cho Dev & QA/E2E

| Nhóm | `data-testid` | Phần tử / Component | Mục đích kiểm thử E2E / Unit |
| --- | --- | --- | --- |
| **Tabs & Header** | `analytics-tabs` | Wrapper `<Tabs>` của `/analytics` | Kiểm tra hiển thị đủ 2 tab, điều hướng phím |
| | `analytics-tab-question-types` | Tab `"Thống kê dạng bài"` | Chuyển về tab thống kê dạng bài |
| | `analytics-tab-weekly-report` | Tab `"Báo cáo email tuần"` | Mở tab báo cáo tuần (`?tab=weekly-report`) |
| | `weekly-report-send-now-btn` | Button `"Gửi báo cáo ngay"` tại `PageHead` | Mở modal xác nhận gửi ngay / assert disabled |
| | `weekly-report-permission-banner` | Banner `Lock` khi không đủ quyền | Assert vai trò `ta`/`class_teacher` bị hạn chế |
| | `weekly-report-live-region` | `<div aria-live="polite" className="sr-only">` | Assert duy nhất 1 vùng thông báo kết quả lọc |
| **Cấu hình Thứ 7** | `weekly-report-config-card` | Card cấu hình gửi tự động | Scope query khối cấu hình |
| | `weekly-report-enabled-switch` | Button `role="switch"` bật/tắt tự động | Bật/tắt gửi tự động mỗi Thứ 7 |
| | `weekly-report-status-badge` | Badge trạng thái trên header config | Assert text `Đang bật` / `Đang tắt` |
| | `weekly-report-recipient-input` | `<input type="email">` email nhận | Nhập/xóa/validate inline email nhận |
| | `weekly-report-recipient-reset-default` | Button `"Dùng email mặc định"` | Xóa email tùy chỉnh quay về fallback org |
| | `weekly-report-recipient-help` | Dòng hướng dẫn fallback / cảnh báo | Assert gợi ý `teacher@example.com` |
| | `weekly-report-send-hour-select` | `<select>` giờ gửi Thứ 7 (giờ VN) | Đổi giờ gửi (`18:00` mặc định) |
| | `weekly-report-delivery-mode-select` | `<select>` chế độ đóng gói (nếu bật chọn) | Đổi chế độ `digest` / `per_class` |
| | `weekly-report-next-run-label` | Nhãn thời điểm chạy Thứ 7 kế tiếp | Assert đúng ngày giờ VN & kỳ tuần |
| | `weekly-report-config-revert-btn` | Button `"Hoàn tác"` | Hủy thay đổi chưa lưu (`isDirty`) |
| | `weekly-report-config-save-btn` | Button `"Lưu cấu hình"` | Lưu cấu hình & assert trạng thái disabled |
| | `weekly-report-config-error` | Card lỗi khi tải cấu hình thất bại | Assert trạng thái lỗi & nút Thử lại |
| **Xem trước & KPI** | `weekly-report-preview-section` | Section xem trước báo cáo tuần | Scope toàn bộ khối xem trước |
| | `weekly-report-period-badge` | Pill kỳ tuần `CN dd/mm – T7 dd/mm/yyyy` | Assert kỳ báo cáo hiện tại |
| | `weekly-report-open-email-preview-btn` | Button `"Xem khung email"` | Mở modal preview email HTML |
| | `weekly-report-refresh-btn` | Button `"Làm mới dữ liệu"` | Refetch snapshot tuần hiện tại |
| | `weekly-report-kpi-total-students` | `StatCard` Học viên đang học | Assert tổng HV active |
| | `weekly-report-kpi-attention` | `StatCard` Cần chú ý | Assert số HV cần chú ý & màu `hot` |
| | `weekly-report-kpi-submissions` | `StatCard` Bài đã nộp tuần | Assert tổng bài nộp & quá hạn |
| | `weekly-report-kpi-attendance` | `StatCard` Chuyên cần tuần | Assert tỉ số có mặt / tổng buổi |
| **Bộ lọc xem trước** | `weekly-report-filter-toggle` | Nút gập/mở bộ lọc dưới `lg` | Kiểm thử tablet/mobile `768`/`375` |
| | `weekly-report-filter-bar` | Khối bộ lọc xem trước | Scope kiểm thử bộ lọc |
| | `weekly-report-filter-class` | `<select>` lọc theo lớp | Lọc HV theo lớp / `Chưa xếp lớp` |
| | `weekly-report-filter-search` | `<input type="search">` tìm tên HV | Test debounce `300ms` lên URL `?q=` |
| | `weekly-report-filter-clear` | Button `"Xóa bộ lọc"` | Reset filter & làm sạch URL |
| **Thẻ học viên & Empty** | `weekly-report-student-list` | Container danh sách thẻ học viên | Đếm & kiểm tra thứ tự `Cần chú ý` trước |
| | `weekly-report-student-card-${studentId}` | `<article>` báo cáo từng học viên | Assert chuyên cần, bài tập, top dạng sai |
| | `weekly-report-student-attention-${studentId}` | Dòng lý do `Cần chú ý` trên thẻ | Assert giải thích rõ lý do cảnh báo |
| | `weekly-report-student-profile-link-${studentId}` | Link `"Hồ sơ học viên"` | Kiểm tra href `/students/$studentId` |
| | `weekly-report-student-stats-link-${studentId}` | Link `"Thống kê dạng bài"` | Kiểm tra href `?tab=stats&period=7d` |
| | `weekly-report-load-more-btn` | Button `"Xem thêm học viên"` | Mở thêm lô 15 học viên |
| | `weekly-report-empty-no-students` | Empty state `0` học viên active | Assert CTA `/students` & khóa gửi |
| | `weekly-report-empty-no-activity` | Banner tuần không có hoạt động | Assert vẫn giữ danh sách HV |
| | `weekly-report-empty-filtered` | Empty state sau khi lọc rỗng | Assert nút `"Xóa bộ lọc"` |
| | `weekly-report-preview-error` | Card lỗi tải preview | Assert nút `"Thử lại"` |
| **Modal xem trước email** | `weekly-report-email-preview-modal` | Dialog xem trước email | Scope kiểm thử modal |
| | `weekly-report-email-size-warning` | Banner amber khi `> 85 KB` | Assert cảnh báo tự tách phần |
| | `weekly-report-email-part-tab-${partIndex}` | Nút chuyển `Phần 1..N` (khi chia phần) | Xem từng phần email sẽ gửi |
| | `weekly-report-email-format-html` | Segmented button `HTML` | Chuyển về xem iframe HTML |
| | `weekly-report-email-format-text` | Segmented button `Văn bản thuần` | Kiểm tra fallback plain-text |
| | `weekly-report-email-viewport-desktop` | Segmented button `Desktop (600px)` | Đặt khung preview `600px` |
| | `weekly-report-email-viewport-mobile` | Segmented button `Mobile (375px)` | Đặt khung preview `375px` |
| | `weekly-report-email-preview-iframe` | `<iframe sandbox="">` | Assert có `sandbox=""` rỗng |
| | `weekly-report-email-preview-text` | `<pre>` văn bản thuần | Assert nội dung plain-text |
| **Modal gửi ngay** | `weekly-report-send-modal` | Dialog xác nhận gửi ngay | Scope kiểm thử luồng gửi |
| | `weekly-report-send-modal-recipient` | Dòng email đích trong `<dl>` | Assert khớp email cấu hình/fallback |
| | `weekly-report-send-modal-period` | Dòng kỳ báo cáo trong `<dl>` | Assert đúng tuần VN |
| | `weekly-report-send-modal-mode` | Dòng chế độ & số phần trong `<dl>` | Assert `digest`/số phần |
| | `weekly-report-send-modal-count` | Dòng số học viên trong `<dl>` | Assert số HV active & cần chú ý |
| | `weekly-report-send-modal-dirty-warning` | Banner amber khi config `isDirty` | Assert nhắc cấu hình chưa lưu |
| | `weekly-report-send-modal-duplicate-warning` | Banner amber khi kỳ đã gửi rồi | Assert nhắc tránh gửi trùng |
| | `weekly-report-send-confirm-btn` | Button xác nhận gửi ngay | Submit & assert disabled khi pending |
| | `weekly-report-send-cancel-btn` | Button `"Hủy"` | Đóng modal (disabled khi pending) |
| **Lịch sử gửi** | `weekly-report-history-section` | Section lịch sử gửi báo cáo | Scope bảng/card lịch sử |
| | `weekly-report-history-table` | Wrapper bảng desktop (`>= md`) | Assert 7 cột & overflow nội bộ |
| | `weekly-report-history-mobile-list` | Danh sách card mobile (`< md`) | Assert reflow mobile `375`/`320` |
| | `weekly-report-history-row-${runId}` | Hàng desktop / card mobile của 1 lượt | Scope thông tin 1 lần gửi |
| | `weekly-report-history-error-${runId}` | Dòng lỗi rút gọn đã sanitize | Assert không lộ stack/secret |
| | `weekly-report-history-retry-${runId}` | Button `"Gửi lại"` | Mở `ConfirmDialog` gửi lại |
| | `weekly-report-history-empty` | Empty state chưa có lịch sử gửi | Assert copy rỗng |
| | `weekly-report-history-pagination` | Thanh phân trang `?historyPage=` | Chuyển trang trước/sau |
| | `weekly-report-retry-confirm-btn` | Button xác nhận gửi lại | Thực thi retry & reload lịch sử |

*(Lưu ý: với `ChipFilter`, nếu cần định vị riêng chip mà không đổi prop công khai của component dùng chung, E2E ưu tiên `getByRole("group", { name: "Trạng thái học viên" }).getByRole("button", { name: "Cần chú ý" })` vì badge đếm đã `aria-hidden="true"`.)*

---

## 5. Thiết kế Template Email HTML & Plain-text Fallback

### Nguyên tắc kỹ thuật tương thích Webmail (Gmail, Apple Mail, Outlook)

1. **Table-based + 100% inline styles:** Toàn bộ bố cục dùng `<table role="presentation" cellpadding="0" cellspacing="0" border="0">`. **Tuyệt đối không** dùng CSS custom properties (`var(--*)`), `display: flex`, `display: grid`, `position: fixed/sticky`, hay JavaScript.
2. **Tái sử dụng nền tảng `packages/api/src/email-html.ts`:**
   - Kế thừa `EMAIL_FONT_STACK`, `DEFAULT_BRAND_NAME`, `escapeEmailHtml`, `sanitizeSingleLine`, `isSafeEmailUrl`, và cơ chế dark mode qua `@media (prefers-color-scheme: dark)` + `[data-ogsc]` (tên class `.bg-body`, `.bg-card`, `.bg-surface`, `.text-main`, `.text-muted`, `.border-row`, `.cta-cell`, `.cta-btn`).
   - Chiều rộng tối đa khung chính: **`600px`** (rộng hơn 20px so với `580px` mặc định của email học viên để bảng KPI & số liệu học viên thoáng trên desktop mà vẫn co mượt `width="100%"` trên màn `375px`).
   - Mọi dữ liệu người dùng nhập (tên tổ chức, tên lớp, tên học viên, lý do cảnh báo, tên dạng bài) **bắt buộc escape qua `escapeEmailHtml`**; URL kiểm qua `isSafeEmailUrl`.
3. **Bảng màu hex inline (ánh xạ Design v2, giữ độ tương phản cao trên cả Light và Dark):**
   - Nền trang: `#f5f5f5` (Dark: `#0a0a0a`) · Card chính: `#ffffff` viền `#e5e5e5` (Dark: `#171717` viền `#262626`) · Nền khối phụ: `#fafafa` (Dark: `#202020`)
   - Chữ chính: `#171717` (Dark: `#fafafa`) · Chữ nội dung: `#404040` (Dark: `#d4d4d4`) · Chữ phụ: `#525252` / `#737373` (Dark: `#a3a3a3`)
   - Trạng thái **Ổn định**: dot `#059669`, nền pill `#ecfdf5`, viền `#a7f3d0`, chữ `#065f46`
   - Trạng thái **Cảnh báo / Chia phần**: dot `#d97706`, nền `#fffbeb`, viền `#fde68a`, chữ `#92400e`
   - Trạng thái **Cần chú ý**: dot `#dc2626`, viền trái `3px solid #dc2626`, nền `#fef2f2`, viền `#fecaca`, chữ `#991b1b`
   - Nút CTA chính: nền `#171717`, chữ `#ffffff` (Dark đảo `#fafafa` / `#171717`)
4. **Quy tắc chống Gmail clipping (`~102 KB`):**
   - Ngân sách kích thước HTML an toàn mỗi email: **`<= 85 KB` (UTF-8 bytes)** (chừa biên an toàn `~17 KB` cho header MIME, quoted-printable expansion và markup bọc của Gmail).
   - **Tự động tách phần khi vượt `85 KB`:**
     - **Phần `1/N`:** Header + Banner ghi chú chia phần + Bảng KPI `2×2` tổng quan + **toàn bộ** khối `Cần chú ý` (hoặc lô đầu nếu riêng khối này quá dài) + các học viên tiếp theo cho tới sát ngưỡng `85 KB`.
     - **Phần `k/N` (`k >= 2`):** Header rút gọn ghi rõ `Phần k/N · Tiếp theo từ danh sách học viên` + các thẻ học viên còn lại + Footer.
     - **Tiêu đề email:**
       - 1 phần: `[Báo cáo tuần] 20/12 – 26/12/2026 · 24 học viên (3 cần chú ý)`
       - Nhiều phần: `[Báo cáo tuần] 20/12 – 26/12/2026 · Phần 1/2 · 24 học viên`
     - Preheader ẩn luôn tóm tắt KPI để giáo viên quét nhanh ngay trong hộp thư trước khi mở email.

### Thứ tự quét nhanh 5 khối trong Email HTML

1. **Header kỳ tuần & KPI `2×2`** (dạng `<table>` 2 hàng × 2 cột `width="50%"`, không vỡ trên mobile).
2. **Khối Học viên Cần chú ý nổi bật** (viền trái `#dc2626`, liệt kê ngắn lý do từng em kèm link nhảy thẳng sang Hồ sơ & Thống kê dạng bài).
3. **Danh sách chi tiết từng học viên** (mỗi học viên là 1 mini-table `border:1px solid #e5e5e5; border-radius:8px; margin-bottom:12px`, gồm Chuyên cần, Bài tập/SSP, Top 2–3 dạng bài hay sai và 2 link dạng text gọn: `Mở hồ sơ` · `Thống kê dạng bài`). *Ghi chú: không lặp thẻ học viên Cần chú ý 2 lần nếu muốn tiết kiệm KB — ưu tiên đặt thẻ chi tiết đầy đủ của HV Cần chú ý ngay ở Khối 2, còn Khối 3 ghi rõ `"Các học viên còn lại (ổn định & chưa có hoạt động)"`.*
4. **Ghi chú chia phần** *(chỉ hiển thị khi tổng dung lượng `> 85 KB`)* + **CTA chính** `"Mở báo cáo đầy đủ trên Teacher OS"` (kèm URL văn bản thuần phòng email client chặn nút).
5. **Footer** giải thích nguồn gửi, người nhận (`teacher@example.com`), và hướng dẫn đổi giờ/email/tắt gửi tự động ngay trên tab `Báo cáo email tuần`.

### Wireframe Email HTML (bản minh họa mẫu — dữ liệu giả lập)

```text
+----------------------------------------------------------------------+
| [Nền ngoài #f5f5f5]                                                  |
|  +----------------------------------------------------------------+  |
|  | Cô Mỹ Dạy Tiếng Anh                                            |  |
|  | (o) Báo cáo học tập hằng tuần                                  |  |
|  |                                                                |  |
|  | Tổng kết tuần CN 20/12 – T7 26/12/2026                         |  |
|  | Chào Cô/Thầy,                                                  |  |
|  | Dưới đây là tổng hợp chuyên cần, bài tập và các dạng bài hay   |  |
|  | sai của từng học viên đang học trong tuần qua (giờ Việt Nam).  |  |
|  |                                                                |  |
|  | [Khi chia phần — nền #fffbeb, viền #fde68a]                    |  |
|  | (!) Phần 1/2: Danh sách gồm nhiều học viên nên được chia thành |  |
|  |     2 email để Gmail không cắt bớt nội dung.                   |  |
|  |                                                                |  |
|  | +---------------------------+ +------------------------------+ |  |
|  | | 24                        | | 3                            | |  |
|  | | Học viên đang học         | | Học viên cần chú ý           | |  |
|  | | 21 có hoạt động tuần này  | | 2 quá hạn · 1 vắng không bù  | |  |
|  | +---------------------------+ +------------------------------+ |  |
|  | +---------------------------+ +------------------------------+ |  |
|  | | 41                        | | 46 / 52                      | |  |
|  | | Bài đã nộp trong tuần     | | Chuyên cần (có mặt/tổng buổi)| |  |
|  | | 5 bài quá hạn chưa nộp    | | 4 đi muộn · 2 vắng           | |  |
|  | +---------------------------+ +------------------------------+ |  |
|  |                                                                |  |
|  | -------------------------------------------------------------- |  |
|  | CẦN CHÚ Ý (3 học viên)                                         |  |
|  |                                                                |  |
|  | |= Nguyễn Minh An · IELTS 6.5 Tối                [o Cần chú ý] |  |
|  | |  Lý do: 2 bài quá hạn · Vắng không bù 1 buổi                 |  |
|  | |  • Chuyên cần: 1/2 buổi có mặt (1 vắng không bù)             |  |
|  | |  • Bài tập & SSP: 1/3 bài nộp (2 quá hạn) · SSP 4/6          |  |
|  | |  • Hay sai: True/False/NG (6/10 chưa đúng · 60,0%)           |  |
|  | |             Matching (3/8 chưa đúng · 37,5%)                 |  |
|  | |  [Mở hồ sơ học viên]  ·  [Xem thống kê dạng bài 7 ngày]      |  |
|  | +--------------------------------------------------------------+  |
|  |                                                                |  |
|  | |= Lê Thu Hà · IELTS Foundation                  [o Cần chú ý] |  |
|  | |  Lý do: Tỉ lệ sai cao ở 2 dạng bài Reading                   |  |
|  | |  • Chuyên cần: 2/2 buổi có mặt                               |  |
|  | |  • Bài tập & SSP: 2/2 bài nộp · 1 chờ chấm                   |  |
|  | |  • Hay sai: Matching headings (5/8 chưa đúng · 62,5%)        |  |
|  | |  [Mở hồ sơ học viên]  ·  [Xem thống kê dạng bài 7 ngày]      |  |
|  | +--------------------------------------------------------------+  |
|  |                                                                |  |
|  | -------------------------------------------------------------- |  |
|  | CÁC HỌC VIÊN KHÁC (21 học viên — Phần này hiển thị 2 mẫu)      |  |
|  |                                                                |  |
|  | +------------------------------------------------------------+ |  |
|  | | Trần Gia Bảo · IELTS Foundation                [o Ổn định] | |  |
|  | | • Chuyên cần: 2/2 buổi có mặt                              | |  |
|  | | • Bài tập & SSP: 2/2 bài nộp · SSP 5/5 · Điểm mới: 7.0     | |  |
|  | | • Hay sai: Sentence completion (1/6 chưa đúng · 16,7%)     | |  |
|  | | [Mở hồ sơ học viên]  ·  [Xem thống kê dạng bài 7 ngày]     | |  |
|  | +------------------------------------------------------------+ |  |
|  | +------------------------------------------------------------+ |  |
|  | | Phạm Khánh Linh · Giao tiếp B1         [o Chưa hoạt động]  | |  |
|  | | • Chuyên cần: Không có lịch học tuần này                   | |  |
|  | | • Bài tập & SSP: Không có bài đến hạn trong tuần           | |  |
|  | | • Hay sai: Chưa có bài tự chấm tuần này                    | |  |
|  | | [Mở hồ sơ học viên]  ·  [Xem thống kê dạng bài 7 ngày]     | |  |
|  | +------------------------------------------------------------+ |  |
|  |                                                                |  |
|  |  [  Mở báo cáo đầy đủ trên Teacher OS  ]  (nền #171717)        |  |
|  |  Nếu nút không mở được, sao chép đường dẫn:                    |  |
|  |  https://example.invalid/teacher/analytics?tab=weekly-report   |  |
|  |                                                                |  |
|  | -------------------------------------------------------------- |  |
|  | Email này được gửi tự động tới teacher@example.com mỗi Thứ 7   |  |
|  | lúc 18:00 (giờ Việt Nam) từ Teacher OS.                        |  |
|  | Để đổi email nhận, đổi giờ hoặc tắt gửi tự động, mở tab        |  |
|  | "Báo cáo email tuần" trong mục Thống kê trên Teacher OS.       |  |
|  +----------------------------------------------------------------+  |
+----------------------------------------------------------------------+
```

### Wireframe Email Plain-text Fallback (`text/plain`)

```text
Cô Mỹ Dạy Tiếng Anh
Báo cáo học tập hằng tuần: CN 20/12 – T7 26/12/2026 (giờ Việt Nam)
[Phần 1/2 — Danh sách được chia thành 2 email để tránh Gmail cắt bớt nội dung]

Chào Cô/Thầy,
Dưới đây là tổng hợp chuyên cần, bài tập và các dạng bài hay sai của từng học viên đang học trong tuần qua.

TỔNG QUAN TUẦN
- Học viên đang học: 24 (21 có hoạt động tuần này)
- Học viên cần chú ý: 3 (2 quá hạn, 1 vắng không bù)
- Bài đã nộp trong tuần: 41 (5 bài quá hạn chưa nộp)
- Chuyên cần tuần: 46/52 buổi có mặt (4 đi muộn, 2 vắng)

=== CẦN CHÚ Ý (3 học viên) ===

1. Nguyễn Minh An (IELTS 6.5 Tối) — Cần chú ý
   Lý do: 2 bài quá hạn chưa nộp · Vắng không bù 1 buổi
   - Chuyên cần: 1/2 buổi có mặt (1 vắng không bù)
   - Bài tập & SSP: 1/3 bài đã nộp (2 quá hạn) · SSP 4/6 bài
   - Dạng bài hay sai: True/False/NG (6/10 chưa đúng · 60,0%), Matching (3/8 chưa đúng · 37,5%)
   - Hồ sơ: https://example.invalid/teacher/students/st-sample-01
   - Thống kê dạng bài: https://example.invalid/teacher/students/st-sample-01?tab=stats&period=7d

2. Lê Thu Hà (IELTS Foundation) — Cần chú ý
   Lý do: Tỉ lệ sai cao ở 2 dạng bài Reading
   - Chuyên cần: 2/2 buổi có mặt
   - Bài tập & SSP: 2/2 bài đã nộp · 1 bài chờ chấm
   - Dạng bài hay sai: Matching headings (5/8 chưa đúng · 62,5%)
   - Hồ sơ: https://example.invalid/teacher/students/st-sample-02
   - Thống kê dạng bài: https://example.invalid/teacher/students/st-sample-02?tab=stats&period=7d

=== CÁC HỌC VIÊN KHÁC ===

3. Trần Gia Bảo (IELTS Foundation) — Ổn định
   - Chuyên cần: 2/2 buổi có mặt
   - Bài tập & SSP: 2/2 bài đã nộp · SSP 5/5 · Điểm mới: 7.0
   - Dạng bài hay sai: Sentence completion (1/6 chưa đúng · 16,7%)
   - Hồ sơ: https://example.invalid/teacher/students/st-sample-03
   - Thống kê dạng bài: https://example.invalid/teacher/students/st-sample-03?tab=stats&period=7d

4. Phạm Khánh Linh (Giao tiếp B1) — Chưa có hoạt động
   - Chuyên cần: Không có lịch học tuần này
   - Bài tập & SSP: Không có bài đến hạn trong tuần
   - Dạng bài hay sai: Chưa có bài tự chấm tuần này
   - Hồ sơ: https://example.invalid/teacher/students/st-sample-04
   - Thống kê dạng bài: https://example.invalid/teacher/students/st-sample-04?tab=stats&period=7d

Xem báo cáo đầy đủ trên Teacher OS:
https://example.invalid/teacher/analytics?tab=weekly-report

---
Email được gửi tự động tới teacher@example.com mỗi Thứ 7 lúc 18:00 (giờ Việt Nam).
Đổi email nhận, giờ gửi hoặc tắt tự động tại mục Thống kê > Báo cáo email tuần.
```

---

## 6. Điểm cần đối chiếu với PO (Thảo) và Architect (Khoa)

### Điểm cần chốt với PO (Thảo)

| # | Câu hỏi nghiệp vụ | Mặc định UX đang áp dụng | Tác động UI |
| --- | --- | --- | --- |
| P1 | Định nghĩa **kỳ báo cáo tuần** theo giờ VN? | `CN 00:00 → T7 HH:mm` (trước giờ gửi Thứ 7, cửa sổ 7 ngày gần nhất). | Nhãn kỳ tuần ở Header, KPI, Modal gửi ngay và Email. |
| P2 | Bộ tiêu chí đánh dấu học viên **`Cần chú ý`**? | `>= 1` bài quá hạn chưa nộp, **hoặc** `>= 1` buổi `unexcused` trong tuần, **hoặc** có dạng bài tự chấm `urgent` (`>= 5` câu & tỉ lệ sai `>= 40%` — khớp PR #1325). | Badge & dòng lý do trên thẻ học viên, KPI `Cần chú ý`, khối nổi bật đầu Email. |
| P3 | V1 có hỗ trợ tùy chọn **Chế độ đóng gói** `Tách theo từng lớp` (`per_class`), hay chỉ ship `1 email tổng hợp` (`digest`)? | Hiển thị `<Select>` với `digest` mặc định; nếu V1 chỉ ship `digest` sẽ chuyển thành text read-only. | Trường thứ 3 trong card cấu hình & bảng tóm tắt Modal gửi ngay. |
| P4 | Vai trò nào được **sửa cấu hình & bấm gửi/gửi lại**, và vai trò `ta`/`class_teacher` có được thấy địa chỉ email nhận không? | Chỉ `owner`, `admin`, `teacher` được sửa & gửi; `class_teacher`/`ta` xem ở chế độ chỉ đọc (có banner `Lock`). | Trạng thái disabled/ẩn nút và nhu cầu mask email nhận (ví dụ `t***@example.com`). |
| P5 | Khi bấm **`Gửi lại`** trên 1 dòng lịch sử lỗi cũ, gửi tới **email snapshot lúc lỗi** hay **email cấu hình mới nhất**? | Hiển thị rõ email đích thực tế trong `ConfirmDialog` trước khi xác nhận gửi lại. | Nội dung `ConfirmDialog` và hành vi mutation `retry`. |
| P6 | Học viên chưa xếp lớp (`enrollment` active nhưng không thuộc lớp hiển thị hoặc đã học tự do) có đưa vào báo cáo không? | Có — gom vào nhóm `"Chưa xếp lớp"` trong dropdown lớp & ghi `"Chưa xếp lớp"` trên thẻ. | Dropdown lọc lớp & số đếm KPI `Học viên đang học`. |

### Điểm cần chốt với Architect (Khoa)

| # | Điểm kỹ thuật & contract cần thống nhất | Đề xuất / lưu ý từ codebase hiện tại |
| --- | --- | --- |
| A1 | **Tích hợp lịch Thứ 7 vào Cloudflare Cron Triggers** | `apps/server/src/lib/scheduled.ts` đang dùng duy nhất biểu thức `*/10 * * * *` (giới hạn 5 cron của Workers Free). Đề xuất gắn bước kiểm tra `isWeeklyReportWindow(now, config)` + idempotency key `(orgId, weekStartISO, source='auto')` **trước** `runRecordingSyncCron` để tránh bị hủy khi tải video. |
| A2 | **Hợp đồng API & Schema cấu hình / lịch sử** | Tách 4 endpoint dưới `kernelRoutes` (thừa hưởng Origin guard + role gate teacher + `ctx.orgId`): (1) `GET/PUT` config per-org (trả kèm `fallbackEmail` từ `resolveOrgMailSender` và `canManage`), (2) `GET` preview tuần (kèm danh sách học viên + KPI + `emailPreviewHtml`/`text` hoặc endpoint preview HTML riêng), (3) `POST` gửi ngay (có cooldown `429`), (4) `GET` lịch sử gửi phân trang + `POST /:runId/retry`. |
| A3 | **Ngưỡng tách phần & giới hạn `85 KB` UTF-8** | Chốt logic chia phần email ở server (cùng hàm render dùng cho cả preview HTML iframe lẫn gửi thật) để đảm bảo kích thước và số phần ở Modal xem trước khớp 100% email gửi ra. |
| A4 | **Bảo mật URL & sanitize lỗi** | Mọi link trong email dùng `teacherOrigin` + tiền tố `/teacher/...` (do `basepath: "/teacher"` trong `apps/web/src/main.tsx`), kiểm qua `isSafeEmailUrl`, escape qua `escapeEmailHtml`; lỗi SMTP/Resend lưu/trả về UI đều đi qua sanitizer (không lộ credential/header/stack). Xác nhận thêm **không** gửi token nhạy cảm hay dữ liệu tài chính/học phí trong email báo cáo học tập này. |
| A5 | **Ràng buộc test & bundler ở `apps/web`** | `analytics.tsx` chịu `code-splitting-guard.test.ts` (đặt helper parse search ngoài file route) và `analytics.test.tsx` (giữ `<h1>` `"Thống kê dạng bài"` khi không có `?tab=`). Đảm bảo preview HTML dùng `<iframe sandbox="">` rỗng để không mở bề mặt XSS và không vi phạm CSP hiện có. |

---

## Checklist tự kiểm trước bàn giao

- [x] File duy nhất được tạo/sửa: `plans/261221-weekly-student-email-report/ux-spec.md`.
- [x] Không chỉnh sửa bất kỳ file code/test/config nào, không chạy migration, không git commit.
- [x] Không chứa địa chỉ email thật của giáo viên hoặc dữ liệu PII thật — chỉ dùng `teacher@example.com` và tên học viên mẫu.
- [x] Tôn trọng cờ `PARENT_REPORTS_ENABLED = false` của `/reports` và bảo toàn test/deep-link của `/analytics` (PR #1325).
- [x] Đủ 6 mục bắt buộc: điểm vào UI (so sánh 3 phương án + chốt), chi tiết 4 khu vực UI (3 viewport + Light/Dark), đủ trạng thái + A11y/focus, bảng `data-testid`, template Email HTML table-based + plain-text fallback + chống Gmail clip, và điểm đối chiếu PO/Architect.
