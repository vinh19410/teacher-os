---
phase: 1
title: "DB Schema, Migration 0106 & Zoom Client Metadata"
status: pending
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: DB Schema, Migration 0106 & Zoom Client Metadata

## Goal
Thêm hai cột theo dõi retry Zoom Trash kèm index bằng migration thuần DDL `0106`, và mở rộng `ZoomIntegrationError` + cơ chế làm mới `tokenCache` cho lỗi `4711` khi dùng token cache cũ.

## Files to Create / Modify
- Modify: `packages/db/src/schema/class-session-meeting.ts`
- Create: `packages/db/src/migrations/0106_*.sql` (và `meta/0106_snapshot.json`, `meta/_journal.json` qua `pnpm run db:generate`)
- Modify: `apps/server/src/lib/zoom/zoom-client.ts`
- Modify: `apps/server/src/lib/zoom/fake-zoom-client.ts`
- Modify: `apps/server/src/lib/zoom/zoom-client.test.ts`

## Tasks & Steps

### Task 1.1 — Thêm cột & index vào `classSessionMeeting` và sinh migration `0106` thuần DDL
- Goal: Bảng `class_session_meeting` có `recording_zoom_trash_attempts`, `recording_zoom_trash_next_retry_at` và index `class_session_meeting_trash_retry_idx` qua migration thuần DDL `0106`.
- Target files and symbols: `packages/db/src/schema/class-session-meeting.ts` (`classSessionMeeting`), `packages/db/src/migrations/0106_*.sql`
- Steps:
  1. Trong `packages/db/src/schema/class-session-meeting.ts`, ngay sau trường `recordingZoomTrashStatus` (khoảng dòng 58), thêm:
     - `recordingZoomTrashAttempts: integer("recording_zoom_trash_attempts").notNull().default(0)` kèm JSDoc tiếng Việt giải thích đếm cả thành công lẫn thất bại cho bản R2 hiện tại.
     - `recordingZoomTrashNextRetryAt: integer("recording_zoom_trash_next_retry_at", { mode: "timestamp_ms" })` kèm JSDoc tiếng Việt (`null` = không còn lịch cron retry).
  2. Trong mảng index của `classSessionMeeting`, thêm `index("class_session_meeting_trash_retry_idx").on(table.recordingZoomTrashStatus, table.recordingZoomTrashNextRetryAt, table.recordingZoomTrashAttempts)` <!-- Updated: Red-Team Review - 3-column index avoids scanning permanently stopped rows (attempts >= 1) on legacy branch -->.
  3. Chạy `pnpm run db:generate` để Drizzle sinh migration `0106_*.sql`, snapshot `0106_snapshot.json` và cập nhật `_journal.json`.
  4. Mở và kiểm tra file `packages/db/src/migrations/0106_*.sql`: xác nhận chỉ chứa 2 lệnh `ALTER TABLE \`class_session_meeting\` ADD ...` và 1 lệnh `CREATE INDEX \`class_session_meeting_trash_retry_idx\` ...`, không có `DROP TABLE` hay `UPDATE`.
- Success criteria: Schema TypeScript biên dịch sạch và file SQL `0106` là migration thuần DDL cộng thêm.
- Verify: `ls packages/db/src/migrations/0106_*.sql && ! grep -E "DROP TABLE|__new_class_session_meeting|UPDATE " packages/db/src/migrations/0106_*.sql && pnpm --filter @teacher-os/db check-types` thoát mã 0.

### Task 1.2 — Viết test đỏ (TDD Red) cho `ZoomIntegrationError` metadata và làm mới `4711` khi `fromCache === true`
- Goal: Có bộ unit test fail rõ ràng trước khi sửa `zoom-client.ts`.
- Target files and symbols: `apps/server/src/lib/zoom/zoom-client.test.ts` (`createZoomClient`)
- Steps:
  1. Thêm các test case vào `apps/server/src/lib/zoom/zoom-client.test.ts`:
     - Verify `ZoomIntegrationError` giữ `upstreamStatus` và `zoomCode` cho `403`, `400` với `code: 4711`, `401` với `code: 104` (sau 1 lần retry 401), `429`, `500`, lỗi ở `getToken`, và lỗi ở `downloadRecordingFile`.
     - Verify `trashRecording` nhận `400/4711` trên token vừa xin mới (`fromCache: false`) KHÔNG gọi lại `/oauth/token` hay `DELETE` lần 2 (tổng số lần gọi `fetchFn` đúng bằng `2`), ném `ZoomIntegrationError` với `upstreamStatus: 400, zoomCode: 4711`.
     - Verify `trashRecording` nhận `400/4711` trên token lấy từ `tokenCache` (`fromCache: true`, đã warm cache qua 1 lệnh trước đó trên cùng client) tự xoá `tokenCache`, lấy token mới và gửi lại `DELETE` đúng 1 lần (test cả trường hợp lần 2 trả `204` thành công lẫn trường hợp lần 2 vẫn trả `400/4711` và dừng không retry lần 3); đồng thời kiểm tra cooldown `60_000 ms` chống `tokenCache` thrashing khi `4711` lặp lại trên request/dòng thứ 2 ngay trong cùng isolate, và kiểm tra `401` xong rồi gặp `400/4711` không kích hoạt thêm vòng refresh thứ 2 (`fromCache` được cập nhật về `false`) <!-- Updated: Red-Team Review - add 4711 cooldown anti-thrashing and 401->4711 fromCache tests -->.
     - Verify `trashRecording` nhận `401/104` refresh token qua nhánh `401` hiện hữu và nếu vẫn `401/104` thì ném lỗi có `upstreamStatus: 401, zoomCode: 104`.
- Success criteria: Các test mới chạy fail do `upstreamStatus`/`zoomCode` và cơ chế refresh `4711` chưa được cài đặt.
- Verify: `pnpm --filter server test src/lib/zoom/zoom-client.test.ts` thoát mã khác 0 với lỗi assertion trên các test mới (Red phase).

### Task 1.3 — Cài đặt metadata lỗi và refresh token cho `4711` trong `zoom-client.ts` & mở rộng `fake-zoom-client.ts`
- Goal: Mọi lỗi HTTP từ Zoom mang `upstreamStatus`/`zoomCode` đầy đủ và `4711` trên token cached được refresh đúng 1 lần (có cooldown chống thrashing).
- Target files and symbols: `apps/server/src/lib/zoom/zoom-client.ts` (`ZoomIntegrationError`, `ZoomIntegrationErrorDetails`, `createZoomClient`), `apps/server/src/lib/zoom/fake-zoom-client.ts` (`FakeZoomController.setTrashError`)
- Steps:
  1. Export interface `ZoomIntegrationErrorDetails { upstreamStatus?: number; zoomCode?: number; }` và thêm tham số thứ 4 tùy chọn `details?: ZoomIntegrationErrorDetails` vào `ZoomIntegrationError`, gán `this.upstreamStatus = details?.upstreamStatus; this.zoomCode = details?.zoomCode;`.
  2. Cập nhật `getToken()` nội bộ trả `Promise<{ token: string; fromCache: boolean }>` (`fromCache: true` khi hit `tokenCache`, `false` khi gọi `/oauth/token`); khi `!res.ok` parse `parsedErr = parseZoomError(res, await res.text())` và truyền `{ upstreamStatus: res.status, ...(parsedErr.code !== undefined ? { zoomCode: parsedErr.code } : {}) }`.
  3. Cập nhật `send()` trả `Promise<{ res: Response; fromCache: boolean }>`.
  4. Thêm `const TOKEN_4711_REFRESH_COOLDOWN_MS = 60_000;` và `const token4711RefreshAt = new Map<string, number>();` cạnh `tokenCache`. Trong `zoomFetch`:
     - Destructure `let { res, fromCache } = await send(path, init, signal);`.
     - Khi `res.status === 401`: xoá `tokenCache.delete(cacheKey)` và gán lại `({ res, fromCache } = await send(path, init, signal))` để `fromCache` chuyển sang `false`.
     - Kiểm tra `if (res.ok || (allow404 && res.status === 404)) return res;`.
     - Đọc `let text = await res.text(); let parsedErr = parseZoomError(res, text);`.
     - Nếu `parsedErr.code === 4711 && fromCache && Date.now() - (token4711RefreshAt.get(cacheKey) ?? 0) >= TOKEN_4711_REFRESH_COOLDOWN_MS`: ghi `token4711RefreshAt.set(cacheKey, Date.now())`, xoá `tokenCache.delete(cacheKey)`, gọi `({ res, fromCache } = await send(path, init, signal))`, kiểm tra ngay `if (res.ok || (allow404 && res.status === 404)) return res;`, rồi đọc lại `text = await res.text(); parsedErr = parseZoomError(res, text);`.
     - Tạo `errDetails` (`upstreamStatus: res.status`, `zoomCode?: parsedErr.code`) và truyền vào mọi lệnh `throw new ZoomIntegrationError(...)` (`429`, `404/1001`, và `API_ERROR` mặc định) <!-- Updated: Red-Team Review - add 4711 cooldown, update fromCache on 401 retry, preserve allow404 after 4711 retry -->.
  5. Trong `downloadRecordingFile`: lấy `(await getToken()).token`; khi `!finalRes.ok` parse `parsedErr = parseZoomError(finalRes, text)` và gắn `{ upstreamStatus: finalRes.status, ...(parsedErr.code !== undefined ? { zoomCode: parsedErr.code } : {}) }` cho cả `429` và lỗi khác.
  6. Trong `apps/server/src/lib/zoom/fake-zoom-client.ts`: mở rộng `setTrashError(error: string | Error | null)` để có thể ném trực tiếp `ZoomIntegrationError` có `upstreamStatus`/`zoomCode` trong test mà giữ tương thích ngược 100% với caller truyền `string | null`.
- Success criteria: Toàn bộ `zoom-client.test.ts` pass và `@teacher-os/db` + `server` check-types không lỗi liên quan.
- Verify: `pnpm --filter server test src/lib/zoom/zoom-client.test.ts` thoát mã 0 và tất cả test pass.

## Verification
- `ls packages/db/src/migrations/0106_*.sql && ! grep -E "DROP TABLE|__new_class_session_meeting|UPDATE " packages/db/src/migrations/0106_*.sql`
- `pnpm --filter server test src/lib/zoom/zoom-client.test.ts`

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
