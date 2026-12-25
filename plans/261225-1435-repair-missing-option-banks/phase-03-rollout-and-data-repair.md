---
phase: 3
title: "Phát hành và sửa dữ liệu"
status: pending
priority: P1
effort: "2h"
dependencies: [1, 2]
---

# Phase 3: Phát hành và sửa dữ liệu

## Goal
Production không còn đề đang giao nào thiếu bank.

## Tasks & Steps
1. PR vào `develop`, merge, chờ CI và deploy staging xanh.
2. Cherry-pick riêng bản vá lên nhánh từ `main`, PR vào `main`, chờ full E2E, merge, chờ deploy xanh. Không có migration.
3. Hỏi người dùng có đồng ý để tiêu đề và danh sách heading xuất hiện trong log public không. Sau đó chạy workflow `audit` với `prod` để lấy danh sách đầy đủ và `ref`; gửi người dùng tên các đề cần heading gốc.
4. Ghép danh sách gốc, chạy `dry-run` rồi `apply` trên prod, sau đó `audit` lại.
5. Hỏi người dùng cách xử lý các lượt đã nộp khi chưa thấy heading.
6. Đăng POT lên issue.

## Rủi ro và rollback
- Chưa có danh sách gốc thì bước 4 dừng lại; giáo viên vẫn tự nhập được trong app nhờ phase 1.
- Rollback dữ liệu: chạy workflow chế độ `rollback` với cùng JSON, chỉ giữ các mục mà log `apply` đầu tiên ghi `action=write`. Rollback code: revert PR.

## Verification
- Kết quả audit prod sau apply, run deploy và smoke check.
