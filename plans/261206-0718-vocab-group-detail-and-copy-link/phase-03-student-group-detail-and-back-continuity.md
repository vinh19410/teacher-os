---
phase: 3
title: "Phase 3: Student Group Detail & Back Continuity"
status: pending
priority: P1
effort: "1.5h"
dependencies: [1]
---

# Phase 3: Student Group Detail & Back Continuity

## Goal
Xây dựng trang chi tiết nhóm bộ từ vựng học viên `/practice/vocabulary/groups/$groupId` (đích trực tiếp của link chia sẻ từ giáo viên), bổ sung nút `"Xem chi tiết"` (H1, ngoài `<h3>`) trên `/practice/vocabulary`, đảm bảo anti-oracle cho nhóm lạ/không có quyền, và giữ nguyên ngữ cảnh quay lại `?group=` xuyên suốt `$deckId` ↔ `$deckId/session`.

## Files to Create / Modify
- Modify: `apps/student/src/components/vocab/vocab-overview-helpers.ts`
- Modify: `apps/student/src/components/vocab/vocab-overview-helpers.test.ts`
- Modify: `apps/student/src/routes/_auth/practice/vocabulary/index.tsx`
- Modify: `apps/student/src/components/vocab/vocab-deck-card.tsx`
- Modify: `apps/student/src/routes/_auth/practice/vocabulary/$deckId.tsx`
- Modify: `apps/student/src/routes/_auth/practice/vocabulary/$deckId.session.tsx`
- Create: `apps/student/src/components/vocab/vocab-group-detail-view.tsx`
- Create: `apps/student/src/routes/_auth/practice/vocabulary/groups/$groupId.tsx`
- Modify: `apps/student/src/components/vocab/vocab-overview-page.test.tsx`
- Create: `apps/student/src/components/vocab/vocab-group-detail-view.test.tsx`
- Modify: `apps/student/test/practice-route-gates.test.tsx`

## Tasks & Steps

### Task 3.1 — Helper thuần, Fail-Closed ID Sanitizer & Group Detail Aggregator (TDD Red → Green)
- **Goal:** Mở rộng `vocab-overview-helpers.ts` với `parseSafeVocabEntityId`, `groupId`/`courseId` trên `StudentVocabDeckFolderMeta`, `parseVocabGroupDetailSearch` / `buildVocabGroupDetailSearch`, và `resolveStudentVocabGroupDetail`.
- **Target files and symbols:**
  - `apps/student/src/components/vocab/vocab-overview-helpers.test.ts` (lines 398-451)
  - `apps/student/src/components/vocab/vocab-overview-helpers.ts` (`StudentVocabDeckFolderMeta`, `getStudentDeckFolderMeta` around lines 201-254)
- **Steps:**
  1. Trong `apps/student/src/components/vocab/vocab-overview-helpers.test.ts`, cập nhật 3 `.toEqual(...)` hiện có (lines 407-439) thêm `groupId` và `courseId`, đồng thời viết test mới cho:
     - `parseSafeVocabEntityId` (hợp lệ vs fail-closed với control/Bidi, empty, >200, `.`, `..`, `/`, `\`, `?`, `#`, khoảng trắng).
     - `getStudentDeckFolderMeta` với `source: "library"` nhưng `courseId: ""` hoặc `null` phải trả `courseId: null` (KHÔNG fallback sang `deck.className`).
     - `parseVocabGroupDetailSearch` / `buildVocabGroupDetailSearch` (`{ f?, q? }`).
     - `resolveStudentVocabGroupDetail`: lọc đúng theo `groupId`, bỏ qua library deck và deck thiếu `groupName`, tính tổng `dueCount`, `newCount`, `learnedWords`, `totalWords`, `progressPercent` (0% khi `totalWords === 0`), `topDueDeck`, `topNewDeck`.
  2. Chạy `pnpm --filter student test -- src/components/vocab/vocab-overview-helpers.test.ts` để xác nhận Red phase.
  3. Trong `apps/student/src/components/vocab/vocab-overview-helpers.ts`:
     - Export `parseSafeVocabEntityId(raw: unknown): string | undefined` (fail-closed: kiểm tra `typeof raw === "string"`, từ chối `CONTROL_OR_BIDI_RE`, `trimmed.length === 0`, `trimmed.length > QUERY_MAX_LEN`, `/\s/.test(trimmed)`, `trimmed.startsWith(".")`, `trimmed.includes("..")`, `trimmed.includes("/")`, `trimmed.includes("\\")`, `trimmed.includes("?")`, `trimmed.includes("#")`).
     - Export `VocabGroupDetailSearchState`, `parseVocabGroupDetailSearch`, `buildVocabGroupDetailSearch`.
     - Thêm `groupId: string | null; courseId: string | null;` vào `StudentVocabDeckFolderMeta` và điền trong `getStudentDeckFolderMeta`: library → `courseId: parseSafeVocabEntityId(deck.courseId) ?? null, groupId: null`; teacher group (`gid && gname`) → `groupId: parseSafeVocabEntityId(gid) ?? null, courseId: null`; ungrouped → `null, null`.
     - Export `StudentVocabGroupDetailData` và `resolveStudentVocabGroupDetail(decks, rawGroupId)`.
- **Success criteria:** Tất cả test trong `vocab-overview-helpers.test.ts` pass 100%.
- **Verify:** `pnpm --filter student test -- src/components/vocab/vocab-overview-helpers.test.ts` exits 0 and prints all tests passed.

### Task 3.2 — Nút H1 `"Xem chi tiết"` trên Overview & Giữ `?group=` xuyên suốt `$deckId` ↔ `$deckId/session`
- **Goal:** Học viên bấm `"Xem chi tiết"` từ thư mục trên `/practice/vocabulary` để vào `/practice/vocabulary/groups/$groupId` (hoặc `/courses/$courseId`), và khi mở bộ từ / vào phiên học / bấm thoát luôn quay về đúng nhóm.
- **Target files and symbols:**
  - `apps/student/src/routes/_auth/practice/vocabulary/index.tsx` (lines 760-821)
  - `apps/student/src/components/vocab/vocab-deck-card.tsx` (`VocabDeckCardProps`, lines 15-59, 125-152)
  - `apps/student/src/routes/_auth/practice/vocabulary/$deckId.tsx` (lines 22-30, 69-84, 106-143)
  - `apps/student/src/routes/_auth/practice/vocabulary/$deckId.session.tsx` (lines 10-63)
  - `apps/student/src/components/vocab/vocab-overview-page.test.tsx` (lines 480-591)
- **Steps:**
  1. Trong `apps/student/src/routes/_auth/practice/vocabulary/index.tsx` (quanh line 765):
     - Đọc `ChevronRight` và `Link` (import thêm `Link` từ `@tanstack/react-router`).
     - Bọc header của mỗi folder trong `<div className="flex flex-col gap-2 bg-muted/40 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">`.
     - Giữ `<h3 id={headingId} className="min-w-0 flex-1">` chứa nút toggle `vocab-student-folder-toggle-${folder.key}`.
     - Đặt sibling `<Link>` **bên ngoài `<h3>`** khi `folder.groupId` (`to="/practice/vocabulary/groups/$groupId"`, `data-testid="vocab-student-folder-detail-${folder.groupId}"`) hoặc `folder.courseId` (`to="/practice/vocabulary/courses/$courseId"`, `data-testid="vocab-student-folder-detail-${folder.courseId}"`); không render với `ungrouped`.
     - Giữ nguyên duy nhất **1** `[aria-live="polite"]` trên trang.
  2. Trong `apps/student/src/components/vocab/vocab-deck-card.tsx`:
     - Thêm `backGroupId?: string` vào `VocabDeckCardProps`.
     - Truyền `search={backGroupId ? { group: backGroupId } : undefined}` cho link tiêu đề deck, và `search={backGroupId ? { mode: "review" | "learn", group: backGroupId } : { mode }}` cho 2 nút CTA session.
  3. Trong `apps/student/src/routes/_auth/practice/vocabulary/$deckId.tsx`:
     - Mở rộng `validateSearch` dùng `parseSafeVocabEntityId` cho cả `course` và `group`.
     - `sessionSearch(mode)`: ưu tiên `course ? { course, mode } : group ? { group, mode } : { mode }`.
     - Cập nhật cả back-link trạng thái `not-found` (lines 69-83) lẫn normal (lines 123-142): `course` → `/practice/vocabulary/courses/$courseId`, `else if (group)` → `/practice/vocabulary/groups/$groupId` (`params={{ groupId: group }}`, `data-testid="vocab-deck-back-link"`), `else` → `/practice/vocabulary`.
  4. Trong `apps/student/src/routes/_auth/practice/vocabulary/$deckId.session.tsx`:
     - Mở rộng `validateSearch` với `group: parseSafeVocabEntityId(input.group)` và `course: parseSafeVocabEntityId(input.course)`.
     - Cập nhật `handleExit`: `search: course ? { course } : group ? { group } : {}`.
  5. Cập nhật `apps/student/src/components/vocab/vocab-overview-page.test.tsx` kiểm tra link `"Xem chi tiết"` (ngoài `<h3>`) cho `group:g-gram`, `library:crs-read`, ẩn ở `ungrouped`, và `aria-live="polite"` vẫn đúng 1.
- **Success criteria:** Test overview pass; link deck & session back continuity giữ đúng `?group=` và ưu tiên `course > group > overview`.
- **Verify:** `pnpm --filter student test -- src/components/vocab/vocab-overview-page.test.tsx` exits 0.

### Task 3.3 — Tạo `VocabGroupDetailContent`, route `/practice/vocabulary/groups/$groupId` & Unit Tests (TDD)
- **Goal:** Trang chi tiết nhóm học viên hiển thị đầy đủ tiến độ nhóm, CTA nhanh, tìm kiếm/lọc theo URL, lỗi tải dữ liệu riêng biệt với anti-oracle not-found, và giữ 1 `[aria-live="polite"]`.
- **Target files and symbols:**
  - `apps/student/src/components/vocab/vocab-group-detail-view.tsx` (`VocabGroupDetailContent`)
  - `apps/student/src/routes/_auth/practice/vocabulary/groups/$groupId.tsx` (`Route`)
  - `apps/student/src/components/vocab/vocab-group-detail-view.test.tsx`
  - `apps/student/test/practice-route-gates.test.tsx` (lines 186-196)
- **Steps:**
  1. Tạo `apps/student/src/components/vocab/vocab-group-detail-view.tsx` với `VocabGroupDetailContent`:
     - Dùng `resolveStudentVocabGroupDetail(data.decks, groupId)`. Nếu `null`, render `data-testid="vocab-group-not-found"` (anti-oracle không lộ tên/số deck + `<Link to="/practice/vocabulary">Quay lại danh sách bộ từ</Link>`).
     - Khi tìm thấy: back-link `<Link to="/practice/vocabulary" data-testid="vocab-group-back-link">`, header (`h1` `data-testid="vocab-group-title"`, stats `{group.decks.length} bộ từ`, `{group.learnedWords}/{group.totalWords} từ`, `{group.progressPercent}%`, badge `{group.dueCount} đến hạn`, progress bar an toàn chia 0), CTA nhanh `"Ôn ngay"` / `"Học từ mới"` (ẩn khi `totalWords === 0` hoặc `dueCount === 0 && newCount === 0`, mang `?mode=...&group=<groupId>`), thanh tìm kiếm `vocab-group-deck-search` (debounce 300ms) + filter status `f`, đúng **1** `<p aria-live="polite" className="sr-only">Có {filteredDecks.length} bộ từ phù hợp</p>`, heading `<h2 className="sr-only">...</h2>`, và `<VocabDeckCard ... backGroupId={group.groupId} />`.
     - Khi `group.decks.length > 0 && filteredDecks.length === 0`: render khối trạng thái rỗng `data-testid="vocab-group-decks-filter-empty"` kèm nút `data-testid="vocab-group-reset-filters"` (`"Xem tất cả bộ từ"`) để đặt lại `?f` và `?q`.
  2. Tạo `apps/student/src/routes/_auth/practice/vocabulary/groups/$groupId.tsx`:
     - `validateSearch: (search: Record<string, unknown>) => parseVocabGroupDetailSearch(search)`.
     - Thứ tự guard: `meQuery.isLoading || overviewQuery.isLoading` → `<Loader />`; `overviewQuery.isError || !overviewQuery.data` → error panel có nút `"Thử lại"`; ngược lại render `<VocabGroupDetailContent key={groupId} ... />`.
  3. Cập nhật `apps/student/test/practice-route-gates.test.tsx` (around line 191): thêm `"/student/practice/vocabulary/groups/group-1"` vào `it.each` kiểm tra route vẫn truy cập được khi `VITE_STUDENT_PRACTICE_ENABLED` là `"false"` hoặc `undefined`.
  4. Tạo `apps/student/src/components/vocab/vocab-group-detail-view.test.tsx` kiểm tra: anti-oracle not-found, stats + 0-word guard, quick CTA, debounced search + status filter sync URL + `vocab-group-decks-filter-empty` & reset, single `aria-live="polite"`, `VocabDeckCard` nhận `backGroupId`, và kiểm tra `$deckId` + `$deckId.session` giữ `?group=` và ưu tiên `course > group`.
  5. Chạy `pnpm --filter student build` để tái sinh `apps/student/src/routeTree.gen.ts`.
- **Success criteria:** Route tree cập nhật có `/practice/vocabulary/groups/$groupId`; toàn bộ student vocab + nav + legacy redirect + practice-route-gates tests pass.
- **Verify:** `pnpm --filter student build && pnpm --filter student test -- src/components/vocab/vocab-overview-helpers.test.ts src/components/vocab/vocab-overview-page.test.tsx src/components/vocab/vocab-group-detail-view.test.tsx src/components/layout/student-nav.test.ts src/lib/legacy-vocab-redirect.test.ts test/practice-route-gates.test.tsx` exits 0.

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
