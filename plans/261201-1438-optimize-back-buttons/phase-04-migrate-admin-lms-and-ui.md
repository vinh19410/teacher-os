# Phase 4 — Migrate `apps/admin`, `apps/lms`, và `packages/ui` (`ShadowingLessonWorkspace`)

## Overview
- **Goal:** Chuẩn hóa toàn bộ nút/link quay lại trong `apps/admin`, `apps/lms`, và component dùng chung `ShadowingLessonWorkspace` trong `packages/ui`.
- **Files to Modify:**
  - `apps/admin/src/routes/_auth/library/packs.tsx`
  - `apps/admin/src/routes/_auth/library/tests/$testId.tsx`
  - `apps/admin/src/routes/_auth/library/tests/new.tsx`
  - `apps/admin/src/components/auth/forgot-password-form.tsx`
  - `apps/lms/src/components/auth/forgot-password-form.tsx`
  - `apps/lms/src/components/auth/reset-password-form.tsx`
  - `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx`

## Tasks & Steps

### Task 4.1 — Migrate `apps/admin` library & auth
- **Goal:** Nâng cấp các nút quay lại trong `library/packs.tsx`, `library/tests/$testId.tsx`, `library/tests/new.tsx`, và `forgot-password-form.tsx`.
- **Target files and symbols:**
  - `apps/admin/src/routes/_auth/library/packs.tsx`
  - `apps/admin/src/routes/_auth/library/tests/$testId.tsx`
  - `apps/admin/src/routes/_auth/library/tests/new.tsx`
  - `apps/admin/src/components/auth/forgot-password-form.tsx`
- **Steps:**
  1. `library/packs.tsx:227`: thay `buttonVariants({ variant: "ghost", size: "sm", className: "mb-3 gap-1.5" })` + `<ArrowLeft />` bằng `backButtonVariants({ className: "mb-4" })` + `<BackButtonIcon />Thư viện đề`; xóa import `ArrowLeft` nếu không còn dùng.
  2. `library/tests/$testId.tsx`: nhánh error (line 476, cạnh nút `Thử lại`) dùng `backButtonVariants({ size: "compact" })` + `<BackButtonIcon />Thư viện đề`; header chính (line 509) dùng `backButtonVariants({ className: "mb-3" })` + `<BackButtonIcon />Thư viện đề`.
  3. `library/tests/new.tsx:84`: dùng `backButtonVariants({ className: "mb-3" })` + `<BackButtonIcon />Thư viện đề`.
  4. `auth/forgot-password-form.tsx:114`: dùng `backButtonVariants({ className: "w-full" })` + `<BackButtonIcon />Quay lại đăng nhập`.
- **Success criteria:** `apps/admin` không còn link `"← Thư viện đề"` hay bare text `"Quay lại đăng nhập"`, typecheck và test xanh.
- **Verify:** `pnpm --filter admin check-types && pnpm --filter admin test` exits 0.

### Task 4.2 — Migrate `apps/lms` auth forms và `ShadowingLessonWorkspace`
- **Goal:** Nâng cấp auth back links trong `apps/lms` và nút `Quay lại` của `ShadowingLessonWorkspace` (sửa lỗi mất accessible name trên mobile).
- **Target files and symbols:**
  - `apps/lms/src/components/auth/forgot-password-form.tsx`
  - `apps/lms/src/components/auth/reset-password-form.tsx` (`InvalidLinkView`, `ResetPasswordForm`)
  - `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx` (`ShadowingLessonWorkspace`)
- **Steps:**
  1. `apps/lms/src/components/auth/forgot-password-form.tsx:114`: dùng `backButtonVariants({ className: "w-full" })` + `<BackButtonIcon />Quay lại đăng nhập`.
  2. `apps/lms/src/components/auth/reset-password-form.tsx`: trong `InvalidLinkView` (lines 34–44), đổi container thành `<div className="flex flex-col items-center gap-3 text-sm">`, bỏ dấu `·` ngăn cách, và đặt `<Link to="/login" className={backButtonVariants({ className: "w-full" })}><BackButtonIcon />Quay lại đăng nhập</Link>`; ở nhánh `done` (line 95) và form footer (line 176), dùng cùng `backButtonVariants({ className: "w-full" })` + `<BackButtonIcon />Quay lại đăng nhập`.
  3. `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx:534-545`: thay `<Button type="button" variant="ghost" size="sm" onClick={onBack} className="shrink-0"><ArrowLeft className="size-4" /><span className="hidden sm:inline">Quay lại</span></Button>` bằng `<BackButton size="compact" onClick={onBack}>Quay lại</BackButton>` (luôn hiển thị `"Quay lại"` cả trên mobile `<640px`).
- **Success criteria:** `apps/lms` và `@teacher-os/ui` typecheck và test pass 100%.
- **Verify:** `pnpm --filter lms check-types && pnpm --filter lms test && pnpm --filter @teacher-os/ui check-types && pnpm --filter @teacher-os/ui test` exits 0.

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
