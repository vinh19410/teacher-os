---
title: "Mô tả mở đầu của form khảo sát dài tới 2000 ký tự"
description: "Nâng giới hạn mô tả mở đầu từ 500 lên 2000 ký tự và cho mô tả cuộn cùng câu hỏi trong popup học viên."
status: in-progress
priority: P2
issue: 1426
effort: "2h"
branch: vinh19410/feat-longer-feedback-form
tags: [feature, feedback, api, ui, student]
created: 2027-01-01
---

# Mô tả mở đầu của form khảo sát dài tới 2000 ký tự

## Outcome

Người soạn form khảo sát (super admin và chủ trung tâm) nhập được «Mô tả mở đầu» tới 2000 ký tự. Học viên đọc hết mô tả
và vẫn trả lời, gửi được khảo sát trên mọi cỡ màn hình.

## Yêu cầu gốc (người dùng, 2027-01-01)

> tăng giới hạn ký tự của "Mô tả mở đầu" khi tạo form feedback

Người dùng không nêu con số. Chọn 2000, bằng trần `TEXTAREA_HARD_MAX` đã có trong cùng bảng giới hạn.

## Hiện trạng đã kiểm

- `FEEDBACK_LIMITS.DESCRIPTION_MAX = 500` (`packages/api/src/feedback-contracts.ts:51`) là nguồn duy nhất: schema tạo và
  sửa, bộ đếm, `maxLength` và thông báo lỗi của trình soạn đều đọc hằng này.
- Cột `feedback_form.description` là `text`, không có CHECK độ dài. Không cần migration.
- Body tối đa 128 KB. 2000 ký tự tiếng Việt khoảng 6 KB.
- Popup học viên (`student-feedback-modal.tsx`) và bản xem trước (`feedback-live-preview.tsx`) đặt mô tả trong phần đầu
  `shrink-0`, ngoài vùng cuộn, trong khung cao tối đa `90svh` / `68svh`. Mô tả dài sẽ chiếm hết khung và đẩy câu hỏi
  cùng nút «Gửi phản hồi» ra ngoài.
- Danh sách form đã cắt mô tả bằng `line-clamp`.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Giới hạn mới và vùng cuộn](./phase-01-limit-and-scroll.md) | In progress |

## Acceptance criteria

- [x] AC1: API nhận mô tả đúng 2000 ký tự và từ chối 2001 ký tự, khi tạo lẫn khi sửa.
- [x] AC2: Trình soạn hiện bộ đếm `/2000` và cho nhập tới 2000 ký tự.
- [x] AC3: Với mô tả 2000 ký tự, ở 1440×900, 768×1024 và 375×812, popup học viên giữ tiêu đề, nút đóng và nút «Gửi phản
  hồi» trong màn hình; cuộn tới được mọi câu hỏi. Bản xem trước cũng vậy.
- [x] AC4: Form có mô tả ngắn hoặc không có mô tả vẫn dùng được như trước.

## Non-goals

- Các giới hạn khác (tiêu đề, câu hỏi, mô tả câu hỏi), định dạng rich text, tự giãn ô nhập.

## Review

Phản biện một lượt bằng `kongming` (giả định, rủi ro và bảo mật): CONDITIONAL. Đã nhận: vùng cuộn phải cuộn được bằng bàn
phím; thử thêm ca mô tả nhiều dòng trống; ghi rõ trong issue và PR rằng 2000 là con số do agent chọn. Chấp nhận: trình đọc
màn hình đọc liền cả mô tả khi mở popup; bundle học viên cũ còn bố cục cũ tới khi tải lại trang.

Review diff độc lập tìm thêm ba điểm, đã sửa: test còn truyền prop đã bị #1428 gỡ; đáp án chọn một/nhiều không tự cuộn vào
tầm nhìn khi focus; thông báo thiếu câu trả lời nằm trong vùng cuộn nên có thể bị khuất.

## Rollback

Revert PR. Mô tả dài đã lưu vẫn đọc được vì cột là `text`; chỉ khi sửa lại form đó mới phải rút về 500 ký tự.
