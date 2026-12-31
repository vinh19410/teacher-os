---
title: "Hiện buổi thi cuối kỳ trong danh sách buổi học và cắt được buổi thừa còn gắn tài liệu"
description: "Trang lớp của giáo viên hiện «Thi cuối kỳ» / «Thi giữa kỳ»; công cụ đồng bộ buổi học có tuỳ chọn gỡ liên kết tài liệu ở các buổi bị cắt."
status: in-progress
priority: P1
effort: "3h"
issue: 1415
branch: vinh19410/fix-final-test-session
tags: [bugfix, web, db, ci]
created: 2026-12-31
---

# Buổi thi cuối kỳ và các buổi sau ngày kết thúc khóa

## Outcome

- Giáo viên nhìn danh sách buổi học là biết buổi nào thi cuối kỳ hoặc giữa kỳ.
- Lớp được yêu cầu kết thúc đúng ở buổi thi cuối kỳ (buổi 11, ngày 11/01). 15 buổi từ 13/01 trở đi không còn.

## Nguyên nhân đã chứng minh (dry-run chỉ đọc trên production, 2026-12-31)

1. Bài thứ 11 của giáo trình lớp đã có `kind = final`. `sessionListTitle` (`apps/web/src/lib/class-sessions.ts`)
   thay tiêu đề dạng «Buổi 26» bằng tên module và không đọc `kind`, nên buổi thi trông như một buổi học thường.
2. Giáo trình lớp còn 11 bài, lịch còn 26 buổi. `buildSyncClassSessionsPlan` từ chối cắt với lỗi
   `lesson_material exists on trimmed session date`: 13 trong 15 buổi còn gắn tài liệu.

## Quyết định của người dùng (2026-12-31, AskUserQuestion)

- Tài liệu: «Gỡ khỏi buổi, giữ file»: "Xóa 15 buổi và gỡ liên kết tài liệu của các buổi đó. File vẫn nằm trong kho tài liệu, gắn lại được. Gói học của 2 học viên còn 11 buổi."
- Production: «Beta rồi lên production»: "Sau khi staging xanh, tôi phát hành riêng thay đổi này lên main (không có migration, không kèm phần trung tâm #1374), chạy dry-run, rồi xóa buổi trên production."

## Non-goals

- Không đổi hộp thoại «Đồng bộ buổi học» trong ứng dụng: nó vẫn chặn khi buổi bị cắt còn tài liệu.
- Không xoá `material` hay file R2, không đổi hoá đơn, không sửa điểm danh buổi đã qua, không sửa template dùng chung.
- Không đổi giao diện học viên: nơi đó đã hiện nhãn «Cuối kỳ».

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Nhãn buổi thi](./phase-01-test-session-label.md) | Pending |
| 2 | [Cắt buổi còn gắn tài liệu](./phase-02-trim-with-materials.md) | Pending |
| 3 | [Phát hành và sửa dữ liệu](./phase-03-rollout-and-data.md) | Pending |

## Acceptance criteria

- [ ] Danh sách buổi hiện «Thi cuối kỳ» cho bài `kind=final` có tiêu đề dạng «Buổi N»; phần chi tiết có nhãn cùng tên. Buổi thường không đổi.
- [ ] Không bật tuỳ chọn mới thì công cụ vẫn từ chối cắt buổi có tài liệu.
- [ ] Bật tuỳ chọn: chỉ liên kết `lesson_material` ở ngày bị cắt bị gỡ, `material` còn nguyên, rollback khôi phục đúng từng cột.
- [ ] Production: 11 buổi, buổi cuối 11/01, gói học 11 buổi, hoá đơn không đổi, `Verify: ok=true`.

<!-- slug: final-test-session-and-trim -->
