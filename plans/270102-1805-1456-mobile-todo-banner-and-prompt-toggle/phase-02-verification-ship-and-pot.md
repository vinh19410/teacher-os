---
phase: 2
title: "Verification, Ship & POT"
status: completed
priority: P3
effort: "30m"
dependencies: [1]
---

# Phase 02: Verification, Ship & POT

## Goal
Thay đổi nằm trên `develop`, staging xanh, và issue #1456 có bằng chứng.

## Files to Create
- `plans/reports/1456-{todo-banner,prompt-toggle}-{1440,768,375}-{light,dark}.png` và ảnh 320px sáng.

## Tasks & Steps

### Task 2.1 — Gate local và ảnh
- Goal: gate xanh, ảnh đủ viewport và theme.
- Steps: chạy lint, kiểu, test của `student` và `web`, `design:compare`; chụp ảnh bằng trình duyệt thật và mở từng ảnh ra xem.
- Success criteria: không tràn ngang, không chữ bị cắt.
- Verify: `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter student test`, `pnpm --filter web test`, `pnpm test:ci-workflow`, `pnpm design:compare` và hai file spec E2E (`student-class-detail.spec.ts`, `teacher-grade-submission.spec.ts`, chạy đủ cả file) đều thoát 0.

### Task 2.2 — Review, PR, merge
- Goal: PR vào `develop` được review và merge theo `ak-ship beta`.
- Steps: review độc lập; commit `fix(student,web): ...`; mở PR tiếng Việt; chờ CI xanh; `kongming` xem lại toàn bộ; squash merge; theo dõi CI và deploy staging của commit merge.
- Success criteria: không còn phát hiện Critical hoặc Important.
- Verify: `gh pr view <PR> --json state` là `MERGED` và mọi run của merge SHA là `success`.

### Task 2.3 — POT
- Goal: comment trên #1456 nêu từng tiêu chí và bằng chứng, ảnh ghim theo SHA.
- Steps: đăng bằng `gh issue comment 1456 --body-file`.
- Success criteria: mọi link ảnh mở được.
- Verify: `gh issue view 1456 --comments` chứa comment POT và mỗi URL ảnh trả về file có thật trong commit đó.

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
