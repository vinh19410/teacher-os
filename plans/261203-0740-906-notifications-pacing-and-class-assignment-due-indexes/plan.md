---
title: "Giãn nhịp sendIntervalMs cho bulk resend và bổ sung index due_at/due trên class_assignment (#906)"
description: "Giữ nguyên code production của #1110 cho bulk resend và bổ sung test hồi quy cạnh biên; thêm 2 non-unique index class_assignment_due_at_idx(due_at) và class_assignment_due_idx(due) qua migration thuần cộng thêm 0112 kèm rehearsal, EXPLAIN QUERY PLAN, readiness và runbook."
status: completed
priority: P1
effort: "2h"
tags: [chore, perf, notifications, db, index, d1]
created: 2026-12-03
issue: 906
branch: vinh19410/chore-notifications-p-d-ng-gi-n-nh-p-sendinterva
---

# Giãn Nhịp `sendIntervalMs` Cho Bulk Resend Và Bổ Sung Index `due_at`/`due` Trên `class_assignment` (#906)

Issue: [#906](https://github.com/vinh19410/teacher-os/issues/906)

## Outcome

- **Hạng mục 1 (`sendIntervalMs` trong `triggerResendDelivery`):** Đã được triển khai và merge vào `develop` từ issue `#1110` / PR `#1112` (commit `dcd902a4`): `apps/server/src/routes/notification-logs.ts` dùng `resolveNotificationSendIntervalMs(notifDeps)` (`550ms` khi có `runInBackground`, `0ms` khi đồng bộ, tôn trọng override `notificationSendIntervalMs`), và `deliverNotifications` chỉ `sleep(sendIntervalMs)` khi `attemptedInPass > 0`. Giữ nguyên production code và bổ sung 2 test hồi quy khoá các cạnh còn thiếu (`POST /resend-failed` chỉ khớp 1 bản ghi không ngủ pacing; `buildApp` truyền thông suốt `AppDeps.notificationSendIntervalMs` qua `kernelRoutes`).
- **Hạng mục 2 (index `due_at` và `due` trên `class_assignment`):** Bổ sung 2 non-unique index riêng biệt `class_assignment_due_at_idx(due_at)` và `class_assignment_due_idx(due)` vào `packages/db/src/schema/class-assignment.ts` cùng migration thuần cộng thêm `0112_class_assignment_due_indexes.sql` (đổi từ `0111` sang `0112` sau khi PR `#1138` merge `0111` lên `develop`). Truy vấn cron nhắc hạn bài tập hằng ngày (`runDailyDeadlineReminderCron`) chuyển sang `MULTI-INDEX OR` dùng cả 2 index, loại bỏ full scan trên `class_assignment` / `class_assignment_target` / `enrollment`, không làm thoái hoá các truy vấn khác và được `/readyz` giám sát tự động.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - `packages/db/src/schema/class-assignment.ts`: thêm `index("class_assignment_due_at_idx").on(table.dueAt)` và `index("class_assignment_due_idx").on(table.due)`.
  - `packages/db/src/migrations/0112_class_assignment_due_indexes.sql` (+ `meta/0112_snapshot.json`, `meta/_journal.json`): migration thuần cộng thêm chỉ gồm 2 lệnh `CREATE INDEX`.
  - `packages/db/src/schema/class-assignment.test.ts`: diễn tập upgrade `pre-0112 -> 0112`, bảo toàn dữ liệu cũ, kiểm tra `sqlite_master` + `PRAGMA index_info`/`index_list` (`unique = 0`), chèn trùng không lỗi, `EXPLAIN QUERY PLAN` cả khi chưa `ANALYZE` lẫn sau `ANALYZE` trên tập dữ liệu nhiều ngày.
  - `apps/server/src/readiness.test.ts`: kiểm tra `class_assignment_due_at_idx` và `class_assignment_due_idx` trong `PROBE_QUERY` (`json_each(?)`, `<= 100` bind params) và 2 test `DROP INDEX` trả `503 {"ok":false}`.
  - `apps/server/src/lib/notifications/daily-deadline-reminder.test.ts`: bắt SQL thực thi thật của `runDailyDeadlineReminderCron` qua Drizzle `logger` (`class_assignment_target`) và kiểm chứng `EXPLAIN QUERY PLAN` dùng `MULTI-INDEX OR` với cả 2 index, không `SCAN`.
  - `apps/server/src/routes/notification-logs.test.ts`: thêm 2 test hồi quy cho Item 1 (`POST /resend-failed` 1 bản ghi với `runInBackground` -> `sleepDelays: []`, và `buildApp` -> `POST /api/notification-logs/resend-failed` chuyển tiếp `notificationSendIntervalMs`).
  - `docs/production-release-runbook.md` (mục migration `0112`), `CHANGELOG.md` (`## 2026-12-03` -> `### Changed`), và `plans/journals/2026-12-03-notifications-pacing-and-class-assignment-due-indexes-906.md`.
- **Explicit Non-Goals:**
  - Không sửa `apps/server/src/routes/notification-logs.ts`, `deliver.ts`, `emit.ts`, `requeue.ts`, `daily-deadline-reminder.ts`, `readiness.ts`, `packages/api/src/contracts.ts`, hay UI (`apps/web`, `apps/student`).
  - Không dùng composite index `(due_at, due)` hay partial index.
  - Không đổi `RESEND_BATCH_LIMIT = 50` hay thêm `budgetMs` cho `triggerResendDelivery` (giữ nguyên Non-Goal của `#1110`, đã có `runStuckNotificationRecoveryCron` từ `#905`).
  - Không bump `package.json` trên `develop`; không chạy full E2E ở local (`AGENTS.md`).

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Schema, Migration 0112 & TDD Tests](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Docs, Verification, Review, and Beta Ship](./phase-02-docs-verification-review-and-beta-ship.md) | Pending |

## Acceptance Criteria

- [x] Migration thuần cộng thêm `0112_class_assignment_due_indexes.sql` chỉ chứa đúng 2 lệnh `CREATE INDEX` non-unique (`class_assignment_due_at_idx`, `class_assignment_due_idx`); `packages/db/src/schema/class-assignment.test.ts` pass toàn bộ kịch bản diễn tập nâng cấp, bảo toàn dữ liệu, chèn trùng, và `EXPLAIN QUERY PLAN` (trước và sau `ANALYZE`).
- [x] `apps/server/src/readiness.test.ts` xác nhận 2 index mới nằm trong `PROBE_QUERY` (`<= 100` bind params) và `/readyz` trả `503 {"ok":false}` khi thiếu từng index.
- [x] `apps/server/src/lib/notifications/daily-deadline-reminder.test.ts` bắt truy vấn thật của `runDailyDeadlineReminderCron` và xác nhận `EXPLAIN QUERY PLAN` dùng `MULTI-INDEX OR` trên `class_assignment_due_at_idx` + `class_assignment_due_idx`, không `SCAN class_assignment` / `SCAN class_assignment_target` / `SCAN enrollment`.
- [x] `apps/server/src/routes/notification-logs.test.ts` khoá đủ 2 test hồi quy bổ sung cho `sendIntervalMs` của `#1110` (`POST /resend-failed` 1 bản ghi với `runInBackground` không sleep; `buildApp` truyền thông suốt `notificationSendIntervalMs`).
- [ ] `docs/production-release-runbook.md`, `CHANGELOG.md` và journal được cập nhật; `pnpm exec biome check .`, `pnpm check-types`, `pnpm build`, `pnpm --filter @teacher-os/db test`, và `pnpm test` pass 100%; PR beta vào `develop` được review, pass CI, merge và `Deploy Staging` xanh, kèm POT comment trên `#906`.

## Red Team Review

### Session — 2026-12-03
**Findings:** 5 phát hiện (0 Critical, 1 High, 3 Medium, 1 Low) — **5 accepted, 0 rejected**.

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | Task 1.3 `buildApp` test thiếu `authHandler`, `mailer`, `SessionUser.role: "teacher"`, và cô lập 2 lô `failed` tách khỏi `nt-failed-1` | High | Accept | `phase-01-start.md` (Task 1.3 Step 2) |
| 2 | Task 2.3 dùng sai lệnh sửa Biome (`pnpm check` thay vì `pnpm check:fix`) | Medium | Accept | `phase-02-docs-verification-review-and-beta-ship.md` (Task 2.3 Step 2) |
| 3 | Task 2.4 thiếu `ak plan phase close <plan-id> 1` và dùng `ak plan check` trên phase file không có checkbox | Medium | Accept | `phase-01-start.md`, `phase-02-docs-verification-review-and-beta-ship.md` (Task 2.4 Step 2) |
| 4 | Task 1.1 Test 3 chỉ assert `class_assignment_due_at_idx` sau `ANALYZE` thay vì cả 2 index | Medium | Accept | `phase-01-start.md` (Task 1.1 Step 1 Test 3) |
| 5 | Task 1.1 Step 3 dùng `:memory:` client riêng để tránh test sau chạy `ANALYZE` làm lệch `sqlite_stat1` | Low | Accept | `phase-01-start.md` (Task 1.1 Step 3) |

## Validation Log

### Verification Results
- **CLI Validate:** `ak plan validate plans/261203-0740-906-notifications-pacing-and-class-assignment-due-indexes` → `valid: true`
- **Claims checked:** 24 | **Verified:** 22 | **Failed (đã sửa):** 2 (`pnpm check:fix`, vòng đời `ak plan phase close`)
- **Empirical SQLite Check:** xác nhận offline `drizzle-kit generate` chạy được không cần D1 credentials và `EXPLAIN QUERY PLAN` chọn `MULTI-INDEX OR` trên cả 2 index cho cả tập dữ liệu nhỏ (không `ANALYZE`) lẫn tập lớn nhiều ngày sau `ANALYZE`.

<!-- slug: 906-notifications-pacing-and-class-assignment-due-indexes -->
