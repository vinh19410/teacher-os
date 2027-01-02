---
title: "Email hóa đơn ghi rõ lần đóng và các buổi được học"
description: "Email hóa đơn và email nhắc học phí của hóa đơn lập theo lần ghi rõ học phí lần mấy, dành cho buổi nào đến buổi nào và khoảng ngày theo lịch lớp."
status: completed
priority: P2
effort: "3h"
branch: feat/invoice-email-tuition-coverage
tags: [feature, server, api, email, tuition]
created: 2027-01-03
---

# Email hóa đơn ghi rõ lần đóng và các buổi được học

## Outcome

Học viên đọc email là biết khoản này là học phí lần mấy và trả cho những buổi nào.
Ví dụ hóa đơn lần 1: «Buổi 1 đến buổi 12 (thi giữa kỳ)», «02/11/2026 – 10/12/2026».

## Yêu cầu gốc (người dùng, 2027-01-03)

> khi gửi email thông báo hóa đơn cần bổ sung thêm nội dung chi tiết về hóa đơn, ví dụ hóa đơn học phí lần 1 thì sẽ học từ buổi 1 đến buổi midterm

## Quy tắc

1. Lần 1 = buổi 1 đến hết buổi thi giữa kỳ đầu tiên. Lần 2 = buổi ngay sau đó đến hết khóa. Đây đúng là ranh giới của khóa chặng 2 (#1442), nên dùng lại `findFirstMidtermDate`, không viết quy tắc thứ hai.
2. Số buổi là số của lớp (`buildTeachingDateIndexMap`): buổi nghỉ lễ không chiếm số.
3. Lần 2 ghi «đến hết khóa», không ghi số buổi cuối: buổi bù và buổi ngoài giáo trình làm con số đó sai.
4. Lớp không có giáo trình, chưa có ngày thi giữa kỳ, hoặc ghi danh đã xóa: chỉ ghi «Học phí lần N», không đoán buổi.
5. Hóa đơn tự nhập số tiền: email giữ nguyên như hiện tại. Hệ thống không biết khoản đó trả cho buổi nào; giáo viên ghi ở «Ghi chú».
6. Lỗi khi đọc giáo trình không được chặn tạo hóa đơn hay gửi nhắc.

## Không làm

- Không đổi tiêu đề email, nội dung thông báo trong app, form tạo hóa đơn, trang học phí, trang `/pay`.
- Không thêm cột DB. Không gửi lại email cũ.

## Acceptance criteria

- [x] AC1: Email tạo hóa đơn lần 1 có lần đóng, «Buổi 1 đến buổi M (thi giữa kỳ)» và khoảng ngày, ở cả HTML và bản chữ.
- [x] AC2: Email lần 2 có «Buổi M+1 đến hết khóa» và ngày bắt đầu.
- [x] AC3: Email nhắc học phí của hóa đơn lần 1/2 có cùng thông tin.
- [x] AC4: Lớp không có giữa kỳ: có lần đóng, không có dòng buổi học.
- [x] AC5: Hóa đơn tự nhập số tiền: email không đổi.
- [x] AC6: Đọc giáo trình lỗi: hóa đơn vẫn tạo (201), email vẫn gửi.

## Phases

| Phase | Name | Status |
|-------|------|--------|
| 1 | [Nội dung email và dữ liệu buổi học](./phase-01-email-coverage.md) | Completed |
