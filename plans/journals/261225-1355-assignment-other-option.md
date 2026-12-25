# Lựa chọn "Khác" khi tạo bài tập (#1355)

- Phần "Khác" dùng id riêng cho từng kỹ năng (`reading_other`…) vì bộ lọc ngân hàng đề suy ra kỹ năng từ id phần.
- Danh mục phần/dạng được nhiều nơi dùng chung, nên thư viện admin và bước nhận dạng khi import đề phải đọc
  danh mục chuẩn riêng để không tự nhận thêm "Khác".
- Bài học: phần không sửa được sau khi tạo, nên một khi đã có đề ở phần "Khác" thì chỉ được ẩn chip, không được
  gỡ id khỏi danh mục.
