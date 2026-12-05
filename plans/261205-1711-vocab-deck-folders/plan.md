---
title: "Gom nhóm bộ từ vựng theo thư mục cho Giáo viên & Học viên"
description: "Hiển thị và thao tác gom nhóm bộ từ vựng dạng thư mục (folder) đóng/mở cho cả Giáo viên (kèm bulk move và tạo nhanh theo nhóm) và Học viên (read-only theo nhóm giáo viên + khóa thư viện, chip lọc sync URL)."
status: completed
priority: P1
effort: "6h"
issue: 1164
branch: vinh19410/feat-vocab-folders
tags: [feature, frontend, backend, web, student-portal, api]
created: 2026-12-05
---

# Gom nhóm bộ từ vựng theo thư mục cho Giáo viên & Học viên

## Overview

Nâng cấp trải nghiệm tổ chức và hiển thị bộ từ vựng theo mô hình thư mục (folder) đóng/mở trên bảng `vocab_group` hiện có (0 DB migration) cho cả Giáo viên (`VocabDeckList` tại `/vocab` và `/classes/$classId` tab Từ vựng, kèm chọn nhiều bộ từ để chuyển thư mục hàng loạt qua `POST /api/kernel/vocab/decks/move-group` và tạo bộ từ điền sẵn nhóm) lẫn Học viên (`/practice/vocabulary` mục "Bộ từ đang học": read-only theo nhóm giáo viên + khóa học thư viện, thanh chip lọc `?g=`, nổi thư mục có từ đến hạn lên trên và giữ nguyên giao diện phẳng khi chưa có nhóm/khóa nào).

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. Tái sử dụng bảng `vocab_group` 1 cấp và cột `vocab_deck.group_id` hiện có (`packages/db/src/schema/vocab.ts:21-95`), không thêm DB migration; bảo toàn 100% tương thích với MCP tools và script `promote-vocab-prod.ts` / `import-vocab-prod.ts` / `dedup-vocab-group-prod.ts`.
  2. Mở rộng contracts (`packages/api/src/contracts.ts`) với `VOCAB_DECK_BULK_GROUP_MAX = 50`, `vocabDeckBulkGroupSchema`, `vocabDeckBulkGroupResponseSchema`, và bổ sung `groupId`/`groupName`/`courseId` (`.catch(null)`) trên `vocabOverviewDeckSchema` + `groupName` (`.catch(null)`) trên `vocabSuggestionItemSchema`.
  3. Server (`apps/server`): thêm `moveVocabDecksToGroup` (`POST /api/kernel/vocab/decks/move-group`) chống oracle & TOCTOU; mở rộng `loadStudentAccessibleDecks` và `GET /api/student/vocab/overview` trả `groupId`, `groupName`, `courseId` qua `LEFT JOIN vocab_group` theo `(group_id, org_id)`.
  4. Teacher Web (`apps/web`): khối thư mục đóng/mở trong `VocabDeckList`, nút `"Thêm bộ từ"` trên header thư mục điền sẵn `groupId`, Đổi tên/Xoá mở `VocabGroupManagerModal` (`initialAction`), checkbox chọn từng bộ + tri-state checkbox thư mục + thanh bulk action + modal `"Chuyển vào thư mục"` hỗ trợ >50 bộ theo lô.
  5. Student App (`apps/student`): khối thư mục đóng/mở read-only theo `vocab_group` và `Khóa <courseName>` (`library:<courseId>`), chip lọc `?g=` sync URL, nổi thư mục đến hạn lên trên & mở sẵn, giữ lưới phẳng khi không có thư mục có tên, badge `groupName` trên `SuggestionCard`, bảo toàn đúng 1 `[aria-live="polite"]`.
  6. QA & Ship Beta: `biome check`, `check-types`, unit tests, 4 spec E2E mục tiêu (`vocab-deck-groups`, `vocab-hub-suggestion`, `vocab-library-clone`, `vocab-srs`), `design:compare`, audit 4 viewport Light/Dark, cập nhật `DESIGN.md`, PR + review + merge vào `develop` + POT đầy đủ trên GitHub issue.
- **Explicit Non-Goals:**
  - Không đổi schema DB hay tạo Drizzle migration mới.
  - Không làm thư mục con lồng nhiều cấp (`parentId`).
  - Không cho học viên tự tạo/sửa/xoá thư mục riêng.
  - Không sửa `VocabLibraryDialog` / `VocabTeacherDecksTab` hay thêm MCP tool mới.
  - Không chạy full E2E suite ở local (`AGENTS.md`).

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Mở rộng shared contracts và server API (`POST /api/kernel/vocab/decks/move-group` + `GET /api/student/vocab/overview`) an toàn multi-tenant, 0 DB migration | P1 |
| 2 | Hiển thị khối thư mục đóng/mở, tạo bộ từ theo thư mục, và chuyển thư mục hàng loạt cho Giáo viên trong `VocabDeckList` | P1 |
| 3 | Hiển thị khối thư mục read-only, thanh chip lọc `?g=`, và badge nhóm gợi ý cho Học viên tại `/practice/vocabulary` | P1 |
| 4 | Đạt 100% local gates, E2E mục tiêu, visual audit 4 viewport Light/Dark, cập nhật `DESIGN.md`, ship `--beta --ship` và đăng POT | P1 |

## Architecture & Invariants

```mermaid
flowchart TD
    DB["vocab_group + vocab_deck.group_id + vocab_library_course"] --> TeacherSvc["vocab-service.ts: moveVocabDecksToGroup (decks check -> group check -> EXISTS guard)"]
    DB --> StudentProv["vocab-provision.ts: LEFT JOIN vocab_group + vocab_library_course.id"]
    TeacherSvc --> TeacherAPI["POST /api/kernel/vocab/decks/move-group"]
    StudentProv --> StudentAPI["GET /api/student/vocab/overview (+groupId, +groupName, +courseId)"]
    TeacherAPI --> WebStore["kernel.ts: move-vocab-decks-group"]
    WebStore --> TeacherUI["VocabDeckList: folder sections + tri-state + bulk move modal"]
    StudentAPI --> StudentUI["/practice/vocabulary: read-only folders + ?g= chips + override map"]
```

- **Release-train note (`vocabOverviewSchema.strict()`):** `packages/infra/alchemy.run.ts` deploy `server` trước `lms`. Tab học viên mở sẵn bundle cũ trong vài phút chuyển tiếp sẽ gặp lỗi `.strict()` (`apps/student/src/lib/repos/vocab.ts:96`) cho tới khi tải lại trang — giống tiền lệ #361/#363 (`packages/api/src/contracts.ts:4116-4120`). Ổn cho `--ship --beta` trên staging; ghi chú rõ trong PR để điều phối khung giờ thấp điểm khi promote lên `main`.
- **Bảo toàn selector E2E & UI hiện có:**
  - Nút thêm nhanh trong folder header giáo viên dùng nhãn **`"Thêm bộ từ"`** (`aria-label="Thêm bộ từ vào ..."`), không chứa `"Tạo bộ từ"` để không làm gãy `getByRole("button", { name: "Tạo bộ từ" })` (`apps/e2e/specs/vocab-hub-suggestion.spec.ts:127`).
  - Không render thư mục rỗng (0 deck) trong `VocabDeckList` để bảo toàn `vocab-deck-group-filter-empty` (`apps/web/src/components/vocab/vocab-hub.test.tsx:1481,1511`).
  - Mọi thư mục phía giáo viên mặc định mở (`collapsedFolders` rỗng) để `vocab-deck-row-${id}` hiển thị ngay khi tải trang.
  - Trang học viên giữ duy nhất **1** thẻ `[aria-live="polite"]` (`apps/student/src/components/vocab/vocab-overview-page.test.tsx:174`).

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Contracts & Server APIs](./phase-01-start.md) | Completed |
| 2 | [Phase 2: Teacher Web Folders & Bulk Move](./phase-02-teacher-web-folders-and-bulk-move.md) | Completed |
| 3 | [Phase 3: Student Vocab Folders & Filter Chips](./phase-03-student-vocab-folders-and-chips.md) | Completed |
| 4 | [Phase 4: QA Gates, E2E, Visual Audit & Ship Beta](./phase-04-qa-e2e-visual-audit-and-ship.md) | Completed |

## Validation Log

### Session — 2026-12-05 (User Decisions via `ask_question`)
1. **Data model:** Tái sử dụng `vocab_group` 1 cấp + `vocab_deck.group_id` (0 DB migration).
2. **Teacher UI:** Khối thư mục đóng/mở (`collapsible folder sections`) ngay trong `VocabDeckList` (`/vocab` và `/classes/$classId`).
3. **Student UI:** Read-only theo nhóm giáo viên + khóa học thư viện, khối thư mục đóng/mở + chip lọc sync URL, thư mục có từ đến hạn nổi lên trên & mặc định mở, giữ phẳng khi chưa có nhóm/khóa.
4. **Teacher Bulk Move & Quick Create:** Chọn nhiều bộ từ để chuyển thư mục hàng loạt (`POST /api/kernel/vocab/decks/move-group`) + tạo bộ từ mới trong thư mục tự điền sẵn nhóm.

### Session — 2026-12-05 (`kongming` Investigation & Design Review)
- Verdict: **Conditional GO** — áp dụng 6 chỉnh sửa kỹ thuật: dùng `library:<courseId>` cho URL key, đảo thứ tự kiểm tra deck trước group + guard `EXISTS` chống TOCTOU, đổi nhãn nút folder header thành `"Thêm bộ từ"`, không render thư mục rỗng ở `VocabDeckList`, sửa rAF focus race trên `VocabGroupManagerModal`, và dùng override map + xử lý stale `?g=` trên trang học viên.

## Red Team Review

### Session — 2026-12-05
**Reviewers (3 parallel hostile lenses, Standard/Full Tier):** Security Adversary (Fact Checker + Contract Verifier), Assumption Destroyer (Fact Checker + Contract Verifier), Failure Mode Analyst (Flow Tracer + Fact Checker).
**Findings (deduplicated):** 9 (9 accepted, 0 rejected)
**Severity breakdown:** 2 Critical, 4 High, 3 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | `AccessibleStudentDeck` thêm field bắt buộc làm gãy typecheck `/progress/overview` ở `vocab-teacher.ts:1396-1438` | Critical | Accept | `phase-01-start.md` |
| 2 | `vocabOverviewDeckSchema` `.catch(null)` làm gãy `check-types` ở `vocab-course-catalog.test.tsx:426-450` | Critical | Accept | `phase-01-start.md`, `phase-03-student-vocab-folders-and-chips.md` |
| 3 | Tham chiếu sai tên hàm `toKernelEndpoint` thay vì `kernelCommand` (`kernel.ts:43`) | High | Accept | `phase-02-teacher-web-folders-and-bulk-move.md` |
| 4 | Bulk move >50 bộ thiếu `refresh()` khi fail giữa chừng, xoá selection theo chunk, `bulkMoveSaving` lock & `testIdPrefix` | High | Accept | `phase-02-teacher-web-folders-and-bulk-move.md`, `phase-04-qa-e2e-visual-audit-and-ship.md` |
| 5 | `moveVocabDecksToGroup` quy kết nhầm `GROUP_NOT_FOUND` khi deck bị xoá đồng thời + thiếu max ID length & `bodyLimit` | High | Accept | `phase-01-start.md` |
| 6 | `vocab-deck-groups.spec.ts` xung đột serial state/context GV-HV + làm rõ phạm vi `design:compare` (`screens.json`) | High | Accept | `phase-04-qa-e2e-visual-audit-and-ship.md` |
| 7 | `VocabGroupManagerModal` cần gộp `useEffect([open])`, rAF `scrollIntoView`, và nút `"Đổi tên"`/`"Xoá"` folder header cần `aria-label` riêng | Medium | Accept | `phase-02-teacher-web-folders-and-bulk-move.md` |
| 8 | `getStudentDeckFolderMeta` thiếu guard `groupName?.trim()` và chuẩn hoá độ dài `library:` fallback key ≤ 200 | Medium | Accept | `phase-03-student-vocab-folders-and-chips.md` |
| 9 | Gate cuối Phase 4 cần chạy full `pnpm test` theo `AGENTS.md` thay vì chỉ lọc `-- vocab` | Medium | Accept | `plan.md`, `phase-04-qa-e2e-visual-audit-and-ship.md` |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-teacher-web-folders-and-bulk-move.md`, `phase-03-student-vocab-folders-and-chips.md`, `phase-04-qa-e2e-visual-audit-and-ship.md`
- Decision deltas checked: 9
- Reconciled stale references: 9
- Unresolved contradictions: 0

### Verification Results (Validate Gate)
- **Tier:** Standard (4 phases, Fact Checker + Contract Verifier)
- **Claims checked:** 24
- **Verified:** 24 | **Failed:** 0 | **Unverified:** 0

## Success Criteria

- [x] Toàn bộ `pnpm test` (bao gồm `packages/api`, `apps/server`, `apps/web`, `apps/student` và repo checks), `pnpm exec biome check .`, `pnpm check-types` pass 100%.
- [x] 4 spec E2E (`vocab-deck-groups`, `vocab-hub-suggestion`, `vocab-library-clone`, `vocab-srs`) và `pnpm design:compare` (parity trạng thái nền `/practice/vocabulary`) exit 0.
- [x] Kiểm tra 4 viewport (`1440×900`, `768×1024`, `375×812`, `320×640`) Light/Dark sạch overflow; cập nhật `DESIGN.md`.
- [x] Local code review + `kongming` advisory checkpoints hoàn tất, PR merge vào `develop`, CI & staging deploy xanh, POT đầy đủ trên GitHub issue.

<!-- slug: vocab-deck-folders -->
