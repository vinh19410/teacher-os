---
title: "Phase 5: Màn giáo viên"
status: todo
---

# Phase 5: Màn giáo viên

## Goal
Giáo viên tìm lại bộ đề, giao cho lớp và quản lý như một bài.

## Tasks & Steps

### Task 5.1 — Commands, test first
- Goal: web gọi được các API nhóm.
- Target files: `apps/web/src/lib/repos/kernel.ts`, kiểu action trong `lib/data-store.tsx`, `lib/mock-data.ts`, `lib/repos/kernel-command.test.ts`.
- Steps: thêm `assign-class-test`; `recall-class-assignment` nhận `deliveryKey`; thêm `testDelivery` vào `ClassAssignment`.
- Success criteria: test ánh xạ lệnh viết trước, xanh sau khi sửa.
- Verify: `pnpm --filter web exec vitest run src/lib/repos/kernel-command.test.ts` exits 0.

### Task 5.2 — Test list view
- Goal: tìm lại bộ đề đã tạo.
- Target files: `homework-hub-search.ts`, `homework-hub-frame.tsx`, `homework-hub/tests-view.tsx` (mới), `routes/_auth/assignments/index.tsx`.
- Steps: thêm khung nhìn `view=tests` «Bộ đề»: ô tìm trong URL debounce 300ms, mỗi dòng có tên, loại, số phần, phần chưa sẵn sàng, «Mở», «Giao cho lớp»; trạng thái trống dẫn tới trang tạo. Giao diện `classic` không đọc `view`, nên thêm lối «Bộ đề» ở đầu trang Bài tập và cho `view=tests` hiện ở cả hai kiểu.
- Success criteria: test hiển thị, tìm và trạng thái trống xanh ở cả `simple` và `classic`.
- Verify: `pnpm --filter web exec vitest run src/components/homework-hub` exits 0.

### Task 5.3 — Assign dialog
- Goal: giao một bộ cho nhiều lớp.
- Target files: `components/assignments/assign-prompt-to-classes-modal.tsx`, `test-builder-shell.tsx`, `routes/_auth/assignments/tests/$id.tsx` (màn chỉ xem của giáo viên đứng lớp), `routes/_auth/classes/$classId.tsx` và `components/classes/assign-class-prompt-modal.tsx` (tách phần tính buổi học hợp lệ và kiểm hạn so với giờ thi ra helper dùng chung).
- Steps:
  1. Cho hộp thoại hiện có nhận `prompt` hoặc `test`, dùng chung phần chọn lớp, hạn và xử lý lỗi từng lớp.
  2. Với `test`: danh sách phần, chặn khi có phần nháp và nêu tên phần, báo giới hạn thời gian chưa áp dụng khi bộ đề có đặt, cảnh báo đề đã giao riêng cho lớp (vẫn cho giao). Chọn đúng một lớp thì có ô buổi học, kèm lời nhắc bài thi bị giữ và kiểm «hạn nộp trước giờ thi» như hộp thoại hiện có. Chọn nhiều lớp thì ghi rõ học viên thấy bộ đề ngay.
  3. Với preset cũ, ghi rõ mỗi phần đánh số câu lại từ 1 khi học viên làm.
  4. Mỗi lớp giữ một `deliveryKey` suốt các lần thử lại. Lớp đã có nhóm gồm đúng các đề này thì mặc định khóa, kèm nút «Giao lại».
  5. Trang bộ đề đã lưu có nút «Giao cho lớp», khóa khi còn thay đổi chưa lưu.
- Success criteria: test hộp thoại xanh, test giao một đề cũ không đổi.
- Verify: `pnpm --filter web exec vitest run src/components/assignments src/components/assignment-tests` exits 0.

### Task 5.4 — Delivered groups
- Goal: bài đã giao hiện theo bộ.
- Target files: `lib/test-delivery.ts` (mới), `assigned-view.tsx`, `class-assignments-tab.tsx`, `class-sessions-section.tsx`, `recall-class-assignment-modal.tsx`, `edit-assignment-deadline-modal.tsx`, `release-assignments-modal.tsx` (một ô chọn cho cả bộ), `homework-hub-frame.tsx`, `routes/_auth/classes/$classId.tsx`, `today-tasks.tsx`, `dashboard.tsx`, `lib/exam-lock.ts` (`shareableSessionAssignments`, `examsWaitingForViewer`), `prompt-preview-panel.tsx`.
- Steps: mọi số đếm đi qua `groupDeliveries` của `lib/test-delivery.ts`; «Giao bổ sung» nằm ở khối nhóm và tính học viên thiếu bất kỳ phần nào; hồ sơ học viên vẫn liệt kê từng phần, kèm tên bộ; khối nhóm có tên bộ, hạn, số phần và một menu thao tác; bên trong là từng phần với chấm bài như cũ và không có menu riêng. Hộp thoại đổi hạn, thu hồi, mở sớm ghi rõ áp dụng cho cả bộ.
- Success criteria: có phần đã nộp thì không có «Thu hồi»; số đếm bài tính cả bộ là một.
- Verify: `pnpm --filter web exec vitest run` exits 0; `pnpm --filter web check-types` exits 0.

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
