# Phase 3 — Migrate toàn bộ back button trong `apps/student`

## Overview
- **Goal:** Thay thế toàn bộ link/button quay lại nhỏ hoặc rời rạc trong `apps/student` bằng `@teacher-os/ui/components/back-button`.
- **Files to Modify:**
  - `apps/student/src/components/class/class-detail-view.tsx`
  - `apps/student/src/components/class/session-detail-view.tsx`
  - `apps/student/src/routes/_auth/practice/vocabulary/$deckId.tsx`
  - `apps/student/src/routes/_auth/practice/vocabulary/courses/$courseId.tsx`
  - `apps/student/src/routes/_auth/practice/vocabulary/courses/index.tsx`
  - `apps/student/src/routes/_auth/tuition/$invoiceId.tsx`
  - `apps/student/src/components/quiz/quiz-runtime-header.tsx`
  - `apps/student/src/components/quiz/quiz-route-pending.tsx`
  - `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`
  - `apps/student/src/components/quiz/attempt-review-error.tsx`
  - `apps/student/src/components/quiz/quiz-take-view.tsx`
  - `apps/student/src/components/vocab/vocab-session-view.tsx`
  - `apps/student/src/components/auth/forgot-password-form.tsx`
  - `apps/student/src/components/placement/placement-result-views.tsx`
  - `apps/student/src/components/placement/placement-test-runner.tsx`
  - `apps/student/src/routes/_auth/placement-test.tsx`

## Tasks & Steps

### Task 3.1 — Migrate lớp học, từ vựng và học phí học viên
- **Goal:** Nâng cấp back button ở trang chi tiết lớp, chi tiết buổi, các trang từ vựng, và chi tiết học phí học viên.
- **Target files and symbols:**
  - `apps/student/src/components/class/class-detail-view.tsx` (`BackHomeLink`)
  - `apps/student/src/components/class/session-detail-view.tsx` (`SessionDetailView`, `SessionNotFound`)
  - `apps/student/src/routes/_auth/practice/vocabulary/$deckId.tsx` (`VocabDeckDetailPage`)
  - `apps/student/src/routes/_auth/practice/vocabulary/courses/$courseId.tsx` (`VocabCourseLessonsView`)
  - `apps/student/src/routes/_auth/practice/vocabulary/courses/index.tsx` (`VocabCoursesCatalogView`)
  - `apps/student/src/routes/_auth/tuition/$invoiceId.tsx` (`BACK_LINK_CLS`, `StudentTuitionDetailView`)
- **Steps:**
  1. `class-detail-view.tsx` (`BackHomeLink`): thay `cn(buttonVariants({ variant: "ghost", size: "sm" }), "mb-2 -ml-3 text-muted-foreground")` + `<ArrowLeft />` bằng `backButtonVariants({ className: "mb-4" })` + `<BackButtonIcon />`; giữ nguyên `{children}`; xóa `-ml-3` và import `ArrowLeft` nếu thừa.
  2. `session-detail-view.tsx`: ở header (line 132), thay `cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-3 max-w-full text-muted-foreground")` + `<ArrowLeft />` bằng `backButtonVariants({ className: "min-w-0 max-w-full" })` + `<BackButtonIcon />` + `<span className="truncate">Quay lại {cls.name}</span>` (xóa `-ml-3`); ở `SessionNotFound` (line 477), dùng `backButtonVariants()` + `<BackButtonIcon />`.
  3. `practice/vocabulary/$deckId.tsx`: nhánh `notFound` (lines 63, 71) dùng `backButtonVariants()` + `<BackButtonIcon />`; 2 link trên header (lines 118, 127) thay `font-mono text-[11px] uppercase` và `"← "` bằng `backButtonVariants({ className: "mb-3" })` + `<BackButtonIcon />` (`Bài học trong khóa` / `Danh sách bộ từ`), giữ `data-testid="vocab-deck-back-link"`.
  4. `practice/vocabulary/courses/$courseId.tsx`: thay `"← Tất cả khóa học"` sang `backButtonVariants()` + `<BackButtonIcon />Tất cả khóa học`, giữ `data-testid="vocab-course-back-btn"`.
  5. `practice/vocabulary/courses/index.tsx`: thay `"← Từ vựng"` sang `backButtonVariants({ className: "mb-2" })` + `<BackButtonIcon />Từ vựng`, giữ `data-testid="vocab-courses-back-to-overview"`.
  6. `tuition/$invoiceId.tsx`: bỏ `BACK_LINK_CLS` (`font-mono text-[11px] uppercase`), dùng `backButtonVariants()` ở nhánh lỗi (line 154) và `backButtonVariants({ className: "mb-2" })` ở header (line 173), thay `"← Học phí"` bằng `<BackButtonIcon />Học phí`.
- **Success criteria:** Tất cả các trang trên dùng `backButtonVariants` + `<BackButtonIcon />`, không còn `text-[11px]`, `-ml-3`, hay `"← "`.
- **Verify:** `pnpm --filter student check-types` exits 0.

### Task 3.2 — Migrate sticky quiz headers, error views, và vocab session exit
- **Goal:** Nâng cấp nút `Thoát` / `Kết quả` trên các màn làm bài/xem bài, và `Về trang chủ` ở 2 error views.
- **Target files and symbols:**
  - `apps/student/src/components/quiz/quiz-runtime-header.tsx` (`QuizRuntimeHeader`)
  - `apps/student/src/components/quiz/quiz-route-pending.tsx` (`QuizRoutePending`)
  - `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`
  - `apps/student/src/components/quiz/attempt-review-error.tsx` (`AttemptReviewError`)
  - `apps/student/src/components/quiz/quiz-take-view.tsx` (`QuizLoadError`)
  - `apps/student/src/components/vocab/vocab-session-view.tsx` (`VocabSessionView`)
- **Steps:**
  1. `quiz-runtime-header.tsx`: thay `exitClassName` bằng `backButtonVariants({ size: "compact" })` và thêm `<BackButtonIcon />` trước `"Thoát"` ở cả 3 nhánh `exitTarget`.
  2. `quiz-route-pending.tsx`: thay `buttonVariants({ variant: "ghost" })` bằng `backButtonVariants({ size: "compact" })` + `<BackButtonIcon />Thoát`.
  3. `attempt/$attemptId.detail.tsx`: ở CẢ 2 sticky headers (shadowing line 140 và quiz line 392), dùng `px-2 sm:px-4` và inner flex `gap-1.5 sm:gap-2`; giữ nút `"Thoát"` là `ghost` nhưng nâng kích thước `cn(buttonVariants({ variant: "ghost" }), "min-h-10 shrink-0 px-2.5 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0 sm:min-h-9 sm:px-3")`; nâng nút `"Kết quả"` sang `backButtonVariants({ size: "compact" })` + `<BackButtonIcon />Kết quả` (xóa `focus-visible:outline-hot` và `"← "`, giữ `aria-label="Quay lại trang kết quả"`).
  4. `attempt-review-error.tsx` & `quiz-take-view.tsx` (`QuizLoadError`): thay `<a href="/student" className="text-primary text-sm ...">Về trang chủ</a>` bằng `<a href="/student" className={backButtonVariants({ className: "mt-2" })}><BackButtonIcon />Về trang chủ</a>`.
  5. `vocab-session-view.tsx`: thay `<Button ... data-testid="vocab-session-exit-btn">` thành `<BackButton size="compact" data-testid="vocab-session-exit-btn" onClick={() => setExitConfirmOpen(true)}>Thoát</BackButton>`.
- **Success criteria:** Sticky headers cân đối ở 320px/375px, không còn `focus-visible:outline-hot`, accessible name `"Thoát"` và `"Quay lại trang kết quả"` bảo toàn.
- **Verify:** `pnpm --filter student check-types` exits 0.

### Task 3.3 — Migrate auth forgot-password và gom 6 nút placement test
- **Goal:** Nâng cấp `forgot-password-form.tsx` và gom 6 chỗ copy-paste nút `"Về trang chủ"` trong `placement-*` về `backButtonVariants`.
- **Target files and symbols:**
  - `apps/student/src/components/auth/forgot-password-form.tsx`
  - `apps/student/src/components/placement/placement-result-views.tsx` (`PlacementUnavailableCard`, `PlacementExemptCard`, `PlacementPendingResultView`, `PlacementGradedResultView`)
  - `apps/student/src/components/placement/placement-test-runner.tsx`
  - `apps/student/src/routes/_auth/placement-test.tsx`
- **Steps:**
  1. `auth/forgot-password-form.tsx`: thay `<Link to="/login" ...>Quay lại đăng nhập</Link>` bằng `backButtonVariants({ className: "w-full" })` + `<BackButtonIcon />Quay lại đăng nhập`.
  2. `placement-result-views.tsx`: thay 4 `<Link to="/">` (`PlacementUnavailableCard`, `PlacementPendingResultView`, `PlacementGradedResultView` dùng `backButtonVariants()`; `PlacementExemptCard` cạnh `<Button>` dùng `backButtonVariants({ size: "compact" })`) + `<BackButtonIcon /><span>Về trang chủ</span>`.
  3. `placement-test-runner.tsx:609`: thay `<Link to="/">` cạnh `<Button size="lg">` bằng `backButtonVariants()` + `<BackButtonIcon /><span>Về trang chủ</span>`.
  4. `routes/_auth/placement-test.tsx:423`: thay `<Link to="/">` cạnh `<Button>` bằng `backButtonVariants({ size: "compact" })` + `<BackButtonIcon /><span>Về trang chủ</span>`.
  5. Dọn import `ArrowLeft` dư thừa trong các file placement nếu không còn chỗ dùng khác.
- **Success criteria:** Không còn nút `"Về trang chủ"` viết tay CSS trùng lặp ở placement; `student` typecheck và unit test (trừ `tuition/$invoiceId.test.tsx` cập nhật ở Phase 5) đều pass.
- **Verify:** `pnpm --filter student check-types && pnpm --filter student test -- --exclude src/routes/_auth/tuition/\$invoiceId.test.tsx` exits 0.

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
