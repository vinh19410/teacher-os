---
title: "Gán cả nhóm bộ từ vựng cho lớp học & hiển thị theo nhóm phía học viên"
description: "Cho phép giáo viên gán trọn nhóm bộ từ vựng tự tạo (vocab_group) và trọn khóa Thư viện hệ thống (vocab_library_course, tự gom nhóm theo tên khóa) vào lớp học từ cả hai chiều (/classes/$classId và /vocab, /vocab/groups/$groupId), bỏ qua bộ từ đã có theo provenance, và giữ hiển thị gọn theo nhóm phía học viên."
status: in-progress
priority: P1
effort: "6h"
issue: 1182
branch: vinh19410/feat-assign-vocab-group
tags: [feature, fullstack, web, student-portal, server, api, advice]
created: 2026-12-06
---

# Gán cả nhóm bộ từ vựng cho lớp học & hiển thị theo nhóm phía học viên

## Overview

Nâng cấp luồng gán từ vựng vào lớp học cho phép giáo viên chọn và gán **cả nhóm bộ từ vựng** (cả nhóm tự tạo `vocab_group` lẫn khóa `vocab_library_course` trong Thư viện hệ thống) với **0 DB migration** và **0 phá vỡ tương thích ngược**:
- **API & Contracts (`packages/api`, `apps/server`):** Mở rộng `POST /api/kernel/vocab/decks/clone` và `POST /api/kernel/vocab-library/clone` với cờ opt-in `skipDuplicates` (khớp canonical provenance chia chunk `<= 45` cho D1 + intra-batch dedup, không tạo `vocab_group` rỗng khi `updated === 0`) và `groupByCourse` cho thư viện (tự tìm/tạo `vocab_group` theo tên khóa, chunked insert 6 từ/statement, deterministic `createdAt`).
- **Giáo viên 2 chiều (`apps/web`):**
  1. Từ `/vocab` và `/vocab/groups/$groupId`: thêm nút `"Gán vào lớp"` mở `VocabAssignGroupToClassModal` (tách bucket theo từng nguồn tránh nhân đôi, xem trước số bộ mới/đã có/oversized, tự chia lượt >500 statements, recovery khi partial failure/`outcome-unknown`).
  2. Trong `/classes/$classId` tab Từ vựng (`VocabLibraryDialog` + `VocabTeacherDecksTab`): mặc định nguồn `"Ngân hàng riêng"`, gom nhóm đóng/mở với checkbox 3 trạng thái chọn cả nhóm 1 click, thêm nút `"Chọn cả khóa"` & checkbox `"Gom vào nhóm <Tên khóa>"` trên tab Thư viện, auto-batch >500 từ cho cả 2 tab, khóa checkbox bộ đã tồn tại ở đích.
- **Học viên (`apps/student`):** Giữ học tại `/practice/vocabulary` và `/practice/vocabulary/groups/$groupId`; bổ sung preview cap `FOLDER_OVERVIEW_PREVIEW_LIMIT = 8` trên `/practice/vocabulary` khi không lọc để tránh trang dài ~12.000px khi giáo viên gán khóa 120–130 bộ, kèm link `"Xem tất cả N bộ từ"` sang `/practice/vocabulary/groups/$groupId`.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. `packages/api/src/contracts.ts` + `vocab-contracts.test.ts` + `apps/web/src/lib/data-actions.ts`: đồng bộ `.strict()` cho `skipDuplicates` và `groupByCourse`.
  2. `apps/server/src/routes/vocab-library.ts` + `vocab-teacher.ts` (+ tests): `skipDuplicates` với canonical provenance + intra-batch dedup (chunk `<= 45` trên D1), `groupByCourse` (tìm/tạo nhóm theo tên khóa chỉ khi có deck cần clone, chunk 6 từ/statement, TOCTOU-safe subquery).
  3. `apps/web`: `vocab-deck-folders.ts` (`isVocabDeckAlreadyInTarget`, `resolveGroupSourceBuckets`, `pickDefaultGroupSourceKey`), `VocabAssignGroupToClassModal`, tích hợp vào `VocabDeckList` & `VocabGroupDetail`, nâng cấp `VocabLibraryDialog` & `VocabTeacherDecksTab` (default `"Ngân hàng riêng"` ở class mode, folder checkbox 3 trạng thái, `"Chọn cả khóa"`, `groupByCourse`, unified auto-batch, disable checkbox bộ đã có).
  4. `apps/student`: preview cap `FOLDER_OVERVIEW_PREVIEW_LIMIT = 8` trên `/practice/vocabulary` khi `!hasActiveFilter` và `folder.decks.length > 8`.
  5. QA, Docs & `--both --ship --advice`: E2E mục tiêu (`vocab-teacher-deck-clone.spec.ts`, `vocab-library-clone.spec.ts`, `vocab-deck-groups.spec.ts`) + POT 4 viewport Light/Dark, full gates, `design:compare`, `code-reviewer`, `DESIGN.md` & `docs/codebase-summary.md`, Stage 1 Beta (`develop`) → hand-back hỏi user trước Stage 2 Stable (`main`) do `origin/develop` có 3 commit ngoài phạm vi.
- **Explicit Non-Goals:**
  - Không đổi DB schema hoặc tạo Drizzle migration mới.
  - Không thêm tab từ vựng mới trên trang chi tiết lớp học viên (`/classes/$classId`).
  - Không đổi `vocabDeck.sourceDeckId` sang root ancestor khi insert (giữ nguyên `srcDeck.id` cho provenance contract).
  - Không thêm MCP tool mới; không chạy full E2E suite ở local (`AGENTS.md`).

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Mở rộng contracts & server API (`skipDuplicates` canonical dedup + `groupByCourse`) an toàn D1 (<100 bind vars) | P1 |
| 2 | Thêm modal `"Gán vào lớp"` (`VocabAssignGroupToClassModal`) tại `/vocab` và `/vocab/groups/$groupId` | P1 |
| 3 | Nâng cấp `VocabLibraryDialog` & `VocabTeacherDecksTab` hỗ trợ chọn cả nhóm / cả khóa 1 click & tự chia batch | P1 |
| 4 | Bảo vệ trang `/practice/vocabulary` học viên khỏi danh sách quá dài khi gán khóa 120–130 bộ (preview 8 bộ + xem chi tiết) | P1 |
| 5 | Đạt 100% local gates, targeted E2E + POT, review, docs, Stage 1 Beta & Stage 2 Stable (sau xác nhận scope promote) | P1 |

## Architecture & Invariants

```mermaid
flowchart TD
    Hub["/vocab & /vocab/groups/$groupId (Gán vào lớp)"] --> AssignModal["VocabAssignGroupToClassModal (1 source bucket)"]
    ClassTab["/classes/$classId Tab Từ vựng (VocabLibraryDialog)"] --> TeacherTab["VocabTeacherDecksTab (folders + tri-state + default Ngân hàng riêng)"]
    ClassTab --> LibTab["Thư viện hệ thống (Chọn cả khóa + groupByCourse)"]
    AssignModal --> TeacherClone["POST /api/kernel/vocab/decks/clone (skipDuplicates=true)"]
    TeacherTab --> TeacherClone
    LibTab --> LibClone["POST /api/kernel/vocab-library/clone (groupByCourse, skipDuplicates=true)"]
    TeacherClone --> DB["vocab_group + vocab_deck (group_id, source_deck_id, source_library_deck_id)"]
    LibClone --> DB
    DB --> StudentOverview["/practice/vocabulary (folders + preview cap 8 -> Xem tất cả)"]
    StudentOverview --> StudentGroup["/practice/vocabulary/groups/$groupId"]
```

- **Canonical provenance predicate (dùng chung client & server):** Bộ `dst` ở đích `(orgId, targetClassId)` trùng với `src` khi `dst.sourceDeckId === src.id`, HOẶC `src.sourceDeckId != null && (dst.id === src.sourceDeckId || dst.sourceDeckId === src.sourceDeckId)`, HOẶC `src.sourceLibraryDeckId != null && dst.sourceLibraryDeckId === src.sourceLibraryDeckId`.
- **D1 bind-variable safety:** Insert `vocab_word` tối đa `6` dòng/statement; truy vấn `inArray` tối đa `45` ID/lượt; không tạo `vocab_group` rỗng khi `updated === 0`.
- **Single `[aria-live="polite"]`:** Bảo toàn đúng 1 vùng `aria-live="polite"` trên `VocabGroupDetail` và `VocabOverviewContent` (chỉ mount `VocabAssignGroupToClassModal` bên trong `<Modal open>` trả `null` khi đóng).

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Contracts & Server APIs](./phase-01-contracts-and-server-apis.md) | Completed |
| 2 | [Phase 2: Assign Group Modal & Hub/Detail Entry](./phase-02-assign-group-modal-and-hub-entry.md) | Completed |
| 3 | [Phase 3: Library Dialog & Teacher Group Picker Upgrades](./phase-03-library-dialog-and-teacher-groups.md) | Completed |
| 4 | [Phase 4: Student Overview Large-Folder Preview Guard](./phase-04-student-overview-large-folder-guard.md) | Completed |
| 5 | [Phase 5: QA Gates, E2E, Visual Audit & Dual-Stage Ship](./phase-05-qa-e2e-visual-audit-and-dual-ship.md) | In Progress |

## Validation Log

### Session — 2026-12-06 (User Decisions via `ask_question`)
1. **A1 (Cả 2 chiều gán):** Nâng cấp cả `VocabLibraryDialog` trong Lớp học lẫn nút `"Gán vào lớp"` từ `/vocab` & `/vocab/groups/$groupId`.
2. **A2 (Cả nhóm tự tạo & Khóa Thư viện hệ thống):** Nhóm tự tạo giữ nguyên `groupId`; Khóa Thư viện hỗ trợ chọn/gán cả khóa (auto-batch >500 từ) và tự tìm/tạo `vocab_group` theo tên khóa (`groupByCourse`).
3. **A3 (Chống trùng thông minh):** Opt-in `skipDuplicates: true` bỏ qua bộ đã có trong lớp theo provenance, giữ nguyên tương thích ngược khi bỏ qua cờ.
4. **A4 (Student UI):** Giữ học viên tại `/practice/vocabulary` & `/practice/vocabulary/groups/$groupId` (không thêm tab vào `/classes/$classId` học viên).

### Session — 2026-12-06 (`kongming` Checkpoint 1 — Investigation & Design Review)
- **Verdict:** **Conditional-Go** — bổ sung 5 điểm hardening: (1) disable checkbox bộ đã có trong `VocabLibraryDialog` cho nhất quán với `skipDuplicates: true`; (2) canonical provenance + intra-batch dedup với chunk `<= 45` trên D1; (3) preview cap `8` bộ/folder trên `/practice/vocabulary` khi `!hasActiveFilter`; (4) request sequence guard `decksReqSeqRef` cho `"Chọn cả khóa"` + `refresh()` khi `outcome-unknown`; (5) kiểm soát reflow 320px/375px và single `aria-live="polite"`.
- **Runtime note:** `kongming` chạy trên model mặc định của runtime (`inherit`), không pin model `fable`/`gpt-6-astra`.

### Session — 2026-12-06 (`kongming` Checkpoint 2 — Plan & Red-Team Gate)
- **Verdict:** **Conditional-Go → Cleared** — đã đồng bộ atomic `db.batch` `vocabGroup` + Unicode-safe slice + `MAX_CLONE_WORD_INSERT_CHUNK = 6` + topological `batchDeckIdSet` trong `phase-01`, và `useEffect` prune `selectedDecks` + reset `sourceFilter` theo `targetClassId` + điều kiện badge `"Đã đủ..."` trong `phase-03`.
- **Runtime note:** `kongming` chạy trên model mặc định của runtime (`inherit`).

## Red Team Review

### Session — 2026-12-06
**Reviewers (2 parallel hostile lenses):** Security & D1 Reviewer (`410f285c`), Frontend & Contract Reviewer (`888f5228`).
**Findings (deduplicated):** 13 accepted (1 Critical, 5 High, 5 Medium, 2 Low), 0 rejected.

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | `VocabLibraryDialog` race condition giữa `loadDecks`, `loadCourses`, `selectedDecks` chia sẻ 2 tab & stale `existingLibraryDeckIds` | Critical | Accept | `phase-03` |
| 2 | `vocab-teacher.ts` query `vocabWord` & guard `422` chạy TRƯỚC dedup; thiếu self-target `(srcDeck.classId ?? null) === classId` & thứ tự intra-batch cha→con xác định | High | Accept | `phase-01` |
| 3 | `vocab-teacher.ts` gộp `srcParentIds` (`id IN` + `sourceDeckId IN`) vào 1 `OR` chạm 92/100 bind vars D1 | High | Accept | `phase-01` |
| 4 | Mâu thuẫn Phase 3 về `oversized` library deck: checkbox `disabled` không thể trigger `vocab-library-cap-warning` | High | Accept | `phase-03` |
| 5 | Bỏ sót test updates ở `vocab-library-dialog.test.tsx:601,784,831-1001` & `vocab-teacher-deck-clone.spec.ts:319-349` | High | Accept | `phase-03`, `phase-05` |
| 6 | `VocabAssignGroupToClassModal` stale `targetClassId` khi đổi nguồn, thiếu xử lý `initialSource="all-classes"`, thiếu `initialSource` từ `VocabGroupDetail ?classId=` | High | Accept | `phase-02` |
| 7 | `vocab-library.ts` multi-course `groupByCourse` dễ để lại nhóm rỗng nếu batch fail & UTF-16 `.slice(0, 100)` + tên rỗng | Medium | Accept | `phase-01` |
| 8 | `vocab-library.ts` guardrail giữ single-row `vocabDeck` insert & `MAX_CLONE_WORD_INSERT_CHUNK = 6` | Medium | Accept | `phase-01` |
| 9 | `VocabLibraryDialog` thiếu `refresh()` khi single-batch gặp `outcome-unknown`, thiếu prune `selectedDecks` sau `refresh()`, thiếu nhánh `toast.info` khi `added === 0 && skipped > 0` | Medium | Accept | `phase-03` |
| 10 | `VocabTeacherDecksTab` thiếu wording `"Đã đủ trong hub"`, fallback `effectiveSourceFilter` về `defaultSourceFilter`, checkbox sibling ngoài `<button>` | Medium | Accept | `phase-03` |
| 11 | Student preview cap dùng `expandedFolderKeys` cho mọi folder thiếu `groupId`/`courseId` & đặt footer trong `{isExpanded}` | Medium | Accept | `phase-04` |
| 12 | `VocabAssignGroupToClassModal` phân loại `alreadyInTarget` trước `oversized` & lọc non-bucket filter ở `pickDefaultGroupSourceKey` | Low | Accept | `phase-02` |
| 13 | `VocabLibraryDialog` disable `"Chọn"` / `"Chọn cả khóa"` khi `coursesLoading || submitting` | Low | Accept | `phase-03` |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01`..`phase-05`.
- Unresolved contradictions: 0.

## Success Criteria

- [x] Toàn bộ `pnpm exec biome check .`, `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`, `pnpm test`, `VITE_STUDENT_PRACTICE_ENABLED=false pnpm --filter student build`, và `pnpm design:compare` pass 100%.
- [x] E2E mục tiêu (`vocab-teacher-deck-clone.spec.ts`, `vocab-library-clone.spec.ts`, `vocab-deck-groups.spec.ts`) pass với port override `8100..8105`, sạch overflow 4 viewport Light/Dark.
- [x] Local `code-reviewer` + các checkpoint `kongming` hoàn tất; `DESIGN.md` & `docs/codebase-summary.md` được cập nhật.
- [ ] Stage 1 (Beta `develop`: PR + review + merge + CI & Deploy Staging green) hoàn tất; bàn giao `enter_plan_mode` hỏi user xử lý 3 commit ngoài phạm vi trên `origin/develop` trước Stage 2 Stable (`main`), sau đó hoàn tất Stable PR + CI/Prod Deploy + POT comment lên GitHub issue.

<!-- slug: assign-vocab-group-to-class -->
