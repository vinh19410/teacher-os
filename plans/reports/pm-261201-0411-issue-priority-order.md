# Thứ tự xử lý issue đang mở (01/12/2026)

Rà 27 issue, đã đóng 6, còn 21. Nguồn: `gh issue list`, `origin/main` (`a99b7876`, v0.0.34, deploy prod 01/12 thành công), `origin/develop` (`aa76ed14`). Không có PR mở, không issue nào khai báo quan hệ phụ thuộc. `develop` hơn `main` hai fix (#1110, #1011), không có migration mới. Việc kiểm tra "còn lỗi hay không" là đọc source, chưa chạy test hay tái hiện trên trình duyệt.

## Đã đóng ngày 01/12

- Đã làm xong: #1102, #764, #772.
- Nhóm review D5, chủ repo xác nhận xong hoặc lỗi thời: #946, #949, #950. Tiêu chí của #946 và #949 chưa được kiểm chứng.

## Đợt 0: làm ngay

| # | Issue | Việc cần làm |
|---|---|---|
| 1 | #1084 | Fix đã ở prod. Backup D1, chạy query đọc-only trên production (TD-21). Không có prompt cũ thì đóng. |
| 2 | #1110, #1011 | Smoke check gửi mail Resend thật trên staging cho #1110, rồi promote `develop` sang `main`. PR release là lượt E2E đầy đủ đầu tiên. |

## Đợt 1: lỗi người dùng hoặc vận hành gặp phải

| # | Issue | Ghi chú |
|---|---|---|
| 3 | #844 (H3) + #948 | Tạo Zoom hàng loạt không lọc buổi đã qua (`bulkCreateMeetingsForClass`), nên tốn quota. Sửa cùng lúc với việc làm rõ hai nút. #948 còn câu hỏi mở về lựa chọn điểm danh vắng thứ ba. |
| 4 | #905 + #897 | Cùng vùng notification: bản ghi kẹt `queued` không gửi lại được; log lỗi resend còn ghi object thô. |
| 5 | #841 | `loadNextSession` vẫn lọc `date >= hôm nay`, mất buổi học vắt qua nửa đêm. Sửa nhỏ. |
| 6 | #782 | Tab placement test khó đọc ở dark mode. Class chưa đổi; cần tái hiện. |
| 7 | #984 | Mở bài tập không có trạng thái tải. Router đã có `defaultPendingComponent` từ trước khi báo lỗi, nên phải tái hiện để tìm nguyên nhân. |
| 8 | #848 | Bảng đề admin tràn ngang ở màn hẹp. Sửa một class. |

## Đợt 2: dọn nợ, gom thành ít PR

| # | Issue | Ghi chú |
|---|---|---|
| 9 | #861 + #783 | Hai test timeout 5000 ms. Đưa lên trước nếu PR release bị đỏ vì chúng. |
| 10 | #864 | Giới hạn kích thước body cho route cần đăng nhập giáo viên. |
| 11 | #902, #771 | Banner preview admin; `fontFamily` SVG. |
| 12 | #906 | Phần giãn nhịp đã xong ở #1110. Chỉ còn index `due_at`, issue tự ghi là làm khi dữ liệu lớn. |

## Backlog, chờ quyết định

- #894, #889: dữ liệu và nội dung (bộ đếm admin đọc bảng khác catalog học viên; chưa lắp đề full). Cần quyết định luồng import.
- #844 phần còn lại: C1 (giáo viên sửa được pack hệ thống) là hành vi cố ý khi single-org, xử lý cùng H1 trước khi mở multi-org. H2: sửa trên pack hệ thống bị seed/promote kế tiếp ghi đè.
- #329: phần Bank Hub lỗi thời sau #1052 (modal huỷ liên kết và biến `SEPAY_BANKHUB_*` không còn); lỗi ghi có trùng đã có guard `unmatched`. Giữ mở để rà M4, M5, H4.
- #358: đã có lịch sử làm bài, giải thích, audio. Không tìm thấy cờ đánh dấu câu, manifest PWA, widget góp ý, trang hướng dẫn, streak; timer thi thật chưa đối chiếu. Nên đóng và tách issue cho phần còn muốn làm.

## Câu hỏi chưa giải quyết

1. Lựa chọn thứ ba khi điểm danh vắng là gì (#948)?
2. Phần nào của #358 còn muốn làm?
