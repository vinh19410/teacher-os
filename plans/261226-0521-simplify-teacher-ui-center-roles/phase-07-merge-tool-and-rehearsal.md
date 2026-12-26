---
phase: 7
title: "Công cụ gộp và diễn tập"
status: pending
priority: P1
effort: "XL"
dependencies: [4, 5, 6]
---

# Phase 7: Công cụ gộp và diễn tập

## Quyết định áp dụng
Trung tâm đích là trung tâm mới, còn trống. Học phí về tài khoản trung tâm. Học liệu cũ giữ riêng. MCP của giáo viên đã gộp tạm tắt.

## Goal
Có công cụ `audit → dry-run → apply → verify → rollback` cho **từng giáo viên**, đã diễn tập gộp, dùng tiếp, rồi tách ngược thành công trên staging.

## Nguyên tắc
Đổi mã trung tâm tại chỗ, giữ nguyên mọi ID và khóa file. Mỗi thay đổi ghi giá trị cũ vào sổ trong D1, không in ra log GitHub.

## Bằng chứng
- **Không dùng lại runner D1 của các script hiện có.** Nó gửi từng câu lệnh bằng một HTTP request riêng, trong khi runner cục bộ dùng `batch` (`packages/db/src/seed/promote-vocab.ts:462-512`). Test cục bộ sẽ xanh dù production có thể chuyển dở dang.
- Cookie ngữ cảnh giữ trung tâm và vai trò 300 giây và được cấp lại từ tư cách thành viên hiện tại. Chờ trước `apply` không có tác dụng; cửa sổ nguy hiểm là 300 giây sau `apply`.
- App học viên gửi mã trung tâm đã lưu; không khớp thì nhận 403 (`apps/server/src/routes/student.ts:352-366`).
- Tiền vào tài khoản nằm trong `past_bank_account_xids` vẫn được nhận về trung tâm đó và khớp hóa đơn, miễn là không trung tâm nào khác đang liên kết cùng số tài khoản (`apps/server/src/lib/payments/ingest-transaction.ts:155-175`, `:239-243`).

## Files
- Tạo bảng: `org_merge_batch`, `org_merge_ledger` (lô, bảng, mã dòng, trường, giá trị cũ; unique cả bốn khóa), `user_write_lock`.
- Tạo: `apps/server/src/lib/org-merge/*` + test; `apps/server/src/routes/platform-org-merge.ts` (chỉ super admin); màn "Gộp trung tâm" trong `apps/admin`.
- Sửa: `app.ts` (khóa ghi theo người dùng), `routes/student.ts:345-366` (bí danh trung tâm), `student-provisioning.ts`, `lib/message-templates.ts`, `lib/course-catalog.ts` (không tự tạo mẫu trong trung tâm đã gộp), hai workflow deploy (bước 12).

## Steps
1. **Thử tính nguyên tử trước tiên.** Chạy trong Worker bằng `db.batch()`. Trên D1 staging, cố ý làm hỏng câu lệnh giữa lô và xác nhận không dòng nào đổi. Không đạt thì dừng và thiết kế lại.
2. **Khai báo quy tắc cho mọi ràng buộc.** Sinh từ schema danh sách bảng có `org_id`, khóa chính, mọi unique index và khóa ngoại tới `student`. Test đỏ khi có mục chưa có quy tắc. `dry-run` chạy truy vấn dò trùng cho từng unique index.

   | Loại | Ví dụ | Xử lý |
   |---|---|---|
   | Đổi mã | Lớp, buổi, ghi danh, bài giao, lượt làm, hóa đơn, giao dịch | Cập nhật `org_id`, ghi sổ |
   | Trùng tên trong trung tâm | Thư mục, bộ từ, khóa học, danh mục | Thêm hậu tố, ghi sổ |
   | Bản mẫu tự tạo | Mẫu tin, danh mục khóa học mặc định, bình luận mẫu | Bản chưa sửa ở lại trung tâm cũ; bản đã sửa chuyển sang với tên mới |
   | Trùng `library_ref` | Đề, bài test, bộ đề | Giống hệt thì trỏ sang bản đích; khác thì giữ cả hai, bỏ `library_ref` ở bản chuyển |
   | Trùng học viên | `student`, gói buổi chưa gắn lớp, lượt luyện tập đang làm, thẻ từ vựng | Chủ trung tâm duyệt từng cặp; chuyển tham chiếu; hồ sơ thừa ở lại; không xóa |
   | Mỗi trung tâm một dòng | Ngân hàng, ví credit, bài test đầu vào, cài đặt, cấu hình báo cáo, cờ tạo mẫu | Ở lại trung tâm cũ; ví chuyển số dư bằng bút toán đối ứng |
   | Khảo sát | Biểu mẫu, quy tắc, lượt gửi, câu trả lời | Đổi mã; khóa chống trùng của quy tắc có chứa mã trung tâm nên phải tính lại và ghi sổ. Kết quả trên biểu mẫu dùng chung vẫn xem được, chỉ phần của trung tâm mình |
   | Tư cách thành viên | `membership` | Sửa dòng đang có, không thêm, không xóa |
   | Truy cập | `mcp_token` | Thu hồi |

   Riêng trung tâm đang nhận đăng ký website: bộ đề kiểm tra đầu vào đã phát hành phải có ở trung tâm đích trước khi đổi nơi nhận mặc định.
3. **Kỳ nghỉ** toàn trung tâm đổi thành kỳ nghỉ của các lớp thuộc giáo viên đó (`packages/db/src/schema/organization-holiday.ts:35-51`).
4. **Tiền chuyển về tài khoản trung tâm.**
   - Trước khi gộp: trung tâm đích đã liên kết ngân hàng; đối soát xong; không còn giao dịch chưa khớp.
   - Trong `apply`: gỡ liên kết của trung tâm cũ (ghi sổ) và thêm số tài khoản cũ vào danh sách "tài khoản trước đây" của trung tâm đích. Link thanh toán, email hóa đơn và nhắc nợ đều đọc liên kết theo trung tâm, nên cùng hiện tài khoản trung tâm.
   - Số tài khoản cũ chỉ được nằm trong danh sách của trung tâm đích. Webhook lấy dòng khớp đầu tiên (`ingest-transaction.ts:161-173`), còn nút gỡ liên kết thông thường lại lưu số đó vào trung tâm cũ (`apps/server/src/routes/bank-link.ts:337-347`), nên không dùng nút này và phải xóa số đó khỏi danh sách của trung tâm cũ (ghi sổ).
   - Phụ huynh dùng mã QR cũ: tiền vào tài khoản cũ của giáo viên, hệ thống vẫn khớp hóa đơn. Hai bên tự quyết toán khoản này; có báo cáo liệt kê.
   - `audit` chặn khi hai giáo viên dùng chung một số tài khoản, vì cách nhận diện trên không chạy trong ca đó.
   - Có test cho mã chuyển khoản dạng VA khi tài khoản đã thành "tài khoản trước đây".
5. **Học liệu cũ giữ riêng.** `apply` tạo dòng sở hữu cho đề và bộ đề của giáo viên; tài liệu dựa vào `created_by`. Chủ trung tâm chọn món đưa vào kho chung.
6. **Từ chối `apply`** khi trung tâm nguồn còn: bài đang chấm AI, credit đang giữ, thông báo đang chờ gửi, video đang đồng bộ, lượt làm vừa hoạt động. Báo rõ đang vướng gì.
7. **Khóa ghi theo người dùng**, cho cả `apply` và `rollback`. Trình tự: khóa → `apply` → chờ hơn 300 giây tính từ `apply` → quét dòng còn sót, chuyển nốt → `verify` → mở khóa.
8. **`apply`** đổi mã trung tâm, đổi vai trò thành `class_teacher` và gán mọi lớp cũ trong **một lô nguyên tử**, bằng câu lệnh theo tập để số câu lệnh không tăng theo số dòng. Chạy lại không đổi gì thêm.
9. **Học viên không bị ngắt:** server coi mã trung tâm đã gộp là bí danh của trung tâm đích; `rollback` đảo chiều bí danh.
10. **`rollback`** trả dòng cũ theo sổ, dòng mới theo lớp gốc, vai trò `teacher`. Trước khi chạy, kiểm mọi tham chiếu của dòng sắp trả về đều cùng trung tâm. Nội dung kho chung mà lớp đã dùng được nhân bản về trung tâm cũ. Công cụ dừng và liệt kê khi: lớp có giáo viên từ nguồn khác; học viên học lớp của hai nguồn; hồ sơ trùng có hoạt động mới.
11. `audit` in trạng thái hoàn tác của từng lô: "còn hoàn tác sạch" hoặc "cần xử lý tay" kèm số đếm. Log công khai chỉ có số đếm và mã lô.
12. Workflow deploy từ chối bản cũ hơn R5 khi còn lô chưa hoàn tác.

## Verification
- Test: gộp hai nguồn có mọi loại trùng, đối chiếu, hoàn tác từng nguồn, so khớp với ban đầu.
- **Hoàn tác sau khi đã dùng tiếp:** gộp, giao đề kho chung, học viên làm bài, thu tiền, rồi tách ngược; bài giao và lượt làm vẫn mở được.
- Staging với dữ liệu ẩn danh có quy mô tương đương: đo giới hạn lô của D1; mở từng loại file; học viên thấy một hồ sơ; link và email thanh toán hiện cùng một tài khoản; tiền vào tài khoản cũ vẫn khớp.
- Tab giáo viên mở sẵn từ trước `apply` cố ghi: bị khóa, và không có dòng nào rơi vào trung tâm cũ sau khi mở khóa.
- Khảo sát: kết quả cũ còn đủ sau khi gộp; học viên không bị gửi lại khảo sát của mốc đã qua; khảo sát đang chờ trả lời vẫn nộp được.
- Tải audio lên, gộp, rồi lưu đề (`apps/server/src/lib/assignments/assignment-service.ts:372`, `:925`).

## Quay lại
R5 chỉ thêm bảng và công cụ; deploy lại R4 là đủ khi chưa gộp ai.

## Điều kiện dừng
Lô không nguyên tử; hoàn tác lệch dù một dòng ngoài danh sách xử lý tay; phải sửa bảng cũ.
