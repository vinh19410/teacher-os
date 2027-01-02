---
phase: 2
title: "E2E, kiểm tra giao diện, tài liệu"
status: completed
priority: P1
effort: ""
dependencies: [1]
---

# Phase 2: E2E, kiểm tra giao diện, tài liệu

## Goal
Chứng minh hành vi trên trình duyệt thật và ghi lại thay đổi.

## Files to Create / Modify
- Modify: `apps/e2e/specs/shadowing-lesson.spec.ts`, `CHANGELOG.md`, `DESIGN.md`
- Create: `plans/reports/1438-*.png`

## Tasks & Steps

### Task 2.1 — Spec E2E
- Goal: một test mới chạy trên bản build với trang nhúng giả.
- Steps: bài 12 câu Kiki; xem qua nhiều câu, so phụ đề với vị trí video; chuyển «Luyện» đúng câu, iframe không tải lại (đếm số lần tải trang nhúng); không có request lưu bài khi xem; ẩn transcript, tải lại vẫn ẩn; không tràn ngang ở 3 viewport.
- Verify: `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 ak host gate -- pnpm --filter e2e e2e shadowing-lesson` thoát 0.

### Task 2.2 — Video thật và ảnh
- Goal: đo độ lệch với trailer thật; có ảnh 3 viewport, light và dark.
- Steps: phát trailer thật bằng Chromium, ghi giờ phụ đề đổi so với `currentTime` do YouTube gửi; chụp «Xem», «Xem» ẩn transcript, «Luyện» video lớn; mở từng ảnh xem.
- Verify: 12/12 câu lệch không quá 300 ms, hoặc nêu rõ phần YouTube không phát cho trình duyệt tự động; `ak host gate -- pnpm design:compare` thoát 0.

### Task 2.3 — Tài liệu và gate
- Goal: changelog, `DESIGN.md` và mọi gate xanh.
- Verify: `pnpm exec biome check .`, `pnpm check-types`, test của `@teacher-os/ui`, `student`, `web`, và `pnpm test:ci-workflow` thoát 0.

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
