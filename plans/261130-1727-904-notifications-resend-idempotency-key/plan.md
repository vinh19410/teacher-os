---
title: "Tách khóa Resend Idempotency-Key theo đợt gửi lại thủ công (#904)"
description: "Bổ sung cột notification_record.resend_epoch (migration cộng thêm 0108), tăng nguyên tử khi requeue, sinh khóa gửi Resend theo epoch (giữ recordId ở epoch 0 và recordId:resend:epoch ở epoch >= 1) kèm CAS guard + ghim epoch giữa các pass trong deliverNotifications."
status: completed
priority: P1
effort: "2h"
tags: [fix, notifications, resend, idempotency, d1]
created: 2026-11-30
issue: 904
branch: vinh19410/fix-notifications-resend-idempotency-key-c-th-tr
---

# Tách Khóa Resend Idempotency-Key Theo Đợt Gửi Lại Thủ Công (#904)

Issue: [#904](https://github.com/vinh19410/teacher-os/issues/904)

## Outcome

- Mỗi lượt gửi lại thủ công (`POST /api/notification-logs/:id/resend` hoặc `POST /api/notification-logs/resend-failed`) tăng nguyên tử `notification_record.resend_epoch` lên `1`, giúp `deliverNotifications` gửi kèm `Idempotency-Key` mới (`${recordId}:resend:${epoch}`) lên Resend mà vẫn giữ nguyên `notification_record.idempotency_key`, không nhân bản bản ghi in-app hay `read_at`.
- Trong cùng một đợt gửi (`epoch = 0` giữ nguyên `recordId`, `epoch >= 1` giữ nguyên `${recordId}:resend:${epoch}`), các lượt tự động retry (`pass 0..2` trong `deliver.ts` và inline retry `429/5xx` trong `mailer.ts`) vẫn dùng chung `Idempotency-Key` để chống gửi trùng khi lỗi/timeout mạng.
- Worker cũ từ epoch trước bị chặn hoàn toàn bởi CAS guard (`eq(notificationRecord.resendEpoch, row.resendEpoch)`) ở cả hai câu `UPDATE` và bộ ghim `pinnedEpochById` giữa các pass trong `deliverNotifications`, không ghi đè hoặc gọi `mailer.send` cho epoch mới sau khi đã requeue.
- Luồng gửi mời vào lớp đồng bộ (`deliverSingleClassInviteSync` tại `apps/server/src/routes/kernel.ts:861-866`) dùng chung helper `buildDeliveryIdempotencyKey(createdRecordId, 0)` nên khi lượt đầu fail và giáo viên sửa email rồi gửi lại qua Nhật ký thông báo cũng tránh được lỗi `409 invalid_idempotent_request`.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - `packages/db/src/schema/notification-record.ts`: thêm `resendEpoch: integer("resend_epoch").notNull().default(0)` sau `retryCount`.
  - `packages/db/src/migrations/0108_notification_record_resend_epoch.sql` (+ `meta/0108_snapshot.json`, `meta/_journal.json`): migration thuần DDL `ALTER TABLE \`notification_record\` ADD \`resend_epoch\` integer DEFAULT 0 NOT NULL;`.
  - `apps/server/src/lib/notifications/requeue.ts`: tăng nguyên tử `resendEpoch: sql\`\${notificationRecord.resendEpoch} + 1\`` trong `requeueSingleFailedNotification` và `requeueFailedNotifications`, đồng thời trả thêm `requeuedEpochs` để caller ghim epoch.
  - `apps/server/src/lib/notifications/deliver.ts`: export `buildDeliveryIdempotencyKey(recordId, resendEpoch)` (bảo toàn hậu tố `:resend:${epoch}` trong ngưỡng `255` ký tự), select `resendEpoch`, hỗ trợ `options.expectedEpochById` khởi tạo `pinnedEpochById` trước `pass 0`, re-check DB sau `sleep(sendIntervalMs)`, dùng `buildDeliveryIdempotencyKey(row.id, row.resendEpoch)`, thêm CAS `eq(notificationRecord.resendEpoch, row.resendEpoch)` ở cả nhánh `sent` lẫn nhánh lỗi (kèm `.returning(...)` để quyết định `nextPendingIds`).
  - `apps/server/src/lib/notifications/emit.ts` & `apps/server/src/routes/notification-logs.ts` & `apps/server/src/routes/kernel.ts`: truyền `expectedEpochById` từ `emitNotifications`, `triggerResendDelivery` và `debt-reminders` vào `deliverNotifications`; cập nhật `deliverSingleClassInviteSync` (`kernel.ts:414-435, 864`) dùng `buildDeliveryIdempotencyKey(createdRecordId, 0)` kèm CAS guard `resendEpoch` + `status IN ('queued', 'failed')`.
  - Tests: `apps/server/src/notification-record-migration.test.ts`, `apps/server/src/lib/notifications/notifications.test.ts`, `apps/server/src/routes/notification-logs.test.ts`, `apps/server/src/student-invitation.test.ts`.
  - Docs: `CHANGELOG.md` (dưới `## 2026-11-30` → `### Fixed`) và `docs/production-release-runbook.md` (mục migration `0108`).
- **Explicit Non-Goals:**
  - Không đổi `packages/api/src/contracts.ts` (`NotificationLogRow`) hay UI (`apps/web`, `apps/student`); không rò rỉ `resendEpoch` ra API đọc.
  - Không đổi `packages/auth/src/mail/mailer.ts` hay parse chuỗi lỗi HTTP `409` trong `deliver.ts`.
  - Không đổi `notification_record.idempotency_key`, không thêm `resendEpoch` vào `enqueue.ts` (giữ D1 ≤ 100 bind params).
  - Không gộp bug ngoài phạm vi trên `POST /api/students/:id/resend-invite` (`kernel.ts:1566-1593`) hay `sendIntervalMs` của `triggerResendDelivery` (`notification-logs.ts:50-69`).
  - Không bump `package.json` trên `develop`; không chạy full E2E ở local.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Schema DB & Migration 0108](./phase-01-start.md) | Completed |
| 2 | [Phase 2: Requeue, Delivery CAS & TDD Tests](./phase-02-requeue-deliver-and-tests.md) | Completed |
| 3 | [Phase 3: Docs, Verification & Ship](./phase-03-docs-verification-and-ship.md) | Completed |

## Acceptance Criteria

- [x] `notification_record` có cột `resend_epoch integer DEFAULT 0 NOT NULL` qua migration thuần cộng thêm `0108_notification_record_resend_epoch.sql` (không `DROP TABLE`, không `UPDATE` backfill), `notification-record-migration.test.ts` kiểm chứng nâng cấp từ `0107` lên `0108`.
- [x] `requeueSingleFailedNotification` và `requeueFailedNotifications` tăng `resend_epoch` nguyên tử lên `1` khi chuyển `failed` → `queued`; nhánh skip (`no_email`, `not_failed`, `not_found`, thua race double-click) không làm tăng `resend_epoch`; `notification_record.idempotency_key` và `read_at` không đổi.
- [x] `buildDeliveryIdempotencyKey(recordId, resendEpoch)` trả `recordId` khi `resendEpoch <= 0` hoặc không hợp lệ (`NaN`/số thực/âm) và `${recordId}:resend:${resendEpoch}` khi `resendEpoch >= 1` là số nguyên an toàn.
- [x] `deliverNotifications` giữ chung `Idempotency-Key` qua tối đa 3 lượt auto-retry trong cùng epoch, đổi sang khóa mới ở mỗi epoch gửi lại thủ công (kể cả khi `deliverSingleClassInviteSync` ở lượt đầu fail rồi gửi lại qua `/api/notification-logs/:id/resend`), và pass test fake Resend kiểm tra lỗi `409 invalid_idempotent_request`.
- [x] CAS guard `eq(notificationRecord.resendEpoch, row.resendEpoch)` và `pinnedEpochById` chặn worker cũ ghi đè `sent`/`failed`/`retryCount` hoặc gửi lặp sang epoch mới.
- [x] `GET /api/notification-logs` không trả `resendEpoch`, test giới hạn ≤ 100 tham số bind D1 của `enqueueNotifications` tiếp tục pass.
- [x] `CHANGELOG.md` và `docs/production-release-runbook.md` được cập nhật; `pnpm exec biome check .`, `pnpm check-types`, `pnpm build`, và `pnpm test` đều pass.

## Red Team Review

### Session — 2026-11-30
**Findings:** 9 phát hiện sau khử trùng lặp từ 3 luồng đọc-only độc lập (Security Adversary, Assumption Destroyer, Failure Mode Analyst) — **9 accepted, 0 rejected**.
**Severity breakdown:** 0 Critical, 4 High, 5 Medium (sau khử trùng lặp).

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | `deliverNotifications` thiếu `expectedEpochById` khiến `pass 0` của worker trễ có thể nhặt nhầm `epoch 1` | High | Accept | `plan.md`, `phase-02-requeue-deliver-and-tests.md` |
| 2 | `deliverSingleClassInviteSync` (`kernel.ts:414-435`) thiếu CAS guard theo `resendEpoch` và `status` | High | Accept | `plan.md`, `phase-02-requeue-deliver-and-tests.md` |
| 3 | Test `notification-logs.test.ts` seed thẳng `failed` không đi qua fake Resend `409` ở epoch 0 (phantom test) | High | Accept | `phase-02-requeue-deliver-and-tests.md` |
| 4 | Merge `origin/develop` nằm sau quality gates và thiếu `pnpm build` trước khi push | High | Accept | `phase-03-docs-verification-and-ship.md` |
| 5 | `deliverNotifications` chưa re-check `status`/`resendEpoch` sau `sleep(sendIntervalMs)` ở batch có pacing | Medium | Accept | `phase-02-requeue-deliver-and-tests.md` |
| 6 | `buildDeliveryIdempotencyKey` có thể bị `sanitizeHeaderValue(..., 255)` cắt mất hậu tố `:resend:<epoch>` nếu `recordId` dài | Medium | Accept | `phase-02-requeue-deliver-and-tests.md` |
| 7 | Test `student-invitation.test.ts` dùng chung `app` thiếu `notificationRetryDelaysMs: [0, 0]` và fake `409` mailer | Medium | Accept | `phase-02-requeue-deliver-and-tests.md` |
| 8 | Timer `50ms` ở test cross-pass dễ flaky trên CI và luồng multi-epoch từ `sent` không requeue được | Medium | Accept | `phase-02-requeue-deliver-and-tests.md` |
| 9 | Tiêu chí dòng `docs/production-release-runbook.md` mâu thuẫn với hiện trạng `1071` dòng & static import trong TDD Red | Medium | Accept | `phase-02`, `phase-03` |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-requeue-deliver-and-tests.md`, `phase-03-docs-verification-and-ship.md`
- Decision deltas checked: 9
- Reconciled stale references: 9
- Unresolved contradictions: 0

## Validation Log

### Verification Results
- **Tier:** Standard (Fact Checker + Contract Verifier)
- **CLI Validate:** `ak plan validate plans/261130-1727-904-notifications-resend-idempotency-key` → `[OK] ... is a valid plan directory`
- **Claims checked:** 14 | **Verified:** 14 | **Failed:** 0 | **Unverified:** 0
  - `packages/db/src/schema/notification-record.ts:52` (`retryCount`), `packages/db/src/migrations/meta/_journal.json:755-760` (`0107`) — verified.
  - `apps/server/src/lib/notifications/requeue.ts:110-127, 200-217` — verified.
  - `apps/server/src/lib/notifications/deliver.ts:13, 158-245` — verified.
  - `apps/server/src/lib/notifications/emit.ts:8, 83-113` — verified.
  - `apps/server/src/routes/notification-logs.ts:50-69, 99-119, 209-239` — verified.
  - `apps/server/src/routes/kernel.ts:383-441, 860-866, 1566-1593, 6229` — verified.
  - `apps/server/src/routes/student.ts:900-912, 946-976`, `apps/server/src/routes/readiness.ts:44-52, 103-105`, `packages/auth/src/mail/mailer.ts:16-23, 80-93`, `.github/workflows/quality.yml:48-50` — verified.

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-requeue-deliver-and-tests.md`, `phase-03-docs-verification-and-ship.md`
- Decision deltas checked: 9
- Reconciled stale references: 0 (đã đồng bộ ngay sau Red-Team Sweep)
- Unresolved contradictions: 0

<!-- slug: 904-notifications-resend-idempotency-key -->
