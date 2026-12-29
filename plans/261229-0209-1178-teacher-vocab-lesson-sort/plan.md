---
title: "Sort teacher vocab decks by class and lesson order (#1178)"
description: "Sort teacher vocabulary deck lists in apps/web by source/class (independent first, natural Vietnamese class name + classId tie-breaker) then compareVocabDecksByLesson across /vocab, class vocab tab, /vocab/groups/$groupId, folders including 'Chưa phân nhóm', and the 'Bộ từ đã tạo' tab."
status: completed
priority: P1
effort: "1.5h"
tags: [bugfix, vocab, web, tdd]
created: 2026-12-29
---

# Sort teacher vocab decks by class and lesson order (#1178)

## Overview

Phía học viên (`/practice/vocabulary`) đã hoàn tất ở #1272 với hàm dùng chung `packages/api/src/lib/vocab-sort.ts` (`compareVocabDecksByLesson`). Phía giáo viên (`apps/web`) vẫn hiển thị bộ từ theo thứ tự `createdAt ASC, id ASC` từ `apps/server/src/routes/snapshot.ts`, và `apps/web/src/lib/repos/kernel.ts` vá `snapshot.vocabDecks` tại chỗ khi sửa metadata (`title`, `lessonNumber`) mà không refetch.

Plan này bổ sung sắp xếp phía client tại `apps/web/src/components/vocab/`:
1. Thêm `compareTeacherVocabDecks` và `sortTeacherVocabDecks` trong `apps/web/src/components/vocab/vocab-deck-folders.ts`.
2. Áp dụng sắp xếp ở cả hai nhánh (`!isHubMode` và `isHubMode`) của `resolveTeacherVocabSourceScope`, trong `groupTeacherVocabDecks(..., classNameById?)`, trong `resolveGroupSourceBuckets`, và trong `VocabTeacherDecksTab`.
3. Đồng bộ `VI_NUMERIC_COLLATOR` + tie-breaker `id`/`key` cho danh sách lớp trong `resolveTeacherVocabSourceScope`, `resolveGroupSourceBuckets`, và `VocabTeacherDecksTab`.
4. Kiểm chứng bằng unit test helper + component DOM-order test trên `/vocab`, `/classes/$classId`, `/vocab/groups/$groupId`, và tab `"Bộ từ đã tạo"`.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | `/vocab` và tab Từ vựng trong `/classes/$classId` xếp theo nguồn/lớp rồi theo `compareVocabDecksByLesson` (Buổi 2 trước Buổi 10, không có buổi xếp cuối) | P1 |
| 2 | Bên trong từng thư mục (kể cả `"Chưa phân nhóm"`), `/vocab/groups/$groupId` (locked group phẳng cả hub lẫn `?classId=`), `resolveGroupSourceBuckets` và tab `"Bộ từ đã tạo"` áp dụng cùng quy tắc | P1 |
| 3 | Unit test và component test xác nhận thứ tự phía giáo viên, bao gồm re-order ngay khi sửa `lessonNumber` | P1 |

## Advisor Scope Lock

- Locked Scope:
  - `apps/web/src/components/vocab/vocab-deck-folders.ts`
  - `apps/web/src/components/vocab/vocab-deck-list.tsx`
  - `apps/web/src/components/vocab/vocab-teacher-decks-tab.tsx`
  - `apps/web/src/components/vocab/vocab-deck-folders.test.ts`
  - `apps/web/src/components/vocab/vocab-hub.test.tsx`
  - `apps/web/src/components/vocab/vocab-group-detail.test.tsx`
  - `apps/web/src/components/vocab/vocab-library-dialog.test.tsx`
  - `DESIGN.md`, `CHANGELOG.md`, plan + journal files.
- Explicit Non-Goals:
  - Không sửa `apps/server/src/routes/snapshot.ts` (giữ canonical order `createdAt ASC, id ASC`).
  - Không sửa `packages/api/src/lib/vocab-sort.ts` (bảo toàn contract #1272 đang chạy production phía học viên).
  - Không sửa `apps/web/src/components/vocab/vocab-progress-student-detail.tsx` (tab "Tiến độ" chủ đích xếp `dueToday DESC`).
  - Không đổi thứ tự thư mục (`vocabGroups`) hay tab `"Thư viện hệ thống"`.
  - Không chạy full E2E suite ở local (`AGENTS.md`).
- Pre-plan `kongming` receipt: `a43fc5a0-07eb-41db-98e9-a49ea8d45b24` (Go).

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Helpers and UI sorting (TDD)](./phase-01-vocab-sort-helpers-and-ui.md) | Completed |
| 2 | [Phase 2: Docs, review, and ship beta](./phase-02-tests-docs-and-ship-beta.md) | Completed |

## Success Criteria

- [x] `/vocab` và tab Từ vựng trong trang lớp xếp bộ độc lập trước, sau đó theo tên lớp tự nhiên tiếng Việt (tie-break `classId`), rồi theo thứ tự buổi (Buổi 2 đứng trước Buổi 10; bộ không có buổi xếp cuối).
- [x] Trong từng thư mục (kể cả `"Chưa phân nhóm"`), chế độ locked group phẳng (`/vocab/groups/$groupId` cả hub lẫn `?classId=`), `VocabAssignGroupToClassModal` source buckets, và tab `"Bộ từ đã tạo"` áp dụng cùng quy tắc.
- [x] Sửa `lessonNumber` qua modal sửa bộ từ cập nhật lại thứ tự DOM ngay lập tức mà không cần tải lại trang.
- [x] Unit test và component test vocab xanh 100%, `pnpm --filter @teacher-os/api exec vitest run src/lib/vocab-sort.test.ts`, `pnpm --filter web test`, `pnpm check-types`, và `pnpm exec biome check .` đều exit 0.
- [ ] Beta PR merge vào `develop`, `CI` và `Deploy Staging` xanh, và đã đăng comment POT lên issue #1178.

<!-- slug: 1178-teacher-vocab-lesson-sort -->
