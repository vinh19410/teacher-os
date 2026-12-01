# Journal: Cô lập cron recording Zoom theo `classId` trong E2E trên `local.db` dùng chung (#1011)

- **Date:** 2026-12-01 03:40 (Europe/London · business TZ `Asia/Ho_Chi_Minh`)
- **Issue:** [#1011](https://github.com/vinh19410/teacher-os/issues/1011)
- **Branch:** `vinh19410/fix-e2e-isolate-zoom-meeting-recording-cron-from`
- **Plan:** `plans/261201-0302-1011-isolate-zoom-recording-cron/plan.md`
- **Component:** `apps/server`, `apps/e2e`
- **Status:** Ready for Beta PR (`develop`)

## Bối cảnh & Nguyên nhân gốc

Khi chạy gộp nhiều spec E2E tạo lớp `Online` (ví dụ qua `seedDatedClass` với `mode: "Online"`) trên cùng `boot:api` (`apps/e2e/local.db`), `apps/e2e/specs/zoom-meeting.spec.ts` có nguy cơ fail với `404` tại `GET /api/classes/:classId/sessions/:date/recording/video`.

Nguyên nhân được xác minh trực tiếp qua mã nguồn:
- `runRecordingSyncCron` (`apps/server/src/lib/zoom/session-zoom-service.ts`) giới hạn `MAX_CRON_REUP_PER_TICK = 2` và quét toàn bảng theo `ORDER BY desc(date), asc(recordingSyncedAt) LIMIT MAX_CRON_SCAN_ROWS` (30). Các buổi `Online` ngày `addDaysISO(todayISO, 2)` lúc `19:00` từ spec khác xếp trước `tomorrowISO`, chưa qua `CRON_MIN_AFTER_END_MS` tại `12:00+07:00`, nên giữ `pending` + `recordingSyncedAt = null` và làm đói buổi đích; đồng thời `runRecordingExpiryCron` (`LIMIT 50`) và `trashCandidates` (`LIMIT 10`) cũng quét toàn bảng không lọc `classId`.
- Vòng lặp `MAX_CRON_TICKS = 20` từ commit `b7893fde` chỉ là giải pháp vá triệu chứng, không xử lý được tình huống starvation và che giấu lỗi cô lập.
- `apps/e2e/src/boot.ts` trả `trashCalls` cộng dồn suốt vòng đời `boot:api` và không gắn loopback guard / validation chặt trên `POST /__e2e/run-recording-cron`, trong khi Test 1 ở `zoom-meeting.spec.ts` chưa reset đủ 5 cờ `fakeZoom`.

## Thay đổi đã thực hiện

1. **`apps/server/src/lib/zoom/session-zoom-service.ts`:**
   - Export `RecordingSyncCronOptions` (`{ classId?: string }`) và thêm `resolveRecordingCronScope` fail-closed (`opts === undefined` chạy toàn bảng như production; `opts !== undefined` bắt buộc `classId` non-empty string sau `.trim()`, ngược lại trả kết quả toàn `0` ngay lập tức).
   - Bổ sung tham số `opts?: RecordingSyncCronOptions` cho `runRecordingExpiryCron` và `runRecordingSyncCron`, gắn `...classFilter` lên cả 3 truy vấn DB (`rows` hết hạn, `trashCandidates`, `candidates`) và truyền `opts` xuống `runRecordingExpiryCron`. Giữ nguyên `MAX_CRON_REUP_PER_TICK = 2` và lời gọi production 1 tham số trong `apps/server/src/lib/scheduled.ts`.
2. **`apps/server/src/routes/zoom-meeting.test.ts`:**
   - Bổ sung 6 unit tests (TDD Red → Green) kiểm chứng cô lập khi có 31 lớp tương lai + 3 lớp đến hạn xếp trước, cô lập trash retry khi lớp đích ghi nhiều đoạn, cô lập expiry (cả khi chưa cấu hình Zoom), cô lập timeout 72h trong cửa sổ 4 ngày, fail-closed với `{ classId: "" }` / `"   "` / `{}` / `undefined`, và giữ nguyên trần `MAX_CRON_REUP_PER_TICK = 2`.
3. **`apps/e2e/src/boot.ts`:**
   - Tách helper `isLoopbackRequest(c)` dùng chung cho `/__e2e/seed-user` và `/__e2e/run-recording-cron` (trả `403` cho non-loopback).
   - Parse body chặt qua `await c.req.text()` (`rawText.length > 0` phải là plain object), validate `nowIso` và trimmed `classId`, và đếm `trashCalls` cục bộ từng lượt qua `scopedZoomClient`.
4. **`apps/e2e/specs/zoom-meeting.spec.ts`:**
   - Xóa `MAX_CRON_TICKS = 20` và vòng lặp drain ở Test 1 & Test 2, dùng `resetE2eRecordingState` ở `beforeEach` và `finally`, truyền `{ nowIso, classId }` kèm exact assertions 6 trường, và thêm Test 3 kiểm chứng 3 lớp Online mồi + validation 400 + cô lập reup & expiry.

## Quyết định kỹ thuật & Đánh đổi

- **Thêm `opts?: RecordingSyncCronOptions` vào service thay vì nhân bản logic cron trong `boot.ts`:** giữ E2E đi qua 100% đường chạy SQL/timing/expiry/trash thật của production, tránh drift code mà chỉ tốn ~35 dòng bổ sung tương thích ngược 100% với `scheduled.ts`.
- **Phân biệt `opts === undefined` với `opts !== undefined`:** giải quyết bẫy TypeScript thiếu `exactOptionalPropertyTypes` để `{}` hoặc `{ classId: undefined }` luôn fail-closed thay vì vô tình quét toàn bảng.

## Kiểm chứng

- `pnpm --filter server exec vitest run src/routes/zoom-meeting.test.ts src/lib/scheduled.test.ts`: 63/63 passed (2 files).
- Combined E2E chiều 1 (`class-status`, `student-class-detail`, `student-session-detail`, `class-shared-materials`, `zoom-meeting` trên `8100/8101/8105`): 10/10 passed (2.2m).
- Combined E2E chiều 2 (`zoom-meeting` trước → 4 spec Online trên `8100/8101/8105`): 10/10 passed (1.8m).
- `pnpm check`, `pnpm check-types`, `pnpm test`: toàn bộ xanh (`14/14` typecheck tasks, `15` workspace packages + `5` script suites).
- Local `code-reviewer` (two-pass): `Approved` (0 Critical, 0 Important, 4 Minor/Informational).
