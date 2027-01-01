---
phase: 2
title: "Kiểm chứng và phát hành"
status: in-progress
priority: P1
effort: "1h"
dependencies: [1]
---

# Phase 2: Kiểm chứng và phát hành

## Goal

Bản thay đổi chạy trên staging rồi production với bằng chứng đầy đủ.

### Task 2.1 — Gate local
- Verify: `pnpm exec biome check .`, `pnpm check-types`, `pnpm test` đều thoát 0.

### Task 2.2 — Ảnh bằng chứng
- Steps: chụp thẻ đỏ và popup ở 1440, 768, 375 px, sáng và tối, lưu vào `plans/reports/`.
- Verify: ảnh tồn tại, đã xem lại bằng mắt, không tràn ngang.

### Task 2.3 — Beta rồi stable
- Steps: PR vào `develop`, review, CI xanh, merge, chờ `deploy-staging.yml` xanh. Sau đó cherry-pick lên nhánh từ `origin/main`, đối chiếu `git diff origin/main origin/develop` trên các file đã sửa (thiếu nền thì dừng và báo), PR `chore(release)` vào `main`, full E2E xanh, merge, chờ `deploy.yml` xanh. Không có migration nên không cần backup D1.
- Verify: `gh run view` của hai lượt deploy báo `success`.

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
