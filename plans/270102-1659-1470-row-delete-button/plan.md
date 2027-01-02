---
title: "Dùng một kiểu nút Xóa cho các danh sách"
description: "Một nút Xóa nhẹ (ghost, icon thùng rác, chữ đỏ) dùng chung cho Self Study Plan, Giáo trình, Khóa học và Mẫu tin nhắn; đỏ đặc chỉ còn ở bước xác nhận."
status: in-progress
priority: P3
issue: 1470
branch: vinh19410/issue-1470
tags: [refactor, ui, web]
created: 2027-01-02
---

# Dùng một kiểu nút Xóa cho các danh sách (#1470)

## Kết quả cần đạt

Bốn trang `/teacher/assignments/packs`, `/teacher/syllabus`, `/teacher/courses`, `/teacher/templates` dùng chung `RowDeleteButton`. Nút nhẹ hơn việc chính, nêu tên đối tượng, và khi bị khóa vẫn nêu được lý do.

## Quyết định

- **Không gom Xóa vào menu «…».** Issue gợi ý gom khi hàng có từ 4 thao tác. Làm vậy thì ba trang có Xóa trong menu còn Giáo trình (2 đến 3 thao tác) có Xóa ngoài hàng, trái tiêu chí "cùng một kiểu". Menu cũng chỉ chứa mỗi Xóa nên thêm một lần bấm mà hàng không gọn hơn. Nếu chủ dự án muốn menu thì làm issue riêng, gom mọi thao tác phụ. Kongming tư vấn: GO cho hướng này.
- **Nút bị khóa dùng `aria-disabled`.** `disabled` thật kèm `pointer-events-none` nên không rê chuột hay focus được, và lý do trên nút Xóa nhóm khóa học chưa bao giờ hiện ra.
- **Phạm vi đỏ đặc là bốn trang trong issue.** Thanh chọn nhiều bộ từ vựng giữ `danger` vì `DESIGN.md` (#1164, #1188) đã chốt. Các nút đỏ đặc khác ngoài bước xác nhận được liệt kê trong PR để chủ dự án quyết.

## Tiêu chí hoàn tất

- [ ] Bốn trang dùng cùng một kiểu nút Xóa.
- [ ] Trên bốn trang, nút đỏ đặc chỉ còn ở hộp xác nhận.
- [ ] Nút chỉ có icon có `aria-label` nêu tên đối tượng.
- [ ] Nút bị khóa nêu lý do khi rê chuột, khi trình đọc màn hình đọc nút và khi bấm.
- [ ] `DESIGN.md` có quy ước.

## Các bước

- [Phase 01: Nút dùng chung, kiểm chứng và ship beta](phase-01-shared-delete-button.md)
