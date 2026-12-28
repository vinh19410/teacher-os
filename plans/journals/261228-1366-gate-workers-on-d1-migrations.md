# Worker chờ migration D1 (#1366)

**Ngày:** 2026-12-28. **PR:** #1389, đã lên staging, chưa lên production.

## Chuyện gì đã xảy ra

Một lần deploy staging lỗi ở bước migration nhưng cả bốn Worker vẫn được tải lên. Nhìn vào `alchemy.run.ts` thì `server` có `DB: db`, nên ai cũng nghĩ nó đã chờ database. Thực ra Alchemy chỉ giữ `databaseId`, một thuộc tính không bao giờ đổi, và thay nó bằng hằng số lúc lập kế hoạch. Quan hệ chờ biến mất mà không có cảnh báo nào.

## Quyết định

- Tạo quan hệ chờ qua `migrationsHashes`, thuộc tính có đổi, rồi đưa vào env của cả bốn Worker. Không tách lệnh migration riêng, để deploy tay cũng được bảo vệ.
- Diễn tập bằng cách bỏ file migration cũ nhất. Bản plan đầu tiên bỏ file mới nhất; reviewer chỉ ra rằng nếu file đó chưa áp dụng thì lần diễn tập thành một lần deploy thật thiếu migration.
- Bước kiểm diễn tập đòi log cho thấy đúng lỗi migration và cả bốn Worker đang chờ cập nhật. Một lần deploy lỗi vì lý do khác cũng giữ nguyên Worker, và sẽ trông như đạt.

## Bài học

- Test offline phải lấy danh sách thuộc tính cố định từ provider thật. Tự khai trong test thì test vẫn xanh khi Alchemy đổi danh sách đó.
- Khi `database` lỗi, mọi Worker đang chờ cũng in `fail` với cùng thông báo. Dòng cần đọc là `[database] fail`.
- Sau một lần deploy lỗi, trạng thái của `database` dừng ở `updating`, nên lần deploy kế tiếp cập nhật lại cả bốn Worker dù mã không đổi.

## Còn lại

- Lần chạy đầu trên production là bản phát hành tiếp theo có thay đổi này. Cách đọc log và cách lùi nằm ở mục "Rollback code" của `docs/production-release-runbook.md`.
- Trường hợp SQL hỏng chưa được thử trên staging.
