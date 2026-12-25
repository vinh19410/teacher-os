# Release v0.0.71: trang lớp dạng danh sách và chi tiết, PDF cuộn liên tục

- Phạm vi: #1340 (PDF cuộn liên tục), #1342 (viền focus ô ⌘K), #1346 (buổi học và bài giao dạng danh sách
  và chi tiết), #1345 (test DB nhanh hơn), #1344 (tài liệu). Không có migration hay biến môi trường mới.
- Lỗi bắt được khi review release: khung chi tiết tính lại buổi mặc định sau mỗi lần dữ liệu đổi. Điểm danh
  xong một buổi đã qua thì khung nhảy sang buổi chưa điểm danh khác, bấm thêm lần nữa là ghi nhầm buổi.
  Đã sửa bằng cách giữ buổi đang hiển thị, kèm test tái hiện.
- Bài học: khi lựa chọn mặc định phụ thuộc dữ liệu mà chính thao tác ghi làm thay đổi, phải có test cho trạng
  thái màn hình sau khi ghi, không chỉ kiểm request đã gửi.
- `schedule-month.test.ts` có trần 50 ms: đo 53–62 ms khi máy tải cao, 9–13 ms khi chạy riêng.
