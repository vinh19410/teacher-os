# Phase 5: Docs Sync, Local Gates, E2E Spec, Review, and POT

## Goal

Cập nhật tài liệu kiến trúc/vận hành/README, vượt toàn bộ gate chất lượng local (`biome`, `check-types`, `pnpm test`), chạy spec E2E lẻ `zoom-meeting.spec.ts` kèm chụp POT, hoàn tất review/ship/merge beta vào `develop`, theo dõi CI staging xanh và đăng POT lên issue #1016.

## Files to Create or Modify

- `README.md`
- `docs/system-architecture.md`
- `docs/production-release-runbook.md`
- `apps/e2e/src/boot.ts`
- `apps/e2e/specs/zoom-meeting.spec.ts`
- `plans/reports/1016-*.png`

## Tasks & Steps

### Task 5.1 — Sync documentation (`README.md`, `docs/system-architecture.md`, `docs/production-release-runbook.md`)
- **Goal:** Ghi nhận Workers Paid, giới hạn runtime/lease/backoff, hiển thị nhiều đoạn teacher-only, hành vi multi-instance & UUID-pinned Trash, scope `cloud_recording:delete:meeting_recording:admin`, và migration `0104`.
- **Target files and symbols:** `README.md`, `docs/system-architecture.md`, `docs/production-release-runbook.md`.
- **Steps:**
  1. Cập nhật mục `### Zoom (Server-to-Server OAuth)` trong `README.md` (xác nhận scope `cloud_recording:delete:meeting_recording:admin`, giải thích timeout 15s/60s/90s + lease 3m + backoff + tối đa 3 lần cron, đa đoạn teacher-only, hành vi nhiều instance + ghim UUID double-encode, bỏ ghi chú mở `#1016` nhưng giữ `#1004`).
  2. Cập nhật bảng kiến trúc trong `docs/system-architecture.md`.
  3. Cập nhật `docs/production-release-runbook.md` (Workers Paid + mục migration `0104` trên `class_session_meeting`, `/readyz` column probe, forward-fix).
- **Success criteria:** Tài liệu phản ánh chính xác hành vi code và dưới giới hạn LOC.
- **Verify:** `git diff -- README.md docs/` confirms accurate updates and no missing #1004 boundary.

### Task 5.2 — Extend `apps/e2e` for multi-segment POT and run single-spec E2E + full local gates
- **Goal:** Xác minh end-to-end luồng multi-segment (teacher sees warning+original link, student sees only R2) và vượt toàn bộ gate local.
- **Target files and symbols:** `apps/e2e/src/boot.ts`, `apps/e2e/specs/zoom-meeting.spec.ts`.
- **Steps:**
  1. Mở rộng `/__e2e/zoom-recording` trong `apps/e2e/src/boot.ts` nhận `hasMultipleSegments?: boolean` và `instanceUuid?: string | null`.
  2. Bổ sung kịch bản kiểm tra buổi nhiều đoạn do cron xử lý trong `apps/e2e/specs/zoom-meeting.spec.ts` (giáo viên thấy `Chỉ lưu đoạn chính` + `Mở bản gốc trên Zoom` + passcode, học viên không thấy URL Zoom; chụp ảnh POT 1440/768/375/dark vào `plans/reports/1016-teacher-partial-recording-*.png` khi `E2E_CAPTURE_POT=1`).
  3. Chạy `pnpm exec biome check .` (dùng `pnpm check` nếu cần format, rồi chạy lại `pnpm exec biome check .`).
  4. Chạy `pnpm check-types` và `pnpm test`.
  5. Chạy riêng `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 E2E_CAPTURE_POT=1 pnpm --filter e2e e2e zoom-meeting.spec.ts` (KHÔNG chạy full E2E suite ở local).
- **Success criteria:** Tất cả gate local + spec E2E `zoom-meeting.spec.ts` exit 0, có đủ 4 ảnh POT và không sót process nền.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm test` and `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 E2E_CAPTURE_POT=1 pnpm --filter e2e e2e zoom-meeting.spec.ts` exit 0.

### Task 5.3 — Local review, beta PR, post-PR Kongming gate, merge, CI convergence & POT
- **Goal:** Hoàn tất pipeline `/ak-vibe --ship --beta --advice` tới khi merge `develop`, CI staging xanh và POT đăng trên #1016.
- **Target files and symbols:** PR -> `develop`, issue `#1016`.
- **Steps:**
  1. Chạy fresh-context `code-reviewer` + checkpoint `kongming`; sửa mọi lỗi Critical/Important và verify lại.
  2. Đánh dấu `ak plan update --status completed`, merge `origin/develop` nếu cần, commit (conventional commits, kèm ảnh POT) và push nhánh.
  3. Checkpoint `kongming` trước khi mở PR, mở PR vào `develop` (`Fixes #1016`), chạy `/ak-review-pr <pr> --fix --reply --advice`, chạy mandatory post-PR `kongming` gate (comment trên PR + #1016) sau khi CI PR xanh.
  4. Gắn nhãn `ready to ship beta` (gỡ `ready to cook` / `in progress`), merge PR vào `develop`, theo dõi CI/deploy staging tới khi xanh (hoặc sửa tối đa 3 lần nếu lỗi repo), chạy `ak plan close`, và đăng comment POT cuối cùng (kèm SHA permalink ảnh) lên issue #1016.
- **Success criteria:** PR đã merge vào `develop`, CI staging xanh, issue #1016 có POT hợp lệ.
- **Verify:** `gh pr view <pr> --json state,mergedAt` shows MERGED, target-branch CI run is `conclusion=success`, and `gh issue view 1016 --comments` shows POT comment with valid SHA links.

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
