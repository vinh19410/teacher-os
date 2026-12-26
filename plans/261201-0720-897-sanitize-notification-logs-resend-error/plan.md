---
title: "Che log lỗi thô trong triggerResendDelivery và sanitizeDeliveryError (#897)"
description: "Chuẩn hoá nhánh .catch của triggerResendDelivery trong notification-logs.ts dùng sanitizeDeliveryError và gia cố sanitizeDeliveryError trong deliver.ts để che đuôi \\nparams: ... của DrizzleQueryError (Failed query: ...), kèm unit/route tests và ship beta."
status: completed
priority: P2
effort: "1h"
tags: [chore, notifications, security, logging]
created: 2026-12-01
issue: 897
branch: vinh19410/chore-server-sanitize-raw-error-log-in-notificat
---

# Che Log Lỗi Thô Trong `triggerResendDelivery` Và `sanitizeDeliveryError` (#897)

Issue: [#897](https://github.com/vinh19410/teacher-os/issues/897)

## Outcome

- `triggerResendDelivery` (`apps/server/src/routes/notification-logs.ts`) không còn truyền đối tượng `error` thô vào `console.error`, mà bọc toàn thân (bao gồm `notificationDepsFrom(deps)` và `deliverNotifications(...).catch(...)` trước `if (notifDeps.runInBackground)`) để cả nhánh sync lẫn chạy nền đều fail-open và lọc qua `sanitizeDeliveryError(message).rawError` giống `emit.ts`.
- `sanitizeDeliveryError` (`apps/server/src/lib/notifications/deliver.ts`) bóc lặp tiền tố `E-selfomy-alignment-010:` nếu có, che phần đuôi `\r?\nparams: ...` thành `\nparams: [REDACTED]` khi chuỗi khớp `/(?:^|:\s*)Failed query:/im` (ngăn lộ email/tên học viên từ `DrizzleQueryError` cả khi được bọc prefix), và giữ nguyên che `Bearer` / `re_...` cùng cắt `<= 500` ký tự.
- Unit test trong `notifications.test.ts` và route test trong `notification-logs.test.ts` phủ `DrizzleQueryError` (thô, bọc prefix, lặp prefix, nhiều dòng, đường lưu `lastError` khi `db.update` lỗi), `Bearer`, `re_...`, non-`Error`, và lỗi `getDb()` trên nhánh sync + `runInBackground`.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - `apps/server/src/lib/notifications/deliver.ts` (`sanitizeDeliveryError`)
  - `apps/server/src/routes/notification-logs.ts` (`triggerResendDelivery` try/catch + `.catch`)
  - `apps/server/src/lib/notifications/notifications.test.ts`
  - `apps/server/src/routes/notification-logs.test.ts`
  - `CHANGELOG.md` (mục `## 2026-12-01` → `### Fixed`)
  - Plan dir `plans/261201-0720-897-sanitize-notification-logs-resend-error/` và journal `plans/journals/2026-12-01-sanitize-notification-logs-resend-error-897.md`
- **Explicit Non-Goals:**
  - Không sửa `apps/server/src/routes/kernel.ts:452` (`[invite] failed to persist notification failure`).
  - Không sửa `emit.ts`, `requeue.ts`, `enqueue.ts`, các cron nhắc nhở, DB schema/migrations, `packages/api/src/contracts.ts`, `package.json`, hay frontend (`apps/web`, `apps/student`, `apps/admin`, `apps/lms`).
  - Không thay đổi cơ chế retry/pacing/epoch trong `deliverNotifications`.
  - Không chạy full E2E ở local (theo `AGENTS.md`).

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: TDD Red, Sanitize Error Log & Green Tests](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Changelog, Local Review, Quality Gates & Beta Ship](./phase-02-docs-verification-and-ship.md) | Pending |

## Acceptance Criteria

- [x] `sanitizeDeliveryError` (`apps/server/src/lib/notifications/deliver.ts`) bóc lặp tiền tố `E-selfomy-alignment-010:` nếu có, che đuôi `\r?\nparams: ...` thành `\nparams: [REDACTED]` khi thông điệp khớp `/(?:^|:\s*)Failed query:/im`, không cắt nhầm thông điệp thường chứa `\nparams:`, và giữ nguyên che `Bearer` / `re_...` cùng cắt `<= 500` ký tự.
- [x] `triggerResendDelivery` (`apps/server/src/routes/notification-logs.ts`) bọc toàn thân (`notificationDepsFrom` + `deliverNotifications` `.catch` trước `if (notifDeps.runInBackground)`) qua `logResendDeliveryError` gọi `console.error("[notifications] resend deliver failed:", sanitizeDeliveryError(message).rawError)` trên cả `Error` và non-`Error`, đảm bảo cả sync lẫn background đều fail-open (`200`).
- [x] Unit test trong `apps/server/src/lib/notifications/notifications.test.ts` và route test trong `notification-logs.test.ts` phủ `DrizzleQueryError` (thô/bọc/lặp/nhiều dòng và đường `db.update` `lastError`), `Bearer`, `re_...`, non-`Error`, và lỗi `getDb()` trên sync + `runInBackground`, và toàn bộ `pnpm --filter server test` pass.
- [x] `CHANGELOG.md` cập nhật dưới `## 2026-12-01` → `### Fixed` (giữ nguyên `package.json`), có journal trong `plans/journals/`.
- [x] Toàn bộ 4 local gates (`pnpm exec biome check .`, `pnpm check-types`, `pnpm build`, `pnpm test`) và local code review đạt `0 Critical / 0 Important`.
- [ ] Beta PR nhắm `develop` được review, gắn nhãn `ready to ship beta`, merge vào `develop`, `CI` + `Deploy Staging` xanh, và có bình luận Kongming + POT trên Issue #897.

## Red Team Review

### Session — 2026-12-01
**Findings:** 8 (7 accepted, 1 modified-accepted, 0 rejected — Security Adversary: 4, Assumption Destroyer: 4)
**Severity breakdown:** 0 Critical, 5 High, 3 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | Security Adversary: neo `^Failed query:` bị qua mặt khi bọc prefix hoặc lặp `E-selfomy-alignment-010:` | High | Accept | `plan.md`, `phase-01-start.md` (Tasks 1.1, 1.2) |
| 2 | Security Adversary: `notificationDepsFrom(deps)` (`deps.getDb()`) nằm ngoài `.catch(...)` làm mất fail-open sync | High | Accept | `plan.md`, `phase-01-start.md` (Tasks 1.1, 1.2) |
| 3 | Security Adversary: thiếu test đường `deliverNotifications` `db.update` `DrizzleQueryError` -> `lastError` và `POST /resend-failed` sync | Medium | Accept | `phase-01-start.md` (Task 1.1) |
| 4 | Security Adversary: tạo journal + chạy `biome check .` trước commit cuối (ghi nhận `--linked-pr`/`ak plan close` chỉ sửa index SQLite) | Medium | Accept (partial) | `phase-02-docs-verification-and-ship.md` (Tasks 2.2, 2.3) |
| 5 | Assumption Destroyer: trùng lặp quyền sở hữu merge/CI-watch/PR-Kongming/`ak plan close` với `ak-review-pr --merge --advice` | High | Accept | `phase-02-docs-verification-and-ship.md` (Task 2.3) |
| 6 | Assumption Destroyer: sửa tay status trước khi `--fix`/merge và dùng CLI thay vì sửa tay | High | Accept | `phase-01-start.md` (Task 1.3), `phase-02-docs-verification-and-ship.md` (Task 2.3) |
| 7 | Assumption Destroyer: sửa `CHANGELOG.md` trước khi merge `origin/develop`, review nội bộ và chạy 4 gates | High | Accept | `phase-02-docs-verification-and-ship.md` (Tasks 2.1, 2.2) |
| 8 | Assumption Destroyer: thiếu bước kiểm chứng body PR đủ 9 mục bắt buộc sau `gh pr create` | Medium | Accept (modified: kiểm chứng trực tiếp qua `gh pr view` do `pr-body-contract.cjs` vắng mặt trong workspace) | `phase-02-docs-verification-and-ship.md` (Task 2.3) |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-docs-verification-and-ship.md`
- Decision deltas checked: 8
- Reconciled stale references: 8
- Unresolved contradictions: 0

## Validation Log

### Verification Results
- **Tier:** Light (Fact Checker)
- **CLI Validate:** `ak plan validate plans/261201-0720-897-sanitize-notification-logs-resend-error` → `[OK]`
- **Claims checked:** 8 | **Verified:** 8 | **Failed:** 0 | **Unverified:** 0
  - `apps/server/src/routes/notification-logs.ts:14,54-96,237,250` (`triggerResendDelivery`, `.catch`, `runInBackground`, `notificationDepsFrom`) — verified.
  - `apps/server/src/lib/notifications/deliver.ts:12,71-97,179,269-306` (`LAST_ERROR_MAX`, `sanitizeDeliveryError`, `!mailer`, `db.update` -> `catch`) — verified.
  - `apps/server/src/lib/notifications/emit.ts:56,75-77,97-139` (`notificationDepsFrom`, `emitNotifications`, `sanitizeDeliveryError`) — verified.
  - `apps/server/src/lib/notifications/notifications.test.ts:11,16-21` — verified.
  - `apps/server/src/routes/notification-logs.test.ts:12,324,431-458` (`buildResendApp`) — verified.
  - `CHANGELOG.md:13-21` (`## 2026-12-01`, `### Fixed`) — verified.
  - `apps/server/src/routes/kernel.ts:452` (non-goal `[invite] failed to persist notification failure`) — verified.
  - `DrizzleQueryError` format on Node v24.22.1 (`"Failed query: ...\nparams: ..."`) — verified live.

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-docs-verification-and-ship.md`
- Decision deltas checked: 8
- Reconciled stale references: 0
- Unresolved contradictions: 0

<!-- slug: 897-sanitize-notification-logs-resend-error -->
