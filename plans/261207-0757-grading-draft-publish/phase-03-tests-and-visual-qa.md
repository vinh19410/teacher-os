---
title: "Phase 3: Tests and Visual QA"
status: done
---

# Phase 3: Tests and Visual QA

## Goal
Cập nhật 5 spec E2E liên quan, bổ sung kịch bản E2E lưu nháp dang dở → reload → ẩn với học viên → popup xác nhận → gửi điểm → cập nhật sau publish, chụp ảnh POT 3 viewport Light/Dark và hoàn tất code review cùng gate local.

## Files to Create / Modify
- Modify: `apps/e2e/specs/teacher-grade-submission.spec.ts`
- Modify: `apps/e2e/specs/ai-grading-ac-001.spec.ts`
- Modify: `apps/e2e/specs/ai-grading-ac-004.spec.ts`
- Modify: `apps/e2e/specs/manual-student-and-trial-grading.spec.ts`
- Modify: `apps/e2e/specs/hybrid-multi-skill-assignment.spec.ts`
- Modify: `CHANGELOG.md`
- Create: `plans/reports/<ISSUE_NUMBER>-grading-draft-publish-*.png`

## Tasks & Steps

### Task 3.1 — Cập nhật 5 spec E2E và chụp screenshot POT 3 viewport Light/Dark
- **Goal:** Xác minh end-to-end đầy đủ luồng lưu nháp dang dở, popup xác nhận, sửa điểm sau publish trên app thật (chỉ chạy 5 spec lẻ, không chạy full E2E).
- **Target files and symbols:** `teacher-grade-submission.spec.ts`, `ai-grading-ac-001.spec.ts`, `ai-grading-ac-004.spec.ts`, `manual-student-and-trial-grading.spec.ts`, `hybrid-multi-skill-assignment.spec.ts`.
- **Steps:**
  1. Cập nhật selector/nhãn nút + bước bấm xác nhận trên modal trong 5 spec E2E.
  2. Bổ sung luồng chấm dang dở → `Lưu nháp` → reload giữ nguyên → kiểm tra badge `/grading` → kiểm tra học viên chưa thấy điểm → bấm `Gửi điểm` → bấm `Hủy` trên popup → bấm lại `Gửi điểm` + `Xác nhận gửi điểm` → học viên thấy kết quả → `Cập nhật điểm` sau publish → chụp screenshot POT tại `1440×900`, `768×1024`, `375×812` (Light & Dark) và kiểm không tràn ngang `320×812` trong `teacher-grade-submission.spec.ts`.
  3. Chạy 5 spec E2E với port override `8100–8105` và kiểm tra trực quan từng file ảnh POT.
- **Success criteria:** Cả 5 spec E2E pass 100%, không tràn ngang ở 320/375/768/1440px, ảnh POT hợp lệ.
- **Verify:** `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/teacher-grade-submission.spec.ts specs/ai-grading-ac-001.spec.ts specs/ai-grading-ac-004.spec.ts specs/manual-student-and-trial-grading.spec.ts specs/hybrid-multi-skill-assignment.spec.ts` exits 0.

### Task 3.2 — Chạy gate local, Code Review, Kongming check và cập nhật `CHANGELOG.md`
- **Goal:** Đảm bảo chất lượng code, lint, types, tests và nhận xét review sạch trước khi tạo PR.
- **Target files and symbols:** Toàn bộ diff trên branch và `CHANGELOG.md`.
- **Steps:**
  1. Chạy `pnpm check`, `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`.
  2. Chạy `/ak-code-review --pending --advice` (spawn `code-reviewer` + `kongming`), sửa toàn bộ lỗi Critical/Important (nếu có) và chạy lại gate liên quan.
  3. Cập nhật `CHANGELOG.md` dưới ngày `2026-12-07` kèm `#<ISSUE_NUMBER>`.
- **Success criteria:** `pnpm exec biome check .`, `pnpm check-types`, `pnpm test` đều exit 0 và không còn blocker từ review.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm test` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.
