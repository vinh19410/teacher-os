---
phase: 2
title: "Kiểm chứng và phát hành"
status: in-progress
priority: P1
effort: ""
dependencies: [1]
---

# Phase 2: Kiểm chứng và phát hành

## Goal
Chứng minh bản xem trước giống màn học viên, cập nhật tài liệu, phát hành beta rồi production.

## Tasks & Steps

### Task 2.1 — E2E
- Target files: `apps/e2e/specs/assignment-test-create.spec.ts` (thay phần kiểm tờ giấy thi, giữ khẳng định không lộ đáp án), `apps/e2e/specs/assignment-preview-parity.spec.ts` (thêm bộ đề được giao: so từng phần giữa học viên và giáo viên).
- Verify: chạy lẻ hai spec trên với port 8100–8105, thoát 0.

### Task 2.2 — Tài liệu
- Target files: `DESIGN.md` (mục #1419), `CHANGELOG.md`, `docs/_reverse/assignment-tests/` (UC-07, luồng F4, FR-013, NFR-005, `_evidence.md`, `reverse-sources.md`), `docs/codebase-summary.md`.
- Verify: `git grep -n "test-preview-paper"` chỉ còn trong `plans/`.

### Task 2.3 — Gate và phát hành
- Steps: biome, check-types, test web, `pnpm test:ci-workflow`; PR vào `develop`; staging xanh; cherry-pick lên nhánh từ `origin/main`; PR vào `main`; E2E đầy đủ xanh mới merge; theo dõi deploy production.
- Hoàn tác: revert commit. Không có migration hay dữ liệu cần khôi phục.
- Verify: mọi check của hai PR và hai lượt deploy đều đạt.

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
