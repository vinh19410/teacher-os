# UC-07 — Xem trước bộ đề

a) **Actor & mục tiêu:** Giáo viên xem bộ đề đúng như học viên làm, kiểm tra nội dung và làm thử trước khi giao.

b) **Tiền điều kiện:** Đang ở trang soạn bộ đề (tạo hoặc sửa), có ít nhất một phần có đề.

c) **Trigger:** Bấm "Xem trước".

d) **Kịch bản chính:**
1. Trang soạn dựng nội dung từng phần từ đề đã gán, đề đang sửa chưa lưu, hoặc phần soạn dở. `test-builder-shell.tsx` (`previewParts`)
2. Mở `StudentTakePreview` phủ toàn màn hình ở phần đang soạn, hoặc phần đầu tiên có đề. `test-take-preview.tsx`
3. Giáo viên chuyển phần bằng dải nút trên thanh xem trước; mỗi phần đánh số từ câu 1, vì học viên làm và nộp riêng từng phần.
4. Làm thử và nộp thử được từng phần tự chấm; bài làm thử còn nguyên khi chuyển phần.

e) **Nhánh mở rộng:**
- 1a. Chưa phần nào có đề → thông báo nổi, không mở.
- 2a. Phần chưa có đề, hoặc đề đã bị xóa → nút mờ "(chưa có đề)".
- 4a. Thoát bằng "Về bộ đề" hoặc Esc khi còn phần làm dở → hỏi lại.

f) **Nghiệp vụ/quy tắc:** FR-013; NFR-005.

g) **Hậu điều kiện:** Không thay đổi dữ liệu; đóng thì trang soạn còn nguyên nội dung chưa lưu.

h) **Nguồn & nhãn:** `test-take-preview.test.tsx`, `test-builder-other.test.tsx`; e2e `assignment-preview-parity.spec.ts`, `assignment-test-create.spec.ts`. Nhãn ✅.
