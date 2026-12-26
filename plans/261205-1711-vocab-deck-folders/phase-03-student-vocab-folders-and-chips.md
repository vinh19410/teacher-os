---
phase: 3
title: "Phase 3: Student Vocab Folders & Filter Chips"
status: completed
priority: P1
effort: "1.5h"
dependencies: [1]
---

# Phase 3: Student Vocab Folders & Filter Chips

## Goal
Nâng cấp `/practice/vocabulary` (mục "Bộ từ đang học" và "Gợi ý cho bạn") để hiển thị bộ từ theo khối thư mục read-only khớp nhóm của giáo viên và khóa học thư viện (`library:<courseId>`), có thanh chip lọc `?g=` đồng bộ URL, tự nổi thư mục có từ đến hạn lên trên và giữ giao diện phẳng khi chưa có nhóm/khóa.

## Files to Create / Modify
- Modify: `apps/student/src/components/vocab/vocab-overview-helpers.ts`
- Modify: `apps/student/src/components/vocab/vocab-overview-helpers.test.ts`
- Modify: `apps/student/src/components/vocab/vocab-course-catalog.test.tsx` (kiểm tra fixture đã được cập nhật từ Phase 1)
- Modify: `apps/student/src/components/vocab/vocab-deck-card.tsx`
- Modify: `apps/student/src/components/vocab/vocab-suggestion-list.tsx`
- Modify: `apps/student/src/components/vocab/vocab-suggestion-list.test.tsx`
- Modify: `apps/student/src/routes/_auth/practice/vocabulary/index.tsx`
- Modify: `apps/student/src/components/vocab/vocab-overview-page.test.tsx`

## Tests Before (TDD Red Phase)
1. Đảm bảo fixture `makeDeck` / `suggestions` / `overviewWithOneDeck` ở `vocab-overview-helpers.test.ts`, `vocab-overview-page.test.tsx`, `vocab-suggestion-list.test.tsx`, `vocab-course-catalog.test.tsx` đã có `groupId`, `groupName`, `courseId` (và `groupName` trên suggestion).
2. Thêm tests vào `vocab-overview-helpers.test.ts` cho: `parseVocabOverviewSearch` đọc/sanitize `?g=`, `getStudentDeckFolderMeta` (`group:*`, `library:<courseId>`, `ungrouped`, fallback về `ungrouped` khi `groupName` null/whitespace và cắt key `library:` tối đa 200 ký tự), `filterVocabDecks` lọc `folderKey` & tìm tiếng Việt không dấu theo `groupName`, `groupStudentVocabDecks` (`hasNamedFolders`, thứ tự due > named > newCount > vi, quy tắc `defaultExpanded` kể cả ≥4 folders và all-caught-up).
3. Thêm tests vào `vocab-overview-page.test.tsx` cho: chế độ phẳng khi không có thư mục có tên, chế độ folder khi có nhóm/khóa, chip lọc thư mục + badge đếm + URL sync + stale `?g=` fallback, expand/collapse từng folder & toggle all, giữ heading `h4` trong folder, giữ đúng 1 `[aria-live="polite"]`, và `vocab-suggestion-list.test.tsx` kiểm tra badge `groupName`.

## Tasks & Steps

### Task 3.1 — Mở rộng `vocab-overview-helpers.ts` & URL search state `?g=` (TDD Red → Green)
- **Goal:** Chuẩn hoá query param `?g=`, gán metadata thư mục cho từng deck và gom nhóm + sắp xếp thư mục bằng pure functions.
- **Target files and symbols:**
  - `apps/student/src/components/vocab/vocab-overview-helpers.test.ts`
  - `apps/student/src/components/vocab/vocab-overview-helpers.ts` (`VocabOverviewSearchState`, `parseVocabOverviewSearch`, `getStudentDeckFolderMeta`, `filterVocabDecks`, `groupStudentVocabDecks`)
- **Steps:**
  1. Cập nhật fixture và viết test mới trong `vocab-overview-helpers.test.ts`.
  2. Chạy `pnpm --filter student test -- vocab-overview-helpers` xác nhận Red phase.
  3. Cài đặt trong `vocab-overview-helpers.ts`:
     - Thêm `g?: string` vào `VocabOverviewSearchState`; viết `parseFolderParam(raw)` cắt control/bidi, trim, giới hạn 200 ký tự, chỉ nhận `"ungrouped"` hoặc `"group:<non-empty>"` / `"library:<non-empty>"`.
     - Viết `getStudentDeckFolderMeta(deck)`: với `library`, chuẩn hoá `rawLibId = (deck.courseId || deck.className).replace(CONTROL_OR_BIDI_RE, "").trim() || "default"`, key `\`library:${rawLibId}\`.slice(0, QUERY_MAX_LEN)` và nhãn `deck.className.trim() ? \`Khóa ${deck.className.trim()}\` : "Thư viện từ vựng"`; với `group`, chỉ xếp vào `group:${gid}` khi cả `gid = deck.groupId?.trim()` và `gname = deck.groupName?.trim()` đều khác rỗng; còn lại rơi về `"ungrouped"` + `"Chưa phân nhóm"`.
     - Trong `filterVocabDecks`, cộng `${deck.groupName ?? ""}` vào haystack tìm kiếm và hỗ trợ `folderKey?: string | null`.
     - Viết `groupStudentVocabDecks(decks, opts?)` trả về `{ hasNamedFolders, folders }` với `dueCount`, `newCount`, `learnedWords`, `totalWords`, `defaultExpanded` (true nếu `hasActiveFilter`, `dueCount > 0`, hoặc `!(anyDue && folders.length >= 4) && (newCount > 0 || folders.length <= 2 || (!anyDue && !anyNew))`).
- **Success criteria:** Toàn bộ test trong `vocab-overview-helpers.test.ts` pass.
- **Verify:** `pnpm --filter student test -- vocab-overview-helpers` exits 0.

### Task 3.2 — Cập nhật `VocabDeckCard`, `VocabSuggestionList` và trang `/practice/vocabulary`
- **Goal:** Hiển thị khối thư mục đóng/mở + chip lọc `?g=` trên `/practice/vocabulary` và badge nhóm trên thẻ gợi ý, bảo toàn 100% accessibility và testid cũ.
- **Target files and symbols:**
  - `apps/student/src/components/vocab/vocab-deck-card.tsx` (`VocabDeckCardProps.headingAs`)
  - `apps/student/src/components/vocab/vocab-suggestion-list.tsx` (`SuggestionCard`)
  - `apps/student/src/components/vocab/vocab-suggestion-list.test.tsx`
  - `apps/student/src/routes/_auth/practice/vocabulary/index.tsx` (`VocabOverviewContent`)
  - `apps/student/src/components/vocab/vocab-overview-page.test.tsx`
- **Steps:**
  1. Cập nhật fixture và viết test mới trong `vocab-suggestion-list.test.tsx` và `vocab-overview-page.test.tsx`.
  2. Chạy `pnpm --filter student test -- vocab` xác nhận Red phase cho các test mới.
  3. Trong `vocab-deck-card.tsx`: thêm prop `headingAs?: "h3" | "h4"` (mặc định `"h3"`).
  4. Trong `vocab-suggestion-list.tsx`: nếu `item.groupName` có giá trị, hiển thị pill `<span data-testid={\`vocab-suggestion-group-${item.id}\`} ...>` kèm icon `Folder` cạnh badge `{item.wordCount} từ`.
  5. Trong `practice/vocabulary/index.tsx`:
     - Tính `allFoldersInfo = groupStudentVocabDecks(data.decks)` và `activeFolderKey` (fallback `null` nếu `activeSearch.g` không có trong `allFoldersInfo.folders` — chống stale `?g=`).
     - Tính `decksMatchingOtherFilters` (áp `f`, `lv`, `q`) để hiển thị badge đếm chính xác trên từng chip thư mục; lọc tiếp `activeFolderKey` để ra `filteredDecks` và `visibleFoldersInfo`.
     - Dùng Override Map `folderOpenOverrides: Record<string, boolean>`, reset `{}` khi `activeFolderKey`, `deckFilter`, `activeLevel`, hoặc `draft.trim()` thay đổi.
     - Khi `allFoldersInfo.hasNamedFolders === false`: giữ nguyên lưới 2 cột phẳng với `headingAs="h3"`.
     - Khi `allFoldersInfo.hasNamedFolders === true`: render thanh chip `vocab-folder-filter` (`role="group" aria-label="Lọc theo thư mục"`, `aria-pressed`, `aria-hidden` count badges, `min-h-9`) khi `allFoldersInfo.folders.length >= 2`, nút `vocab-student-folders-toggle-all` khi `visibleFoldersInfo.folders.length >= 2`, và các section `vocab-student-folder-${folder.key}` dùng `<h3>` + `<VocabDeckCard headingAs="h4" />`.
     - Cập nhật `filterEmptyMessage` theo ngữ cảnh thư mục khi đang lọc `activeFolderKey`.
     - Giữ duy nhất **1** phần tử `[aria-live="polite"]` trên trang.
- **Success criteria:** Toàn bộ unit tests `apps/student` và typecheck toàn monorepo pass.
- **Verify:** `pnpm --filter student test -- vocab && pnpm check-types && pnpm exec biome check .` exits 0.

## Refactor & Tests After
- Kiểm tra `apps/student/src/routes/_auth/practice/vocabulary/index.tsx` giữ đúng responsive trên 320px/375px/768px/1440px (các chip `max-w-full truncate`, header folder `flex-wrap`).
- Chạy `pnpm --filter student test && pnpm check-types`.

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
