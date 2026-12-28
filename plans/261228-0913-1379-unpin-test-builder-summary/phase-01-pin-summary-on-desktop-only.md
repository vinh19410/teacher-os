---
phase: 1
title: "Ghim tóm tắt chỉ từ ngưỡng app"
status: completed
priority: P2
effort: "30m"
dependencies: []
---

# Phase 1: Ghim tóm tắt chỉ từ ngưỡng app

## Goal
Thẻ tóm tắt chỉ sticky khi grid có hai cột.

## Files to Create / Modify
- Create: `apps/e2e/specs/test-builder-summary-pin.spec.ts`
- Modify: `apps/web/src/components/assignment-tests/test-builder-shell.tsx`

## Tasks & Steps

Lệnh spec dùng ở cả hai task (gọi là SPEC):

`E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 ak host gate -- pnpm --filter e2e e2e test-builder-summary-pin`

### Task 1.1 — Tests Before
- Goal: có spec đo chồng lấn trên trang thật.
- Target files: `apps/e2e/specs/test-builder-summary-pin.spec.ts`.
- Steps:
  1. Đăng ký giáo viên bằng `signUpViaApi`, mở `/teacher/assignments/tests/new`.
  2. Ở 768×1024 và 375×812: cuộn từ đầu đến cuối từng nấc 60px; ở mỗi nấc, mép dưới thẻ tóm tắt không được thấp hơn mép trên của form (dung sai 1px). Sau đó kiểm tra `position: static`.
  3. Ở 1440×900: kiểm tra `position: sticky`, cuộn quá vị trí ban đầu của thẻ 60px, bắt buộc trang đã cuộn qua điểm bắt đầu ghim, rồi mép trên của thẻ phải cách viewport 24px (dung sai 1px).
- Success criteria: hai viewport hẹp báo chồng lấn, 1440 đạt.
- Verify: SPEC thoát khác 0; hai test hẹp hỏng ở assertion chồng lấn, test 1440 đạt. Nếu cả ba đạt là sai kỳ vọng.

### Task 1.2 — Refactor
- Goal: bỏ ghim khi còn một cột.
- Target files: `test-builder-shell.tsx`, `className` của `Card` đầu tiên trong grid.
- Steps: đổi `sticky top-6` thành `app:sticky app:top-6`; giữ nguyên các class còn lại.
- Success criteria: thẻ là `static` ở ≤ 920px, `sticky` ở ≥ 921px.
- Verify: SPEC thoát 0, 3 test đạt.

### Regression gate
- `pnpm exec biome check apps/web/src/components/assignment-tests apps/e2e/specs/test-builder-summary-pin.spec.ts` thoát 0.
- `pnpm check-types` thoát 0.
- `pnpm --filter web exec vitest run src/components/assignment-tests` thoát 0.

## Rủi ro và rollback
Chỉ đổi class CSS, không đụng dữ liệu hay API. Rollback bằng cách revert commit.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
