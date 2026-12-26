---
phase: 3
title: "Phase 3: Library Dialog & Teacher Group Picker Upgrades"
status: completed
priority: P1
effort: "1.5h"
dependencies: [1, 2]
---

# Phase 3: Library Dialog & Teacher Group Picker Upgrades

## Goal
Nâng cấp `VocabTeacherDecksTab` (mặc định lọc `"Ngân hàng riêng"` ở chế độ lớp, gom nhóm đóng/mở kèm tri-state checkbox chọn cả nhóm 1 click, khóa checkbox bộ đã có theo canonical provenance) và `VocabLibraryDialog` (thêm nút `"Chọn cả khóa"`, checkbox `"Gom vào nhóm <Tên khóa>"`, sequence guard `decksReqSeqRef`, auto-batch >500 từ cho cả 2 tab, refresh khi `outcome-unknown`).

## Files to Create / Modify
- Modify: `apps/web/src/components/vocab/vocab-teacher-decks-tab.tsx`
- Modify: `apps/web/src/components/vocab/vocab-library-dialog.tsx`
- Modify: `apps/web/src/components/vocab/vocab-library-dialog.test.tsx`

## Tasks & Steps

### Task 3.1 — Nâng cấp `VocabTeacherDecksTab` gom nhóm 1 click, default `"Ngân hàng riêng"`, và khóa bộ đã có (TDD Red → Green)
- **Goal:** Khi giáo viên mở `"Bộ từ đã tạo"` trong lớp, ưu tiên lọc `"Ngân hàng riêng"` (nếu có), hiển thị các nhóm đóng/mở (mặc định mở) kèm checkbox chọn cả nhóm, khóa bộ đã có ở đích theo canonical provenance.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-library-dialog.test.tsx`
  - `apps/web/src/components/vocab/vocab-teacher-decks-tab.tsx` (`VocabTeacherDecksTab`)
- **Steps:**
  1. Cập nhật tests cũ trong `vocab-library-dialog.test.tsx` (lines 351–605, 601–604, 784–787, 831–1001): bổ sung `skipDuplicates: true` vào body clone assertions; kiểm tra mặc định `"independent"` ở class mode khi có bộ từ riêng, chuyển `vocab-teacher-source-filter` sang `"all"` / `"class:cl-2"` để xem lớp khác, kiểm tra `clear-filters` đưa về `defaultSourceFilter`, và viết thêm tests mới cho:
     - Folder sections `vocab-teacher-group-section-${key}` với tri-state checkbox `vocab-teacher-group-checkbox-${key}` chọn/bỏ chọn cả nhóm cộng dồn (không xoá nhóm khác), thu gọn/mở rộng folder `vocab-teacher-group-toggle-${key}`.
     - Canonical provenance matching (`isVocabDeckAlreadyInTarget`) gắn chip `"Đã có trong lớp"` + disable checkbox dòng + loại trừ khỏi chọn nhóm & chọn tất cả + badge `"Đã đủ trong lớp"` / `"Đã đủ trong hub"` khi cả nhóm đã có.
  2. Chạy `pnpm --filter web test -- src/components/vocab/vocab-library-dialog.test.tsx` xác nhận Red phase.
  3. Sửa `apps/web/src/components/vocab/vocab-teacher-decks-tab.tsx`:
     - Tính `defaultSourceFilter = !isHubMode && candidateDecks.some((d) => d.classId === null) ? "independent" : "all"`. Khởi tạo `useState(defaultSourceFilter)` và chỉ reset `sourceFilter` theo `defaultSourceFilter` khi `targetClassId` đổi (`useEffect(..., [targetClassId])`, không reset đè khi `vocabDecks` refetch nền), đồng thời fallback `effectiveSourceFilter` về `defaultSourceFilter` (nếu có trong `sourceOptions`, ngược lại `"all"`).
     - Đổi nhãn option `"independent"` thành `"Ngân hàng riêng"` (giữ badge dòng `"Riêng"`).
     - `hasActiveFilters` so `effectiveSourceFilter !== defaultSourceFilter`; `handleClearFilters` đưa về `defaultSourceFilter`.
     - Dùng `buildTargetVocabDeckProvenance` + `isVocabDeckAlreadyInTarget` để tính `alreadyInDestination`; loại trừ khỏi `selectableFilteredDecks` và disable checkbox từng dòng.
     - Nhóm `filteredDecks` bằng `groupTeacherVocabDecks(filteredDecks, vocabGroups)`: nếu `hasNamedGroups` thì render section có header tri-state checkbox (đặt là sibling ngoài `<button aria-expanded>`, không lồng trong `<button>`) + nút thu gọn/mở rộng (mặc định mở tất cả) + badge `"Đã đủ trong hub"` / `"Đã đủ trong lớp"` tính theo `section.decks.every((d) => alreadyInDestinationSet.has(d.id))` (không suy từ `selectableDecks.length === 0`); ngược lại render danh sách phẳng.
- **Success criteria:** Các test tab `"Bộ từ đã tạo"` pass 100%.
- **Verify:** `pnpm --filter web test -- src/components/vocab/vocab-library-dialog.test.tsx` exits 0.

### Task 3.2 — Nâng cấp `VocabLibraryDialog` (`"Chọn cả khóa"`, `groupByCourse`, sequence guard, unified multi-batch) (TDD Red → Green)
- **Goal:** Cho phép giáo viên chọn cả khóa thư viện 1 click (kể cả >500 từ / 120–130 bộ), gom nhóm theo tên khóa mặc định, khóa bài đã có ở đích, chống race condition với `decksReqSeqRef`, và thống nhất executor multi-batch (kể cả `outcome-unknown` refresh).
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-library-dialog.test.tsx`
  - `apps/web/src/components/vocab/vocab-library-dialog.tsx` (`VocabLibraryDialog`)
- **Steps:**
  1. Cập nhật tests cũ trong `vocab-library-dialog.test.tsx` (lines 227: payload có `groupByCourse: true, skipDuplicates: true`; lines 233–325: 300+200 từ auto-batch thành 2 lượt không hiện `vocab-library-cap-warning`, còn bộ 500 từ render checkbox `disabled` + `vocab-library-oversized-badge-*` và bị loại khỏi `"Chọn tất cả"`) và bổ sung tests mới:
     - `"Chọn cả khóa"` (`vocab-library-assign-course-${courseId}`) mở Step 2 + tự chọn toàn bộ bài chưa có, tự chia nhiều batch nếu >500 statements, hiện thông báo nếu 100% đã có ở đích.
     - Checkbox `vocab-library-group-by-course` mặc định bật (`groupByCourse: true`), bỏ tick gửi `groupByCourse: false`, reset lại `true` khi mở lại modal/đổi khóa.
     - Sequence guard: click khóa A (chậm) rồi Back / đổi tab / click khóa B (nhanh) không bị dữ liệu khóa A ghi đè hoặc ghi vào `selectedDecks` của tab teacher.
     - Disable checkbox bài đã có ở Step 2 và loại trừ khỏi `"Chọn tất cả"`.
     - Cả single-batch lẫn multi-batch ở 2 tab đều gọi `refresh()` khi gặp `outcome-unknown` và prune các deck đã có khỏi `selectedDecks`.
  2. Chạy `pnpm --filter web test -- src/components/vocab/vocab-library-dialog.test.tsx` xác nhận Red phase.
  3. Sửa `apps/web/src/components/vocab/vocab-library-dialog.tsx`:
     - Tách `coursesLoading`/`coursesError` (`coursesReqSeqRef`) khỏi `decksLoading`/`decksError` (`decksReqSeqRef`), giữ `activeTabRef`, `stepRef`, `existingLibraryDeckIdsRef` để guard stale closure; tăng `decksReqSeqRef.current += 1` trong `loadDecks`, `handleBackToCourses`, `handleTabChange`, và `useEffect([open])`.
     - Thêm `groupByCourse` state (mặc định `true`).
     - Cập nhật Step 1 card layout responsive `flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between` với cụm nút `flex-wrap`: `"Chọn"` và `"Chọn cả khóa"` (cả 2 disable khi `submitting || coursesLoading`, `"Chọn cả khóa"` disable thêm khi `course.deckCount === 0`).
     - Ở Step 2: thêm checkbox `vocab-library-group-by-course` (`Gom vào nhóm "${selectedCourse?.name}"`), disable checkbox bài `alreadyInTarget || oversized`, gắn badge `vocab-library-oversized-badge-${deck.id}` (`"Vượt 499 từ/bộ"`), nâng cấp `vocab-library-select-all` thành `"Chọn tất cả"` / `"Bỏ chọn tất cả"` trên các bài selectable (bỏ `handleSelectBatch` & `batchCapHint`).
     - Hợp nhất executor cho cả single-batch lẫn multi-batch ở cả 2 tab trên `splitVocabCloneBatches`, gửi `skipDuplicates: true` (+ `groupByCourse` cho tab `library`), luôn gọi `await refresh()` khi `doneDecks > 0 || res.kind === "outcome-unknown"`, dùng `res.updated ?? batch.deckIds.length`, xử lý `addedCount === 0 && skippedCount > 0` bằng `toast.info(...)`. Ngoài ra, bổ sung `useEffect` (khi `open && !submitting`) theo dõi `existingLibraryDeckIds` và tập deck đã có của tab `"teacher"` để tự động prune mọi ID đã có ở đích khỏi `selectedDecks` ngay khi snapshot mới render vào component (tránh đọc stale snapshot ngay sau `await refresh()`).
- **Success criteria:** Toàn bộ suite `vocab-library-dialog.test.tsx` pass 100%.
- **Verify:** `pnpm --filter web test -- src/components/vocab/vocab-library-dialog.test.tsx` exits 0 and prints all tests passed.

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
