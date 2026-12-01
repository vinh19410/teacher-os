# Journal: Bổ sung pacing `sendIntervalMs` và kẹp `limit` requeue (#1110)

- **Ngày:** 2026-12-01
- **Issue:** [#1110](https://github.com/vinh19410/teacher-os/issues/1110) (tiếp nối [#904](https://github.com/vinh19410/teacher-os/issues/904) / PR [#1109](https://github.com/vinh19410/teacher-os/pull/1109))
- **Nhánh:** `vinh19410/chore-notifications-b-sung-pacing-sendintervalms` → `develop` (beta)
- **Plan:** `plans/261201-0124-1110-notifications-pacing-and-requeue-limit/plan.md`

## Tóm tắt kỹ thuật
1. **Chuẩn hoá `resolveNotificationSendIntervalMs` (`apps/server/src/lib/notifications/emit.ts`):**
   - Số hữu hạn → `Math.max(0, deps.sendIntervalMs)`.
   - `undefined` / `NaN` / `±Infinity` → `DEFAULT_EMIT_SEND_INTERVAL_MS` (`550ms`) khi có `runInBackground`, `0ms` khi chạy đồng bộ.
   - Dùng chung cho `emitNotifications`, `triggerResendDelivery` (`apps/server/src/routes/notification-logs.ts`), và `POST /api/debt-reminders` (`apps/server/src/routes/kernel.ts`).
2. **Đồng bộ DI `notificationSendIntervalMs?: number`:**
   - Bổ sung vào `AppDeps` (`apps/server/src/app.ts`) và cả 6 route dùng `notificationDepsFrom(deps)`: `kernelRoutes`, `NotificationLogRouteDeps`, `holidayRoutes`, `assignmentRoutes`, `gradingRoutes`, `StudentPlacementTestRouteDeps`.
3. **Khắc phục 2 lỗi ẩn trên `POST /api/debt-reminders` (`apps/server/src/routes/kernel.ts`):**
   - Đổi `deliverNotifications` sang nhận `queuedEmailIds` (với `expectedEpochById`) và bỏ qua hoàn toàn khi `queuedEmailIds.length === 0`, vẫn giữ nguyên contract response `{ queued: createdIds.length, skipped }` cho bản ghi chỉ `in_app`.
   - Bọc `.catch` kèm `sanitizeDeliveryError(message).rawError` trên nhánh `runInBackground` để tránh unhandled rejection và rò rỉ token; nhánh đồng bộ giữ nguyên propagation lỗi DB.
4. **Kẹp giới hạn batch requeue (`apps/server/src/lib/notifications/requeue.ts`):**
   - Export `clampRequeueBatchLimit(limit)` kẹp số hữu hạn vào `[1, RESEND_BATCH_LIMIT]` (`50`), fallback `!Number.isFinite` về `50`, giữ `UPDATE ... WHERE id IN (...)` dưới `<= 55` tham số bind (`<= 100` giới hạn Cloudflare D1).

## Ghi chú kiểm thử & Ranh giới phạm vi
- Trong quá trình TDD, driver `libsql` bọc lỗi từ `client.execute` thành `DrizzleQueryError` (đẩy thông điệp driver xuống `.cause` thay vì `.message`), nên test lỗi DB nền trong `debt-reminders.test.ts` sử dụng `Proxy(db)` per-test arm theo `notificationRecord` `insert` giống mẫu `notifications.test.ts`.
- Giữ nguyên `.catch` trong `notification-logs.ts:79-81` (thuộc `#897`), không thay đổi DB schema/contracts/UI, và giữ bài toán trần 30s `waitUntil` / stuck-`queued` sweeper cho `#905`.
