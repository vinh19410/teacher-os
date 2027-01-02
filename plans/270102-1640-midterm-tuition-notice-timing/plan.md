---
title: "Chỉ nhắc học phí lần 2 khi sắp tới buổi giữa kỳ"
description: "Ở «Hành trình học», cảnh báo «Hoàn thành học phí lần 2 để mở khóa» chỉ hiện sau khi buổi ngay trước buổi giữa kỳ kết thúc."
status: completed
issue: 1487
priority: P2
effort: "2h"
branch: vinh19410/midterm-warning-timing
tags: [bugfix, ui, student, tuition]
created: 2027-01-02
---

# Chỉ nhắc học phí lần 2 khi sắp tới buổi giữa kỳ

## Outcome

Học viên chưa đóng quá nửa học phí không còn thấy cảnh báo học phí lần 2 từ buổi đầu khóa. Cảnh báo hiện khi buổi ngay
trước buổi giữa kỳ kết thúc, và ở lại cho tới khi chặng 2 được mở.

## Yêu cầu gốc (người dùng, 2027-01-02)

> phần hiển thị warning này chỉ hiển thì vào buổi trước giữa kỳ 1 buổi ví dụ buổi giữa kỳ là buổi 13 thì khi học xong
> buổi 12 thì section warning này sẽ hiển thị

## Nguyên nhân

`apps/student/src/components/class/class-lesson-list.tsx` hiện cảnh báo khi có bất kỳ buổi nào `locked`. Server khóa chặng 2
ngay từ đầu khóa, nên cảnh báo có mặt từ buổi 1.

## Quy tắc

1. Mốc = ngày sớm nhất trong các buổi `lessonKind === "midterm"` và các buổi `locked`. Server chỉ khóa các ngày sau buổi giữa
   kỳ đầu tiên, nên gộp hai loại vẫn ra đúng buổi đó khi danh sách của học viên có nó, và lùi về buổi khóa đầu tiên khi không có.
2. Buổi ngay trước = buổi có ngày, trước mốc, gần mốc nhất, không tính buổi hủy, nghỉ lễ và buổi vắng đã có lịch bù (`excused_shift`).
3. «Học xong» = đã qua giờ kết thúc theo lịch (`vietnamSessionEndMs`), không phụ thuộc giáo viên đã điểm danh hay chưa.
   Giờ sai định dạng thì coi như đã xong, để không giấu mất lời giải thích. Lớp tạm dừng mà chưa buổi nào từ buổi đó trở đi được
   ghi nhận thì coi là chưa học.
4. Không có buổi nào trước mốc thì hiện ngay.
5. Không còn buổi nào khóa thì không hiện.

## Không đổi

- Quy tắc khóa và mọi API ở server; ổ khóa «Đang khóa» ở từng buổi.
- Cảnh báo ở trang chi tiết buổi, màn làm bài và bộ đề đang khóa: chỉ thấy khi học viên tự mở nội dung bị khóa, và cần nó để biết lý do.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Thời điểm hiện cảnh báo](./phase-01-notice-timing.md) | Done |

## Success Criteria

- [ ] AC1: Buổi ngay trước giữa kỳ chưa kết thúc → không có cảnh báo; ổ khóa từng buổi vẫn hiện.
- [ ] AC2: Buổi đó vừa kết thúc → có cảnh báo, kể cả khi chưa điểm danh.
- [ ] AC3: Giữa kỳ đã qua mà vẫn khóa → vẫn có cảnh báo; mở chặng 2 → mất.
- [ ] AC4: Buổi ngay trước bị hủy hoặc nghỉ lễ → tính theo buổi học thật liền trước.
- [ ] AC5: Lớp tạm dừng khi chưa học buổi đó → không hiện; vắng có buổi bù hoặc có hai buổi giữa kỳ → vẫn hiện đúng lúc; buổi kế tiếp đang khóa → luôn có cảnh báo.
- [ ] AC6: Lint, kiểu, test của `apps/student` và spec `milestone-two-lock` đạt.

## Phản biện kế hoạch (kongming, 2027-01-02): CONDITIONAL, đã xử lý

Nhận cả ba điểm, đã sửa quy tắc 1–3: lớp tạm dừng, buổi vắng có lịch bù, giáo trình có hai buổi giữa kỳ. Spec E2E dùng lịch
+1/+8/+15 ngày rồi dời buổi đầu về hôm qua để không phụ thuộc giờ chạy. Giữ cách tính ở client, không thêm trường API.
