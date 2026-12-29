# Phase 1: Helpers and UI sorting (TDD)

## Overview
- Viết test TDD (red phase) cho sắp xếp bộ từ phía giáo viên trên helper và 3 bề mặt component (`VocabDeckList`, `VocabGroupDetail`, `VocabTeacherDecksTab`).
- Cài đặt `compareTeacherVocabDecks` / `sortTeacherVocabDecks` trong `vocab-deck-folders.ts` và nối vào cả 4 điểm xuất danh sách.
- Xác nhận green phase qua unit test, component test, `pnpm check-types`, và `pnpm exec biome check .`.

## Tasks

### Task 1.1 — Add failing TDD tests (Red Phase)
- **Goal:** Bổ sung unit test helper và component DOM-order test chứng minh bug sắp xếp theo `createdAt` trước khi sửa code production.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-deck-folders.test.ts`
  - `apps/web/src/components/vocab/vocab-hub.test.tsx`
  - `apps/web/src/components/vocab/vocab-group-detail.test.tsx`
  - `apps/web/src/components/vocab/vocab-library-dialog.test.tsx`
- **Steps:**
  1. Trong `vocab-deck-folders.test.ts`: thêm test cho `compareTeacherVocabDecks`, `sortTeacherVocabDecks` (independent + whitespace `classId` trước [defensive ordering], lớp tên số `"IELTS 2"` trước `"IELTS 10"` dù `cl-z` > `cl-a`, trùng tên/khác hoa-thường không xen kẽ nhờ tie-break `classId`, fallback thiếu `classNameById`, explicit `lessonNumber` 2 trước 10, title-only `"Buổi 2"` trước `"Buổi 10"`, mixed explicit vs title-only giữ đúng contract `compareVocabDecksByLesson`, no-lesson ở cuối, tie-break bằng `deck.id`, không mutate mảng gốc), `groupTeacherVocabDecks` (cả thư mục có tên lẫn `"Chưa phân nhóm"`), `resolveTeacherVocabSourceScope` (cả `isHubMode: false` lẫn `true` và thứ tự `sourceOptions`), và `resolveGroupSourceBuckets`.
  2. Trong `vocab-hub.test.tsx`: thêm DOM-order test cho `/vocab` (`<VocabDeckList classId={null} />` với `sourceFilter` `"all"`, reversed class IDs `cl-z`="IELTS 2" và `cl-a`="IELTS 10", thư mục có tên + `"Chưa phân nhóm"`) và `<VocabDeckList classId="cl-1" />` (bao gồm kiểm chứng sửa `lessonNumber` qua modal đổi chỗ dòng trong DOM ngay lập tức).
  3. Trong `vocab-group-detail.test.tsx`: thêm DOM-order test cho `/vocab/groups/$groupId` (`isLockedGroup` phẳng) ở cả hub (`source: "all"`) lẫn class-scoped (`?classId=cl-1` chạy nhánh `!isHubMode`).
  4. Trong `vocab-library-dialog.test.tsx`: thêm DOM-order test cho tab `"Bộ từ đã tạo"` (`VocabTeacherDecksTab`) cả phẳng lẫn theo thư mục.
- **Success criteria:** Các test mới chạy và fail đúng ở các assertion thứ tự (hoặc import symbol mới chưa tồn tại).
- **Verify:**
  `PATH="$HOME/.nvm/versions/node/v24.22.2/bin:$PATH" pnpm --filter web exec vitest run src/components/vocab/vocab-deck-folders.test.ts src/components/vocab/vocab-hub.test.tsx src/components/vocab/vocab-group-detail.test.tsx src/components/vocab/vocab-library-dialog.test.tsx` exits non-zero with assertion/import failures on the newly added tests; passing all new tests before edits is a failure.

### Task 1.2 — Implement teacher vocab sorting helpers
- **Goal:** Cài đặt `compareTeacherVocabDecks` và `sortTeacherVocabDecks` dùng `compareVocabDecksByLesson` và nối vào cả 3 helper trong `vocab-deck-folders.ts`.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-deck-folders.ts` (`VI_NUMERIC_COLLATOR`, `normalizeClassId`, `compareTeacherVocabDecks`, `sortTeacherVocabDecks`, `resolveTeacherVocabSourceScope`, `groupTeacherVocabDecks`, `resolveGroupSourceBuckets`)
- **Steps:**
  1. Import `compareVocabDecksByLesson` từ `@teacher-os/api/lib/vocab-sort`.
  2. Export `VI_NUMERIC_COLLATOR` (`new Intl.Collator("vi", { numeric: true, sensitivity: "base" })`) và thêm helper nội bộ `normalizeClassId(classId)` giữ nguyên chuỗi gốc khi non-blank (`typeof classId === "string" && classId.trim().length > 0 ? classId : null`, khớp `hasClassId` và không làm lệch key tra `classNameById`). Lưu ý: giữ nguyên semantics lọc `classId == null` hiện có ở `resolveTeacherVocabSourceScope` / `VocabTeacherDecksTab` để không mở rộng phạm vi sang logic filter.
  3. Export `compareTeacherVocabDecks(a, b, classNameById?)` đặt bộ độc lập (`null`) trước; bên trong nhánh `if (aClassId !== bClassId)` so tên lớp bằng `VI_NUMERIC_COLLATOR`, tie-break `classId` (`aClassId < bClassId ? -1 : 1`), rồi ngoài nhánh gọi `compareVocabDecksByLesson({ deckId: a.id, title: a.title, lessonNumber: a.lessonNumber }, { deckId: b.id, title: b.title, lessonNumber: b.lessonNumber })`.
  4. Export `sortTeacherVocabDecks<T>(decks, classNameById?)` không mutate mảng gốc.
  5. Trong `resolveTeacherVocabSourceScope`: tạo `classNameById` trước nhánh `if (!isHubMode)`; sort `decks` ở **cả hai nhánh** (`!isHubMode` lẫn `isHubMode`); đồng bộ `sortedClasses` sang `VI_NUMERIC_COLLATOR` + tie-break `id`.
  6. Trong `groupTeacherVocabDecks`: thêm tham số tùy chọn `classNameById?: ReadonlyMap<string, string>`, sort cả từng `groupDecks` lẫn `ungroupedDecks` bằng `sortTeacherVocabDecks(..., classNameById)`.
  7. Trong `resolveGroupSourceBuckets`: sort `independentDecks` và từng class bucket bằng `sortTeacherVocabDecks(list)` (mỗi bucket đã đồng nhất `classId`, không cần chuyển `classesById`); đồng bộ `classBuckets.sort` sang `VI_NUMERIC_COLLATOR` + tie-break `key`.
- **Success criteria:** Tất cả helper trả về danh sách đã sắp xếp đúng quy tắc và không mutate input.
- **Verify:** no verification needed (verified together with Task 1.3 and Task 1.4).

### Task 1.3 — Wire `classNameById` and sorting in `VocabDeckList` and `VocabTeacherDecksTab`
- **Goal:** Đảm bảo mọi danh sách bộ từ giáo viên (thư mục, chưa phân nhóm, locked group phẳng, tab `"Bộ từ đã tạo"` phẳng & nhóm) đều nhận thứ tự chuẩn theo tên lớp và buổi.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-deck-list.tsx` (`folderSections`)
  - `apps/web/src/components/vocab/vocab-teacher-decks-tab.tsx` (`sortedClasses`, `filteredDecks`, `folderSections`)
- **Steps:**
  1. Trong `vocab-deck-list.tsx`: truyền `classNameById` vào `groupTeacherVocabDecks(filteredDecks, sortedGroups, classNameById)` và thêm `classNameById` vào deps của `useMemo`.
  2. Trong `vocab-teacher-decks-tab.tsx`: import `sortTeacherVocabDecks` và `VI_NUMERIC_COLLATOR` từ `./vocab-deck-folders`; bọc kết quả `filteredDecks` bằng `sortTeacherVocabDecks(filtered, classNameById)`; truyền `classNameById` vào `groupTeacherVocabDecks(filteredDecks, vocabGroups, classNameById)` (cập nhật deps); đồng bộ `sortedClasses` sang `VI_NUMERIC_COLLATOR` + tie-break `id`.
  3. Cập nhật assertion cũ ở `apps/web/src/components/vocab/vocab-deck-folders.test.ts` dòng `"d-un", "d-orphan"` sang `"d-orphan", "d-un"` kèm comment rõ lý do (`"Deck d-orphan"` < `"Deck d-un"`).
- **Success criteria:** Không còn nhánh render bộ từ giáo viên nào giữ thứ tự `createdAt` hoặc sort bằng UUID `classId`.
- **Verify:** no verification needed (covered by Task 1.4).

### Task 1.4 — Green Phase verification
- **Goal:** Xác nhận toàn bộ unit test, component test, shared API test, type-check và Biome check đều pass.
- **Target files and symbols:** Không chỉnh sửa file (chỉ chạy lệnh kiểm tra).
- **Steps:**
  1. Chạy bộ test vocab phía web.
  2. Chạy test shared helper `packages/api/src/lib/vocab-sort.test.ts`.
  3. Chạy toàn bộ test `apps/web`.
  4. Chạy `pnpm check-types && pnpm exec biome check .`.
- **Success criteria:** Tất cả các lệnh đều exit 0, 0 failed tests, 0 type/lint errors.
- **Verify:**
  `PATH="$HOME/.nvm/versions/node/v24.22.2/bin:$PATH" bash -lc 'pnpm --filter web exec vitest run src/components/vocab/ && pnpm --filter @teacher-os/api exec vitest run src/lib/vocab-sort.test.ts && pnpm --filter web test && pnpm check-types && pnpm exec biome check .'` exits 0.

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
