# Tốc độ, tự động dừng và phím tắt ở bài Shadowing (#1437)

**Ngày:** 2027-01-02

## Đã làm
- Tám mức tốc độ từ 0.25× đến 2× cho video, MP3 và giọng máy. Công tắc «Tự động dừng», tắt thì bài chạy liền sang câu sau.
- Bảng «Phím tắt» cho đổi phím, thêm phím phát lại từ đầu và phím nghe lại bản ghi. Mọi lựa chọn nhớ trên trình duyệt.

## Điều học được
- Khi bài tự sang câu, giả định «nút đang giữ focus là câu đang luyện» không còn đúng. Bấm chuột vào câu 3, bài chạy tới câu 7, bấm `Space` thì trình duyệt bấm lại nút câu 3. Review đọc mã tìm ra lỗi này. Spec E2E đã vô tình né nó bằng cách mở rồi đóng bảng phím trước khi bấm phím.
- Nối hai câu phải so hai mốc với nhau, không so với vị trí đang phát: ở 2×, giờ hẹn trễ trông y như hai câu chồng nhau và tua lại thì nghe lặp.
- Khi chuyển câu lúc video đang chạy, phải đặt câu mới trước rồi mới gửi lệnh dừng. Làm ngược thì trạng thái lóe qua «tạm dừng».
- Code chạy trong callback của trình phát phải đọc câu đang luyện từ ref. State chỉ đúng sau khi trang vẽ lại, còn phím có thể tới trước.

## Còn lại
- Cần người nghe giọng máy ở 0.25×, 0.5× và 1× trên staging (Chrome máy tính, Safari iOS). Test chỉ chứng minh tốc độ gửi đi, còn từng giọng có thể tự giới hạn.
