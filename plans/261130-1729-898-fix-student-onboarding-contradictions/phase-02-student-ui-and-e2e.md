---
phase: 2
title: "Phase 2: Student Wizard UI, Tests & E2E POT"
status: pending
priority: P2
effort: "1h"
dependencies: [1]
---

# Phase 2: Student Wizard UI, Tests & E2E POT

## Goal
Chia sẻ `parseIeltsBand`, chặn mâu thuẫn trực quan + đạt chuẩn a11y/WCAG AA trên Step 1, Step 2, Step 5 của Onboarding Wizard, xử lý lỗi server an toàn và kiểm chứng qua unit test + E2E spec lẻ kèm ảnh POT.

## Files to Create / Modify
- Modify: `apps/student/src/lib/student-overview-selectors.ts`
- Modify: `apps/student/src/lib/repos/student.ts`
- Modify: `apps/student/src/components/onboarding/onboarding-steps.tsx`
- Modify: `apps/student/src/components/onboarding/onboarding-wizard.tsx`
- Modify: `apps/student/test/onboarding.test.tsx`
- Modify: `apps/e2e/specs/student-portal-onboarding.spec.ts`

## Tasks & Steps

### Task 2.1 — Chia sẻ `parseIeltsBand` & thêm `resolveOnboardingErrorMessage`
- Goal: Dùng chung `parseIeltsBand` từ `@teacher-os/api/onboarding-consistency` và map lỗi API onboarding an toàn ở `repos/student.ts`.
- Target files and symbols: `apps/student/src/lib/student-overview-selectors.ts`, `apps/student/src/lib/repos/student.ts` (`submitOnboarding`, `resolveOnboardingErrorMessage`).
- Steps:
  1. Re-export `parseIeltsBand`, `ParsedIeltsBand` từ `@teacher-os/api/onboarding-consistency` trong `student-overview-selectors.ts`; giữ nguyên `IELTS_LEVEL_RANGES`.
  2. Trong `submitOnboarding`, bật `useBodyErrorAsMessage: true`.
  3. Export `resolveOnboardingErrorMessage(error)` xử lý `isStudentOrgMismatchError`, `STUDENT_ERROR_CODES.ONBOARDING_CONTRADICTION`, và fallback tiếng Việt chung.
- Success criteria: `student-overview-selectors.test.ts` pass 100%.
- Verify: `pnpm --filter student exec vitest run src/lib/student-overview-selectors.test.ts` exits 0.

### Task 2.2 — Cập nhật `onboarding-steps.tsx` và `onboarding-wizard.tsx`
- Goal: Chặn mâu thuẫn live ở Step 1, disable các mục tiêu thấp hơn ngưỡng ở Step 2 (contrast ≥ 4.5:1, không `opacity-50`, bỏ `aria-pressed` khi disabled & chưa chọn), giữ stale target với `role="alert"` khi back-nav, kiểm phòng thủ Step 5 và gửi `entryScore: ""` khi xóa `initialEntryScore`.
- Target files and symbols: `apps/student/src/components/onboarding/onboarding-steps.tsx` (`CurrentLevelStep`, `TargetScoreStep`, `OnboardingSummary`), `apps/student/src/components/onboarding/onboarding-wizard.tsx` (`OnboardingWizard`).
- Steps:
  1. Thêm `consistencyError` + `aria-invalid`/`aria-describedby` + `role="alert"` box (`bg-destructive-soft`) vào `CurrentLevelStep`.
  2. Thêm `currentLevel`, `entryScore`, `consistencyError` vào `TargetScoreStep`, dùng `getOnboardingTargetConstraint`, render hint + `role="group"`, bỏ `aria-pressed` trên nút bị khóa chưa chọn, áp dụng style `border-border bg-muted text-muted-foreground` (disabled) và `border-destructive bg-destructive-soft text-foreground ring-1 ring-destructive` (stale selected invalid).
  3. Thêm `consistencyIssues` vào `OnboardingSummary`.
  4. Trong `OnboardingWizard`, tính `consistencyIssues`, cập nhật `isLevelStepValid`, `isTargetStepValid`, `hasAnyConsistencyError`, gửi `entryScore: ""` khi xóa trắng `initialEntryScore`, dùng `resolveOnboardingErrorMessage`.
- Success criteria: Không lỗi TypeScript ở `apps/student`.
- Verify: `pnpm --filter student check-types` exits 0.

### Task 2.3 — Cập nhật unit test `apps/student/test/onboarding.test.tsx`
- Goal: Kiểm chứng mọi luồng UI/validation/error mapping mới và giữ 100% test cũ pass.
- Target files and symbols: `apps/student/test/onboarding.test.tsx`.
- Steps:
  1. Thêm test cho case #898 Step 1, Step 2 disabled buttons + contrast classes (không `opacity-50`, không `aria-pressed` khi disabled chưa chọn), back-nav stale target, xóa trắng `initialEntryScore`, Communication CEFR, hợp lệ biên (`unsure`, `8.5 -> 8.0+`, cross-scale `B2`), và `resolveOnboardingErrorMessage`.
- Success criteria: Toàn bộ `apps/student` unit tests pass.
- Verify: `pnpm --filter student test` exits 0.

### Task 2.4 — Mở rộng E2E `student-portal-onboarding.spec.ts` & chụp ảnh POT
- Goal: Xác minh end-to-end luồng chặn #898 trên trình duyệt thật ở 3 viewport × Light/Dark + 320px reflow + keyboard focus + direct API 400, xuất ảnh POT vào `plans/reports/898-onboarding-*.png`.
- Target files and symbols: `apps/e2e/specs/student-portal-onboarding.spec.ts`.
- Steps:
  1. Bổ sung test case #898 vào `student-portal-onboarding.spec.ts` (không sửa các test cũ).
  2. Kiểm tra contrast nút disabled qua `assertButtonContrastAcrossThemesAndViewports`, 320px reflow qua `expectNoHorizontalOverflow`, keyboard focus `#entry-score`, và chụp ảnh POT khi `CAPTURE_POT_ISSUE === "898"`.
  3. Chỉ chạy spec lẻ này với port `8100–8105` (không chạy full E2E).
- Success criteria: Spec lẻ pass 100% và các file ảnh `plans/reports/898-onboarding-*.png` được tạo hợp lệ.
- Verify: `CAPTURE_POT_ISSUE=898 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e student-portal-onboarding.spec.ts` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.
