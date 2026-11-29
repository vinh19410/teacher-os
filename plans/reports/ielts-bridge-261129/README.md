# Chuyển bộ 62 bài "First Step/GT2" trên production thành "IELTS Bridge"

Bước này phải xong **trước** khi promote bộ 73 bài từ staging lên production. Hai bộ đang
dùng chung ID, nên promote ngay sẽ ghi đè 62 bài cũ.

| File | Tác dụng |
|---|---|
| `01-precheck.sql` | Chỉ đọc. Kiểm tra trước khi chuyển đổi. |
| `02-convert-to-ielts-bridge.sql` | **Ghi dữ liệu.** Cấp ID `ielts-bridge` cho bộ 62 bài, trỏ lớp đang dùng sang bộ mới, xoá ID cũ. |
| `03-verify.sql` | Chỉ đọc. Xác minh sau khi chuyển đổi. |

Cả ba đã diễn tập trên database libsql local, **chưa** chạy trên D1 thật.

## Chạy

Cần quyền Cloudflare của tài khoản chứa D1 production. Chạy vào giờ vắng người dùng.

```bash
cd plans/reports/ielts-bridge-261129
DB=teacher-os-database-prod-423h2tir2plkt2ab
pnpm dlx wrangler@4 login

# 1. Ghi lại bookmark để khôi phục khi cần
pnpm dlx wrangler@4 d1 time-travel info $DB

# 2. Kiểm tra trước (chỉ đọc)
pnpm dlx wrangler@4 d1 execute $DB --remote --command="$(grep -v '^--' 01-precheck.sql)"
```

Chỉ chạy tiếp khi:

| Cột | Giá trị cần có |
|---|---|
| `old_items`, `old_exercises` | 62 |
| `bridge_pack`, `other_pack_refs`, `cloned_packs` | 0 |
| `holidays_added_after_assign` | 0 |

Ghi lại `class_links`, `copied_prompts`, `class_assignments` để so sánh ở bước 4.

```bash
# 3. Chuyển đổi, chạy đúng MỘT lần (database có thể tạm ngưng phục vụ trong lúc chạy)
pnpm dlx wrangler@4 d1 execute $DB --remote --file=02-convert-to-ielts-bridge.sql

# 4. Xác minh (chỉ đọc)
pnpm dlx wrangler@4 d1 execute $DB --remote --command="$(grep -v '^--' 03-verify.sql)"
```

Kỳ vọng ở bước 4:

| Cột | Giá trị cần có |
|---|---|
| `old_pack`, `old_exercises`, `dangling_items` | 0 |
| `bridge_items`, `bridge_exercises` | 62 |
| `class_links`, `copied_prompts`, `class_assignments` | bằng số đã ghi ở bước 2 |

Nếu bước 3 báo lỗi, đừng chạy lại ngay: chạy bước 2 và bước 4 để xem trạng thái trước.
Lỗi `NOT NULL constraint failed: study_pack.title` nghĩa là guard ở đầu file đã chặn vì
dữ liệu không đúng kỳ vọng.

## Khôi phục

```bash
pnpm dlx wrangler@4 d1 time-travel restore $DB --bookmark=<bookmark-ở-bước-1>
```

Lệnh này đưa **cả database** về bookmark, nên mọi dữ liệu ghi sau đó sẽ mất. Không deploy
trong khoảng từ lúc restore đến lúc xác minh xong.

## Sau bước 4: promote bộ 73 bài

Chạy dry-run (chỉ đọc):

```bash
gh workflow run promote-study-packs-prod.yml --ref main \
  -f mode=dry-run -f pack_ids=syspack-first-step-gt2 -f pack_titles=""
```

Log cần cho thấy: thêm mới 1 bộ, 73 bài, 73 item, copy 14 file audio, thiếu 0, không có
dòng cập nhật hay xung đột. Đúng thì mới chạy apply:

```bash
gh workflow run promote-study-packs-prod.yml --ref main \
  -f mode=apply -f confirm_prod=prod -f pack_ids=syspack-first-step-gt2 -f pack_titles=""
```

Log apply cần có parity `ok=true` (1/1 bộ, 73/73 bài, 73/73 item) và 14 file audio đã
copy và verify.

## Lưu ý

- Ngoài tên bộ đề, file 02 đổi cả mô tả, và đổi level của 62 bài cùng các đề đã sao chép
  sang "IELTS Bridge".
- Với lớp đang dùng, số buổi ở cổng học viên sẽ được suy từ ngày giao bài. Nó đúng khi
  lịch nghỉ trong thời gian học không đổi; bài và hạn nộp không đổi.
- `holidays_added_after_assign` chỉ phát hiện ngày nghỉ được thêm, không phát hiện ngày
  nghỉ đã xoá.
- Audio của bộ IELTS Bridge vẫn nằm dưới `study-packs/first-step-gt2/` trên R2.
