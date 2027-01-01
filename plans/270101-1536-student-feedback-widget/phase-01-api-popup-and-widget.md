---
phase: 1
title: "API, popup và thẻ nhắc"
status: completed
priority: P1
effort: "3h"
dependencies: []
---

# Phase 1: API, popup và thẻ nhắc

## Goal

Khảo sát chưa nộp luôn mở lại được từ trang tổng quan, và không còn đường bỏ hẳn.

### Task 1.1 — API trả khảo sát đã hoãn và chặn bỏ qua
- Target files: `packages/api/src/feedback-contracts.ts`, `apps/server/src/routes/student-feedback.ts`, `apps/server/src/routes/student-feedback.test.ts`.
- Tests before: sửa test hàng đợi để đòi `deferredItems` chứa cả 3 khảo sát sau khi hoãn, `items` rỗng; bỏ qua vĩnh viễn trên form `allowSkip=true` phải 403 và dòng vẫn `pending`; `form.allowSkip` luôn `false`. Chạy thấy đỏ trước khi sửa.
- Steps:
  1. `StudentFeedbackPendingResponse` thêm `deferredItems?: StudentFeedbackPendingItem[]` (tùy chọn để bản web mới chạy được với Worker cũ lúc deploy).
  2. Truy vấn `pending` bỏ điều kiện hoãn, thêm cột tính `deferred`, sắp khảo sát chưa hoãn lên trước rồi mới tới thứ tự cũ, để `limit 10` không che khảo sát mới. Tách hai danh sách trong JS: `deferredItems` là phần bù chính xác của bộ lọc cũ, kể cả khi phiên không có id (mọi dòng có `snoozed_session_id` đều là đã hoãn).
  3. Nhánh `permanent` luôn trả 403. Snapshot và view học viên ghi `allowSkip: false`.
  4. `submit` với 0 câu trả lời trả 422, khảo sát vẫn `pending`.
- Verify: `pnpm --filter server exec vitest run src/routes/student-feedback.test.ts` thoát 0.

### Task 1.2 — Popup: bỏ «Bỏ qua», mở lại được, giữ câu trả lời dở
- Target files: `apps/student/src/components/feedback/student-feedback-modal.tsx`, `student-feedback-popup-host.tsx`, `student-feedback-popup.test.tsx`, `apps/student/src/lib/feedback-reopen-request.ts` (mới).
- Steps:
  1. Xóa nút, hộp xác nhận và mọi prop/handler bỏ qua. Thêm dòng nhắc khảo sát là bắt buộc và mở lại được ở Tổng quan.
  2. Host giữ cờ `reopened`: khi có yêu cầu mở lại, hàng đợi gồm `items` + `deferredItems`, không lọc theo hoãn. Cờ giữ nguyên qua màn cảm ơn
     và «Tiếp tục khảo sát»; hạ khi đóng, khi xong khảo sát cuối, khi host không được phép hiện popup (đổi sang trang bị chặn) và khi đổi
     tổ chức. Yêu cầu tới lúc host chưa được hiện thì bỏ qua, không xếp hàng.
  3. Dùng bản nháp trực tiếp (`liveDraftByDispatch`) làm câu trả lời ban đầu khi mở lại, thay cho bản sao riêng của nhánh đổi phiên bản.
  4. Khi khảo sát đã nộp, bị thu hồi, bị xóa (404) hoặc biểu mẫu đã đóng thì gỡ khỏi cache `pending` để thẻ cập nhật ngay.
     Không bao giờ gỡ khi học viên chỉ đóng popup. Lệnh hoãn làm mới `pending` cả khi lỗi.
  5. `busy` chỉ theo lượt gửi, để mở lại ngay sau khi đóng không bị khóa nút.
  6. Chặn gửi khi chưa trả lời câu nào. Đóng popup mà phần tử cũ không còn thì đưa focus về tiêu đề trang.
- Verify: `pnpm --filter student exec vitest run src/components/feedback` thoát 0.

### Task 1.3 — Thẻ nhắc ở trang tổng quan
- Target files: `apps/student/src/components/overview/pending-feedback-card.tsx` (mới), `pending-feedback-card.test.tsx` (mới), `apps/student/src/routes/_auth/index.tsx`.
- Steps:
  1. Thẻ là observer thụ động (`enabled: false`) trên đúng khóa cache của host, chỉ vẽ khi tổ chức đang chọn khớp và `data.orgId` là tổ chức đó; hợp `items` và `deferredItems`, hiện «10+» khi chạm trần. Rỗng thì không vẽ gì.
  2. Kiểu: `border-destructive`, `bg-destructive-soft`, biểu tượng cảnh báo đỏ, chữ `text-foreground`; không có nút đóng.
  3. Đặt ngay dưới lời chào, trên mọi thẻ khác.
- Verify: `pnpm --filter student exec vitest run` thoát 0.

### Task 1.4 — Màn quản trị
- Target files: `packages/ui/src/components/feedback/{feedback-form-builder,feedback-live-preview,feedback-list-page,manual-trigger-modal}.tsx` và test của chúng, `apps/web/src/components/feedback/center-feedback.test.tsx`.
- Steps: bỏ công tắc, nút ở bản xem trước và nhãn danh sách. Form mới gửi `allowSkip: false`; sửa form cũ gửi lại nguyên giá trị đang lưu để không ghi đè dữ liệu cũ.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/components/feedback` và `pnpm --filter web exec vitest run src/components/feedback` thoát 0.

### Task 1.5 — E2E và CHANGELOG
- Target files: `apps/e2e/specs/student-feedback-form.spec.ts`, `CHANGELOG.md`.
- Steps: thay bước bấm «Bỏ qua» của học viên 2 bằng đóng popup, thấy thẻ đỏ, tải lại vẫn còn, bấm mở lại; sửa số KPI theo đó.
- Verify: `pnpm --filter e2e e2e student-feedback-form` (port override trong AGENTS.md) thoát 0.

## Rollback

Lùi commit. Không có migration; `snoozed_session_id` giữ nguyên nghĩa.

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
