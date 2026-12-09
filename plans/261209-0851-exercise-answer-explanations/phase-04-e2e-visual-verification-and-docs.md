---
title: "Phase 4: E2E, Visual Verification & Docs"
status: done
priority: P1
effort: "4h"
dependencies: [3]
---

# Phase 4: E2E, Visual Verification & Docs

## Overview

Kiểm chứng đầu cuối bằng Playwright E2E (chỉ chạy spec liên quan theo `AGENTS.md`), chụp ảnh POT 3 viewport + dark mode, chạy `pnpm design:compare`, vượt qua toàn bộ quality gates (`biome check`, `check-types`, `test`, `build`), code review với `--advice`, và cập nhật `DESIGN.md`.

## Goal

Đạt trạng thái sẵn sàng ship hai giai đoạn (`develop` rồi `main`) với bằng chứng kiểm thử đầy đủ và không có lỗi lint/type/build/visual.

## Files to Create / Modify

- Modify: `apps/e2e/specs/student-quiz-ai-explanation.spec.ts`
- Modify: `DESIGN.md`
- Create: `plans/reports/1244-answer-explanation-highlight-desktop-light.png`
- Create: `plans/reports/1244-answer-explanation-highlight-tablet-light.png`
- Create: `plans/reports/1244-answer-explanation-highlight-mobile-light.png`
- Create: `plans/reports/1244-answer-explanation-highlight-desktop-dark.png`

## Requirements

- [x] Cập nhật `student-quiz-ai-explanation.spec.ts` kiểm tra hiển thị refs tiếng Anh, click nhảy highlight trong passage, click badge `Câu N` quay lại câu, toggle `"Dẫn chứng đáp án"`, tái sử dụng cache giữa 2 học viên, view giáo viên `/grading/:attemptId`, 3 viewport + 320px không tràn ngang, dark mode.
- [x] Chạy targeted E2E với port override (`8100–8105`) và `CAPTURE_POT=1`, không chạy full suite E2E.
- [x] Chạy `pnpm design:compare`, `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, `pnpm build`.
- [x] Thực hiện `/ak-code-review --pending --advice` và cập nhật `DESIGN.md` cho token `--evidence-highlight*`.

## Implementation Steps

### Task 4.1 — Cập nhật & chạy targeted Playwright E2E + chụp POT
- **Goal**: Xác minh luồng tương tác thật trên trình duyệt cho cả học viên lẫn giáo viên và sinh ảnh POT mới (không xóa/ghi đè ảnh `1094-ai-explanation-*.png` cũ).
- **Target files and symbols**: `apps/e2e/specs/student-quiz-ai-explanation.spec.ts`.
- **Steps**:
  1. Bổ sung assertions vào `student-quiz-ai-explanation.spec.ts`: kiểm tra chip `quiz-review-evidence-ref`, click chip kích hoạt `mark.evidence-hl[data-active="true"]`, chồng lấn câu 2 & câu 3 trên cùng câu văn với 2 badge `Câu 2` & `Câu 3`, toggle `"Dẫn chứng đáp án"` + tự bật lại khi bấm ref chip lúc đang tắt, click `evidence-question-badge` nhảy về `fieldset[data-question]`, kiểm tra học viên 2 nhận nguyên cache + refs, kiểm tra giáo viên `/grading/:attemptId` thấy non-split passage highlight + click ref chip, giữ block `1094-ai-explanation-*.png` sau gate `CAPTURE_POT_ISSUE === "1094"` và chụp 4 ảnh POT mới `plans/reports/1244-answer-explanation-highlight-*.png`.
  2. Chạy targeted E2E với port override `8100–8105` trên `student-quiz-ai-explanation.spec.ts` và `teacher-auto-graded-review.spec.ts` (tuyệt đối không chạy full E2E ở local theo `AGENTS.md`).
- **Success criteria**: Cả 2 spec pass 100%, 4 ảnh POT được tạo sạch không tràn ngang.
- **Verify**: `CAPTURE_POT=1 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/student-quiz-ai-explanation.spec.ts specs/teacher-auto-graded-review.spec.ts` exits 0.

### Task 4.2 — `design:compare`, Quality Gates, Local Code Review, Docs & Dual-Stage Ship Strategy
- **Goal**: Đảm bảo chuẩn UI, chất lượng code, tài liệu hệ thống và chuẩn bị ship 2 chặng (`develop` → `main` qua branch sạch từ `origin/main` để tránh xung đột 6 file diverge `0.0.41` vs `0.0.43`).
- **Target files and symbols**: `DESIGN.md`, `CHANGELOG.md`, `package.json` (chỉ ở Stage 2 trên branch cắt từ `origin/main`).
- **Steps**:
  1. Chạy `pnpm design:compare` (kiểm tra screenshot UI không hỏng layout).
  2. Cập nhật `DESIGN.md` ghi chú bộ token `--evidence-highlight*` và quy ước highlight dẫn chứng.
  3. Chạy `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, `pnpm build`.
  4. Spawn `code-reviewer` cho local review (`--pending --advice`), sửa toàn bộ Critical/Important findings rồi chạy lại gate.
  5. Khi ship `--both`: Stage 1 PR trực tiếp từ `vinh19410/feat-exercise-answer-explanations` vào `develop` → merge → `deploy-staging.yml` xanh; Stage 2 cắt branch mới từ `origin/main`, cherry-pick commit tính năng, bump `0.0.43 → 0.0.44` và cập nhật `CHANGELOG.md` trước khi PR vào `main`.
- **Success criteria**: Tất cả gates exit 0; 0 Critical/Important review findings còn tồn.
- **Verify**: `pnpm exec biome check . && pnpm check-types && pnpm test && pnpm build` exits 0.

## Todo

- [x] Task 4.1: Cập nhật & chạy targeted Playwright E2E + POT
- [x] Task 4.2: `design:compare`, gates, local code review & `DESIGN.md`

## Success Criteria

- [x] E2E targeted specs, `design:compare`, `biome`, `check-types`, `test`, `build` và code review đều xanh hoàn toàn.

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
