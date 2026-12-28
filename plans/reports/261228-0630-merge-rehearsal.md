# Diễn tập gộp giáo viên vào trung tâm và hoàn tác

Ngày 28/12/2026, trên staging với D1 thật, bằng tài khoản thử nội bộ và 43.246 dòng dữ liệu mẫu.

**Kết quả: đạt.** Ba giáo viên được gộp vào cùng một trung tâm, dùng tiếp, rồi hoàn tác. Mọi dòng có trước khi gộp trở lại như cũ, trừ ba kết nối MCP bị tắt theo thiết kế.

## Thời gian

D1 dừng một lô sau 30 giây. Mức tự đặt là 10 giây.

| Giáo viên thử | Khối lượng lúc gộp | Gộp | Đối chiếu | Khối lượng lúc hoàn tác | Hoàn tác | Đối chiếu |
|---|---|---|---|---|---|---|
| Cỡ thường | 7.301 | 0,9 giây | 0,6 giây | 13.091 | 2,4 giây | 2,0 giây |
| Lớn | 28.765 | 1,3 giây | 0,8 giây | 31.108 | 2,8 giây | 2,1 giây |
| Dồn vào một học viên, có ghép | 10.241 | 1,2 giây | 2,5 giây | 7.251 | 1,3 giây | 2,3 giây |

- Khối lượng lúc hoàn tác gồm cả việc phát sinh sau khi gộp, và một phần tám số dòng còn lại của trung tâm.
- Chậm nhất là 0,184 ms mỗi dòng, tức khoảng 6,4 giây ở giới hạn 35.000. Giữ nguyên giới hạn.
- Giáo viên chỉ xem được, không lưu được, trong ít nhất 330 giây mỗi lần.

## So dữ liệu trước và sau

Bản chụp trước: 04:36 UTC. Bản chụp sau: 05:31 UTC, run 52232064519.

- **Dòng mất: 0. Cột bị đổi ở dòng cũ: 0**, ngoài `mcp_token.revoked_at` (3) và lần xem trước đã hủy của chính công cụ gộp.
- 47.753 chênh lệch thuộc loại dự kiến: sổ ghi của lần gộp, bút toán credit đi và về, phiên đăng nhập.
- 8.457 dòng là dữ liệu mẫu cố ý thêm sau khi gộp.
- 23 dòng công cụ không tự giải thích, đã truy từng dòng:
  - 9 dòng là đề, bài giao, bài làm, tài liệu và thông báo tạo khi thử. Hai dòng thông báo được suy từ việc giao và nộp bài đó, không đọc được nội dung.
  - 12 dòng `prompt_owner`: 10 dòng của các bộ từ được sao lại cho trung tâm, 2 dòng của đề và tài liệu tạo khi thử.
  - 2 dòng là một tài khoản mới ngoài nhóm thử. Công cụ gộp không có câu lệnh ghi vào `user` hay `account`.

## Hành vi đã thử

| Việc | Kết quả |
|---|---|
| Lô D1 hỏng giữa chừng | Không để lại dòng nào |
| Gộp ngay sau khi có học viên nộp bài | Bị chặn, `ATTEMPTS_ACTIVE` |
| Giáo viên trong lúc bị khóa | Đọc được, ghi bị từ chối 423; học viên vẫn làm bài |
| Nút «Đã nhận» trong lúc khóa | 409 |
| Giáo viên sau khi gộp | Thấy đủ 10 lớp và 100 học viên của mình, không thấy tiền; tệp và bài cũ mở được |
| Người khác trong trung tâm | Chủ trung tâm thấy tất cả; giáo viên đứng lớp khác không thấy gì của người này |
| Hoàn tác bằng màn hình `/platform/centers/merge` | Danh sách việc không trở lại như cũ hiện đủ; hoàn tất ở phiên trình duyệt khác |
| Hoàn tác bị kẹt | Sau khi mở khóa khẩn cấp, yêu cầu ghi của giáo viên không còn bị từ chối 423; gộp người khác bị chặn; khóa lại rồi đối chiếu đạt |
| Sau khi hoàn tác | Đủ lớp, học viên, hóa đơn; trung tâm không còn thấy; bài làm trong thời gian gộp vẫn mở được |
| Deploy code cũ khi còn lần gộp | Workflow dừng trước bước deploy, run 52226693499 |

## Chưa thử

- Dữ liệu thật của giáo viên thật, tài khoản ngân hàng thật, webhook SePay thật và đăng nhập Google thật.
- Khối lượng sát giới hạn 35.000 với dữ liệu dồn vào một bảng. Số đo cho dạng này chỉ có ở máy phát triển (0,27 ms mỗi dòng).
