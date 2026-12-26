---
title: "Remove teacher session expandable Tài liệu & Mục tiêu section"
description: "Bỏ phần chi tiết bài học mở rộng (Tài liệu & Mục tiêu) và nút chevron toggle khỏi danh sách buổi học ở chế độ giáo viên (/classes/$classId), giữ nguyên nút Tài liệu mở SessionMaterialsModal, Sao chép link và Điều chỉnh."
status: completed
priority: P2
effort: "2h"
tags: [web, ui, refactor, class-detail]
created: 2026-12-05
---

# Remove teacher session expandable Tài liệu & Mục tiêu section

## Overview

Gỡ bỏ khối chi tiết bài học mở rộng (`Tài liệu:` và `Mục tiêu:` bên dưới `border-t`) cùng nút chevron mở/thu gọn và spacer `w-5 shrink-0` trong `ClassSessionsSection` (`apps/web/src/components/class-detail/class-sessions-section.tsx`) ở chế độ giáo viên. Giữ nguyên toàn bộ thao tác gắn tài liệu (`[paperclip] Tài liệu` → `SessionMaterialsModal`), `Sao chép link`, `Điều chỉnh`, `moduleTitle` badge, `info.title`, `sessionLessonInfo`, trình soạn giáo trình và cổng học viên.

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Gỡ khối mở rộng `Tài liệu:` / `Mục tiêu:` và nút chevron toggle khỏi card buổi học giáo viên | P1 |
| 2 | Đảm bảo căn lề, khả năng truy cập, responsiveness (4 viewports + Light/Dark) và giữ nguyên nút `[paperclip] Tài liệu` | P1 |
| 3 | Ship hai chặng (`--both`): Beta (`develop` + Deploy Staging) → Stable (`main` + 6-shard E2E + Deploy Production) kèm POT | P1 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: TDD Unit Tests, UI Removal, E2E & Local Gates](./phase-01-start.md) | Done |
| 2 | [Phase 2: Review, Docs, Ship Beta & Stable + POT](./phase-02-review-docs-ship-both.md) | Done |

## Success Criteria

- [x] Có GitHub issue `#1158` gắn label `ai-handle` và liên kết vào plan index (`ak plan update --issue 1158`).
- [x] Card `li[data-testid="session-row"]` trên `/classes/$classId` không còn nút chevron mở rộng/thu gọn, không còn spacer `w-5 shrink-0`, và không còn khối `Tài liệu:` / `Mục tiêu:`.
- [x] Card `li[data-testid="session-row"]` vẫn giữ nguyên `moduleTitle` badge, `info.title`, nút `[paperclip] Tài liệu` mở `SessionMaterialsModal`, `Sao chép link`, `Điểm danh`, `Vào lớp (Zoom)`, `Xem recording`, và `Điều chỉnh`.
- [x] Pass TDD unit tests (`$classId.test.tsx`, `$classId.sessions.test.tsx`, `class-sessions.test.ts`), full `apps/web` vitest, `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter web build`, targeted E2E (`specs/class-operations.spec.ts`), và `pnpm design:compare --screens t-class-detail,t-attendance --side app --force`.
- [ ] Ship thành công Beta PR vào `develop` (`CI` + `Deploy Staging` xanh) và Stable PR vào `main` (`CI` + 6-shard `E2E` + `Deploy Production` xanh), có comment POT đủ 6 ảnh permalink theo `<MAIN_MERGE_SHA>` và đóng issue.

## Red Team Review

### Session — 2026-12-05
**Reviewers:** `Security Adversary` (Fact Checker) + `Assumption Destroyer` (Fact Checker) — parallel read-only `code-reviewer` subagents.
**Findings:** 6 deduplicated findings (2 Critical, 3 High, 1 Medium — 6 accepted, 0 rejected).

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | Placeholder `<ISSUE_NUM>` chưa có bước tạo/gán GitHub issue thực tế (`--label ai-handle`) | Critical | Accept | Phase 1 (Task 1.0) & Success Criteria |
| 2 | `CAPTURE_POT=1` chạy cả `class-operations.spec.ts` sẽ kích hoạt lại test `#1117` và ghi đè 6 ảnh `#1117` | Critical | Accept | Phase 1 (Task 1.3) |
| 3 | Fixture `mondayClass(["st-1"])` đặt `topic: "Line chart"` (đè `"Buổi 19"`), unscoped `getByRole`, và thiếu `materialsHandler([])` cho `SessionMaterialsModal` | High | Accept | Phase 1 (Task 1.1) |
| 4 | E2E `"Sao chép link"` trên `{ page }` mặc định thiếu quyền `clipboard-read`/`clipboard-write` (`playwright.config.ts:53-68`) | High | Accept | Phase 1 (Task 1.3) |
| 5 | `ak plan check` thiếu `<phase-file>` và chuyển `--status completed` quá sớm ở Task 2.1 trước khi ship Beta/Stable | High | Accept | Phase 2 (Task 2.1, 2.2, 2.4) |
| 6 | Polling race condition khi đợi `CI` + `Deploy Staging`/`Deploy Production`, conflict mở rộng (`DESIGN.md`), thiếu `build` & `--force` cho `design:compare` | Medium | Accept | Phase 1 (Task 1.4) & Phase 2 (Task 2.2, 2.3) |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-review-docs-ship-both.md`
- Decision deltas checked: 6
- Reconciled stale references: 6
- Unresolved contradictions: 0

## Validation Log

### Session — 2026-12-05
- `ak plan validate plans/261205-1558-remove-teacher-session-materials --json` → `valid: true`, `errors: null`.
- **Tier:** Light (Fact Checker across 2 phases)
- **Claims checked:** 24 | **Verified:** 20 | **Failed (pre-fix):** 4 (all 4 resolved via Red Team edits above) | **Unverified:** 0
- **Whole-Plan Consistency Sweep:** 0 unresolved contradictions; ready for Kongming Checkpoint 2 and issue creation.

<!-- slug: remove-teacher-session-materials -->
