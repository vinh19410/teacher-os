---
phase: 2
title: "Phase 2: MCP Update Error Copy & SQLite Query Pagination"
status: todo
priority: P1
effort: "1.5h"
dependencies: [1]
---

# Phase 2: MCP Update Error Copy & SQLite Query Pagination

## Goal

Separate `update_assignment_prompt` missing-media rejection copy from `create_assignment_prompt` draft-downgrade copy, and push `query` filtering plus `LIMIT`/`OFFSET` pagination down to SQLite for both `listAssignmentPrompts` and `listAssignmentTests`.

## Files to Create / Modify

- Modify: `apps/server/src/routes/mcp.test.ts`
- Create: `apps/server/src/lib/assignments/assignment-service.test.ts`
- Modify: `apps/server/src/lib/mcp/server.ts`
- Modify: `apps/server/src/lib/assignments/assignment-service.ts`

## Requirements

- [x] `missingMediaForReady(input, mode: "create" | "update")` keeps create copy intact and returns non-draft-saving rejection copy on `"update"`.
- [x] `listAssignmentPrompts` and `listAssignmentTests` push `query` filtering and `LIMIT`/`OFFSET` into SQLite via a single `db.batch([countQuery, pageQuery])` sharing one `whereClause`.
- [x] `buildLikePatterns` escapes `\`, `%`, `_` and mitigates SQLite ASCII-only `lower()` via deduplicated case variants (lowercase, original, uppercase, title-case) joined by `OR` with `ESCAPE '\\'`.
- [x] `clampPagination` clamps `limit >= 1` (preserving callers passing `limit: 100` like `study-pack-clone.test.ts`) and `offset >= 0`; `offset >= total` still reports true `total`; `assignmentTest` nullable columns (`collection`, `testGroup`) use `coalesce(..., '')`; library/demo exclusions apply to both `total` and `items`.

## Tasks & Steps

### Task 2.1 — Add failing tests for `update_assignment_prompt` error copy and SQLite search/pagination (Red)
- Goal: establish failing test expectations for update missing-media wording and SQLite search/pagination edge cases.
- Target files and symbols:
  - `apps/server/src/routes/mcp.test.ts`
  - `apps/server/src/lib/assignments/assignment-service.test.ts`
- Steps:
  1. In `apps/server/src/routes/mcp.test.ts`, assert `update_assignment_prompt` rejecting `status: "ready"` for both Listening (missing audio) and Diagram/Map (missing image/pins) returns `isError: true`, includes `"audio"` / `"Diagram/Map"` + `editUrl`, does NOT contain `"đã lưu ở trạng thái nháp"`, and keeps prompt status `"draft"`, while `create_assignment_prompt` still contains `"đã lưu ở trạng thái nháp"`.
  2. Create `apps/server/src/lib/assignments/assignment-service.test.ts` testing `listAssignmentPrompts` and `listAssignmentTests` for: matching across all 3 searchable fields (including `NULL` `collection`/`testGroup`), literal `%`, `_`, `\` wildcards, accented Vietnamese case variants both directions (`"Đề"` and `"đề"` matching `"Đề Reading 1"` and `"Làm đề đọc"`), pagination (`limit`, `offset`, `offset >= total` returning true `total`), clamped `limit: 0` / `limit: -1` / `offset: -5`, and excluding `libraryRef` + `demo-prompt:` / `demo-test:` rows from both `total` and `items`.
- Success criteria: test command fails on the missing-media update wording and any unimplemented edge cases before production edits.
- Verify: `pnpm --filter server test src/routes/mcp.test.ts src/lib/assignments/assignment-service.test.ts` exits non-zero with assertion failure on the new tests.

### Task 2.2 — Implement mode-aware `missingMediaForReady` and SQLite query pushdown (Green)
- Goal: pass all assignment-service and MCP server tests without changing public contracts or schema.
- Target files and symbols:
  - `apps/server/src/lib/mcp/server.ts` (`missingMediaForReady`, `create_assignment_prompt`, `update_assignment_prompt`)
  - `apps/server/src/lib/assignments/assignment-service.ts` (`buildLikePatterns`, `clampPagination`, `listAssignmentPrompts`, `listAssignmentTests`)
- Steps:
  1. In `apps/server/src/lib/mcp/server.ts`, add `mode: "create" | "update"` parameter to `missingMediaForReady`, return create-specific copy for `"create"` and rejection-specific copy (without `"đã lưu ở trạng thái nháp"`) for `"update"`, and update call sites in `create_assignment_prompt` (`"create"`) and `update_assignment_prompt` (`"update"`).
  2. In `apps/server/src/lib/assignments/assignment-service.ts`, import `count` and `type SQL` from `"drizzle-orm"`, add `buildLikePatterns` (deduped Unicode lower/upper/original/title-case/sentence-case variants for non-ASCII, escaped for `\`, `%`, `_`) and `clampPagination` (`limit >= 1`, `offset >= 0`) helpers.
  3. Refactor `listAssignmentPrompts` to build one `whereClause` (`orgId`, `isNull(libraryRef)`, `notLike(id, "demo-prompt:%")`, optional `skill`/`part`/`status`, and `buildLikePatterns` over `title`/`source`/`type` with `ESCAPE '\\'`), run `db.batch([countQuery, pageQuery.limit(limit).offset(offset)])`, and compute `hasMore`/`nextOffset` from clamped `offset`.
  4. Refactor `listAssignmentTests` identically (`title`, `coalesce(collection, '')`, `coalesce(testGroup, '')`), then query `assignmentTestPart` only for `sliced.map((r) => r.id)` when non-empty.
- Success criteria: all MCP, assignment-service, and study-pack-clone tests pass.
- Verify: `pnpm --filter server test src/routes/mcp.test.ts src/lib/assignments/assignment-service.test.ts src/lib/study-pack-clone.test.ts` exits 0 and passes every test.

## Verification

- `pnpm --filter server test src/routes/mcp.test.ts src/lib/assignments/assignment-service.test.ts src/lib/study-pack-clone.test.ts`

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
