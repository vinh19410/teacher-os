---
phase: 1
title: "Maintenance API"
status: completed
priority: P1
effort: "3h"
dependencies: []
---

# Phase 1: Maintenance API

## Goal
Server lưu trạng thái bảo trì, cho super admin đổi và chặn API khi đang bật.

## Files to Create / Modify
- Create: `packages/db/src/schema/maintenance-setting.ts`, migration `0146_*` (sinh bằng drizzle-kit), `packages/api/src/maintenance-contracts.ts` (+ test)
- Create: `apps/server/src/lib/maintenance.ts`, `apps/server/src/routes/admin-maintenance.ts`, `apps/server/src/routes/maintenance.test.ts`
- Modify: `packages/db/src/schema/index.ts`, `apps/server/src/app.ts`, `apps/server/src/lib/org-merge/rules.ts` (bảng OUTSIDE)

## Tasks & Steps

### Task 1.1 — Contract và bảng
- Goal: một nguồn kiểu cho server và client.
- Steps: `maintenanceWindowSchema` `{startsAt,endsAt}` (ISO, đến > từ); `maintenanceStatusSchema` `{enabled,startsAt|null,endsAt|null}`; `MAINTENANCE_CODE`; `formatMaintenanceTime` theo giờ Việt Nam; đổi qua lại giá trị `datetime-local` giờ Việt Nam. Thêm bảng, chạy `pnpm --filter @teacher-os/db db:generate --name maintenance_setting`, thêm luật OUTSIDE.
- Verify: `pnpm --filter @teacher-os/api test -- maintenance` exit 0.

### Task 1.2 — Test server viết trước
- Goal: `maintenance.test.ts` mô tả AC1, AC2, AC6 trên DB migrate thật, gồm: `/mcp` và `/mcp/`; khi đang bật thì `/api/admin/me`, tắt, `/api/auth/get-session`, `/readyz`, webhook, `/public/*` không 503; preflight như thường; 503 có `Access-Control-Allow-Origin`; DB lỗi thì cho qua và không đọc lại trong 5 giây; app instance thứ hai chặn ghi ngay và chặn đọc sau 5 giây.
- Verify (red): `pnpm --filter server test -- routes/maintenance` exit khác 0 vì route chưa có.

### Task 1.3 — Reader, route admin, route công khai, cổng chặn
- Goal: test ở 1.2 xanh.
- Steps: reader theo thiết kế trong plan.md; ghi xong thì nạp luôn cache của instance; guard Origin + content-type giống `admin-teacher-ui.ts`; gắn cổng chặn trong `buildApp` trước `bootstrapMiddleware` và trước `/mcp`.
- Migration sinh ra chỉ được có một câu `CREATE TABLE`.
- Verify: `pnpm --filter server test` exit 0; `pnpm --filter server check-types` exit 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
