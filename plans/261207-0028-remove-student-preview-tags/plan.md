---
title: "Remove Metadata Tag Row Below Questions in Student Preview Surfaces"
description: "Remove the bottom metadata <Tag> row from StudentPreviewPaper, AssignClassPromptModal preview, and PromptPreviewAside so student previews match QuizPaper/PromptStudentPaper."
status: completed
branch: vinh19410/remove-question-preview-tags
priority: P2
effort: "1h"
tags: [web, assignments, preview, ui, cleanup]
created: 2026-12-07
---

# Remove Metadata Tag Row Below Questions in Student Preview Surfaces

## Outcome

Remove the redundant metadata `<Tag>` row rendered below question content in all **"Xem trước phía học viên"** surfaces (`StudentPreviewPaper`, `SelectedPromptPreviewContent` inside `AssignClassPromptModal`, and `PromptPreviewAside`) so teachers see an authentic student-facing paper consistent with `QuizPaper` and `PromptStudentPaper`.

## Scope & Non-Goals

- **In Scope:**
  1. `apps/web/src/components/assignments/student-preview-paper.tsx` (`StudentPreviewPaper` — `/teacher/assignments/preview`)
  2. `apps/web/src/components/classes/assign-class-prompt-modal.tsx` (`SelectedPromptPreviewContent` — expandable student preview inside class assignment modal)
  3. `apps/web/src/components/assignments/prompt-preview-aside.tsx` (`PromptPreviewAside` — standalone student preview card)
  4. Unit tests across `student-preview-paper.test.tsx`, `prompt-preview-aside.test.tsx`, `assign-class-prompt-modal.test.tsx`, `preview.test.tsx`.
- **Explicit Non-Goals:**
  - Keep Writing word count caption (`{wordCount(...)} từ`) at the bottom of `StudentPreviewPaper`.
  - Keep teacher header metadata tags above the tabs in `apps/web/src/components/assignments/prompt-preview-panel.tsx`.
  - Keep prompt picker list item metadata tags (`<Tag>{skill.name}</Tag>`, `+ Writing`, `StatusTag`, `part.label`, `Band`, `source`) in `AssignClassPromptModal`.
  - Keep `SpeakingWordBankCard`, visible student guidance (`visibleIntro` / `visibleNote`), and `Answer key:` / `Teacher's note:` filtering.
  - Do not bump `package.json` version.

## Acceptance Criteria

- [x] `StudentPreviewPaper` renders title, `part.spec`, passage/intro/Word Bank/questions, and Writing word count without the bottom `<div className="mt-3 flex flex-wrap gap-2">` metadata tag row (`skill`, `part`, `type`, `source`, `Chấm tự động`, `+ Writing`, `Có hướng dẫn thêm`, `Bản nháp`/`Sẵn sàng giao`).
- [x] `SelectedPromptPreviewContent` in `AssignClassPromptModal` omits the bottom `<Tag>` row (`skill`, `+ Writing`, `part`, `type`, `source`, `Chấm tự động`, `Có hướng dẫn thêm`, `Có lời nhắn`) and stops receiving unused `note` prop, while retaining `type?.label` in the auto-graded header and picker row tags above.
- [x] `PromptPreviewAside` omits the bottom `<Tag>` row while retaining `Xem trước phía học viên`, title, `part.spec`, `level`, `PromptStudentPaper`, and CTA buttons.
- [x] `PromptPreviewPanel` teacher header tags remain intact.
- [x] Unit tests (TDD Red → Green), `pnpm --filter web test`, `pnpm check-types`, `pnpm exec biome check .`, and targeted E2E specs (`assignment-bank.spec.ts`, `class-assign.spec.ts`, `rich-text-content.spec.ts`) pass.
- [x] POT screenshots across 3 viewports (`1440×900`, `768×1024`, `375×812`, light + dark) verified and posted on GitHub issue.
- [ ] Beta PR merged to `develop` (CI/staging green) and Stable cherry-pick PR merged to `main` (CI/prod green).

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Remove Metadata Tags from Student Preview Surfaces](./phase-01-remove-preview-tags.md) | Completed |
| 2 | [Phase 2: Review, Docs, Dual-Stage Ship & POT](./phase-02-review-ship-both.md) | In Progress |

## Verification Commands

```bash
pnpm --filter web exec vitest run src/components/assignments/student-preview-paper.test.tsx src/components/assignments/prompt-preview-aside.test.tsx src/components/classes/assign-class-prompt-modal.test.tsx src/routes/_auth/assignments/preview.test.tsx
pnpm --filter web test
pnpm check-types
pnpm exec biome check .
E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/assignment-bank.spec.ts specs/class-assign.spec.ts specs/rich-text-content.spec.ts
```
