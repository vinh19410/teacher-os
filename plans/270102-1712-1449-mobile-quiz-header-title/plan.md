---
title: "Thu gọn nút thoát màn làm bài về icon trên điện thoại"
description: "Giữ tiêu đề đề thi hiển thị đầy đủ ở 375px bằng cách thu gọn nút quay lại trong thanh đầu màn làm bài về ô vuông 40×40 chỉ hiện mũi tên dưới sm, giữ nguyên accessible name và parity học viên–giáo viên."
status: completed
priority: P2
issue: 1449
effort: "2h"
branch: fix/1449-mobile-quiz-header-title
tags: [bugfix, ui, student, web]
created: 2027-01-02
---

# Thu gọn nút thoát màn làm bài về icon trên điện thoại (#1449)

## Outcome

Ở màn làm bài của học viên và bản xem trước toàn màn hình của giáo viên trên điện thoại (375px), nút thoát không còn chiếm gần nửa thanh đầu nên tên đề mẫu «Nghe điền từ: Trái cây lạ» hiển thị trọn vẹn; nút thoát giữ vùng chạm tối thiểu 40×40px và accessible name đầy đủ, từ 640px (`sm`) trở lên giữ nguyên nút có chữ một dòng.

## Root Cause

Tại `origin/develop` (`7e7c343e`), cả `apps/student/src/components/quiz/quiz-runtime-header.tsx` lẫn `apps/web/src/components/assignments/student-take-preview.tsx` đều truyền `backButtonVariants({ size: "compact" })` kèm chữ trần `"Danh sách bài tập"` (~176px, `shrink-0`) vào `QuizRuntimeHeaderBar` (`packages/ui/src/components/quiz/quiz-runtime-header-bar.tsx`). Ở 375px (bề rộng trong 359px), cụm phải (`Đã lưu` + `Nộp bài` ≈ 120px) và các khoảng cách khiến `<h1>` chỉ còn ~51px nên bị cắt còn «Nghe …». Ngoài ra, `dueText` ở `quiz-runtime-header-bar.tsx` thiếu `truncate`, gây tràn đè ~27–29px lên cụm phải ở 320px khi có `QuizTimerBadge` hoặc `ThemeToggle`.

## Advisor Scope Lock

- **Locked Scope:**
  1. `packages/ui/src/components/quiz/quiz-runtime-header-bar.tsx`: export `quizRuntimeExitClassName()` + `QuizRuntimeExitContent`, cập nhật JSDoc `exitControl`, thêm `truncate` vào `dueText`.
  2. `apps/student/src/components/quiz/quiz-runtime-header.tsx`: áp dụng `quizRuntimeExitClassName()` + `<QuizRuntimeExitContent label={exitLabel} />` cho **cả 6 nhánh** của `renderExitControl()`.
  3. `apps/web/src/components/assignments/student-take-preview.tsx`: áp dụng `quizRuntimeExitClassName()` + `<QuizRuntimeExitContent label="Danh sách bài tập" />` cho `exitControl` trong `PreviewSession` (khớp DOM/CSS tuyệt đối với học viên theo #1419).
  4. `DESIGN.md`: bổ sung 1 câu quy ước #1449 cho nút thoát trong `QuizRuntimeHeaderBar`.
  5. Unit tests: `packages/ui/src/components/quiz/quiz-runtime-header-bar.test.tsx` (mới), `apps/student/test/quiz-navigator.test.tsx` (đủ 6 nhánh), `apps/web/src/components/assignments/student-take-preview.test.tsx`.
  6. Kiểm chứng E2E lẻ (`assignment-preview-parity.spec.ts`), đo Chromium thật (`375×812`, `320×568`, `640×812`, `768×1024`, `1440×900`), `pnpm design:compare`, và 12 ảnh POT trong `plans/reports/1449-*.png`.
- **Explicit Non-Goals:**
  - Không sửa `packages/ui/src/components/back-button.tsx`.
  - Không sửa `student-preview-bar` (`student-take-preview.tsx:153`).
  - Không chạm `apps/student/src/components/quiz/quiz-route-pending.tsx` (không import `quiz-runtime-header-bar.tsx` từ đây vì Tooltip kéo nặng main bundle `t=0ms`) hay `$attemptId.detail.tsx`.
  - Không tăng `package.json` version, không sửa `CHANGELOG.md`.
  - Không chạy full E2E ở local.

## Advisory Receipts

- **Investigation & Design Scope Lock:** `kongming` returned **GO** — tightened 3 points: add `truncate` to `dueText` for 320px overlap, wait for `save-state="saved"` before measuring/capturing `h1` at 375px, update `exitControl` JSDoc + 1 line in `DESIGN.md`.

## Red-Team Review Summary

- **Assumptions:** `origin/develop` confirmed at `7e7c343e`; `tailwind-merge@3.6.0` and `tailwindcss@4.3.3` cascade verified (`sm:whitespace-nowrap` overrides `sm:not-sr-only`'s `white-space: normal`).
- **Failure Modes:** Measuring `375px` while `save-state="saving"` (`"Đang lưu…"`) clips title by 3px → explicitly wait for `save-state="saved"`. Missing 1 of 6 `<Link>` branches in `renderExitControl()` breaks pre-answer parity → unit test asserts all 6 branches.
- **Scope:** Zero new files outside the test file; `back-button.tsx`, `student-preview-bar`, `quiz-route-pending.tsx`, `$attemptId.detail.tsx` stay untouched.
- **Security:** No auth/data/API changes, no user input rendered unsafely, no secrets in reports or screenshots.

## Acceptance Criteria

- [x] Ở 375px (`save-state="saved"`), tên đề mẫu «Nghe điền từ: Trái cây lạ» hiện đủ (`h1.scrollWidth <= h1.clientWidth`) ở cả học viên lẫn xem trước giáo viên.
- [x] Nút quay lại cao và rộng tối thiểu 40px ở mobile, tên truy cập vẫn là nhãn đầy đủ.
- [x] Mọi nhánh đích quay lại trong `renderExitControl` (đủ 6 nhánh) đều áp dụng.
- [x] Từ 640px trở lên giữ nguyên nút có chữ một dòng (`whitespace-nowrap`, cao `36px`).
- [x] Chụp 1440×900, 768×1024 và 375×812, cả sáng và tối, cho cả màn học viên và bản xem trước giáo viên theo `REVIEW.md`.

## Phases

- [Phase 01: Tests & Implementation](phase-01-tests-and-implementation.md)
- [Phase 02: Verification & POT](phase-02-verification-and-pot.md)
- [Phase 03: Review, Ship & Merge](phase-03-review-ship-merge.md)
