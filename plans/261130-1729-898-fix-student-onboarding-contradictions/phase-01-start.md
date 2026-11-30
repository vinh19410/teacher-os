---
phase: 1
title: "Phase 1: API Consistency Module, Contracts & Server Route"
status: pending
priority: P2
effort: "1h"
dependencies: []
---

# Phase 1: API Consistency Module, Contracts & Server Route

## Goal
Xây dựng module kiểm tra nhất quán dùng chung tại `@teacher-os/api`, cập nhật contract `studentOnboardingPayloadSchema` / `STUDENT_ERROR_CODES` và ép kiểm tra nhất quán (kèm xử lý `effectiveEntryScore`) trên `POST /api/student/onboarding`.

## Files to Create / Modify
- Create: `packages/api/src/onboarding-consistency.ts`
- Create: `packages/api/src/onboarding-consistency.test.ts`
- Modify: `packages/api/src/contracts.ts`
- Modify: `apps/server/src/routes/student.ts`
- Modify: `apps/server/src/student.test.ts`

## Tasks & Steps

### Task 1.1 — Viết unit test TDD (Red phase) cho `onboarding-consistency.ts`
- Goal: Tạo bộ test `packages/api/src/onboarding-consistency.test.ts` phủ parser IELTS/CEFR, Rule 1/2/3, và `getOnboardingTargetConstraint`.
- Target files and symbols: `packages/api/src/onboarding-consistency.test.ts`.
- Steps:
  1. Tạo `packages/api/src/onboarding-consistency.test.ts` import `parseIeltsBand`, `parseCefrLevel`, `validateOnboardingConsistency`, `getOnboardingTargetConstraint` từ `./onboarding-consistency`, cùng `studentOnboardingStructureSchema`, `studentOnboardingPayloadSchema` từ `./contracts`.
  2. Viết test cho `parseIeltsBand` (`.`, `,`, `+`, `trở lên`, tiền/hậu tố `IELTS`/`Band`, reject TOEIC/CEFR/out-of-range/step != 0.5/khoảng điểm).
  3. Viết test cho `parseCefrLevel` (`Pre-A1..C2`, `+` giới hạn `Math.min(rank+1, 6)`, `trở lên` mở tới `6`, reject chuỗi ghép/IELTS/TOEIC).
  4. Viết test cho `validateOnboardingConsistency` (case #898 `beginner + "7" + "5.0"`, biên IELTS & Communication, `unsure`, `target === entry`, `8.5/9.0 -> 8.0+`, cross-scale `B2` trên IELTS) và `getOnboardingTargetConstraint`.
- Success criteria: File test tồn tại và sẵn sàng chạy bước red.
- Verify: `pnpm --filter @teacher-os/api exec vitest run src/onboarding-consistency.test.ts` exits non-zero (missing module `./onboarding-consistency`).

### Task 1.2 — Tạo module `packages/api/src/onboarding-consistency.ts`
- Goal: Implement logic parse và kiểm tra nhất quán cho IELTS & Communication (Green phase).
- Target files and symbols: `packages/api/src/onboarding-consistency.ts` (`parseIeltsBand`, `parseCefrLevel`, `validateOnboardingConsistency`, `getOnboardingTargetConstraint`).
- Steps:
  1. Chỉ dùng `import type { CurrentLevelOption, ExamInterest } from "./contracts";` để không tạo vòng lặp runtime.
  2. Implement `parseIeltsBand` hỗ trợ `[0, 9]` bước `0.5`, `.` và `,`, `+` và `trở lên`, reject `NON_IELTS_SCALE_RE`.
  3. Implement `parseCefrLevel` (`Pre-A1=0..C2=6`), phân biệt `+` (`maxRank = Math.min(rank + 1, 6)`) với `trở lên` (`maxRank = 6`), reject IELTS/TOEIC/Band.
  4. Implement `validateOnboardingConsistency` đánh giá đủ cả 3 rule (`LEVEL_ENTRY_SCORE_MISMATCH`, `TARGET_BELOW_ENTRY_SCORE`, `TARGET_BELOW_CURRENT_LEVEL`) không return sớm.
  5. Implement `getOnboardingTargetConstraint` tính `minTargetScore`, `reason`, `hintMessage`, `isAllowed`.
- Success criteria: Mọi test trong `onboarding-consistency.test.ts` đạt yêu cầu.
- Verify: `pnpm --filter @teacher-os/api exec vitest run src/onboarding-consistency.test.ts` exits 0 (trừ assertion schema nếu Task 1.3 chưa chạy — chạy lại ngay sau Task 1.3).

### Task 1.3 — Cập nhật `packages/api/src/contracts.ts`
- Goal: Thêm `STUDENT_ERROR_CODES.ONBOARDING_CONTRADICTION`, re-export `onboarding-consistency`, tách `studentOnboardingStructureSchema` khỏi `studentOnboardingPayloadSchema`.
- Target files and symbols: `packages/api/src/contracts.ts` (`STUDENT_ERROR_CODES`, `studentOnboardingStructureSchema`, `studentOnboardingPayloadSchema`).
- Steps:
  1. Thêm `ONBOARDING_CONTRADICTION: "STUDENT_ONBOARDING_CONTRADICTION"` vào `STUDENT_ERROR_CODES`.
  2. Import `validateOnboardingConsistency` từ `./onboarding-consistency` và `export * from "./onboarding-consistency";`.
  3. Tách `studentOnboardingStructureSchema` (chỉ kiểm cấu trúc + `getTargetScoreOptions`) và compose `studentOnboardingPayloadSchema` gọi `validateOnboardingConsistency`.
- Success criteria: Toàn bộ package `@teacher-os/api` pass test và typecheck.
- Verify: `pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/api check-types` exits 0.

### Task 1.4 — Cập nhật server route `POST /api/student/onboarding` & integration tests
- Goal: Tách lỗi cấu trúc (`{ error: "invalid body" }`) vs lỗi nhất quán (`{ error, code: "STUDENT_ONBOARDING_CONTRADICTION", issues }`), và xử lý `effectiveEntryScore` khi `entryScore` là `undefined` vs `""`.
- Target files and symbols: `apps/server/src/routes/student.ts` (`POST /onboarding`), `apps/server/src/student.test.ts`.
- Steps:
  1. Trong `apps/server/src/routes/student.ts`, validate bằng `studentOnboardingStructureSchema.safeParse(raw)` → fail trả 400 `{ error: "invalid body" }`.
  2. Tính `hasExplicitEntryScore`, `nextEntryScore`, `effectiveEntryScore`; chạy `validateOnboardingConsistency` trên `effectiveEntryScore` → lỗi trả 400 `{ error, code: STUDENT_ERROR_CODES.ONBOARDING_CONTRADICTION, issues }`.
  3. Update DB `entryScore` chỉ khi `hasExplicitEntryScore` (`""` → `null`).
  4. Trong `apps/server/src/student.test.ts`, sửa fixture dòng 1205 (`upper-intermediate` + `C1`) và thêm đầy đủ test case #898, boundary IELTS/Communication, `entryScore: ""` xóa điểm cũ, omit `entryScore` không vượt qua kiểm tra khi DB đã có `7.0`.
- Success criteria: Tất cả test server pass, hợp đồng lỗi cũ không vỡ.
- Verify: `pnpm --filter server exec vitest run src/student.test.ts` exits 0.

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
