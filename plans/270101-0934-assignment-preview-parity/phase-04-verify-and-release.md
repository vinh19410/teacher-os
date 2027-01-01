---
phase: 4
title: "Kiểm chứng và phát hành"
status: pending
priority: P1
effort: "3h"
dependencies: [3]
---

# Phase 4: Kiểm chứng và phát hành

## Goal
Có bằng chứng hai màn giống nhau trên trình duyệt thật, rồi lên staging và production.

## Files to Create / Modify
- Create: `apps/e2e/specs/assignment-preview-parity.spec.ts`
- Modify: các spec dùng màn xem trước (`assignment-bank`, `assignment-prompt-create`, `assignment-prompt-reading-types`, `hybrid-multi-skill-assignment`, `rich-text-content`, `class-assign`, `teacher-listening-audio-upload`, `study-pack`, `student-reading-illustration`, `shadowing-lesson`), `DESIGN.md`, `docs/codebase-summary.md`

## Tasks & Steps

### Task 4.1 — Spec so sánh hai màn
- Steps: giao cùng một đề, mở màn học viên và bản xem trước, so DOM đã chuẩn hóa và vị trí các khối ở ba viewport; chặn mọi request ghi khi xem trước.
- Verify: `pnpm --filter e2e e2e assignment-preview-parity` exits 0 (cổng 8100–8105).

### Task 4.2 — Cập nhật spec cũ và tài liệu
- Verify: chạy từng spec đã sửa, exits 0; `pnpm check-types` và `pnpm exec biome check .` exit 0.

### Task 4.3 — Phát hành
- Steps: PR vào `develop`, chờ staging xanh; cherry-pick sang nhánh từ `origin/main`, PR vào `main`, chờ E2E đầy đủ xanh rồi merge và theo dõi deploy. Không có migration.
- Verify: smoke check của `deploy-staging.yml` và `deploy.yml` xanh ở đúng commit.

## Rollback
Revert commit squash; không có dữ liệu hay schema cần hoàn tác.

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
