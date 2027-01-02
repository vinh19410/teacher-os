---
phase: 4
title: "Bằng chứng và tài liệu"
status: completed
priority: P1
dependencies: [1, 2, 3]
---

# Phase 4: Bằng chứng và tài liệu

## Goal

Từng điều kiện hoàn thành có bằng chứng chạy được, và tài liệu nói đúng hành vi mới.

## Tasks

### Task 4.1 — E2E
- Thêm một test vào `apps/e2e/specs/shadowing-lesson.spec.ts`: bài shadowing tải tệp IPA, bài MCQ không tải; bấm từ bằng chuột và bàn phím; mở từ rồi cuộn và bấm nút khác thì nút đó vẫn nhận cú bấm; mở từ A rồi bấm từ B; tải lại trang giữ công tắc; không tràn ngang ở 3 viewport, light và dark; chụp ảnh khi có `CAPTURE_POT_DIR`.
- Verify: `pnpm --filter e2e e2e specs/shadowing-lesson.spec.ts specs/assignment-preview-parity.spec.ts` với port override exit 0.

### Task 4.2 — Tài liệu
- `docs/study-packs-runbook.md`: mục 3.2 về nguồn dữ liệu, cách sinh lại, bảng chọn tay, giọng. `DESIGN.md`: cặp từ–phiên âm. `AGENTS.md`: một gạch đầu dòng. `docs/production-release-runbook.md` không đổi vì không có migration.

### Task 4.3 — Gate
- Kiểm bản build còn dòng «Carnegie Mellon University» trong tệp `.txt`.
- Verify: `pnpm exec biome check .`, `pnpm check-types`, `pnpm build`, `pnpm test` exit 0.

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
