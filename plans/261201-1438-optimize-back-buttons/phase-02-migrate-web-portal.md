# Phase 2 — Migrate toàn bộ back button trong `apps/web`

## Overview
- **Goal:** Thay thế toàn bộ link/button quay lại nhỏ, mờ hoặc sai vị trí trong `apps/web` bằng `backButtonVariants` / `BackButtonIcon` / `BackButton`, xóa negative margin và ký tự `"← "`.
- **Files to Modify:**
  - `apps/web/src/routes/_auth/classes/$classId.tsx`
  - `apps/web/src/routes/_auth/students/$studentId.tsx`
  - `apps/web/src/routes/_auth/tuition/$invoiceId.tsx`
  - `apps/web/src/routes/_auth/grading/$attemptId.tsx`
  - `apps/web/src/routes/_auth/syllabus/$syllabusId.tsx`
  - `apps/web/src/routes/_auth/assignments/$assignmentId.tsx`
  - `apps/web/src/routes/_auth/assignments/packs/index.tsx`
  - `apps/web/src/routes/_auth/assignments/packs/$packId.tsx`
  - `apps/web/src/routes/_auth/assignments/new.tsx`
  - `apps/web/src/routes/_auth/assignments/preview.tsx`
  - `apps/web/src/routes/_auth/assignments/tests/new.tsx`
  - `apps/web/src/routes/_auth/assignments/tests/$id.tsx`
  - `apps/web/src/routes/_auth/assignments/tests/preview.tsx`
  - `apps/web/src/components/exam-import/exam-import-screen.tsx`
  - `apps/web/src/components/vocab/vocab-library-dialog.tsx`
  - `apps/web/src/components/class-detail/session-materials-modal.tsx`
  - `apps/web/src/routes/forgot-password.tsx`
  - `apps/web/src/components/verify-email-view.tsx`

## Tasks & Steps

### Task 2.1 — Migrate các route chi tiết chính và not-found cards trong `apps/web`
- **Goal:** Nâng cấp `classes/$classId`, `students/$studentId`, `tuition/$invoiceId`, `grading/$attemptId`, `syllabus/$syllabusId`, và `assignments/$assignmentId`.
- **Target files and symbols:**
  - `apps/web/src/routes/_auth/classes/$classId.tsx` (`Route` `notFoundComponent`, `ClassDetailRoute`)
  - `apps/web/src/routes/_auth/students/$studentId.tsx` (`Route` `notFoundComponent`, `StudentDetailRoute`)
  - `apps/web/src/routes/_auth/tuition/$invoiceId.tsx` (`Route` `notFoundComponent`, `InvoiceDetailContent`)
  - `apps/web/src/routes/_auth/grading/$attemptId.tsx` (`renderBackLink`, `GradingRoute` error card)
  - `apps/web/src/routes/_auth/syllabus/$syllabusId.tsx` (`Route` `notFoundComponent`, `SyllabusDetail`)
  - `apps/web/src/routes/_auth/assignments/$assignmentId.tsx` (`Route` `notFoundComponent`, `AssignmentDetailRoute`)
- **Steps:**
  1. `classes/$classId.tsx`: thay link header `Lớp học` (line 504) sang `backButtonVariants({ className: "mb-4" })` + `<BackButtonIcon />`, giữ nguyên chữ `"Lớp học"`; thay link not-found (line 120) sang `backButtonVariants({ className: "mt-4" })` + `<BackButtonIcon />Về danh sách lớp`; dọn import `ArrowLeft` nếu không còn dùng.
  2. `students/$studentId.tsx`: thay link header `← Học viên` (line 238) sang `backButtonVariants({ className: "mb-4" })` + `<BackButtonIcon />Học viên`; thay link not-found (line 77) sang `backButtonVariants({ className: "mt-4" })` + `<BackButtonIcon />Về danh sách học viên`.
  3. `tuition/$invoiceId.tsx`: thay link header (line 145) sang `backButtonVariants({ className: "mb-4" })` + `<BackButtonIcon />Doanh thu` (bỏ `-ml-1`); thay link not-found (line 51) sang `backButtonVariants({ className: "mt-4" })` + `<BackButtonIcon />Về Doanh thu`; cập nhật comment mô tả nếu còn nhắc `"← Doanh thu"`.
  4. `grading/$attemptId.tsx`: trong `renderBackLink` (5 nhánh, lines 69–129), đổi className thành `backButtonVariants({ className: "mb-4" })`, bỏ `"← "` và thêm `<BackButtonIcon />` trước `"Về học viên"`, `"Về hàng chờ chấm"`, `"Về lớp"`; ở error card (line 363), đổi sang `backButtonVariants({ className: "mt-4" })` + `<BackButtonIcon />Về danh sách lớp`.
  5. `syllabus/$syllabusId.tsx`: **dời** `<Link to="/syllabus">` từ `PageHead.action` lên trên `<PageHead>` (góc trên trái) với `backButtonVariants({ className: "mb-4" })` + `<BackButtonIcon />Giáo trình`; ở `notFoundComponent` (line 55), đổi sang `backButtonVariants({ className: "mt-4" })` + `<BackButtonIcon />Về danh sách syllabus`.
  6. `assignments/$assignmentId.tsx`: thêm `<Link to="/assignments" className={backButtonVariants({ className: "mb-4" })}><BackButtonIcon />Bài tập</Link>` phía trên `<Card>` ở main view (line 60); ở `notFoundComponent` (line 19), đổi sang `backButtonVariants({ className: "mt-4" })` + `<BackButtonIcon />Về danh sách bài tập`.
- **Success criteria:** Toàn bộ 6 route chi tiết dùng `backButtonVariants` + `<BackButtonIcon />`, không còn `-ml-*` hay `"← "`, `syllabus/$syllabusId` nút nằm trên trái, `assignments/$assignmentId` có nút quay lại.
- **Verify:** `pnpm --filter web check-types` exits 0.

### Task 2.2 — Migrate `assignments/packs/*` và 6 trang breadcrumb `assignments/*` + `exam-import-screen`
- **Goal:** Chuẩn hóa nút quay lại ở `packs/index`, `packs/$packId`, và nâng cấp link `"Bài tập"` trong `<nav aria-label="Breadcrumb">` mà không thêm Tab stop.
- **Target files and symbols:**
  - `apps/web/src/routes/_auth/assignments/packs/index.tsx`
  - `apps/web/src/routes/_auth/assignments/packs/$packId.tsx`
  - `apps/web/src/routes/_auth/assignments/new.tsx`
  - `apps/web/src/routes/_auth/assignments/preview.tsx`
  - `apps/web/src/routes/_auth/assignments/tests/new.tsx`
  - `apps/web/src/routes/_auth/assignments/tests/$id.tsx`
  - `apps/web/src/routes/_auth/assignments/tests/preview.tsx`
  - `apps/web/src/components/exam-import/exam-import-screen.tsx`
- **Steps:**
  1. `assignments/packs/index.tsx`: thay link `Bài tập` (line 193) sang `backButtonVariants({ className: "mb-4" })` + `<BackButtonIcon />Bài tập`; dọn import `ArrowLeft` / `buttonVariants` nếu thừa.
  2. `assignments/packs/$packId.tsx`: thay 3 link `Bộ đề tự học` (lines 333, 365, 397 — xóa `-ml-2` ở line 397) sang `backButtonVariants` + `<BackButtonIcon />`; thay nút mobile `Danh sách buổi` (line 614) sang `<BackButton type="button" onClick={() => setMobileShowDetail(false)} className="lg:hidden">Danh sách buổi ({filteredItems.length})</BackButton>`; giữ `ChevronLeft` cho `Buổi trước`.
  3. Trên 6 file breadcrumb (`assignments/new.tsx`, `assignments/preview.tsx`, `assignments/tests/new.tsx`, `assignments/tests/$id.tsx`, `assignments/tests/preview.tsx`, `exam-import-screen.tsx`): giữ nguyên `<nav aria-label="Breadcrumb">`, nâng cấp container lên `mb-4 flex flex-wrap items-center gap-2 text-muted-foreground text-sm`, style `<Link to="/assignments">` bên trong bằng `backButtonVariants()` + `<BackButtonIcon />Bài tập`.
  4. Riêng `assignments/preview.tsx`: nâng hit target cho `<button>` breadcrumb giữa (`Chỉnh sửa`/`Tạo mới`) thành `inline-flex min-h-10 items-center rounded-md px-2.5 text-foreground text-sm underline-offset-4 transition-colors hover:bg-accent hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none`.
  5. Riêng `assignments/tests/$id.tsx`: nâng cấp link `"Về trang Bài tập"` trong `notFoundComponent` thành `backButtonVariants({ className: "mt-4" })` + `<BackButtonIcon />Về trang Bài tập`.
- **Success criteria:** Breadcrumb giữ nguyên `aria-label="Breadcrumb"` và đúng 1 Tab stop ở `exam-import-screen.tsx`; các trang packs và breadcrumb compile sạch.
- **Verify:** `pnpm --filter web check-types` exits 0.

### Task 2.3 — Migrate modals và auth pages trong `apps/web`
- **Goal:** Nâng cấp nút quay lại trong `vocab-library-dialog`, `session-materials-modal`, `forgot-password`, và `verify-email-view`.
- **Target files and symbols:**
  - `apps/web/src/components/vocab/vocab-library-dialog.tsx`
  - `apps/web/src/components/class-detail/session-materials-modal.tsx`
  - `apps/web/src/routes/forgot-password.tsx`
  - `apps/web/src/components/verify-email-view.tsx`
- **Steps:**
  1. `vocab-library-dialog.tsx`: thay `<Button ... data-testid="vocab-library-back-btn">` thành `<BackButton size="compact" data-testid="vocab-library-back-btn" onClick={handleBackToCourses}>Quay lại danh sách khóa</BackButton>`.
  2. `session-materials-modal.tsx`: thay 2 nút `<Button variant="outline" size="sm" ...><ArrowLeft /> Quay lại</Button>` (lines 395, 408) thành `<BackButton size="compact" ...>Quay lại</BackButton>`; dọn import `ArrowLeft` nếu thừa.
  3. `routes/forgot-password.tsx`: thay link `Back to sign in` sang `backButtonVariants({ className: "w-full" })` + `<BackButtonIcon />Back to sign in`.
  4. `verify-email-view.tsx`: thay `<a href="/login">Back to sign in</a>` sang `<a href="/login" className={backButtonVariants()}><BackButtonIcon />Back to sign in</a>`.
- **Success criteria:** `web` typechecks clean và toàn bộ unit test `web` (trừ `grading/index.test.tsx` vốn đang assert `"← "` sẽ cập nhật ở Phase 5) pass.
- **Verify:** `pnpm --filter web check-types && pnpm --filter web test -- --exclude src/routes/_auth/grading/index.test.tsx` exits 0.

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
