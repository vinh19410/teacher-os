---
phase: 2
title: "Trình soạn đề và nhãn hiển thị"
status: completed
priority: P2
effort: "2h"
dependencies: [1]
---

# Phase 2: Trình soạn đề và nhãn hiển thị

## Goal
Chọn "Khác" hoạt động đúng trong trình soạn, bộ lọc ngân hàng đề, màn làm bài và màn chấm.

## Files
- Modify: `apps/web/src/components/assignments/prompt-composer.tsx` — mặc định dạng qua `defaultTypeIdOf`, `ariaLabel` cho hai hàng chip (hai chip cùng tên "Khác" cần phân biệt bằng nhóm).
- Modify: nhãn Writing đi kèm dùng `writingPartLabel`: `packages/ui/src/components/quiz/quiz-paper.tsx`, `apps/web/src/components/classes/assign-class-prompt-modal.tsx`, `apps/web/src/components/assignments/student-preview-paper.tsx`, `apps/web/src/components/assignments/prompt-student-paper.tsx`, `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`.
- Modify: `apps/web/src/components/grading/submission-view.tsx` — nhãn phần "Khác".
- Modify: `CHANGELOG.md`.

## Test trước
| Hành vi | File |
|---|---|
| Chọn "Khác" ở hàng phần phát patch `{part: "<skill>_other", type: "other"}`; chọn ở hàng dạng phát `{type: "other"}` | `prompt-composer.test.tsx` |
| `/assignments?part=reading_other` suy ra Reading; nhân bản đề giữ "Khác" | `assignment-bank-helpers.test.ts` |
| Tạo đề "Khác" qua giao diện, lưu và thấy trong ngân hàng | `apps/e2e/specs/assignment-prompt-create.spec.ts` |

## Verification
- `pnpm --filter web test`, `pnpm --filter student test`
- `pnpm --filter e2e e2e assignment-prompt-create.spec.ts` với port override
- Ảnh chụp 1440×900, 768×1024, 375×812

## Risk
Spec E2E cũ tìm chip theo tên con có thể khớp thêm "Khác"; grep `apps/e2e/specs` trước khi ship.
