---
title: "Require confirmation dialog before submitting student quiz"
description: "Luôn hiển thị hộp thoại xác nhận trong ứng dụng khi học viên bấm «Nộp bài» trên QuizTakeView (#981), gia cố focus/backdrop dark mode của QuizDialog và cập nhật bộ test unit + 6 spec E2E."
status: completed
priority: P1
effort: "2h"
tags: [bugfix, ux, quiz, student, e2e]
created: 2026-11-30
---

# Require confirmation dialog before submitting student quiz (#981)

## Overview

Khắc phục lỗi UX ở issue #981: trong `apps/student/src/components/quiz/quiz-take-view.tsx`, `handleSubmitClick` hiện chỉ mở `QuizSubmitGuardDialog` khi còn câu trống (`unansweredCount > 0`) hoặc phần Writing trống/thiếu từ (`essayGuardOpen`). Khi học viên làm đủ câu trắc nghiệm, viết đủ số từ Writing, hoặc đã tải file Speaking, bấm **«Nộp bài»** gọi thẳng `submitMutation.mutate()` mà không có bước xác nhận, dễ gây nộp nhầm khi còn muốn rà soát lại bài.

Giải pháp giữ nguyên toàn bộ copy cảnh báo (`tone="danger"`) cho trường hợp thiếu bài, bổ sung hàm thuần `resolveSubmitDialogCopy` cho 4 nhánh xác nhận đủ bài (`tone="default"`, tiêu đề `"Xác nhận nộp bài"`), gia cố vòng đời dialog theo `attemptId` (`guardAttemptId`) + chống double-submit (`submitInFlightRef`), chuẩn hoá overlay/focus/a11y của `QuizDialog` theo `DESIGN.md` v2 (`bg-black/50`, `bg-card`, `focus-visible:shadow-[var(--focus-ring)]`, `document` `keydown`, trả focus an toàn), và cập nhật 6 spec E2E bị ảnh hưởng.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. `apps/student/src/components/quiz/quiz-lifecycle-dialogs.tsx`: nâng cấp `QuizDialog` (overlay `bg-black/50`, panel `bg-card`, focus ring v2, listener `keydown` trên `document` qua `onCancelRef`, trả focus an toàn khi đóng, `type="button"` rõ ràng) và mở rộng `QuizSubmitGuardDialog` (`tone?: "default" | "danger"` mặc định `"danger"`, `confirmDisabled?: boolean`).
  2. `apps/student/src/components/quiz/quiz-take-view.tsx`: tách và export `resolveSubmitDialogCopy`, thay `guardOpen` bằng `guardAttemptId` + `submitInFlightRef`, dời `haltedReason`/`submitDisabledReason`/`submitDisabled` và effect dọn state lên trước early return dòng 581, luôn mở dialog xác nhận ở `handleSubmitClick`.
  3. `apps/student/test/quiz-take-view.test.tsx` & `apps/student/test/quiz-navigator.test.tsx`: bổ sung unit test TDD cho 8 nhánh `resolveSubmitDialogCopy`, dialog lifecycle, keyboard/focus, double-submit, timer mềm, retake, và halt/disable.
  4. Cập nhật 6 spec E2E (`student-quiz-take-review.spec.ts`, `assignment-prompt-create.spec.ts`, `student-history.spec.ts`, `student-practice.spec.ts`, `study-pack.spec.ts`, `teacher-grade-submission.spec.ts`), chuyển test drain-before-submit sang chặn `PATCH` xác định, và bổ sung kiểm chứng confirm/cancel/Escape/focus/responsive + ảnh POT tại `plans/reports/981-submit-confirm-*.png`.
- **Explicit Non-Goals:**
  - Không sửa `apps/student/src/components/placement/placement-test-runner.tsx` (luồng kiểm tra đầu vào 5 kỹ năng độc lập — ghi chú follow-up riêng).
  - Không sửa màn hình Teacher Preview / `"Làm thử"` trong `apps/web` (mô phỏng client có nút `"Làm lại"`).
  - Không thay đổi backend API, DB schema, `package.json` version hay `CHANGELOG.md` (PR beta vào `develop`).
  - Không chạy full E2E suite ở local (`AGENTS.md`); chỉ chạy 6 spec liên quan với port override `8100–8105`.

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Luôn mở dialog xác nhận trong ứng dụng khi bấm «Nộp bài» trên `QuizTakeView`, cho phép huỷ bằng «Quay lại» hoặc `Escape` | P0 |
| 2 | Giữ nguyên 100% copy cảnh báo thiếu bài (`tone="danger"`), hiển thị copy xác nhận chuẩn (`tone="default"`) khi đã làm đủ cho cả 4 dạng (Objective, Writing, Hybrid, Speaking) | P0 |
| 3 | Gia cố Rules of Hooks (#702), không rò dialog khi retake (#883), chặn double-submit, sửa overlay dark mode & trả focus an toàn | P1 |
| 4 | Cập nhật 6 spec E2E, vượt toàn bộ local gate, review code, ship beta PR vào `develop`, verify CI/Deploy Staging và đăng POT lên #981 | P1 |

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Dialog Hardening, Take-View Confirmation & Unit TDD](./phase-01-dialog-and-take-view-tdd.md) | Done |
| 2 | [Phase 2: Update 6 E2E Specs, Deterministic Drain & POT Screenshots](./phase-02-e2e-and-visual-verification.md) | Done |
| 3 | [Phase 3: Quality Gates, Code Review, Beta Ship, Merge & POT](./phase-03-review-ship-merge-and-pot.md) | Done |

## Success Criteria

- [x] 100% lượt bấm «Nộp bài» trên `QuizTakeView` (bài giao lớp lẫn tự luyện; Objective, Writing, Hybrid, Speaking; thiếu hay đủ) mở `alertdialog` xác nhận; «Quay lại» và `Escape` đóng dialog, không gửi `POST /submit`, trả focus về nút «Nộp bài».
- [x] `resolveSubmitDialogCopy` phủ đủ 8 nhánh (4 cảnh báo giữ nguyên văn bản cũ + 4 xác nhận đủ bài).
- [x] Không lỗi Rules of Hooks, không rò dialog giữa các lần làm bài (`in_progress -> null -> retake`), tự đóng khi `submitDisabled` bật lên, không gửi trùng `POST /submit` khi click đúp.
- [x] Overlay `bg-black/50` + panel `bg-card` hiển thị rõ trên cả Light và Dark mode, không tràn ngang ở `1440×900`, `768×1024`, `375×812` và `320px`.
- [x] `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter student test`, `pnpm build` và cả 6 spec E2E liên quan pass; PR merge vào `develop`, CI + Deploy Staging xanh, có POT comment kèm ảnh theo SHA trên #981.

## Red Team Review

- **Rules of Hooks (`#702`):** Đưa tính toán `haltedReason`, `submitDisabledReason`, `submitDisabled`, `guardOpen` và 2 `useEffect` (`guardAttemptId` cleanup, `submitInFlightRef` reset) lên **trước** early return dòng 581 của `QuizTakeView` để số lượng hook bất biến khi `attempt` chuyển `null -> in_progress`.
- **Retake & Halt State Leak (`#883`):** Gắn state mở dialog theo `attemptId` (`guardAttemptId`) và tự đóng khi `attemptId === null`, `guardAttemptId !== attemptId`, hoặc `submitDisabled` chuyển `true` (ví dụ 401/org_mismatch hoặc tab khác xóa file Speaking).
- **Double-submit Race:** `submitInFlightRef` chặn đồng bộ ở `handleConfirmSubmit`, reset trong `onError` và khi `attemptId` đổi.
- **Synchronous Focus Contract & Speaking Conflict:** Giữ `cardRef.current?.focus()` đồng bộ trong `useEffect([open])` (không dùng `requestAnimationFrame` để không gãy unit test có sẵn); cleanup chỉ trả focus khi `focusInsideOrLost && prev.isConnected && !disabled`, tránh giật focus khi `SpeakingSubmissionPanel` vừa unmount nút `"Xoá"`.
- **Dark Mode Backdrop Bug:** Thay `bg-primary/40` (trở thành màng trắng đục ở `.dark` vì `--primary` là `oklch(0.922 0 0)`) bằng `bg-black/50` + `bg-card` + `focus-visible:shadow-[var(--focus-ring)]`, và **không** thêm click-backdrop-to-dismiss vì `QuizStartDialog`/`QuizResumeDialog` dùng chung `QuizDialog` để thoát bài.
- **E2E Strict Mode & Drain Determinism:** Mọi E2E phải scope click xác nhận trong `confirmDialog.getByRole("button", { name: "Nộp bài" })` (tránh trùng 2 nút `"Nộp bài"`), và bài test drain-before-submit dùng `page.route` giữ `PATCH` có kiểm soát để không bị vô hiệu khi thao tác dialog vượt 600ms debounce.
