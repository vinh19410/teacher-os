---
title: "Phase 3: Docs, Changelog & Full Verification"
status: todo
---

# Phase 3: Docs, Changelog & Full Verification

## Goal

Update `docs/production-release-runbook.md` and `CHANGELOG.md` to match the repaired SePay VA matching behavior, then run full lint, typecheck, test, and build gates (without touching `package.json` version or running full local E2E).

## Target Files & Symbols

- `docs/production-release-runbook.md` (SePay go-live section, lines ~862 and ~879)
- `CHANGELOG.md` (`## 2026-11-29` → `### Fixed`)

## Tasks & Steps

### Task 3.1 — Update SePay runbook and CHANGELOG
- **Goal**: Document missing-TKP own-invoice fallback, `my.sepay.vn` webhook filter caveat, glued `SEVQRTKPMMYMSMY...` / `TKPMMYTOS...` extraction, and past-account active-link isolation.
- **Target files**:
  - `docs/production-release-runbook.md`
  - `CHANGELOG.md`
- **Steps**:
  1. Update `docs/production-release-runbook.md` around lines 862 and 879 under `## SePay go-live (my.sepay.vn Webhooks + API v2) — issue #320`.
  2. Add a concise Vietnamese `### Fixed` bullet under `## 2026-11-29` in `CHANGELOG.md` citing `(#1067)`. Do NOT modify `package.json`.
- **Success criteria**: Both files reflect the shipped behavior accurately and pass `pnpm check`.
- **Verify**: `no verification needed` (covered by Task 3.2 full gate run).

### Task 3.2 — Run full local quality gates
- **Goal**: Verify formatting/lint, TypeScript types across all 14 packages, unit/integration suites, script tests, and Turbo build pass cleanly.
- **Target files**: Whole workspace (read-only verification, plus `pnpm check:fix` only if formatting differs on touched files).
- **Steps**:
  1. Run `pnpm check`.
  2. Run `pnpm check-types`.
  3. Run `pnpm --filter @teacher-os/api test && pnpm --filter server test`.
  4. Run `pnpm test:ci-workflow && pnpm test:topology-drift && pnpm test:discord-changelog`.
  5. Run `pnpm exec turbo run build --concurrency=2`.
- **Success criteria**: Every command above exits 0 with 0 errors.
- **Verify**: All 5 command chains exit 0 (`pnpm check`, `pnpm check-types`, `@teacher-os/api` + `server` tests, script tests, `turbo run build`).

## Todo

- [x] Task 3.1: Update `docs/production-release-runbook.md` and `CHANGELOG.md`
- [x] Task 3.2: Pass all local lint, typecheck, test, and build gates

## Success Criteria

- All local quality gates pass cleanly and `git diff package.json` is empty.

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
