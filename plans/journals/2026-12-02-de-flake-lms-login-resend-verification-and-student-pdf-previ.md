---
title: "De-flake LMS login resend verification and student PDF preview Escape (#1129)"
date: 2026-12-02
summary: "Root-cause de-flake for login/verify-email resend tests and StudentPreviewDialog useLayoutEffect + 2-pass E2E (#1129)"
---

# De-flake LMS login resend verification and student PDF preview Escape (#1129)

## Bối cảnh
Hai test flaky đã làm đỏ CI khi release `v0.0.35` (PR #1126):
1. `apps/lms/src/routes/login.test.tsx` (`"shows resend verification button in blocked state for TEACHER_EMAIL_UNVERIFIED"`): fail tại CI job `142885333985` (`quality / test-workspace`) với `TestingLibraryElementError` khi tìm `/Đã gửi lại email xác thực/i`.
2. `apps/e2e/specs/class-shared-materials.spec.ts` (bước bấm `Escape` đóng modal xem trước PDF của học viên): fail một lần ở Attempt 1 của E2E run `46701891156` (shard 2/6, job `142837398954`, artifact `15517243551`), `expect(previewDialog).toBeHidden()` timeout sau 15 giây.

## Nguyên nhân gốc & Bằng chứng
1. **Race hậu-`await` trong unit test `apps/lms`:** `BlockedAccountCard.handleResendVerification` (`apps/lms/src/components/auth/blocked-account-card.tsx:55-72`) gọi `authClient.sendVerificationEmail(...)` trước khi `await` và cập nhật `setResendStatus("sent")`. Việc `waitFor(() => expect(authMock.sendVerificationEmail)...)` hoàn tất ở tick 0 khiến `screen.getByText(...)` đồng bộ phía sau đọc DOM trước khi React commit trạng thái `"sent"`. Lỗi y hệt tồn tại ở `apps/lms/src/routes/verify-email.test.tsx:115-121` (`VerifyEmailView.handleResend`), và hai test thiếu session cookie trong `login.test.tsx` (`327-331`, `358-362`) cũng đồng bộ sớm theo `authMock.getSession` trước `toast.error` và `finally { onSubmittingChange?.(false) }`.
2. **Race `useEffect` vs `MutationObserver` ở `StudentPreviewDialog`:** Kiểm tra trực tiếp artifact `15517243551` (`apps/e2e/playwright.config.ts` cấu hình `trace: "on-first-retry"`, nên Attempt 1 có `test-failed-2.png` + `error-context.md`, còn Retry 1 có `trace.zip`) bác bỏ giả thuyết `<iframe>` trong issue #1129: PDF render bằng `<canvas>` (`pdfjs-dist`), nút `"Đóng"` ở footer có vòng `:focus-visible` chứng tỏ `Escape` đã tới Blink document của `studentPage`. Trên `0-trace.trace` của Retry 1, `toBeVisible()` xong khi `<Suspense fallback>` còn đang hiển thị và `blob-document-view` đang nạp, rồi `Escape` bắn sau 5,3 ms. `StudentPreviewDialog` (`apps/student/src/components/class/student-material-preview.tsx`) gắn focus và `document.addEventListener("keydown", ...)` trong passive `useEffect` (`MessageChannel` macrotask), chạy sau `MutationObserver` (microtask) của Playwright `toBeVisible()`.
3. **Phát hiện TDD về React `19.2.8` `flushSync`:** Thực nghiệm cho thấy `flushSync` trong React `19.2.8` tự flush luôn cả passive `useEffect` trước khi trả về, khiến test `flushSync` pass giả ngay cả khi còn dùng `useEffect`. Đổi sang dùng `MutationObserver` trên `document.body` quan sát `root.render(...)` bất đồng bộ (và `root.render(null)` ngoài handler `keydown` để tránh jsdom `window.event` đẩy sang `SyncLane`) giúp bắt lỗi 100% ở pha RED (`42ms`) và pass 100% ở pha GREEN.

## Thay đổi chính
- `apps/lms/src/routes/login.test.tsx` & `apps/lms/src/routes/verify-email.test.tsx`: chờ `await screen.findByText(...)` trước khi assert `sendVerificationEmail`; chờ `toast.error` và nút hết `disabled` trong `waitFor` ở hai test thiếu session cookie.
- `apps/student/src/components/class/student-material-preview.tsx`: export `@internal StudentPreviewDialog`, chuyển đồng bộ ref và focus/`keydown`/restore focus sang `useLayoutEffect`, bổ sung `if (event.defaultPrevented) return;`.
- `apps/student/src/components/class/class-materials-tab.test.tsx`: thêm test chu kỳ commit `MutationObserver` phủ cả `returnFocusTo` lẫn fallback `previouslyFocused.current`.
- `apps/e2e/specs/class-shared-materials.spec.ts`: kiểm tra 2 lượt (Lượt 1 bấm `Escape` ngay sau `toBeVisible()` để giữ bảo vệ trước `Suspense`; Lượt 2 mở lại xác nhận `"Trang 1 / 2"` và nút `"Đóng"` footer focus rồi đóng bằng `Escape`).
- `CHANGELOG.md`: thêm mục `## 2026-12-02` → `### Fixed` (`#1129`); giữ nguyên `package.json` (`0.0.35`).

## Kết quả xác minh
- `ak host gate --` 50 lượt lặp `login.test.tsx` + `verify-email.test.tsx`: `50/50 PASSED (0 act warnings)`; toàn bộ `apps/lms`: `7/7` file (`62/62` test).
- `StudentPreviewDialog` `MutationObserver`: RED (`14 passed | 1 failed` với `useEffect`), GREEN (`15/15` + `11/11` `lesson-materials.test.tsx`, `0` cảnh báo `act(...)`).
- `pnpm exec biome check .` (`2748` files), `pnpm check-types` (`14/14`), `pnpm build` (`7/7`), `pnpm test` (`15` packages + `5` root scripts) đều exit `0`.
- `class-shared-materials.spec.ts --repeat-each=5 --retries=0`: `5 passed (2.0m)`.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
