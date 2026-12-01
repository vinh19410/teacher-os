---
phase: 2
title: "Phase 2: E2E Isolation, Combined Multi-Spec Verification & Quality Gates"
status: pending
priority: P1
effort: "1h"
dependencies: [1]
---

# Phase 2: E2E Isolation, Combined Multi-Spec Verification & Quality Gates

## Goal
Cập nhật `POST /__e2e/run-recording-cron` và `apps/e2e/specs/zoom-meeting.spec.ts` để chạy cron cô lập theo `classId` trong 1 lượt duy nhất, rồi chứng minh pass ổn định khi chạy chung với các spec Online khác ở cả 2 chiều thứ tự.

## Files to Create / Modify
- Modify: `apps/e2e/src/boot.ts`
- Modify: `apps/e2e/specs/zoom-meeting.spec.ts`

## Tasks & Steps

### Task 2.1 — Cập nhật `POST /__e2e/run-recording-cron` trong `apps/e2e/src/boot.ts`
<!-- Updated: Red-Team Review - add loopback guard, rawText.length > 0 check, and pass trimmed classId -->
- Goal: Bảo vệ bằng loopback guard, validate chặt payload JSON, hỗ trợ `classId` đã trim, đo `trashCalls` riêng cho từng lần gọi.
- Target files and symbols: `apps/e2e/src/boot.ts` (`app.post("/__e2e/run-recording-cron", ...)`).
- Steps:
  1. Kiểm tra `isLoopbackHostHeader(c.req.header("host"))` và `isLoopbackRemoteAddress(env?.incoming?.socket?.remoteAddress)` (giống `/__e2e/seed-user`), trả `403 { error: "forbidden" }` nếu không phải loopback.
  2. Đọc body bằng `await c.req.text()`; nếu `rawText.length > 0` thì `JSON.parse` và bắt buộc phải là plain object (không phải array/null), sai (kể cả chuỗi toàn khoảng trắng `"   "`) trả `400 { error: "invalid-body" }`.
  3. Nếu có `nowIso` (`!== undefined`), kiểm tra string & `Number.isFinite(Date.parse(nowIso))`, sai trả `400 { error: "invalid-now-iso" }`.
  4. Nếu có `classId` (`!== undefined`), kiểm tra `typeof record.classId === "string"`, chuẩn hóa `const trimmed = record.classId.trim()`, rỗng thì trả `400 { error: "invalid-class-id" }`, hợp lệ thì gán `classId = trimmed`.
  5. Tạo `scopedZoomClient` bọc `fakeZoom.client.trashRecording` để đếm `trashCalls` cục bộ trong request hiện tại.
  6. Gọi `runRecordingSyncCron(..., classId !== undefined ? { classId } : undefined)` (dùng `classId` đã trim) và trả `{ ...res, trashCalls }`.
- Success criteria: `apps/e2e` kiểm tra kiểu pass và endpoint chặn non-loopback `403`, hỗ trợ `classId` + trả `400` cho payload lỗi.
- Verify: `pnpm --filter e2e run check-types` thoát mã 0.

### Task 2.2 — Cập nhật `apps/e2e/specs/zoom-meeting.spec.ts`
<!-- Updated: Red-Team Review - add beforeEach reset and intermediate decoy sync step in Test 3 -->
- Goal: Gỡ vòng drain `MAX_CRON_TICKS = 20`, reset clock + đủ 5 cờ `fakeZoom` ở `beforeEach` và `finally`, dùng exact assertions với `{ classId }`, và thêm test cô lập API + expiry + validation 400.
- Target files and symbols: `apps/e2e/specs/zoom-meeting.spec.ts`.
- Steps:
  1. Xóa `MAX_CRON_TICKS = 20` và các vòng `for` drain ở Test 1 và Test 2; thêm `test.beforeEach` reset `/__e2e/clock` (`nowIso: null`) và `/__e2e/zoom-recording` (đủ 5 cờ mặc định).
  2. Ở Test 1 khi gọi `/__e2e/zoom-recording`, truyền đủ 5 cờ `{ ready: true, downloadError: null, trashError: null, hasMultipleSegments: false, instanceUuid: null }`.
  3. Truyền `{ nowIso: syncAtIso, classId }` (Test 1 bước 2 & Test 2) và `{ nowIso: expiredIso, classId }` (Test 1 bước 4), assert `toEqual` đầy đủ 6 trường (`checked, updated, failed, expired, trashed, trashCalls`).
  4. Thêm Test 3 trong `try ... finally` (luôn reset 5 cờ `/__e2e/zoom-recording` trong `finally`): seed 3 lớp Online mồi trước `targetClassId` (gồm buổi `tomorrowISO` và `afterSessionISO`), bật `/__e2e/zoom-recording` đủ 5 cờ, kiểm chứng validation 400 (`classId: ""`, `"   "`, `123`, `nowIso` lỗi, body `"[]"`/`"{bad"`) không tác dụng phụ; chạy 1 lượt cron `{ nowIso: syncAtIso, classId: targetClassId }` chỉ chuyển `targetClassId` sang `206` (cả 3 lớp mồi vẫn `404`); tiếp theo chạy 1 lượt cron `{ nowIso: syncAtIso, classId: decoyClassIds[0] }` đưa `decoyClassIds[0]` lên `206`; cuối cùng chạy 1 lượt expiry `{ nowIso: expiredIso, classId: targetClassId }` (không đổi `/__e2e/clock`) để chứng minh `targetClassId` chuyển `410` trong khi `decoyClassIds[0]` vẫn giữ `206`.
- Success criteria: Không còn `MAX_CRON_TICKS` trong `zoom-meeting.spec.ts`, có đủ 3 test.
- Verify: `pnpm --filter e2e run check-types` thoát mã 0.

### Task 2.3 — Chạy tổ hợp E2E cả 2 chiều thứ tự và toàn bộ Quality Gates
- Goal: Chứng minh `zoom-meeting.spec.ts` chạy chung với các spec Online khác trên cùng `boot:api` pass 100% ở cả 2 chiều thứ tự, và toàn bộ lint/type/unit tests xanh.
- Target files and symbols: `apps/e2e/specs/zoom-meeting.spec.ts` cùng 4 spec Online đối chứng.
- Steps:
  1. Chạy chiều 1 (`class-status.spec.ts student-class-detail.spec.ts student-session-detail.spec.ts class-shared-materials.spec.ts zoom-meeting.spec.ts`) với `E2E_API_PORT=8100 E2E_LMS_PORT=8101 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105`.
  2. Chạy chiều 2 (`zoom-meeting.spec.ts` trước, 4 spec Online sau) với cùng port override.
  3. Chạy `pnpm check`, `pnpm check-types`, `pnpm test`.
- Success criteria: Cả 2 lượt E2E thoát mã 0 (0 failed); `pnpm check`, `pnpm check-types`, `pnpm test` thoát mã 0; không còn tiến trình port 8100/8101/8105 sót lại.
- Verify: Tất cả các lệnh ở bước 1–3 thoát mã 0 và `ss -ltnp` không còn listener trên 8100/8101/8105.

## Todo
- [x] Task 2.1: Cập nhật `/__e2e/run-recording-cron` trong `apps/e2e/src/boot.ts`
- [x] Task 2.2: Cập nhật `apps/e2e/specs/zoom-meeting.spec.ts`
- [x] Task 2.3: Chạy tổ hợp E2E 2 chiều và quality gates

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
