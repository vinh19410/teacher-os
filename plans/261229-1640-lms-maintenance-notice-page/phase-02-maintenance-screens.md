---
phase: 2
title: "Maintenance screens"
status: completed
priority: P1
effort: "4h"
dependencies: [1]
---

# Phase 2: Maintenance screens

## Goal
Người dùng thấy trang bảo trì đúng lúc; super admin có màn bật/tắt.

## Files to Create / Modify
- Create: `packages/ui/src/lib/maintenance-watch.ts`, `packages/ui/src/components/maintenance/maintenance-page.tsx`, `maintenance-gate.tsx` (+ test)
- Create: `apps/admin/src/routes/_auth/maintenance.tsx` (+ test), `apps/admin/src/lib/repos/maintenance.ts`
- Modify: `apps/web/src/main.tsx`, `apps/web/src/routes/__root.tsx`, `apps/student/src/main.tsx`, `apps/student/src/routes/__root.tsx`, `apps/admin/src/components/layout/admin-shell.tsx`
- Modify: `apps/lms/src/routes/login.tsx`, `apps/lms/src/lib/staff-invitation-api.ts`, `apps/lms/src/routes-matcher.ts` và `packages/auth/src/role.ts` (đăng ký segment `maintenance` thuộc `platform`)
- Modify: `apps/web/src/lib/repos/kernel.ts`, `apps/web/src/lib/repos/bank-link.ts`, `apps/student/src/lib/quiz-attempt-store.ts`, `apps/student/src/components/placement/placement-speaking-step.tsx` (+ test)
- Modify: `CHANGELOG.md`, `AGENTS.md`, `docs/production-release-runbook.md`

## Tasks & Steps

### Task 2.1 — Watch và gate, test trước
- Goal: 503 MAINTENANCE hoặc trạng thái bật thì trang phủ lên; tắt thì gỡ ra, app không unmount.
- Steps: watch bọc `fetch` (trả nguyên phản hồi), hỏi trạng thái lúc khởi động, khi tab hiện lại, mỗi 60 giây khi mở và 15 giây khi đang phủ; lỗi mạng giữ trạng thái cũ. Gate dùng `<dialog>.showModal()`, chặn Escape ở pha capture của `window`, `pointer-events-auto`. Phủ ngay từ lúc mở trang thì khi hết bảo trì tải lại trang; phủ giữa chừng thì gỡ ra, tải lại các query đang lỗi và `router.invalidate()` chỉ khi có match lỗi. Mở lại dialog nếu trình duyệt tự đóng.
- Verify: `pnpm --filter @teacher-os/ui test -- maintenance` exit 0.

### Task 2.2 — Gắn vào web và student
- Verify: `pnpm --filter web check-types && pnpm --filter student check-types` exit 0.

### Task 2.2b — Cách client hiểu 503 MAINTENANCE
- Steps: `classifyWriteFailure` trả `definite-failure`; `fetchBankLink` ném lỗi; hàng đợi tự lưu bài làm không gửi khi đang phủ và gửi một lần khi mở lại; phần thi nói dừng và đọc lại câu hiện tại.
- Verify: `pnpm --filter web test` và `pnpm --filter student test` exit 0.

### Task 2.3 — Màn quản trị
- Steps: hai ô `datetime-local` ghi rõ giờ Việt Nam, mặc định từ = bây giờ, đến = +1 giờ; bật phải qua hộp thoại xác nhận; đang bật thì cho lưu giờ mới và nút tắt không phụ thuộc form.
- Verify: `pnpm --filter admin test` và `pnpm --filter lms test` exit 0.

### Task 2.4 — /login, trang lời mời, tài liệu
- Verify: `pnpm check && pnpm check-types` exit 0; kiểm tra tay trên trình duyệt ở 1440×900, 768×1024, 375×812, sáng và tối.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
