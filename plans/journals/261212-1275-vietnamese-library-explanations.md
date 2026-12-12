# Giải thích đề thư viện: tiếng Anh và không highlight (#1275)

- Nguyên nhân: đề thư viện lưu đoạn trích tiếng Anh vào `explanation`, nên hệ thống coi là đã có giải
  thích và không gọi AI. Tính năng #1244 chỉ được kiểm với đề không có giải thích sẵn.
- Bài học: kiểm tính năng nội dung với dữ liệu seed thật, không chỉ với đề tự dựng trong test.
