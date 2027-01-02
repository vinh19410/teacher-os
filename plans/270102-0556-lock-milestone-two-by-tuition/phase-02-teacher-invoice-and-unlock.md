---
phase: 2
title: "Giáo viên: form hóa đơn và nút mở khóa"
status: pending
priority: P1
dependencies: [1]
---

# Phase 2: Giáo viên: form hóa đơn và nút mở khóa

## Goal
Giáo viên lập hóa đơn theo lần đóng mà không tự tính tiền, và mở chặng 2 cho từng học viên ngay ở danh sách lớp.

### Task 2.1 — Form «Tạo hóa đơn»
- Goal: AC6.
- Target files: `apps/web/src/components/modals/add-invoice-modal.tsx` và test; `lib/data-actions.ts`, `lib/repos/kernel.ts` chuyển tiếp `installment`.
- Steps: nhóm radio «Học phí lần 1/2» (mặc định) và «Nhập số tiền»; cách đầu có ô Học viên, Khóa học (lớp học viên đang học), Lần đóng, và số tiền chỉ đọc; lần đã có hóa đơn thì cảnh báo nhưng vẫn lập được; lớp chưa đặt học phí thì nói rõ và chặn gửi. Cách hai giữ nguyên các ô hiện có.
- Success criteria: payload của cách nhập tự do không đổi so với trước.
- Verify: `pnpm --filter web test -- add-invoice-modal kernel` exits 0.

### Task 2.2 — Cột «Chặng 2» ở tab Học viên
- Goal: nhìn thấy ai đang bị khóa và mở/khóa lại bằng một nút.
- Target files: `apps/web/src/components/class-detail/class-roster-tab.tsx`, `apps/web/src/routes/_auth/classes/$classId.tsx`, `lib/data-actions.ts`, `lib/repos/kernel.ts`, `lib/data-store-reducer.ts`.
- Steps: chỉ hiện cột khi giáo trình của lớp có buổi giữa kỳ và học viên có trạng thái khóa để nói. Nhãn: «Đang khóa» + nút «Mở chặng 2»; «Giáo viên đã mở» + nút «Bỏ mở»; «Đã mở» khi đóng quá 50%.
- Success criteria: giáo viên đứng lớp thấy nút, không thấy số tiền.
- Verify: `pnpm --filter web test -- class-roster classId` exits 0.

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
