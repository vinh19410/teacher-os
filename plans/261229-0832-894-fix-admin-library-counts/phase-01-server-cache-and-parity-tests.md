# Phase 1: Server Cache-Control & End-to-End Parity Tests

## Goal
Ensure the unpaginated `GET /api/admin/library/tests` response sends `Cache-Control: no-store` (matching paginated mode and `/tests/facets`), and lock down end-to-end count parity across the 498-test Listening import, Admin Library API, and Student Practice Catalog API.

## Files to Create or Modify
- `apps/server/src/routes/admin-library.test.ts` (test unpaginated `GET /api/admin/library/tests` header)
- `apps/server/src/listening-library-import.test.ts` (`beforeAll` `buildApp` config + new parity test case)
- `apps/server/src/routes/admin-library.ts` (unpaginated branch in `GET /tests`)

## Tasks & Steps

### Task 1.1 — Add Red tests for unpaginated `no-store` and Admin↔Student parity
- **Goal:** Add failing test coverage for unpaginated `Cache-Control: no-store` and end-to-end 498-test parity assertions before editing production code.
- **Target files and symbols:**
  - `apps/server/src/routes/admin-library.test.ts` (inside unpaginated list test at line 313 and filtered call at line 336, plus `unpaginatedRes` at lines 3519–3530)
  - `apps/server/src/listening-library-import.test.ts` (`beforeAll` `buildApp(...)` and new self-contained `test(...)` block after the existing 498-file import test)
- **Steps:**
  1. In `apps/server/src/routes/admin-library.test.ts`, right after `expect(res.status).toBe(200);` (line 313) on the unpaginated `GET /api/admin/library/tests` call, add:
     `expect(res.headers.get("cache-control")).toBe("no-store");`
     Also add the same assertion after `expect(filtered.status).toBe(200);` (around line 340) and on `unpaginatedRes` (around line 3530).
  2. In `apps/server/src/listening-library-import.test.ts`:
     - In `buildApp({...})` inside `beforeAll`, add `adminEmails: ["admin@test.local"]` and `adminOrigins: ["http://localhost:8004"]`.
     - In `getSessionUser`, add branch for `headers.get("x-test-user") === "admin"` returning `{ userId: "u-admin", userName: "Admin", email: "admin@test.local", emailVerified: true, role: "admin" }`.
     - Add a separate self-contained `test("admin library counts match imported listening tests and diverge cleanly from org-authored shared tests", async () => { ... })` immediately after the existing import test:
       a. Call `await upsertListeningLibraryToDb(createLibsqlRunner(client), dataset.items);` at the start so this test can run standalone (`-t ...`) without relying on test #2.
       b. Request `GET /api/admin/library/tests?page=1&pageSize=20` with `{ "x-test-user": "admin" }`: expect status `200`, `cache-control === "no-store"`, `total === 498`, `counts` equal to `{ skill: { reading: 0, listening: 498 }, status: { draft: 1, ready: 497 } }`.
       c. Request `GET /api/admin/library/tests?page=1&pageSize=20&status=ready` with `{ "x-test-user": "admin" }` and `GET /api/student/practice?skill=listening&page=1` with `{ "x-test-user": "minh", "x-student-org-id": "org-1" }`: expect admin `total === 497`, `counts.skill.listening === 497`, matching student `total === 497`.
       d. Request `GET /api/admin/library/tests?page=1&pageSize=20&status=draft` with `{ "x-test-user": "admin" }`: expect `total === 1`, `counts.skill.listening === 1`.
       e. Request unpaginated `GET /api/admin/library/tests` with `{ "x-test-user": "admin" }`: expect status `200`, `cache-control === "no-store"`, `tests.length === 498`.
       f. Inside `try { ... } finally { ... }`, insert one org-authored shared Listening test into `org-1` with all required `NOT NULL` columns:
          - `assignment_prompt`: `{ id: "org-shared-listen-prompt", orgId: "org-1", skill: "listening", part: "s1", type: "form", task: "", genre: "", title: "Org Listening Prompt", prompt: "Listen and answer", questions: JSON.stringify([{ stem: "Q1", answer: "test", alts: "", opts: null, pin: null }]) }`
          - `assignment_test`: `{ id: "org-shared-listen-test", orgId: "org-1", title: "Org Shared Listening", skill: "listening", status: "ready", libraryRef: null }`
          - `assignment_test_part`: `{ id: "org-shared-listen-part", testId: "org-shared-listen-test", promptId: "org-shared-listen-prompt", part: "s1", position: 0 }`
          Re-query student `GET /api/student/practice?skill=listening&page=1`: expect `total === 498`. Re-query admin `GET /api/admin/library/tests?page=1&pageSize=20&status=ready`: expect `total === 497`; unfiltered admin: expect `total === 498`.
          In `finally`, delete `assignment_test_part`, `assignment_test`, and `assignment_prompt` (in FK-safe order) to keep the shared in-memory DB clean.
- **Success criteria:** Both unpaginated `cache-control` assertions fail in the red run (header is `null` before the server edit), while the paginated parity counts match `498 / 497 / 1` proving SQL counting has no defect.
- **Verify:** `pnpm --filter server exec vitest run src/routes/admin-library.test.ts src/listening-library-import.test.ts` exits non-zero solely due to `cache-control` expected `"no-store"` receiving `null`.

### Task 1.2 — Add `Cache-Control: no-store` to unpaginated `GET /api/admin/library/tests`
- **Goal:** Return `Cache-Control: no-store` on the unpaginated branch of `GET /api/admin/library/tests`.
- **Target files and symbols:** `apps/server/src/routes/admin-library.ts` (handler `router.get("/tests", ...)`, unpaginated `if (rawPage === undefined && rawPageSize === undefined)` block around lines 980–994).
- **Steps:**
  1. Immediately before `return c.json({ tests: mapLibraryTestListItems(rows, partRows) });`, add `c.header("Cache-Control", "no-store");`.
  2. Do not modify any SQL `WHERE` or `GROUP BY` clause.
- **Success criteria:** Both unpaginated and paginated `GET /api/admin/library/tests` responses include `Cache-Control: no-store`.
- **Verify:** `pnpm --filter server exec vitest run src/routes/admin-library.test.ts src/listening-library-import.test.ts` exits 0 with all tests passed.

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
