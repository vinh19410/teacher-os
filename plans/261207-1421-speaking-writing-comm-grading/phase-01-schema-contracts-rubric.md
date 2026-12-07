---
title: "Phase 1: Shared Rubric, Contracts & DB Migration"
status: completed
---

# Phase 1: Shared Rubric, Contracts & DB Migration

## Goal
Xây dựng dữ liệu Rubric FOU&FT, các helper phân biệt `ielts` vs `communication_100`, cập nhật Zod contracts tương thích ngược và thêm cột `grade_scale` vào `quiz_attempt` và `ai_grading_draft`.

## Files to Create / Modify
- Create: `packages/api/src/lib/communication-rubric.ts`
- Create: `packages/api/src/lib/communication-rubric.test.ts`
- Modify: `packages/api/src/lib/ielts-band.ts`, `packages/api/src/lib/ielts-band.test.ts`
- Modify: `packages/api/src/lib/objective-score.ts`, `packages/api/src/lib/objective-score.test.ts`
- Modify: `packages/api/src/contracts.ts`
- Modify: `packages/db/src/schema/quiz-attempt.ts`, `packages/db/src/schema/ai-grading-draft.ts`
- Create: `packages/db/src/migrations/0125_quiz_attempt_grade_scale.sql` (qua `drizzle-kit generate`)
- Create: `apps/server/src/quiz-attempt-grade-scale-migration.test.ts`

## Tasks
1. Tạo `communication-rubric.ts` chứa đủ bảng Rubric Speaking & Writing từ `RUBRIC SPEAKING&WRITING - FOU&FT.pdf` + helper tra cứu theo điểm và format cho AI prompt; viết unit test.
2. Mở rộng `ielts-band.ts` (`GradingScale`, `gradingScaleForClassType`, `gradeScaleOf`, `isCommunicationScore`, `communicationOverallScore`, `overallScoreForScale`, `roundScoreForScale`, `formatCommunicationScore`, `formatOverallGrade`, `formatOverallGradeBadge`, `formatCriterionScoreForScale`, `criterionLabelForScale`); viết unit test.
3. Cập nhật `hasValidGradedBand` trong `objective-score.ts` để hỗ trợ `gradeScale: "communication_100"`; viết unit test.
4. Cập nhật `contracts.ts` (giữ field mới optional và chỉ emit khi là `communication`/`communication_100` để bảo toàn `.strict()` rolling deploy và IELTS tests).
5. Thêm `gradeScale` vào `quiz-attempt.ts` và `ai-grading-draft.ts`, chạy `pnpm --filter @teacher-os/db run db:generate -- --name quiz_attempt_grade_scale` và viết test migration.

## Verify
- `pnpm --filter @teacher-os/api test` exits 0
- `pnpm --filter server test src/quiz-attempt-grade-scale-migration.test.ts` exits 0
