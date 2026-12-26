---
phase: 1
title: "Phase 1: Schema DB & Migration 0108"
status: completed
priority: P1
effort: "30m"
dependencies: []
---

# Phase 1: Schema DB & Migration 0108

## Goal
Bổ sung cột `resend_epoch` (`integer DEFAULT 0 NOT NULL`) vào bảng `notification_record` bằng migration thuần DDL cộng thêm `0108` và kiểm chứng nâng cấp từ dữ liệu trước migration trong `notification-record-migration.test.ts`.

## Files to Create / Modify
- Modify: `packages/db/src/schema/notification-record.ts`
- Create: `packages/db/src/migrations/0108_notification_record_resend_epoch.sql`
- Create: `packages/db/src/migrations/meta/0108_snapshot.json`
- Modify: `packages/db/src/migrations/meta/_journal.json`
- Modify: `apps/server/src/notification-record-migration.test.ts`

## Tasks & Steps

### Task 1.1 — Thêm cột `resendEpoch` vào schema `notificationRecord` và sinh migration `0108`
- Goal: Bảng `notification_record` có cột `resend_epoch` với giá trị mặc định `0 NOT NULL` qua migration thuần `ALTER TABLE ADD`.
- Target files and symbols: `packages/db/src/schema/notification-record.ts` (`notificationRecord`), `packages/db/src/migrations/0108_notification_record_resend_epoch.sql`
- Steps:
  1. Trong `packages/db/src/schema/notification-record.ts`, ngay sau `retryCount: integer("retry_count").notNull().default(0),` (dòng 52), thêm:
     ```ts
     /** Số lần gửi lại thủ công (tăng nguyên tử khi requeue để tách khóa Resend Idempotency-Key). */
     resendEpoch: integer("resend_epoch").notNull().default(0),
     ```
  2. Chạy lệnh sinh migration:
     ```bash
     pnpm --filter @teacher-os/db exec drizzle-kit generate --name notification_record_resend_epoch
     ```
  3. Đọc toàn bộ `packages/db/src/migrations/0108_notification_record_resend_epoch.sql` và kiểm tra `meta/_journal.json` + `meta/0108_snapshot.json`: xác nhận SQL chỉ gồm duy nhất 1 lệnh `ALTER TABLE \`notification_record\` ADD \`resend_epoch\` integer DEFAULT 0 NOT NULL;`, không có `DROP TABLE`, `__new_notification_record`, `UPDATE`, hay thay đổi bảng khác.
- Success criteria: Schema TypeScript biên dịch sạch và file SQL `0108` là migration thuần cộng thêm duy nhất trên `notification_record`.
- Verify: `ls packages/db/src/migrations/0108_notification_record_resend_epoch.sql && ! grep -E "DROP TABLE|__new_notification_record|UPDATE " packages/db/src/migrations/0108_notification_record_resend_epoch.sql && pnpm --filter @teacher-os/db check-types` thoát mã `0`.

### Task 1.2 — Viết và chạy test migration `0108` trong `notification-record-migration.test.ts`
- Goal: Chứng minh nâng cấp từ `0107` lên `0108` bảo toàn dữ liệu cũ với `resend_epoch = 0` và áp dụng default `0` cho dòng mới.
- Target files and symbols: `apps/server/src/notification-record-migration.test.ts`
- Steps:
  1. Trong `apps/server/src/notification-record-migration.test.ts`, thêm helper áp dụng các file migration `< "0108_"` trước, chèn 1 dòng `organization`, 1 dòng `student`, và 1 dòng `notification_record` (chưa có cột `resend_epoch`).
  2. Áp dụng tiếp migration `0108_notification_record_resend_epoch.sql` và chèn thêm 1 dòng `notification_record` mới không chỉ định `resend_epoch`.
  3. Truy vấn `PRAGMA table_info('notification_record')` kiểm tra cột `resend_epoch` có `notnull = 1`, `dflt_value = '0'`, và cả 2 dòng cũ/mới đều có `resend_epoch === 0`.
- Success criteria: Test migration mới pass và không làm hỏng 3 test sẵn có trong file.
- Verify: `pnpm --filter server test src/notification-record-migration.test.ts` thoát mã `0` và báo `4 passed`.

## Verification
- `ls packages/db/src/migrations/0108_notification_record_resend_epoch.sql && ! grep -E "DROP TABLE|__new_notification_record|UPDATE " packages/db/src/migrations/0108_notification_record_resend_epoch.sql`
- `pnpm --filter @teacher-os/db check-types`
- `pnpm --filter server test src/notification-record-migration.test.ts`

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
