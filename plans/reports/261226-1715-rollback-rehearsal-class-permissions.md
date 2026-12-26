# Diễn tập quay lại: quyền theo lớp

Ngày 26/12/2026, trên staging, bằng tài khoản thử nội bộ.

**Kết quả: đạt.** Code trước bản này chạy bình thường trên cơ sở dữ liệu đã có migration `0143`, với điều kiện giữ thư mục migration mới nhất.

| Bước | Bằng chứng | Kết quả |
|---|---|---|
| Deploy bản có quyền theo lớp (`75aed3e7`), áp `0143` | run 51979320596 | Thành công, `/readyz` 200 |
| Mở 7 trang bằng tài khoản giáo viên, cả hai giao diện, cỡ máy tính và điện thoại | script đăng nhập thật | Không có lỗi trang hay API |
| Deploy code của `885826a1` cùng thư mục migration của `75aed3e7` | run 51980179633 | Thành công, `/readyz` 200 |
| Mở lại 7 trang | script đăng nhập thật | Không có lỗi trang hay API |

**Chưa diễn tập:** lùi code khi đã có người mang vai trò `class_teacher`. Bản cũ coi vai trò này gần như giáo viên thường, nên phải ngưng thành viên trước khi lùi. Phần này được diễn tập cùng công cụ ngưng và khôi phục thành viên.
