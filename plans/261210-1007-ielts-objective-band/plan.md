---
title: "ielts-objective-band"
description: "Hiển thị Band điểm IELTS ước tính/quy đổi cho bài tập tự chấm Reading & Listening (bài lẻ theo part/section, Self Study Plan và full test 40 câu) trên màn kết quả sau nộp, Lịch sử và Tự luyện."
status: completed
priority: P1
effort: "1d"
tags: [quiz, ielts-band, student, web, server, ui]
created: 2026-12-10
---

# ielts-objective-band

## Overview

Quy đổi điểm thô (`correctCount / totalCount`) sang thang IELTS `/40` bằng công thức `=ROUND(điểm*40/số_câu, 0)` và bảng 1 cột chung của trung tâm để hiển thị Band điểm IELTS ngay khi học viên hoàn thành bài tập Reading hoặc Listening. Band luôn được dẫn xuất (zero DB migration), bảo đảm tách biệt hoàn toàn với chỉ số `averageBand` chính thức của lớp, ẩn tuyệt đối trên lớp Giao tiếp (`communication`), bài `shadowing`, `grammar`/`vocabulary`, `0/N` câu đúng và bài gộp có phần Writing (`writingPart !== null` / `essay !== null`).

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - Pure helper trong `packages/api/src/lib/ielts-band.ts` (`estimateObjectiveIeltsBand`, `formatObjectiveIeltsBandValue`, `formatObjectiveScoreWithBand`), **không import từ `contracts.ts`** (giữ zero-import để tránh circular dependency). Chỉ nhận `isShadowing?: boolean`, tuyệt đối không nhận `type?: string`.
  - Bảng quy đổi 1 cột chung (Reading + Listening): `scaledScore = Math.round((correctCount * 40) / totalCount)` (clamp `0..40`); `correctCount === 0` hoặc `totalCount <= 0` → `null` (ẩn Band); `correctCount > 0 && scaledScore <= 9` → `{ band: null, belowFour: true }` (`"< 4.0"`); `10..40` khớp đúng 11 mốc `4.0..9.0`.
  - Phân biệt nhãn theo độ dài bài: `totalCount === 40` → `"Band IELTS"`; `totalCount !== 40` → `"Band ước tính"` + `"Quy đổi {scaledScore}/40"`; `totalCount < 10` → thêm chú thích tham khảo.
  - Mở rộng schema `.strict()` (`quizAttemptSummarySchema`, `teacherAutoSubmissionSchema`) với `classType: z.enum(CLASS_TYPES).optional()`, và server (`student.ts`, `grading.ts`) chỉ phát `classType: "communication"` khi đúng là lớp Giao tiếp (không phát trên `/detail` hay lớp IELTS/practice).
  - Cập nhật `student-history.ts` (select thêm `promptType`, kiểm `isShadowingQuiz`, giữ nguyên nhánh `writingPart !== null`) và `student-practice.ts` (`practiceScoreLabel` kiểm `skill` + `isShadowingQuiz`).
  - Nâng cấp `AttemptScoreCard` dùng `@container` + `@[440px]:grid-cols-2` (an toàn cho `<aside>` `320px` của `AutoSubmissionView`), kết nối 3 caller (`AttemptSummaryBody`, `AutoSubmissionView`, `PreviewQuizSimulation`), thêm sibling `data-testid="auto-submission-band"` trên `grading/$attemptId.tsx` (giữ nguyên `auto-submission-score`), sửa `TestCard` trong `SkillCatalog` sang footer 2 hàng + parser `scorePercent` regex, và thêm `whitespace-nowrap` cho ô điểm `HistoryList`.
- **Explicit Non-Goals:**
  - Không tạo migration hay cột DB mới.
  - Không cộng Band ước tính vào vòng `Band trung bình` (`averageBand`) của lớp hay thang chấm 4 tiêu chí Writing/Speaking.
  - Không hiển thị Band ước tính trên bảng `/assignments`, `/classes/$classId`, hàng chờ `/grading`, modal Self Study Plan hay `/students/$studentId`.
  - Không tách bảng Academic Reading vs Listening trong phạm vi đợt này.

## Phases

| Phase | Name | Status |
|---|---|---|
| 1 | [Pure Helper & `.strict()` Contracts (`packages/api`)](./phase-01-api-helper-and-contracts.md) | Pending |
| 2 | [Server Routes (`student.ts`, `grading.ts`, `student-history.ts`, `student-practice.ts`)](./phase-02-server-routes.md) | Pending |
| 3 | [UI Components, Callers, Gates & Visual POT](./phase-03-ui-components-and-verification.md) | Pending |

## Acceptance Criteria

- [ ] `estimateObjectiveIeltsBand` + formatters đạt 100% test biên (`0/N`, `1/100`, `2/13`, 12 ngưỡng `0..40`, `11/13 -> 34 -> 7.5`, `5/16 -> 13 -> 4.5`, `5/6 -> isShortQuiz`, `34/40 -> isExact`, guard `grammar`/`vocabulary`/`writing`/`speaking`/`shadowing`/`communication`).
- [ ] `quizAttemptSummarySchema` và `teacherAutoSubmissionSchema` chấp nhận `classType?: "ielts" | "communication"` và giữ nguyên `.strict()`.
- [ ] Server chỉ emit `classType: "communication"` trên `GET /api/student/attempts/:attemptId` và `GET /api/grading/:attemptId?v=2` khi đúng là lớp Giao tiếp; không emit trên `/detail` hay lớp IELTS/practice.
- [ ] `GET /api/student/history` và `GET /api/student/practice` trả `score` kèm `· Band X.X` (40 câu) / `· ~Band X.X` (< 40 câu), ẩn Band ở `0/N`, `communication`, `shadowing`, `grammar`/`vocabulary`, và nhánh hybrid `writingPart !== null`.
- [ ] `AttemptScoreCard` dùng `@container` (`@[440px]:grid-cols-2`), giữ nguyên mọi `data-testid` cũ (`attempt-correct-count`, `attempt-correct`, `attempt-wrong`, `attempt-skipped`), hiển thị Band nhất quán trên Student Summary, Teacher `AutoSubmissionView` (+ `auto-submission-band` cạnh `auto-submission-score`), và `PreviewQuizSimulation`, ẩn trên hybrid (`essay !== null` / `sim.writing`).
- [ ] `SkillCatalog` footer 2 hàng + regex `scorePercent` và `HistoryList` `whitespace-nowrap` không vỡ layout trên `1440×900`, `768×1024`, `375×812` (Light + Dark).
- [ ] `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, và các spec E2E lẻ liên quan pass toàn bộ.

## Red-Team & Post-Plan Conditions

- Đã qua Kongming Checkpoint 1 (`GO có điều kiện`) với 5 điều chỉnh bắt buộc: `@container` cho `AttemptScoreCard` (tránh vỡ `<aside>` 320px), footer 2 hàng cho `TestCard` (tránh ép progress bar về 0px), bỏ tham số `type?` khỏi helper (chỉ dùng `isShadowing`), select thêm `classType: classTable.type` trong `grading.ts` + giữ nguyên `auto-submission-score`, và ẩn Band ước tính trên bài hybrid có phần Writing.

<!-- slug: ielts-objective-band -->
