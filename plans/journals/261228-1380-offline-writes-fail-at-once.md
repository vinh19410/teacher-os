# Nút ghi lúc mất mạng báo lỗi ngay (#1380)

**Ngày:** 2026-12-28.

## Chuyện gì đã xảy ra

TanStack Query giữ lại mọi `useMutation` bấm lúc mất mạng rồi tự gửi khi có mạng. Hai client của web và admin chỉ đặt `networkMode` cho phần đọc, nên phần ghi vẫn theo mặc định này. Trên trình duyệt thật, xóa mẫu tin nhắn và gửi báo cáo tuần không báo gì khi mất mạng. Thu tiền và điểm danh thì báo lỗi ngay từ trước, vì chúng ghi qua luồng riêng.

## Quyết định

- Đặt `networkMode: "always"` làm mặc định cho phần ghi ở cả hai client và bỏ hai chỗ đặt riêng. Nút mới tự có hành vi đúng.
- Lỗi mạng ở admin là `NetworkError`, không phải `HttpError`. Khu Trung tâm coi `HttpError` là câu trả lời thật của máy chủ; nếu trộn hai loại, một lượt mời chưa rõ kết quả sẽ bị báo là thất bại.
- Đổi mặc định làm lộ những nút trước đây chưa bao giờ chạy tới nhánh lỗi: có nút im lặng, có nút hiện `Failed to fetch`, có nút bảo kiểm tra lại JSON. Các câu này được sửa cùng lúc.

## Bài học

- Lượt đỏ đầu tiên của ca gửi báo cáo tuần là đỏ giả: nút bị khóa vì chưa có học viên. Phải chạy lại trên mã cũ sau khi sửa phần dựng dữ liệu mới có bằng chứng thật.
- Test chờ `mutation.execute()` sẽ treo trên mã cũ, vì lượt ghi bị giữ không bao giờ xong. Test phải chờ trạng thái, không chờ promise.

## Còn lại

- `apps/student` có cùng mặc định. Nộp bài lúc mất mạng sẽ treo rồi tự gửi; giữ hay đổi là quyết định sản phẩm.
- "Báo lỗi ngay" chỉ đúng khi trình duyệt biết mình mất mạng. Wi-Fi có sóng nhưng không ra internet thì vẫn phải chờ yêu cầu hết giờ.
- Spec `offline-writes` chưa chạy trên CI khi merge vào `develop`; lần đầu là ở PR release vào `main`.
