---
phase: 2
title: "Cắt buổi còn gắn tài liệu"
status: pending
priority: P1
dependencies: []
---

# Phase 2: Cắt buổi còn gắn tài liệu

## Goal
`sync-class-sessions-prod` có tuỳ chọn tường minh, mặc định tắt, để gỡ liên kết tài liệu ở các buổi bị cắt.

## Files to Create / Modify
- Modify: `packages/db/src/audit/sync-class-sessions.ts`, `packages/db/src/audit/sync-class-sessions.test.ts`
- Modify: `packages/db/scripts/sync-class-sessions-prod.ts`
- Modify: `.github/workflows/sync-class-sessions-prod.yml`, `scripts/ci-workflow.test.mjs`

## Tasks & Steps

### Task 2.1 — Test đỏ
- Steps: test cắt lớp có tài liệu ở buổi bị cắt và buổi giữ lại. Không bật tuỳ chọn → lỗi `lesson_material`. Bật → chỉ link ở ngày bị cắt mất, `material` còn nguyên, `verify.ok = true`, chạy rollback hai lần thì mọi cột của `lesson_material` và `stateHash` về như cũ. Test workflow: input `detach_trimmed_materials` mặc định `false`.
- Verify: `pnpm --filter @teacher-os/db exec vitest run src/audit/sync-class-sessions.test.ts` thoát khác 0 vì assertion.

### Task 2.2 — Mã
- Steps:
  1. Audit đọc đủ cột `lesson_material`; preimage lưu các dòng này.
  2. `detachTrimmedMaterials` (mặc định `false`): gom link ở `allDeletedDates` thay vì throw.
  3. Xoá theo cặp `(date, material_id)` trong đúng org và lớp, tối đa 20 cặp mỗi câu, chạy sau chốt chặn `attendance_absence_shift` và ngay trước lệnh xoá `lesson`.
  4. Rollback đủ 10 cột, mỗi liên kết một câu và chỉ khi tài liệu còn trong kho, để một file bị xoá sau này không làm hỏng các liên kết khác.
  5. `expectedStateHash` bỏ các link đã gỡ. Preview in số link theo ngày và mã đối chiếu của SQL hoàn tác, không in ID.
  6. CLI `--detach-trimmed-materials`; workflow input boolean `detach_trimmed_materials`, mặc định `false`.
- Success criteria: mặc định không đổi hành vi; không câu SQL nào chạm bảng `material`.
- Verify: lệnh ở 2.1, `node --test scripts/ci-workflow.test.mjs`, `pnpm --filter @teacher-os/db check-types` đều thoát 0.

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
