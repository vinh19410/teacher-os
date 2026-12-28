---
title: "Fix multi-part practice option banks (#1350)"
description: "Serve per-part option banks in multi-part practice take, student review, and teacher grading while preserving snapshot immutability and legacy attempt compatibility."
status: completed
priority: P1
effort: "2h"
tags: [bugfix, practice, option-bank, issue-1350]
created: 2026-12-28
---

# Fix multi-part practice option banks (#1350)

## Overview

Multi-part practice tests (Reading/Listening) currently drop `groups` when `parts.length > 1 && !hasClassify`, leaving students with only `parts[0].prompt.optionBank` on take and review screens. This TDD handover plan fixes the shared `quiz-review.ts` domain helpers, all three server read paths (`student-practice.ts`, `student.ts`, `grading.ts`), and the client review safeguard (`$attemptId.detail.tsx`) under `--advice` supervision.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Multi-part practice tests display each part's exact option bank on take, student review, and teacher grading | P1 |
| 2 | Frozen `optionBankSnapshot` remains immutable after live edits or part additions | P1 |
| 3 | Legacy attempts (`optionBankSnapshot === null`, drifted tests, deleted tests) still open cleanly | P1 |

## Locked Scope & Non-Goals (`--advice`)

- **In scope:** `apps/server/src/lib/quiz-review.ts`, `apps/server/src/routes/student-practice.ts`, `apps/server/src/routes/student.ts`, `apps/server/src/routes/grading.ts`, `packages/api/src/contracts.ts` (comment), `apps/student/src/lib/attempt-detail-groups.ts`, `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`, and targeted unit/integration tests.
- **Explicit non-goals:** Do NOT modify `QuizPaper.showPartBank` (RT2 invariant), `deduplicateGroupIntroPreamble`, `row.prompt.intro` injection, multi-part `passage`/`audioUrl`, or full local E2E.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Core quiz-review domain fixes (TDD)](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Server routes and client safeguard](./phase-02-server-routes-and-client-safeguard.md) | Pending |
| 3 | [Phase 3: Integration tests and local verification gates](./phase-03-tests-and-verification.md) | Pending |

## Success Criteria

- [ ] Multi-part practice tests show the exact option bank of each part on both take and review screens.
- [ ] Old/legacy attempts (`optionBankSnapshot === null`, edited live tests, deleted tests) open cleanly.
- [ ] `pnpm --filter server test`, `pnpm --filter student test`, `pnpm --filter @teacher-os/ui test src/components/quiz/quiz-paper.test.tsx`, `pnpm --filter @teacher-os/api test`, `pnpm exec biome check .`, and `VITE_SERVER_URL=http://localhost:8000 pnpm check-types` all pass.

<!-- slug: 1350-multipart-practice-option-banks -->
