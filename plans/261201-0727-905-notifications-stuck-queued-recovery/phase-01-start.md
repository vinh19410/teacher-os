---
phase: 1
title: "Phase 1: Schema DB & Migration 0109"
status: done
priority: P1
effort: "30m"
dependencies: []
---

# Phase 1: Schema DB & Migration 0109

## Goal
Bổ sung cột nullable `queued_at` và composite index `notification_record_status_queued_idx(status, queued_at, created_at)` qua migration thuần cộng thêm `0109`, đồng thời cập nhật test migration và `/readyz`.

## Files to Create / Modify
- Modify: `packages/db/src/schema/notification-record.ts`
- Create: `packages/db/src/migrations/0109_notification_record_queued_at.sql`
- Create: `packages/db/src/migrations/meta/0109_snapshot.json`
- Modify: `packages/db/src/migrations/meta/_journal.json`
- Modify: `apps/server/src/notification-record-migration.test.ts`
- Modify: `apps/server/src/readiness.test.ts`

## Tasks & Steps

### Task 1.1 — Cập nhật schema `notificationRecord` và sinh migration `0109`
- Goal: Thêm trường `queuedAt` (nullable `timestamp_ms`) và index `notification_record_status_queued_idx` vào `notification_record` mà không tạo migration rebuild bảng.
- Target files and symbols:
  - `packages/db/src/schema/notification-record.ts` (`notificationRecord`)
  - `packages/db/src/migrations/0109_notification_record_queued_at.sql`
  - `packages/db/src/migrations/meta/_journal.json`
  - `packages/db/src/migrations/meta/0109_snapshot.json`
- Steps:
  1. Mở `packages/db/src/schema/notification-record.ts`. Trong định nghĩa cột của `notificationRecord`, thêm ngay sau `sentAt` (dòng 56):
     ```ts
     /** Mốc thời điểm bản ghi gần nhất vào trạng thái `queued` (đặt khi requeue; null ở lần enqueue đầu -> fallback `created_at`). */
     queuedAt: integer("queued_at", { mode: "timestamp_ms" }),
     ```
  2. Trong callback `(table) => [...]` (dòng 62-83), thêm index mới vào cuối mảng:
     ```ts
     index("notification_record_status_queued_idx").on(
       table.status,
       table.queuedAt,
       table.createdAt,
     ),
     ```
  3. Chạy lệnh sinh migration (không dùng `--` thừa với pnpm v10):
     `pnpm --filter @teacher-os/db db:generate --name notification_record_queued_at`
  4. Đọc `packages/db/src/migrations/0109_notification_record_queued_at.sql` và xác nhận file chỉ chứa đúng 2 câu SQL thuần cộng thêm (`ALTER TABLE \`notification_record\` ADD \`queued_at\` integer;` và `CREATE INDEX \`notification_record_status_queued_idx\` ON \`notification_record\` (\`status\`,\`queued_at\`,\`created_at\`);`), không có `DROP TABLE`/`__new_notification_record`.
- Success criteria: Schema và migration `0109` thuần cộng thêm tồn tại cùng snapshot `0109_snapshot.json` và entry `idx: 109` trong `_journal.json`.
- Verify: `pnpm --filter @teacher-os/db check-types && cat packages/db/src/migrations/0109_notification_record_queued_at.sql` thoát mã `0` và chỉ in 2 lệnh `ALTER TABLE` + `CREATE INDEX`.

### Task 1.2 — Bổ sung test migration `0109` và `/readyz` probe
<!-- Updated: Red-Team Review - clarify prefix index EXPLAIN check and handle SQLite DROP COLUMN dependency on index -->
- Goal: Kiểm chứng nâng cấp an toàn từ `0108` lên `0109`, query planner sử dụng prefix `status` của `notification_record_status_queued_idx`, và `/readyz` phát hiện chính xác cột + index mới.
- Target files and symbols:
  - `apps/server/src/notification-record-migration.test.ts` (`describe("notification_record migration 0047", ...)`)
  - `apps/server/src/readiness.test.ts` (`describe("/readyz", ...)`, `PROBE_QUERY`)
- Steps:
  1. Trong `apps/server/src/notification-record-migration.test.ts`, thêm test mới kiểm tra migration `0109`:
     - Chạy các migration `< "0109_"`, seed `organization`, `student`, và bản ghi `n-legacy` (`status = 'queued'`, `created_at = 1000`).
     - Chạy `0109_notification_record_queued_at.sql`.
     - Kiểm tra `PRAGMA table_info('notification_record')` có cột `queued_at` với `notnull === 0` và dòng `n-legacy` có `queued_at === null`.
     - Kiểm tra `sqlite_master` có index `notification_record_status_queued_idx`.
     - Chạy `EXPLAIN QUERY PLAN SELECT id FROM notification_record WHERE status = 'queued' AND sent_at IS NULL AND coalesce(queued_at, created_at) <= 5000 ORDER BY coalesce(queued_at, created_at) ASC, id ASC LIMIT 50` và assert `detail` chứa `"USING INDEX notification_record_status_queued_idx"` (index prefix `status = 'queued'`, không `SCAN notification_record`).
  2. Trong `apps/server/src/readiness.test.ts`:
     - Trong test `"probe query stays within Cloudflare D1's 100 bound-parameter limit"` (dòng 78-94), thêm assertion `expect(names).toContain("notification_record_status_queued_idx");`.
     - Thêm test kiểm tra `DROP INDEX notification_record_status_queued_idx` → `/readyz` trả `503 {"ok":false}`.
     - Thêm test kiểm tra riêng bộ đếm cột `queued_at`: đo `columns` từ `PROBE_QUERY` trên DB đầy đủ, sau đó chạy `DROP INDEX notification_record_status_queued_idx` rồi `ALTER TABLE notification_record DROP COLUMN queued_at` (SQLite không cho `DROP COLUMN` khi cột vẫn nằm trong index) và khẳng định `PROBE_QUERY` đo `columns` giảm đúng `1` (cùng `/readyz` trả `503 {"ok":false}`).
- Success criteria: Test migration `0109` và test `/readyz` pass đầy đủ.
- Verify: `pnpm --filter server exec vitest run src/notification-record-migration.test.ts src/readiness.test.ts` thoát mã `0` với mọi test pass.

## Verification
- `pnpm --filter @teacher-os/db check-types`
- `pnpm --filter server exec vitest run src/notification-record-migration.test.ts src/readiness.test.ts`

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
