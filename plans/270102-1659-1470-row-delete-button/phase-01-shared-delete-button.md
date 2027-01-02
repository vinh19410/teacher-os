---
phase: 1
title: "Nút dùng chung, kiểm chứng và ship beta"
status: in-progress
priority: P3
dependencies: []
---

# Phase 01: Nút dùng chung, kiểm chứng và ship beta

## Task 1.1: Nút dùng chung
- Goal: có `RowDeleteButton` trong `apps/web/src/components/ui/row-delete-button.tsx` với `label`, `onClick`, `iconOnly`, `disabled`, `lockedReason`, `data-testid`.
- Success criteria: có `lockedReason` thì nút vẫn focus được, không gọi `onClick`, và báo lý do bằng toast.
- Verify: `ak host gate -- pnpm --filter web exec vitest run src/components/ui/row-delete-button.test.tsx` thoát mã 0.

## Task 1.2: Thay nút ở bốn trang
- Target files: `routes/_auth/assignments/packs/index.tsx`, `components/syllabus/delete-syllabus-button.tsx`, `routes/_auth/courses/index.tsx` (nhóm và khóa học), `components/templates/templates-workspace.tsx`.
- Giữ nguyên `aria-label` và `data-testid` đã có vì spec E2E đang dùng.
- Verify: chạy test của bốn trang và `src/test/shared-content-pages.test.tsx`, thoát mã 0.

## Task 1.3: Quy ước
- Target file: `DESIGN.md`, ngay sau dòng nói về `danger`.
- Verify: `no verification needed`.

## Task 1.4: Gate và bằng chứng
- Verify: `pnpm exec biome check .`, `pnpm check-types`, test của `web` đều thoát mã 0; có ảnh ba viewport sáng/tối trong `plans/reports/1470-*.png`; tương phản chữ đỏ từ 4.5:1 trên nền thực tế.

## Rollback
Revert commit. Không có thay đổi API hay dữ liệu.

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
