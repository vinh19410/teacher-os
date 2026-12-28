---
title: 1376 từ khóa tìm kiếm dài vượt giới hạn LIKE của D1
date: 2026-12-28
summary: "Đổi LIKE sang instr ở bốn nơi tìm theo từ khóa, giữ nguyên kết quả với từ khóa ngắn"
---

# 1376 từ khóa tìm kiếm dài vượt giới hạn LIKE của D1

## Chuyện gì đã xảy ra
D1 từ chối mẫu `LIKE` dài hơn 50 byte. Từ khóa tiếng Việt chừng 20 đến 40 ký tự đã đủ vượt, nên bốn nơi tìm kiếm trả lỗi. Test cũ không bắt được vì libsql không có giới hạn này. Nay cả bốn dùng chung `containsText` (`apps/server/src/lib/contains-text.ts`) dựa trên `instr`.

## Quyết định
- Giữ bước `toLowerCase()` của JS trước khi gửi từ khóa vào SQL. `lower()` của SQLite chỉ đổi chữ ASCII, nên bỏ bước này sẽ đổi kết quả của từ khóa có chữ hoa mang dấu.
- `lower()` bọc cả hai vế, vì `instr` phân biệt hoa thường còn `LIKE` thì không với chữ ASCII.

## Điều học được
- Tái hiện trước khi sửa cho thấy hai điểm issue chưa nêu: bộ từ vựng chỉ hỏng với từ khóa ASCII, và gửi lại hàng loạt thông báo dùng chung bộ lọc nên cũng hỏng.
- `createD1TestClient()` có sẵn các giới hạn của D1. Truy vấn nhận dữ liệu người dùng nên được thử trên client này thay vì libsql.

## Còn lại
- Tìm chữ có dấu vẫn phân biệt hoa thường ở khách tiềm năng và nhật ký thông báo. Đây là hành vi sẵn có, ngoài phạm vi lần này.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
