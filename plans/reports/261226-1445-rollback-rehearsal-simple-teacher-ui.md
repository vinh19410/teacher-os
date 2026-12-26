# Diễn tập quay lại: giao diện gọn cho giáo viên

Ngày 26/12/2026, trên staging, bằng tài khoản thử nội bộ.

**Kết quả: đạt.** Khi công tắc giao diện gọn đang bật, bản trước vẫn chạy bình thường với giao diện cũ.

| Bước | Bằng chứng | Kết quả |
|---|---|---|
| Deploy bản có giao diện gọn (`885826a1`) | run 51959800278 | Thành công, `/readyz` 200 |
| Bật và tắt giao diện gọn cho một giáo viên thử, mở 7 trang ở cỡ máy tính và điện thoại | script đăng nhập thật | Đúng giao diện, không có lỗi trang hay API |
| Bật giao diện gọn rồi deploy bản trước (cây file của `cdf99c1f`) | run 51961454454 | Thành công, `/readyz` 200 |
| Mở lại 7 trang bằng tài khoản đang bật công tắc | script đăng nhập thật | Giao diện cũ, không có lỗi trang hay API |
| Đưa staging về `885826a1` | run 51962742258 | Thành công, `/readyz` 200 |

Bản này không có migration nên không cần giữ thư mục migration mới khi lùi.

**Chưa diễn tập:** người dùng đang mở sẵn trang của bản mới đúng lúc lùi code.
