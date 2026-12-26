---
phase: 2
title: "Phase 2: Review, Docs, Ship Beta & Stable"
status: done
priority: P2
effort: "30m"
dependencies: [1]
---

# Phase 2: Review, Docs, Ship Beta & Stable

## Goal
Chạy đầy đủ local gates, fresh-context code review, cập nhật docs/changelog/journal, ship Beta PR vào `develop` chờ `Deploy Staging` xanh, tách release branch từ `origin/main` để ship Stable PR vào `main` chờ `CI` + `Deploy Production` xanh, và đăng POT comment lên GitHub issue.

## Files to Create / Modify
- `DESIGN.md`
- `CHANGELOG.md`
- `plans/journals/26-12-01-remove-teacher-class-card-meta-*.md`
- `plans/261201-0950-remove-teacher-class-card-meta/plan.md` & phase files

## Tasks & Steps

### Task 2.1 — Local Quality Gates & Code Review
- Steps:
  1. Chạy `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter web test`.
  2. Ủy thác fresh-context `code-reviewer` kiểm tra diff và xử lý mọi finding Critical/Important.

### Task 2.2 — Docs, Changelog, Journal & Plan Finalization
- Steps:
  1. Ghi nhận thay đổi ở `DESIGN.md`, `CHANGELOG.md` (`## 2026-12-01` → `### Changed`), và tạo journal trong `plans/journals/`.
  2. Cập nhật trạng thái phase và `status: completed` cho plan trước khi commit.

### Task 2.3 — Stage 1: Ship Beta PR → `develop` & Watch `Deploy Staging`
- Steps:
  1. Commit các file thuộc scope trên `vinh19410/remove-teacher-class-card`, push và tạo Beta PR vào `develop`.
  2. Chạy review PR, chờ checks xanh, gắn nhãn `ready to ship beta`, merge `--squash`, và theo dõi `Deploy Staging` đến khi xanh.

### Task 2.4 — Stage 2: Ship Stable PR → `main` & Watch `Deploy Production`
- Steps:
  1. Tạo branch `release/<ISSUE_NUM>-remove-teacher-class-card-meta-main` từ `origin/main`, cherry-pick commit Beta và giải quyết `CHANGELOG.md` sạch sẽ (không kéo commit khác từ `develop`).
  2. Tạo Stable PR vào `main`, review PR, chờ `quality` + `e2e` 6 shards xanh, gắn nhãn `ready to ship stable`, merge `--squash`, và theo dõi `CI` + `Deploy Production` xanh.
  3. Đăng comment POT kèm 6 ảnh permalink theo `MAIN_MERGE_SHA` lên issue và kiểm tra lại comment.
