# Diễn tập quay lại: trung tâm, cổng chủ trung tâm và công cụ gộp giáo viên

Ngày 28/12/2026, trên staging với D1 thật, bằng tài khoản thử nội bộ.

**Kết quả: đạt.** Từ bản gồm cả ba phần, lùi thẳng về mã đang chạy trên production (`75aa85dd`) được, theo đúng thứ tự: hoàn tác mọi lần gộp, ngưng người có vai trò mới, chờ hơn 300 giây, rồi deploy mã cũ kèm thư mục migration mới nhất. Bước deploy lại bản mới hỏng ở lượt đầu, xem bên dưới.

| Bước | Bằng chứng | Kết quả |
|---|---|---|
| Deploy mã cũ khi còn lần gộp chưa hoàn tác | run 52226693499 | Workflow dừng trước bước deploy |
| Hoàn tác cả ba lần gộp, so dữ liệu | [biên bản gộp](261228-0630-merge-rehearsal.md) | Dữ liệu cũ khớp hết |
| Tắt cổng của một trung tâm, không deploy | API thật và trình duyệt | API quản lý trả 403, chủ trung tâm về `/teacher` |
| Ngưng 2 chủ trung tâm và 1 giáo viên đứng lớp ở hai trung tâm | API thật | Không còn ai đang hoạt động ở trung tâm nào |
| Chờ 330 giây, lùi về mã production kèm migration `0144`, `0145` | run 52235131187 | Đạt, `/readyz` 200 |
| Người bị ngưng trên bản cũ | đăng nhập, gọi API | 403 |
| Giáo viên thường trên bản cũ | máy tính và điện thoại | Không lỗi trang hay API |
| Ba giáo viên đã hoàn tác trên bản cũ | API và trang lớp học | Số lớp, học viên, hóa đơn và đề y như trước khi lùi |
| Đưa lại bản mới (`6d2173b5`) | run 52236349980, lượt 2 | Đạt; người bị ngưng vẫn 403 |
| Khôi phục cả ba người | API thật | 200, đúng vai trò |
| Giáo viên thường và ba giáo viên đã hoàn tác trên bản mới | như trên | Không lỗi, số liệu không đổi |

## Lượt deploy hỏng

Lượt đầu của run 52236349980 dừng ở bước kiểm tra vì một test tiêu điểm bàn phím của trang nhận lời mời. Staging vẫn chạy bình thường bằng bản cũ cho tới khi chạy lại phần hỏng. Test chỉ ra một lỗi nhỏ có thật, đã sửa trong #1386.

**Rút ra:** deploy để quay lại cũng phải qua toàn bộ kiểm tra. Nếu dừng vì một test chập chờn, dùng `gh run rerun <id> --failed` thay vì chạy lại từ đầu.

**Chưa thử:** gửi email tới hộp thư thật và đăng nhập Google thật.
