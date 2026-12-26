---
phase: 9
title: "Gỡ phần cũ"
status: pending
priority: P2
effort: "M"
dependencies: [8]
---

# Phase 9: Gỡ phần cũ

## Goal
Chỉ còn một giao diện giáo viên. Nhóm "Quản lý" tạm, công tắc và các trang quản lý cũ không còn trong app giáo viên.

## Điều kiện bắt đầu
- [ ] Mọi giáo viên đã gộp, số liệu khớp.
- [ ] Trung tâm đã chạy trọn một kỳ thu học phí.
- [ ] Người dùng xác nhận không còn cần quay lại giao diện cũ. Đây là bước bỏ đường lui bằng công tắc.

## Steps
1. Bỏ nhóm "Quản lý", `TEACHER_NAV` cũ, trang Tổng quan cũ, khung 7 tab và mọi nhánh `classic`.
2. Route quản lý chỉ còn trong khu trung tâm; link cũ dưới `/teacher` chuyển hướng tới trang phù hợp hoặc báo không có quyền.
3. Gỡ trang khảo sát và API khảo sát của super admin khỏi khu nền tảng; tắt mọi quy tắc dùng chung còn lại. Kết quả cũ vẫn xem được ở khu trung tâm.
4. Bỏ việc tự tạo trung tâm khi đăng nhập và cổng `TEACHER_EMAILS` nếu không còn ai dựa vào. Giữ `LEAD_ORG_ID` làm dự phòng.
5. Giữ bảng công tắc, sổ hoàn tác và trung tâm cũ trong cơ sở dữ liệu. Không `DROP` ở bản này để vẫn deploy lại được bản trước.
6. Cập nhật `docs/system-architecture.md`, runbook, lộ trình, `AGENTS.md` và hướng dẫn sử dụng cho giáo viên.

## Verification
- AC1–AC10 trong `plan.md` đều có bằng chứng.
- `grep` không còn nhánh `classic` và nhóm "Quản lý" trong mã giao diện.
- Test cách ly hai trung tâm và test khai báo route vẫn xanh.
- Deploy lại bản trước R6 trên staging: `/readyz` 200, giáo viên vẫn bị giới hạn theo lớp.

## Quay lại
Deploy lại bản ngay trước R6. Không mất dữ liệu.
