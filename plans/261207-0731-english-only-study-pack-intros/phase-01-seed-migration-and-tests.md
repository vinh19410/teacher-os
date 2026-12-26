---
phase: 1
title: "TDD Tests, Seed JSON Updates & Migration 0123"
status: completed
priority: P1
effort: "2h"
dependencies: []
---

# Phase 1: TDD Tests, Seed JSON Updates & Migration `0123`

## Goal

Cập nhật trường `intro` của 142 bài tập tự học trong `foun-gt1-discipline.json` (69 bài) và `first-step-gt2.json` (73 bài) thành tiếng Anh thuần, viết migration `0123_english_only_study_pack_intros.sql` an toàn/idempotent kèm metadata Drizzle, và khóa hành vi bằng contract + migration tests.

## Files to Create / Modify

- Modify: `packages/db/seed-data/study-packs/foun-gt1-discipline.json`
- Modify: `packages/db/seed-data/study-packs/first-step-gt2.json`
- Create: `packages/db/src/migrations/0123_english_only_study_pack_intros.sql`
- Create: `packages/db/src/migrations/meta/0123_snapshot.json`
- Modify: `packages/db/src/migrations/meta/_journal.json`
- Modify: `packages/api/src/study-pack-seed.contracts.test.ts`
- Create: `apps/server/src/study-pack-english-intros-migration.test.ts`

## Steps

1. Lưu lại đầy đủ 142 cặp `(exercise_id, old_intro, new_intro)` trước khi sửa file JSON.
2. Cập nhật `intro` trong `foun-gt1-discipline.json` (69 bài) và `first-step-gt2.json` (73 bài) giữ nguyên định dạng tab JSON và toàn bộ trường khác.
3. Sinh `packages/db/src/migrations/0123_english_only_study_pack_intros.sql` gồm 4 statements tách bởi `--> statement-breakpoint` (mỗi statement dưới ~25 KB), guard `REPLACE(intro, CHAR(13), '') = m.old_intro`, `=` + `SUBSTR(library_ref, ...)`, không cập nhật `updated_at` trên `assignment_prompt`.
4. Tạo `meta/0123_snapshot.json` và thêm entry `0123_english_only_study_pack_intros` vào `meta/_journal.json`.
5. Thêm test contract tiếng Anh trong `packages/api/src/study-pack-seed.contracts.test.ts` và tạo `apps/server/src/study-pack-english-intros-migration.test.ts` (parity, CRLF, `@superseded:`, INF-03 edit safety, idempotency, D1 statement size < 50 KB, dynamic journal chain + `migrate()`).
