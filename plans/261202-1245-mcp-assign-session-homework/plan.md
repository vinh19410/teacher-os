---
title: "Mở rộng Remote MCP (/mcp) cho phép gán bài tập cho buổi học của lớp"
description: "Bổ sung 4 MCP tool và 1 prompt cho phép tìm lớp, xem buổi học, xem bài đã giao và giao đề sẵn sàng vào buổi học cụ thể của lớp (chỉ giao cả lớp, không lộ PII học viên, chặn lớp tạm dừng và trùng đề theo buổi, gửi thông báo giống web)."
status: completed
priority: P1
effort: "1d"
tags: [mcp, class-assignments, server, docs]
created: 2026-12-02
---

# Mở rộng Remote MCP (`/mcp`) cho phép gán bài tập cho buổi học của lớp

## Overview

Mở rộng Remote Streamable HTTP MCP server (`/mcp`) với 4 tool (`list_classes`, `list_class_sessions`, `list_class_assignments`, `assign_prompt_to_class_session`) và 1 prompt (`assign_homework_to_session`), đồng thời tách dịch vụ dùng chung `apps/server/src/lib/assignments/class-assignment-service.ts` giữa HTTP `POST /api/classes/:id/assignments` và MCP để đảm bảo 100% parity bất biến dữ liệu, bảo vệ D1 bind limits và phát thông báo in-app + email giống web.

## Advisor Scope Lock

- **Locked Scope:**
  - 4 MCP tools mới (tổng 23 tools cùng 10 assignment bank tools và 9 vocab bank tools, vẫn 0 tool `delete`/`remove`): `list_classes`, `list_class_sessions`, `list_class_assignments`, `assign_prompt_to_class_session`.
  - 1 MCP prompt mới: `assign_homework_to_session`.
  - Chỉ giao cho **cả lớp** (`targetScope = "class"`, server tự lấy active non-demo roster, chặn fail-closed khi `0` hoặc `> 100` học viên) và **không lộ bất kỳ PII học viên nào** qua MCP.
  - Tham số `session_date` là **bắt buộc**; cho phép buổi quá khứ (chỉ `due >= todayVN`); chặn lớp `paused` (`CLASS_PAUSED` kèm TOCTOU guard) và chặn trùng `(classId, sessionDate, promptId)` mặc định (mở khóa qua `allow_duplicate: true`).
  - Luôn phát thông báo `assignmentPublishedEvents` (in-app + email) qua `emitNotifications` với `mailer` getter lười và `runInBackground` (Worker `waitUntil`).
  - Tách shared service `apps/server/src/lib/assignments/class-assignment-service.ts` cho `POST /api/classes/:id/assignments` (`apps/server/src/routes/kernel.ts`) và MCP tools, giữ nguyên 100% hành vi HTTP cũ.
  - Cập nhật `scopes: ["assignments:write", "vocab:write", "classes:assign"]` trong `apps/server/src/routes/mcp.ts`.
  - Cập nhật 3 tài liệu: `docs/claude-desktop-mcp.md`, `docs/system-architecture.md`, `docs/codebase-summary.md`.
- **Explicit Non-Goals:**
  - Không thêm tool liệt kê học viên hay trả bất kỳ PII học viên / học phí / ghi chú lớp / link Zoom hoặc recording key nào qua MCP.
  - Không hỗ trợ giao bài chung không gắn buổi (`sessionDate: null`) hay chọn lẻ `student_ids` qua MCP.
  - Không có tool xoá/sửa/chuyển buổi cho `class_assignment`, không gán `lesson_material`, `study_pack`, `assignment_test` hay `vocab_deck` cho lớp qua MCP.
  - Không thay đổi DB schema / Drizzle migration và không chỉnh UI `apps/web/src/components/profile/mcp-token-card.tsx` trong đợt beta này.

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Tách `class-assignment-service.ts` dùng chung cho `POST /api/classes/:id/assignments` và MCP mà không gây regression HTTP | P1 |
| 2 | Bổ sung 4 MCP tools & 1 MCP prompt với ranh giới 0 PII, lazy `mailer`, TOCTOU guards và TDD coverage đầy đủ | P1 |
| 3 | Đồng bộ `docs/claude-desktop-mcp.md`, `docs/system-architecture.md`, `docs/codebase-summary.md` khớp 100% với code | P2 |
| 4 | Vượt qua toàn bộ local gates, isolated code review, PR beta vào `develop`, Deploy Staging, smoke check và POT | P1 |

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Shared Class Assignment Service & HTTP Refactor](./phase-01-shared-class-assignment-service.md) | Pending |
| 2 | [Phase 2: MCP Class Session Assignment Surface & Integration Tests](./phase-02-mcp-class-assignment-surface-and-tests.md) | Pending |
| 3 | [Phase 3: Documentation Sync](./phase-03-docs-sync.md) | Pending |
| 4 | [Phase 4: Verify, Review, Ship Beta & POT](./phase-04-verify-review-ship-beta.md) | Pending |

## Success Criteria

- [x] `apps/server/src/routes/class-assignment-targets.test.ts` và `apps/server/src/routes/student-session-detail.test.ts` pass 100% không cần nới lỏng assertion sau khi refactor `kernel.ts`.
- [x] `apps/server/src/routes/mcp.test.ts` xác nhận đúng 23 tools (0 tool `delete`/`remove`) và prompt `assign_homework_to_session`.
- [x] `apps/server/src/routes/mcp-class-assignments.test.ts` pass toàn bộ kịch bản: `list_classes`, `list_class_sessions` (cả lớp auto + manual, holiday/excused_shift/legacy/projected), `list_class_assignments`, `assign_prompt_to_class_session` (past & future `session_date`, notification + `studentOrigin`, lazy `mailer`, IDOR, TA 403, `paused` + TOCTOU, duplicate + `allow_duplicate`, `0` & `> 100` học viên, D1 adapter shim, student portal session detail).
- [x] `docs/claude-desktop-mcp.md`, `docs/system-architecture.md` và `docs/codebase-summary.md` khớp 100% với code.
- [ ] `pnpm exec biome check .`, `pnpm check-types`, `pnpm test` xanh; PR vào `develop` merge thành công; `ci.yml` + `deploy-staging.yml` xanh; live staging `POST /mcp` trả `401` kèm `cache-control: no-store`; issue có comment POT.

## Red Team Review

### Session — 2026-12-02
**Findings:** 8 deduplicated (2 Critical, 3 High, 3 Medium; 8 accepted)
**Severity breakdown:** 2 Critical, 3 High, 3 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---|---|---|---|
| 1 | Eager `notificationDepsFrom(deps)` evaluates `deps.mailer` getter before DB write/validation | Critical | Accept | Phase 1, Phase 2 |
| 2 | Combined `guardedTitle` SQL check needs post-rollback DB re-read to disambiguate `CLASS_PAUSED` / `DUPLICATE_SESSION_ASSIGNMENT` / `INVALID_SESSION` / `404` | Critical | Accept | Phase 1 |
| 3 | Missing `isNull(classStudyPackId)` + explicit table alias `ca_dup` in duplicate check & `NOT EXISTS` subquery | High | Accept | Phase 1 |
| 4 | Ambiguous `assignabilityStatus` precedence, per-date `sessionAssignable` vs class gate, `hasAssignableSessions`, and `date IS NULL` legacy detection | High | Accept | Phase 1 |
| 5 | Unspecified item-level `outputSchema` fields, `notifiedStudentCount` (`enqueued.createdIds.length`), `submittedCount` parity (`snapshot.ts`), and string-only `registerPrompt.argsSchema` | High | Accept | Phase 1, Phase 2 |
| 6 | Calling `loadClassCurriculumSummary` risks unchunked `inArray` on `syllabusLessonMaterial` (>100 D1 bind limit) | Medium | Accept | Phase 1 |
| 7 | `makeD1Shim.batch` needs `BEGIN`/`COMMIT`/`ROLLBACK` transaction wrapper for faithful D1 test behavior | Medium | Accept | Phase 2 |
| 8 | Enforce `TIME_REGEX`, `parseStartDateStrict`, and trimmed `note` cap inside `createClassAssignment` & MCP input schema | Medium | Accept | Phase 1, Phase 2 |

## Validation Log

### Verification Results
- **Validator:** `ak plan validate ./plans/261202-1245-mcp-assign-session-homework` — `[OK]` valid plan directory (đã xác nhận sau khi áp dụng 8 Red-Team findings).

<!-- slug: mcp-assign-session-homework -->
