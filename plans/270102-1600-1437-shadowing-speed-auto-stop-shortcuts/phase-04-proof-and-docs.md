---
phase: 4
title: "Bằng chứng và tài liệu"
status: in-progress
priority: P2
effort: "2h"
dependencies: [1, 2, 3]
---

# Phase 4: Bằng chứng và tài liệu

## Goal
Hành vi được chứng minh trên trình duyệt thật và ghi lại cho người sửa sau.

## Files
- Modify: `apps/e2e/specs/shadowing-lesson.spec.ts`
- Modify: `DESIGN.md`, `AGENTS.md`
- Create: `plans/reports/1437-*.png`

## Tasks & Steps

### Task 4.1 — Spec E2E
- Goal: một test với trình nhúng giả: tắt «Tự động dừng», phát từ câu 1 đến câu cuối bằng `Space` (bàn phím thật, kể cả sau khi dùng menu tốc độ và đóng bảng phím), kiểm danh sách chuyển theo; đổi một phím, tải lại, phím mới vẫn chạy; không tràn ngang ở 3 khung hình; bấm chuột vào video, đưa chuột ra, phím tắt chạy lại (jsdom không chứng minh được `mouseleave` trên iframe); chụp ảnh sáng và tối.
- Verify: `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e shadowing-lesson` thoát 0.

### Task 4.2 — Gate
- Verify: `pnpm exec biome check .`, `pnpm check-types`, test của `packages/ui`, `apps/student`, `apps/web` đều thoát 0. Máy thiếu RAM thì chạy `tsc` của server với heap 3600 MB. `pnpm test:ci-workflow` thoát 0. `ak host gate -- pnpm design:compare` thoát 0.

### Task 4.3 — Tài liệu
- Goal: `DESIGN.md` có mục thanh điều khiển và bảng phím tắt; `AGENTS.md` có một mục ngắn về khóa lưu, quy tắc nối câu và phím tắt.
- Verify: mọi đường dẫn và tên hàm nêu trong tài liệu tồn tại trong repo.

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
