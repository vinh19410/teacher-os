---
phase: 1
title: "TDD Implementation, Gates & 3-Viewport Visual QA"
status: completed
priority: P2
effort: "1.5h"
dependencies: []
---

# Phase 1: TDD Implementation, Gates & 3-Viewport Visual QA

## Goal

Cập nhật `SpeakingGuideCard` theo Phương án A bằng quy trình TDD (Red → Green), vượt qua toàn bộ quality gates local + targeted Speaking E2E và xác minh trực quan trên 3 viewport (Light/Dark) cùng kiểm tra bàn phím.

## Files to Create / Modify

- Modify: `apps/student/test/speaking-submission-panel.test.tsx`
- Modify: `apps/student/src/components/quiz/speaking-submission-panel.tsx`
- Modify: `CHANGELOG.md`
- Create: `plans/reports/1144-speaking-guide-*.png` (6 ảnh POT sau khi có `1144`)

## Tasks & Steps

### Task 1.1 — Viết TDD Red tests cho `SpeakingGuideCard`
- **Goal:** Khóa contract HTML mới của `SpeakingGuideCard` bằng unit tests thất bại trước khi sửa component.
- **Target files and symbols:** `apps/student/test/speaking-submission-panel.test.tsx` (`describe("SpeakingGuideCard — hướng dẫn làm bài (#305)", ...)`).
- **Steps:**
  1. Cập nhật test case cho `part="part2"` để kiểm tra `Hướng dẫn làm bài`, `1 phút chuẩn bị`, `Ghi âm hoặc quay video câu trả lời bằng điện thoại hoặc máy tính, rồi tải lên <strong>1 file</strong> (tối đa 50 MB).`, `<details` tồn tại và KHÔNG có thuộc tính `open`, `<summary>` chứa `Lưu ý khi quay video &amp; định dạng hỗ trợ`, nội dung `<details>` chứa câu 720p, câu iPhone `Cài đặt → Camera → Định dạng → chọn “Tương thích nhất” để mở xem được trên mọi thiết bị.`, và `Định dạng hỗ trợ: MP3, M4A, AAC, WAV, WEBM, OGG, MP4, MOV.`.
  2. Khẳng định markup mới KHÔNG chứa `máy tính nào cũng phát được`, `Định dạng: MP3`, hoặc `rounded-lg rounded-xl`.
  3. Cập nhật test case `part="custom"` để kiểm tra không có hướng dẫn theo part (`1 phút chuẩn bị`, `20–30 giây`) nhưng vẫn có `<strong>1 file</strong>`, `tối đa 50 MB`, và `Lưu ý khi quay video &amp; định dạng hỗ trợ`.
- **Success criteria:** File test phản ánh chính xác toàn bộ cấu trúc Phương án A và fails khi chạy trên `SpeakingGuideCard` hiện tại.
- **Verify:** `pnpm --filter student exec vitest run test/speaking-submission-panel.test.tsx` exits non-zero với assertion failure tại `SpeakingGuideCard`.

### Task 1.2 — Cập nhật `SpeakingGuideCard` để đạt Green TDD
- **Goal:** Cài đặt copy và khối `<details>`/`<summary>` cho `SpeakingGuideCard` khớp thiết kế đã chốt.
- **Target files and symbols:** `apps/student/src/components/quiz/speaking-submission-panel.tsx` (function `SpeakingGuideCard`).
- **Steps:**
  1. Đổi className `<section>` thành `rounded-xl border bg-card p-4 text-sm shadow-sm`.
  2. Trong `<ul>` chính, giữ `{partGuide && <li>{partGuide}</li>}` và sửa bullet còn lại thành `Ghi âm hoặc quay video câu trả lời bằng điện thoại hoặc máy tính, rồi tải lên <strong>1 file</strong> (tối đa 50 MB).`.
  3. Thêm `<details className="mt-3 border-t border-border pt-2.5">` đóng mặc định ngay bên dưới `<ul>`, với `<summary className="cursor-pointer select-none rounded-sm py-1.5 font-medium text-muted-foreground text-xs transition-colors hover:text-foreground focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]">` chứa `Lưu ý khi quay video &amp; định dạng hỗ trợ`, bên trong là `<ul className="mt-2 ml-5 list-disc space-y-1 text-muted-foreground text-xs leading-relaxed">` gồm 3 `<li>` (720p, iPhone `"Tương thích nhất"`, `{SPEAKING_FORMAT_LABELS}`). Không thêm `flex` vào `<summary>`.
- **Success criteria:** Toàn bộ test trong `speaking-submission-panel.test.tsx` và `speaking-upload-state.test.ts` pass 100%.
- **Verify:** `pnpm --filter student exec vitest run test/speaking-submission-panel.test.tsx test/speaking-upload-state.test.ts` exits 0.

### Task 1.3 — Chạy lint, typecheck, full student suite & targeted E2E
- **Goal:** Bảo đảm không có lỗi lint/format, type error, hay hồi quy trên `apps/student` và luồng Speaking E2E.
- **Target files and symbols:** Toàn repo và `apps/e2e/specs/student-quiz-take-review.spec.ts`.
- **Steps:**
  1. Chạy `pnpm check` (nếu cần sắp xếp class/format dùng `pnpm check:fix` rồi chạy lại `pnpm check`).
  2. Chạy `pnpm check-types`.
  3. Chạy `pnpm --filter student test`.
  4. Kiểm tra cổng `8100..8105` trống, sau đó chạy `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/student-quiz-take-review.spec.ts -g "speaking paper"`.
- **Success criteria:** Tất cả 4 cổng kiểm tra đều thoát mã 0 và không để lại process trên cổng `8100..8105`.
- **Verify:** `pnpm check && pnpm check-types && pnpm --filter student test` exits 0 và lệnh `e2e ... -g "speaking paper"` exits 0.

### Task 1.4 — Visual QA 3 viewport (Light/Dark), kiểm tra keyboard & chụp ảnh POT
- **Goal:** Xác minh hiển thị thực tế, tương phản Light/Dark, đóng/mở `<details>` bằng bàn phím, zero horizontal overflow ở `375×812` & `320×568`, và xuất 6 ảnh POT.
- **Target files and symbols:** `plans/reports/1144-speaking-guide-*.png`.
- **Steps:**
  1. Khởi động `boot:api` trên cổng `8100` và `student` vite trên cổng `8103`.
  2. Chạy script Playwright tạm trong thư mục scratch (truy cập `http://localhost:8103`) để tạo bài Speaking Part 1, bắt đầu làm bài, kiểm tra `details.open === false` mặc định, bấm `Tab` + `Enter`/`Space` xác nhận toggle, kiểm tra `scrollWidth <= innerWidth` ở `375×812` & `320×568` cả lúc đóng và mở, và chụp 6 ảnh PNG (`1440-light`, `1440-light-open`, `1440-dark-open`, `768-light`, `375-light`, `375-light-open`) vào `plans/reports/`.
  3. Dừng sạch process server/API trên cổng `8100/8103` và kiểm tra bằng `ss -ltnp`.
  4. Mở từng ảnh bằng `read_file` để kiểm tra trực quan.
- **Success criteria:** Đủ 6 ảnh rõ nét, không cắt chữ hay tràn ngang, marker `▸`/`▾` hiện rõ, focus ring nhìn thấy rõ.
- **Verify:** Cả 6 file `plans/reports/1144-speaking-guide-*.png` tồn tại và `ss -ltnp | grep -E ':810[013]'` không trả kết quả.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
