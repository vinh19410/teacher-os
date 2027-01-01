---
phase: 3
title: "Tài liệu, E2E, phát hành staging"
status: completed
priority: P2
dependencies: [1, 2]
---

# Phase 3: Tài liệu, E2E, phát hành

## Goal
Hành vi được ghi lại, có một spec E2E đi trọn luồng, và chạy trên staging.

## Tasks & Steps

### Task 3.1 — E2E
- Target files: `apps/e2e/specs/exam-session-release.spec.ts`
- Steps: lớp có giáo trình với buổi thi tương lai → giao bài → học viên không thấy → giáo viên mở sớm → học viên thấy.
- Verify: `pnpm --filter e2e e2e exam-session-release` với cổng 8100/8101/8103/8104/8105 thoát 0.

### Task 3.2 — Tài liệu
- Steps: một mục trong `AGENTS.md`, một dòng `CHANGELOG.md`, `docs/codebase-summary.md` nếu có mục giao bài.
- Verify: `pnpm exec biome check .` thoát 0.

### Task 3.3 — Phát hành
- Steps: PR vào `develop`, review, merge, theo dõi `deploy-staging.yml`, đăng POT lên issue.
- Verify: run `deploy-staging.yml` của merge commit có kết luận `success`.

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
