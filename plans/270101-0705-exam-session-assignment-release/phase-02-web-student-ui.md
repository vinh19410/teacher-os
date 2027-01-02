---
phase: 2
title: "Giao diện giáo viên và học viên"
status: completed
priority: P1
dependencies: [1]
---

# Phase 2: Giao diện

## Goal
Giáo viên biết trước và sau khi giao rằng bài chưa mở, mở sớm được; học viên đang mở trang buổi thi tự thấy bài khi tới giờ.

## Files to Create / Modify
- Create: `apps/web/src/components/assignments/release-assignments-modal.tsx` và test
- Modify (web): `lib/mock-data.ts`, `lib/repos/class-assignments.ts`, `lib/repos/kernel.ts`, `lib/data-actions.ts`, `lib/data-store-reducer.ts`, `components/assignments/assignment-status.ts`, `components/assignments/assignment-bank-helpers.ts`, `components/assignments/edit-assignment-deadline-modal.tsx`, `components/classes/class-assignments-tab.tsx`, `components/classes/assign-class-prompt-modal.tsx`, `components/homework-hub/assigned-view.tsx`, `components/class-detail/class-sessions-section.tsx`, `components/templates/template-composer-modal.tsx`, `lib/dashboard-from-kernel.ts`, `lib/use-kernel-form-submit.ts`, `routes/_auth/classes/$classId.tsx`
- Modify (student): `components/class/session-detail-view.tsx`, `lib/repos/student.ts`

## Tasks & Steps

### Task 2.1 — Test đỏ
- Goal: test component cho nhãn «Chưa mở», nút và hộp thoại mở sớm, lời báo trong hộp thoại giao bài, câu trống ở trang buổi thi của học viên.
- Verify: các file test mới thoát khác 0 vì assertion.

### Task 2.2 — Giáo viên
- Steps: `rollupStatus` có nhãn «Chưa mở» nên bộ lọc «Đang mở» không tính bài khóa. Dòng bài ghi «Tự mở lúc HH:mm dd/mm/yyyy» hoặc «Chờ bạn mở», kèm nút «Mở sớm». Hộp thoại xác nhận liệt kê bài còn khóa cùng buổi, chọn sẵn tất cả. Hộp thoại giao bài báo giờ mở và bắt hạn nộp sau giờ đó. Mẫu tin nhắn gửi học viên không chèn tên bài còn khóa.

### Task 2.3 — Học viên
- Steps: trang buổi thi chưa bắt đầu ghi «Bài thi sẽ hiện ở đây khi tới giờ bắt đầu buổi.», không nói đã có đề hay chưa; truy vấn tự tải lại ngay sau giờ bắt đầu.
- Verify (2.2–2.3): `ak host gate -- pnpm --filter web test`, `ak host gate -- pnpm --filter student test`, `pnpm check-types` thoát 0; ảnh 1440×900, 768×1024, 375×812 không tràn ngang, sáng và tối.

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
