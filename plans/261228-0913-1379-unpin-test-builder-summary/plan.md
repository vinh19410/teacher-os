---
title: "fix(web): chỉ ghim tóm tắt «Bộ đề» ở bố cục hai cột"
description: "Thẻ tóm tắt trong trình soạn bộ đề sticky ở mọi bề rộng nên đè lên form khi bố cục còn một cột."
status: completed
priority: P2
effort: 30m
issue: 1379
branch: vinh19410/tom-tat-bo-de-duoc-ghim-che-form-tren-tablet-va
tags: [web, bugfix, responsive]
blockedBy: []
blocks: []
created: 2026-12-28
---

# Plan: Chỉ ghim tóm tắt «Bộ đề» ở bố cục hai cột

## Outcome
Ở trang tạo/sửa bộ đề, khi bố cục còn một cột (≤ 920px) thì thẻ tóm tắt cuộn theo trang và không che form. Từ 921px trở lên thẻ vẫn ghim như hiện nay.

## Nguyên nhân
- `apps/web/src/components/assignment-tests/test-builder-shell.tsx:750`: grid chuyển sang một cột bằng `max-app:grid-cols-1`.
- `test-builder-shell.tsx:754`: thẻ tóm tắt có `sticky top-6` không kèm điều kiện bề rộng.
- Phần tử sticky trong grid trượt theo cả grid container, không dừng ở ô grid của nó. Trên trang thật (Chromium), form chui dưới thẻ tới 438px ở 768×1024 và 898px ở 375×812.
- Ngưỡng `app` = 921px (`packages/ui/src/styles/globals.css:324`).

## Phases
| # | Phase | Status |
|---|---|---|
| 1 | [Ghim tóm tắt chỉ từ ngưỡng app](./phase-01-pin-summary-on-desktop-only.md) | Completed |

## Acceptance Criteria
- [x] 768×1024 và 375×812: cuộn hết trang, thẻ tóm tắt không chồng lên form ở nấc nào.
- [x] 1440×900: thẻ vẫn ghim cách mép trên 24px khi cuộn.
- [x] Spec E2E đỏ trước khi sửa (vì chồng lấn) và xanh sau khi sửa.

## Ngoài phạm vi
Thanh nút `sticky bottom-0` ở cuối form, bố cục hai cột và các trang khác.

## Validation Log
- Đối chiếu nguồn: các dòng 750, 754 của `test-builder-shell.tsx` và dòng 324 của `globals.css` khớp mô tả. `app:sticky` đã có tiền lệ ở `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx:559`.
- Spec trước khi sửa: 768 và 375 hỏng ở assertion chồng lấn, 1440 đạt. Sau khi sửa: 3 test đạt; đo thêm ở 920px thẻ là `static`, ở 921px là `sticky`.
- Không có quyết định nào cần hỏi người dùng: hướng sửa và nghiệm thu đã ghi trong issue. 0 claim sai.

## Red Team Review
Một reviewer độc lập (`kongming`) chỉ đọc source, gộp góc nhìn giả định, bảo mật và responsive. Kết luận CONDITIONAL; 4 phát hiện, đều đã nhận:
- Cao: spec lúc đó còn là bản đo tạm, chưa có assertion. Đã viết lại thành 3 test.
- Cao: bước cuộn cố định ở 1440 dễ đỏ giả. Đã cuộn theo vị trí ban đầu của thẻ và kiểm tra trang cuộn đủ.
- Trung bình: thêm kiểm tra `position` ở từng viewport.
- Thấp: dung sai 1px khi so mép.

<!-- slug: 1379-unpin-test-builder-summary -->
