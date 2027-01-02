---
phase: 2
title: "Browser Verification & POT Capture"
status: todo
priority: P1
effort: "45m"
dependencies: ["phase-01"]
---

# Phase 2: Browser Verification & POT Capture

## Overview

Verify `ClassCardAssignments` in real Chromium across `320×812`, `375×812`, `768×1024`, `1024×768`, and `1440×900` (light & dark themes), confirm zero regression on `student-class-detail.spec.ts`, run `design:compare` for `s-classes`, and capture/inspect POT screenshots under `plans/reports/1448-*.png`.

## Files to Create / Modify

- Create: `apps/e2e/specs/student-class-card-assignments.spec.ts`
- Create (when `CAPTURE_POT=1`): `plans/reports/1448-class-card-1440-light.png`, `plans/reports/1448-class-card-1440-dark.png`, `plans/reports/1448-class-card-768-light.png`, `plans/reports/1448-class-card-768-dark.png`, `plans/reports/1448-class-card-375-light.png`, `plans/reports/1448-class-card-375-dark.png`, `plans/reports/1448-class-card-320-light.png`

## Tasks & Steps

### Task 2.1 — Add targeted Playwright geometry & POT capture spec
- **Goal:** Create a focused E2E spec verifying assignment row geometry, long-badge wrapping, multi-part test delivery display/link, and dark/light persistence on `/student/classes`.
- **Target files and symbols:** `apps/e2e/specs/student-class-card-assignments.spec.ts`.
- **Steps:**
  1. Reuse `seedQuizFixture`, `seedSubmittedEssay`, `verifyStudentEmailFromMailLog`, `LMS_ORIGIN`, and `STUDENT_BASE_URL` (do NOT import `signUpViaApi`, `orgIdForTeacherEmail`, or `acceptAllClassEnrollments` — `seedQuizFixture` creates its own org and already inserts enrollment with `status = 'active'`, keeping the browser strictly on the student session without mixing teacher cookies). Always use synthetic emails (`@test.local`).
  2. Seed one active IELTS class with:
     - 4 pending assignments (`Đọc hiểu: Một ngày của An`, `Nghe điền từ: Trái cây lạ`, `Viết Task 1: Biểu đồ năng lượng`, `Nói Part 2: Địa điểm yêu thích`)
     - 1 long-title assignment (`Bài tập thực hành đọc hiểu học thuật về biến đổi khí hậu và đô thị hóa toàn cầu`)
     - 1 submitted Writing essay (`Viết Task 2: Học từ xa`) via `seedSubmittedEssay` (note: `seedSubmittedEssay` stamps `class_assignment_target.submitted_at` with `new Date().toISOString()`; fine here since `due` is +30 days and `dueAt` is null) so badge is `"Đã nộp — Đang chờ giáo viên chấm"`
     - 1 multi-part test delivery (update 3 rows in `class_assignment` via libsql to share `test_delivery_key = "delivery-1448-${runToken}"`, `test_title = "Đề giữa khóa IELTS"`, `test_position = 0,1,2`, and insert a submitted `quiz_attempt` + mark 1 row `submitted_at` in `class_assignment_target` so the DB matches real runtime state rather than relying only on the fallback in `student-class.ts:569-572`).
  3. Sign in as the synthetic student using the student auth flow (`${LMS_ORIGIN}/login` `#tab-signup` + `verifyStudentEmailFromMailLog`, matching `student-class-detail.spec.ts:154-171`), navigate to `${STUDENT_BASE_URL}/classes`, and assert:
     - Negative privacy check: class card does NOT contain `teacherEmail` and has zero `a[href^="mailto:"]` links.
     - At viewports `[320, 812]`, `[375, 812]`, `[768, 1024]`, `[1024, 768]`, `[1440, 900]`:
       - `document.documentElement.scrollWidth <= document.documentElement.clientWidth` (0px horizontal overflow).
       - Every assignment title bounding box on `320/375/768/1024` has `width >= 0.5 * listInnerWidth` and `titleEl.scrollWidth <= titleEl.clientWidth + 1`.
       - Badge `"Đã nộp — Đang chờ giáo viên chấm"` is visible, `badgeRect.right <= listRect.right + 1`, `badgeRect.left >= listRect.left - 1`, and `badgeEl.scrollWidth <= badgeEl.clientWidth + 1`.
       - Multi-part test row displays `"Đề giữa khóa IELTS"` and `"Bộ đề · 1/3 phần"` and its `<a>` has `href="/student/learn/tests/delivery-1448-${runToken}"` (includes `/student` basepath from `apps/student/src/main.tsx:21`; note explicitly that this checks `href`/DOM, not mouse hit-test past the card's out-of-scope stretched link).
     - Focus check (matching `student-class-detail.spec.ts:288`): calling `.focus()` on the class card link gives `toBeFocused()` cleanly.
  4. When `CAPTURE_POT=1`, toggle dark mode via `getByRole("switch", { name: "Giao diện tối" })`, verify `localStorage.theme === "dark"` survives reload, and save 7 screenshots in `plans/reports/1448-class-card-*.png` (all 3 viewports × light/dark + `320-light`).
  <!-- Updated: Red Team Review - fixed /student basepath href, student-only auth flow, synthetic email + privacy assertions, runToken delivery key, real quiz_attempt row, explicit .focus() check -->
- **Success criteria:** Spec file passes Biome check and TypeScript check.
- **Verify:** `pnpm check && pnpm check-types` exits 0.

### Task 2.2 — Run targeted Playwright specs (NOT full E2E) and `design:compare`
- **Goal:** Prove the fix in real Chromium with zero regressions and generate `design:compare` evidence for `s-classes`.
- **Target files and symbols:** Runtime verification only (port overrides `8100–8105`).
- **Steps:**
  1. Run:
     ```bash
     CAPTURE_POT=1 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/student-class-card-assignments.spec.ts
     ```
  2. Run regression check on existing class card spec:
     ```bash
     E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/student-class-detail.spec.ts
     ```
  3. Run `node scripts/design-compare/capture.mjs --screens s-classes --side app --force` (writes git-ignored raw PNGs to `scripts/design-compare/.state/raw/new/s-classes/`), confirm exit 0, and restore tracked screenshot churn created unconditionally by `student-class-detail.spec.ts`: `git checkout -- plans/261019-0648-student-portal-nav-menu/screenshots/`. Confirm `git status --short` lists only #1448 files plus `plans/reports/1448-class-card-*.png`.
  <!-- Updated: Red Team Review - restore plans/261019-0648-student-portal-nav-menu/screenshots/ instead of unrelated design-v2 dir -->
- **Success criteria:** All three commands exit 0 and 7 `plans/reports/1448-class-card-*.png` files exist.
- **Verify:** `ls -1 plans/reports/1448-class-card-*.png | wc -l` prints `7` and Playwright exit codes are `0`.

### Task 2.3 — Visual inspection of all 7 POT screenshots
- **Goal:** Visually verify every captured screenshot before code review and PR creation.
- **Target files and symbols:** `plans/reports/1448-class-card-*.png`.
- **Steps:**
  1. Read each screenshot with `read_file`.
  2. Confirm: no clipped titles at 320/375/768/1440, `"Đã nộp — Đang chờ giáo viên chấm"` fully visible without overflow, multi-part test row (`Bộ đề · 1/3 phần`) readable, clean `divide-y` dividers, light/dark contrast crisp, and only synthetic `@test.local` email (no real personal email/secret) appears in the `1440×900` sidebar footer.
- **Success criteria:** All 7 screenshots pass visual check.
- **Verify:** Visual inspection notes recorded in completion evidence; no visual defects remain.

## Todo

- [x] Task 2.1 — Add `student-class-card-assignments.spec.ts`
- [x] Task 2.2 — Run targeted Playwright specs and `design:compare`
- [x] Task 2.3 — Visually inspect all 7 POT screenshots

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

## Success Criteria

- `student-class-card-assignments.spec.ts` passes with `CAPTURE_POT=1`.
- `student-class-detail.spec.ts` passes.
- `node scripts/design-compare/capture.mjs --screens s-classes --side app --force` exits 0.
- All 7 POT screenshots inspected and verified clean.
