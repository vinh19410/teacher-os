# Bài của buổi thi chỉ hiện khi tới giờ (#1418)

**Ngày:** 2027-01-01

## Đã làm
- Bài giao cho buổi thi chưa bắt đầu mang một mốc khóa cố định trong `available_at`. Giờ mở suy ra từ lịch hiện tại mỗi lần cần, nên không đường dời lịch nào phải sửa theo.
- Bài tự mở khi học viên đọc trang hoặc ở lượt cron 10 phút. Giáo viên mở sớm cho cả lớp.

## Điều học được
- Web và MCP đánh số buổi theo cả `lesson` lẫn `class_session`, còn cổng học viên chỉ đếm `lesson`. Một buổi thêm tay khi lớp chưa có học viên làm hai bên lệch một buổi, đủ để không nhận ra buổi thi. Ba bên giờ đếm giống nhau.
- Dòng `lesson` của học viên đã rời lớp không được cập nhật khi đổi giờ hay hủy buổi. Chỗ nào suy giờ từ `lesson` phải lọc theo ghi danh đang học.
- Giáo viên có hai kiểu giao diện. Thêm mục nhắc ở trang Hôm nay thôi thì giao diện đầy đủ không thấy, và `/assignments?view=assigned` chỉ có tác dụng ở giao diện gọn. Spec E2E chạy bằng giao diện đầy đủ đã bắt được cả hai.
- Hai luật (dời buổi vì vắng, quá 24 giờ) ban đầu không có test nào bắt khi cố ý làm hỏng, dù bộ test đang xanh.
