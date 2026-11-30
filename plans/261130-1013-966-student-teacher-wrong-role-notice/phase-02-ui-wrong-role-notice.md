---
phase: 2
title: "Phase 2: UI WrongRoleNotice Component"
status: completed
priority: P1
effort: "25m"
dependencies: [1]
---

# Phase 2: UI WrongRoleNotice Component

## Goal
Update `<WrongRoleNotice />` in `packages/ui` to display area-specific permission messages (and legacy `"1"` fallback) with `DESIGN.md` warning tokens (`border-warn/60 bg-warn-soft text-foreground` + `ShieldAlert` icon) while remaining SSR-safe and independent of `@teacher-os/auth`.

## Files to Create / Modify
- Modify: `packages/ui/src/components/wrong-role-notice.tsx` (`WrongRoleNotice`)
- Modify: `packages/ui/src/components/wrong-role-notice.test.tsx`

## Tasks & Steps

### Task 2.1 — Red-phase TDD tests for `<WrongRoleNotice />`
- Goal: Write failing tests covering unrecognized flags, legacy `"1"`, and `"teacher" | "student" | "admin"` messages.
- Target files and symbols:
  - `packages/ui/src/components/wrong-role-notice.test.tsx`
- Steps:
  1. Keep tests for absent flag and `"1"` legacy message (`"Đã chuyển về đúng cổng"`), plus dismiss button `"Đã hiểu"`.
  2. Add tests verifying:
     - `"unknown"` in `sessionStorage` stays hidden (does not render `[data-testid="wrong-role-notice"]`).
     - `"teacher"` renders `"Tài khoản của bạn không có quyền truy cập khu vực giáo viên. Đã chuyển về đúng cổng."` and clears `sessionStorage`.
     - `"student"` renders `"Tài khoản của bạn không có quyền truy cập khu vực học viên. Đã chuyển về đúng cổng."` and clears `sessionStorage`.
     - `"admin"` renders `"Tài khoản của bạn không có quyền truy cập khu vực quản trị. Đã chuyển về đúng cổng."` and clears `sessionStorage`.
- Success criteria: New area-specific tests fail on the existing component implementation.
- Verify: `pnpm --filter @teacher-os/ui test -- src/components/wrong-role-notice.test.tsx` exits non-zero because `"teacher"` is ignored by the current `"1"`-only check.

### Task 2.2 — Update `<WrongRoleNotice />` copy, allowlist, and `DESIGN.md` styling
- Goal: Render clear warning banner for valid area flags without importing `@teacher-os/auth` and without touching `sessionStorage` outside `useEffect`.
- Target files and symbols:
  - `packages/ui/src/components/wrong-role-notice.tsx` (`WrongRoleNotice`)
- Steps:
  1. Import `ShieldAlert` from `"lucide-react"`. Do NOT import `@teacher-os/auth`.
  2. Define local allowlist `WrongRoleNoticeArea = "teacher" | "student" | "admin" | "1"` and `WRONG_ROLE_NOTICE_MESSAGES` map with exact Vietnamese copy for all 4 keys.
  3. Inside `useEffect`, read `sessionStorage.getItem(storageKey)`, validate against the allowlist, remove the key, and `setArea(parsed)`.
  4. Render `<div role="status" data-testid="wrong-role-notice" className={cn("mb-4 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-warn/60 bg-warn-soft px-4 py-3 text-foreground text-sm", className)}>` with `<ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn" />`, `<p className="min-w-0">{WRONG_ROLE_NOTICE_MESSAGES[area]}</p>`, and `"Đã hiểu"` button styled with `hover:bg-foreground/10 focus-visible:shadow-[var(--focus-ring)]`.
- Success criteria: All tests in `wrong-role-notice.test.tsx` and full `@teacher-os/ui` suite pass.
- Verify: `pnpm --filter @teacher-os/ui test -- src/components/wrong-role-notice.test.tsx` exits 0.

## Todo
- [x] Add failing TDD tests in `packages/ui/src/components/wrong-role-notice.test.tsx`
- [x] Update `packages/ui/src/components/wrong-role-notice.tsx` with area copy, icon, and `DESIGN.md` warning tokens
- [x] Verify `pnpm --filter @teacher-os/ui test -- src/components/wrong-role-notice.test.tsx` passes

## Success Criteria
`pnpm --filter @teacher-os/ui test -- src/components/wrong-role-notice.test.tsx` exits 0 with all 6+ test cases passing.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.
