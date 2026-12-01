---
phase: 2
title: "Phase 2: E2E Regression, Design Compare, Review & Beta Ship"
status: pending
priority: P1
effort: "1h"
dependencies: [1]
---

# Phase 2: E2E Regression, Design Compare, Review & Beta Ship

## Goal

Khóa hồi quy WCAG contrast (t=0ms và sau 200ms settle) cùng mobile auto-scroll bằng E2E spec lẻ và `design:compare`, chụp và kiểm tra trực quan 6 ảnh POT, hoàn tất review/ship/merge vào `develop` và hội tụ CI + Deploy Staging.

## Files to Create / Modify

- Modify: `apps/e2e/specs/student-placement-test.spec.ts`
- Create: `plans/reports/782-placement-tabs-*.png` (6 ảnh POT: 3 viewport × light/dark)
- Modify: `CHANGELOG.md`
- Create: `plans/journals/2026-12-01-fix-student-placement-tab-dark-contrast-782.md`

## Tasks & Steps

### Task 2.1 — Bổ sung E2E contrast & scroll regression và chụp 6 ảnh POT
- **Goal:** Đảm bảo tab active `5. Speaking` đạt tương phản chữ/nền `>= 4.5:1` và viền/track `>= 3.0:1` ngay ở frame `0ms` lẫn sau `200ms`, tự cuộn vào viewport ở mobile `375×812` & `320×568`, hiển thị `:focus-visible` khi điều hướng bàn phím, và xuất đúng 6 ảnh POT.
- **Target files and symbols:**
  - `apps/e2e/specs/student-placement-test.spec.ts` (helper đo contrast composite theo canvas 1×1 + test Speaking `#780`)
- **Steps:**
  1. Thêm helper đo composite contrast (tái dùng kỹ thuật 1×1 canvas + ancestor chain từ `student-portal-onboarding.spec.ts:34-125`), tính `textContrast` (chữ vs nền tab composite) và `borderContrast` (`borderTopColor` vs nền `tablist` composite).
  2. Trong test Speaking, đặt toàn bộ kiểm tra tab `#782` + chụp 6 ảnh POT ngay sau `await expect(speakingStep).toBeVisible()` (khoảng dòng 777, **trước** khi bấm `Bắt đầu làm bài Speaking` để không đụng đồng hồ đếm ngược 20s của `s-01`). Không dùng `expect.poll` cho kiểm tra `0ms`: ngay trong một `evaluate` sau `classList.add("dark")` tại `1440×900`, đo đồng bộ và assert `textContrast >= 4.5` và `borderContrast >= 3.0`; sau đó `waitForTimeout(200)` rồi đo lại và assert tương tự ở steady-state.
  3. Kiểm tra trên `375×812` và `320×568` bằng `await expect.poll(...)` rằng tab active `placement-tab-speaking` nằm trọn trong scrollport của `tablist` (`tabRect.left >= listRect.left - 1 && tabRect.right <= listRect.right + 1`) và không tràn ngang trang; kiểm tra `:focus-visible` bằng cách focus `placement-tab-writing` rồi bấm `studentPage.keyboard.press("Tab")` sang `placement-tab-speaking` và assert `matches(":focus-visible")` cùng `boxShadow !== "none"`.
  4. Chặn hai nhánh `readingPotIssue` / `potIssue` cũ khi `=== "782"` để `CAPTURE_POT_ISSUE=782` chỉ sinh đúng 6 ảnh `plans/reports/782-placement-tabs-{desktop-1440x900,tablet-768x1024,mobile-375x812}-{light,dark}.png` (chờ `200ms` sau `classList.add("dark")` trước khi chụp dark; trả lại light mode + viewport desktop sau khi chụp; đồng thời thêm `waitForTimeout(200)` cho nhánh `#780` cũ ở dòng 850).
<!-- Updated: Red-Team #2/#3/#4/#6 - Run #782 checks/POT before 20s timer, guard CAPTURE_POT_ISSUE=782, poll scrollport rAF/smooth settle, and test :focus-visible via Tab -->
- **Success criteria:** Spec lẻ `student-placement-test.spec.ts` pass 100%, không tràn ngang, đúng 6 ảnh POT sắc nét và chữ `5. Speaking` đọc rõ ở cả 3 viewport light/dark.
- **Verify:**
  - `CAPTURE_POT_ISSUE=782 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/student-placement-test.spec.ts` exit 0.
  - Đọc trực tiếp 6 file ảnh `plans/reports/782-placement-tabs-*.png` để kiểm tra thị giác.

### Task 2.2 — Chạy `design:compare` cho `s-class-detail` và kiểm tra lint/typecheck
- **Goal:** Xác minh thay đổi trong `apps/student/src/components/ui/tabs.tsx` không gây hồi quy hiển thị trên trang chi tiết lớp học viên mà không làm bẩn ảnh baseline trong git.
- **Target files and symbols:**
  - Không sửa file đích; kiểm tra `git status` sạch các file ngoài phạm vi sau khi chạy.
- **Steps:**
  1. Chạy `pnpm design:compare --screens s-class-detail --side app` (không dùng `--` thừa vì `harness-lib.mjs` ném lỗi `cờ không hợp lệ: --`, dùng `--side app` để tránh ghi đè 6 PNG baseline tracked và tránh phụ thuộc clone `teacheros-design-v2`).
  2. Chạy `pnpm exec biome check .` và `pnpm check-types`.
- **Success criteria:** `design:compare` exit 0, `biome check .` và `check-types` exit 0, không làm bẩn các file PNG baseline trong `plans/261020-1446-378-redesign-design-v2/screenshots/s-class-detail/`.
<!-- Updated: Red-Team #1/#2 - Fix pnpm design:compare CLI args and use --side app to keep tracked baseline PNGs clean -->
- **Verify:** Cả 3 lệnh trên đều exit 0.

### Task 2.3 — Local Code Review, Ship Beta PR, Review/Merge PR, CI Convergence & POT
- **Goal:** Hoàn tất 2-pass isolated code review, checkpoint Kongming, ghi `CHANGELOG.md` + journal, mở PR tới `develop`, review/fix/reply, merge PR, chờ CI + Deploy Staging xanh và đăng POT lên issue #782.
- **Target files and symbols:**
  - `CHANGELOG.md`
  - `plans/journals/2026-12-01-fix-student-placement-tab-dark-contrast-782.md`
  - `plans/261201-0815-782-fix-student-active-placement-test-tab-contrast/`
- **Steps:**
  1. Spawn fresh-context `code-reviewer` cho `git diff origin/develop`; sửa mọi phát hiện Critical/Important và re-verify; xin Kongming Checkpoint 3 & 4 (`GO`).
  2. Đồng bộ `origin/develop`, cập nhật `CHANGELOG.md` (không tăng version `package.json`), viết journal qua `journal-writer`, cập nhật `ak plan update <id> --status completed`.
  3. Commit các file thuộc phạm vi (không chứa secret) và push lên `origin`, mở PR vào `develop` với đủ 7 mục tiếng Việt và ảnh POT theo commit SHA.
  4. Chờ PR checks xanh, chạy PR review/reply/Kongming post-PR gate, gắn nhãn `ready to ship beta`, merge vào `develop`, theo dõi mọi run CI + Deploy Staging trên `develop` tới khi xanh, chạy `ak plan close <id>`, và đăng comment POT lên #782 kèm xác minh link ảnh.
- **Success criteria:** PR đã merge vào `develop`, mọi workflow CI + Deploy Staging trên merge commit xanh, plan đã close trong index, và comment POT hiển thị đầy đủ trên #782.
- **Verify:** `gh pr view <pr> --json state,mergeCommit`, `gh run list --branch develop --commit <merge-sha>`, và `gh issue view 782 --json comments` xác nhận hoàn tất xanh.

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
