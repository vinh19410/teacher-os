---
title: "Hide teacher personal email from student class APIs and cards"
description: "Ngừng trả user.email của giáo viên trong loadOrgTeacher cho 4 API học viên, giữ tương thích rolling deploy với email rỗng và studentTeacherSchema.email.catch(\"\"), đồng thời gỡ hiển thị email và nút mailto trên ClassCard, ClassInfoCard, ClassDetailView (#967)."
status: completed
priority: P2
effort: "1h"
tags: [bugfix, privacy, student, api]
created: 2026-11-30
---

# Hide teacher personal email from student class APIs and cards (#967)

## Overview

`loadOrgTeacher` tại `apps/server/src/routes/student-class.ts` đang `select({ name: user.name, email: user.email, image: user.image })` và trả `user.email` (Gmail đăng nhập cá nhân của giáo viên) cho cả 4 endpoint học viên trong `apps/server/src/routes/student.ts` (`/api/student/overview`, `/api/student/classes/:classId`, `/api/student/classes/:classId/sessions/:date`, `/api/student/schedule`). Phía học viên hiển thị email này trên `ClassCard` (`/student`, `/student/classes`), `ClassInfoCard` và nút `mailto:` `"Nhắn giáo viên"` trên `ClassDetailView` (`/student/classes/$classId`).

Theo Phương án A đã chốt với người dùng và `kongming`:
1. `studentTeacherSchema.email` dùng `z.string().catch("")` để chịu được payload thiếu hoặc `null` mà không đánh rơi `teacher` về `null`.
2. `loadOrgTeacher` ngừng `select(user.email)` hoàn toàn ở tầng SQL và trả `{ name: row.name, email: "", image: row.image }` để giữ tương thích 100% với các tab SPA cũ trong lúc rolling deploy.
3. Gỡ hiển thị email và liên kết `mailto:` ở `ClassCard`, `ClassInfoCard` và `ClassDetailView` (defense-in-depth).

## Locked Scope & Explicit Non-Goals

- **In Scope (Phương án A):**
  - `packages/api/src/contracts.ts`, `packages/api/src/student-session-contracts.test.ts`
  - `apps/server/src/routes/student-class.ts`, `apps/server/src/student.test.ts`, `apps/server/src/routes/student-session-detail.test.ts`, `apps/server/src/routes/student-schedule.test.ts`
  - `apps/student/src/components/overview/class-card.tsx`, `apps/student/src/components/class/class-info-card.tsx`, `apps/student/src/components/class/class-detail-view.tsx`
  - `apps/student/test/overview.test.tsx`, `apps/student/src/components/overview/class-card.test.tsx`, `apps/student/test/class-detail.test.tsx`
  - `apps/e2e/specs/student-class-detail.spec.ts` + ảnh POT `plans/reports/967-*.png`
  - `CHANGELOG.md`, `plans/journals/2026-11-30-hide-teacher-personal-email-967.md`
- **Explicit Non-Goals:**
  - Không tạo DB migration mới; không thêm ô `contact_email` ở `/teacher/profile` (tách issue feature riêng nếu cần sau).
  - Không sửa `Reply-To` trong `apps/server/src/lib/notifications/org-mail-sender.ts`.
  - Không chạm `workspace_settings`.
  - Không bump version `package.json` (PR beta vào `develop`).
  - Không chạy full E2E suite ở local (`AGENTS.md`).

## Acceptance Criteria

- [x] Toàn bộ 4 API học viên (`/api/student/overview`, `/api/student/classes/:classId`, `/api/student/classes/:classId/sessions/:date`, `/api/student/schedule`) không bao giờ select hoặc trả `user.email` của giáo viên (trả `email: ""`).
- [x] `studentTeacherSchema` parse thành công `{ name, email: "", image }`, thiếu `email`, và `email: null` mà vẫn giữ `name` và `image` (không rơi `teacher` về `null`).
- [x] `ClassCard`, `ClassInfoCard` và `ClassDetailView` chỉ hiển thị tên/avatar giáo viên, không hiển thị email giáo viên và không render liên kết `mailto:` hay nút `"Nhắn giáo viên"`.
- [x] E2E `student-class-detail.spec.ts` pass đầy đủ (bao gồm stretched-link click vào tên giáo viên và keyboard focus), ảnh POT 3 viewport × Light/Dark không tràn ngang và không lộ email.
- [x] `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter @teacher-os/api test`, `pnpm --filter server test`, `pnpm --filter student test`, `pnpm build` đều pass.

## Phases

| Phase | Title | File | Status |
|---|---|---|---|
| 1 | Contract & Server Privacy Fix | [phase-01-contract-and-server.md](file:///root/orca/workspaces/teacher-os/th-l-p-ph-a-h-c-vi-n-hi-n-th-email-gmail-c-nh-n/plans/261130-1325-967-hide-teacher-personal-email/phase-01-contract-and-server.md) | Pending |
| 2 | Student UI, E2E & POT Capture | [phase-02-student-ui-and-e2e.md](file:///root/orca/workspaces/teacher-os/th-l-p-ph-a-h-c-vi-n-hi-n-th-email-gmail-c-nh-n/plans/261130-1325-967-hide-teacher-personal-email/phase-02-student-ui-and-e2e.md) | Pending |
| 3 | Review, Ship Beta, Merge & POT | [phase-03-review-ship-and-merge.md](file:///root/orca/workspaces/teacher-os/th-l-p-ph-a-h-c-vi-n-hi-n-th-email-gmail-c-nh-n/plans/261130-1325-967-hide-teacher-personal-email/phase-03-review-ship-and-merge.md) | Pending |

## Verification Commands

- Contract tests: `pnpm --filter @teacher-os/api exec vitest run src/student-session-contracts.test.ts`
- Server tests: `pnpm --filter server exec vitest run src/student.test.ts src/routes/student-session-detail.test.ts src/routes/student-schedule.test.ts`
- Student UI tests: `pnpm --filter student exec vitest run test/overview.test.tsx test/class-detail.test.tsx src/components/overview/class-card.test.tsx`
- E2E + POT: `CAPTURE_POT=1 POT_PREFIX=967 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e student-class-detail.spec.ts`
- Full local gates: `pnpm exec biome check . && pnpm check-types && pnpm --filter @teacher-os/api test && pnpm --filter server test && pnpm --filter student test && pnpm build`

## Validation & Red-Team Summary

- **Assumptions:** Kiểm chứng bằng `git grep` toàn repo rằng `loadOrgTeacher` là nguồn duy nhất trả `user.email` cho các API `/api/student/*`, và `ClassCard`/`ClassInfoCard`/`ClassDetailView` là 3 chỗ duy nhất hiển thị/dùng `teacher.email`.
- **Failure / Rolling Deploy:** `studentClassSchema` và `studentSessionDetailResponseSchema` dùng `studentTeacherSchema.nullable().catch(null)`. Trả `email: ""` giữ tương thích 100% với tab trình duyệt cũ chạy `email: z.string()`, tránh mất tên/avatar giáo viên trước khi reload.
- **Scope:** Giữ nguyên Phương án A (0 migration D1, không đụng `org-mail-sender.ts` hay `workspace_settings`). Không chạy full E2E ở local.
- **Security:** Loại bỏ `user.email` khỏi `db.select(...)` ở tầng SQL (không chỉ che ở serializer/UI) và thêm raw-body negative assertions cho cả 4 endpoint học viên.
