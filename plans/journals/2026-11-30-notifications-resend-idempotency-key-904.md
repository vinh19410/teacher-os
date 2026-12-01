# Journal: Tách khóa Resend `Idempotency-Key` theo đợt gửi lại thủ công (#904)

- **Ngày:** 2026-11-30
- **Issue:** [#904](https://github.com/vinh19410/teacher-os/issues/904)
- **Nhánh:** `vinh19410/fix-notifications-resend-idempotency-key-c-th-tr` (target beta: `develop`)
- **Plan:** [plan.md](../261130-1727-904-notifications-resend-idempotency-key/plan.md)

## Nguyên nhân gốc rễ

`deliverNotifications` (`apps/server/src/lib/notifications/deliver.ts`) truyền cố định `idempotencyKey: row.id` lên Resend `POST /emails` (và `deliverSingleClassInviteSync` tại `apps/server/src/routes/kernel.ts` cũng truyền `createdRecordId`). Trong khi đó `requeueSingleFailedNotification` và `requeueFailedNotifications` (`apps/server/src/lib/notifications/requeue.ts`) cập nhật trực tiếp `recipientEmail` từ `student.email` lên chính dòng `notification_record` cũ để giữ nguyên `UNIQUE(org_id, idempotency_key)` và không nhân bản hộp thư in-app của học viên. Theo đặc tả Resend (lưu `Idempotency-Key` 24 giờ, tối đa 256 ký tự), việc gửi lại cùng `Idempotency-Key` với địa chỉ `to` mới trong vòng 24 giờ sẽ bị từ chối với `HTTP 409 invalid_idempotent_request`.

## Quyết định thiết kế & Giải pháp

1. **Cột `notification_record.resend_epoch` (`DEFAULT 0 NOT NULL`, migration `0108_notification_record_resend_epoch.sql`):**
   - Dùng migration thuần cộng thêm `ALTER TABLE \`notification_record\` ADD \`resend_epoch\` integer DEFAULT 0 NOT NULL;` (không recreate bảng, không `UPDATE` backfill).
   - `enqueueNotifications` giữ nguyên bỏ qua cột có default SQL để giữ trần ≤ 100 tham số bind trên Cloudflare D1 (76 params / 4 dòng).
   - Tăng nguyên tử `resendEpoch: sql\`\${notificationRecord.resendEpoch} + 1\`` trong `requeueSingleFailedNotification` và `requeueFailedNotifications` (nhánh `no_email` / `not_failed` / thua race không tăng).
2. **Định dạng khóa Option A (`buildDeliveryIdempotencyKey`):**
   - Epoch `0` (và đầu vào không hợp lệ) giữ nguyên `recordId` để tương thích với các thư đang retry vắt qua thời điểm deploy và đường gửi mời vào lớp đồng bộ (`kernel.ts`).
   - Epoch `>= 1` tạo `${recordId}:resend:${epoch}`, kèm hàm băm FNV-1a 64-bit phần prefix khi `recordId` dài bất thường để luôn giữ nguyên hậu tố `:resend:${epoch}` trong trần 255 ký tự của `packages/auth/src/mail/mailer.ts`.
3. **Chống race condition nhiều lớp:**
   - CAS guard `eq(notificationRecord.resendEpoch, row.resendEpoch)` trên cả hai câu `UPDATE` (thành công và thất bại kèm `.returning(...)`) của `deliverNotifications`, và trên cả hai câu `UPDATE` của `deliverSingleClassInviteSync` (`failure` chỉ cập nhật khi `status IN ('queued', 'failed')`).
   - `expectedEpochById` (từ `emitNotifications`, `triggerResendDelivery`, `/debt-reminders`) + `pinnedEpochById` chặn worker trễ ngay từ `pass 0` và xuyên suốt các `pass` retry.
   - Re-check DB `{ status, resendEpoch }` ngay sau `sleep(sendIntervalMs)` khi chạy batch có giãn nhịp.

## Xác minh

- TDD Red xác nhận 8 test mới fail đúng lỗi `409`/race/`resendEpoch` trước khi sửa code sản phẩm; TDD Green pass 6/6 file (86/86 tests).
- Local code review (fresh-context `code-reviewer`): **Approved** (0 Critical, 0 Important, 4 Minor ngoài phạm vi/rủi ro thấp).
- Local gates: `pnpm exec biome check .`, `pnpm check-types`, `pnpm build`, và `pnpm test`.
