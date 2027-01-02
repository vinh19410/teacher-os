# Phase 1: TDD Tests & Implementation

## Goal
Add failing unit tests for every touch-target fix in `#1454`, then apply the minimal CSS/DOM adjustments across the locked 14 production files and pass all local lint, typecheck, and unit test gates.

## Tasks

### Task 1.1 — Write failing unit tests (TDD Red)
- **Goal:** Add focused assertions covering the target hit-area classes, separation, focus-ring safety, and non-regression behavior for every target component.
- **Target files and symbols:**
  - `apps/web/src/components/ui/modal.test.tsx` (`Modal` close button)
  - `apps/student/src/components/class/class-materials-tab.test.tsx` (`StudentPreviewDialog`)
  - `apps/student/src/components/vocab/vocab-course-catalog.test.tsx` (`VocabCourseSwitcherDialog`)
  - `apps/web/src/routes/_auth/syllabus/$syllabusId.test.tsx` (module & lesson `Sửa`, `↑`, `↓`, `Xóa`)
  - `apps/web/src/routes/_auth/assignments/index.test.tsx` (`#prompt-title-*` button & `<h3>`)
  - `apps/web/src/routes/_auth/debts/index.test.tsx` (select-all & row checkbox `<label>` wrappers + click stops row nav)
  - `apps/student/test/login.test.tsx`, `apps/admin/src/components/auth/auth-forms.test.tsx`, `apps/web/src/components/sign-in-form.test.tsx`, `apps/lms/src/routes/login.test.tsx` (`/forgot-password` link)
  - `packages/ui/src/components/quiz/study-annotation.test.tsx` (`highlighter-color-*` buttons & inner dots + confirm `Xoá`/`Huỷ`)
  - `apps/admin/src/components/library/self-study-illustrations-panel.test.tsx` (or `packs/index.test.tsx` if appropriate; `Xem đoạn đọc` button & `aria-expanded`)
- **Steps:**
  1. Write assertions checking exact target classes (`size-8`, `min-h-8 min-w-8`, `ml-2`, `min-h-6 leading-6`, `size-7` + inner `size-5`, `min-h-7 inline-flex`, `aria-expanded`).
  2. Run targeted vitest commands to confirm tests fail with assertion errors (not import/syntax errors).
- **Success criteria:** Every new assertion fails against current `origin/develop`.
- **Verify:** Targeted `vitest run` exits non-zero with assertion failures; passing before production edits is a failure.

### Task 1.2 — Apply production touch-target edits (TDD Green)
- **Goal:** Update the 14 production files in scope to meet WCAG 2.5.8 (24×24px minimum, 32×32px for modal close and syllabus actions) while preserving icon/text sizes and Tab order.
- **Target files and symbols:**
  - `apps/web/src/components/ui/modal.tsx` (`Modal` close button)
  - `apps/student/src/components/class/student-material-preview.tsx` (`StudentPreviewDialog` close button)
  - `apps/student/src/components/vocab/vocab-course-switcher-dialog.tsx` (`VocabCourseSwitcherDialog` close button)
  - `apps/web/src/components/syllabus/syllabus-mutations.tsx` (`SYLLABUS_ACTION_BTN_CLASS`, `SyllabusMutationButtons`)
  - `apps/web/src/routes/_auth/syllabus/$syllabusId.tsx` (module & lesson `Sửa` buttons)
  - `apps/web/src/components/class-detail/class-sessions-manage-modal.tsx` (module & lesson `Sửa` buttons)
  - `apps/web/src/routes/_auth/assignments/index.tsx` (prompt title wrapper, `<h3>`, `<button>`)
  - `apps/web/src/routes/_auth/debts/index.tsx` (header select-all & row checkbox `<label>` wrappers)
  - `apps/student/src/components/auth/sign-in-form.tsx` (`/forgot-password` `<Link>`)
  - `apps/lms/src/components/auth/sign-in-form.tsx` (`/forgot-password` `<Link>`)
  - `apps/admin/src/components/auth/sign-in-form.tsx` (`/forgot-password` `<Link>`)
  - `apps/web/src/components/sign-in-form.tsx` (`/forgot-password` `<Link>`)
  - `packages/ui/src/components/quiz/study-annotation-context.tsx` (`StudyAnnotationToolbar` color swatch buttons, fieldset padding, inline confirm `Xoá`/`Huỷ`)
  - `apps/admin/src/components/library/self-study-illustrations-panel.tsx` (`Xem đoạn đọc` button)
- **Steps:**
  1. Apply the exact class/wrapper edits listed in the execution plan.
  2. Do not change icon sizes, font sizes, or Base UI checkbox usage.
- **Success criteria:** All target controls expand to ≥ 24×24px (or ≥ 32×32px where required) without breaking existing tests.
- **Verify:** Re-run targeted `vitest run` commands; all exit `0`.

### Task 1.3 — Run full workspace static & unit test gates
- **Goal:** Verify lint, format, types, and unit tests pass across every affected workspace.
- **Target files and symbols:** Whole worktree (read-only verification after `pnpm check:fix` if formatting needed).
- **Steps:**
  1. Run `pnpm check:fix` if needed, then `pnpm check`.
  2. Run `pnpm check-types`.
  3. Run `pnpm --filter @teacher-os/ui test`, `pnpm --filter web test`, `pnpm --filter student test`, `pnpm --filter admin test`, `pnpm --filter lms test`.
- **Success criteria:** Zero lint/format/type errors and zero failing tests across all 5 workspaces.
- **Verify:** All commands exit `0`.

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
