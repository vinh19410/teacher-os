# Phase 3 — Local Quality Gates, Targeted Cross-Portal E2E & POT

## Goal
Chạy đầy đủ local gates (`biome check`, `check-types`, `web` tests), viết và chạy spec E2E lẻ kiểm chứng luồng giáo viên copy link → học viên đăng nhập mở thẳng bộ từ vựng, kiểm tra 3 viewport Light/Dark + 320px reflow, và chạy `pnpm design:compare`.

## Files to Create or Modify
- `apps/e2e/specs/vocab-copy-deck-link.spec.ts` (create)
- `plans/reports/<ISSUE_NUM>-copy-vocab-link-*.png` (create during POT capture)

## Tasks & Steps

### Task 3.1 — Chạy static & unit gates toàn gói web
- **Goal:** Đảm bảo không có lỗi lint/format, typecheck, hay regression trong `apps/web`.
- **Target files and symbols:** Workspace root + `apps/web`.
- **Steps:**
  1. Chạy `pnpm exec biome check .` (nếu có lỗi format, chạy `pnpm check:fix` rồi chạy lại `pnpm exec biome check .`).
  2. Chạy `pnpm check-types`.
  3. Chạy `pnpm --filter web test`.
- **Success criteria:** Cả 3 lệnh thoát với mã 0.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm --filter web test` exits 0.

### Task 3.2 — Viết và chạy targeted E2E spec `apps/e2e/specs/vocab-copy-deck-link.spec.ts` kèm chụp POT
- **Goal:** Kiểm chứng E2E cross-portal thật: giáo viên copy link ở `/teacher/classes/$classId?tab=vocab` (và không thấy nút ở bộ từ riêng trên `/teacher/vocab`), học viên chưa đăng nhập mở URL đã copy → qua `/login?returnUrl=...` → vào đúng `/student/practice/vocabulary/$deckId`; đồng thời kiểm tra overflow ở 1440×900, 768×1024, 375×812, 320px reflow và lưu ảnh POT Light/Dark.
- **Target files and symbols:** `apps/e2e/specs/vocab-copy-deck-link.spec.ts`.
- **Steps:**
  1. Viết `apps/e2e/specs/vocab-copy-deck-link.spec.ts` theo pattern `vocab-srs.spec.ts` / `vocab-deck-groups.spec.ts`.
  2. Trong browser context giáo viên: cấp quyền `clipboard-read` và `clipboard-write`, mở `/teacher/classes/${classId}?tab=vocab`, kiểm tra `vocab-copy-link-deck-${classDeckId}`, bấm copy → xác nhận nút đổi `"Đã sao chép"` và `navigator.clipboard.readText()` khớp `${LMS_ORIGIN}/student/practice/vocabulary/${classDeckId}`.
  3. Kiểm tra không tràn ngang (`scrollWidth <= innerWidth`) ở 1440×900 (light & dark), 768×1024 (light), 375×812 (light), và 320×568 (reflow); chụp các ảnh POT vào `CAPTURE_POT_DIR` khi biến môi trường được đặt.
  4. Mở `/teacher/vocab` và xác nhận bộ từ `class_id = NULL` không có `vocab-copy-link-deck-*`.
  5. Trong browser context học viên chưa đăng nhập: mở trực tiếp `copiedUrl`, xác nhận redirect về `/login?returnUrl=...`, đăng nhập học viên, xác nhận hạ cánh tại `/student/practice/vocabulary/${classDeckId}`, thấy `vocab-deck-title` và từ vựng đã seed; chụp thêm ảnh POT phía học viên.
  6. Chạy spec lẻ với port override 8100–8105 và `CAPTURE_POT_DIR=plans/reports`.
- **Success criteria:** Spec E2E pass và ảnh POT được tạo đầy đủ, kiểm tra trực quan đạt yêu cầu.
- **Verify:** `CAPTURE_POT_DIR=plans/reports E2E_API_PORT=8100 E2E_LMS_PORT=8101 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/vocab-copy-deck-link.spec.ts` exits 0 and `ls plans/reports/*copy-vocab-link*.png` lists the 5 expected PNG files.

### Task 3.3 — Chạy `pnpm design:compare`
- **Goal:** Kiểm chứng UI không vỡ visual regression qua harness `design:compare` theo `REVIEW.md`.
- **Target files and symbols:** `scripts/design-compare/capture.mjs`.
- **Steps:**
  1. Chạy `pnpm design:compare` và kiểm tra exit 0.
  2. Kiểm tra `git status` để chắc chắn không làm bẩn các file baseline ngoài phạm vi.
- **Success criteria:** `pnpm design:compare` exit 0.
- **Verify:** `pnpm design:compare` exits 0.

## Verification
- `pnpm exec biome check .` exits 0.
- `pnpm check-types` exits 0.
- `pnpm --filter web test` exits 0.
- Targeted E2E `specs/vocab-copy-deck-link.spec.ts` exits 0.
- `pnpm design:compare` exits 0.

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
