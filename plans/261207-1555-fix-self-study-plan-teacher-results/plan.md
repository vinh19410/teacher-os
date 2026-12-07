---
title: "Cho phép giáo viên xem kết quả và bài làm Self Study Plan của học viên"
description: "Thêm lazy endpoint danh sách nộp bài Self Study Plan theo từng ngày, Modal xem kết quả single-DOM responsive trong ClassStudyPackSection, điều hướng khứ hồi tới /grading/$attemptId?from=study-pack, và test/E2E/POT đầy đủ."
status: completed
priority: P1
effort: "4h"
tags: [bugfix, study-pack, server, web, grading, contracts, advice, tdd]
created: 2026-12-07
---

# Cho phép giáo viên xem kết quả và bài làm Self Study Plan của học viên

## Overview

Học viên nộp bài tập trong **Self Study Plan** thành công và API chấm bài chi tiết (`GET /api/grading/:attemptId?v=2`, `GET /api/grading/:attemptId/audio`) đã hỗ trợ đầy đủ 4 kỹ năng của Self Study Plan (`reading`, `listening`, `grammar`, `vocabulary`, gồm cả shadowing), nhưng giáo viên không thể mở xem kết quả từ màn lớp học vì:
1. `loadClassStudyPacks` chỉ trả 5 số đếm tổng (`targetsTotal`, `submittedCount`, `submittedLateCount`, `overdueCount`, `pendingCount`), thiếu danh sách từng học viên.
2. `ClassStudyPackSection` chỉ render bảng tĩnh 5 cột, không có nút xem kết quả từng ngày hay link sang `/grading/$attemptId`.
3. `ClassDetailRoute` giữ `practiceMode` trong local `useState`, nên bấm quay lại từ `/grading/$attemptId` rơi về tab "Buổi học & bài giao".

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - `packages/api/src/contracts.ts` (+ `packages/api/src/grading-review.contracts.test.ts`): Thêm `ClassStudyPackSubmissionTargetView`, `ClassStudyPackAssignmentSubmissionsResponse` và Zod schemas kiểm chuẩn.
  - `apps/server/src/lib/study-pack-assign.ts` & `apps/server/src/routes/study-pack.ts`: Thêm `GET /api/classes/:classId/study-packs/assignments/:assignmentId/submissions` (guard `canReviewGrade`, org/class/`classStudyPackId IS NOT NULL`, SQLite JSON1 `totalQuestions`, xử lý flip-first `correctCount: null`, giữ học viên rời lớp & gói đã huỷ, sort đã nộp trước), đồng bộ `notLike(..., "demo-student:%")` across `study-pack-assign.ts`, và bổ sung test xác nhận `GET /api/grading/:attemptId?v=2` & `/audio` cho study pack + shadowing.
  - `apps/web`: Thêm `fetchClassStudyPackAssignmentSubmissions` (`repos/study-pack.ts`), `size="lg"` trong `Modal` (`modal.tsx`), danh sách single-DOM responsive + Modal xem kết quả (`ClassStudyPackSection`), và điều hướng khứ hồi `?tab=study-pack&assignmentId=` <-> `from=study-pack` (`$classId.tsx`, `$attemptId.tsx`).
  - `apps/e2e/specs/study-pack.spec.ts` + `docs/system-architecture.md` + visual verification 3 viewport + 320px (light/dark) + `pnpm design:compare` + beta PR tới `develop` + POT comment + merge & CI xanh.
- **Explicit Non-Goals:**
  - KHÔNG đưa bài Self Study Plan vào hàng chờ `GET /api/grading?includeAuto=1` (`grading.ts:246`, giữ test `grading.test.ts:3800`).
  - KHÔNG đưa bài Self Study Plan vào `KernelSnapshot` (`snapshot.ts`) hoặc tab bài tập `/students/$studentId`.
  - KHÔNG thêm key mới vào `teacherAutoSubmissionSchema` (`.strict()`, tránh deploy-skew).
  - KHÔNG đổi `linkPath: "/grading/${params.attemptId}"` trong `teacher-submission-notify.ts:143`.
  - KHÔNG chạy full E2E suite ở local (`AGENTS.md`).

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Expose lazy endpoint `GET /api/classes/:classId/study-packs/assignments/:assignmentId/submissions` với đầy đủ IDOR, flip-first, shadowing & `demo-student:%` parity | P1 |
| 2 | Cập nhật `ClassStudyPackSection` dùng single-DOM responsive rows + Modal xem kết quả học viên + link trực tiếp `/grading/$attemptId?from=study-pack` | P1 |
| 3 | Hỗ trợ điều hướng khứ hồi `?tab=study-pack&assignmentId=` giữa trang lớp và trang xem bài làm, cùng E2E, visual POT, docs và beta merge `develop` | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Contracts and Server API](./phase-01-start.md) | Done |
| 2 | [Phase 2: Web Modal and Back Navigation](./phase-02-web-modal-and-back-nav.md) | Done |
| 3 | [Phase 3: E2E, Visual POT, Docs & Gates](./phase-03-e2e-visual-pot-and-docs.md) | Done |
| 4 | [Phase 4: Review, Ship Beta PR, Merge & CI](./phase-04-review-ship-merge-and-ci.md) | In Progress |

## Success Criteria

- [x] Từ `/classes/$classId` -> "Buổi học & luyện tập" -> "Self Study Plan", giáo viên bấm "Xem kết quả" / "Xem danh sách" mở Modal danh sách học viên với thời gian nộp, trễ hạn, điểm `Tự chấm · X/Y` (hoặc `Đã nộp` nếu flip-first thiếu score) và nút "Xem bài làm" mở `/grading/$attemptId?from=study-pack`.
- [x] Bấm "Về Self Study Plan" trên `/grading/$attemptId?from=study-pack` quay lại đúng tab Self Study Plan và tự mở lại đúng Modal ngày học vừa xem.
- [x] `GET /api/classes/:classId/study-packs` giữ payload O(days); số đếm trên bảng khớp 100% với danh sách học viên trong Modal (loại đồng bộ `demo-student:%`).
- [ ] Pass toàn bộ local gates (`biome check`, `check-types`, `@teacher-os/api`, `server`, `web`), `study-pack.spec.ts` E2E, 0 lỗi reflow 1440/768/375/320px light/dark, `pnpm design:compare`, POT trên issue và merge beta PR vào `develop` với CI xanh.

## Red Team Review

### Session — 2026-12-07
- **Assumptions:** Đã xác minh trực tiếp trong `apps/server/src/routes/grading.ts` (`loadAutoGradableAttempt`, `GET /:attemptId/audio`) rằng không có predicate `isNull(classStudyPackId)` nên route xem bài làm & audio chạy được cho mọi Self Study Plan (`reading | listening | grammar | vocabulary`).
- **Failure modes:** Flip-first race (`correctCount: null`, `target.submittedAt: null`), `demo-student:%` làm lệch số đếm bảng vs modal, nhân đôi DOM mobile/desktop phá test `getByText`, `useQuery` trong `ClassStudyPackSection` làm gãy unit test không bọc `QueryClientProvider`. Tất cả đã có biện pháp phòng ngừa trực tiếp trong Phase 1 & Phase 2.
- **Scope:** Khóa chặt không đụng `grading.ts` queue `?includeAuto=1`, `snapshot.ts`, `teacherAutoSubmissionSchema`, hay `teacher-submission-notify.ts`.
- **Security:** Endpoint mới kiểm tra đồng thời `ctx.orgId`, `classId`, `isNotNull(classAssignment.classStudyPackId)`, `canReviewGrade(ctx.role)`; cross-org/cross-class/non-pack assignment đều trả `404`.

## Validation Log

- Kongming Checkpoint #1 (`GO`) đã xác nhận Option A + Modal `size="lg" scrollableBody` + single-DOM responsive rows + `?tab=study-pack&assignmentId=`.
- Kongming Checkpoint #2 (`GO`) đã xác nhận plan & phase files (`ak plan validate` pass).
- Kongming Checkpoint #3 (`GO`) đã xác nhận implementation & breakpoint `xl:` (768px/1024px không còn clipping).
- Fresh `code-reviewer` (`DONE_WITH_CONCERNS`, 0 Critical, 1 Important, 3 Minor) → đã sửa sạch cả 4 phát hiện & test pass.
- Kongming Checkpoint #4 (`GO`) đã xác nhận sẵn sàng sync `origin/develop`, chạy gate hậu merge và ship Beta PR.

<!-- slug: fix-self-study-plan-teacher-results -->
