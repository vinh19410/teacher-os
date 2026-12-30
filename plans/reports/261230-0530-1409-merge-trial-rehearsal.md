# Diễn tập gộp thử giáo viên rồi hoàn tác dưới bảo trì (staging, 2026-12-30)

**Kết quả: đạt.** Sau khi hoàn tác không mất dòng nào, không có khác biệt nào chưa giải thích, giáo viên không còn bị khóa. Mọi tài khoản và dữ liệu trong buổi này là dữ liệu mẫu.

## Trình tự và thời gian (giờ UTC)

| Lúc | Bước | Kết quả | Thời gian |
| --- | --- | --- | --- |
| 05:04 | Bật bảo trì, kiểm tra quyền vào | người thử đọc được, ghi và MCP bị 503, người khác bị chặn | 1,2 giây |
| 05:07 | Đặt trung tâm nhận học viên mới, xem trước | không còn điều kiện chặn | 0,8 giây |
| 05:09 | Chụp `before` | xong | 107 giây |
| 05:09 | Xem trước lại, `apply` | 7.105 dòng sổ ghi | 1,0 giây |
| 05:14 | `finish` | `merged` | 1,6 giây |
| 05:16 | Chụp `merged` | xong | 105 giây |
| 05:17 | `undo-check`, `undo` | `clean` | 1,1 và 2,3 giây |
| 05:23 | `finish` | `undone`, không khóa | 2,8 giây |
| 05:24 | Chụp `undone` | xong | 98 giây |
| 05:25 | So ba mốc | PASS cả hai phép so | 65 giây |

Từ lúc gộp tới lúc trả về xong là 14 phút, trong đó khoảng 11 phút là hai lần chờ bắt buộc.

## So dữ liệu

| Phép so | Mất | Chưa giải thích | Dự kiến |
| --- | --- | --- | --- |
| Trước khi gộp và sau khi trả về | 0 | 0 | 10.410 dòng mới, 4 ô đổi |
| Trước khi gộp và sau khi gộp | 0 | 0 | 8.884 dòng mới, 7.325 ô đổi |

Không dùng luật bỏ qua nào. Các dòng mới còn lại sau khi trả về nằm trong những bảng mà công cụ so coi là dự kiến, chủ yếu là sổ ghi của lần gộp.

## Màn hình

- Giáo viên: trang lớp và học viên giống hệt trước khi gộp; bảng điều khiển chỉ khác dòng đếm ngược giờ dạy. Trong lúc gộp, mọi trang đã mở đều không có lỗi HTTP.
- Học viên thử: lớp, lịch, học phí như trước sau khi trả về.
- Vòng hai và ba (cùng giáo viên, không chụp dữ liệu): học viên đã làm bước thiết lập mục tiêu ở cả hai nơi. Sau khi gộp, trang chủ, lớp, lịch, bài tập, học phí và từ vựng mở được, có thêm lớp và hóa đơn của hồ sơ ở trung tâm. Hai vòng này cũng gộp và hoàn tác xong, `undo-check` là `clean`.

## Phát hiện

1. Học viên có hồ sơ ở cả hai nơi phải làm lại bước thiết lập mục tiêu sau khi gộp. Hồ sơ của trung tâm được giữ, còn câu trả lời ở hồ sơ kia không được chép sang. Hoàn tác thì trở lại như cũ. Ghi thành #1411.
2. Học viên thử phải làm xong bước thiết lập mục tiêu trước buổi thử; đã thêm vào runbook.
3. Trung tâm chưa ai mở phải được xem trước một lần rồi mới chụp `before`. Trung tâm mẫu đã có dữ liệu khởi tạo nên staging không cho thấy điều này; có test riêng.
4. Mở nhiều tab học viên cùng lúc thì trang nhảy qua lại trang đăng nhập, có cả khi không gộp. Ở vòng hai, một tab trong sáu tab mở cùng lúc đứng ở vòng xoay tải quá 25 giây; mở riêng ở vòng ba thì lên bình thường. Ghi thành #1412.

## Chưa kiểm

- Lần đứng quá 25 giây không tái hiện được; chỉ tái hiện được việc nhảy trang.
- Bookmark và export D1 không chạy trên staging.
- Workflow chụp của production chưa chạy lần nào vì file chưa có trên `main`; nó dùng chung script với bản staging.
