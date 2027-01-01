---
title: "Phase 6: E2E, tài liệu và cổng cuối"
status: todo
---

# Phase 6: E2E, tài liệu và cổng cuối

## Goal
Luồng chạy thật từ đầu tới cuối và tài liệu khớp hành vi.

## Tasks & Steps

### Task 6.1 — E2E spec
- Goal: chứng minh luồng chính.
- Target files: `apps/e2e/specs/test-delivery.spec.ts` (mới).
- Steps: giáo viên tạo bộ Other gồm Grammar và Writing, giao cho lớp; học viên mở bộ đề, nộp phần 1, bấm sang phần 2, nộp; giáo viên thấy 2/2 và chấm phần Writing; học viên thấy điểm phần đó. Chụp ảnh ở 1440×900, 768×1024, 375×812, sáng và tối; kiểm thêm 320px và đi bằng bàn phím.
- Success criteria: spec xanh và ảnh không vỡ bố cục.
- Verify: `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/test-delivery.spec.ts` exits 0. Run `assignment-test-create`, `center-set-copies`, `teacher-homework-hub`, `class-assign` and `exam-session-release` the same way; each exits 0.

### Task 6.2 — Docs
- Goal: tài liệu đúng với hành vi.
- Target files: `CHANGELOG.md`, `AGENTS.md`, `docs/production-release-runbook.md`.
- Steps: mục `### Added` ngày 2027-01-01; một đoạn vận hành về bộ đề đã giao và ba cột; mục lùi Worker: các phần hiện thành bài lẻ, đổi hạn hoặc thu hồi lúc đó chỉ tác động từng phần, liên kết `/learn/tests/…` đã gửi sẽ không mở được. Câu SQL ở mục «Held test papers» thêm `test_delivery_key`, `test_title` và dặn mở trọn nhóm.
- Success criteria: không có dữ liệu riêng tư, không ghi mã plan.
- Verify: no verification needed.

### Task 6.3 — Gates
- Goal: cả repo xanh.
- Target files: không.
- Steps: chạy các lệnh ở Verify qua `ak host gate --`, chạy `pnpm design:compare`, khôi phục PNG do E2E ghi đè.
- Success criteria: mọi lệnh thoát 0.
- Verify: `pnpm exec biome check .`, `pnpm check-types` and `pnpm test` each exit 0; `git status --porcelain '*.png'` lists only new evidence images.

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
