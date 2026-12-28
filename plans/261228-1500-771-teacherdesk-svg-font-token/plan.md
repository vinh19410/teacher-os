---
title: "fix(ui): dùng token font hợp lệ cho chữ «7.5» trong TeacherDesk"
description: "Thuộc tính font của chữ trong minh họa màn đăng nhập là var(--), một biến rỗng không hợp lệ."
status: completed
priority: P3
effort: 30m
issue: 771
branch: vinh19410/fix-ui-replace-invalid-fontfamily-var-on-teacher
tags: [ui, bugfix]
blockedBy: []
blocks: []
created: 2026-12-28
---

# Plan: Token font hợp lệ cho chữ «7.5» trong TeacherDesk

## Outcome
Chữ «7.5» trong minh họa `TeacherDesk` khai báo rõ font sans của hệ thống, không còn dựa vào việc trình duyệt bỏ qua giá trị sai.

## Nguyên nhân
- Commit `c308b434` (#378) bỏ token `--font-display` khỏi `globals.css` và để lại `fontFamily="var(--)"` ở chỗ trước đó là `var(--font-display)`.
- `var(--)` không hợp lệ nên trình duyệt bỏ thuộc tính. Chữ kế thừa font của trang, hiện cũng là Be Vietnam Pro, nên lỗi không nhìn thấy được trên màn hình.

## Quyết định
Dùng `var(--font-sans)`, không dùng `var(--font-mono)`. Sans giữ nguyên hình đang hiển thị, còn mono sẽ đổi nét chữ. Be Vietnam Pro cũng là kiểu chữ chính của design v2 (`DESIGN.md`, mục Type). Issue cho phép cả hai.

## Phases
| # | Phase | Status |
|---|---|---|
| 1 | [Sửa token font](./phase-01-use-declared-font-token.md) | Completed |

## Acceptance Criteria
- [x] Không còn `var(--)` trong `packages/ui/src`.
- [x] Mọi token mà ba minh họa tham chiếu đều có trong `globals.css`, có test tự động.
- [x] Màn `/login` (`apps/lms`, bản build production): CSS có biến `--font-sans`, và Chromium vẽ «7.5» bằng Be Vietnam Pro ExtraBold ở 1440×900, sáng và tối. Ở 768 và 375 minh họa bị ẩn theo bố cục.

## Ngoài phạm vi
Màu của chữ «7.5» (`--muted` trên nền `--card`) rất nhạt. Đây là chuyện màu, không phải font.

## Validation Log
- Test trước khi sửa: `TeacherDesk` hỏng vì token thừa `--`. Sau khi sửa: 3/3 đạt, cả package `ui` 632 test đạt.
- Build `apps/lms` trước khi sửa không có `--font-sans` trong CSS vì Tailwind chỉ phát biến trong `@theme inline` khi có nơi dùng; sau khi sửa thì có.
- Ảnh `/login` trước và sau giống nhau từng byte ở cả ba viewport.
- Lệch quy trình: dòng sửa được áp dụng trên máy để đo trước khi có kết quả red-team, chưa commit. Red-team không yêu cầu đổi code.

## Red Team Review
`kongming` chỉ đọc source, kết luận GO. Đã nhận: ghi đúng phạm vi bằng chứng (app và viewport nào), nêu rõ minh họa bị ẩn ở 768 và 375, và đổi lý do chọn sans. Giới hạn đã biết: test kiểm tra biến có khai báo, không kiểm tra Tailwind có phát biến hay không.
