# Phase 1: Refresh or Supersede Stale Exercise Prompts (TDD)

## Scope

Sửa `materializePrompts` trong `apps/server/src/lib/study-pack-clone.ts` để xử lý `library_exercise` đã materialize bị lệch nội dung/metadata so với `study_pack_exercise` hiện hành, đồng thời giữ nguyên INF-03 cho `library_test_part`.

## Target Files

- `apps/server/src/lib/study-pack-clone.ts`
- `apps/server/src/lib/study-pack-clone.test.ts`
- `apps/server/src/lib/study-pack-assign.test.ts`

## Implementation Details

1. **Pure helpers & constants in `study-pack-clone.ts`:**
   - `D1_PROMPT_REFRESH_BATCH_CHUNK = 10`
   - `D1_PROMPT_SUPERSEDE_PAIR_CHUNK = 5`
   - `SUPERSEDED_LIBRARY_REF_MARKER = "@superseded:"`
   - `buildSupersededLibraryRef(canonicalRef, promptId)`
   - `buildDesiredExercisePrompt(row)` và `isExercisePromptSynced(existing, desired)` đối chiếu đủ 27 trường nội dung + metadata ngoài `libraryRef`.
2. **Stale detection & two-step atomic sync (chỉ áp dụng cho `library_exercise`):**
   - Thiếu row → `toInsert` + `.onConflictDoNothing()` theo `D1_PROMPT_CLONE_INSERT_CHUNK = 3`.
   - Khớp hoàn toàn → bỏ qua (0 write, 0 `db.batch`).
   - Lệch → đưa vào `staleExercises`:
     - **Step A:** `db.batch` cập nhật tại chỗ với điều kiện `NOT EXISTS` trong `class_assignment`, `assignment_test_part`, và `study_pack_item (source_kind = 'org_prompt')`, kèm `.returning({ id: assignmentPrompt.id })`.
     - **Step B:** Với các item chưa được cập nhật ở Step A, đọc lại row hiện hành theo `(org_id, library_ref)`; nếu vẫn stale thì trong cùng `db.batch` thực hiện cặp: (1) đổi `library_ref` của row cũ sang `buildSupersededLibraryRef(canonicalRef, current.id)` và (2) chèn row mới với `libraryRef = canonicalRef` (`.onConflictDoNothing()`).
3. **Final read:** đọc lại `(org_id, library_ref IN libraryRefs)` để trả về `promptId` và `part` mới nhất.

## TDD Test Matrix

| Test | File | Verifies |
|---|---|---|
| D1 batch chunk bounds | `study-pack-clone.test.ts` | Các hằng số chunk giữ nguyên và nằm trong ngưỡng D1 |
| Unreferenced stale `library_exercise` | `study-pack-clone.test.ts` | Cập nhật tại chỗ giữ nguyên `promptId`, đổi skill/audio/passage/questions, idempotent lần 3 |
| Referenced stale `library_exercise` (`class_assignment` + `quiz_attempt`) | `study-pack-clone.test.ts` | Giữ nguyên bản cũ với `@superseded:<id>`, tạo bản mới v2, lặp lại v2->v3 không đụng unique index |
| Referenced by `study_pack_item(org_prompt)` / `assignment_test_part` | `study-pack-clone.test.ts` | Không ghi đè tại chỗ, chuyển sang supersede |
| `library_test_part` INF-03 preservation | `study-pack-clone.test.ts` | Sửa `library_test_part` không ghi đè hay supersede bản org đã clone |
| Superseded & canonical prompts hidden from `listAssignmentPrompts` | `study-pack-clone.test.ts` | `libraryRef` vẫn `NOT NULL` nên không rò vào ngân hàng đề tự soạn |
| Reassign First Step/GT2 after content & skill flip | `study-pack-assign.test.ts` | Lớp cũ + attempt giữ v1, item huỷ trước khi mở cập nhật tại chỗ, lớp mới nhận đủ v2 |

## Verification

```bash
pnpm --filter server exec vitest run src/lib/study-pack-clone.test.ts src/lib/study-pack-assign.test.ts
```
