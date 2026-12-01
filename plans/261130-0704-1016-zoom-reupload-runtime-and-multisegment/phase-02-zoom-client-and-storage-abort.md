# Phase 2: Zoom Client Timeouts, UUID Encoding, and Storage Abort

## Goal

Chặn treo request ở `zoom-client.ts` (15s REST/hop header timeout, giữ `parentSignal` xuyên suốt lúc stream body), hỗ trợ abort sạch cho cả single-PUT và multipart trong `r2-recording-store.ts` / `fs-recording-store.ts`, bóc `instanceUuid` và double-encode UUID khi Trash.

## Files to Create or Modify

- `apps/server/src/lib/zoom/zoom-client.ts`
- `apps/server/src/lib/zoom/zoom-client.test.ts`
- `apps/server/src/lib/zoom/fake-zoom-client.ts`
- `apps/server/src/lib/recording-store.ts`
- `apps/server/src/lib/r2-recording-store.ts`
- `apps/server/src/lib/r2-recording-store.test.ts`
- `apps/e2e/src/fs-recording-store.ts`
- `apps/server/src/routes/zoom-meeting.ts`

## Tasks & Steps

### Task 2.1 — Write failing unit tests for timeouts, UUID encoding, and storage abort (TDD Red)
- **Goal:** Tạo test fail trước cho REST timeout 15s, hop timeout, parent signal abort giữa stream, UUID double-encode, 404 non-3301 warning, và R2 single-PUT/multipart abort.
- **Target files and symbols:** `apps/server/src/lib/zoom/zoom-client.test.ts`, `apps/server/src/lib/r2-recording-store.test.ts`.
- **Steps:**
  1. Thêm ca test vào `zoom-client.test.ts` kiểm tra timeout 15s (qua option inject thời gian ngắn ở `createZoomClient`) trả `ZoomIntegrationError` status 504 tiếng Việt; `downloadRecordingFile` clear hop timer sau khi nhận headers 200 nhưng vẫn hủy nếu `parentSignal` abort; `getRecording` trả `instanceUuid` khi `body.uuid` có giá trị; `trashRecording` double-encode UUID chứa `/` (đầu/giữa/`//`), single-encode UUID không `/` và ID số, cảnh báo log khi 404 không phải code `3301`.
  2. Thêm ca test vào `r2-recording-store.test.ts` kiểm tra single-PUT abort (đã abort trước hoặc abort giữa `bucket.put`) cancel stream + xóa object R2 nếu `put` về muộn mà không rò unhandled rejection; multipart abort giữa `reader.read` và giữa `uploadPart` gọi `reader.cancel()` và `upload.abort()`.
- **Success criteria:** Các test mới chạy và fail đúng lý do thiếu cài đặt (red phase).
- **Verify:** `pnpm --filter server test src/lib/zoom/zoom-client.test.ts src/lib/r2-recording-store.test.ts` exits non-zero with assertion/type failures on the new tests.

### Task 2.2 — Implement Zoom client timeouts, `instanceUuid`, and UUID encoding
- **Goal:** Hoàn thiện `zoom-client.ts` và `fake-zoom-client.ts` đáp ứng timeout, UUID và tín hiệu hủy.
- **Target files and symbols:** `apps/server/src/lib/zoom/zoom-client.ts`, `apps/server/src/lib/zoom/fake-zoom-client.ts`, `apps/server/src/routes/zoom-meeting.ts`.
- **Steps:**
  1. Export `ZOOM_API_TIMEOUT_MS = 15_000`, `ZOOM_DOWNLOAD_HOP_TIMEOUT_MS = 15_000`, `encodeZoomMeetingIdentifier`.
  2. Thêm `instanceUuid?: string` vào `ZoomRecordingResult` (`ready`) và `opts?: { signal?: AbortSignal }` vào `downloadRecordingFile`; thêm tham số 3 tùy chọn `{ apiTimeoutMs?: number; downloadHopTimeoutMs?: number }` vào `createZoomClient`.
  3. Gắn timeout `apiTimeoutMs` cho `getToken` và `zoomFetch` (bao gồm đọc body lỗi/JSON) và map `AbortError`/`TimeoutError` sang `ZoomIntegrationError(API_ERROR, ..., 504)`.
  4. Trong `downloadRecordingFile`, dùng `hopTimeoutController` + `AbortSignal.any([dlOpts.signal, hopTimeoutController.signal])`, `clearTimeout(hopTimer)` ngay sau khi nhận response headers (không detach `dlOpts.signal`).
  5. Trong `trashRecording`, dùng `encodeZoomMeetingIdentifier`, kiểm 404 body và `console.warn` nếu `code !== 3301`.
  6. Cập nhật `fake-zoom-client.ts` (`setInstanceUuid`, `setHasMultipleSegments`, `opts?: { signal?: AbortSignal }`) và `zoom-meeting.ts` (`err.status` cast gồm `504`, `PUT .../recording` trả `recordingPartial: false`).
- **Success criteria:** Test `zoom-client.test.ts` xanh toàn bộ.
- **Verify:** `pnpm --filter server test src/lib/zoom/zoom-client.test.ts` exits 0.

### Task 2.3 — Implement `AbortSignal` propagation in `RecordingStore`, R2, and FS store
- **Goal:** Cho phép hủy cả single-PUT (race + dọn object mồ côi) lẫn multipart upload và FS pipeline mà không bọc `TransformStream`.
- **Target files and symbols:** `apps/server/src/lib/recording-store.ts`, `apps/server/src/lib/r2-recording-store.ts`, `apps/e2e/src/fs-recording-store.ts`.
- **Steps:**
  1. Thêm `signal?: AbortSignal` vào `RecordingStore.putStream` meta.
  2. Trong `r2-recording-store.ts`: viết helper `createAbortPromise(signal)`. Nhánh single-PUT kiểm `signal?.aborted`, race `bucket.put(...)` với abort promise, nếu abort/lỗi thì cancel `body` (nếu `!body.locked`) và dọn object nếu `putPromise` về muộn. Nhánh multipart kiểm `signal?.aborted` ở đầu vòng đọc/upload/complete và race `reader.read()` + `upload.uploadPart()` với abort promise để vào `catch` (`reader.cancel()` + `upload.abort()`).
  3. Trong `apps/e2e/src/fs-recording-store.ts`: truyền `{ signal }` vào `pipeline(...)` khi có `signal`.
- **Success criteria:** Không bọc `TransformStream` ở single-PUT; test `r2-recording-store.test.ts` xanh toàn bộ.
- **Verify:** `pnpm --filter server test src/lib/r2-recording-store.test.ts` exits 0.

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
