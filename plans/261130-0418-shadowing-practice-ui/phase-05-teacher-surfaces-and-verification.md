---
phase: 5
title: "Phase 5: Teacher Surfaces (`apps/web`) & End-to-End Verification / POT"
status: pending
priority: P0
effort: "2h"
dependencies: [1, 2, 3, 4]
---

# Phase 5: Teacher Surfaces (`apps/web`) & End-to-End Verification / POT

## Goal

Cập nhật `StudyPackItemViewer` và `AutoSubmissionView` cho giáo viên trên `apps/web`, hoàn thiện kiểm thử liên thông E2E (single spec) + `design:compare` + ảnh POT 3 viewport + code review + docs + ship PR beta vào `develop`.

## Files to Create / Modify

- Modify: `apps/web/src/components/study-packs/study-pack-item-viewer.tsx`
- Modify: `apps/web/src/components/study-packs/study-pack-item-viewer.test.tsx`
- Modify: `apps/web/src/components/grading/auto-submission-view.tsx`
- Modify: `apps/web/src/components/grading/auto-submission-view.test.tsx`
- Create: `apps/e2e/specs/shadowing-lesson.spec.ts`
- Modify: `docs/study-packs-runbook.md` and `DESIGN.md` (khi có delta cần ghi nhận)
- Create: `plans/reports/<issue>-shadowing-*.png` (POT screenshots)

## Tasks & Steps

### Task 5.1 — Viết TDD tests (red phase) và cập nhật `StudyPackItemViewer` & `AutoSubmissionView`
- **Goal:** Giáo viên xem trước Study Pack shadowing sạch đẹp (không lộ `"PASS"`, không bị `NotAllowedError` vì `Permissions-Policy`) và chấm/xem bài nộp shadowing với KPI + highlight từ theo câu, đồng thời giữ an toàn tuyệt đối cho attempt `mcq1` cũ.
- **Target files and symbols:**
  - `apps/web/src/components/study-packs/study-pack-item-viewer.tsx` (`StudyPackItemViewer`)
  - `apps/web/src/components/study-packs/study-pack-item-viewer.test.tsx`
  - `apps/web/src/components/grading/auto-submission-view.tsx` (`AutoSubmissionView`)
  - `apps/web/src/components/grading/auto-submission-view.test.tsx`
- **Steps:**
  1. Trong `study-pack-item-viewer.test.tsx`, thêm test shadowing: tab `"Đề & Đáp án"` hiển thị danh sách câu Anh/Việt đánh số (không có `"Đáp án: PASS"`), tab `"Làm thử"` render `ShadowingLessonWorkspace` ở `mode="preview"` với `disableMicrophone` cho phép nghe & gõ kiểm tra.
  2. Trong `auto-submission-view.test.tsx`, thêm 2 test: (a) submission shadowing render `ShadowingSummaryPanel` + từng câu với verdict/điểm/từ highlight (không render chuỗi JSON thô hay `"PASS"`); (b) submission có `detail.type: "shadowing"` nhưng `questions[i].type === "mcq1"` vẫn render `QuizPaper` + `AttemptCompactList` bình thường.
  3. Cập nhật `study-pack-item-viewer.tsx` nhận diện `isShadowingQuiz(detail.questions, detail.type)` và `auto-submission-view.tsx` nhận diện `isShadowingQuiz(submission.questions, submission.detail.type)`.
- **Success criteria:** Toàn bộ test `web` và `lms` pass 100%.
- **Verify:** `pnpm --filter web test && pnpm --filter web check-types && pnpm --filter lms test && pnpm --filter lms check-types` exits 0.

### Task 5.2 — Chạy toàn bộ Quality Gates, E2E lẻ, `design:compare` và chụp ảnh POT
- **Goal:** Xác minh toàn repo xanh sạch và thu thập bằng chứng trực quan 3 viewport + Light/Dark (KHÔNG chạy full E2E suite ở local).
- **Target files and symbols:**
  - `apps/e2e/specs/shadowing-lesson.spec.ts`
  - `plans/reports/<issue>-shadowing-*.png`
- **Steps:**
  1. Chạy `pnpm check:fix && pnpm check && pnpm check-types && pnpm test`.
  2. Spawn `kongming` cho Post-Implementation Checkpoint.
  3. Tạo `apps/e2e/specs/shadowing-lesson.spec.ts` kiểm thử end-to-end luồng shadowing (take → autosave → reload resume → submit → summary KPIs → detail + rehearsal → teacher viewer + grading) và chụp ảnh POT sạch vào `plans/reports/<issue>-shadowing-*.png` ở `1440x900` (Light & Dark), `768x1024`, `375x812` + kiểm tra 320px không tràn ngang.
  4. Chạy chỉ 1 spec bằng port override:
     `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/shadowing-lesson.spec.ts`
  5. Chạy `pnpm design:compare` và kiểm tra trực tiếp từng file ảnh POT bằng `read_file`.
- **Success criteria:** Tất cả gate, E2E spec lẻ và `design:compare` exit 0; ảnh POT rõ nét, không lỗi bố cục hay tràn ngang.
- **Verify:** All local gates, `specs/shadowing-lesson.spec.ts`, and `pnpm design:compare` exit 0.

### Task 5.3 — Code Review, Cập nhật Docs, Ship Beta PR, Post-PR `kongming` Gate, POT Comment & Merge
- **Goal:** Hoàn tất pipeline `--ship --beta --advice` đúng chuẩn repo.
- **Target files and symbols:**
  - `docs/study-packs-runbook.md`, `DESIGN.md`
  - PR vào `develop` & GitHub issue `#<N>`
- **Steps:**
  1. Spawn `code-reviewer` trên diff và sửa mọi lỗi Critical/Important, cập nhật docs liên quan (`study-packs-runbook.md` / `DESIGN.md`), chạy `kongming` checkpoint sau testing/docs.
  2. Commit sạch (bao gồm `open-design/shadowing-lesson.html` và ảnh `plans/reports/`), push branch, mở PR vào `develop`.
  3. Chạy PR review/fix + mandatory post-PR `kongming` checkpoint, đăng assessment lên PR và issue.
  4. Đăng comment POT đầy đủ kèm ảnh permalink theo commit SHA lên issue `#<N>` và kiểm tra lại bằng `gh issue view <N> --comments`.
  5. Gắn label `ready to ship beta` (gỡ `ready to cook` / `in progress`), merge PR vào `develop`, theo dõi `ci.yml` và `deploy-staging.yml` xanh hoàn toàn, đóng plan.
- **Success criteria:** PR merge vào `develop`, `ci.yml` + `deploy-staging.yml` xanh, issue có POT hợp lệ.
- **Verify:** `gh pr view` shows merged, `gh run list --branch develop --limit 3` shows completed success, `gh issue view <N> --comments` contains POT with valid SHA image links.

## Verification

- `pnpm exec biome check . && pnpm check-types && pnpm test` exits 0
- `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/shadowing-lesson.spec.ts` exits 0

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
