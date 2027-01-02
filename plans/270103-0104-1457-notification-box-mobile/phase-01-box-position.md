# Phase 01: vị trí hộp Thông báo

## Task 1: test đo vị trí, chạy đỏ trước

- Goal: có test trình duyệt thất bại với code hiện tại vì mép trái hộp nằm ngoài màn hình.
- Target files: `apps/e2e/specs/student-notification-box.spec.ts` (mới).
- Steps: tạo học viên đã qua onboarding, chèn 12 dòng `notification_record`, mở `/student`, bấm chuông ở 320, 360, 375, 568×320, 768 và 1440; đo khung hộp, cuộn ngang, cuộn trong hộp và bấm ra ngoài.
- Success criteria: test đo khung hộp thật, không so tên class.
- Verify: `pnpm --filter e2e e2e student-notification-box` với các biến cổng trong `AGENTS.md` thoát khác 0, lỗi ở phép đo mép trái. Test đạt ở bước này là sai.

## Task 2: sửa class

- Goal: hộp nằm trọn trong màn hình.
- Target files: `apps/student/src/components/layout/notification-bell.tsx`, phần tử `role="dialog"`.
- Steps: đổi class như mục «Cách sửa» trong `plan.md`.
- Success criteria: mọi phép đo ở Task 1 đạt.
- Verify: lệnh của Task 1 thoát 0; `pnpm --filter student exec vitest run test/notification-bell.test.tsx` thoát 0; `pnpm exec biome check` trên hai file thoát 0.

## Task 3: ảnh chụp và changelog

- Goal: có ảnh 4 cỡ màn hình (1440, 768, 375, 320), sáng và tối, cùng một dòng changelog.
- Target files: `plans/reports/1457-notification-box-*.png`, `CHANGELOG.md` mục `2027-01-03`.
- Steps: chạy lại spec với `E2E_CAPTURE_POT=1`, mở ảnh để xem, thêm dòng `Fixed`.
- Success criteria: ảnh cho thấy đủ viền và góc bo.
- Verify: 8 file ảnh tồn tại và đã được xem.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.

## Kết quả

- Code cũ: test đỏ, mép trái ở -28 (320px), -20 (360px) và -5 (375px). Hai màn hình xoay ngang 568×320 và 812×375 cũng tràn đáy.
- Code mới: test đạt ở cả bảy cỡ màn hình; 9 test đơn vị của nút chuông đạt.
- Review độc lập: 0 nghiêm trọng, 0 quan trọng, 4 nhỏ. Đã thêm phép đo 812×375 và cho test báo lỗi ở mọi cỡ màn hình.
