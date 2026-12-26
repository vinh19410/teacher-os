# Phase 5 — Cập nhật Unit Tests, E2E Specs, và `DESIGN.md`

## Overview
- **Goal:** Đồng bộ toàn bộ 2 unit test files và 9 E2E spec files theo accessible name mới (không còn `"← "`, scope `main` ở 3 spec trùng sidebar), đồng thời ghi nhận quy ước `BackButton` vào `DESIGN.md`.
- **Files to Modify:**
  - `apps/student/src/routes/_auth/tuition/$invoiceId.test.tsx`
  - `apps/web/src/routes/_auth/grading/index.test.tsx`
  - `apps/e2e/specs/admin-library-listening.spec.ts`
  - `apps/e2e/specs/admin-library-reading.spec.ts`
  - `apps/e2e/specs/invoice-detail.spec.ts`
  - `apps/e2e/specs/manual-student-and-trial-grading.spec.ts`
  - `apps/e2e/specs/student-row-detail.spec.ts`
  - `apps/e2e/specs/teacher-auto-graded-review.spec.ts`
  - `apps/e2e/specs/teacher-grade-submission.spec.ts`
  - `apps/e2e/specs/vocab-hub-suggestion.spec.ts`
  - `apps/e2e/specs/vocab-srs.spec.ts`
  - `DESIGN.md`

## Tasks & Steps

### Task 5.1 — Cập nhật 2 unit test files và 9 E2E spec files
- **Goal:** Bỏ `"← "` khỏi các selector trong 2 unit tests và 9 E2E specs, đồng thời scope `page.getByRole("main")` ở 3 E2E specs trùng nhãn sidebar.
- **Target files and symbols:** 2 unit test files và 9 E2E spec files liệt kê ở Overview.
- **Steps:**
  1. `apps/student/src/routes/_auth/tuition/$invoiceId.test.tsx:193,210`: đổi `"← Học phí"` → `"Học phí"`.
  2. `apps/web/src/routes/_auth/grading/index.test.tsx:365,392,394,753,764,775`: đổi `"← Về hàng chờ chấm"` → `"Về hàng chờ chấm"`, `"← Về lớp"` → `"Về lớp"`, `"← Về học viên"` → `"Về học viên"`.
  3. 3 E2E specs trùng sidebar:
     - `admin-library-listening.spec.ts:99` → `page.getByRole("main").getByRole("link", { name: "Thư viện đề" }).click()`
     - `admin-library-reading.spec.ts:159` → `page.getByRole("main").getByRole("link", { name: "Thư viện đề" }).click()`
     - `invoice-detail.spec.ts:344,352` → `page.getByRole("main").getByRole("link", { name: "Doanh thu" }).click()`
  4. 6 E2E specs còn lại:
     - `manual-student-and-trial-grading.spec.ts:153` → `"Về hàng chờ chấm"`
     - `student-row-detail.spec.ts:42` → `"Về danh sách học viên"`
     - `teacher-auto-graded-review.spec.ts:231,271,283,328` → `"Về lớp"`, `"Về học viên"`, `"Về hàng chờ chấm"`
     - `teacher-grade-submission.spec.ts:289,553,570` → `"Về lớp"`, `"Về hàng chờ chấm"`
     - `vocab-hub-suggestion.spec.ts:430` → `"Danh sách bộ từ"`
     - `vocab-srs.spec.ts:467` → `"Danh sách bộ từ"`
- **Success criteria:** Quét `git grep -n "← "` trên `apps/{web,student,admin,lms}/src`, `packages/ui/src`, `apps/e2e/specs` chỉ còn `"← Tuần trước"` ở `schedule.tsx` / `schedule.test.tsx` (và comment lịch sử nếu có).
- **Verify:** `git grep -n "← " -- 'apps/web/src/**' 'apps/student/src/**' 'apps/admin/src/**' 'apps/lms/src/**' 'packages/ui/src/**' 'apps/e2e/specs/**'` không trả về back button nào.

### Task 5.2 — Cập nhật `DESIGN.md` và chạy toàn bộ local quality gates
- **Goal:** Ghi nhận quy ước `BackButton` và lệch có chủ đích so với design v2 vào `DESIGN.md`, rồi chạy format, lint, typecheck, và unit test toàn repo.
- **Target files and symbols:** `DESIGN.md` (mục `## Quy tắc component`).
- **Steps:**
  1. Đọc lại `DESIGN.md` đoạn `## Quy tắc component` và bổ sung quy ước ngắn gọn về `BackButton` / `backButtonVariants` (`@teacher-os/ui/components/back-button`): viền `border-input bg-background shadow-xs hover:bg-accent`, `default` (`min-h-11 sm:min-h-10`) cho đầu trang/not-found/auth, `compact` (`min-h-10 sm:min-h-9`) cho sticky header/modal, `<BackButtonIcon />` (`aria-hidden="true"`), vị trí góc trên trái phía trên `PageHead`, và ghi rõ đây là lệch có chủ đích so với design v2 để tối ưu vùng chạm trên mobile/desktop.
  2. Chạy `pnpm check:fix` nếu cần format, sau đó chạy `pnpm exec biome check . && pnpm check-types && pnpm test`.
- **Success criteria:** Toàn bộ `biome check .`, `check-types`, và `pnpm test` exit 0.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm test` exits 0.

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
