---
title: "Sửa dải nhắc việc và nút «Thu gọn» bị ép chữ trên điện thoại"
description: "Dưới sm, nút «Làm ngay» xuống hàng riêng và rộng hết dải nhắc việc ở chi tiết lớp; nút thu gọn đề bài ở màn chấm luôn nằm trên một dòng."
status: completed
priority: P3
issue: 1456
effort: "1h"
branch: vinh19410/issue-1456
tags: [bugfix, ui, web, student]
created: 2027-01-02
---

# Sửa dải nhắc việc và nút «Thu gọn» bị ép chữ trên điện thoại (#1456)

## Outcome

Ở 320px và 375px, chữ trong dải «Bạn còn N bài chưa làm» dùng hết bề rộng còn lại cạnh icon, nút «Làm ngay» nằm dưới và rộng hết dải. Nút «Thu gọn» / «Mở rộng» của khối «Đề bài» ở màn chấm luôn một dòng. Từ `sm` (640px) bố cục dải nhắc giữ nguyên một hàng.

## Root Cause

1. `apps/student/src/components/class/class-detail-view.tsx` (`TodoBanner`): `<section>` có `flex-wrap`, nhưng khối chữ là `min-w-0 flex-1`, tức `flex-basis: 0%` và bề rộng tối thiểu 0. Khi chia hàng, trình duyệt tính khối chữ rộng 0 nên icon, chữ và nút luôn vừa một hàng; nút giữ bề rộng tự nhiên và chữ chỉ nhận phần thừa.
2. `apps/web/src/components/grading/submission-view.tsx` (`submission-prompt-toggle`): nút là flex item co được và không có `whitespace-nowrap`, nên co về bề rộng của từ dài nhất khi nhóm nhãn bên trái chiếm chỗ.

## Scope

- Dải nhắc: nút thêm `w-full justify-center sm:w-auto`, cao `h-11` dưới `sm` và `h-9` từ `sm`; khối chữ thêm `wrap-anywhere` để tên lớp không có khoảng trắng vẫn xuống dòng.
- Nút thu gọn: thêm `shrink-0 whitespace-nowrap`.
- Kiểm tra bố cục thật bằng trình duyệt trong hai spec E2E sẵn có.

Không làm: đổi màu, nội dung chữ, focus ring, logic chọn bài; nút cùng kiểu ở `placement-submission-panel.tsx` (khung ngoài có `flex-wrap` nên nút xuống hàng chứ không bị ép); `package.json` version và `CHANGELOG.md`.

## Acceptance Criteria

- [x] Ở 320px và 375px, chữ trong dải nhắc dùng hết bề rộng còn lại cạnh icon; nút nằm dưới.
- [x] Tên lớp dài (kể cả chuỗi liền không khoảng trắng) không làm vỡ dải.
- [x] Nút «Thu gọn» luôn một dòng.
- [x] Ảnh 1440×900, 768×1024 và 375×812, cả sáng và tối, theo `REVIEW.md`.

## Red Team Review

`kongming` soi plan trên source ở `ee78e2a1`: **GO**, không có sai sót về dữ kiện. Các điều chỉnh đã nhận:

- PR vào `develop` không chạy E2E, nên chạy đủ cả hai file spec ở local sau khi sửa, không chỉ chạy test mới. Thêm `pnpm test:ci-workflow` vào gate.
- Tên lớp liền chữ vẫn làm tràn trang vì tiêu đề `<h1>` của trang không ngắt chữ. Lỗi đó có từ trước và nằm ngoài issue, nên kiểm tra tên dài chỉ xét dải nhắc; ảnh tên dài dùng tên có khoảng trắng.
- Trước khi sửa, nút «Thu gọn» có thể chỉ gãy ở 320px, chưa chắc ở 375px.
- Số đo sau khi đổi viewport được đo lặp tới khi ổn định.
- Nút cao 44px dưới `sm` là phần thêm so với đề xuất trong issue, giữ lại vì issue yêu cầu «nút dễ bấm».

Bảo mật: không có bề mặt mới. Ảnh chỉ chứa dữ liệu mẫu của E2E.

## Validation Log

- Tier: Light. Claims checked: 6. Verified: 6. Failed: 0. Unverified: 0.
  - `TodoBanner` (`class-detail-view.tsx:171`), link là flex item trực tiếp (`assignment-link.tsx:20-41`), `submission-prompt-toggle` (`submission-view.tsx:404`), đường dẫn API chi tiết lớp (`repos/student.ts:223`), khung ngoài có `flex-wrap` ở `placement-submission-panel.tsx`, `wrap-anywhere` đã dùng ở `class-card.tsx:206`.
- Câu hỏi cho người dùng: 0. Issue đã nêu cách sửa và tiêu chí; yêu cầu gốc đã cho phép ship beta.
- Whole-plan sweep: lệnh và phạm vi ở hai phase khớp với `plan.md`.

## Phases

- [Phase 01: Tests & Implementation](phase-01-tests-and-implementation.md)
- [Phase 02: Verification, Ship & POT](phase-02-verification-ship-and-pot.md)

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-02T18:49:52.150Z (Stop)
Branch: vinh19410/issue-1456 at ee78e2a1

Plan phases (from the plan checkboxes): 0 of 3 complete
- phase-01-tests-and-implementation.md: pending
- phase-02-verification-ship-and-pot.md: pending
- plan.md: not started (0/4)

Open steps in plan.md:
- open: Ở 320px và 375px, chữ trong dải nhắc dùng hết bề rộng còn lại cạnh icon; nút nằm dưới.
- open: Tên lớp dài (kể cả chuỗi liền không khoảng trắng) không làm vỡ dải.
- open: Nút «Thu gọn» luôn một dòng.
- open: Ảnh 1440×900, 768×1024 và 375×812, cả sáng và tối, theo REVIEW.md .

Uncommitted files: 22
- apps/e2e/specs/student-class-detail.spec.ts
- apps/e2e/specs/teacher-grade-submission.spec.ts
- apps/student/src/components/class/class-detail-view.tsx
- apps/web/src/components/grading/submission-view.tsx
- plans/270102-1805-1456-mobile-todo-banner-and-prompt-toggle/phase-01-tests-and-implementation.md
- plans/270102-1805-1456-mobile-todo-banner-and-prompt-toggle/phase-02-verification-ship-and-pot.md
- plans/reports/1456-prompt-toggle-1440-dark.png
- plans/reports/1456-prompt-toggle-1440-light.png
- plans/reports/1456-prompt-toggle-320-light.png
- plans/reports/1456-prompt-toggle-375-dark.png
- plans/reports/1456-prompt-toggle-375-light.png
- plans/reports/1456-prompt-toggle-768-dark.png
<!-- agentkit:progress:end -->
