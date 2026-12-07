---
title: "Chấm Speaking & Writing riêng phương thức cho Giao tiếp (thang 100 + Rubric FOU&FT) và IELTS (Band 0–9)"
description: "Phân tách phương thức chấm bài theo loại lớp: lớp IELTS & tự luyện giữ nguyên thang Band 0–9; lớp Giao tiếp dùng thang điểm 100 và Rubric FOU&FT trên màn chấm giáo viên, AI draft, danh sách lớp và cổng học viên."
status: completed
priority: P1
effort: "2d"
tags: [grading, communication, rubric, ielts, fullstack]
mode: both
route: feature
branch: vinh19410/feat-speaking-writing-grading
base: origin/develop
created: 2026-12-07
---

# Chấm Speaking & Writing riêng phương thức cho Giao tiếp và IELTS

## Overview

Tách riêng phương thức chấm Speaking và Writing theo loại lớp (`class.type`):
- **Lớp IELTS & tự luyện (`ielts` / `practice`)**: giữ nguyên thang Band 0–9 bước 0.5 và quy ước làm tròn IELTS hiện tại.
- **Lớp Giao tiếp (`communication`)**: chấm theo **thang điểm 100** (số nguyên 0–100 cho từng tiêu chí, điểm tổng làm tròn nguyên `XX/100`) kèm **Rubric FOU&FT** (`RUBRIC SPEAKING&WRITING - FOU&FT.pdf`), hiển thị thống nhất phương thức chấm và điểm `XX/100` ở màn chấm giáo viên, hàng chờ `/grading`, danh sách bài tập lớp, AI draft và cổng học viên.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Định nghĩa hằng số Rubric FOU&FT, helper thang điểm `communication_100` vs `ielts`, cập nhật contracts (rolling-deploy safe) và DB migration thêm `grade_scale` trên `quiz_attempt` & `ai_grading_draft` | P1 |
| 2 | Cập nhật backend (`grading.ts`, `quiz-grade.ts`, `ai-grading/*`, `snapshot.ts`, `student.ts`, `student-class.ts`, `student-history.ts`) phân biệt chính xác `ielts` vs `communication_100` và bảo vệ bài cũ | P1 |
| 3 | Cập nhật Web giáo viên (`/grading`, `/grading/$attemptId`, `GradeForm`, `CommunicationScoreInput`, `CommunicationRubricModal`, `PublishGradeConfirmModal`, `AiDraftPanel`, tab lớp & học viên) | P1 |
| 4 | Cập nhật Cổng học viên (`AttemptGradeCard`, `WritingReview`, `ClassAssignmentsTab`, `ClassDetailView` 4 RingStat với `"Điểm trung bình"` thang 100, `assignment-status.ts`) | P1 |
| 5 | Kiểm chứng đầy đủ gates, E2E lẻ `teacher-grade-submission.spec.ts`, POT 3 viewport Light/Dark, review độc lập và dual-stage ship (`develop` → `main`) | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Shared Rubric, Contracts & DB Migration](./phase-01-schema-contracts-rubric.md) | Pending |
| 2 | [Phase 2: Backend API, AI Grader & Snapshot](./phase-02-server-api-ai-grading.md) | Pending |
| 3 | [Phase 3: Teacher Web Grading UI](./phase-03-web-grading-ui.md) | Pending |
| 4 | [Phase 4: Student Portal Score UI](./phase-04-student-portal-ui.md) | Pending |
| 5 | [Phase 5: Verification, Visual QA, Review & Dual-Stage Ship](./phase-05-verify-ship-pot.md) | Pending |

## Success Criteria

- [ ] Lớp IELTS và bài tự luyện giữ nguyên 100% thang Band 0–9 bước 0.5, nhãn tiêu chí IELTS và payload wire hiện tại.
- [ ] Lớp Giao tiếp hiển thị rõ phương thức **"Giao tiếp · Thang điểm 100"**, cho phép chấm từng tiêu chí 0–100 (slider bước 5, ô nhập số nguyên, nút chọn nhanh mốc Rubric `0/20/40/60/80/100`), xem mô tả Rubric FOU&FT trực tiếp & trong modal, lưu nháp dang dở và gửi điểm qua modal xác nhận.
- [ ] Điểm `XX/100` hiển thị thống nhất ở `/grading` (kèm bộ lọc IELTS / Giao tiếp), tab bài tập lớp, trang học viên, `AttemptGradeCard`, `WritingReview`, `/history`, và `ClassDetailView` (`"Điểm trung bình"`). Bài cũ trong lớp Giao tiếp đã chấm IELTS trước PR vẫn ẩn Band.
- [ ] `pnpm check`, `pnpm check-types`, `pnpm test`, `teacher-grade-submission.spec.ts`, review cô lập và cả hai nhánh CI/deploy (`develop` + `main`) đều pass, kèm POT trên GitHub issue.

<!-- slug: speaking-writing-comm-grading -->
