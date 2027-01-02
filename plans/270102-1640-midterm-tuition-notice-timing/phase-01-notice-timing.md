# Phase 1: Thời điểm hiện cảnh báo

## Task 1.1: Test đỏ
- Goal: có test mô tả thời điểm hiện cảnh báo.
- Target files: `apps/student/src/lib/locked-session.test.ts` (mới); `apps/student/src/components/class/class-lesson-list.test.tsx`, khối `with the second stage locked`.
- Steps: viết test cho quy tắc 1–5 trong `plan.md`; một test ở component cho trước và sau giờ kết thúc.
- Success criteria: test mới thất bại vì hàm chưa có.
- Verify: `pnpm --filter student exec vitest run src/lib/locked-session.test.ts` exits non-zero; pass là sai.

## Task 1.2: Hàm và chỗ dùng
- Goal: cảnh báo hiện đúng thời điểm.
- Target files: `apps/student/src/lib/locked-session.ts` (`isMilestoneNoticeDue(lessons, now, isPaused)`); `class-lesson-list.tsx` thay `lessons.some(isLockedSession)`.
- Steps: thêm hàm theo quy tắc; thay điều kiện hiển thị bằng `isMilestoneNoticeDue(lessons, now, isPaused)`.
- Success criteria: trước giờ kết thúc không có `milestone-locked-notice`, sau đó thì có.
- Verify: `pnpm --filter student exec vitest run src/lib/locked-session.test.ts src/components/class` exits 0.

## Task 1.3: E2E, tài liệu và gate
- Goal: spec thật phủ cả hai trạng thái; tài liệu khớp hành vi.
- Target files: `apps/e2e/specs/milestone-two-lock.spec.ts`, `AGENTS.md` (mục #1442), `CHANGELOG.md`.
- Steps: thêm một buổi trước giữa kỳ vào lớp của spec; kiểm không có cảnh báo khi buổi đó chưa tới, rồi dời buổi đó về hôm qua và kiểm có cảnh báo.
- Success criteria: spec đạt; ảnh 3 cỡ màn hình cho hai trạng thái.
- Verify: `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e milestone-two-lock` exits 0; `pnpm exec biome check .` và `pnpm --filter student check-types` exit 0.

## Rollback
Revert commit. Không có migration, không đổi API.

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
