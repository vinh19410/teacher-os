# Diễn tập quay lại: trung tâm và lời mời nhân sự

Ngày 26/12/2026, trên staging với D1 thật, bằng tài khoản thử nội bộ.

**Kết quả: đạt.** Lùi về code trước bản này được, miễn là ngưng các thành viên có vai trò mới trước và giữ thư mục migration mới nhất. Khôi phục xong, họ vào lại được với đúng vai trò.

| Bước | Bằng chứng | Kết quả |
|---|---|---|
| Deploy bản mới (`2161ab2e`), áp `0144` | run 51994267525 | Đạt, `/readyz` 200 |
| Tạo trung tâm, mời chủ trung tâm và giáo viên đứng lớp | API thật | 201; giáo viên và học viên thường bị từ chối 403 |
| Hai người nhận lời mời bằng trình duyệt | trang `/staff-invitation` | Đúng vai trò, thấy tên trung tâm; mã không nằm trong URL hay referrer |
| Mật khẩu cũ và link cũ sau khi nhận | đăng nhập lại, tra cứu lại | 401 và 410 |
| Ngưng cả hai | chủ cuối cùng phải xác nhận lần hai (409 rồi 200) | Đạt |
| Trình duyệt đang mở sẵn ngay sau khi ngưng | gọi lại API | Giáo viên đứng lớp bị chặn ngay; chủ trung tâm còn vào được, tối đa 300 giây như đã ghi trong runbook |
| Lùi về code `134c7f06` với thư mục migration mới | run 51997251433 | Đạt, `/readyz` 200 |
| Hai người bị ngưng trên bản cũ | đăng nhập, gọi API | 403 |
| Giáo viên thường trên bản cũ | 7 trang, hai cỡ màn hình | Không lỗi trang hay API |
| Đưa lại bản mới (`7e783469`) | run 51998018517 | Đạt, hai người vẫn bị chặn 403 |
| Khôi phục cả hai | API thật | 200, vào lại được đúng vai trò |

**Lần thử nhận lời mời đầu tiên hỏng** do công cụ thử tạo mã sai dạng; hệ thống từ chối đúng. Đã sửa trong #1375.

**Chưa thử:** gửi email tới hộp thư thật và đăng nhập Google thật.
