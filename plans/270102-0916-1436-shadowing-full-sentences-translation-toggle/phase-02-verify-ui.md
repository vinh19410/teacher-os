---
phase: 2
title: "E2E, kiểm tra giao diện, changelog"
status: completed
priority: P1
effort: ""
dependencies: [1]
---

# Phase 2: E2E, kiểm tra giao diện, changelog

## Goal
Chứng minh hành vi trên trình duyệt thật ở cả ba màn và ghi lại thay đổi cho người dùng.

## Files to Create / Modify
- Modify: `apps/e2e/specs/shadowing-lesson.spec.ts`
- Modify: `CHANGELOG.md`
- Create: `plans/reports/1436-*.png`

## Tasks & Steps

### Task 2.1 — Spec E2E
- Goal: spec không còn bấm nút cũ và kiểm tra hành vi mới.
- Target files: `apps/e2e/specs/shadowing-lesson.spec.ts`.
- Steps:
  1. Thay bước bấm «Nghĩa tiếng Việt» bằng: bản dịch hiện sẵn trong danh sách; bấm «Bản dịch» thì ẩn hết; tải lại trang vẫn ẩn; bật lại.
  2. Kiểm tra màn xem lại và tab «Làm thử» có cùng danh sách.
  3. Bài 40 câu không mốc ở 375×812: thẻ luyện trong màn hình, danh sách ngoài màn hình; đổi câu bằng `ArrowRight`; mép trên `#shadowing-panel-practice` lệch không quá 1px, `<ol>` có cuộn và câu đang luyện nằm trọn trong `<ol>`. Dùng `expect.poll` vì cuộn mượt.
  4. Bài 40 câu có mốc và video giả ở 1440×900: đi hết 40 câu bằng `ArrowRight`, câu `aria-current` luôn nằm trọn trong màn hình.
  5. Ở 375×812, nút «Bản dịch» lệch không quá 1px sau khi bấm, cả khi trang bị tắt `overflow-anchor`.
- Verify: `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 ak host gate -- pnpm --filter e2e e2e shadowing-lesson assignment-preview-parity` thoát 0.

### Task 2.2 — Ảnh và so sánh giao diện
- Goal: có ảnh 3 viewport × light/dark trên bài có bản dịch và video, thêm màn xem lại, «Làm thử» và 812×375.
- Target files: `plans/reports/1436-*.png`.
- Steps: chạy spec với `CAPTURE_POT_DIR` trỏ tới thư mục tạm ngoài repo; mở từng ảnh xem; chỉ chép `1436-*` vào `plans/reports`; chạy `ak host gate -- pnpm design:compare` (script này không có màn shadowing nên chỉ chứng minh các trang khác không đổi).
- Verify: `pnpm design:compare` thoát 0; `git status --short` không có ảnh `1091-*` hay `1433-*` bị sửa.

### Task 2.3 — Changelog và gate
- Goal: changelog tiếng Việt và mọi gate xanh.
- Target files: `CHANGELOG.md` mục `## 2027-01-02` → `### Changed`.
- Verify: `pnpm exec biome check .`, `pnpm check-types`, và test của `@teacher-os/ui`, `student`, `web` đều thoát 0.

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
