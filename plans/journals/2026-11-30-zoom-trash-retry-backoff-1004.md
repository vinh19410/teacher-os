# Technical Journal: Thêm backoff và giới hạn retry Zoom Trash (#1004)

- **Ngày:** 2026-11-30
- **Issue:** https://github.com/vinh19410/teacher-os/issues/1004
- **Branch:** `vinh19410/chore-zoom-th-m-backoff-ho-c-gi-i-h-n-s-l-n-retr`
- **Plan:** `plans/261130-0929-1004-zoom-trash-retry-backoff/plan.md`

## Tóm tắt thay đổi
1. **Schema & Migration thuần DDL (`packages/db/src/schema/class-session-meeting.ts`, `packages/db/src/migrations/0106_zoom_trash_retry_backoff.sql`):**
   - Bổ sung `recording_zoom_trash_attempts` (`INTEGER NOT NULL DEFAULT 0`), `recording_zoom_trash_next_retry_at` (`INTEGER`, `timestamp_ms`, nullable) và index 3 cột `class_session_meeting_trash_retry_idx` trên `(recording_zoom_trash_status, recording_zoom_trash_next_retry_at, recording_zoom_trash_attempts)` mà không recreate bảng hay viết `UPDATE` backfill.
2. **Metadata lỗi & tự làm mới token khi gặp `4711` (`apps/server/src/lib/zoom/zoom-client.ts`):**
   - Mở rộng `ZoomIntegrationError` với trường tùy chọn `details?: { upstreamStatus?: number; zoomCode?: number }`, điền tại các nhánh lỗi HTTP trong `getToken`, `zoomFetch`, `downloadRecordingFile`.
   - `getToken()` trả `{ token, fromCache }`; khi `zoomFetch` gặp `zoomCode === 4711` với `fromCache === true`, làm mới `tokenCache` và thử lại 1 lần kèm cooldown `TOKEN_4711_REFRESH_COOLDOWN_MS = 60_000 ms` chống OAuth thrashing giữa các dòng cron.
3. **Phân loại lỗi, exponential backoff, trần kép & lifecycle (`apps/server/src/lib/zoom/session-zoom-service.ts`, `holidays.ts`, `syllabus.ts`, `class-start-date-reschedule.ts`):**
   - `classifyZoomTrashError` chỉ đọc trường cấu trúc (`code`, `upstreamStatus`, `zoomCode`), không regex `err.message`. Lỗi vĩnh viễn (`403`, `4711`, `104`, `NOT_CONFIGURED`, `INVALID_CONFIG`, thiếu `trashRecording`) dừng lịch cron ngay ở lần 1 (`nextRetryAt = null`), giữ nguyên khôi phục thủ công qua `POST /recording/sync`.
   - Lỗi tạm thời áp dụng lịch backoff `1h -> 2h -> 4h -> 8h -> 16h -> 24h -> 24h`, chặn bởi trần kép `ZOOM_TRASH_MAX_ATTEMPTS = 8` và `ZOOM_TRASH_MAX_RETRY_WINDOW_MS = 7 ngày` (fallback anchor `recordingExpiresAt - 90 ngày` khi `recordingUploadedAt = null`; nếu cả hai cùng null thì giữ trần 8 lần).
   - `429 RATE_LIMITED` đẩy backoff cho dòng đang xử lý, ngắt phần còn lại của vòng Trash Bước 1 và truyền `skipTrash: true` xuống Bước 2 trong cùng tick để tránh đốt thêm hạn mức Zoom.
   - `runRecordingSyncCron` dùng `liveR2RecordingSql(nowMs)`, ưu tiên `pending` trước `failed`, hỗ trợ dòng legacy pre-migration (`attempts = 0, nextRetryAt IS NULL`), bảo vệ cập nhật fail bằng CAS `eq(recordingZoomTrashAttempts, currentAttempts)` (kèm re-read ở cả nhánh `!client.trashRecording` lẫn nhánh `catch`), và dọn `recordingZoomTrashNextRetryAt` / reset state qua đủ các điểm vòng đời (`softDetach`, `holidays.ts`, `syllabus.ts`, `class-start-date-reschedule.ts`, `saveClaimedMeeting`, expiry, re-upload, manual override).

## Kiểm chứng & Cân nhắc hậu-deploy
- Đã kiểm chứng sau khi fast-forward `origin/develop` bằng `biome check .`, `check-types`, `pnpm test` (cùng 90 test Zoom/overwrite và toàn bộ script root).
- Lưu ý vận hành staging: cần đảm bảo `0106_zoom_trash_retry_backoff.sql` được áp dụng trước khi Worker cron mới chạy, và theo dõi log cron staging 2–3 tick đầu để xác nhận các dòng `failed` legacy dừng đúng hạn.
