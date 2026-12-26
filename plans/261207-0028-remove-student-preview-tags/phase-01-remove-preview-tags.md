---
phase: 1
title: "Remove Metadata Tags from Student Preview Surfaces"
status: completed
---

# Phase 1: Remove Metadata Tags from Student Preview Surfaces

## Context

The teacher preview surfaces (`StudentPreviewPaper`, `SelectedPromptPreviewContent` in `AssignClassPromptModal`, and `PromptPreviewAside`) currently render a row of `<Tag>` badges (`Speaking`, `Part 1 · Phỏng vấn`, `Hometown`, `source`, `Chấm tự động`, `+ Writing`, `Có hướng dẫn thêm`, `Bản nháp` / `Sẵn sàng giao`, `Có lời nhắn`) below the question body, cluttering the student-facing simulation unlike `QuizPaper` and `PromptStudentPaper`.

## Files Modified

- Tests (TDD Red first):
  - `apps/web/src/components/assignments/student-preview-paper.test.tsx`
  - `apps/web/src/components/assignments/prompt-preview-aside.test.tsx`
  - `apps/web/src/components/classes/assign-class-prompt-modal.test.tsx`
  - `apps/web/src/routes/_auth/assignments/preview.test.tsx`
- Implementation:
  - `apps/web/src/components/assignments/student-preview-paper.tsx`
  - `apps/web/src/components/classes/assign-class-prompt-modal.tsx`
  - `apps/web/src/components/assignments/prompt-preview-aside.tsx`

## Steps

1. Update and add unit tests asserting the bottom `<Tag>` row is absent across Speaking, Reading/hybrid, and Writing prompts while keeping Word Bank, visible guidance, Writing word count, teacher header/picker tags, and `type?.label` intact.
2. Run targeted Vitest and confirm TDD Red failure.
3. Remove the bottom `<Tag>` block and any newly unused imports/variables (`Tag`, `skillOf`, `selectedTypeOf`, `isAutoSkill`, `isEmptyRichText`, `note` prop in `SelectedPromptPreviewContent`) while preserving `partOf` (where used) and `type` in `SelectedPromptPreviewContent`.
4. Run targeted Vitest (Green), full `pnpm --filter web test`, `pnpm check-types`, `pnpm exec biome check .`, and targeted E2E specs (`assignment-bank.spec.ts`, `class-assign.spec.ts`, `rich-text-content.spec.ts`).
5. Capture 3-viewport (`1440×900`, `768×1024`, `375×812`) Light & Dark POT screenshots on `/teacher/assignments/preview?id=...` and verify 320px reflow + keyboard focus.

## Validation & Rollback

- Validation: All Vitest suites, `check-types`, `biome check .`, targeted E2E specs pass; visual inspection confirms clean layout without horizontal overflow.
- Rollback: `git checkout -- apps/web/src/components/assignments/ apps/web/src/components/classes/assign-class-prompt-modal* apps/web/src/routes/_auth/assignments/preview.test.tsx`.
