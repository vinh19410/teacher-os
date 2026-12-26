# Biên bản diễn tập lùi code trên staging: công tắc giao diện (#1362)

**Kết quả: đạt, với một cách làm khác cách ghi trước đây.** Lùi mã ứng dụng được khi giữ thư mục migration mới nhất. Deploy nguyên commit cũ thì không được.

## Cách thử

Staging đang chạy `ba158c3f` (đã áp dụng migration `0142`). Bản lùi là mã của `35b50663` cộng `/readyz` mới, và khai báo ít hơn một cột so với cơ sở dữ liệu. Nhờ vậy cơ sở dữ liệu thừa một bảng và một cột so với bản đang chạy, mà không phải thêm migration giả vào staging.

| Lần | Bản deploy | Thư mục migration | Kết quả |
|---|---|---|---|
| 1 | `239040e2` | Thiếu `0142` | [Đỏ](https://github.com/vinh19410/teacher-os/actions/runs/51929129546): `RewrittenMigrationHistoryError … removed 0142_teacher_ui_mode.sql` |
| 2 | `f2b29fe6` | Đủ như bản mới nhất | [Đạt](https://github.com/vinh19410/teacher-os/actions/runs/51929792869): `6 succeeded`, mọi smoke check qua, `/readyz` 200 |

Lượt `51929759553` bị hủy vì dựng sai cây mã, không tính.

## Điều rút ra

1. Khi lùi một bản có migration, phải giữ `packages/db/src/migrations` của bản mới nhất. Runbook đã sửa theo.
2. Deploy báo đỏ ở bước cơ sở dữ liệu vẫn đổi Worker: lần 1 ghi `6 succeeded, 1 failed`, trong đó có `server` và `lms`. Theo dõi ở #1366.
3. `/readyz` mới chạy được trên D1 thật và trả 200 khi cơ sở dữ liệu thừa bảng, thừa cột.

## Giới hạn

- Từ bên ngoài không phân biệt được bản nào đang chạy; căn cứ là log deploy (`server` updated từ đúng commit diễn tập).
- Bước báo Discord bị tắt trong bản diễn tập.

Sau diễn tập, staging được deploy lại từ `develop`.
