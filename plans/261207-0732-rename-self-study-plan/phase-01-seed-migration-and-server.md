# Phase 1: Seed JSON, D1 Migration 0124 & Server Notifications

## Files to Modify / Create
- `packages/db/seed-data/study-packs/first-step-gt2.json`
- `packages/db/seed-data/study-packs/foun-gt1-discipline.json`
- `packages/db/src/migrations/0124_rename_study_packs_to_self_study_plan.sql` (new, both `develop` and `main`)
- `packages/db/src/migrations/meta/0124_snapshot.json` (new, both `develop` and `main`)
- `packages/db/src/migrations/meta/_journal.json` (`idx: 124` on `develop`, `idx: 121` on `main`)
- `apps/server/src/self-study-plan-rename-migration.test.ts` (new, both `develop` and `main`)
- `apps/server/src/lib/notifications/templates.ts`
- `apps/server/src/lib/notifications/teacher-submission-notify.ts` (`develop` only — #1193)
- `packages/db/src/seed/promote-study-packs.test.ts`
- `packages/db/src/seed/r2-audio.test.ts`
- `apps/server/src/lib/notifications/daily-deadline-reminder.test.ts`
- `apps/server/src/lib/notifications/notifications.test.ts`
- `apps/server/src/lib/notifications/templates.test.ts`
- `apps/server/src/routes/notification-logs.test.ts`
- `apps/server/src/routes/teacher-notifications.test.ts` (`develop` only — #1193)

## Validation
- `pnpm --filter @teacher-os/db exec drizzle-kit check`
- `pnpm --filter @teacher-os/db test`
- `pnpm --filter @teacher-os/infra test`
- `pnpm --filter server test`
