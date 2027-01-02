---
phase: 4
title: "Nội dung, E2E, tài liệu"
status: completed
priority: P1
dependencies: [1, 2]
---

# Phase 4: Nội dung, E2E, tài liệu

## Goal
13 bài cũ và bài Kiki có mốc đúng; có bằng chứng trên trình duyệt thật.

### Task 4.1 — Đo mốc
- Goal: mốc cho từng câu của 13 bài và 12 câu của trailer.
- Target files: `packages/db/seed-data/study-packs/first-step-gt2.json`, `packages/db/seed-data/study-packs/shadowing-samples.json`, `packages/db/src/seed/study-packs.ts` (tiền tố, số lượng), `apps/server/src/routes/admin-library.test.ts` (số bài cố định).
- Steps: so thời lượng MP3 của từng bài với video, lệch quá 300 ms thì bài đó không dùng mốc cho MP3; nhận dạng có mốc từng từ, khớp với `stem`, cắt từng đoạn và nhận dạng lại. Audio chỉ ở thư mục tạm, không lên R2. Lời và mốc của Kiki tự đo, bản dịch tự viết.
- Success criteria: mọi câu có mốc, nằm trong thời lượng video; đoạn cắt nhận dạng lại khớp `stem`, câu lệch được xem lại từng câu.
- Verify: test seed khẳng định 13/13 bài đủ mốc và bài Kiki có 12 câu; `pnpm --filter @teacher-os/db exec vitest run src/seed/study-packs.test.ts` và `pnpm --filter @teacher-os/api exec vitest run src/study-pack-seed.contracts.test.ts` exit 0. Chạy seed thật trên libsql local hai lần liên tiếp với `--verify`: lần đầu ghi, lần hai không ghi gì, cả hai exit 0.

### Task 4.2 — Bằng chứng trên trình nhúng thật
- Goal: đo sai số dừng của cả 12 câu Kiki ở 1×.
- Success criteria: mọi câu có `|điểm dừng - endMs| <= 300 ms`.
- Verify: script đo in 12/12 đạt.

### Task 4.3 — E2E và tài liệu
- Target files: `apps/e2e/specs/shadowing-lesson.spec.ts`, `apps/e2e/specs/helpers-quiz.ts`, `docs/study-packs-runbook.md`, `docs/production-release-runbook.md`, `AGENTS.md`.
- Steps: spec giả lập trang nhúng bằng `page.route` nên không phụ thuộc mạng; một ca video chạy, một ca video lỗi vẫn nộp được. Runbook ghi: mốc của bài seed sửa trong JSON; bước backup và gỡ mốc trước khi lùi Worker.
- Verify: `pnpm --filter e2e e2e shadowing-lesson.spec.ts` với port override exits 0.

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
