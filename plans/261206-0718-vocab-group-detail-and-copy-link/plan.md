---
title: "Xem chi tiết nhóm bộ từ vựng & sao chép link thư mục gửi học viên"
description: "Bổ sung trang chi tiết nhóm bộ từ vựng cho cả Giáo viên (/vocab/groups/$groupId) và Học viên (/practice/vocabulary/groups/$groupId), giữ accordion đóng/mở với nút Xem chi tiết (H1), và thêm nút Sao chép link thư mục phía Giáo viên khi nhóm có ít nhất 1 bộ từ gắn lớp."
status: completed
priority: P1
effort: "5h"
issue: 1170
branch: vinh19410/feat-vocab-group-detail
tags: [feature, frontend, web, student-portal, lms, advice]
created: 2026-12-06
---

# Xem chi tiết nhóm bộ từ vựng & sao chép link thư mục gửi học viên

## Overview

Mở rộng mô hình thư mục bộ từ vựng (#1164) sang điều hướng drill-down có URL chia sẻ được (deep-link) cho cả Giáo viên lẫn Học viên, với **0 DB migration** và **0 thay đổi API/contracts** (tái sử dụng `groupId`, `groupName`, `courseId`, `source` đã có trên kernel snapshot và `GET /api/student/vocab/overview`):
- **Giáo viên (`apps/web` + `apps/lms`):** Giữ nguyên accordion thư mục trong `VocabDeckList` (#1164), bổ sung nút `"Xem chi tiết"` (H1) mở `/vocab/groups/$groupId` (hỗ trợ cả ngữ cảnh Hub `/vocab` với `?source=` lẫn ngữ cảnh lớp `?classId=`) và nút `"Sao chép link"` trên header thư mục + header trang chi tiết khi phạm vi hiển thị có ít nhất 1 bộ từ gắn lớp.
- **Học viên (`apps/student`):** Giữ nguyên accordion thư mục trên `/practice/vocabulary`, bổ sung nút `"Xem chi tiết"` (H1, đặt ngoài `<h3>`) mở `/practice/vocabulary/groups/$groupId` (hoặc `/practice/vocabulary/courses/$courseId` cho khóa thư viện), cung cấp trang chi tiết nhóm với tổng quan tiến độ, CTA học/ôn nhanh, lọc `?f=&q=`, trạng thái anti-oracle khi không có quyền/nhóm rỗng, và giữ ngữ cảnh quay lại `?group=` xuyên suốt `$deckId` ↔ `$deckId/session`.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. **Helper URL (`apps/web/src/lib/student-portal-url.ts`):** Thêm `buildStudentVocabGroupUrl(groupId, rawOrigin?)` dùng `normalizeSafeVocabGroupId` (đồng nhất rule fail-closed với `parseSafeVocabEntityId`) và `resolveStudentPortalOrigin`, trả `<origin>/student/practice/vocabulary/groups/<encodedGroupId>` (hoặc `null` nếu không hợp lệ).
  2. **Route & Breadcrumb (`apps/web`, `apps/lms`):** Thêm `"/vocab/groups/"` vào `VALID_DYNAMIC_PREFIXES` (`apps/web/src/routes-matcher.ts`) và `VALID_TEACHER_DYNAMIC_PREFIXES` (`apps/lms/src/routes-matcher.ts`), thêm `"/_auth/vocab/groups/$groupId": ["Từ vựng", "Nhóm bộ từ"]` vào `ROUTE_CRUMBS` (`apps/web/src/components/layout/app-shell.tsx`), cập nhật test guards (`routes-matcher.test.ts`, `worker.test.ts`).
  3. **Teacher UI (`apps/web`):** Tách `useVocabCopyLink` dùng chung (`{ kind: "deck" | "group"; id: string }`, 1 timer 2000ms, 1 `aria-live="polite"`) và helper `resolveTeacherVocabSourceScope` trong `vocab-deck-folders.ts`; mở rộng `VocabDeckList` (thêm nút H1 `"Xem chi tiết"` + `"Sao chép link"` theo `folder.decks.some(hasClassId)`, nới breakpoint header `sm:flex-row` → `lg:flex-row`, thêm chế độ `lockedGroupId` cập nhật `hasActiveFilter`/`handleClearFilters`/empty state riêng và gỡ `aria-live="polite"` khỏi `vocab-deck-group-filter-count`); thêm `onGroupDeleted` cho `VocabGroupManagerModal`; tạo `VocabGroupDetail` (dùng chung `resolveTeacherVocabSourceScope`, `key={group.id}`, back-link theo `scopedClass` đã xác thực, `deletingRedirect` tránh nháy not-found) và route `/vocab/groups/$groupId` (chỉ export `Route` và `validateVocabGroupDetailSearch`).
  4. **Student UI (`apps/student`):** Thêm `parseSafeVocabEntityId` (fail-closed), `groupId`/`courseId` trên `StudentVocabDeckFolderMeta` (`courseId` chỉ lấy từ `deck.courseId` hợp lệ, không fallback `className`), `resolveStudentVocabGroupDetail`, `parseVocabGroupDetailSearch`/`buildVocabGroupDetailSearch`; thêm `<Link>` `"Xem chi tiết"` (ngoài `<h3>`) trên `/practice/vocabulary`; tạo `VocabGroupDetailContent` (gồm cả `vocab-group-decks-filter-empty`) + route `/practice/vocabulary/groups/$groupId`; bổ sung `practice-route-gates.test.tsx`; truyền và giữ `?group=` trên `VocabDeckCard`, `$deckId.tsx` (cả normal & not-found back-link) và `$deckId.session.tsx` (`handleExit`, ưu tiên `course > group > overview`).
  5. **QA, Docs & Dual-Stage Ship (`--both --ship --advice`):** Bổ sung E2E `vocab-deck-groups.spec.ts` + ảnh POT 4 viewport Light/Dark, chạy `biome check`, `check-types`, full `pnpm test`, build `VITE_STUDENT_PRACTICE_ENABLED=false`, `design:compare`, code review, cập nhật `DESIGN.md` + `docs/codebase-summary.md`, ship Beta (`develop`) + review + merge + CI convergence, sau đó ship Stable (`main`) + review + merge + CI convergence + đăng POT đầy đủ trên GitHub issue.
- **Explicit Non-Goals:**
  - Không thay đổi DB schema / Drizzle migration hay server endpoints / `@teacher-os/api/contracts`.
  - Không thêm nút sao chép link ở phía Học viên.
  - Không sửa `VocabLibraryDialog` hoặc thêm MCP tool mới.
  - Không chạy full E2E suite ở local (`AGENTS.md`).

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Thêm helper `buildStudentVocabGroupUrl` và đăng ký route/breadcrumb `/vocab/groups/$groupId` trên `apps/web` & `apps/lms` | P1 |
| 2 | Thêm điều hướng H1 `"Xem chi tiết"`, nút `"Sao chép link"` nhóm có bộ từ lớp và màn `VocabGroupDetail` tái dùng `VocabDeckList` | P1 |
| 3 | Thêm trang chi tiết nhóm `/practice/vocabulary/groups/$groupId`, nút H1 trên Student Overview, trạng thái anti-oracle và back continuity `?group=` | P1 |
| 4 | Đạt 100% local gates, targeted E2E + POT, `design:compare`, docs, và ship `--both --ship --advice` (Beta `develop` → Stable `main`) | P1 |

## Architecture & Invariants

```mermaid
flowchart TD
    TeacherList["VocabDeckList: folder header (H1)"] -->|"Xem chi tiết"| TeacherDetail["/teacher/vocab/groups/$groupId"]
    TeacherList -->|"Sao chép link (có deck lớp)"| CopyHook["useVocabCopyLink -> buildStudentVocabGroupUrl"]
    TeacherDetail -->|"Sao chép link (scopedDecks có deck lớp)"| CopyHook
    TeacherDetail -->|"Reuse lockedGroupId"| TeacherList
    CopyHook -->|"/student/practice/vocabulary/groups/$groupId"| StudentAuth["_auth -> /login?returnUrl=..."]
    StudentAuth --> StudentGroup["VocabGroupDetailContent"]
    StudentOverview["/practice/vocabulary (H1 Xem chi tiết)"] --> StudentGroup
    StudentGroup -->|"VocabDeckCard (?group=$groupId)"| StudentDeck["/practice/vocabulary/$deckId"]
    StudentDeck <-->|"sessionSearch / handleExit (?group=$groupId)"| StudentSession["/practice/vocabulary/$deckId/session"]
```

- **Quy tắc hiển thị nút `"Sao chép link"` nhóm:** Chỉ hiện với nhóm có tên (`!isUngrouped && groupId`) khi **tập deck trong phạm vi đang hiển thị** có ít nhất 1 bộ từ gắn lớp (`typeof d.classId === "string" && d.classId.trim().length > 0`).
- **Quy tắc H1 & A11y:**
  - Không lồng `<Link>` trong `<button>`; ở Student, `<Link>` `"Xem chi tiết"` đặt **ngoài `<h3 id={headingId}>`**.
  - Mỗi trang giữ đúng **1** vùng `[aria-live="polite"]` cho trạng thái lọc / sao chép.
- **Bảo toàn code-splitting & route matchers:** Route file `apps/web/src/routes/_auth/vocab/groups/$groupId.tsx` chỉ export `Route` và `validateVocabGroupDetailSearch`; cả `apps/web/src/routes-matcher.ts` lẫn `apps/lms/src/routes-matcher.ts` đều đăng ký prefix `"/vocab/groups/"`.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: URL Helper, Route Matchers & Breadcrumb](./phase-01-url-helper-and-routing.md) | Pending |
| 2 | [Phase 2: Teacher Group Detail & Folder Copy Link](./phase-02-teacher-group-detail-and-copy-link.md) | Pending |
| 3 | [Phase 3: Student Group Detail & Back Continuity](./phase-03-student-group-detail-and-back-continuity.md) | Pending |
| 4 | [Phase 4: QA Gates, E2E, Visual Audit & Dual-Stage Ship](./phase-04-qa-e2e-visual-audit-and-dual-ship.md) | Pending |

## Validation Log

### Session — 2026-12-06 (User Decisions via `ask_question`)
1. **UI & điều hướng (A1):** Giữ accordion hiện tại + thêm nút/link mở trang chi tiết thư mục cho cả Học viên (`/student/practice/vocabulary/groups/$groupId`) và Giáo viên (`/teacher/vocab/groups/$groupId`), bảo toàn bulk-move và test #1164.
2. **Sao chép link (A2):** Chỉ hiện `"Sao chép link"` cho nhóm có ít nhất 1 bộ từ gắn lớp (ẩn ở Ngân hàng riêng thuần và `"Chưa phân nhóm"`), link mở `/student/practice/vocabulary/groups/<groupId>`, 0 đổi API/DB.

### Session — 2026-12-06 (`kongming` Checkpoint 1 — Investigation & Design Review)
- Verdict: **Conditional Go** — chọn H1 cho header thư mục, kiểm tra `canCopyFolderLink` theo `scopedDecks`, mặc định `sourceFilter = "all"` ở `/vocab/groups/$groupId`, tái dùng `VocabDeckList` (`lockedGroupId` + `useVocabCopyLink`, ẩn `"Thêm từ thư viện"`), thêm `ROUTE_CRUMBS`, `onGroupDeleted`, giữ `?group=` qua `$deckId.session.tsx` `handleExit`, và fail-closed `parseSafeVocabEntityId`.
- Runtime note: chạy trên model mặc định của runtime (không pin `fable`).

### Verification Results (Validate Gate)
- **Tier:** Standard (4 phases, Fact Checker + Contract Verifier)
- **Claims checked:** 18 (verified across `apps/web`, `apps/lms`, `apps/student`, `apps/e2e`, `DESIGN.md`, `docs/codebase-summary.md`, `package.json`, `CHANGELOG.md`)
- **Verified:** 18 | **Failed:** 0 | **Unverified:** 0
- **CLI Check:** `ak plan validate ./plans/261206-0718-vocab-group-detail-and-copy-link` → `[OK]`

## Red Team Review

### Session — 2026-12-06
**Reviewers (3 parallel hostile lenses, Standard Tier):** Security Adversary (Fact Checker), Assumption Destroyer (Contract Verifier), Failure Mode Analyst (Contract Verifier & Flow Tracer).
**Findings (deduplicated):** 8 (8 accepted, 0 rejected)
**Severity breakdown:** 2 Critical, 3 High, 3 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | `VocabDeckList` `lockedGroupId` xung đột `hasActiveFilter`, `handleClearFilters`, `vocab-deck-source-empty` và tạo 2 `[aria-live="polite"]` | Critical | Accept | `plan.md`, `phase-02-teacher-group-detail-and-copy-link.md` |
| 2 | Stage 2 `git log origin/main..origin/develop` sai với squash-merge lịch sử (`a0ad30aa` / `a96d51ab`) | Critical | Accept | `phase-04-qa-e2e-visual-audit-and-dual-ship.md` |
| 3 | `VocabGroupDetail` và `VocabDeckList` lệch `sourceOptions` khi `?source=` stale + thiếu `key={group.id}` / reset `lockedGroupId` | High | Accept | `plan.md`, `phase-02-teacher-group-detail-and-copy-link.md` |
| 4 | `CAPTURE_POT_DIR=plans/reports` trong `vocab-deck-groups.spec.ts` ghi vào `apps/e2e/plans/reports/` | High | Accept | `phase-04-qa-e2e-visual-audit-and-dual-ship.md` |
| 5 | E2E Student dùng 1 context sau `verifyStudentEmailFromMailLog` làm mất test redirect `/login?returnUrl=...` | High | Accept | `phase-04-qa-e2e-visual-audit-and-dual-ship.md` |
| 6 | Validator `buildStudentVocabGroupUrl` không đồng bộ rule khoảng trắng/Bidi/>200 với `parseSafeVocabEntityId` | Medium | Accept | `plan.md`, `phase-01-url-helper-and-routing.md` |
| 7 | `VocabGroupDetail` dùng `search.classId` thô ở `not-found` và nháy `not-found` khi xoá nhóm | Medium | Accept | `plan.md`, `phase-02-teacher-group-detail-and-copy-link.md` |
| 8 | Thiếu test `practice-route-gates.test.tsx` cho `/practice/vocabulary/groups/$groupId` và `vocab-group-decks-filter-empty` | Medium | Accept | `plan.md`, `phase-03-student-group-detail-and-back-continuity.md` |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-url-helper-and-routing.md`, `phase-02-teacher-group-detail-and-copy-link.md`, `phase-03-student-group-detail-and-back-continuity.md`, `phase-04-qa-e2e-visual-audit-and-dual-ship.md`
- Decision deltas checked: 8
- Reconciled stale references: 8
- Unresolved contradictions: 0

## Success Criteria

- [ ] Toàn bộ `pnpm test`, `pnpm exec biome check .`, `VITE_SERVER_URL=http://localhost:8000 pnpm check-types` pass 100%.
- [ ] E2E `vocab-deck-groups.spec.ts` & `vocab-copy-deck-link.spec.ts` (port override `8100..8105`), build `VITE_STUDENT_PRACTICE_ENABLED=false`, và `pnpm design:compare` pass; 0 overflow ở 4 viewport (`1440×900`, `768×1024`, `375×812`, `320×640`) Light & Dark.
- [ ] Local code review + các checkpoint `kongming` hoàn tất; `DESIGN.md` & `docs/codebase-summary.md` được cập nhật.
- [ ] Stage 1 (Beta `develop`: PR + review + merge + CI/Staging Deploy green) và Stage 2 (Stable `main`: release PR + 6-shard E2E + review + merge + CI/Prod Deploy green) hoàn tất; POT đầy đủ kèm permalink ảnh đã đăng lên GitHub issue.

<!-- slug: vocab-group-detail-and-copy-link -->
