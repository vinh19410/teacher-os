---
phase: 3
title: "Phát hành và sửa dữ liệu"
status: pending
priority: P1
dependencies: [1, 2]
---

# Phase 3: Phát hành và sửa dữ liệu

## Goal
Mã chạy ở staging rồi production, và lớp được yêu cầu kết thúc đúng ở buổi thi cuối kỳ.

## Tasks & Steps

### Task 3.1 — Beta
- Steps: PR vào `develop`, review, CI xanh, merge, chờ `deploy-staging.yml`.
- Verify: lượt deploy của đúng merge commit kết thúc `success`.

### Task 3.2 — Production
- Steps: nhánh từ `origin/main`, cherry-pick đúng commit squash, PR `chore(release): … (v0.0.78)`. Không kèm #1374, không có migration.
- Verify: `git log origin/main..HEAD` chỉ có thay đổi này; PR và `deploy.yml` xanh.

### Task 3.3 — Dữ liệu
- Hạn chót: trước giờ học ngày 2027-01-13. Sau mốc đó buổi này thành buổi đã qua và công cụ từ chối cắt.
- Steps:
  0. Diễn tập dry-run, apply, verify và rollback trên bản sao cục bộ dựng từ bản sao lưu production. Giữ file rollback ngoài repo.
  1. Workflow `sync-class-sessions-prod.yml` từ `main`: `mode=dry-run`, `detach_trimmed_materials=true`, `mark_past_completed=false`, `sync_syllabus_status=false`.
  2. Chỉ tiếp tục khi preview nói: `K_current=26 -> M=11`, ngày bị cắt đúng 15 ngày từ 2027-01-13 đến 2027-03-03, gói học `26 -> 11`, không có buổi quá khứ nào bị đổi, và `Rollback digest` trùng với bản diễn tập (khi đó file rollback cục bộ mới dùng được). Truyền mã này vào `expect_rollback_digest` khi apply. Nếu lệch: không apply, lấy bản sao lưu mới và diễn tập lại.
  3. Ghi mốc giờ, rồi chạy ngay `mode=apply`, `confirm_prod=prod`.
- Verify: log có `Verify: ok=true`, `sessionsTotal=11/11`, `invoiceUnchanged=true`; dry-run sau đó báo `direction=keep`.

## Rollback
- Mã: revert PR phát hành.
- Dữ liệu: runner của GitHub không giữ file rollback. Dùng file rollback của lượt diễn tập. D1 Time Travel là phương án cuối vì nó đưa cả cơ sở dữ liệu về mốc cũ.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
