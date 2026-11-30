---
title: "Thêm backoff và giới hạn retry Zoom Trash khi thiếu scope kéo dài (#1004)"
description: "Phân loại lỗi Zoom Trash có cấu trúc (dừng ngay trên 403/4711/104 kèm làm mới tokenCache 1 lần khi 4711 dùng token cached), áp dụng exponential backoff 1h→24h tối đa 8 lần / 7 ngày cho lỗi tạm thời, chống starvation giữa pending và failed, và giữ khôi phục thủ công."
status: completed
priority: P1
effort: "3h"
tags: [chore, zoom, r2, cron, d1]
created: 2026-11-30
issue: 1004
branch: vinh19410/chore-zoom-th-m-backoff-ho-c-gi-i-h-n-s-l-n-retr
---

# Thêm Backoff & Giới Hạn Retry Zoom Trash (#1004)

Issue: [#1004](https://github.com/vinh19410/teacher-os/issues/1004)

## Outcome

- Cron `*/10 * * * *` (`runRecordingSyncCron`) không còn gọi lặp lại API `DELETE /meetings/{id}/recordings?action=trash` hàng giờ suốt 90 ngày khi thiếu scope (`HTTP 403`, `zoomCode 4711`, `zoomCode 104`) hoặc khi lỗi tạm thời kéo dài.
- Lỗi quyền/cấu hình vĩnh viễn (`403`, `4711`, `104`, `NOT_CONFIGURED`, `INVALID_CONFIG`, thiếu `trashRecording`) dừng lịch cron ngay ở lần thử đầu (`recordingZoomTrashNextRetryAt = null`); riêng `zoomCode === 4711` từ `tokenCache` cũ (`fromCache === true`) được làm mới token và thử lại đúng 1 lần để không kẹt oan sau khi vừa bật scope.
- Lỗi tạm thời (`5xx`, timeout, mạng, `429`) tuân theo exponential backoff `1h -> 2h -> 4h -> 8h -> 16h -> 24h -> 24h`, chặn trần kép tối đa `8` lần thử (`ZOOM_TRASH_MAX_ATTEMPTS = 8`) và trong `7` ngày kể từ lúc upload (`ZOOM_TRASH_MAX_RETRY_WINDOW_MS = 7 ngày`); lỗi `429` đẩy backoff cho dòng lỗi và ngắt phần còn lại của vòng Trash trong tick đó mà không chặn Step 2 reup recording.
- Dòng `pending` mới commit luôn được ưu tiên trước dòng `failed`; giáo viên/quản trị vẫn bấm `Đồng bộ recording` (`POST /recording/sync`) để thử Trash thủ công sau khi đã cấp scope.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - `apps/server/src/lib/zoom/zoom-client.ts`: thêm `details?: { upstreamStatus?: number; zoomCode?: number }` vào `ZoomIntegrationError` (điền tại `getToken`, `zoomFetch`, `downloadRecordingFile`) và làm mới `tokenCache` 1 lần khi `zoomCode === 4711 && fromCache === true` (kèm cooldown `60s` chống thrashing).
  - `packages/db/src/schema/class-session-meeting.ts` + migration thuần DDL `0106`: thêm `recording_zoom_trash_attempts` (`NOT NULL DEFAULT 0`), `recording_zoom_trash_next_retry_at` (`timestamp_ms`, nullable) và index 3 cột `class_session_meeting_trash_retry_idx` trên `(recording_zoom_trash_status, recording_zoom_trash_next_retry_at, recording_zoom_trash_attempts)`.
  - `apps/server/src/lib/zoom/session-zoom-service.ts`, `apps/server/src/routes/holidays.ts`, `apps/server/src/lib/class-start-date-reschedule.ts`: `classifyZoomTrashError` theo field cấu trúc (không regex message), `computeNextTrashRetryAt`, `isTrashRetryDue`, CAS guard thêm `eq(recordingZoomTrashAttempts, currentAttempts)` ở nhánh fail, truy vấn cron dùng `liveR2RecordingSql(nowMs)`, ưu tiên `pending` trước `failed`, nhánh tương thích dòng legacy pre-migration (`attempts = 0, nextRetryAt IS NULL`), break và skip Trash ở Step 2 khi `429`, và reset/dọn state tại đủ 10 điểm lifecycle.
  - Tests (`apps/server/src/lib/zoom/zoom-client.test.ts`, `apps/server/src/lib/zoom/fake-zoom-client.ts`, `apps/server/src/routes/zoom-meeting.test.ts`) và docs (`README.md`, `docs/system-architecture.md`, `CHANGELOG.md`).
- **Explicit Non-Goals:**
  - Không đổi `RECORDING_ZOOM_TRASH_STATUSES`, `KernelSessionMeetingRow`, `SessionRecordingSyncResponse`, `ZOOM_ERROR_CODES`, hay `RecordingSyncCronResult`.
  - Không sửa UI (`apps/web`, `apps/student`, `apps/admin`), không thêm endpoint/CLI bulk-retry.
  - Không sửa Step 2 reup 72h, expiry sweep 90 ngày, hay bump `package.json`.
  - Không viết `UPDATE` backfill trong migration `0106`, không thêm jitter hay parse `Retry-After`, không chạy full E2E ở local.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: DB Schema, Migration 0106 & Zoom Client Metadata](./phase-01-schema-and-zoom-client.md) | Completed |
| 2 | [Phase 2: Trash Classification, Backoff, Caps, CAS & Service Tests](./phase-02-trash-backoff-and-service-tests.md) | Completed |
| 3 | [Phase 3: Docs Sync, Changelog & Full Local Quality Gates](./phase-03-docs-verification-and-ship.md) | Completed |

## Acceptance Criteria

- [x] Schema `class_session_meeting` bổ sung `recording_zoom_trash_attempts`, `recording_zoom_trash_next_retry_at` và index `class_session_meeting_trash_retry_idx` qua migration `0106` thuần `ALTER TABLE ADD` + `CREATE INDEX` (không recreate bảng, không backfill `UPDATE`).
- [x] `ZoomIntegrationError` mang `upstreamStatus` và `zoomCode` từ các lỗi HTTP của Zoom; `zoomFetch` tự làm mới `tokenCache` và thử lại 1 lần khi `zoomCode === 4711 && fromCache === true` (không double-fetch khi token vừa xin mới).
- [x] Lỗi vĩnh viễn (`403`, `4711`, `104`, `NOT_CONFIGURED`, `INVALID_CONFIG`, thiếu `trashRecording`) dừng cron retry ngay sau lần 1 (`nextRetryAt = null`), nhưng `POST /recording/sync` thủ công vẫn thử lại được khi được gọi.
- [x] Lỗi tạm thời dùng exponential backoff `1h -> 2h -> 4h -> 8h -> 16h -> 24h -> 24h` với trần kép `MAX_ATTEMPTS = 8` và `7 ngày` từ lúc upload (có fallback anchor khi `recordingUploadedAt = null`); `429` đẩy backoff và ngắt vòng Trash của tick đó mà không chặn Step 2.
- [x] Cron chỉ chọn bản R2 còn hạn (`liveR2RecordingSql`), ưu tiên `pending` trước `failed`, xử lý đúng dòng legacy pre-migration (`attempts = 0, nextRetryAt IS NULL`), giữ nguyên CAS chống race theo `recordingZoomTrashAttempts`, và reset/dọn state tại đủ điểm lifecycle (bao gồm các nhánh inline soft-detach tại `holidays.ts`, `syllabus.ts`, `class-start-date-reschedule.ts` và `saveClaimedMeeting` khi gắn `zoomMeetingId` mới).
- [x] `README.md`, `docs/system-architecture.md`, `CHANGELOG.md` cập nhật khớp hành vi mới; `pnpm --filter server test src/lib/zoom/zoom-client.test.ts src/routes/zoom-meeting.test.ts`, `pnpm exec biome check .`, `pnpm check-types`, và `pnpm test` đều pass.

## Red Team Review

Đã chạy 3 luồng review đọc-only độc lập (Security Adversary, Assumption Destroyer, Failure Mode Analyst) và thẩm định từng phát hiện dựa trên bằng chứng mã nguồn (`file:line`):

- **Accepted (đã cập nhật vào `phase-01` & `phase-02`):**
  1. *(High — Security)* Chống `tokenCache` thrashing khi `4711` lặp lại qua nhiều dòng/request trong cùng isolate bằng cooldown `TOKEN_4711_REFRESH_COOLDOWN_MS = 60_000` (`zoom-client.ts:256,335-405`).
  2. *(High — Failure Mode)* Bổ sung `recordingZoomTrashNextRetryAt: null` cho 2 điểm `softDetach` inline ngoài `session-zoom-service.ts` (`apps/server/src/routes/holidays.ts:500-514` và `apps/server/src/lib/class-start-date-reschedule.ts:1401-1416`).
  3. *(High/Medium — Failure Mode & Assumption)* Chốt quy ước thống nhất 1-1 giữa SQL `WHERE` và JS `isTrashRetryDue` cho trường hợp cả `recordingUploadedAt` và `recordingExpiresAt` đều `null` (không áp trần 7 ngày, giữ trần 8 lần; 3 nhánh SQL tường minh + số nguyên `ms`).
  4. *(Medium — Failure Mode)* Đổi index `class_session_meeting_trash_retry_idx` thành 3 cột `(recordingZoomTrashStatus, recordingZoomTrashNextRetryAt, recordingZoomTrashAttempts)` để nhánh legacy không phải quét qua các dòng đã dừng (`attempts >= 1`).
  5. *(Medium — Security)* Truyền `skipTrash: true` xuống Bước 2 `runRecordingSyncCron` trong cùng tick sau khi Bước 1 gặp `429 RATE_LIMITED`, và thay log `err` thô trong `tryTrashZoomRecording` bằng trường cấu trúc an toàn.
  6. *(Medium — Assumption & Failure Mode)* Destructure lại `({ res, fromCache } = await send(...))` ở nhánh `401` trước `4711`, giữ `allow404` sau khi retry `4711`, thêm `recordingZoomTrashNextRetryAt: null` ở nhánh `else` của `claimedExhausted`, liệt kê đủ 4 cột mới trong `SELECT` của `trashCandidates`, giữ `rateLimited: true` khi thua CAS race, và sửa tham chiếu dòng test cũ `1036-1087`.
- **Rejected:**
  1. *(Medium — Security)* Thêm cooldown ẩn 15-30s cho `POST /recording/sync` khi Trash thủ công: từ chối vì làm gãy kỳ vọng thao tác tức thì khi giáo viên/admin vừa bật scope trên Zoom rồi bấm `Đồng bộ recording` ngay sau vài giây, và route đã có auth + CSRF + `orgId` scoping.
- **Whole-Plan Consistency Sweep:** Toàn bộ đường dẫn file, tên cột, tên hàm, điều kiện SQL/JS, và ràng buộc non-goals khớp nhất quán giữa `plan.md` và `phase-01`..`phase-03`.

## Validation Log

- **Verification Results:** `Passed: all checked claims verified against source`, `Failed: 0`, `Unverified: 0`.
- **Whole-Plan Consistency Sweep:** `ak plan validate plans/261130-0929-1004-zoom-trash-retry-backoff` pass (`[OK]`); các phase kế thừa đủ `Failure Protocol` và tiêu chí `Verify` cơ học theo hợp đồng `--advice`.

<!-- slug: 1004-zoom-trash-retry-backoff -->
