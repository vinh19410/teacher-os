# Journal: Che log lỗi thô trong `triggerResendDelivery` và `sanitizeDeliveryError` (#897)

- **Ngày:** 2026-12-01
- **Issue:** [#897](https://github.com/vinh19410/teacher-os/issues/897) (liên kết [#1110](https://github.com/vinh19410/teacher-os/issues/1110), [#904](https://github.com/vinh19410/teacher-os/issues/904))
- **Nhánh:** `vinh19410/chore-server-sanitize-raw-error-log-in-notificat` → `develop` (beta)
- **Plan:** `plans/261201-0720-897-sanitize-notification-logs-resend-error/plan.md`

## Tóm tắt kỹ thuật
1. **Gia cố `sanitizeDeliveryError` (`apps/server/src/lib/notifications/deliver.ts`):**
   - Kiểm chứng thực tế trên `drizzle-orm` (Node v24.22.1) cho thấy `new DrizzleQueryError(query, params).message` có dạng `"Failed query: <sql>\nparams: <giá trị>"` nên nếu chỉ lọc `Bearer` và `re_...` như trước thì PII (email, tên học viên) trong `params` vẫn lọt ra log và `notification_record.last_error`.
   - Hàm `sanitizeDeliveryError` hiện trim chuỗi, bóc lặp tiền tố `E-selfomy-alignment-010:` nếu có, kiểm tra `/(?:^|:\s*)Failed query:/im` (bắt cả lỗi bị bọc prefix hoặc xuống dòng trước `Failed query:` mà không cắt nhầm lỗi thường có `\nparams:`), thay `/\r?\nparams:[\s\S]*$/i` thành `"\nparams: [REDACTED]"`, rồi che `Bearer` / `re_...` và cắt `<= 500` ký tự.
2. **Bọc fail-open và lọc log cho `triggerResendDelivery` (`apps/server/src/routes/notification-logs.ts`):**
   - Tách helper cục bộ `logResendDeliveryError(error)` trích xuất `error instanceof Error ? error.message : String(error)` và ghi `console.error("[notifications] resend deliver failed:", sanitizeDeliveryError(message).rawError)` (không truyền object `error` thô).
   - Bọc toàn thân `triggerResendDelivery` (bao gồm `notificationDepsFrom(deps)` / `deps.getDb()`, `deliverNotifications(...).catch(logResendDeliveryError)` đứng trước `if (notifDeps.runInBackground)`, và nhánh `runInBackground` / `await delivery`) trong `try/catch` để mọi lỗi sync lẫn background đều giữ fail-open `200` sau khi `requeue*` đã ghi nhận.

## Ghi chú kiểm thử & Ranh giới phạm vi
- Trong `apps/server/src/lib/notifications/notifications.test.ts`: test đường `db.update` ném `DrizzleQueryError` trong `deliverNotifications` phân biệt lệnh update thành công (chứa `"sentAt" in vals`) với lệnh update ghi `lastError` trong nhánh `catch` để tránh che mất lỗi khi kiểm chứng ghi DB.
- Trong `apps/server/src/routes/notification-logs.test.ts`: mở rộng `buildResendApp` nhận `getDb?` và kiểm chứng 5 kịch bản (sync/background `POST /:id/resend`, sync/background `POST /resend-failed`, non-`Error` string, `DrizzleQueryError` PII, và `deps.getDb()` ném lỗi đồng bộ).
- Giữ nguyên ngoài phạm vi `#897`: `apps/server/src/routes/kernel.ts:452` (`[invite] failed to persist notification failure`), schema DB, API contracts, và không chạy full E2E ở local theo `AGENTS.md`.
