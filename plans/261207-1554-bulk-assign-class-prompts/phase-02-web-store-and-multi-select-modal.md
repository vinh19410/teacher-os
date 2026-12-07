---
phase: 2
title: "Web Store & Multi-Select Modal"
status: completed
---

# Phase 2: Web Store & Multi-Select Modal

## Goal

Nối command bus `assign-class-prompts-bulk` trên web và nâng cấp `AssignClassPromptModal` hỗ trợ chọn nhiều đề (`1..20` đề), lọc/tìm kiếm giữ nguyên lựa chọn, xem trước chuyển đề, kiểm tra giới hạn 20 đề/lượt & 200 bài/lớp, cảnh báo giao lại nhiều đề, trong khi giữ nguyên 100% hành vi/selector cho trường hợp chọn 1 đề.

## Target Files and Symbols

- `apps/web/src/lib/data-actions.ts` (`KernelAction` union variant `assign-class-prompts-bulk`)
- `apps/web/src/lib/data-store-reducer.ts` (`case "assign-class-prompts-bulk"`)
- `apps/web/src/lib/repos/kernel.ts` (`KernelWriteEnvelope`, `KernelCommandPayload`, `parseWriteEnvelope`, `kernelCommand`, `createKernelCommandBus`)
- `apps/web/src/lib/repos/kernel-command.test.ts`
- `apps/web/src/lib/use-kernel-form-submit.ts` (`lockFailureMessage`, `useKernelFormSubmit`)
- `apps/web/src/components/classes/assign-class-prompt-modal.tsx` (`AssignClassPromptModal`, `AssignedPromptResult`)
- `apps/web/src/components/classes/assign-class-prompt-modal.test.tsx`

## Tasks & Steps (TDD Handover)

### Task 2.1 — Web Command Bus, Error Mapping & Tests
- **Goal:** Hỗ trợ dispatch `assign-class-prompts-bulk` và map các error code của bulk assignment trong `useKernelFormSubmit`.
- **Target files and symbols:** `apps/web/src/lib/repos/kernel-command.test.ts`, `apps/web/src/lib/data-actions.ts`, `apps/web/src/lib/data-store-reducer.ts`, `apps/web/src/lib/repos/kernel.ts`, `apps/web/src/lib/use-kernel-form-submit.ts`.
- **Steps:**
  1. Add TDD tests in `apps/web/src/lib/repos/kernel-command.test.ts` for `assign-class-prompts-bulk` request path/body and `parseWriteEnvelope` / bus forwarding `ids` + `count`.
  2. Run `pnpm --filter web exec vitest run src/lib/repos/kernel-command.test.ts` to observe red failure.
  3. Implement `assign-class-prompts-bulk` in `data-actions.ts`, `data-store-reducer.ts`, `kernel.ts`, and map `CLASS_ASSIGNMENT_ERROR_CODES` (`ASSIGNMENT_LIMIT_REACHED`, `PROMPT_NOT_READY`, `PROMPT_NOT_FOUND`, `INVALID_SESSION`) in `use-kernel-form-submit.ts` (including adding all 4 codes to the auto-`void refresh()` check in `useKernelFormSubmit.run`).
  4. Re-run tests to confirm green.
- **Success criteria:** Command bus serializes bulk assign cleanly and surfaces clear Vietnamese lock/validation errors with auto-refresh when stale.
- **Verify:**
  - Red: `pnpm --filter web exec vitest run src/lib/repos/kernel-command.test.ts` exits non-zero.
  - Green: `pnpm --filter web exec vitest run src/lib/repos/kernel-command.test.ts` exits 0.

### Task 2.2 — Multi-Select `AssignClassPromptModal` UI & Unit Tests
- **Goal:** Cho phép giáo viên chọn nhiều đề (`<= 20`) qua các bộ lọc kỹ năng/tìm kiếm, xem trước từng đề, cảnh báo giao lại nhiều đề, kiểm tra giới hạn 200 bài/lớp, giao 1 hoặc nhiều đề đúng endpoint và toast/auto-expand tương ứng.
- **Target files and symbols:** `apps/web/src/components/classes/assign-class-prompt-modal.test.tsx`, `apps/web/src/components/classes/assign-class-prompt-modal.tsx`.
- **Steps:**
  1. Add TDD unit tests in `apps/web/src/components/classes/assign-class-prompt-modal.test.tsx` for:
     - Multi-select across skill/search filters, `(N ngoài bộ lọc)`, `Chỉ xem đã chọn` toggle, `Bỏ chọn hết`, deselect on second click.
     - Preview `<select aria-label="Chọn đề để xem trước">` when `>= 2` prompts selected + clean fallback on deselect + preserving `previewTrigger.parentElement` isolation.
     - Reassign warning for 1 of N vs M of N previously assigned prompts.
     - Cap 20 prompts (disable unselected cards) & class 200-slot limit (footer error + disable submit).
     - Bulk submit (`assign-class-prompts-bulk`), toast `"Đã giao 2 bài tập cho 2 học viên."`, `onAssigned` (`assignedId: ids[0]`, `assignedIds`), and `committed -> reconcile` flow.
  2. Run `pnpm --filter web exec vitest run src/components/classes/assign-class-prompt-modal.test.tsx` to observe red failure on new tests.
  3. Implement multi-select state, `rounded-[4px]` check indicator, compact selection bar (no prompt titles in buttons, no `aria-live`, no `"Chọn tất cả"` checkbox on left), preview switcher above preview card, reassign summary, class limit guard, CTA label (`"Giao bài tập"` for `K = 0, 1`; `"Giao ${K} bài tập"` / `"Đang giao ${K} bài…"` for `K >= 2`), `promptCount > 1` toast branching (used by both immediate success and `committed -> reconcile`), reset on `classGroup.id` change while open, clear non-blocked `submit.error` on prompt toggle/clear or `selectedSessionDate` change, and `K = 1` vs `K >= 2` submit branching in `apps/web/src/components/classes/assign-class-prompt-modal.tsx`.
  4. Run all affected web tests to confirm green (both all legacy tests and all new tests).
- **Success criteria:** All legacy single-select tests and new multi-select tests pass 100%; `ClassAssignmentsTab` expands newest item via `assignedId`.
- **Verify:**
  - Red: `pnpm --filter web exec vitest run src/components/classes/assign-class-prompt-modal.test.tsx` exits non-zero before modal implementation.
  - Green: `pnpm --filter web exec vitest run src/components/classes/assign-class-prompt-modal.test.tsx src/components/classes/class-assignments-tab.test.tsx src/lib/repos/kernel-command.test.ts src/routes/_auth/classes/\$classId.test.tsx` exits 0.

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
