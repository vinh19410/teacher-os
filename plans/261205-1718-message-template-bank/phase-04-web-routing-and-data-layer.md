# Phase 4 — Web Routing, Shell & Pure Context Builders (TDD)

## Goal
Khai báo route `/templates` trong cả `apps/web` và `apps/lms`, thêm mục Sidebar "Mẫu tin nhắn" vào cuối nhóm "Giảng dạy" (không làm lệch test liền kề), viết client repository `/api/message-templates`, và xây dựng pure helpers trích biến từ dữ liệu thật (`student`, `class`, `invoice`, `payment`, `session`).

## Files to Create or Modify
- `apps/web/src/routes-matcher.ts` (modify)
- `apps/lms/src/routes-matcher.ts` (modify)
- `apps/web/src/routes-matcher.test.ts` (modify)
- `apps/web/src/components/layout/sidebar.tsx` (modify)
- `apps/web/src/components/layout/app-shell.tsx` (modify)
- `apps/web/src/components/layout/sidebar.test.tsx` (modify)
- `apps/web/src/lib/repos/message-templates.ts` (create)
- `apps/web/src/lib/template-context.ts` (create)
- `apps/web/src/lib/template-context.test.ts` (create)

## Tasks & Steps

### Task 4.1 — Cập nhật route matchers, Sidebar & AppShell breadcrumbs
- **Goal:** Route `/templates` được chấp nhận ở worker gateway & web matcher, hiện ở cuối nhóm "Giảng dạy" trong Sidebar và breadcrumb.
- **Target files and symbols:** `apps/web/src/routes-matcher.ts`, `apps/lms/src/routes-matcher.ts`, `apps/web/src/routes-matcher.test.ts`, `apps/web/src/components/layout/sidebar.tsx` (`TEACHER_NAV`, `ACTIVE_KEY_BY_PREFIX`), `apps/web/src/components/layout/app-shell.tsx` (`ROUTE_CRUMBS`), `apps/web/src/components/layout/sidebar.test.tsx`.
- **Steps:**
  1. Thêm `"/templates": true` vào `VALID_EXACT_ROUTES` (`apps/web/src/routes-matcher.ts`) và `VALID_TEACHER_EXACT_ROUTES` (`apps/lms/src/routes-matcher.ts`), thêm `"/templates"` vào `validStaticRoutes` (`routes-matcher.test.ts`).
  2. Trong `sidebar.tsx`, import `MessageSquareText`, thêm `{ key: "templates", label: "Mẫu tin nhắn", icon: MessageSquareText, href: "/templates" }` vào cuối nhóm `"Giảng dạy"` (sau `notifications`), và thêm `"/templates": "templates"` vào `ACTIVE_KEY_BY_PREFIX`. Giữ nguyên không đưa `"templates"` vào `FINANCE_NAV_KEY_MAP`.
  3. Trong `app-shell.tsx`, thêm `"/_auth/templates": ["Mẫu tin nhắn"]` và `"/_auth/templates/": ["Mẫu tin nhắn"]` vào `ROUTE_CRUMBS`.
  4. Cập nhật `sidebar.test.tsx` kiểm tra nhãn `/templates`, `teacherActiveKey("/templates")`, `teacherActiveKey("/teacher/templates")`, và hiển thị với `teacherNavForViewer(false)`.
- **Success criteria:** Toàn bộ test matcher, sidebar và lms worker đều pass.
- **Verify:** `pnpm --filter web test src/routes-matcher.test.ts src/components/layout/sidebar.test.tsx && pnpm --filter lms test` exits 0.

### Task 4.2 — Red/Green: Client repo & pure `template-context` helpers
- **Goal:** Tạo client API repo cho `/api/message-templates` và bộ hàm thuần chuyển dữ liệu thật thành map biến `{{...}}`, `buildStudentZaloHref`, `copyTextToClipboard`.
- **Target files and symbols:** `apps/web/src/lib/repos/message-templates.ts`, `apps/web/src/lib/template-context.ts`, `apps/web/src/lib/template-context.test.ts`.
- **Steps:**
  1. Viết `apps/web/src/lib/template-context.test.ts` (red trước):
     - Kiểm tra `buildTemplateContextVariables` với ngữ cảnh hóa đơn (tính `remaining_amount` bằng `invoiceReceived`, format VND, `due_date`, thông tin ngân hàng + `pay_link`, xử lý cả `reason === "NO_BANK_LINK"` lẫn `reason === "PAID"` khi `payment.bank` vắng mặt bằng cách để trống trường ngân hàng thay vì rò chuỗi giả).
     - Kiểm tra ngữ cảnh buổi học (tên buổi, mục tiêu, bài tập gắn buổi, `buildStudentClassSessionUrl`, `zoom_link`, fallback `"các bạn"` khi lớp nhóm không chọn 1 học viên).
     - Kiểm tra `buildStudentZaloHref` ưu tiên `zalo` >= 9 chữ số, fallback `phone`, trả `null` khi không có SĐT.
     - Kiểm tra `copyTextToClipboard` trả `true`/`false` an toàn khi clipboard không khả dụng hoặc reject.
  2. Triển khai `apps/web/src/lib/template-context.ts` và `apps/web/src/lib/repos/message-templates.ts`: dùng chung cache key `["kernel", "message-templates"]` cho `messageTemplatesQueryOptions()` (`staleTime: 60_000`, fetch toàn bộ danh sách để `/templates` và `<TemplateComposerModal>` chia sẻ cache và lọc tiếng Việt không dấu phía client), trong `duplicateMessageTemplate` luôn gửi `headers: { "Content-Type": "application/json" }, body: "{}"` (qua CSRF 415 của `kernel.ts`), và `canWriteMessageTemplates` đọc đồng bộ từ `useData().data.viewer` (kèm helper cho fallback).
- **Success criteria:** Mọi case trong `template-context.test.ts` pass 100%.
- **Verify:** `pnpm --filter web test src/lib/template-context.test.ts` exits 0.

## Verification
- `pnpm --filter web test src/routes-matcher.test.ts src/components/layout/sidebar.test.tsx src/lib/template-context.test.ts` exits 0.
- `pnpm --filter lms test` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
