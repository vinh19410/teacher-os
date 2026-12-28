---
phase: 2
title: "Thử trên trình duyệt thật"
status: completed
priority: P1
effort: "1h"
dependencies: [1]
---

# Phase 2: Thử trên trình duyệt thật

## Goal
Có bằng chứng Chromium thật cho bốn nút nêu trong issue: thu tiền, điểm danh, xóa, gửi tin.

## Tasks

### Task 2.1 — Spec E2E mất mạng
- Goal: một spec lặp lại được cho bốn nút.
- Target files: mới `apps/e2e/specs/offline-writes.spec.ts`; dùng lại `helpers.ts`, `helpers-dated-class.ts`.
- Steps:
  1. Với mỗi nút: mở màn hình lúc có mạng, `context.setOffline(true)`, bấm, kiểm tra câu báo lỗi hiện ra.
  2. Sau khi câu lỗi đã hiện mới gắn bộ đếm yêu cầu ghi (`POST`, `PUT`, `PATCH`, `DELETE`), rồi `setOffline(false)`, chờ 1 giây, kiểm tra số đếm bằng 0.
  3. Riêng nút xóa mẫu tin nhắn: bấm lại khi có mạng, kiểm tra xóa được.
- Success criteria: spec xanh. Bằng chứng đỏ trước khi sửa: chạy spec với hai file `query-client.ts` ở bản gốc, nút xóa và gửi báo cáo phải đỏ.
- Verify: `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e offline-writes` thoát 0.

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
