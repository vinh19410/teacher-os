---
title: "Phase 1: Database Schema & Migration"
status: done
---

# Phase 1: Database Schema & Migration

## Goal

Thêm bảng `teacher_notification` vào Drizzle schema và migration SQL `0122_teacher_notification.sql`, bảo đảm probe động của `/readyz` (`apps/server/src/routes/readiness.ts`) và các bài test migration pass trên in-memory libSQL.

## Files to Create or Modify

- Create: `packages/db/src/schema/teacher-notification.ts`
- Modify: `packages/db/src/schema/index.ts`
- Create: `packages/db/src/migrations/0122_teacher_notification.sql`
- Modify: `packages/db/src/migrations/meta/_journal.json`
- Create: `apps/server/src/teacher-notification-migration.test.ts`
- Modify: `apps/server/src/readiness.test.ts`

## Requirements

- [x] Bảng `teacher_notification` tách biệt hoàn toàn khỏi `notif` và `notification_record`.
- [x] Có unique index `(org_id, idempotency_key)` để chống nhân bản thông báo khi double-submit hoặc retry.
- [x] Migration `0122_teacher_notification.sql` khớp từng cột và index với schema Drizzle để `readiness.ts` (`/readyz`) trả 200 `{ok:true}`.

## Tasks & Steps

### Task 1.1 — Tạo schema Drizzle và migration SQL (TDD Red → Green)

- **Goal:** Tạo test migration trước (red), sau đó khai báo schema Drizzle và migration `0122` để toàn bộ test migration và `/readyz` pass.
- **Target files and symbols:**
  - `apps/server/src/teacher-notification-migration.test.ts`
  - `packages/db/src/schema/teacher-notification.ts` (`TEACHER_NOTIFICATION_EVENT_TYPES`, `TeacherNotificationEventType`, `teacherNotification`)
  - `packages/db/src/schema/index.ts`
  - `packages/db/src/migrations/0122_teacher_notification.sql`
  - `packages/db/src/migrations/meta/_journal.json`
  - `apps/server/src/readiness.test.ts`
- **Steps:**
  1. Tạo `apps/server/src/teacher-notification-migration.test.ts` theo mẫu `apps/server/src/notification-record-migration.test.ts`: kiểm tra bảng `teacher_notification` tồn tại, đủ 3 index (`teacher_notification_org_idempotency_key`, `teacher_notification_org_created_idx`, `teacher_notification_org_read_created_idx`), insert trùng `(org_id, idempotency_key)` với `ON CONFLICT DO NOTHING` giữ dòng đầu, xóa `organization` cascade xóa `teacher_notification`, và xóa `student` set `student_id = NULL`.
  2. Chạy `pnpm --filter server test src/teacher-notification-migration.test.ts` để xác nhận trạng thái Red (chưa có bảng).
  3. Tạo `packages/db/src/schema/teacher-notification.ts` với:
     - `TEACHER_NOTIFICATION_EVENT_TYPES = ["assignment_submitted", "study_pack_submitted", "student_placement_submitted", "public_placement_submitted"] as const`
     - `export type TeacherNotificationEventType = (typeof TEACHER_NOTIFICATION_EVENT_TYPES)[number]`
     - Cột: `id` (`text().primaryKey()`), `orgId` (`text("org_id").notNull().references(() => organization.id, { onDelete: "cascade" })`), `eventType` (`text("event_type").$type<TeacherNotificationEventType>().notNull()`), `idempotencyKey` (`text("idempotency_key").notNull()`), `title` (`text("title").notNull()`), `body` (`text("body").notNull()`), `linkPath` (`text("link_path").notNull().default("")`), `refType` (`text("ref_type").notNull().default("")`), `refId` (`text("ref_id").notNull().default("")`), `studentId` (`text("student_id").references(() => student.id, { onDelete: "set null" })`), `dot` (`text("dot").$type<NotifDot>().notNull().default("accent")`), `readAt` (`integer("read_at", { mode: "timestamp_ms" })`), `createdAt` (`integer("created_at", { mode: "timestamp_ms" }).default(sql\`(cast(unixepoch('subsecond') * 1000 as integer))\`).notNull()`).
     - 3 index: `uniqueIndex("teacher_notification_org_idempotency_key")`, `index("teacher_notification_org_created_idx")`, `index("teacher_notification_org_read_created_idx")`.
  4. Export `./teacher-notification` trong `packages/db/src/schema/index.ts`.
  5. Tạo `packages/db/src/migrations/0121_teacher_notification.sql` với DDL SQLite khớp schema (ngăn cách câu lệnh bằng `--> statement-breakpoint`) và thêm entry `idx: 121`, `tag: "0121_teacher_notification"`, `version: "6"`, `breakpoints: true` vào `packages/db/src/migrations/meta/_journal.json`.
  6. Cập nhật `apps/server/src/readiness.test.ts`: kiểm tra `names` chứa `"teacher_notification"` và `"teacher_notification_org_read_created_idx"`, và thêm test drop index `teacher_notification_org_read_created_idx` → `/readyz` trả 503.
- **Success criteria:** Bảng `teacher_notification`, 3 index, ràng buộc FK và `/readyz` probe đều hoạt động đúng.
- **Verify:**
  - Trước khi tạo migration (bước 2): `pnpm --filter server test src/teacher-notification-migration.test.ts` exits non-zero (Red).
  - Sau khi hoàn tất bước 6: `pnpm --filter server test src/teacher-notification-migration.test.ts src/readiness.test.ts` exits 0 và toàn bộ test PASS.

## Todo

- [x] Viết test migration `teacher-notification-migration.test.ts` (Red)
- [x] Tạo schema `packages/db/src/schema/teacher-notification.ts` và export trong `index.ts`
- [x] Tạo `0121_teacher_notification.sql` và cập nhật `_journal.json`
- [x] Cập nhật và chạy `readiness.test.ts` (Green)

## Verification

```bash
pnpm --filter server test src/teacher-notification-migration.test.ts src/readiness.test.ts
```

## Success Criteria

`teacher-notification-migration.test.ts` và `readiness.test.ts` đều pass 100%, không làm sai lệch probe `PROBE_QUERY` của `/readyz`.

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
