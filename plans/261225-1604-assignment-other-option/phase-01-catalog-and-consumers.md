---
phase: 1
title: "Danh mục và nơi dùng chung"
status: completed
priority: P2
effort: "2h"
dependencies: []
---

# Phase 1: Danh mục và nơi dùng chung

## Goal
Server và giao diện cùng chấp nhận phần `<skill>_other` và dạng `other`; các nơi cần danh mục IELTS gốc không đổi.

## Files
- Modify: `packages/api/src/contracts.ts` — tách `ASSIGNMENT_STANDARD_PART_TYPES`, dựng `ASSIGNMENT_PART_TYPES`, thêm `ASSIGNMENT_OTHER_TYPE`, `ASSIGNMENT_OTHER_LABEL`, `otherPartOf`, `isOtherPart`, `writingPartLabel`, mục `other` trong `QUIZ_TYPE_DISPLAY`; `libraryExerciseAllowedTypes`/`validateLibraryExercise` dùng danh mục gốc.
- Modify: `packages/api/src/library-contracts.ts` — dùng danh mục gốc.
- Modify: `packages/api/src/lib/practice-type-catalog.ts` — nhãn `other` cho Writing, Speaking.
- Modify: `packages/ui/src/components/assignments/editor/assignment-presets.ts` — chip "Khác", `defaultTypeIdOf`.
- Modify: `apps/server/src/lib/mcp/catalog.ts` — nhãn phần "Khác".
- Modify: `apps/server/src/lib/exam-import/publish-to-bank.ts` — nhận dạng theo danh mục gốc, giữ dạng đã lưu theo danh mục đầy đủ.
- Modify: `apps/admin/src/components/library/library-exercise-editor.tsx` — dùng danh mục gốc.

## Test trước
| Hành vi | File |
|---|---|
| Mỗi skill có `<skill>_other`, mọi phần kết thúc bằng `other`, nhãn chip trong một phần không trùng | `assignment-presets.test.ts` |
| `ready` hợp lệ cho cả 6 skill ở phần và dạng "Khác"; phần của skill khác bị từ chối | `contracts.test.ts` |
| Danh sách dạng của thư viện không chứa `other` | `library-contracts.test.ts` |
| Import câu có type `other` không bị coi là dạng nhận ra; đăng lại giữ `other` đã lưu | `publish-to-bank.test.ts` |

## Verification
- `pnpm --filter @teacher-os/api test`, `pnpm --filter @teacher-os/ui test`, `pnpm --filter server test`
- `pnpm check-types`
