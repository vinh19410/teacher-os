---
title: "Khóa chặng 2 theo học phí đã đóng"
description: "Học viên đóng không quá 50% học phí thì các buổi sau buổi thi giữa kỳ bị khóa; form tạo hóa đơn có chế độ học phí lần 1/2; giáo viên mở khóa thủ công được."
status: completed
priority: P1
effort: "1d"
issue: 1442
branch: vinh19410/feat-lock-midterm-milestones
tags: [feature, server, db, api, web, student, tuition]
created: 2027-01-02
---

# Khóa chặng 2 theo học phí đã đóng

## Outcome

Học viên mới đóng học phí lần 1 thấy chặng 2 trong «Hành trình học» có ổ khóa và không mở được nội dung của chặng đó.
Đóng quá 50% học phí, hoặc giáo viên chủ động mở, thì chặng 2 mở ngay ở lần tải trang kế tiếp.

## Yêu cầu gốc (người dùng, 2027-01-02)

> ở "Hành trình học" học viên chỉ mới đóng học phí lần 1 thì sẽ locked milestones 2 lại (milestones 2 thường sẽ bắt đầu
> sau khi xong kiểm tra giữa kỳ (midterm test), còn ở form "Tạo hóa đơn" sẽ có 2 lựa chọn: 1 chọn học viên + khóa học +
> học phí lần 1/2 => tự tính ra số tiền
> 2 là nhập số tiên tự do như hiện tại nếu số tiền đã đóng <= 50% học phí lớp thì milestones 2 vẫn sẽ lock, khi >50% thì
> mới unlocked milestones 2
>
> Giáo viên có thể chủ động unlocked milestones 2 kể cả khi học viên chưa đóng đủ học phí

## Quyết định của người dùng (AskUserQuestion, 2027-01-02)

- Phạm vi khóa: «Khóa hết, kể cả Zoom». Vẫn thấy tên và ngày buổi kèm ổ khóa; tài liệu, recording, bài tập và Zoom đều bị server chặn.
- Giáo trình không có buổi «Thi giữa kỳ»: «Không khóa».
- Người mở khóa: «Cả giáo viên đứng lớp» (chủ trung tâm và giáo viên được phân công lớp), không thấy số tiền.
- Học viên đang học sẵn: «Áp dụng cho tất cả».

## Quy tắc

1. Chặng 2 = các buổi có ngày **sau** ngày của buổi `midterm` đầu tiên theo giáo trình của lớp. Buổi thi giữa kỳ vẫn mở.
2. Đã đóng = tổng tiền đã thu trên mọi hóa đơn của học viên ở lớp đó, kể cả lần ghi danh trước (học viên rời lớp rồi
   quay lại có enrollment mới nhưng tiền đã đóng vẫn tính, giống nhãn `paymentStatus`). Hóa đơn `paid` tính đủ `amount`, còn lại tính
   `min(paid_amount, amount)`. Cùng công thức `invoiceReceived` mà trang Doanh thu đang dùng.
3. Khóa khi: lớp có học phí lớn hơn 0, `đã đóng × 2 <= học phí`, và giáo viên chưa mở tay. Lớp chưa đặt học phí thì không khóa.
4. Lần 1 = `floor(học phí / 2)`, lần 2 = phần còn lại. Nhờ vậy đóng xong lần 1 không bao giờ vượt 50%, kể cả học phí lẻ.
5. Buổi học bù (`makeupFromDate`) theo ngày của buổi gốc: bù cho buổi chặng 1 thì không khóa. Ngoại lệ: ngày bù đã được
   giáo trình gán một bài của chặng 2 (lớp một học viên, giáo trình trượt theo) thì vẫn khóa.
6. Khóa suy ra lúc đọc, không lưu trạng thái. Chỉ lưu việc giáo viên mở tay.

## Lựa chọn thiết kế

- Bài tập của buổi bị khóa = bài có `sessionDate` sau ngày giữa kỳ. Bài không gắn buổi và Self Study Plan không thuộc chặng nào nên không khóa.
- Bài **đã nộp** vẫn xem lại được. Bài đang làm dở: trang làm bài không mở được, nhưng lượt đã mở sẵn vẫn lưu và nộp được để không mất bài.
- Học viên mở trang chi tiết buổi bị khóa nhận 200 với `locked: true` và nội dung rỗng, không phải lỗi, để giải thích được lý do.
- «Tài liệu chung» của lớp và từ vựng không gắn buổi nên không khóa.

## Giới hạn đã biết

- Lớp dùng một link Zoom cho mọi buổi: học viên đã có link từ chặng 1 vẫn tự vào được, hệ thống chỉ ngừng đưa link.
- Hóa đơn cũ không gắn lớp (`enrollment_id` rỗng) không biết thuộc lớp nào nên không được tính; giáo viên mở tay.
- Tăng học phí có thể khóa lại học viên đã qua 50%. Đây là hệ quả của quy tắc, giáo viên mở tay được.
- Thông báo giao bài trong hộp thư vẫn hiện tiêu đề bài của buổi khóa; bấm vào thì báo đang khóa.
- Email và thông báo lúc giao bài cũng vậy: có tiêu đề bài, không có nội dung.
- Hệ thống không có học phí riêng từng học viên. Học viên được giảm còn từ 50% học phí lớp trở xuống thì giáo viên phải mở tay.
- Mọi hóa đơn gắn lớp đều tính là tiền đã đóng cho lớp, kể cả khoản không phải học phí; tiền chuyển dư trên một hóa đơn không tính.
- Mở tay gắn với lần ghi danh hiện tại: rời lớp rồi ghi danh lại thì phải mở lại.
- Hạn nộp không dời khi mở khóa.
- Đề thi mở trong lúc học viên bị khóa thì học viên không nhận thông báo, và mở khóa sau đó cũng không báo lại.
- Đề thuộc kho chung vẫn làm được ở mục tự luyện như trước; khóa chặng 2 chỉ áp dụng cho nội dung của buổi học.
- Trước khi lên production phải liệt kê ai sẽ bị khóa và ghi nhận các khoản đã thu ngoài hệ thống.

## Phản biện kế hoạch (kongming, 2027-01-02): CONDITIONAL, đã xử lý

Nhận: cộng tiền theo cặp lớp–học viên, buổi học bù, email nhắc hạn bài, bỏ lỗi 409 trùng đợt (không có đường xóa hóa đơn
lập nhầm) và thay bằng cảnh báo ở form, học phí ≤ 0 không khóa, kiểm khóa sau kiểm quyền vào lớp.
Không tái hiện: ngày ảo từ học viên đã rời lớp, vì gỡ học viên đã xóa các buổi chưa điểm danh.

## Non-goals

- Không chia nhiều hơn hai chặng, không đổi tỷ lệ 50%, không tự gửi nhắc đóng phí khi khóa.
- Không đổi hóa đơn cũ, không tự tạo hóa đơn lần 2.
- Không chạm production: đợt này chỉ ship beta.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Server: quy tắc khóa và các điểm chặn](./phase-01-server-lock.md) | Done |
| 2 | [Giáo viên: form hóa đơn và nút mở khóa](./phase-02-teacher-invoice-and-unlock.md) | Done |
| 3 | [Học viên: giao diện khóa và kiểm chứng](./phase-03-student-ui-and-verify.md) | Done |

## Success Criteria

- [x] AC1: Học phí 10.000.000, đã đóng 5.000.000 → buổi sau giữa kỳ `locked`; buổi giữa kỳ và trước đó không khóa.
- [x] AC2: Đóng 5.000.001 (kể cả bằng hóa đơn nhập tự do) → mở. Hóa đơn `mark-paid` tính đủ.
- [x] AC3: Khi khóa: zoom-join, recording, tài liệu buổi, file tài liệu, mở/bắt đầu bài và audio của bài chưa nộp đều trả 403 `MILESTONE_LOCKED`; lớp, lịch, tổng quan và chi tiết buổi không lộ link, recording, tài liệu, bài chưa nộp.
- [x] AC4: Email nhắc link Zoom và email nhắc hạn bài không gửi cho học viên đang bị khóa buổi đó; mở khóa trước giờ học thì lượt cron sau vẫn gửi.
- [x] AC5: Giáo viên của lớp (chủ trung tâm và giáo viên đứng lớp) mở được và bỏ mở được; giáo viên lớp khác và trung tâm khác bị từ chối.
- [x] AC6: Form «Tạo hóa đơn» có hai cách nhập; cách «Học phí lần 1/2» chọn học viên, khóa học, lần đóng và tự ra số tiền; cách nhập tự do giữ nguyên như cũ.
- [x] AC7: Lớp không có học phí hoặc giáo trình không có buổi giữa kỳ → không khóa gì.
- [x] AC8: UI đúng ở 1440×900, 768×1024, 375×812, dùng được bằng bàn phím; `pnpm exec biome check .`, `pnpm check-types` và test các package liên quan pass.

<!-- slug: lock-milestone-two-by-tuition -->

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-02T07:05:03.398Z (Stop)
Branch: vinh19410/feat-lock-midterm-milestones at e1375e28

Plan phases (from the plan checkboxes): 0 of 4 complete
- phase-01-server-lock.md: pending
- phase-02-teacher-invoice-and-unlock.md: pending
- phase-03-student-ui-and-verify.md: pending
- plan.md: in progress (7/8)

Open steps in plan.md:
- open: AC8: UI đúng ở 1440×900, 768×1024, 375×812, dùng được bằng bàn phím; pnpm exec biome check . , pnpm check-types và test các package liên quan pass.

Uncommitted files: 97
- AGENTS.md
- CHANGELOG.md
- apps/e2e/specs/class-roster-tuition-debt.spec.ts
- apps/e2e/specs/create-invoice.spec.ts
- apps/e2e/specs/debt-ledger-filters.spec.ts
- apps/e2e/specs/debt-record-payment.spec.ts
- apps/e2e/specs/debt-timeline-and-reminders.spec.ts
- apps/e2e/specs/helpers.ts
- apps/e2e/specs/manual-student-and-trial-grading.spec.ts
- apps/e2e/specs/notifications-ac-001.spec.ts
- apps/e2e/specs/offline-writes.spec.ts
- apps/e2e/specs/remove-student-from-class.spec.ts
<!-- agentkit:progress:end -->
