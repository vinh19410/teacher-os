---
phase: 1
title: "Server: quy tắc khóa và các điểm chặn"
status: pending
priority: P1
dependencies: []
---

# Phase 1: Server: quy tắc khóa và các điểm chặn

## Goal
Mọi đường API của học viên áp dụng đúng quy tắc khóa chặng 2; giáo viên có API mở khóa.

### Task 1.1 — Hàm tính dùng chung
- Goal: một nguồn duy nhất cho tỷ lệ 50% và cách chia hai lần.
- Target files: tạo `packages/api/src/tuition-milestone.ts` và `tuition-milestone.test.ts`.
- Steps: viết test trước, rồi `splitTuitionFee(fee)` → `{1: floor(fee/2), 2: fee - floor(fee/2)}`; `isTuitionMilestoneLocked({tuitionFee, paid, unlocked})`; `installmentInvoiceType(1|2)` → «Học phí lần 1/2»; hằng `MILESTONE_LOCKED_CODE` và câu thông báo cho học viên.
- Success criteria: học phí lẻ 9.999.999 đóng đủ lần 1 vẫn khóa; đúng 50% khóa; hơn 1 đồng mở; `null` không khóa.
- Verify: `pnpm --filter @teacher-os/api test -- tuition-milestone` exits 0.

### Task 1.2 — Cột lưu việc mở tay
- Goal: `enrollment` có `milestone_two_unlocked_at` (timestamp_ms, null) và `milestone_two_unlocked_by` (text, null, không FK).
- Target files: `packages/db/src/schema/enrollment.ts`, migration 0148 sinh bằng `pnpm --filter @teacher-os/db db:generate`.
- Steps: sửa schema, sinh migration, đọc lại SQL: chỉ được có hai câu `ALTER TABLE ... ADD`.
- Success criteria: không tạo lại bảng, không chạm dữ liệu cũ.
- Verify: file SQL mới chỉ chứa `ALTER TABLE \`enrollment\` ADD`.

### Task 1.3 — Loader khóa
- Goal: `loadMilestoneLocks(db, orgId, studentId, classId?)` → `Map<classId, khóa>` chỉ gồm lớp đang khóa; khóa trả lời được buổi `(date, makeupFromDate)` có bị chặn không.
- Target files: tạo `apps/server/src/lib/milestone-lock.ts`; thêm `findFirstMidtermDate` dùng `loadClassCurriculumSummary`.
- Steps: một truy vấn lấy enrollment `active` của học viên, học phí, cờ mở tay và tổng đã thu; chỉ tải giáo trình cho lớp không đạt quy tắc học phí. Học viên đã đóng đủ chỉ tốn một truy vấn.
- Success criteria: AC1, AC2, AC7 ở tầng loader.
- Verify: `pnpm --filter server test -- milestone-lock` exits 0.

### Task 1.4 — Chặn ở đường học viên
- Goal: AC3.
- Target files: `apps/server/src/routes/student.ts` (`/overview`, `/classes/:classId`, `/sessions/:date`, `/zoom-join`, `/recording/video`, `/schedule`, `/test-deliveries/:deliveryKey`, `/assignments/:id/quiz`, `/audio`, `/quiz/start`), `routes/student-class.ts` (`loadNextSession`, `loadClassAssignmentItems`), `routes/student-materials.ts`; contract `StudentClassLesson.locked`, `StudentNextSession.locked`.
- Steps: (1) test đỏ cho từng route; (2) thêm hàm `redactLockedLesson` bỏ zoom/recording/số lượng; (3) lọc bài chưa nộp của buổi khóa trong `loadClassAssignmentItems`; (4) trả 403 `MILESTONE_LOCKED` ở các route mở nội dung.
- Success criteria: bài đã nộp vẫn xem và nghe lại được.
- Verify: `pnpm --filter server test -- milestone-lock student` exits 0.

### Task 1.5 — Email nhắc link Zoom và nhắc hạn bài
- Goal: AC4.
- Target files: `apps/server/src/lib/notifications/session-link-reminder.ts`, `daily-deadline-reminder.ts`.
- Steps: sau khi buổi nằm trong cửa sổ và có link, bỏ qua học viên đang bị khóa, không tạo `notification_record`.
- Verify: `pnpm --filter server test -- session-link-reminder milestone-lock` exits 0.

### Task 1.6 — API mở khóa và snapshot
- Goal: AC5.
- Target files: `routes/kernel.ts` thêm `PUT /api/classes/:id/students/:studentId/milestone-two` body `{unlocked: boolean}`; `lib/access/route-scope-registry.ts` khai `class`; `routes/snapshot.ts` thêm `milestoneTwo: {feeLocked, unlockedByTeacher}` vào enrollment cho mọi vai trò.
- Steps: cập nhật enrollment `active` theo org + lớp + học viên; 404 khi không có. Trợ giảng (`ta`) bị từ chối.
- Verify: `pnpm --filter server test -- milestone-lock route-scope-registry class-teacher` exits 0.

### Task 1.7 — Hóa đơn học phí lần 1/2
- Goal: server tự kiểm số tiền của hóa đơn theo đợt.
- Target files: `packages/api/src/contracts.ts` (`invoiceCreateSchema` thêm `installment: 1|2` tùy chọn), `routes/kernel.ts` `POST /invoices`.
- Steps: có `installment` thì số tiền phải khớp học phí hiện tại của lớp, lệch trả 409 có câu giải thích; ghi `type` là «Học phí lần N».
- Verify: `pnpm --filter server test -- milestone-lock kernel` exits 0.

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
