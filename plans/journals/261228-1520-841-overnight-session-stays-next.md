# Buổi học khuya biến mất lúc 00:00 (#841)

**Ngày:** 2026-12-28. **Plan:** `plans/261228-1503-841-overnight-session-stays-next/`.

## Chuyện gì xảy ra
Ca 23:30–00:30 mất khỏi "Buổi tới" và mất nút Vào lớp (Zoom) đúng lúc 00:00. Quy tắc "ngày nhỏ hơn hôm nay nghĩa là đã qua" được viết ở bốn nơi: server và ba chỗ trong ứng dụng học viên.

## Vì sao không chỉ sửa một dòng như issue đề xuất
- Giữ `end == null` cho buổi hôm qua làm một dòng cũ sai giờ che buổi thật của hôm nay. Buổi hôm qua phải có giờ kết thúc xác định được.
- Chỉ sửa server làm nhánh dự phòng của thẻ "Lịch hôm nay" bỏ buổi vừa nhận, và buổi tối nay cũng không còn được gửi xuống.
- Dashboard chỉ tải lại lúc đổi ngày. Server trả buổi khuya lúc 00:00 thì thẻ lớp kẹt ở buổi đó cả ngày. Lượt phản biện plan tìm ra điểm này, tôi đã bỏ sót.

## Bài học
Khi mở rộng điều kiện để một mục **xuất hiện** lâu hơn, phải kiểm tra luôn nó **rời đi** thế nào trên màn đang mở sẵn.
