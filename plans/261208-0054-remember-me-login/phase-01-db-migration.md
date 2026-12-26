---
phase: 1
title: "Phase 1: DB Schema & Migration 0127_session_remember_me"
status: completed
priority: P1
dependencies: []
---

# Phase 1: DB Schema & Migration `0127_session_remember_me`

## Goal

Add the `remember_me` boolean column (`DEFAULT false NOT NULL`) to `session` in `@teacher-os/db`, generate migration `0127_session_remember_me.sql` with a valid journal timestamp (`when > 1796660935839`), and verify backward compatibility + `/readyz` column count.

## Files to Create / Modify

- Modify: `packages/db/src/schema/auth.ts`
- Create: `packages/db/src/migrations/0127_session_remember_me.sql`
- Modify: `packages/db/src/migrations/meta/_journal.json`
- Create: `packages/db/src/migrations/meta/0127_snapshot.json`
- Create: `apps/server/src/session-remember-me-migration.test.ts`

## Tasks & Steps

### Task 1.1 — Add `rememberMe` column to `session` schema and generate migration `0127_session_remember_me.sql`
- **Goal:** Persist per-session `remember_me` state in D1/SQLite defaulting to `false` (`0`) for existing and non-remembered sessions.
- **Target files and symbols:** `packages/db/src/schema/auth.ts` (`session` table), `packages/db/src/migrations/0127_session_remember_me.sql`, `packages/db/src/migrations/meta/_journal.json`.
- **Steps:**
  1. In `packages/db/src/schema/auth.ts`, inside `session = sqliteTable("session", { ... })`, add right before `userId`:
     ```ts
     rememberMe: integer("remember_me", { mode: "boolean" })
     	.default(false)
     	.notNull(),
     ```
  2. Run `pnpm --filter @teacher-os/db run db:generate -- --name session_remember_me`.
  3. Inspect `packages/db/src/migrations/0127_session_remember_me.sql` and verify it contains only:
     ```sql
     ALTER TABLE `session` ADD `remember_me` integer DEFAULT false NOT NULL;
     ```
  4. Inspect the new entry in `packages/db/src/migrations/meta/_journal.json` and confirm `"tag": "0127_session_remember_me"` and `"when" > 1796660935839`. If `"when" <= 1796660935839`, update it to `1796670000000` (or `Date.now()`).
- **Success criteria:** `0127_session_remember_me.sql` is a single additive `ALTER TABLE` statement and `_journal.json` has `idx: 127` with `when > 1796660935839`.
- **Verify:** `cat packages/db/src/migrations/0127_session_remember_me.sql` outputs `ALTER TABLE \`session\` ADD \`remember_me\` integer DEFAULT false NOT NULL;` and `node -e "const j=require('./packages/db/src/migrations/meta/_journal.json'); const last=j.entries.at(-1); console.log(last); if (last.tag !== '0127_session_remember_me' || last.when <= 1796660935839) process.exit(1);"` exits 0.

### Task 1.2 — Write and run migration + readiness verification test
- **Goal:** Prove existing `session` rows backfill to `remember_me = 0`, new rows can store `remember_me = 1`, and `readiness.test.ts` accepts the new schema column count.
- **Target files and symbols:** `apps/server/src/session-remember-me-migration.test.ts`, `apps/server/src/readiness.test.ts`.
- **Steps:**
  1. Create `apps/server/src/session-remember-me-migration.test.ts` following `apps/server/src/quiz-attempt-grade-scale-migration.test.ts` pattern: apply all `.sql` files with `fileName < "0127_"`, insert a `user` row and legacy `session` row (without `remember_me`), apply `0127_session_remember_me.sql`, assert legacy row has `Number(row.remember_me) === 0`, insert a new `session` row with `remember_me = 1`, and assert `Number(row.remember_me) === 1`.
  2. Run vitest on both `session-remember-me-migration.test.ts` and `readiness.test.ts`.
- **Success criteria:** Both migration backfill and readiness schema-object/column probe pass.
- **Verify:** `pnpm --filter server exec vitest run src/session-remember-me-migration.test.ts src/readiness.test.ts` exits 0.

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
