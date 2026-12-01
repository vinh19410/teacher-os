# Journal: Tối ưu kích thước và chuẩn hóa nút quay lại toàn hệ thống (#1123)

- **Date:** 2026-12-01 16:20 (Europe/London · business TZ `Asia/Ho_Chi_Minh`)
- **Issue:** [#1123](https://github.com/vinh19410/teacher-os/issues/1123)
- **Branch:** `vinh19410/fix-enlarge-back-buttons`
- **Plan:** `plans/261201-1438-optimize-back-buttons/plan.md`
- **Component:** `packages/ui`, `apps/web`, `apps/student`, `apps/admin`, `apps/lms`, `apps/e2e`, `DESIGN.md`
- **Status:** Ready for Beta PR (`develop`)

## Bối cảnh & Mục tiêu

Nhiều nút và liên kết quay lại trên 4 portal (`web`, `student`, `admin`, `lms`) sử dụng `<Link>` chữ trần, `Button size="sm"`/`h-8`, negative margin (`-ml-3`/`-ml-2`/`-ml-1`) hoặc tiền tố ký tự `"← "`, dẫn tới vùng chạm quá nhỏ (chủ yếu ~20–32px) và thiếu nhất quán. Ngoài ra, trang chi tiết giáo trình (`syllabus/$syllabusId`) đặt nút quay lại ở cuối chân trang, trang chi tiết bài tập (`assignments/$assignmentId`) chưa có nút quay lại, và `ShadowingLessonWorkspace` ẩn nhãn `"Quay lại"` trên màn hình nhỏ (`<640px`).

Mục tiêu: chuẩn hóa về một primitive dùng chung trong `@teacher-os/ui`, bảo đảm vùng chạm tối thiểu `>= 44px` trên mobile (`compact` `>= 40px`) và `>= 36–40px` trên desktop, dùng icon vector `aria-hidden="true"` thay cho tiền tố `"← "`, giữ nguyên Tab order tại các trang breadcrumb, và ghi nhận ngoại lệ có chủ đích so với snapshot tham chiếu `teacheros-design-v2@7a53fc0` trong `DESIGN.md`.

## Thay đổi đã thực hiện

1. **`packages/ui`:**
   - Thêm primitive `@teacher-os/ui/components/back-button` (`packages/ui/src/components/back-button.tsx` + `back-button.test.tsx`) xuất `backButtonVariants` (`default` `min-h-11 px-4 py-2 gap-2 sm:min-h-10`, `compact` `min-h-10 px-3 py-1.5 gap-1.5 sm:min-h-9`), `BackButtonIcon` (`<ArrowLeft aria-hidden="true" />`), và `BackButton` (nút `<button>` mặc định `type="button"`, `focus-visible:shadow-[var(--focus-ring)]`, `w-fit`, viền `border-input`; còn các `<Link>` / `<a>` dùng `backButtonVariants(...)` + `<BackButtonIcon />`).
   - Cập nhật `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx` dùng `<BackButton size="compact" onClick={onBack}>Quay lại</BackButton>` để luôn hiển thị nhãn trên mobile.
2. **Migration 4 portal:**
   - `apps/web` (18 file): migrate toàn bộ trang chi tiết, auth, dialog (`vocab-library-dialog`, `session-materials-modal`), 6 trang breadcrumb (giữ 0 Tab stop phát sinh), chuyển nút `"Giáo trình"` của `syllabus/$syllabusId` lên góc trên trái phía trên `PageHead`, và bổ sung nút `"Bài tập"` trên `assignments/$assignmentId`.
   - `apps/student` (17 file): migrate lớp học/buổi học, từ vựng/khóa học, học phí, runtime/review bài làm quiz, placement test và form auth (bao gồm `VerifyEmailView`); giữ `Thoát` ghost đủ chiều cao (`min-h-10 sm:min-h-9`) và bỏ `focus-visible:outline-hot`.
   - `apps/admin` (4 file) & `apps/lms` (3 file): migrate thư viện đề/gói, auth forms (`InvalidLinkView` xếp dọc sạch dấu `·`, `VerifyEmailView`), đồng thời chỉnh nút `Thử lại` bên cạnh `Thư viện đề` tại `library/tests/$testId.tsx` thành `flex flex-wrap items-center gap-2` + `variant="outline"`.
3. **Tests & Documentation:**
   - Cập nhật unit test `apps/student/src/routes/_auth/tuition/$invoiceId.test.tsx`, `apps/web/src/routes/_auth/grading/index.test.tsx`, 9 E2E specs (`admin-library-listening`, `admin-library-reading`, `invoice-detail`, `manual-student-and-trial-grading`, `student-row-detail`, `teacher-auto-graded-review`, `teacher-grade-submission`, `vocab-hub-suggestion`, `vocab-srs`) và comment `vocab-library-clone.spec.ts`.
   - Bổ sung quy ước `BackButton` và ngoại lệ so với `teacheros-design-v2@7a53fc0` vào `DESIGN.md`.

## Quyết định kỹ thuật & Đánh đổi

- **Primitive dùng chung `@teacher-os/ui/components/back-button` viền `border-input` thay vì sửa `buttonVariants` toàn cục:** tránh làm phình các button nội tuyến khác (pagination, bảng, dialog footer) đồng thời khóa nhất quán chiều cao, focus ring, icon `aria-hidden="true"`, và kiểu dáng cho cả `<button>` (`BackButton`) lẫn `<Link>`/`<a>` (`backButtonVariants` + `BackButtonIcon`) trên 4 portal.
- **Tách `default` và `compact`:** header dày hoặc màn hình quiz/học từ vựng ưu tiên tiết kiệm chiều dọc nhưng vẫn giữ `min-h-10` (40px) ở mobile và `min-h-9` (36px) ở desktop.
- **Giữ lại 2 comment lịch sử ở `apps/web/src/routes/_auth/classes/$classId.tsx:91,212` và cảnh báo pre-existing `PreviewDraft` ở `apps/web/src/routes/_auth/assignments/new.tsx:63`:** tránh chạm ngoài phạm vi trước khi mở PR.

## Kiểm chứng

- `pnpm exec biome check .`: pass (`0` errors, 2740 files trước khi hoàn tất sửa `apps/admin` và sẽ chạy lại sau khi chốt plan/journal).
- `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`: pass `14/14` tasks across 15 packages.
- Unit & CI scripts:
  - `@teacher-os/ui`: `35/35` files, `464/464` tests pass (bao gồm `5/5` trong `back-button.test.tsx`).
  - `web` (`--maxWorkers=2`): `234/234` files, `2749/2749` tests pass.
  - `student` (`--maxWorkers=2`): `85/85` files, `911/911` tests pass.
  - `admin`: `28/28` files, `258/258` tests pass (đã chạy lại sau chỉnh sửa `library/tests/$testId.tsx`).
  - `lms`: `7/7` files, `62/62` tests pass.
  - `server` (`VITEST_SKIP_SLOW=1 --maxWorkers=2`): `156` files pass + `test:ledger` (`9 passed + 1 expected fail`, exit 0); các workspace còn lại và 5 root CI scripts (`test:ci-workflow`, `test:topology-drift`, `test:devserver-watchdog`, `test:design-compare`, `test:discord-changelog`) pass.
- Targeted E2E (13 specs trên 4 batch, cổng `8100–8105`, `--workers=2`): `35/35` E2E tests pass.
- `design:compare` (`--side app`): `42` ảnh chụp, `0` lỗi; kiểm tra trực quan 3 viewport Light/Dark và lưu 9 ảnh POT tại `plans/reports/1123-back-buttons-*.png`.
- Local `code-reviewer`: `0 Critical`, `0 Important`, `3 Minor` (đã xử lý Minor #1 và re-verify `admin`).
