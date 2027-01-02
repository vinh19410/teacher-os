# Danh sách câu Shadowing hiện đủ câu và bản dịch (#1436)

**Ngày:** 2027-01-02

## Đã làm
- Danh sách hiện trọn câu kèm bản dịch. Một nút «Bản dịch» cho cả bài, nhớ trên trình duyệt, thay nút của từng câu.
- Danh sách tự cuộn tới câu đang luyện mà không kéo trang.

## Điều học được
- «Câu nằm trong khung danh sách» không có nghĩa là học viên thấy nó. Video nằm trên danh sách nên phần dưới của khung thường ở ngoài màn hình. Phải đo theo phần còn lộ.
- Hai câu cuối là chỗ hỏng khó đoán nhất: danh sách đã cuộn hết cỡ nên chúng kẹt dưới mép màn hình. Chỉ lộ ra khi test đi hết 40 câu.
- Đo hai cỡ màn hình rồi kết luận «video không bao giờ che danh sách» là sai: cửa sổ nửa màn hình laptop (720×800) bị che. Khi bỏ một đoạn xử lý vì «không xảy ra», cần tính ra điều kiện để nó xảy ra, không chỉ thử vài điểm.
- jsdom không dàn trang và cho cuộn quá cuối nội dung. Khung giả trong test phải chặn cuộn như trình duyệt, nếu không lỗi câu cuối không thể đỏ.

## Còn lại
- Chưa thử trên iPhone thật. Việc giữ nút đứng yên khi bấm chỉ mới giả lập trong Chromium.
