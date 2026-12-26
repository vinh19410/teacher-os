---
title: "966-student-teacher-wrong-role-notice"
description: "Explain denied teacher/portal area on cross-role redirect and close silent redirect gaps (#966)"
status: completed
priority: P1
effort: "3h"
tags: [bugfix, auth, ui, lms, student, e2e]
created: 2026-11-30
issue: 966
---

# 966-student-teacher-wrong-role-notice

## Overview

Fix GitHub issue #966 (*"Học viên mở `/teacher` bị chuyển thầm sang `/student`, không có thông báo"*). PR #1069 (#891) introduced `WrongRoleNotice` via `sessionStorage`, but left 6 concrete gaps: generic copy without denied-area permission clarity, missing banner on `/student/onboarding`, missing banner on un-shelled `<StudentErrorView />`, silent drop of foreign `returnUrl` on `/login` and `/`, silent fallback in `redirectToLoginForWrongRole`, and zero E2E verification.

## Locked Scope & Non-Goals

- **Outcome:** Any student (onboarded, un-onboarded, unverified/error, or logging in via `/login?returnUrl=%2Fteacher...`) who opens `/teacher` or `/teacher/` is auto-redirected to `/student` (preserving session without `signOut`) and sees a clear warning banner explaining lack of permission to access the teacher area (`khu vực giáo viên`), dismissible via `"Đã hiểu"` and cleared after one display.
- **Explicit Non-Goals:**
  - Do NOT replace auto-redirect with a blocking 403 page at `/teacher` (breaks `account-role-separation.spec.ts` and `lms-unified-domain.spec.ts`).
  - Do NOT add `@teacher-os/auth` as a dependency of `packages/ui`.
  - Do NOT touch `apps/web/src/routes/login.tsx`, `apps/web/src/routes/index.tsx`, `apps/web/src/components/account-blocked-view.tsx`, or `apps/lms/src/lib/navigation.ts`.
  - Do NOT bump `package.json` version on beta PRs.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Area-aware `markWrongRoleNotice(deniedArea?)` & traversal-safe `resolvePostAuthRedirectWithNotice` | P1 |
| 2 | Area-specific permission copy & `DESIGN.md` warning styling in `<WrongRoleNotice />` | P1 |
| 3 | Wire all 3 portal guards, `redirectToLoginForWrongRole`, `/onboarding`, un-shelled `StudentErrorView`, and `apps/lms` auth redirects | P1 |
| 4 | Add targeted E2E coverage, run `pnpm design:compare`, capture 3-viewport Light/Dark POT screenshots, and pass all local gates | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Auth Contract & Redirect Helper](./phase-01-start.md) | Pending |
| 2 | [Phase 2: UI WrongRoleNotice Component](./phase-02-ui-wrong-role-notice.md) | Pending |
| 3 | [Phase 3: Portal Guards, Student Views & LMS Redirects](./phase-03-portal-guards-student-views-lms.md) | Pending |
| 4 | [Phase 4: E2E, Visual POT & Verification Gates](./phase-04-e2e-visual-pot-verification.md) | Pending |

## Success Criteria

- [x] `markWrongRoleNotice(deniedArea?)` stores `"teacher" | "student" | "admin"` (default `"1"`) and `resolvePostAuthRedirectWithNotice` detects clean foreign portal `returnUrl` without flagging traversal/external payloads.
- [x] `<WrongRoleNotice />` displays `"Tài khoản của bạn không có quyền truy cập khu vực giáo viên. Đã chuyển về đúng cổng."` (and equivalent student/admin/legacy copy) using `border-warn/60 bg-warn-soft text-foreground` + `ShieldAlert` (`text-warn`), dismissible once and SSR-safe.
- [x] Student navigating to `/teacher` or `/teacher/` (onboarded, un-onboarded on `/onboarding`, unverified/error on un-shelled `StudentErrorView`, or signing in at `/login?returnUrl=%2Fteacher...`) sees the banner on `/student` without `signOut`.
- [x] `account-role-separation.spec.ts`, `lms-unified-domain.spec.ts`, unit tests (`auth`, `ui`, `lms`, `student`, `admin`, `web`), `pnpm design:compare`, `pnpm exec biome check .`, and `pnpm check-types` all pass.

<!-- slug: 966-student-teacher-wrong-role-notice -->
