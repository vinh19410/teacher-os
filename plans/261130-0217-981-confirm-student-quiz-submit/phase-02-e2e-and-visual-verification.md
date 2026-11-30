---
phase: 2
title: "Phase 2: Update 6 E2E Specs, Deterministic Drain & POT Screenshots"
status: done
priority: P1
effort: "45m"
dependencies: [1]
---

# Phase 2: Update 6 E2E Specs, Deterministic Drain & POT Screenshots

## Goal

Cập nhật 12 điểm nộp đủ bài trên 6 spec E2E bị ảnh hưởng, nâng cấp test drain-before-submit lên cơ chế chặn `PATCH` xác định, bổ sung kiểm chứng E2E cho luồng xác nhận/huỷ/`Escape`/trả focus/responsive của #981 và chụp bộ ảnh POT 3 viewport × Light/Dark.

## Files to Create / Modify

- Modify: `apps/e2e/specs/student-quiz-take-review.spec.ts`
- Modify: `apps/e2e/specs/assignment-prompt-create.spec.ts`
- Modify: `apps/e2e/specs/student-history.spec.ts`
- Modify: `apps/e2e/specs/student-practice.spec.ts`
- Modify: `apps/e2e/specs/study-pack.spec.ts`
- Modify: `apps/e2e/specs/teacher-grade-submission.spec.ts`
- Create: `plans/reports/981-submit-confirm-*.png` (6 ảnh POT: 1440x900, 768x1024, 375x812 × light/dark)

## Tasks & Steps

### Task 2.1 — Audit E2E specs and update 12 complete-submit sites
- **Goal:** Đảm bảo không còn spec học viên nào giả định 1-click nộp thẳng khi bài làm đầy đủ và không sửa nhầm Teacher Preview sim.
- **Target files and symbols:** 6 file E2E spec đã kiểm kê.
- **Steps:**
  1. Chạy `git grep -n "Nộp bài" -- apps/e2e/specs/` để chốt danh sách không vượt quá 6 file.
  2. Trên 6 file E2E, tại 12 điểm nộp đủ bài (`student-quiz-take-review.spec.ts` dòng 733, 817, 939, 1066, 1150; `assignment-prompt-create.spec.ts` dòng 792; `student-history.spec.ts` dòng 93; `student-practice.spec.ts` dòng 427; `study-pack.spec.ts` dòng 324, 352; `teacher-grade-submission.spec.ts` dòng 421, 722), sau khi bấm nút header `"Nộp bài"`, đợi `alertdialog` `"Xác nhận nộp bài"` hiển thị rồi bấm `confirmDialog.getByRole("button", { name: "Nộp bài" })`.
  3. Giữ nguyên mọi điểm Teacher Preview (`assignment-prompt-create.spec.ts:677`, `study-pack.spec.ts:595`) và các điểm thiếu bài đã dùng `QuizSubmitGuardDialog`.
- **Success criteria:** Mọi click xác nhận đều scope trong `confirmDialog` để tránh lỗi strict mode trùng 2 nút `"Nộp bài"`.
- **Verify:** `git grep -n "Nộp bài" -- apps/e2e/specs/` xác nhận đủ 12 điểm nộp đủ bài đã kèm bước xác nhận `alertdialog`.

### Task 2.2 — Upgrade drain test & add #981 cancel/Escape/focus/responsive/POT coverage
- **Goal:** Chống flake cho bài test drain-before-submit và phủ kiểm chứng E2E đầy đủ cho issue #981.
- **Target files and symbols:** `apps/e2e/specs/student-quiz-take-review.spec.ts`
- **Steps:**
  1. Ở test `does not leak the answer key ... and counts an answer submitted before autosave`, trước khi điền câu 3 (`"khí hậu ẩm"`), dùng `page.route("**/api/student/attempts/*/answer", ...)` giữ request `PATCH` bằng deferred promise + đếm `POST **/api/student/attempts/*/submit` (có `try/finally` release + `unroute`), xác nhận dialog `"Xác nhận nộp bài"`, kiểm tra `patchArrived` và `submitCount === 0`, rồi `releasePatch()` và kiểm kết quả `2 / 2 / 1 / 0`.
  2. Trong `student-quiz-take-review.spec.ts`, bổ sung kiểm chứng luồng #981: bấm «Nộp bài» mở `"Xác nhận nộp bài"` với `0` request `POST /submit`, bấm «Quay lại» đóng và trả focus về nút «Nộp bài», bấm «Nộp bài» rồi nhấn `Escape` đóng và trả focus về nút «Nộp bài», kiểm tra `scrollWidth <= clientWidth` tại `1440×900`, `768×1024`, `375×812`, `320×568` trên cả Light & Dark, và lưu 6 ảnh POT vào `plans/reports/981-submit-confirm-*.png` khi `process.env.CAPTURE_POT_ISSUE === "981"`, rồi khôi phục viewport/theme và xác nhận nộp thành công.
- **Success criteria:** Drain test xác định 100%, test #981 kiểm đầy đủ a11y + 4 viewport × 2 theme + sinh 6 ảnh POT rõ nét.
- **Verify:** `CAPTURE_POT_ISSUE=981 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e student-quiz-take-review.spec.ts` exits 0.

### Task 2.3 — Run remaining 5 affected E2E specs and inspect POT screenshots
- **Goal:** Đảm bảo cả 6 spec E2E bị ảnh hưởng đều xanh cục bộ trên port override `8100–8105` và kiểm mắt 6 ảnh POT.
- **Target files and symbols:** 5 spec E2E còn lại + 6 file `plans/reports/981-submit-confirm-*.png`.
- **Steps:**
  1. Chạy `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e assignment-prompt-create.spec.ts student-history.spec.ts student-practice.spec.ts study-pack.spec.ts teacher-grade-submission.spec.ts`.
  2. Mở đọc 6 ảnh `plans/reports/981-submit-confirm-*.png` để kiểm tra tương phản Light/Dark, layout dialog, và không cắt chữ.
- **Success criteria:** Cả 6 spec E2E xanh (không chạy full suite E2E), 6 ảnh POT hiển thị đúng trên cả Light & Dark.
- **Verify:** Cả hai lệnh `pnpm --filter e2e e2e ...` exit 0 và không còn process E2E orphan trên port `8100–8105`.

## Verification

- `CAPTURE_POT_ISSUE=981 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e student-quiz-take-review.spec.ts` exits 0
- `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e assignment-prompt-create.spec.ts student-history.spec.ts student-practice.spec.ts study-pack.spec.ts teacher-grade-submission.spec.ts` exits 0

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
