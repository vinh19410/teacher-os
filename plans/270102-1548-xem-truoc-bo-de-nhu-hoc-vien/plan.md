---
title: "Xem trước bộ đề bằng đúng màn làm bài của học viên"
description: ""
status: in-progress
priority: P1
effort: ""
tags: []
created: 2027-01-02
---

# Xem trước bộ đề bằng đúng màn làm bài của học viên

## Kết quả cần đạt
Bấm «Xem trước» ở trang soạn bộ đề thì mở đúng giao diện xem trước đã làm cho bài tập ở #1419 (`StudentTakePreview`), thay cho tờ giấy thi vẽ riêng (`TestPreviewPaper`).

## Quyết định
1. Bộ đề giao cho lớp là mỗi phần một bài riêng (#1425), nên bản xem trước hiện từng phần trong một màn làm bài. Dải nút chuyển phần nằm trên thanh mỏng của giáo viên, không nằm trong màn học viên.
2. Số câu tính từ 1 ở mỗi phần, đúng như học viên thấy. Dải số liên tục 1–40 vẫn có ở trang soạn.
3. Nút thoát trong màn học viên ghi «Về bộ đề», đúng nhãn học viên thấy; bấm vào là đóng bản xem trước.
4. Chuyển qua lại giữa các phần giữ bài làm thử trong bộ nhớ, nhớ theo mã phần và bỏ khi nội dung đề đổi. Đóng bản xem trước thì mất; đường thoát của học viên hỏi lại nếu phần nào còn bài chưa nộp.
5. Phần chưa có đề, hoặc đề đã bị xóa khỏi ngân hàng, hiện nút mờ ghi «chưa có đề». Chưa có phần nào thì báo bằng thông báo nổi và không mở.
6. Bản xem trước mở ngay trong trang soạn, không đổi trang. Bỏ route `/assignments/tests/preview` và handoff `sessionStorage`, vì rời trang ở chế độ sửa là mất nội dung chưa lưu.
7. Phần đang mở trong khung soạn hiện nội dung đang soạn, kể cả chưa lưu, và là phần mở đầu tiên.

## Ngoài phạm vi
Overlay xem trước ở trang quản trị, khu tự luyện, màn học viên, API, migration, nút xem trước ở danh sách bộ đề.

## Tiêu chí nghiệm thu
- [x] AC1: «Xem trước» bộ đề mở `StudentTakePreview` phủ toàn màn hình với phần đang soạn, hoặc phần đầu tiên có đề.
- [x] AC2: Chuyển được tới mọi phần có đề; bài làm thử ở từng phần còn nguyên khi quay lại.
- [x] AC3: Mỗi phần giống màn học viên thấy khi được giao bộ đề, gồm ảnh, file nghe, ngân hàng lựa chọn, phần Writing kèm theo và nhãn «Về bộ đề».
- [x] AC4: Không lộ đáp án trước khi nộp thử; không có request ghi dữ liệu.
- [x] AC5: Phần soạn dở chưa lưu vẫn xem trước được; đóng bản xem trước thì trang soạn còn nguyên nội dung chưa lưu, cả khi tạo lẫn khi sửa.
- [x] AC6: Dùng được ở 1440×900, 768×1024, 375×812, sáng và tối, không tràn ngang, kể cả bộ 10 phần; ở điện thoại thanh giáo viên không quá 2 hàng.
- [x] AC7: Phần có đề đã bị xóa hiện là chưa có đề, không lặng lẽ biến mất.

## Các pha
| Pha | Tên | Trạng thái |
|---|---|---|
| 1 | [Dùng chung màn xem trước](./phase-01-start.md) | completed |
| 2 | [Kiểm chứng và phát hành](./phase-02-verify-and-release.md) | pending |

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-02T17:08:11.884Z (Stop)
Branch: vinh19410/fix-exam-set-preview at 1001038b

Plan phases (from the plan checkboxes): 2 of 3 complete
- phase-01-start.md: completed
- phase-02-verify-and-release.md: in-progress
- plan.md: done (7/7)
<!-- agentkit:progress:end -->

## Phản biện đã xử lý
`kongming`: CONDITIONAL, 7 thay đổi. Nhận cả 7 (quyết định 3 đến 7, test đổi file nghe theo phần, danh sách tài liệu cần sửa). Khác đề xuất ở một chỗ: cỡ điện thoại dùng một hàng nút cuộn ngang thay cho nút Trước/Sau, vẫn đạt mức 2 hàng.

Lưu ý: staging bật khu tự luyện, ở đó bộ đề hiện dạng gộp một màn nên khác bản xem trước. Production tắt khu này.
