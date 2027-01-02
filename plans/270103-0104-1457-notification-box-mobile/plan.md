---
title: "Hộp Thông báo của học viên nằm trọn trong màn hình điện thoại"
description: "Neo hộp theo màn hình ở mobile và giới hạn chiều cao theo màn hình"
status: completed
priority: P3
issue: 1457
branch: "vinh19410/issue-1457"
tags: [student, ui, bugfix]
blockedBy: []
blocks: []
created: "2027-01-03"
---

# Hộp Thông báo nằm trọn trong màn hình điện thoại

Nguồn: [#1457](https://github.com/vinh19410/teacher-os/issues/1457). Chế độ ship: beta (`develop`).

## Nguyên nhân

Hộp là `absolute right-0 w-80` bên trong khối bọc nút chuông. Bên phải chuông còn khoảng cách 8px, nút đổi giao diện 36px và lề 16px. Ở 375px, mép phải hộp ở 315 mà hộp rộng 320px, nên mép trái ở -5. `max-w-[calc(100vw-2rem)]` chỉ chặn bề rộng.

## Cách sửa

Chỉ sửa class của hộp trong `apps/student/src/components/layout/notification-bell.tsx`:

- Dưới `sm`: `fixed inset-x-4 top-14`, cách hai mép 16px, nằm dưới thanh đầu cao 56px.
- Từ `sm`: giữ `absolute top-full right-0 w-80` như cũ.
- Chiều cao tối đa là số nhỏ hơn giữa 420px và chiều cao màn hình trừ 5rem. Hộp `fixed` cao hơn màn hình thì cuộn trang cũng không tới phần dưới, nên bắt buộc có giới hạn này.

Không tổ tiên nào của hộp có `transform`, `filter` hay `contain` (`packages/ui/src/components/app-shell/app-shell.tsx`), nên `fixed` bám theo màn hình.

Đã nhận biết: thanh đầu cuộn theo trang, nên khi trang đã cuộn một đoạn thì hộp không nằm sát nút chuông. Hộp vẫn nằm trọn trong màn hình.

## Kiểm plan

Tư vấn độc lập: GO. Đã sửa theo góp ý: bề rộng nút đổi giao diện, tên biến chụp ảnh, số ảnh, đặt lại vị trí cuộn trước mỗi phép đo.

## Không làm

- Không đổi hộp thông báo của giáo viên, không chuyển sang thư viện popover.
- Không đổi dữ liệu, API hay cách đánh dấu đã đọc.

## Phase

| Phase | Nội dung | Trạng thái |
|---|---|---|
| [01](phase-01-box-position.md) | Test đo vị trí, sửa class, ảnh chụp, changelog | completed |

## Tiêu chí hoàn tất

- [x] Ở 320px, 360px và 375px, hộp nằm trọn trong màn hình và cách hai mép từ 8px.
- [x] Hộp không tạo cuộn ngang.
- [x] Danh sách dài vẫn cuộn bên trong hộp.
- [x] Bấm ra ngoài vẫn đóng hộp.
- [x] Ở 768px và 1440px, hộp giữ vị trí và bề rộng như trước.

Lùi lại: revert một commit, không có migration.
