---
title: "Replace Mô hình Kỷ luật & Bộ đề tự học → Self Study Plan"
description: "Đổi toàn bộ tên gọi Mô hình Kỷ luật / Bộ đề tự học và mô hình self-study trên profile sang Self Study Plan kèm migration D1 idempotent."
status: completed
priority: P1
issue: 1201
branch: vinh19410/rename-to-self-study
created: 2026-12-07
updated: 2026-12-07
---

# Plan: Replace "Mô hình Kỷ luật" & "Bộ đề tự học" → "Self Study Plan"

## Outcome & Scope
Đổi toàn bộ tên gọi sản phẩm **"Mô hình Kỷ luật"** / **"Bộ đề tự học"** (và `"mô hình self-study"` trên trang hồ sơ giáo viên) sang **`Self Study Plan`** (Title Case, có khoảng trắng) trên:
1. 2 bộ đề built-in (`first-step-gt2.json`, `foun-gt1-discipline.json`) — giữ hậu tố `(15 phút/ngày)`, đổi mô tả `"rèn kỷ luật học tập"` → `"duy trì thói quen tự học"`.
2. Migration D1 forward-only, idempotent `0124_rename_study_packs_to_self_study_plan.sql` trên cả `develop` và `main` để cập nhật dữ liệu hiện có trong `study_pack`, `class_study_pack`, `study_pack_exercise`, `study_pack_item`, `assignment_prompt`, `class_assignment`.
3. Toàn bộ nhãn UI, nút bấm, tiêu đề, breadcrumb, thông báo, email nhắc hạn (`apps/web`, `apps/student`, `apps/admin`, `apps/server`).
4. Trang giới thiệu công khai `apps/profile/public/index.html`.
5. Workflows, CLI comments, `docs/study-packs-runbook.md`, unit tests và E2E specs.

## Non-Goals (Giữ nguyên)
- Giữ ID kỹ thuật (`syspack-foun-gt1-discipline`, `syspack-first-step-gt2`, `sysex-*`, `syspackitem-*`), tên file JSON, đường dẫn ảnh `/study-pack-images/...`, tên bảng/cột DB, API endpoints, routes `/assignments/packs*`.
- Giữ nguyên chữ `"bộ đề"` của **Full Test IELTS**, **Kiểm tra đầu vào (Placement Test)** và bộ lọc catalog **Luyện tập**.
- Giữ nguyên tên tab `"Bài tập"` ở trang chi tiết lớp học viên (`apps/student`).
- Giữ nguyên `docs/_reverse/`, `plans/` cũ, lịch sử `CHANGELOG.md` trước đây, và nội dung bài đọc/từ vựng IELTS.

## Acceptance Criteria
- [x] Seed JSON `first-step-gt2.json` và `foun-gt1-discipline.json` dùng tiêu đề `Self Study Plan (15 phút/ngày)` và mô tả `duy trì thói quen tự học`.
- [x] Migration `0124_rename_study_packs_to_self_study_plan.sql` + snapshot `0124_snapshot.json` + `_journal.json` pass `drizzle-kit check`, `flat-migrations.test.ts` và test migration idempotent riêng.
- [x] Toàn bộ UI/email/thông báo study pack trên `web`, `student`, `admin`, `server`, `profile` dùng `Self Study Plan` (không ảnh hưởng Full Test / Placement Test / Practice filter).
- [x] `git grep` không còn sót chuỗi mục tiêu ngoài lịch sử/test migration.
- [x] Pass `biome check .`, `pnpm check-types`, các suite test liên quan, `pnpm build`, E2E `study-pack.spec.ts` + ảnh POT 3 viewport light/dark.
- [ ] Dual-ship (`--ship --both`): Stage 1 Beta PR merge vào `develop` & Deploy Staging xanh; Stage 2 Stable PR (port sạch gồm migration `0124` với snapshot nối từ `0123` của `main`, không kẹp `0120..0122` và `#1193`) merge vào `main` & Deploy Production xanh.

## Phases
- [Phase 1: Seed JSON, D1 Migration 0124 & Server Notifications](./phase-01-seed-migration-and-server.md)
- [Phase 2: UI Labels, Profile, Workflows, Docs & Tests](./phase-02-ui-profile-docs-and-tests.md)
- [Phase 3: QA, POT Screenshots & Dual-Stage Ship](./phase-03-qa-pot-and-dual-ship.md)

## Stage-2 (`main`) Migration Note
Nhánh `main` đã có `0123_english_only_study_pack_intros.sql` (cùng snapshot `id` `"1f0e4753-370e-4dea-82dd-e0606ae9f477"` với `develop`, #1205). Do đó migration data-only `0124_rename_study_packs_to_self_study_plan.sql` ship trên **cả** `develop` (`idx: 124`) lẫn `main` (`idx: 121`, snapshot nối `prevId` tới `0123`), không cherry-pick `0120..0122` hay `#1193`.
