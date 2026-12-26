---
title: "Keep English-Only Exercise Descriptions (intro) Across Study Packs + Migration 0123"
description: "Loại bỏ phần mô tả tiếng Việt trong trường intro của toàn bộ 142 bài tập tự học (foun-gt1-discipline và first-step-gt2), giữ nguyên mô tả tiếng Anh chuẩn và đồng bộ DB qua migration 0123."
status: completed
priority: P2
effort: "4h"
branch: vinh19410/english-only-description
mode: both
route: feature
tags: [study-pack, seed-data, db-migration, i18n]
blockedBy: []
blocks: []
created: 2026-12-07
---

# Keep English-Only Exercise Descriptions (`intro`) Across Study Packs + Migration `0123`

## Overview

Ảnh phản hồi trên bài `sysex-foun-gt1-b13` (*Buổi 13 — Present Simple: Verb 'To Be'*) gạch đỏ dòng hướng dẫn tiếng Việt (`Hoàn thành mỗi câu sau với dạng đúng của động từ 'to be'...`) dưới phần mô tả tiếng Anh (`Complete each sentence with the correct present simple form of 'to be'...`), yêu cầu giữ lại phần tiếng Anh và bỏ bớt phần tiếng Việt ở mô tả bài tập.

Rà soát toàn bộ seed data `packages/db/seed-data/study-packs/` xác nhận:
- `packages/db/seed-data/study-packs/foun-gt1-discipline.json`: 69/69 bài có `intro` song ngữ hoặc tiếng Việt (`b01`–`b23` dạng `EN\nVI`, `b25`/`b27`–`b46` dạng `VI. / EN.`, `b47`–`b56`/`b59`/`b61`/`b64`/`b67`/`b68` dạng `VI. EN.`, `b24`/`b26`/`b58`/`b60`/`b62`/`b65`/`b69` dạng `VI. Write ONE WORD ONLY...`, và `b57`/`b63`/`b66` chỉ có tiếng Việt).
- `packages/db/seed-data/study-packs/first-step-gt2.json`: 73/73 bài đều có `intro` dạng `EN\nVI` (48 bài reading, 13 bài shadowing, 12 bài listening notes).

## Locked Scope & Explicit Non-Goals

- **Locked Scope:**
  1. Chuẩn hóa trường `intro` của đủ 142 bài trong `foun-gt1-discipline.json` (69) và `first-step-gt2.json` (73) thành mô tả tiếng Anh đơn dòng, súc tích và giữ nguyên ngữ nghĩa.
  2. Tạo Drizzle migration `0123_english_only_study_pack_intros.sql` (4 câu SQL có `--> statement-breakpoint`, mỗi câu dưới ~25 KB để an toàn với giới hạn statement D1 100 KB) cập nhật `study_pack_exercise` (có `updated_at`) và `assignment_prompt` chưa bị chỉnh sửa (cả active `library_exercise:<id>` lẫn retired `library_exercise:<id>@superseded:...`), file SQL giống hệt từng byte giữa `develop` và `main` để ledger `__alchemy_migrations` không lệch hash khi promote về sau.
  3. Bổ sung contract test trong `packages/api/src/study-pack-seed.contracts.test.ts` và migration test trong `apps/server/src/study-pack-english-intros-migration.test.ts`.
  4. Verify local gates, chụp ảnh 3 viewport (Light/Dark) làm POT, review, ship beta (`develop`) rồi ship stable (`main`).
- **Explicit Non-Goals:**
  - Không xóa tiếng Việt trong `passage` (ví dụ `Grammar Guide` của `b13`).
  - Không đổi `title`, `note`, `pack.title`, `pack.description`, `items[].note`, `questions[]`, `optionBank`, `transcript`, `audioUrl`, `audioKey`, `imageUrl`.
  - Không sửa `quiz_attempt` snapshots, dòng đã được giáo viên chỉnh sửa, prompt custom (`library_ref IS NULL`), `library_test_part:*`, hay dữ liệu mẫu trong `apps/admin`.
  - Không chạy full E2E ở local (`AGENTS.md`).

## Plan & Validation Receipt

- Đã xác minh pipeline migration `prepareFlatMigrations` + `@alchemy.run/sql` (Alchemy key theo tên file + SHA-256 hash; đồng nhất `0123_english_only_study_pack_intros.sql` giữa `develop` [sau `0122`] và `main` [sau `0119`] tránh `RewrittenMigrationHistoryError`).
- Đã kiểm tra bảo vệ edit safety: `REPLACE(intro, CHAR(13), '') = m.old_intro`, dùng `=` và `SUBSTR(library_ref, 1, ...)` thay vì SQLite `LIKE`, không cập nhật `updated_at` trên `assignment_prompt` (bảng không có cột này), và dùng `' || CHAR(10) || '` cho xuống dòng trong SQL literal.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [TDD Tests, Seed JSON Updates & Migration 0123](./phase-01-seed-migration-and-tests.md) | Completed |
| 2 | [Local Gates, 3-Viewport Visual QA, Review & Dual-Stage Ship](./phase-02-visual-qa-review-and-dual-ship.md) | Completed |

## Acceptance Criteria

- [x] Toàn bộ 142/142 bài trong `foun-gt1-discipline.json` (69) và `first-step-gt2.json` (73) có `intro` chỉ bằng tiếng Anh (không dấu tiếng Việt, không xuống dòng `\n`/`\r`, không còn `" / "` song ngữ), trong khi `passage` (gồm Grammar Guide `b13`) và các trường khác giữ nguyên.
- [x] Migration `0123_english_only_study_pack_intros.sql` nâng cấp 142/142 dòng `study_pack_exercise` và `assignment_prompt` (active + `@superseded:`) khớp byte-for-byte với seed JSON (`verifyStudyPackContentParity() === true`), idempotent, bảo toàn dòng đã sửa/custom/`library_test_part`/wildcard trap/`quiz_attempt`, chạy sạch qua Drizzle `migrate()`, `client.executeMultiple()`, và `prepareFlatMigrations()`.
- [x] `pnpm exec biome check .`, `pnpm check-types`, `@teacher-os/api`, `@teacher-os/db`, `@teacher-os/infra`, `@teacher-os/ui`, và `server` tests liên quan pass 100%.
- [x] Visual QA 3 viewport (`1440×900`, `768×1024`, `375×812`) Light + Dark xác nhận `b13` hiển thị `intro` chỉ tiếng Anh, `Grammar Guide` nguyên vẹn, không lỗi layout, POT đầy đủ trên GitHub issue, và cả Beta PR (`develop`) + Stable PR (`main`) đều merge & CI/deploy xanh.

<!-- slug: english-only-study-pack-intros -->
