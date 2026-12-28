---
phase: 1
title: "Sửa token font"
status: completed
priority: P3
effort: "30m"
dependencies: []
---

# Phase 1: Sửa token font

## Goal
`TeacherDesk` chỉ tham chiếu token có thật.

## Files to Create / Modify
- Create: `packages/ui/src/components/illustrations.test.tsx`
- Modify: `packages/ui/src/components/illustrations.tsx`

## Tasks & Steps

Lệnh test dùng ở cả hai task (gọi là TEST):

`ak host gate -- pnpm --filter @teacher-os/ui exec vitest run src/components/illustrations.test.tsx`

### Task 1.1 — Tests Before
- Goal: có test phát hiện token không tồn tại.
- Target files: `packages/ui/src/components/illustrations.test.tsx`.
- Steps: render `TeacherDesk`, `MorningSpot`, `StudentSpot`; gom mọi `var(...)` trong thuộc tính SVG; so với các biến khai báo trong `globals.css`.
- Success criteria: chỉ `TeacherDesk` hỏng, với token thừa là `--`.
- Verify: TEST thoát khác 0, `TeacherDesk` hỏng ở assertion token. Nếu cả ba đạt là sai kỳ vọng.

### Task 1.2 — Sửa
- Goal: thay giá trị sai.
- Target files: `packages/ui/src/components/illustrations.tsx`, thẻ `<text>` trong `TeacherDesk`.
- Steps: đổi `fontFamily="var(--)"` thành `fontFamily="var(--font-sans)"`.
- Success criteria: ba minh họa đều chỉ dùng token đã khai báo.
- Verify: TEST thoát 0, 3 test đạt.

### Regression gate
- `pnpm exec biome check packages/ui/src/components/illustrations.tsx packages/ui/src/components/illustrations.test.tsx` thoát 0.
- `pnpm --filter @teacher-os/ui check-types` thoát 0.
- `pnpm --filter @teacher-os/ui test` thoát 0.

## Rủi ro và rollback
Chỉ đổi một thuộc tính SVG, không đụng dữ liệu hay API. Rollback bằng cách revert commit.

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
