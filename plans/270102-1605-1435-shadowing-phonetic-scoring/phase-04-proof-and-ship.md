---
phase: 4
title: "Bằng chứng, tài liệu, phát hành"
status: pending
priority: P1
effort: "4h"
dependencies: [1, 2, 3]
---

# Phase 4: Bằng chứng, tài liệu, phát hành

## Goal
Mỗi AC có bằng chứng chạy thật; staging xanh.

## Tasks

### Task 4.1 — Firefox thật dưới CSP thật
- Goal: AC4.
- Steps: chạy bản build sau một proxy gắn đúng chuỗi `buildContentSecurityPolicy("/student/")`; micro giả phát giọng người thật; kiểm điểm hiện ra, không có lỗi CSP, không có yêu cầu ra ngoài `localhost`.
- Verify: log ghi điểm và danh sách host; ảnh chụp.

### Task 4.2 — Chromium có nhận diện
- Goal: AC5.
- Verify: số yêu cầu tới `/public/speech-models/` bằng 0.

### Task 4.3 — E2E và ảnh
- Steps: thêm vào `apps/e2e/specs/shadowing-lesson.spec.ts`: ba trạng thái ở học viên và giáo viên, bài cũ 75%. Chỉ chạy spec này. Chụp 1440×900, 768×1024, 375×812, light và dark vào `plans/reports/1435-*.png`.
- Verify: spec thoát 0; không tràn ngang.

### Task 4.4 — Tài liệu
- Steps: `AGENTS.md`, `DESIGN.md`, `docs/production-release-runbook.md` (chạy workflow mô hình sau khi lên production), `CHANGELOG.md` nếu quy ước beta cần.
- Verify: no verification needed.

### Task 4.5 — Gate và phát hành
- Verify: `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, `pnpm test:ci-workflow` thoát 0; PR CI xanh; deploy staging xanh; `GET` tệp mô hình trên staging trả 200; POT có SHA đã merge.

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
