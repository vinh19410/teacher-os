# Journal — Fix teacher vocab deck sorting by class and lesson order (#1178)

- **Ngày:** 2026-12-29
- **Nhánh:** `fix/1178-teacher-vocab-lesson-sort` (từ `origin/develop` `364c028a`)
- **Plan:** `plans/261229-0209-1178-teacher-vocab-lesson-sort/plan.md`

## Nguyên nhân gốc
- `apps/server/src/routes/snapshot.ts` trả `vocabDecks` theo `createdAt ASC, id ASC`, và `apps/web/src/lib/repos/kernel.ts` vá metadata tại chỗ bằng `.map()`.
- Cả 4 điểm xuất danh sách bộ từ giáo viên trong `apps/web/src/components/vocab/` (`resolveTeacherVocabSourceScope` ở cả `!isHubMode` lẫn `isHubMode`, `groupTeacherVocabDecks`, `resolveGroupSourceBuckets`, và `VocabTeacherDecksTab`) đều giữ nguyên thứ tự đầu vào.

## Giải pháp & Quyết định chính
- Sắp xếp thuần phía client tại `apps/web/src/components/vocab/vocab-deck-folders.ts` (giữ nguyên `snapshot.ts`, `packages/api/src/lib/vocab-sort.ts` #1272, và tab "Tiến độ").
- Bộ độc lập (`classId` rỗng/null) đứng trước, lớp theo `VI_NUMERIC_COLLATOR` kèm tie-break `classId` chống xen kẽ khi trùng tên/khác hoa-thường, rồi gọi `compareVocabDecksByLesson` với `{ deckId: d.id, title: d.title, lessonNumber: d.lessonNumber }`.
- Đồng bộ `VI_NUMERIC_COLLATOR` + tie-break cho `sortedClasses` / `classBuckets` và nối `classNameById` ở `VocabDeckList` lẫn `VocabTeacherDecksTab`.

## Kiểm chứng & Review
- Red phase: 5/5 test mới fail đúng assertion thứ tự trước khi sửa code.
- Green phase: `vocab` tests 10/10 files (88/88), `vocab-sort.test.ts` 1/1 (3/3), `apps/web` full test 303/303 (3783/3783), `pnpm check-types` 15/15, `biome check --diagnostic-level=error .` 0 errors.
- Local code review (`code-reviewer`): 0 Critical / 0 Important / 5 Minor (đã sửa 2 Minor nhỏ trong test: giữ nguyên title `"Buổi 10"` khi test sửa `lessonNumber` và sửa comment fixture).
- Tham vấn `kongming`: Pre-plan (GO), Post-plan-gates (GO), Post-implementation (GO).
