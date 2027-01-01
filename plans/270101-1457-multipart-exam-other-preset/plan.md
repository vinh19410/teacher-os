---
title: "Preset Other cho bộ đề nhiều phần và giao cả bộ cho lớp"
description: "Bộ đề có số phần động, mỗi phần là một đề bất kỳ trong ngân hàng; giao cả bộ cho lớp thành một bài gồm nhiều phần"
status: completed
priority: P1
effort: "6 phases"
branch: "vinh19410/feat-multi-part-exam"
tags: [assignments, test-builder, class-assignment, student]
created: 2027-01-01
---

# Preset Other và giao cả bộ đề cho lớp

## Overview

Trình soạn bộ đề (`/assignments/tests/new`) có thêm preset **Other**: giáo viên tự thêm
bớt phần, mỗi phần chọn tự do một đề ở bất kỳ kỹ năng nào trong ngân hàng. Mọi bộ đề
(preset cũ lẫn Other) giao được cho lớp trong một lần; học viên thấy một bộ đề và làm
từng phần.

## User decisions (2027-01-01, qua hộp thoại chọn)

1. Phạm vi: «Làm luôn giao bộ đề cho lớp».
2. Phần của Other: «Chỉ chọn từ ngân hàng». Không có nút «Soạn mới»; «Chỉnh sửa» đề đã gắn vẫn dùng được.
3. Điểm: «Điểm riêng từng phần». Không có điểm tổng của bộ.
4. Giới hạn thời gian: «Chưa áp dụng, báo rõ khi giao».

## Design

- `assignment_test.skill = "other"`; mã phần `o1`..`o10`, thứ tự là vị trí trong mảng, nhãn «Part n» tính theo thứ tự. `ASSIGNMENT_TEST_PRESETS` giữ nguyên.
- Giao bộ đề = một `class_assignment` cho mỗi phần, chung ba cột mới có thể NULL: `test_delivery_key`, `test_title`, `test_position`. Không bảng mới, không khóa ngoại tới bộ đề: sửa hay xóa bộ đề sau đó không đổi bài đã giao.
- Tên cột không được kết thúc bằng `_id`: `org-merge/inventory.ts` coi đó là tham chiếu.
- Bất biến: các dòng cùng key chung `due`, `due_at`, `session_date`, `target_scope` và tập học viên. Đổi hạn và thêm học viên trên một dòng áp dụng cho cả nhóm. Thu hồi cả nhóm cần client gửi đúng key; thiếu thì 409 (tab cũ không xóa nhầm cả bộ).
- Mở sớm và tự mở cũng theo cả nhóm. Nhóm đã lệch (ví dụ sau khi lùi Worker) được đưa về đồng nhất ở lần đổi hạn hoặc thêm học viên kế tiếp.
- Client sinh `deliveryKey` (UUID) cho từng lớp khi mở hộp thoại; máy chủ coi key đã có trong lớp là đã giao xong và trả lại kết quả cũ.
- Số câu của Other tính từ 1 ở mỗi phần, đúng như học viên thấy khi làm.
- Lọc theo tiến độ: nhóm khớp khi có ít nhất một phần khớp.
- x/n luôn đếm từ dòng đang có, không lưu n.
- Lùi Worker: các phần hiện thành bài lẻ và vẫn làm được.

## Phases

| # | Phase | Depends | Status |
|---|-------|---------|--------|
| 1 | [Hợp đồng và máy chủ cho preset Other](./phase-01-other-preset-server.md) | - | Pending |
| 2 | [Trình soạn preset Other](./phase-02-other-preset-builder.md) | 1 | Pending |
| 3 | [Máy chủ giao bộ đề](./phase-03-test-delivery-server.md) | 1 | Pending |
| 4 | [Màn học viên](./phase-04-student-test-view.md) | 3 | Pending |
| 5 | [Màn giáo viên](./phase-05-teacher-delivery-ui.md) | 2, 3 | Pending |
| 6 | [E2E, tài liệu và cổng cuối](./phase-06-e2e-docs-gates.md) | 4, 5 | Pending |

## Success Criteria

- [x] AC1: Chọn preset Other, thêm và bớt phần (1 đến 10), chọn đề của nhiều kỹ năng, lưu, tải lại trang vẫn đúng thứ tự.
- [x] AC2: Máy chủ từ chối: mã phần của preset khác, hơn 10 phần, đề ngoài trung tâm, một đề dùng hai lần. Đề kèm phần Writing dùng được trong Other, preset cũ vẫn từ chối.
- [x] AC3: Bộ đề trộn kỹ năng không mở được trong khu tự luyện.
- [x] AC4: Có danh sách bộ đề ở cả hai kiểu giao diện để mở lại và giao; gửi lại sau khi mất mạng không giao trùng; giao một bộ cho một hoặc nhiều lớp, kèm hạn và buổi học.
- [x] AC5: Học viên thấy một dòng cho cả bộ kèm số phần đã nộp, mở được từng phần theo thứ tự, nộp xong có lối sang phần tiếp theo.
- [x] AC6: Đổi hạn, thu hồi, mở sớm, thêm học viên tác động cả bộ; không thu hồi được khi có phần đã nộp.
- [x] AC7: Bài của buổi thi ẩn cả bộ tới giờ thi, kể cả tên bộ đề.
- [x] AC8: Hộp thoại giao ghi rõ giới hạn thời gian chưa áp dụng khi bộ đề có đặt.
- [x] AC9: Thêm, bớt, đổi thứ tự phần hoặc xóa bộ đề sau khi giao không đổi bài đã giao. Sửa nội dung của chính đề thì vẫn theo quy tắc khóa nội dung hiện có.

## Non-goals

Điểm tổng, đồng hồ đếm ngược, ép thứ tự phần, hạn riêng từng phần, thu hồi một phần, soạn đề mới trong Other, mở rộng công cụ MCP tạo bộ đề, gộp bộ đề trong báo cáo tuần và trong danh sách của MCP (vẫn đếm từng phần), nâng trần 200 bài mỗi lớp (mỗi phần tính một bài).

## Release constraints

- Có migration D1. Bản stable dừng trước khi merge vào `main` để người dùng backup D1 production.
- Không chạy full E2E ở local.

## Red Team Review

Hai lượt đánh giá độc lập ngày 2027-01-01 (máy chủ và dữ liệu; giao diện và phạm vi). Nhận toàn bộ phát hiện mức Critical và Important, sửa thẳng vào các phase. Hai điểm xử lý khác đề xuất:

- Không thêm trường vào quiz detail và summary (schema strict); màn kết quả lấy key từ `returnTo`.
- Đề kèm phần Writing được phép trong Other, vì yêu cầu gốc là chọn tự do trong ngân hàng và giao theo từng phần đã hỗ trợ sẵn.

Giữ lại, dù được gợi ý cắt: gộp thư nhắc hạn và chặn đề trùng trong nhóm khi thay bản nháp.
