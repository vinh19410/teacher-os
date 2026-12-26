---
phase: 8
title: "Gộp từng giáo viên"
status: pending
priority: P1
effort: "Theo số giáo viên"
dependencies: [7]
---

# Phase 8: Gộp từng giáo viên

## Goal
Mọi giáo viên hiện tại thuộc một trung tâm, giữ toàn bộ lịch sử, mỗi lần chỉ ảnh hưởng một người.

## Điều kiện bắt đầu
- [ ] Người dùng đã chọn email chủ trung tâm, khác email super admin và khác email của giáo viên đang có dữ liệu.
- [ ] Từng giáo viên đã được báo và đồng ý: chủ trung tâm sẽ thấy học viên, số điện thoại và công nợ của họ; học phí về tài khoản trung tâm; họ không còn thấy doanh thu, không tự lập lớp; kết nối MCP tạm tắt.
- [ ] `audit` production đã chạy; người dùng đã xem số giáo viên, học viên trùng, hóa đơn còn nợ.
- [ ] Trung tâm đích đã liên kết ngân hàng, là nơi nhận mặc định, và đăng ký thử từ website vào đúng nơi.
- [ ] Chủ trung tâm đã sao chép các biểu mẫu khảo sát còn dùng về trung tâm đích.
- [ ] Diễn tập ở phase 7 đạt, gồm cả ca hoàn tác sau khi đã dùng tiếp.

## Steps cho mỗi giáo viên
Bắt đầu từ người ít dữ liệu nhất. Giáo viên đang nhận đăng ký website chuyển sau cùng.

1. `audit` và `dry-run`; chủ trung tâm duyệt từng cặp học viên trùng.
2. **Người dùng sao lưu D1** và xác nhận.
3. Chọn giờ không có ca dạy và ít học viên làm bài. Khóa ghi, `apply`, chờ hơn 300 giây, quét lại, `verify`, mở khóa.
4. Giáo viên đăng nhập và kiểm tra: đúng 5 mục, đủ lớp, vào được buổi dạy, chấm được bài.
5. Theo dõi qua ít nhất một buổi dạy thật và một lần thu học phí, rồi mới sang người tiếp theo.

## Verification
- Số lớp, buổi, điểm danh, bài nộp, hóa đơn và tổng tiền khớp trước và sau.
- Giáo viên vừa gộp gọi lớp của người khác bị từ chối.
- Không có đăng ký mới, học viên mới hay lớp mới rơi vào trung tâm cũ.

## Quay lại
`rollback` đúng lô của giáo viên đó.
- **Không** đổi vai trò về `teacher` trong trung tâm chung: người đó sẽ thấy cả trung tâm và mọi học phí.
- **Không** dùng D1 Time Travel cho việc này: nó xóa thao tác của tất cả mọi người sau mốc khôi phục.
- **Không** deploy bản cũ hơn R5 khi còn lô chưa hoàn tác.

## Điểm khó quay lại
Lớp đổi sang giáo viên khác nguồn; học viên học lớp của hai nguồn; hồ sơ trùng có hoạt động mới; tiền đã vào tài khoản trung tâm (hai bên phải tự quyết toán). Kiểm trạng thái hoàn tác trước khi làm các việc này.

## Điều kiện dừng
Số liệu lệch dù một bản ghi; giáo viên không đồng ý; `audit` cho thấy nhiều học viên học với nhiều giáo viên (khi đó cần gộp theo cụm và lập lại kế hoạch).
