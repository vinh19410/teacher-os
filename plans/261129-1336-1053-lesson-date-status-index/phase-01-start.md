---
phase: 1
title: "Phase 1: TDD Tests (RED)"
status: completed
priority: P1
effort: "45m"
dependencies: []
---

# Phase 1: TDD Tests (RED)

## Goal
Create and extend automated tests that fail against the current codebase because `lesson_date_status_idx` and migration `0103` do not exist yet, proving both the failure baseline (`SCAN lesson`) and the readiness/migration invariants.

## Files to Create / Modify
- Create: `packages/db/src/schema/lesson.test.ts`
- Modify: `apps/server/src/readiness.test.ts`
- Modify: `apps/server/src/lib/notifications/session-link-reminder.test.ts`

## Tasks & Steps

### Task 1.1 — Create `packages/db/src/schema/lesson.test.ts`
- **Goal:** Rehearse additive migration `0103` on pre-populated rows (dated `upcoming`, dated `completed`, and legacy `date IS NULL`), verify index column order `(date, status)` and non-uniqueness, and prove `EXPLAIN QUERY PLAN` uses `lesson_date_status_idx` without `SCAN lesson`.
- **Target files and symbols:** `packages/db/src/schema/lesson.test.ts` (new file; imports `createClient`, `drizzle`, `migrate`, and `../schema/index`).
- **Steps:**
  - [x] Create `packages/db/src/schema/lesson.test.ts` modeled after `packages/db/src/schema/enrollment.test.ts`:
    1. Filter prior migrations strictly with `files.filter((f) => f < "0103_")` (never `!f.startsWith("0103_")`), and find `file0103 = files.find((f) => f.startsWith("0103_"))`.
    2. Assert `file0103` exists, its statements split on `--> statement-breakpoint` have length `1`, equal ``CREATE INDEX `lesson_date_status_idx` ON `lesson` (`date`,`status`);`` (trimmed), and contain no `CREATE TABLE`, `DROP`, or `ALTER TABLE`.
    3. Apply `pre0103` migrations on `createClient({ url: ":memory:" })`, seed `organization`, `class`, `student`, `enrollment`, and 3 `lesson` rows (dated `upcoming`, dated `completed`, legacy `date = NULL` `upcoming`), then apply `file0103`.
    4. Assert all 3 rows survive unchanged, `sqlite_master` contains `lesson_date_status_idx` on `lesson`, `PRAGMA index_info('lesson_date_status_idx')` ordered by `seqno` returns `["date", "status"]`, `PRAGMA index_list('lesson')` reports `unique === 0`, and inserting a second `lesson` row with the same `(date, status)` succeeds. Always call `client.close()` in `finally`.
    5. In a second test, migrate a fresh `:memory:` DB with `migrate(db, { migrationsFolder: MIGRATIONS_DIR })` without calling `ANALYZE`, run `EXPLAIN QUERY PLAN SELECT id FROM lesson WHERE date IN (?, ?) AND status = ?` with `["2026-11-28", "2026-11-29", "upcoming"]`, and assert `SEARCH lesson USING INDEX lesson_date_status_idx` is present and `\bSCAN lesson\b` is absent.
- **Success criteria:** `packages/db/src/schema/lesson.test.ts` compiles cleanly and fails in Vitest strictly because migration `0103_` does not exist yet and `EXPLAIN QUERY PLAN` returns `SCAN lesson`.
- **Verify:** `pnpm --filter @teacher-os/db test src/schema/lesson.test.ts` exits non-zero with assertion failure (missing `0103_` / `SCAN lesson`; passing test is a failure).

### Task 1.2 — Add `lesson_date_status_idx` checks to `apps/server/src/readiness.test.ts`
- **Goal:** Verify `/readyz` includes `lesson_date_status_idx` in `REQUIRED_OBJECTS` and returns `503 {"ok":false}` when the index is missing.
- **Target files and symbols:** `apps/server/src/readiness.test.ts` (`describe("/readyz", ...)`).
- **Steps:**
  - [x] In `test("probe query stays within Cloudflare D1's 100 bound-parameter limit", ...)` in `apps/server/src/readiness.test.ts`, add `expect(names).toContain("lesson_date_status_idx");`.
  - [x] Add a new test after the `0006` dropped-index test: `test("session link reminder index absent (lesson_date_status_idx dropped) is not ready", ...)` that migrates the test DB, executes `await t.db.run(sql\`DROP INDEX lesson_date_status_idx\`)`, calls `callReadyz(t.app)`, and asserts status `503` and body `'{"ok":false}'`.
- **Success criteria:** Both new assertions fail against current code because `lesson_date_status_idx` is not yet in `schema/lesson.ts` or migrations.
- **Verify:** `pnpm --filter server test src/readiness.test.ts` exits non-zero with assertion/SQLite error (`expected [...] to contain 'lesson_date_status_idx'` / `no such index: lesson_date_status_idx`; passing test is a failure).

### Task 1.3 — Add query-plan test to `apps/server/src/lib/notifications/session-link-reminder.test.ts`
<!-- Updated: Red Team - cast loggedDb as unknown as Db, seed organization + required time/zoom, explicit quoted-FROM predicate, no non-null assertion -->
- **Goal:** Prove with the exact SQL and bound args emitted by `runSessionLinkReminderCron` that SQLite searches `lesson` via `lesson_date_status_idx` instead of scanning `lesson`.
- **Target files and symbols:** `apps/server/src/lib/notifications/session-link-reminder.test.ts` (`describe("runSessionLinkReminderCron", ...)`).
- **Steps:**
  - [x] Import `type InValue` from `@libsql/client` at the top of `apps/server/src/lib/notifications/session-link-reminder.test.ts`.
  - [x] Add `test("uses lesson_date_status_idx index for the cron candidate query instead of scanning lesson", ...)` inside `describe("runSessionLinkReminderCron", ...)`:
    1. Seed `await seedOrgWithOwner("org-1", "Org 1", "t@org1.vn")`, 1 active Online class, 1 active student, 1 active enrollment, and 2 lessons with `time: "19:00"` and `zoom: "https://zoom.us/j/123"` (one `date: "2026-11-28"`, `status: "upcoming"`; one `date: "2026-11-20"`, `status: "completed"`). Do NOT run `ANALYZE`.
    2. Create a Drizzle instance `loggedDb` using `drizzle(client, { schema, logger: { logQuery(query, params) { if (/^\s*select\b/i.test(query) && /\bfrom\s+["'`]?lesson["'`]?\b/i.test(query)) { captured.push({ query, params }); } } } })`.
    3. Call `await runSessionLinkReminderCron({ db: loggedDb as unknown as Db, mailer: fakeMailer(), now: () => vnDate("2026-11-28T17:00:00"), retryDelaysMs: [0, 0], sendIntervalMs: 0 });`.
    4. Assert `expect(captured).toHaveLength(1)` so the test cannot pass vacuously, then destructure `const [capturedQuery] = captured; expect(capturedQuery).toBeDefined(); if (!capturedQuery) throw new Error("expected captured query");`.
    5. Run `await client.execute({ sql: \`EXPLAIN QUERY PLAN \${capturedQuery.query}\`, args: capturedQuery.params as InValue[] })`, extract `detail` strings, and assert `details.some((d) => d.includes("SEARCH lesson USING INDEX lesson_date_status_idx"))` is `true` and `details.some((d) => /\bSCAN lesson\b/.test(d))` is `false`.
- **Success criteria:** The new test compiles under `tsc -b`, conforms to Biome (`noNonNullAssertion`), captures the real cron query (`captured.length === 1`), and fails in Phase 1 strictly because current query plan is `SCAN lesson`.
- **Verify:** `pnpm --filter server test src/lib/notifications/session-link-reminder.test.ts` exits non-zero with assertion failure (`SCAN lesson` / missing `SEARCH lesson USING INDEX lesson_date_status_idx`; passing test is a failure).

## Verification
- [x] `pnpm --filter @teacher-os/db test src/schema/lesson.test.ts` exits non-zero (RED).
- [x] `pnpm --filter server test src/readiness.test.ts src/lib/notifications/session-link-reminder.test.ts` exits non-zero (RED).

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
