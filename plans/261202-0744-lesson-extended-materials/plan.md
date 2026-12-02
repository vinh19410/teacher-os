---
title: "Đổi tab Bài tập buổi học sang Tài liệu mở rộng và tách section bài tập được giao"
description: "Tách rạch ròi Tài liệu mở rộng (lesson_material.category = homework) khỏi Bài tập được giao (class_assignment.sessionDate) ở cả Teacher và Student portal, giữ nguyên DB schema & API contract."
status: completed
priority: P1
effort: "4h"
tags: [feature, web, student, ui, ux]
created: 2026-12-02
---

# Đổi tab "Bài tập buổi học" sang "Tài liệu mở rộng" và tách section bài tập được giao

## Overview

Hiện tại `lesson_material` (`category = "homework"`, file/link giáo viên đính kèm cho buổi học) đang bị gộp chung khung hiển thị và bộ đếm với `class_assignment` (`sessionDate`, bài tập tương tác có hạn nộp, điểm số và trạng thái nộp bài) dưới tên `"Bài tập buổi học"` / `"Bài tập của buổi"`. Kế hoạch này tách 2 thực thể thành 2 khái niệm độc lập xuyên suốt Teacher (`SessionMaterialsModal`) và Student (`ClassLessonList` + `SessionDetailView`), giữ nguyên 100% DB schema và API contract (zero-migration).

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Đổi tab `"Bài tập buổi học"` sang `"Tài liệu mở rộng"` trong modal giáo viên và tách `"Bài tập đã giao cho buổi này"` thành section cố định bên dưới | P1 |
| 2 | Tách trang chi tiết buổi học học viên thành 3 section độc lập (`Bài giảng` → `Tài liệu mở rộng` → `Bài tập được giao`) và tách 3 pill đếm ở `Hành trình học` | P1 |
| 3 | Đồng bộ JSDoc, unit tests, single E2E spec, `DESIGN.md`, POT screenshots, `design:compare`, review và ship beta PR vào `develop` | P1 |

## Advisor Scope Lock

- **Locked Scope:**
  1. Teacher `SessionMaterialsModal` (`apps/web/src/components/class-detail/session-materials-modal.tsx`): đổi tab 2 sang `"Tài liệu mở rộng"` (`FileText` icon, đếm và hiển thị chỉ `homeworkItems`), đồng bộ copy/aria/titles/toasts, thêm `max-w-full flex-wrap` cho `role="tablist"` ở 320px, tách `sessionAssignments` + `"Giao bài từ ngân hàng đề"` xuống section cố định bên dưới (`"Bài tập đã giao cho buổi này"`, ngoài `sessionQuery` guard, giữ `canWrite` & `disabled={busy}`).
  2. Student `SessionDetailView` (`apps/student/src/components/class/session-detail-view.tsx`): 3 `<section>` độc lập luôn render theo thứ tự (`Bài giảng` → `Tài liệu mở rộng` → `Bài tập được giao`), dùng dashed empty state khi `assignments.length === 0`, gắn `aria-hidden="true"` lên cả 3 badge đếm, cập nhật banner.
  3. Student `ClassLessonList` (`apps/student/src/components/class/class-lesson-list.tsx`): tách 3 pill đếm (`X bài giảng`, `Y tài liệu mở rộng`, `Z bài tập`) với 3 icon riêng; cập nhật copy `LessonDetailPanel`.
  4. Backend/DB/Contracts (comment-only): cập nhật JSDoc ở `packages/db/src/schema/material.ts`, `packages/api/src/material-contracts.ts`, `packages/api/src/contracts.ts`, `apps/server/src/routes/student.ts`.
  5. Tests & Docs: `session-materials-modal.test.tsx`, `session-detail-view.test.tsx`, `class-lesson-list.test.tsx`, `apps/e2e/specs/student-session-detail.spec.ts` (dùng `POT_PREFIX`), `DESIGN.md`.
- **Explicit Non-Goals:**
  - Không đổi DB schema/enum (`lesson_material.category` giữ `"lecture" | "homework"`).
  - Không đổi API route hay JSON field names (`homeworkMaterials`, `homeworkCount`, `assignmentCount`, `assignments`).
  - Không sửa `ClassAssignmentTable`, policy lớp `paused`, nút/title `"Tài liệu buổi ..."` ở `ClassSessionsSection`, legacy `LessonMaterials`, `ClassAssignmentsTab`, `AssignClassPromptModal`, `ClassMaterialsTab`.
  - Không chạy full E2E ở local.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Backend Comments & Teacher SessionMaterialsModal (TDD)](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Student SessionDetailView & ClassLessonList (TDD)](./phase-02-student-session-and-journey.md) | Pending |
| 3 | [Phase 3: E2E, Docs, POT, Design Compare & Ship](./phase-03-e2e-docs-pot-and-ship.md) | Pending |

## Success Criteria

- [ ] Teacher `SessionMaterialsModal` hiển thị tab `"Tài liệu mở rộng"` chỉ đếm/chứa file & link mở rộng, và section `"Bài tập đã giao cho buổi này"` hiển thị ổn định bên dưới trên cả 2 tab (kể cả khi `sessionQuery` đang tải/lỗi, ẩn nút giao bài với `ta` / buổi cancelled).
- [ ] Student `ClassLessonList` hiển thị tách biệt 3 pill (`X bài giảng`, `Y tài liệu mở rộng`, `Z bài tập`), không gộp `homeworkCount + assignmentCount`.
- [ ] Student `SessionDetailView` luôn hiển thị 3 section độc lập theo thứ tự `Bài giảng` → `Tài liệu mở rộng` → `Bài tập được giao` với empty state đồng nhất và badge đếm `aria-hidden="true"`.
- [ ] Zero horizontal overflow ở 1440 / 768 / 375 / 320px (Light & Dark); `pnpm check`, `pnpm check-types`, unit tests, `student-session-detail.spec.ts` và `pnpm design:compare` đều xanh.
- [ ] PR vào `develop` được review, post nhận xét `kongming`, đăng POT lên issue, merge và CI/deploy `develop` xanh.

<!-- slug: lesson-extended-materials -->
