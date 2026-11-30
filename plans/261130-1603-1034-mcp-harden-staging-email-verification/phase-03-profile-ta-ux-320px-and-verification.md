---
phase: 3
title: "Phase 3: Profile TA 403 UX, 320px Overflow & Verification"
status: todo
priority: P1
effort: "1.5h"
dependencies: [2]
---

# Phase 3: Profile TA 403 UX, 320px Overflow & Verification

## Goal

Render a clear neutral permission notice without flashing the create form or count badge when a TA receives `403` on `/teacher/profile`, prevent horizontal overflow at `320px` for 80-character spaceless device names (including confirm-revoke buttons), and verify across unit tests, static gates, real Chromium viewports, and `design:compare`.

## Files to Create / Modify

- Modify: `apps/web/src/components/profile/mcp-token-card.test.tsx`
- Modify: `apps/web/src/components/profile/mcp-token-card.tsx`
- Modify: `CHANGELOG.md`
- Create: `plans/reports/1034-mcp-profile-*.png` (visual POT screenshots)

## Requirements

- [x] `McpTokenCard` checks `isForbidden` (`error instanceof McpTokenRequestError && error.status === 403`) BEFORE `data`-backed rendering so stale cache never leaks on mid-session role change.
- [x] `isLoading` and `isForbidden` hide the `{activeCount}/{maxActive} mã` badge, `<form>`, `"Mã đang lưu"` heading, and `"Thử lại"` button; non-403 errors preserve the existing error copy + `"Thử lại"` button.
- [x] `handleCreate` and `handleRevoke` both handle `403` with a permission toast, clear transient state, and invalidate `mcpTokensQueryKey`.
- [x] Every flex ancestor in the token list carries `min-w-0`, the device name carries `min-w-0 max-w-full truncate` + `title={item.name}`, prefix `<code>` carries `shrink-0`, and the confirm-revoke button wrapper carries `flex-wrap`.
- [x] Real Chromium check confirms `document.documentElement.scrollWidth <= window.innerWidth` at `320px` (normal + confirm-revoke), `375px`, `768px`, and `1440px` in light/dark themes, plus TA 403 UI, and `pnpm design:compare --screens t-profile` exits 0.

## Tasks & Steps

### Task 3.1 — Add failing tests for TA 403 UX, loading state, mid-session 403, and 80-char truncation classes (Red)
- Goal: prove current `McpTokenCard` fails on 403 UX, loading form suppression, `handleCreate`/`handleRevoke` 403 handling, and `max-w-full` truncation class.
- Target files and symbols: `apps/web/src/components/profile/mcp-token-card.test.tsx`.
- Steps:
  1. Add tests for: `403` on initial fetch rendering `[data-testid="mcp-token-forbidden-notice"]` without badge/form/list/retry; non-403 `500` error keeping `"Không tải được danh sách mã kết nối."` and `"Thử lại"` without badge; pending `isLoading` hiding form and badge.
  2. Add tests for `403` during `handleCreate` and `handleRevoke` transitioning cleanly to `mcp-token-forbidden-notice` after query invalidation.
  3. Add test for 80-char spaceless token name verifying `max-w-full`, `truncate`, `min-w-0`, and `title`.
- Success criteria: new tests fail before editing `mcp-token-card.tsx`.
- Verify: `pnpm --filter web test src/components/profile/mcp-token-card.test.tsx` exits non-zero with assertion failure on the new tests.

### Task 3.2 — Implement TA 403 UX & 320px overflow fixes in `McpTokenCard` (Green)
- Goal: pass all web tests while matching `DESIGN.md` neutral surface tokens.
- Target files and symbols: `apps/web/src/components/profile/mcp-token-card.tsx` (`McpTokenCard`).
- Steps:
  1. Compute `const isForbidden = error instanceof McpTokenRequestError && error.status === 403;`.
  2. Handle `403` in both `handleCreate` and `handleRevoke` catch blocks (toast permission error, clear transient secret/confirm state, invalidate `mcpTokensQueryKey`).
  3. Gate the header `{activeCount}/{maxActive} mã` badge on `!isForbidden && !isLoading && !error && data !== undefined`.
  4. Render body states in strict order: `isForbidden` (neutral `[data-testid="mcp-token-forbidden-notice"]`) -> `isLoading` -> `error` (non-403 retry UI) -> loaded `<form>`, `{createdSecret}`, and token list.
  5. Add `min-w-0` on list container, `<ul>`, `<li>`, item row, and title+prefix flex row; add `min-w-0 max-w-full truncate` + `title={item.name}` on the name `<span>`; add `shrink-0` on prefix `<code>`; add `flex-wrap` on the confirm-revoke button container.
- Success criteria: all web tests pass.
- Verify: `pnpm --filter web test src/components/profile/mcp-token-card.test.tsx src/lib/repos/mcp-tokens.test.ts src/routes/_auth/profile.test.tsx` exits 0.

### Task 3.3 — Run full static/unit gates, real Chromium 320px/TA verification, and `design:compare`
- Goal: verify zero regressions across server/web, clean lint/types/topology checks, zero horizontal overflow in Chromium at 320px/375px/768px/1440px, and passing `design:compare`.
- Target files and symbols: whole workspace + `plans/reports/1034-mcp-profile-*.png` + `CHANGELOG.md`.
- Steps:
  1. Run `pnpm --filter server test`, `pnpm --filter web test`, `pnpm check`, `pnpm check-types`, `pnpm test:ci-workflow && pnpm test:topology-drift`.
  2. Run a temporary Playwright verification script (in scratch directory, not committed) booting `boot:api` on `8100` and `web` on `8101`, verifying 80-char spaceless token at `320x812` (normal + confirm-revoke) and `1440x900`/`768x1024`/`375x812` (light/dark) with `scrollWidth <= innerWidth`, plus TA `403` UI, capturing PNGs under `plans/reports/1034-mcp-profile-*.png`, and terminating all child processes cleanly.
  3. Run `pnpm design:compare --screens t-profile` and confirm exit 0.
- Success criteria: every check exits 0, all PNGs are non-blank and show clean layout without overflow, and zero orphan processes remain.
- Verify: `pnpm --filter server test && pnpm --filter web test && pnpm exec biome check . && pnpm check-types && pnpm test:topology-drift && pnpm design:compare --screens t-profile` exits 0.

## Verification

- `pnpm --filter server test`
- `pnpm --filter web test`
- `pnpm exec biome check .`
- `pnpm check-types`
- `pnpm test:ci-workflow && pnpm test:topology-drift`
- `pnpm design:compare --screens t-profile`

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
