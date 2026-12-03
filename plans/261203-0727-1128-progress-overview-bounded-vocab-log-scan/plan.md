---
title: "Bound vocab_review_log scans in GET /progress/overview"
description: "Loại bỏ hai truy vấn quét toàn bộ lịch sử vocab_review_log trong GET /api/kernel/vocab/progress/overview bằng index tổng hợp (student_id, deck_id, reviewed_at), correlated MAX(reviewed_at), tái dùng activityRows 30 ngày và WITH RECURSIVE EXISTS skip-scan cho học viên chạm biên 30 ngày."
status: completed
issue: 1128
priority: P1
effort: "2h"
tags: [perf, server, db, vocab, issue-1128]
created: 2026-12-03
---

# Tối ưu truy vấn `vocab_review_log` trong `GET /progress/overview` (#1128)

## Overview

`GET /api/kernel/vocab/progress/overview` ([vocab-teacher.ts](file:///root/orca/workspaces/teacher-os/perf-server-progress-overview-scans-the-entire-v/apps/server/src/routes/vocab-teacher.ts#L1070-L1608)) hiện chạy 2 truy vấn không giới hạn thời gian trên `vocab_review_log` cho mỗi chunk học viên:
1. `streakRows`: `GROUP BY student_id, dayExpr` quét toàn bộ lịch sử để tính streak.
2. `lastActRows`: `GROUP BY student_id, deck_id` quét toàn bộ lịch sử để lấy `max(reviewed_at)` theo học viên và từng bộ từ.

Kế hoạch này thay thế cả 2 truy vấn bằng:
1. Index cộng thêm `vocab_review_log_student_deck_reviewed_idx (student_id, deck_id, reviewed_at)` (migration `0111`).
2. Correlated `MAX(reviewed_at)` qua `COVERING INDEX` ở bước đọc `studentRows` (`"student"."id"` tường minh) và bước A (`enrolledDecks`, `suggestedDecks`, `libraryDecks`).
3. Tái dùng tập ngày hoạt động từ `activityRows` (30 ngày VN) để tính streak, và chỉ chạy `WITH RECURSIVE` (`json_each` + `EXISTS` trên `vocab_review_log_student_reviewed_idx`, giới hạn an toàn `3650` ngày) cho các học viên có chuỗi chạm biên `startOf30DaysVN`.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. Thêm non-unique composite index `vocab_review_log_student_deck_reviewed_idx` trên `(student_id, deck_id, reviewed_at)` trong `packages/db/src/schema/vocab.ts` + sinh migration `0111` bằng `drizzle-kit generate`.
  2. Refactor `GET /api/kernel/vocab/progress/overview` trong `apps/server/src/routes/vocab-teacher.ts` bỏ hoàn toàn `streakRows` & `lastActRows`, bảo toàn 100% hành vi hiển thị `streak` (không áp cap sản phẩm) và `lastActivityAt` (học viên & từng deck, kể cả log từ deck đã xoá/thu hồi).
  3. Bổ sung TDD tests trong `packages/db/src/schema/vocab.test.ts`, `apps/server/src/readiness.test.ts`, và `apps/server/src/routes/vocab-teacher.test.ts` (gồm cả kiểm tra `EXPLAIN QUERY PLAN`).
  4. Đo benchmark Trước/Sau trên SQLite 3.45.1 / libsql với >10k dòng `vocab_review_log`/học viên (ghi rõ VM không có credential D1 production) cho PR và POT comment trên `#1128`.
  5. Cập nhật `docs/production-release-runbook.md` cho migration `0111` theo precedent `#1079`.
- **Explicit Non-Goals:**
  - Không đổi API contract (`VocabProgressOverviewResponse`) hay UI `apps/web`.
  - Không đặt giới hạn streak hiển thị mới (`3650` chỉ là guard đệ quy phòng thủ ~10 năm).
  - Không sửa `GET /api/kernel/vocab/progress`, `apps/server/src/routes/vocab.ts`, hay `apps/server/src/lib/vocab-provision.ts`.
  - Không drop/recreate index cũ `vocab_review_log_student_reviewed_idx`.
  - Không tạo bảng rollup hay SQLite trigger.

## Acceptance Criteria

- [x] Có số đo trước/sau (độ trễ & số bước quét `EXPLAIN QUERY PLAN`) cho học viên có `>10k` dòng `vocab_review_log` trên SQLite 3.45.1 / libsql.
- [x] `streak` và `lastActivityAt` (học viên + từng deck) khớp 100% hành vi hiện tại trên mọi trường hợp biên (streak >30 ngày neo hôm nay / hôm qua, streak >90 ngày, gap tại ngày `-28` nhưng có log ngày `-29`, biên nửa đêm VN `00:00:00.000`/`23:59:59.999`, log cũ hơn 30 ngày trên deck đã xoá/thu hồi ở đủ 3 scope, timestamp tương lai, `>40` học viên chạm biên).
- [x] `vocab-teacher.test.ts`, `readiness.test.ts`, `vocab.test.ts`, `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter @teacher-os/db test`, `VITEST_SKIP_SLOW=1 pnpm --filter server test` pass 100%.
- [x] `docs/production-release-runbook.md` có mục cho migration `0111`.

## Phases

| Phase | Title | File | Status |
|---|---|---|---|
| 1 | Schema & Additive Migration 0111 | [phase-01-schema-and-migration.md](./phase-01-schema-and-migration.md) | Done |
| 2 | Overview Query Refactor (TDD) | [phase-02-overview-query-refactor.md](./phase-02-overview-query-refactor.md) | Done |
| 3 | Benchmark, Runbook Docs & Quality Gates | [phase-03-benchmark-docs-and-gates.md](./phase-03-benchmark-docs-and-gates.md) | Done |

<!-- slug: 1128-progress-overview-bounded-vocab-log-scan -->
