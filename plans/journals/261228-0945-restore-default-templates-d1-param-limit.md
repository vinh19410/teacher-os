# Khôi phục mẫu tin mặc định vượt giới hạn tham số của D1 (#1377)

- Nhánh `missing_only` chèn 10 mẫu × 11 tham số trong một câu, quá mức 100 của D1. Bước tạo mẫu lần đầu đã chia nhỏ
  từ trước, nhánh khôi phục thì bị bỏ sót.
- Test cũ xanh vì libsql không có giới hạn này. Chỉ cần đổi DB của file test sang `createD1TestDatabase` là test sẵn có
  đỏ ngay, không cần dựng mock. File test route nào có câu chèn nhiều dòng thì nên chạy trên DB này.
- Câu chèn 9 mẫu dùng 99 tham số, chỉ còn dư 1. Thêm một cột vào `toSeedRow` thì phải giảm `SEED_ROWS_PER_INSERT`;
  test của route nay sẽ đỏ nếu quên.
