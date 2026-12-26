---
phase: 2
title: "Phase 2: Teacher Group Detail & Folder Copy Link"
status: pending
priority: P1
effort: "1.5h"
dependencies: [1]
---

# Phase 2: Teacher Group Detail & Folder Copy Link

## Goal
Thêm nút `"Xem chi tiết"` (H1) và `"Sao chép link"` trên header mỗi thư mục trong `VocabDeckList` (chỉ hiện nút copy khi nhóm có ít nhất 1 bộ từ gắn lớp trong phạm vi hiển thị), tách `useVocabCopyLink` dùng chung, và xây dựng trang chi tiết nhóm giáo viên `/vocab/groups/$groupId` bằng cách tái dùng `VocabDeckList` ở chế độ `lockedGroupId`.

## Files to Create / Modify
- Create: `apps/web/src/components/vocab/use-vocab-copy-link.ts`
- Modify: `apps/web/src/components/vocab/vocab-deck-folders.ts`
- Modify: `apps/web/src/components/vocab/vocab-deck-folders.test.ts`
- Modify: `apps/web/src/components/vocab/vocab-group-manager-modal.tsx`
- Modify: `apps/web/src/components/vocab/vocab-deck-list.tsx`
- Create: `apps/web/src/components/vocab/vocab-group-detail.tsx`
- Create: `apps/web/src/routes/_auth/vocab/groups/$groupId.tsx`
- Modify: `apps/web/src/components/vocab/vocab-library-dialog.test.tsx` (thêm `routerMock()`)
- Modify: `apps/web/src/components/vocab/vocab-hub.test.tsx`
- Create: `apps/web/src/components/vocab/vocab-group-detail.test.tsx`

## Tasks & Steps

### Task 2.1 — Tách hook `useVocabCopyLink` & thêm callback `onGroupDeleted` cho `VocabGroupManagerModal`
- **Goal:** Hợp nhất trạng thái copy link bộ từ và link nhóm từ vựng vào 1 timer 2000ms và 1 vùng `aria-live="polite"` duy nhất; tự đóng & điều hướng khi xoá nhóm ngay trên trang chi tiết.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/use-vocab-copy-link.ts` (new: `VocabCopyTarget`, `VocabCopyLinkController`, `useVocabCopyLink`)
  - `apps/web/src/components/vocab/vocab-group-manager-modal.tsx` (`VocabGroupManagerModalProps`, `handleDelete` lines 12-16, 241-254)
- **Steps:**
  1. Tạo `apps/web/src/components/vocab/use-vocab-copy-link.ts`:
     - Định nghĩa `VocabCopyTarget = { kind: "deck" | "group"; id: string }` và `VocabCopyLinkController` với `copiedTarget`, `copyLiveStatus`, `clearCopyFeedback`, `clearIfMatches`, `copyDeckLink`, `copyGroupLink`.
     - Dùng chung helper nội bộ `copyUrl({ kind, id, url, invalidUrlMsg, successToast, liveMsg })` với `COPY_FEEDBACK_DURATION_MS = 2000`, `copySeqRef`, `copyResetTimerRef`, `mountedRef`, `copiedTargetRef`.
     - `copyDeckLink`: gọi `buildStudentVocabDeckUrl(deck.id)`, giữ nguyên chuỗi toast/live status/error của #1148 (`Đã sao chép link bộ từ "${deck.title}".`, `"Không thể tạo link cho bộ từ vựng này."`, `"Trình duyệt không cho phép sao chép tự động."`).
     - `copyGroupLink`: gọi `buildStudentVocabGroupUrl(group.id)`, toast `Đã sao chép link nhóm "${group.name}".`, live status `` `Đã sao chép link nhóm ${group.name}.` ``, lỗi URL `"Không thể tạo link cho nhóm từ vựng này."`, lỗi clipboard `"Trình duyệt không cho phép sao chép tự động."`.
  2. Trong `apps/web/src/components/vocab/vocab-group-manager-modal.tsx`, thêm `onGroupDeleted?: (groupId: string) => void` vào `VocabGroupManagerModalProps` và gọi `onGroupDeleted?.(group.id)` trong nhánh `result.kind === "refreshed"` của `handleDelete`.
- **Success criteria:** Hook sạch typecheck, hỗ trợ cả `deck` lẫn `group`, đảm bảo chỉ 1 nút hiển thị `"Đã sao chép"` tại một thời điểm.
- **Verify:** `pnpm --filter web check-types` (hoặc `VITE_SERVER_URL=http://localhost:8000 pnpm check-types` sau Task 2.4) exits 0.

### Task 2.2 — Mở rộng `VocabDeckList` với H1 `"Xem chi tiết"`, nút `"Sao chép link"` nhóm & chế độ `lockedGroupId`
- **Goal:** Header mỗi thư mục có tên hiển thị `"Xem chi tiết"` (H1) và `"Sao chép link"` (chỉ khi `folder.decks.some(hasClassId)`), đồng thời `VocabDeckList` hỗ trợ chế độ `lockedGroupId` cho trang chi tiết nhóm mà không làm gãy bất kỳ selector/test #1148 & #1164 nào.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-deck-list.tsx` (`VocabDeckList`, `VocabDeckListProps`, lines 225-228, 361-460, 567-645, 1052-1178, 1221-1455, 1678-1684)
  - `apps/web/src/components/vocab/vocab-library-dialog.test.tsx` (top of file: mock `@tanstack/react-router`)
- **Steps:**
  1. Thêm `vi.mock("@tanstack/react-router", async () => (await import("@/test/router-mock")).routerMock());` vào đầu `apps/web/src/components/vocab/vocab-library-dialog.test.tsx` trước khi `VocabDeckList` import `Link`.
  2. Trong `apps/web/src/components/vocab/vocab-deck-list.tsx` và `apps/web/src/components/vocab/vocab-deck-folders.ts`:
     - Export helper `hasClassId = (deck: Pick<KernelVocabDeckRow, "classId">) => typeof deck.classId === "string" && deck.classId.trim().length > 0;` và `resolveTeacherVocabSourceScope(scopedDecks, classes, sourceFilter, defaultSourceFilter)` (trả về `{ independentCount, classDeckCount, sourceOptions, effectiveSourceFilter, decks }`) trong `vocab-deck-folders.ts`, dùng chung tại cả `VocabDeckList` lẫn `VocabGroupDetail` để fallback `?source=` stale luôn khớp 100% (khi `includeAllFirst` / `defaultSourceFilter === "all"` thì luôn có option `"all"` trong `sourceOptions` kể cả khi `classDeckCount === 0`, tránh rớt sai về `"independent"`). Thêm unit test cho helper này trong `vocab-deck-folders.test.ts`.
     - Mở rộng `VocabDeckList` nhận props `{ classId = null, lockedGroupId = null, sourceFilter: controlledSourceFilter, onSourceFilterChange, defaultSourceFilter, copyController }: VocabDeckListProps`.
     - Thay state copy nội bộ bằng `const internalCopy = useVocabCopyLink(); const copy = copyController ?? internalCopy;`. Giữ duy nhất 1 `<div aria-live="polite" className="sr-only" data-testid="vocab-copy-live-status">{copy.copyLiveStatus}</div>`, đồng thời **gỡ `aria-live="polite"` khỏi `<span data-testid="vocab-deck-group-filter-count">`** (giữ nguyên `data-testid` và nội dung `"Hiển thị X / Y bộ từ"`) để toàn trang luôn giữ đúng 1 vùng `aria-live="polite"`.
     - Đồng bộ `clearIfMatches("deck", deletedId)` khi xoá deck; thêm `useEffect` dọn `copy.clearCopyFeedback()` nếu `copy.copiedTarget` là `"group"` mà trong phạm vi hiện tại không còn deck gắn lớp nào thuộc nhóm đó (hoặc là `"deck"` mà deck không còn trong `filteredDecks` với `hasClassId`).
     - Gom cập nhật nguồn qua helper `updateSourceFilter(next)` (gọi `onSourceFilterChange?.(next)` hoặc `setInternalSourceFilter(next)` khi uncontrolled) và dùng `updateSourceFilter` tại `<Select onChange>`, `handleClearFilters` (reset về `resolvedDefaultSource`), và nút `vocab-deck-show-class-decks`.
     - Khi `isLockedGroup = typeof lockedGroupId === "string" && lockedGroupId.trim().length > 0`:
       - `allScopedDecks` lọc thêm `deck.groupId === lockedGroupId` trước khi gọi `resolveTeacherVocabSourceScope(..., "all")`.
       - `resolvedDefaultSource = defaultSourceFilter ?? (isLockedGroup ? "all" : "independent")`.
       - Cập nhật `hasActiveFilter = (!isLockedGroup && effectiveGroupFilter !== "all") || (isHubMode && effectiveSourceFilter !== resolvedDefaultSource)` và `showGroupFilter = !isLockedGroup && decks.length > 0 && ...` (không bao giờ coi `lockedGroupId` là active filter ở trạng thái mặc định).
       - Ẩn nút `"Quản lý nhóm"` (`vocab-manage-groups-btn`) và ẩn nút `"Thêm từ thư viện"` (`vocab-add-from-library`) trên toolbar; giữ `"Import CSV"` và `"Tạo bộ từ"` (truyền `lockedGroupId` vào `openCreateModal`).
       - Khóa `effectiveGroupFilter = lockedGroupId`.
       - Trong `useEffect` reset state (line 684), phụ thuộc `[targetClassId, lockedGroupId]` và reset sạch `collapsedFolders`, `selectedDeckIds`, `bulkMoveOpen`, `bulkMoveError`, `createOpen`, `renamingDeck`, `editingDeckId`, `suggestingDeck`, `deletingDeck`.
       - Bỏ qua nhánh `allScopedDecks.length === 0` kiểu `<p>` trơn và bỏ qua nhánh `vocab-deck-source-empty` khi `isLockedGroup` bật: thay vào đó, nếu `allScopedDecks.length === 0` thì render empty state `"Nhóm này chưa có bộ từ vựng nào."` + nút `vocab-empty-group-add-deck` (`+ Thêm bộ từ vào nhóm này`); nếu `filteredDecks.length === 0` thì render `"Không có bộ từ nào khớp bộ lọc nguồn đã chọn."` + nút `"Xóa bộ lọc"` (khi `hasActiveFilter`) + `vocab-empty-group-add-deck`.
       - Khi `filteredDecks.length > 0` trong chế độ `isLockedGroup`: render khung danh sách phẳng `rounded-lg border border-border bg-card` với thanh tiêu đề select-all (`data-testid="vocab-group-detail-select-all"`, đếm `{filteredDecks.length} bộ từ · {totalWords} từ`) và danh sách `DeckListRow` (`groupName={null}`).
     - Trong chế độ thư mục thường (`!isLockedGroup`), ở header mỗi `folder` (quanh line 1306):
       - Nâng breakpoint từ `sm:flex-row sm:items-center sm:justify-between` lên `lg:flex-row lg:items-center lg:justify-between`, `sm:flex-1` → `lg:flex-1`, `sm:shrink-0 sm:pl-0` → `lg:shrink-0 lg:pl-0`.
       - Giữ nguyên nút toggle `vocab-folder-toggle-${folder.key}`.
       - Trong dải hành động bên phải, khi `!folder.isUngrouped && folder.groupId`:
         - Thêm `<Link to="/vocab/groups/$groupId" params={{ groupId: folder.groupId }} search={detailSearch} data-testid={`vocab-folder-detail-${folder.groupId}`} aria-label={`Xem chi tiết nhóm ${folder.name}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>Xem chi tiết <ChevronRight aria-hidden="true" className="size-3.5" /></Link>`, với `detailSearch = !isHubMode && targetClassId ? { classId: targetClassId } : isHubMode && (effectiveSourceFilter === "all-classes" || effectiveSourceFilter.startsWith("class:")) ? { source: effectiveSourceFilter } : {}`.
         - Nếu `folder.decks.some(hasClassId)`: thêm `<Button type="button" size="sm" variant="secondary" data-testid={`vocab-folder-copy-link-${folder.groupId}`} aria-label={isFolderCopied ? \`Đã sao chép link nhóm ${folder.name}\` : \`Sao chép link nhóm ${folder.name}\`} onClick={() => void copy.copyGroupLink({ id: folder.groupId, name: folder.name })}>{isFolderCopied ? <Check ... /> : <Link2 ... />}{isFolderCopied ? "Đã sao chép" : "Sao chép link"}</Button>`.
       - Giữ nguyên `+ Thêm bộ từ`, `Đổi tên`, `Xoá`.
- **Success criteria:** Toàn bộ test #1148, #1164 và `vocab-library-dialog.test.tsx` vẫn pass; nút `"Sao chép link"` nhóm chỉ hiện khi `folder.decks.some(hasClassId)` và copy đúng URL.
- **Verify:** `pnpm --filter web test -- src/components/vocab/vocab-library-dialog.test.tsx src/components/vocab/vocab-hub.test.tsx` exits 0.

### Task 2.3 — Tạo `VocabGroupDetail`, route `/vocab/groups/$groupId` & Test TDD
- **Goal:** Giáo viên bấm `"Xem chi tiết"` hoặc truy cập trực tiếp `/teacher/vocab/groups/$groupId` xem/quản lý trọn vẹn nhóm, lọc nguồn, sao chép link, đổi tên/xoá nhóm và quay lại đúng ngữ cảnh Hub hoặc Lớp.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-group-detail.tsx` (`validateVocabGroupDetailSearch`, `VocabGroupDetail`)
  - `apps/web/src/routes/_auth/vocab/groups/$groupId.tsx` (`Route`, `validateVocabGroupDetailSearch`)
  - `apps/web/src/components/vocab/vocab-hub.test.tsx`
  - `apps/web/src/components/vocab/vocab-group-detail.test.tsx`
- **Steps:**
  1. Tạo `apps/web/src/components/vocab/vocab-group-detail.tsx`:
     - Export `validateVocabGroupDetailSearch(input: Record<string, unknown> = {}): VocabGroupDetailSearch`: sanitize `classId` (reject control/Bidi, `.`, `..`, `/`, `\`, whitespace, len > 200) và allowlist `source` (`"all" | "independent" | "all-classes"` hoặc `class:<safeId>` tổng len ≤ 200).
     - Trong `VocabGroupDetail`:
       - Tìm `group = data.vocabGroups.find((g) => g.id === groupId)`.
       - Tìm `scopedClass = search.classId ? (data.classes.find((c) => c.id === search.classId) ?? null) : null`. Nếu `search.classId` có giá trị mà không tìm thấy trong `data.classes`, tự động fallback về `scopedClass = null` (Hub mode mặc định `"all"`), hiển thị notice nhẹ `data-testid="vocab-group-detail-stale-class-notice"`. Mọi back-link (ở cả normal và `not-found`) **chỉ dùng `scopedClass` đã xác thực**, không bao giờ dùng `search.classId` thô.
       - Quản lý state `deletingRedirect`: nếu đang chuyển trang sau khi xoá nhóm thành công, render card chuyển hướng gọn (không nháy `vocab-group-detail-not-found`).
       - Nếu `!group`: render card `data-testid="vocab-group-detail-not-found"` kèm `<Link>` quay lại (`/classes/$classId?tab=vocab` khi có `scopedClass`, ngược lại `/vocab`).
       - Khi có `group`: dùng `useVocabCopyLink()`, gọi `resolveTeacherVocabSourceScope(groupScopedBaseDecks, data.classes, search.source ?? "all", "all")` để lấy đúng `effectiveSourceFilter` và `scopedGroupDecks` (đồng bộ 100% với `<VocabDeckList>` kể cả khi `?source=` stale), tính `totalWords` và `canCopyGroupLink = scopedGroupDecks.some(hasClassId)`.
       - Render back-link (`data-testid="vocab-group-detail-back"`), `PageHead` với `kicker`, `title={group.name}`, `action` gồm nút `"Sao chép link"` (`data-testid="vocab-group-detail-copy-link"` khi `canCopyGroupLink`), `"Đổi tên"` (`vocab-group-detail-rename`), `"Xoá"` (`vocab-group-detail-delete`), `<VocabDeckList key={group.id} classId={scopedClass?.id ?? null} lockedGroupId={group.id} sourceFilter={scopedClass ? undefined : effectiveSourceFilter} onSourceFilterChange={...} defaultSourceFilter="all" copyController={copyController} />`, và `<VocabGroupManagerModal ... onGroupDeleted={(deletedId) => { if (deletedId === group.id) { setDeletingRedirect(true); copyController.clearIfMatches("group", deletedId); setGroupManagerOpen(false); navigate(... { replace: true } về lớp hoặc /vocab); } }} />`.
  2. Tạo `apps/web/src/routes/_auth/vocab/groups/$groupId.tsx`: **chỉ export `Route` và `validateVocabGroupDetailSearch`** (không export component để tuân thủ `code-splitting-guard.test.ts`).
  3. Viết unit test đầy đủ trong `vocab-hub.test.tsx` (folder header `"Xem chi tiết"` + `"Sao chép link"` ẩn/hiện theo `classId`, mutual exclusion với deck copy, clipboard fail, 2000ms timer reset) và `vocab-group-detail.test.tsx` (default `"all"`, `?source=independent` ẩn copy link, stale `?source=class:missing` fallback về `"all"` đồng nhất với `PageHead`, `?classId=` valid & stale fallback ở cả normal và not-found, not-found, delete group đóng modal & redirect không nháy not-found, bulk move, ẩn `"Thêm từ thư viện"` & `"Quản lý nhóm"`, đúng 1 `aria-live="polite"`, `validateVocabGroupDetailSearch`).
  4. Chạy `pnpm --filter web build` để cập nhật `apps/web/src/routeTree.gen.ts`.
- **Success criteria:** Build sinh route tree thành công; `code-splitting-guard.test.ts` và `routes-matcher.test.ts` (kèm drift guard `$groupId`) và toàn bộ test vocab web pass.
- **Verify:** `pnpm --filter web build && pnpm --filter web test -- src/components/vocab/vocab-deck-folders.test.ts src/components/vocab/vocab-hub.test.tsx src/components/vocab/vocab-group-detail.test.tsx src/components/vocab/vocab-library-dialog.test.tsx src/routes/code-splitting-guard.test.ts src/routes-matcher.test.ts` exits 0.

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
