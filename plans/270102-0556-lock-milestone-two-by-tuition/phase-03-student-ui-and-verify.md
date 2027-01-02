---
phase: 3
title: "Học viên: giao diện khóa và kiểm chứng"
status: pending
priority: P1
dependencies: [1, 2]
---

# Phase 3: Học viên: giao diện khóa và kiểm chứng

## Goal
Học viên hiểu vì sao chặng 2 khóa và cần làm gì; toàn bộ tính năng được chứng minh trên app chạy thật.

### Task 3.1 — Hành trình học
- Goal: buổi bị khóa có ổ khóa, không mở rộng, không link; một thẻ giải thích trước chặng 2 kèm link tới trang học phí.
- Target files: `apps/student/src/components/class/class-lesson-list.tsx`, `journey-next-stop-hero.tsx` và test.
- Steps: viết test đỏ trước; thẻ «Buổi tiếp theo» bị khóa thì bỏ nút Zoom và nói lý do.
- Verify: `pnpm --filter student test -- class-lesson-list class-detail` exits 0.

### Task 3.2 — Các màn khác của học viên
- Goal: trang chi tiết buổi, lịch, thẻ lớp ở tổng quan và trang làm bài nói rõ đang khóa.
- Target files: `session-detail-view.tsx`, `student-schedule-view.tsx`, `overview/class-card.tsx`, `overview/upcoming-sessions.tsx`, `overview/today-schedule-card.tsx`, màn lỗi làm bài.
- Verify: `pnpm --filter student test` exits 0.

### Task 3.3 — Kiểm chứng và tài liệu
- Goal: AC1–AC8 có bằng chứng.
- Target files: `AGENTS.md`, `CHANGELOG.md`, một spec E2E `apps/e2e/specs/milestone-two-lock.spec.ts`.
- Steps: chạy spec lẻ với port override, chụp ba viewport, rồi `pnpm exec biome check .`, `pnpm check-types`, `pnpm test` qua `ak host gate --`.
- Verify: cả bốn lệnh exit 0.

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
