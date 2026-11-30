---
phase: 1
title: "Phase 1: Dialog Hardening, Take-View Confirmation & Unit TDD"
status: done
priority: P0
effort: "45m"
dependencies: []
---

# Phase 1: Dialog Hardening, Take-View Confirmation & Unit TDD

## Goal

Áp dụng quy trình TDD (đỏ -> xanh) để buộc mọi lượt bấm «Nộp bài» trên `QuizTakeView` đi qua hộp thoại xác nhận trong ứng dụng, gia cố vòng đời/a11y/dark-mode của `QuizDialog` và `QuizSubmitGuardDialog`, đồng thời bảo toàn Rules of Hooks và chống double-submit.

## Files to Create / Modify

- Modify: `apps/student/test/quiz-navigator.test.tsx`
- Modify: `apps/student/test/quiz-take-view.test.tsx`
- Modify: `apps/student/src/components/quiz/quiz-lifecycle-dialogs.tsx`
- Modify: `apps/student/src/components/quiz/quiz-take-view.tsx`

## Tasks & Steps

### Task 1.1 — Write failing TDD unit tests for `QuizLifecycleDialogs`, `resolveSubmitDialogCopy`, and `QuizTakeView`
- **Goal:** Tạo bộ test đỏ kiểm chứng 8 nhánh `resolveSubmitDialogCopy`, tương thích ngược + `tone`/`confirmDisabled` của `QuizSubmitGuardDialog`, a11y/focus/dark-mode styling của `QuizDialog`, và luồng xác nhận/huỷ/Escape/double-submit/state-safety của `QuizTakeView`.
- **Target files and symbols:**
  - `apps/student/test/quiz-navigator.test.tsx` (`describe("QuizLifecycleDialogs ...")`)
  - `apps/student/test/quiz-take-view.test.tsx` (`describe("QuizTakeView — submit confirmation dialog (#981)")`)
- **Steps:**
  1. Trong `quiz-navigator.test.tsx`, giữ nguyên các test hiện có và bổ sung test kiểm tra `QuizSubmitGuardDialog` mặc định `tone="danger"`, hỗ trợ `tone="default"` (không render class destructive), hỗ trợ `confirmDisabled`, và `QuizDialog` dùng `bg-black/50`, `bg-card`, `z-[60]`, `type="button"`, không còn `bg-primary/40` hay `outline-hot`.
  2. Trong `quiz-take-view.test.tsx`, thêm test thuần cho `resolveSubmitDialogCopy` phủ đủ 8 nhánh (4 cảnh báo thiếu bài + 4 xác nhận đủ bài cho Speaking, Writing kể cả `minWords: null`, Hybrid gồm fallback `totalQuestions: 0`, và Objective gồm fallback `totalQuestions: 0`).
  3. Thêm test tích hợp `QuizTakeView` cho: (a) Objective 2/2 mở `"Xác nhận nộp bài"`, «Quay lại» và `Escape` đóng dialog + trả focus về nút «Nộp bài» với 0 lần gọi `submitMock`, xác nhận nộp gọi `submitMock` 1 lần; (b) Complete Writing (`>= 250` từ) và Complete Speaking (có media) mở `"Xác nhận nộp bài"`; (c) Click đúp nút xác nhận chỉ gọi `submitMock` 1 lần và mở khoá retry khi reject; (d) Timer mềm hết giờ khi dialog mở không giật focus/không đóng; (e) `in_progress -> null -> att-new` không rò dialog; (f) `submitDisabled` chuyển `true` tự đóng dialog; (g) `QuizDialog` xử lý `Escape` khi focus ở `document.body`, re-render không cướp focus khỏi nút «Quay lại», và click backdrop không gọi `onCancel`.
- **Success criteria:** Các test mới thất bại trên mã nguồn chưa sửa.
- **Verify:** `pnpm --filter student exec vitest run test/quiz-take-view.test.tsx test/quiz-navigator.test.tsx` exits non-zero (red phase).

### Task 1.2 — Harden `QuizDialog` and extend `QuizSubmitGuardDialog`
- **Goal:** Sửa overlay dark mode, focus ring v2, listener `keydown` trên `document` và trả focus an toàn cho `QuizDialog`; mở rộng `QuizSubmitGuardDialog` với `tone` và `confirmDisabled` giữ nguyên tương thích ngược.
- **Target files and symbols:**
  - `apps/student/src/components/quiz/quiz-lifecycle-dialogs.tsx` (`QuizDialog`, `QuizSubmitGuardDialog`)
- **Steps:**
  1. Lưu `onCancel` trong `onCancelRef`; gộp focus ban đầu + `document` `keydown` (`Escape` + `Tab`/`Shift+Tab` trap) + khôi phục focus an toàn (`focusInsideOrLost && prev !== null && prev !== document.body && prev.isConnected && !disabled`) vào một `useEffect` phụ thuộc `[open]`. Giữ `cardEl?.focus()` đồng bộ (không dùng `requestAnimationFrame`). Bỏ `onKeyDown` trên `cardRef`.
  2. Cập nhật class overlay thành `fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4` (không thêm onClick đóng trên backdrop) và panel thành `max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-lg border border-border bg-card p-5 text-card-foreground shadow-lg focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]`.
  3. Thêm `type="button"` cho 2 nút và `flex-wrap` trên container nút.
  4. Mở rộng `QuizSubmitGuardDialog` nhận `tone?: "default" | "danger"` (mặc định `"danger"`) và `confirmDisabled?: boolean`, truyền xuống `<QuizDialog>`.
- **Success criteria:** `QuizDialog` và `QuizSubmitGuardDialog` đáp ứng đầy đủ test trong `quiz-navigator.test.tsx`.
- **Verify:** `pnpm --filter student exec vitest run test/quiz-navigator.test.tsx` exits 0.

### Task 1.3 — Update `QuizTakeView` and export `resolveSubmitDialogCopy`
- **Goal:** Luôn mở dialog xác nhận khi bấm «Nộp bài», bảo đảm an toàn hook/state/double-submit.
- **Target files and symbols:**
  - `apps/student/src/components/quiz/quiz-take-view.tsx` (`SubmitDialogCopy`, `resolveSubmitDialogCopy`, `QuizTakeView`)
- **Steps:**
  1. Định nghĩa và export `SubmitDialogCopy` cùng `resolveSubmitDialogCopy` với đủ 8 nhánh theo thứ tự ưu tiên.
  2. Thay `guardOpen` state bằng `guardAttemptId` (`useState<string | null>(null)`) và thêm `submitInFlightRef = useRef(false)`.
  3. Đưa tính toán `haltedReason`, `submitDisabledReason`, `submitDisabled`, `guardOpen`, và 2 `useEffect` (dọn `guardAttemptId` khi `attemptId === null || guardAttemptId !== attemptId || submitDisabled`; reset `submitInFlightRef` khi `attemptId` đổi) lên **trước** early return dòng 581 (`if (quizQuery.isPending)`). Gỡ khai báo trùng phía dưới.
  4. Reset `submitInFlightRef.current = false` đầu `submitMutation.onError`.
  5. Cập nhật `handleSubmitClick` mở `setGuardAttemptId(attemptId)` khi `!submitDisabled && attemptId !== null`, thêm `handleConfirmSubmit` có guard `submitDisabled || submitInFlightRef.current`, và truyền `submitDialogCopy` + `confirmDisabled={submitDisabled}` vào `<QuizSubmitGuardDialog>`.
- **Success criteria:** Toàn bộ unit test mới và cũ liên quan pass 100%.
- **Verify:** `pnpm --filter student exec vitest run test/quiz-take-view.test.tsx test/quiz-navigator.test.tsx test/speaking-submission-panel.test.tsx test/text-bg-guard.test.ts` exits 0.

## Verification

- `pnpm --filter student exec vitest run test/quiz-take-view.test.tsx test/quiz-navigator.test.tsx test/speaking-submission-panel.test.tsx test/text-bg-guard.test.ts` exits 0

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
