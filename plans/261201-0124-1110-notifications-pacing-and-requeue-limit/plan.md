---
title: "Bổ sung pacing sendIntervalMs và kẹp limit requeue (#1110)"
description: "Chuẩn hoá resolveNotificationSendIntervalMs (550ms khi runInBackground, 0ms khi sync) cho triggerResendDelivery và POST /api/debt-reminders, vá 2 bug ẩn ở /debt-reminders (queuedEmailIds + .catch sanitizeDeliveryError), đồng bộ DI notificationSendIntervalMs qua AppDeps và 6 route dùng notificationDepsFrom, và kẹp filter.limit trong requeueFailedNotifications vào [1, RESEND_BATCH_LIMIT]."
status: completed
priority: P2
effort: "1.5h"
tags: [chore, notifications, resend, pacing, d1]
created: 2026-12-01
issue: 1110
branch: vinh19410/chore-notifications-b-sung-pacing-sendintervalms
---

# Bổ Sung Pacing `sendIntervalMs` Và Kẹp `limit` Requeue (#1110)

Issue: [#1110](https://github.com/vinh19410/teacher-os/issues/1110)

## Outcome

- `triggerResendDelivery` (`POST /api/notification-logs/resend-failed`) và `POST /api/debt-reminders` tự động giãn nhịp `550ms` (`DEFAULT_EMIT_SEND_INTERVAL_MS`) giữa các email liên tiếp khi chạy trong `runInBackground` (Cloudflare Worker `waitUntil`), tránh chạm ngưỡng 2 req/s (`429`) của Resend, trong khi giữ `0ms` ở chế độ sync (test node / E2E) và tôn trọng override `notificationSendIntervalMs`.
- `POST /api/debt-reminders` chỉ đưa `queuedEmailIds` (thay vì `createdIds` gồm cả `in_app`) vào `deliverNotifications`, bỏ qua bước deliver khi `queuedEmailIds.length === 0`, giữ nguyên `{ queued: createdIds.length, skipped }`, và bọc `.catch` + `sanitizeDeliveryError` trên nhánh `runInBackground` tránh unhandled rejection hoặc rò rỉ token.
- Toàn bộ `AppDeps` (`apps/server/src/app.ts`) và 6 route nhận `notificationDepsFrom(deps)` đều khai báo đối xứng `notificationSendIntervalMs?: number`.
- `requeueFailedNotifications` (`apps/server/src/lib/notifications/requeue.ts`) kẹp `filter.limit` vào `[1, RESEND_BATCH_LIMIT]` qua `clampRequeueBatchLimit` (mọi `undefined` / `NaN` / `±Infinity` về `50`), bảo đảm câu `UPDATE ... WHERE id IN (...)` luôn `<= 55` tham số bind (`<= 100` giới hạn Cloudflare D1).

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - `apps/server/src/lib/notifications/emit.ts`: export `resolveNotificationSendIntervalMs(deps)` và dùng trong `emitNotifications`.
  - `apps/server/src/lib/notifications/requeue.ts`: export `clampRequeueBatchLimit(limit)` và dùng trong `requeueFailedNotifications`.
  - `apps/server/src/routes/notification-logs.ts`: thêm `notificationSendIntervalMs?: number` vào `NotificationLogRouteDeps` và dùng `resolveNotificationSendIntervalMs(notifDeps)` trong `triggerResendDelivery` (giữ nguyên dòng `console.error` ở lines 79-81 thuộc issue `#897`).
  - `apps/server/src/routes/kernel.ts`: thêm `notificationSendIntervalMs?: number` vào `kernelRoutes` deps; sửa `POST /api/debt-reminders` sang `queuedEmailIds`, `resolveNotificationSendIntervalMs(notifDeps)`, skip khi `queuedEmailIds.length === 0`, và `.catch` + `sanitizeDeliveryError` trên `runInBackground`.
  - `apps/server/src/app.ts`, `apps/server/src/routes/holidays.ts`, `apps/server/src/routes/assignments/index.ts`, `apps/server/src/routes/grading.ts`, `apps/server/src/routes/student-placement-test.ts`: thêm `notificationSendIntervalMs?: number` vào deps để đối xứng 1:1 với `notificationDepsFrom`.
  - Tests: `apps/server/src/lib/notifications/notifications.test.ts`, `apps/server/src/routes/notification-logs.test.ts`, `apps/server/src/routes/debt-reminders.test.ts`.
  - Release metadata: `CHANGELOG.md` (dưới `## 2026-12-01` → `### Changed`) và journal `plans/journals/2026-12-01-notifications-pacing-and-requeue-limit-1110.md`.
- **Explicit Non-Goals:**
  - Không sửa `apps/server/src/routes/notification-logs.ts:79-81` (đã có issue `#897` theo dõi riêng).
  - Không sửa `deliver.ts`, `mailer.ts`, `packages/api/src/contracts.ts`, DB schema/migrations, hay UI (`apps/web`, `apps/student`).
  - Không giải quyết trần wall-clock 30 giây của Cloudflare `waitUntil` / stuck-`queued` sweeper trong PR này (đã có issue `#905` theo dõi riêng; sẽ liên kết lại trong PR và bước tiếp theo).
  - Không đóng `#897`, `#905`, hoặc `#906` (chỉ `Closes #1110`, `Relates to #904, #905, #906, #897, #1109`).
  - Không bump `package.json` trên `develop`; không chạy full E2E ở local.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: TDD Red, Pacing, Requeue Clamp & Green Tests](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Changelog, Local Review, Quality Gates & Beta Ship](./phase-02-docs-verification-and-ship.md) | Pending |

## Acceptance Criteria

- [x] `resolveNotificationSendIntervalMs` chuẩn hoá đúng `sendIntervalMs` (`undefined`/`NaN`/`±Infinity` → `550` khi có `runInBackground`, `0` khi không có; số hữu hạn → `Math.max(0, sendIntervalMs)`), được dùng thống nhất ở `emitNotifications`, `triggerResendDelivery`, và `POST /api/debt-reminders`.
- [x] `AppDeps` và cả 6 route dùng `notificationDepsFrom(deps)` đều có `notificationSendIntervalMs?: number`.
- [x] `POST /api/notification-logs/resend-failed` giãn `[550, 550]` khi chạy qua `runInBackground`, giãn `[]` khi `notificationSendIntervalMs: 0` hoặc khi chạy sync; `POST /api/notification-logs/:id/resend` đơn lẻ giãn `[]` kể cả khi có `runInBackground`.
- [x] `POST /api/debt-reminders` dùng `queuedEmailIds` (vẫn trả `{ queued: createdIds.length, skipped }`), bỏ qua `deliverNotifications` khi `queuedEmailIds.length === 0`, giãn `[550, 550]` cho 3 hóa đơn khi chạy `runInBackground`, tôn trọng `notificationSendIntervalMs: 0` qua `AppDeps`, và bắt + che bí mật lỗi background qua `sanitizeDeliveryError`.
- [x] `clampRequeueBatchLimit` kẹp mọi giá trị vào `[1, RESEND_BATCH_LIMIT]` (với `!Number.isFinite` về `50`); `requeueFailedNotifications(..., { limit: 120 })` trên 60 dòng `failed` chỉ requeue `50`, trả `remaining = 10`, và mọi câu SQL đều có `paramCount <= 100`.
- [ ] `CHANGELOG.md` được cập nhật; `pnpm exec biome check .`, `pnpm check-types`, `pnpm build`, và `pnpm test` đều pass; PR beta vào `develop` pass review/CI/merge và `Deploy Staging` xanh.

## Red Team Review

### Session — 2026-12-01
**Findings:** 8 phát hiện duy nhất sau khử trùng lặp từ 2 luồng đọc-only độc lập (Security Adversary, Assumption Destroyer) — **7 accepted, 1 rejected**.
**Severity breakdown:** 0 Critical, 4 High, 4 Medium (sau khử trùng lặp).

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | Test `POST /resend-failed` trong `notification-logs.test.ts` va chạm `nt-failed-1` từ `beforeEach` và thiếu `await Promise.all(backgroundJobs)` | High | Accept | `phase-01-start.md` (Task 1.1) |
| 2 | Test lỗi DB nền `/debt-reminders` wrap `select` dễ kích hoạt nhầm trên 7 `select` chạy trước `deliverNotifications` | High | Accept | `phase-01-start.md` (Task 1.1) |
| 3 | Các test `/debt-reminders` dùng chung DB cô lập cần `studentIds` riêng từng case và `await Promise.all(backgroundJobs)` | Medium | Accept | `phase-01-start.md` (Task 1.1) |
| 4 | Khóa chữ ký tối giản `Pick<NotificationDeps, "sendIntervalMs" \| "runInBackground">` cho `resolveNotificationSendIntervalMs` để `tsc` pass | Medium | Accept | `phase-01-start.md` (Task 1.2) |
| 5 | Test Proxy D1 `requeueFailedNotifications` thiếu assertion `executed.length > 0` và `UPDATE` query check | Medium | Accept | `phase-01-start.md` (Task 1.1) |
| 6 | Không sửa tay bảng Phases hoặc tick `[x]` AC PR/CI/Deploy Staging trước khi chạy PR/merge | High | Accept | `phase-01-start.md` (Task 1.3), `phase-02-docs-verification-and-ship.md` (Task 2.3) |
| 7 | Bổ sung kiểm chứng hợp đồng PR body, kiểm tra nhãn trước `--remove-label`, và đăng POT sau merge + `Deploy Staging` | High | Accept | `phase-02-docs-verification-and-ship.md` (Task 2.3) |
| 8 | Giới hạn `noEmailRows` và chuẩn hoá `Infinity` trực tiếp trong `deliver.ts` | Medium | Reject | — (ngoài phạm vi `#1110`; `noEmailRows` là 1 `SELECT` có 4 bind params) |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-docs-verification-and-ship.md`
- Decision deltas checked: 7
- Reconciled stale references: 7
- Unresolved contradictions: 0

## Validation Log

### Verification Results
- **Tier:** Light (Fact Checker)
- **CLI Validate:** `ak plan validate plans/261201-0124-1110-notifications-pacing-and-requeue-limit` → `[OK] ... is a valid plan directory`
- **Claims checked:** 14 | **Verified:** 14 | **Failed:** 0 | **Unverified:** 0
  - `apps/server/src/lib/notifications/emit.ts:8,11-26,50-66,73-125` (`DEFAULT_EMIT_SEND_INTERVAL_MS`, `notificationDepsFrom`, `emitNotifications`) — verified.
  - `apps/server/src/lib/notifications/requeue.ts:5,162-254` & `packages/api/src/contracts.ts:5065` (`RESEND_BATCH_LIMIT = 50`, `requeueFailedNotifications`) — verified.
  - `apps/server/src/routes/notification-logs.ts:39-87,209,236` (`NotificationLogRouteDeps`, `triggerResendDelivery`, `.catch` lines 79-81 thuộc `#897`) — verified.
  - `apps/server/src/routes/kernel.ts:234,6082-6267` (`kernelRoutes` deps, `POST /debt-reminders`) — verified.
  - `apps/server/src/app.ts:165`, `apps/server/src/routes/holidays.ts:595`, `apps/server/src/routes/assignments/index.ts:49`, `apps/server/src/routes/grading.ts:531`, `apps/server/src/routes/student-placement-test.ts:84` — verified.
  - `apps/server/src/routes/notification-logs.test.ts:345-431,715-732`, `apps/server/src/lib/notifications/notifications.test.ts:758-853`, `apps/server/src/routes/debt-reminders.test.ts:1-476` — verified.
  - `CHANGELOG.md:1-13`, `package.json:12-31` — verified.

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-docs-verification-and-ship.md`
- Decision deltas checked: 5
- Reconciled stale references: 0 (đã đồng bộ sau Red-Team Review)
- Unresolved contradictions: 0

<!-- slug: 1110-notifications-pacing-and-requeue-limit -->
