# Thay thế bài tập đang được dùng khi xóa bản nháp (#1358)

- Attempt chỉ chụp câu hỏi, còn bài đọc và audio đọc từ đề đang gắn. Vì vậy lượt giao đã có bài nộp phải giữ đề cũ,
  và bản nháp cũng được giữ theo.
- D1 không có transaction tương tác: mọi câu lệnh nằm trong một `db.batch` và tự kiểm lại điều kiện. Test phải chen
  thao tác của học viên vào ngay trước batch, vì bước kiểm trước đó che mất các điều kiện trong SQL.
- Bài học: đổi đề khi học viên đang làm cần xử lý cả ở ứng dụng học viên. Lưu tự động gặp 404 trước đây chỉ hiện
  lỗi lưu, học viên gõ tiếp mà không biết bản làm đã bị xóa.
