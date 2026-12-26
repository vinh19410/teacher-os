# Phase 2 — Database Schema & Migration 0119

## Goal
Khai báo schema Drizzle cho `message_template` và `message_template_seed`, sinh migration `0119_message_templates.sql`, và xác nhận khớp 100% với hợp đồng `/readyz` và `flat-migrations`.

## Files to Create or Modify
- `packages/db/src/schema/message-template.ts` (create)
- `packages/db/src/schema/index.ts` (modify)
- `packages/db/src/migrations/0119_message_templates.sql` (create via `drizzle-kit generate`)
- `packages/db/src/migrations/meta/0119_snapshot.json` (create via `drizzle-kit generate`)
- `packages/db/src/migrations/meta/_journal.json` (modify via `drizzle-kit generate`)

## Tasks & Steps

### Task 2.1 — Tạo schema Drizzle `message_template` và `message_template_seed`
- **Goal:** Định nghĩa 2 bảng SQLite với khóa ngoại `organization.id` (`onDelete: "cascade"`), CHECK constraint cho 3 danh mục, và 2 index cần thiết.
- **Target files and symbols:** `packages/db/src/schema/message-template.ts` (`messageTemplateSeed`, `messageTemplate`), `packages/db/src/schema/index.ts`.
- **Steps:**
  1. Tạo `packages/db/src/schema/message-template.ts` theo đúng pattern `course-catalog.ts`:
     - `messageTemplateSeed`: `orgId` PK FK → `organization.id` cascade, `seededAt` timestamp_ms NOT NULL.
     - `messageTemplate`: `id` PK, `orgId` NOT NULL FK → `organization.id` cascade, `category` NOT NULL + `check("message_template_category_chk", sql\`${table.category} IN ('tuition', 'feedback', 'daily_lesson')\`)`, `defaultSlug` nullable, `title` NOT NULL, `description` NOT NULL default `""`, `body` NOT NULL, `sortOrder` integer NOT NULL default `0`, `createdBy` nullable, `createdAt` timestamp_ms NOT NULL, `updatedAt` timestamp_ms NOT NULL.
     - Khai báo `index("message_template_org_category_sort_idx").on(table.orgId, table.category, table.sortOrder, table.id)` và `uniqueIndex("message_template_org_default_slug_uq").on(table.orgId, table.defaultSlug)`.
  2. Thêm `export * from "./message-template";` vào `packages/db/src/schema/index.ts`.
- **Success criteria:** Typecheck `packages/db` sạch lỗi.
- **Verify:** `pnpm --filter @teacher-os/db check-types` exits 0.

### Task 2.2 — Sinh migration `0119` và kiểm tra tính nhất quán với `/readyz`
- **Goal:** Tạo migration `0119_message_templates.sql` + snapshot + journal khớp hoàn toàn schema Drizzle.
- **Target files and symbols:** `packages/db/src/migrations/0119_message_templates.sql`, `packages/db/src/migrations/meta/0119_snapshot.json`, `packages/db/src/migrations/meta/_journal.json`.
- **Steps:**
  1. Chạy `pnpm --filter @teacher-os/db exec drizzle-kit generate --name message_templates`.
  2. Đọc file SQL vừa sinh để xác nhận có đủ `CREATE TABLE message_template_seed`, `CREATE TABLE message_template`, constraint `CHECK`, cả 2 index (`message_template_org_category_sort_idx`, `message_template_org_default_slug_uq`), và không làm thay đổi bảng cũ ngoài ý muốn.
  3. Chạy test `packages/db`, `packages/infra/src/flat-migrations.test.ts` và `apps/server/src/readiness.test.ts`.
- **Success criteria:** Migration hợp lệ, `/readyz` trả về `200 {"ok":true}`, và `flat-migrations.test.ts` pass 100%.
- **Verify:** `pnpm --filter @teacher-os/db test && pnpm --filter @teacher-os/infra test src/flat-migrations.test.ts && pnpm --filter server test src/readiness.test.ts` exits 0.

## Verification
- `pnpm --filter @teacher-os/db check-types && pnpm --filter @teacher-os/db test` exits 0.
- `pnpm --filter @teacher-os/infra test src/flat-migrations.test.ts` exits 0.
- `pnpm --filter server test src/readiness.test.ts` exits 0.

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
