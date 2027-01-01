---
title: "Khảo sát bắt buộc: thẻ nhắc đỏ ở trang tổng quan học viên, bỏ nút «Bỏ qua»"
description: "Học viên mở lại được khảo sát đã đóng từ một thẻ đỏ ở trang tổng quan; không còn cách nào bỏ hẳn khảo sát ngoài việc hoàn thành."
status: in-progress
priority: P1
effort: "4h"
issue: 1427
branch: vinh19410/feat-student-feedback-widget
tags: [feature, student, server, ui, api]
created: 2027-01-01
---

# Khảo sát bắt buộc và thẻ nhắc ở trang tổng quan

## Yêu cầu gốc (người dùng, 2027-01-01)

> thêm 1 widget ở trang tổng quan của học viên để hiển thị form feedback để học viên bấm lại nếu lỡ tắt nhầm,
> bỏ nút "Bỏ qua" bắt buộc hoàn thành form, chưa hoàn thành thì sẽ hiển thị đỏ và warning suốt

## Hiện trạng đã xác minh

- Đóng popup (✕, Escape, nền mờ, «Để sau») ghi `snoozed_session_id`. `GET /api/student/feedback/pending` loại các dòng
  đã hoãn trong phiên, nên sau khi đóng học viên không có chỗ nào mở lại cho tới lần đăng nhập sau.
- «Bỏ qua» đặt `status='dismissed'` vĩnh viễn khi `feedback_form.allow_skip = true` (mặc định `true`).
- Câu trả lời đang nhập dở bị mất khi đóng popup.

## Quyết định

1. Giữ «Để sau» và ✕: yêu cầu nói tới việc bấm lại khi lỡ tắt, nên popup vẫn đóng được. Popup không khóa cứng trang học.
2. Thẻ hiện mọi lúc còn khảo sát `pending` của biểu mẫu đang hoạt động, không có nút ẩn, và chỉ mất khi đã nộp
   (hoặc trung tâm thu hồi/đóng biểu mẫu).
3. API `pending` thêm trường `deferredItems` (khảo sát đã hoãn trong phiên). `items` giữ nguyên nghĩa, để bản web cũ
   đang mở không bật popup lại liên tục.
4. Server luôn từ chối `scope: "permanent"` bằng `403 FEEDBACK_SKIP_NOT_ALLOWED` và luôn trả `allowSkip: false` cho học viên,
   kể cả biểu mẫu cũ đang lưu `true`. Không cần migration, không ghi lại dữ liệu cũ.
5. Bỏ công tắc «Cho phép học viên bỏ qua hoàn toàn» và nhãn «Cho phép bỏ qua / Không cho bỏ qua» ở màn quản trị vì không còn tác dụng.
   Thống kê «đã bỏ qua» giữ lại cho dữ liệu lịch sử.
6. Cờ «bắt buộc» của từng câu hỏi vẫn do người soạn đặt, nhưng bài gửi phải có ít nhất một câu trả lời. Nếu không,
   biểu mẫu toàn câu tùy chọn vẫn bỏ qua được bằng cách bấm gửi khi để trống.
7. Nút trên thẻ mở khảo sát đầu tiên theo thứ tự của server; bản nháp của các khảo sát khác vẫn được giữ.

## Non-goals

- Không mở lại khảo sát học viên đã bấm «Bỏ qua» trước đây.
- Không khóa các trang khác hay chặn làm bài khi chưa nộp khảo sát.
- Không xóa cột `allow_skip`, không đổi trigger tự động.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [API, popup và thẻ nhắc](./phase-01-api-popup-and-widget.md) | Completed |
| 2 | [Kiểm chứng và phát hành](./phase-02-verify-and-release.md) | In Progress |

## Acceptance criteria

- [ ] AC1: Đóng popup rồi, trang tổng quan hiện thẻ đỏ có biểu tượng cảnh báo, số khảo sát và nút mở lại; tải lại trang vẫn còn.
- [ ] AC2: Bấm nút trên thẻ mở lại đúng khảo sát, câu trả lời nhập dở trong lần mở trang đó còn nguyên.
- [ ] AC3: Popup không còn nút «Bỏ qua», kể cả biểu mẫu cũ có `allow_skip = true`; gọi API bỏ qua trực tiếp nhận 403.
- [ ] AC3b: Gửi khảo sát mà không trả lời câu nào bị chặn ở popup và ở API.
- [ ] AC4: Nộp xong khảo sát cuối thì thẻ biến mất; còn khảo sát khác thì thẻ còn với số đúng.
- [ ] AC5: Popup không tự bật lại trong cùng phiên sau khi đóng (giữ hành vi cũ); đăng nhập lại thì tự bật.
- [ ] AC6: Màn soạn biểu mẫu và bản xem trước không còn công tắc hay nút «Bỏ qua».
- [ ] AC7: Không tràn ngang ở 1440, 768, 375 px, sáng và tối; dùng được bằng bàn phím.

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-01T15:57:12.183Z (Stop)
Branch: vinh19410/feat-student-feedback-widget at bb819242

Plan phases (from the plan checkboxes): 0 of 3 complete
- phase-01-api-popup-and-widget.md: pending
- phase-02-verify-and-release.md: pending
- plan.md: not started (0/8)

Open steps in plan.md:
- open: AC1: Đóng popup rồi, trang tổng quan hiện thẻ đỏ có biểu tượng cảnh báo, số khảo sát và nút mở lại; tải lại trang vẫn còn.
- open: AC2: Bấm nút trên thẻ mở lại đúng khảo sát, câu trả lời nhập dở trong lần mở trang đó còn nguyên.
- open: AC3: Popup không còn nút «Bỏ qua», kể cả biểu mẫu cũ có allow_skip = true ; gọi API bỏ qua trực tiếp nhận 403.
- open: AC3b: Gửi khảo sát mà không trả lời câu nào bị chặn ở popup và ở API.
- open: AC4: Nộp xong khảo sát cuối thì thẻ biến mất; còn khảo sát khác thì thẻ còn với số đúng.
- more open steps: 3

Uncommitted files: 39
- CHANGELOG.md
- apps/e2e/specs/student-feedback-form.spec.ts
- apps/server/src/routes/student-feedback.test.ts
- apps/server/src/routes/student-feedback.ts
- apps/student/src/components/feedback/student-feedback-modal.tsx
- apps/student/src/components/feedback/student-feedback-popup-host.tsx
- apps/student/src/components/feedback/student-feedback-popup.test.tsx
- apps/student/src/lib/repos/feedback.ts
- apps/student/src/routes/_auth/index.tsx
- apps/web/src/components/feedback/center-feedback.test.tsx
- packages/api/src/feedback-contracts.ts
- packages/ui/src/components/feedback/feedback-form-builder.test.tsx
<!-- agentkit:progress:end -->

## Red Team Review

Một lượt rà (2 lăng kính: bảo mật, giả định sai), 9 phát hiện, chấp nhận cả 9. Không có lỗ hổng phân quyền.

| # | Mức | Phát hiện | Xử lý |
|---|-----|-----------|-------|
| 1 | High | Gửi trống biểu mẫu toàn câu tùy chọn là một cách bỏ qua | Quyết định 6, Task 1.1, 1.2 |
| 2 | High | Mở lại khi lệnh hoãn chưa xong thì popup bị khóa mọi nút | `busy` chỉ còn theo lượt gửi |
| 3 | High | Vòng đời cờ `reopened` chưa rõ | Quy tắc ở Task 1.2 bước 2 |
| 4 | Medium | Thẻ gọi API thừa và có thể hiện nhầm trung tâm lúc đổi tổ chức | Task 1.3 bước 1 |
| 5 | Medium | Thẻ trỏ vào khảo sát đã bị xóa hoặc thu hồi | Task 1.2 bước 4 |
| 6 | Medium | Hai test ngoài danh sách file sẽ hỏng | Thêm vào Task 1.1 và 1.4 |
| 7 | Medium | Số đếm sai khi quá 10 khảo sát | Thẻ hiện «10+» khi chạm trần |
| 8 | Medium | Mất focus khi thẻ biến mất sau lần nộp cuối | Điểm nhận focus dự phòng |
| 9 | Low | Thứ tự mở lại khi có nhiều khảo sát | Quyết định 7 |

## Validation Log

Cố vấn `kongming` (2027-01-01): CONDITIONAL, đã xử lý điều kiện trước khi code: định nghĩa `deferredItems` là phần bù của bộ lọc cũ,
một khóa cache chung cho host và thẻ, giữ nguyên `allow_skip` của form cũ khi sửa. Điều kiện trước khi lên `main` nằm ở Task 2.3.

Các điểm plan tự suy ra từ yêu cầu, nêu lại trong PR: áp dụng cho mọi biểu mẫu của mọi trung tâm; gỡ công tắc ở màn soạn;
không mở lại khảo sát đã «Bỏ qua» trước đây; thẻ chỉ ở trang tổng quan. Rà lại toàn plan: không còn mâu thuẫn.
