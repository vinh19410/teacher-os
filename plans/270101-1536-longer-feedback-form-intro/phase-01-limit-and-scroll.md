---
phase: 1
title: "Giới hạn mới và vùng cuộn"
status: in-progress
priority: P2
effort: "2h"
dependencies: []
---

# Phase 1: Giới hạn mới và vùng cuộn

## Goal

Mô tả mở đầu dài tới 2000 ký tự, soạn được, lưu được và đọc được mà không che câu hỏi.

## Files to Create / Modify

- Modify: `packages/api/src/feedback-contracts.ts`, `packages/api/src/feedback-contracts.test.ts`
- Modify: `apps/student/src/components/feedback/student-feedback-modal.tsx`, `student-feedback-popup.test.tsx`
- Modify: `packages/ui/src/components/feedback/feedback-live-preview.tsx`, `feedback-form-builder.test.tsx`
- Modify: `CHANGELOG.md`

## Tasks & Steps

### Task 1.1 — Test đỏ
- Goal: test mô tả hành vi mới và fail trên code cũ.
- Target files: ba file test ở trên.
- Steps:
  1. Contract: mô tả 2000 ký tự hợp lệ và 2001 bị từ chối, cho cả schema tạo và sửa. Viết số thẳng, không qua hằng.
  2. Popup học viên: mô tả nằm trong vùng `student-feedback-scroll-area`, còn tiêu đề và nút gửi nằm ngoài;
     `aria-describedby` vẫn trỏ đúng mô tả.
  3. Trình soạn: bộ đếm hiện `/2000 ký tự`; mô tả trong bản xem trước nằm trong `feedback-preview-scroll-area`.
- Verify: chạy ba file test, exit khác 0 do assertion ở các test mới. Test mới pass ngay là sai.

### Task 1.2 — Nâng giới hạn
- Goal: hằng dùng chung là 2000.
- Target files: `packages/api/src/feedback-contracts.ts` (`FEEDBACK_LIMITS.DESCRIPTION_MAX`).
- Steps: đổi `500` thành `2000`.
- Verify: test contract exit 0.

### Task 1.3 — Đưa mô tả vào vùng cuộn
- Goal: phần đầu cố định chỉ còn biểu tượng, nút đóng, ngữ cảnh và tiêu đề.
- Target files: `student-feedback-modal.tsx`, `feedback-live-preview.tsx`.
- Steps:
  1. Chuyển đoạn mô tả và dòng «Câu hỏi bắt buộc» vào đầu vùng cuộn, sau các thông báo lỗi/phiên bản (thông báo giữ
     vị trí trên cùng), trước câu hỏi đầu tiên.
  2. Giữ `id={descId}` cho cả hai nhánh có và không có mô tả.
  3. Popup học viên: vùng cuộn nhận focus bằng bàn phím (`tabIndex={0}`, `role="group"`, `aria-label`, viền focus) để
     người chỉ dùng bàn phím cuộn đọc được mô tả dài.
- Verify: ba file test exit 0.

### Task 1.4 — Kiểm trên trình duyệt và changelog
- Goal: chứng minh AC3 bằng kích thước thật.
- Steps: dựng popup và bản xem trước với mô tả 2000 ký tự (cả ca xuống dòng liên tục) ở ba viewport, đo vị trí nút gửi và tiêu đề, chụp ảnh. Thêm
  một mục vào `CHANGELOG.md`.
- Verify: nút gửi và tiêu đề nằm trọn trong viewport ở cả ba cỡ; cuộn tới được câu hỏi cuối.

## Verification

- `pnpm exec biome check .`, `pnpm check-types`, test của `@teacher-os/api`, `@teacher-os/ui`, `student`, `server` (feedback).
- E2E lẻ: `student-feedback-form.spec.ts`.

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
