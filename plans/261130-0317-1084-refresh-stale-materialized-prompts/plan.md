---
title: "Refresh or supersede stale materialized study-pack exercise prompts (#1084)"
description: "Làm mới hoặc tách phiên bản các prompt library_exercise đã materialize khi nội dung nguồn thay đổi giữ nguyên ID, đồng thời bổ sung công cụ và workflow audit read-only trên D1 (#1084 / TD-21)."
status: completed
priority: P1
effort: "3h"
tags: [bugfix, study-packs, db, audit]
created: 2026-11-30
---

# Refresh or supersede stale materialized study-pack exercise prompts (#1084)

## Overview

Giải quyết lỗi TD-21 ở issue #1084: `materializePrompts` (`apps/server/src/lib/study-pack-clone.ts`) trước đây chèn `assignment_prompt` bằng `.onConflictDoNothing()` trên `(org_id, library_ref)` và không đối chiếu lại nội dung khi `library_exercise` giữ nguyên ID nhưng đổi nội dung/kỹ năng (như đợt cập nhật 73 bài `First Step/GT2` ngày 2026-11-29). Khi một tổ chức giao lại bộ đề cho lớp mới, `study-pack-assign.ts` lấy `title` từ `library_exercise` mới nhưng `promptId` trỏ về bản prompt cũ của tổ chức — dẫn tới tiêu đề mới đi kèm nội dung/kỹ năng cũ.

Giải pháp xử lý triệt để tại `materializePrompts` cho riêng `library_exercise` (giữ nguyên bất biến INF-03 cho `library_test_part`), đồng thời bổ sung module/CLI/workflow audit read-only trên D1 (`audit-1084.yml`) để kiểm tra dữ liệu thực tế trên staging và production:
1. **Prompt stale chưa bị tham chiếu** (`class_assignment`, `assignment_test_part`, `study_pack_item` với `source_kind = 'org_prompt'`): cập nhật tại chỗ nguyên tử qua `UPDATE ... WHERE NOT EXISTS ... RETURNING id` trong `db.batch`.
2. **Prompt stale đang bị tham chiếu**: giữ nguyên toàn bộ nội dung bản cũ cho lớp/attempt đang chạy, đổi `library_ref` của bản cũ sang `<canonicalRef>@superseded:<promptId>` (vẫn `NOT NULL` để ẩn khỏi ngân hàng đề tự soạn và giữ trạng thái library ref), đồng thời chèn bản mới mang `<canonicalRef>` trong cùng `db.batch`.
3. **Audit read-only D1**: module `packages/db/src/audit/study-pack-materialized-prompts.ts`, CLI `packages/db/scripts/audit-1084-study-pack-prompts.ts`, và workflow `.github/workflows/audit-1084.yml` (mô phỏng `audit-663.yml`, ẩn `org_id` khi `--public-logs`).

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Khi `library_exercise` đổi nội dung/kỹ năng giữ nguyên ID, `materializePrompts` tự đồng bộ prompt của org trước khi giao lại | P0 |
| 2 | Bảo toàn nguyên vẹn lịch sử lớp cũ, `class_assignment`, `quiz_attempt`, và bất biến INF-03 của `library_test_part` | P0 |
| 3 | Bổ sung công cụ + workflow `audit-1084.yml` đọc-only an toàn cho D1 staging/production, ẩn UUID/org ID trên log công khai | P1 |
| 4 | Vượt qua toàn bộ local quality gates, code review độc lập, merge beta vào `develop`, verify staging CI + chạy `audit-1084.yml` trên staging và đăng POT lên #1084 | P1 |

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Refresh or Supersede Stale Exercise Prompts (TDD)](./phase-01-materialize-prompts-refresh.md) | Done |
| 2 | [Phase 2: Read-Only D1 Audit Tooling & Workflow](./phase-02-audit-1084-tooling-and-workflow.md) | Done |
| 3 | [Phase 3: Docs Sync, Review, Beta Ship, Staging Audit & POT](./phase-03-docs-review-ship-and-pot.md) | Done |

## Success Criteria

- [x] `materializePrompts` cập nhật tại chỗ prompt `library_exercise` stale chưa bị tham chiếu và tách bản mới (`<ref>@superseded:<promptId>`) nếu bản cũ đang bị `class_assignment`, `assignment_test_part`, hoặc `study_pack_item(org_prompt)` tham chiếu.
- [x] Giao lại bộ đề có `library_exercise` đã đổi tiêu đề/kỹ năng/nội dung cho lớp mới cho `class_assignment.title` và `assignment_prompt` khớp hoàn toàn bản mới, trong khi lớp/attempt cũ vẫn nguyên vẹn.
- [x] `library_test_part` giữ nguyên hành vi INF-03 (không ghi đè bản của org).
- [x] Audit module, CLI, và `.github/workflows/audit-1084.yml` hoạt động read-only, vượt test đơn vị và `scripts/ci-workflow.test.mjs`, che toàn bộ `org_id` khi bật `--public-logs`.
- [x] `pnpm check`, `pnpm check-types`, `pnpm --filter @teacher-os/db test`, `pnpm --filter server test`, `pnpm test:ci-workflow` pass; PR beta merge vào `develop`, `CI` + `Deploy Staging` xanh, `audit-1084.yml` chạy xanh trên staging và có POT trên #1084.

## Red Team Review

- **Giả định & Cạnh tranh đồng thời (Race conditions):**
  - Nếu hai request giao bộ đề chạy đồng thời khi prompt đang bị tham chiếu: Step A (`NOT EXISTS`) không trả về `id`; Step B đọc lại `assignment_prompt` hiện hành theo `(org_id, library_ref)`, bỏ qua nếu một caller đồng thời đã cập nhật xong (`isExercisePromptSynced`), còn nếu chưa thì thực hiện cặp `UPDATE library_ref` + `INSERT` trong cùng `db.batch` và dùng `.onConflictDoNothing()` ở `INSERT`.
  - Nếu một `class_assignment` được tạo chen vào đúng trước Step A: `WHERE NOT EXISTS (...)` nằm trong chính câu `UPDATE` nên câu `UPDATE` trả 0 dòng và tự động rơi sang Step B supersede thay vì ghi đè bản đã giao.
- **Giới hạn D1 bind & payload:**
  - Giữ nguyên `D1_PROMPT_CLONE_INSERT_CHUNK = 3` và `D1_PACK_ITEM_INSERT_CHUNK = 10` (bảo toàn test assert hằng số trong `study-pack-clone.test.ts`).
  - Step A chia `db.batch` tối đa `D1_PROMPT_REFRESH_BATCH_CHUNK = 10` UPDATE/batch (mỗi câu ~30 binds <= 100).
  - Step B chia `db.batch` tối đa `D1_PROMPT_SUPERSEDE_PAIR_CHUNK = 5` cặp (10 statement/batch, <= 31 binds/statement).
- **Bảo toàn proxy `db.batch` trong test cũ (`study-pack-assign.test.ts`):**
  - Khi `staleExercises.length === 0`, tuyệt đối không gọi `db.batch` ở Step A/B để không làm lệch hook `freshHookFired` / `fkHookFired` trên `db.batch`.
- **An toàn dữ liệu & Bảo mật:**
  - Bản cũ khi retire dùng `<canonicalRef>@superseded:<promptId>` (không bao giờ set `NULL`) để tiếp tục ẩn khỏi ngân hàng đề tự soạn (`listAssignmentPrompts`, `snapshot.ts`, `deleteAssignmentPrompt`) và giữ `hasLibraryRef = true`.
  - Khi nâng cấp lần nữa (v2 -> v3), `@superseded:<v2PromptId>` khác `@superseded:<v1PromptId>` nên không đụng unique index `(org_id, library_ref)`.
  - Câu SQL audit dùng `SUBSTR(ap.library_ref, 1, ?) = ?` thay cho `LIKE` để dấu `_` trong `library_exercise:` không biến thành wildcard khớp nhầm `libraryXexercise:`.
  - `audit-1084.yml` chỉ dùng `permissions: contents: read`, không có cờ ghi, bắt buộc `--public-logs` và chia sẻ `concurrency` với deploy.
