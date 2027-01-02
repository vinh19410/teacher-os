---
phase: 1
title: "Tests & Implementation"
status: completed
priority: P3
effort: "30m"
dependencies: []
---

# Phase 01: Tests & Implementation

## Goal
Hai lỗi bố cục có kiểm tra hồi quy chạy trên trình duyệt thật, và được sửa bằng class Tailwind.

## Files to Modify
- `apps/e2e/specs/student-class-detail.spec.ts`
- `apps/e2e/specs/teacher-grade-submission.spec.ts`
- `apps/student/src/components/class/class-detail-view.tsx` (`TodoBanner`)
- `apps/web/src/components/grading/submission-view.tsx` (`submission-prompt-toggle`)

## Tasks & Steps

### Task 1.1 — Viết kiểm tra hồi quy, chạy thấy đỏ
- Goal: lỗi được tái hiện bằng số đo, không bằng tên class.
- Steps:
  1. `student-class-detail.spec.ts`: thêm test mở chi tiết lớp ở 320px và 375px, với tên lớp thường và tên lớp dài liền chữ (đổi trong phản hồi API bằng `page.route`). Đo: mép trên của nút nằm dưới mép dưới của khối chữ; mép phải khối chữ chạm mép trong của dải (sai số 1px); nút rộng bằng lòng dải; trang không cuộn ngang. Ở 640px: nút và khối chữ cùng hàng.
  2. `teacher-grade-submission.spec.ts`: sau khi trang chấm hiện bài viết, ở 320px và 375px kiểm tra chữ của `submission-prompt-toggle` nằm trên một dòng (`Range.getClientRects`), cả khi mở và khi thu gọn.
- Success criteria: cả hai kiểm tra hỏng vì số đo, không vì lỗi chuẩn bị dữ liệu.
- Verify: chạy hai test này thoát khác 0 với assertion failure ở các số đo mới; test xanh ở bước này là sai.

### Task 1.2 — Sửa bố cục
- Goal: hai kiểm tra chuyển xanh.
- Steps:
  1. `TodoBanner`: khối chữ thành `wrap-anywhere min-w-0 flex-1`; link thêm `h-11 w-full justify-center sm:h-9 sm:w-auto` (bỏ `h-9` cũ).
  2. `submission-prompt-toggle`: thêm `shrink-0 whitespace-nowrap`.
- Success criteria: không đổi markup, chữ hay accessible name.
- Verify: chạy lại lệnh ở Task 1.1 thoát 0.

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
