---
title: "Hủy hóa đơn học phí"
description: "Chủ trung tâm hoặc giáo viên có quyền tài chính hủy được hóa đơn chưa thu đồng nào; hóa đơn rời khỏi mọi con số công nợ, học viên được báo trong app và qua email."
status: pending
priority: P1
effort: "1d"
branch: feat/cancel-tuition-invoice
tags: [feature, server, db, api, web, student, tuition]
created: 2027-01-03
---

# Hủy hóa đơn học phí

## Outcome

Ở trang chi tiết hóa đơn, người có quyền tài chính bấm «Hủy hóa đơn», xác nhận, và hóa đơn chuyển sang «Đã hủy».
Từ lúc đó hóa đơn không còn là công nợ ở bất kỳ màn hình, báo cáo hay lời nhắc nào, và không nhận thêm tiền.

## Yêu cầu gốc (người dùng, 2027-01-03)

> cho phép cancel/hủy hóa đơn học phí

## Quyết định của người dùng (AskUserQuestion, 2027-01-03)

- Hóa đơn được hủy: «Chỉ khi chưa thu đồng nào». Đã thu một phần hoặc đã thu đủ (kể cả «Đã nhận» bấm tay) thì bị chặn kèm lý do.
- Thông báo cho học viên: «Trong app và email», cùng kênh với lúc tạo hóa đơn.
- Khôi phục: «Không, hủy là dứt điểm». Có hộp xác nhận; hủy nhầm thì tạo hóa đơn mới.

## Quy tắc

1. Hủy = `invoice.status = 'cancelled'` kèm `cancelled_at`, `cancelled_by`. Không xóa dòng, không đổi `amount`: nhờ vậy tổng tiền mà bước gộp trung tâm theo dõi không lệch, nên hủy không cần chặn khi đang gộp.
2. Điều kiện nằm trong chính câu UPDATE: thuộc org, chưa `paid`, chưa `cancelled`, `paid_amount = 0`, không có giao dịch `matched`.
3. Bất biến: hóa đơn `cancelled` không bao giờ có giao dịch `matched`, và không bao giờ rời trạng thái `cancelled`.
4. Tiền chuyển khoản tới sau khi hủy vào «Giao dịch chưa khớp» với lý do `invoice_cancelled`, không mất.
5. Hủy lại hóa đơn đã hủy trả 200. Lần nào cũng phát sự kiện; khóa `invoice_cancelled:<id>` giữ đúng một thông báo, và lần bấm lại gửi bù nếu lần đầu lỗi.
6. Email đòi tiền (`invoice_issued`, `tuition_reminder`) còn trong hàng đợi không được gửi khi hóa đơn đã hủy, kể cả qua «Gửi lại tất cả» hay cron phục hồi.

## Lựa chọn thiết kế

- **`invoices` trên wire chỉ chứa hóa đơn còn hiệu lực; hóa đơn đã hủy đi trong trường mới `cancelledInvoices`.**
  Mọi phép cộng ở web (doanh thu, công nợ, roster, bảng điều khiển, tìm kiếm, soạn tin, form tạo hóa đơn) đọc `data.invoices`
  nên đúng mà không phải sửa từng chỗ, và client cũ đang mở không thấy hóa đơn đã hủy thay vì hiểu nhầm là chưa thu.
- Phía server có 6 câu SQL coi «khác `paid`» là còn nợ; cả 6 phải loại `cancelled` (liệt kê ở phase 1).
- Loại `cancelled` khỏi «chưa đóng» không được đẩy nó sang «đã đóng». Ba chỗ phân loại hai nhánh: nhãn đóng phí ở `snapshot.ts`, `billing-timeline`, trang hóa đơn của học viên.
- App học viên không liệt kê hóa đơn đã hủy. Mở từ thông báo hoặc link `/pay` cũ thì thấy «Hóa đơn đã hủy», không có QR.
- Nút hủy chỉ ở trang chi tiết: bảng Doanh thu đã 8 cột và đang chật.

## Không làm

- Hoàn tiền, hủy hóa đơn đã thu, khôi phục, hủy hàng loạt, nhập lý do hủy, sửa hóa đơn.
- Thống nhất định dạng ngày và loại hóa đơn (#1460).

## Acceptance criteria

- [ ] AC1: Hủy hóa đơn chưa thu → 200, DB có `status`, `cancelled_at`, `cancelled_by`; hủy lại → 200, không thêm thông báo.
- [ ] AC2: Hóa đơn `paid`, đã thu một phần, hoặc có giao dịch `matched` → 409 `INVOICE_HAS_PAYMENT`, DB không đổi.
- [ ] AC3: Hóa đơn của org khác hoặc không tồn tại → 404 như nhau; vai trò không có quyền tài chính → 403.
- [ ] AC4: Hóa đơn đã hủy từ chối «Đã nhận», phiếu thu tay, gán giao dịch; webhook SePay ghi `unmatched` / `invoice_cancelled`.
- [ ] AC5: Không còn tính vào doanh thu, công nợ, nhãn đóng phí của giáo viên đứng lớp, nhắc việc, nhắc học phí, số liệu gộp trung tâm.
- [ ] AC6: Học viên nhận một thông báo trong app và một email không có QR hay số tài khoản; email đòi tiền cũ chưa gửi thì không gửi nữa. Hồ sơ chỉ còn lịch sử (đã chuyển trung tâm) không được báo, như mọi thông báo khác.
- [ ] AC7: `/pay/<token>` và trang hóa đơn của học viên hiện «Hóa đơn đã hủy», không có QR, không hiện «Đã thanh toán».
- [ ] AC8: Giáo viên thấy hóa đơn đã hủy với nhãn «Đã hủy» ở Doanh thu, hồ sơ học viên, dòng thời gian; có hộp xác nhận; dùng được bằng bàn phím ở 3 viewport.
- [ ] AC9: Sau khi hủy «Học phí lần 1» thì tạo lại được mà không bị cảnh báo đã có hóa đơn.

## Phases

| Phase | Name | Status |
|-------|------|--------|
| 1 | [Server, DB và hợp đồng API](./phase-01-server-cancel.md) | Pending |
| 2 | [Giao diện giáo viên và học viên](./phase-02-teacher-and-student-ui.md) | Pending |
| 3 | [E2E, tài liệu và kiểm chứng](./phase-03-verify.md) | Pending |

## Rủi ro và lùi bản

- Migration chỉ thêm 2 cột nullable, không cần lùi.
- Lùi code sau khi đã có hóa đơn hủy thì không an toàn nếu không làm theo runbook (phase 3): bản cũ hiện chúng thành «Chưa thu»,
  gửi nhắc nợ, nhận tiền vào chúng, và client cũ không đọc được loại thông báo `invoice_cancelled`.
- Tab mở sẵn lúc deploy, tới khi tải lại: `/pay` hiện «Giáo viên chưa thiết lập nhận chuyển khoản» (không có QR);
  trang hóa đơn của học viên hiện «Đã đóng»; hộp thông báo của học viên vừa nhận tin hủy báo lỗi tải. Chấp nhận, vì tải lại là hết
  và `amountDue: 0` là giá trị đúng lâu dài.

## Red Team Review

2027-01-03: một lượt phản biện (5 High, 5 Medium) và một lượt `kongming` (GO có điều kiện, 6 thay đổi). Đã đối chiếu từng phát hiện với code.

- Nhận: chặn email đòi tiền cũ; gửi bù thông báo hủy; runbook lùi bản; gate phase 1 theo gói; lọc nhãn đóng phí ở `WHERE`;
  `cancelledInvoices` chỉ cho vai trò tài chính; lý do đúng ở hộp «Thu»; phân loại lỗi sau khi câu ghi trượt;
  op `cancel` trong test vét cạn của ledger; `NOT EXISTS` xét hóa đơn đích; giữ nguyên `watched-cells.ts`.
- Không nhận: trả `amountDue = amount` cho hóa đơn đã hủy (sai nghĩa lâu dài để che một tab cũ); dùng lại loại `invoice_issued` (nhãn nhật ký sai).
- Rà toàn kế hoạch: không còn mâu thuẫn giữa `plan.md` và ba phase.
