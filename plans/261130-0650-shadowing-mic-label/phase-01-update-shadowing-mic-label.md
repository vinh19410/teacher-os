# Phase 1: Cập nhật nhãn micro shadowing & kiểm chứng TDD/E2E

## Goal
Đổi nhãn trạng thái chờ của nút micro shadowing từ `"Nhấn để nói đuổi theo câu mẫu"` sang `"Nhấn để nói theo câu mẫu"` theo quy trình TDD red → green, đồng bộ bản thiết kế `open-design/shadowing-lesson.html`, bổ sung kiểm thử E2E, và hoàn tất toàn bộ cổng kiểm tra chất lượng trước khi ship beta.

## Files to Create or Modify
- `packages/ui/src/components/quiz/shadowing-lesson-workspace.test.tsx` (sửa — thêm TDD unit test)
- `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx` (sửa — dòng ~954)
- `open-design/shadowing-lesson.html` (sửa — dòng 397 và dòng 667)
- `apps/e2e/specs/shadowing-lesson.spec.ts` (sửa — thêm assertion hiển thị nhãn mới ở câu 01)
- `CHANGELOG.md` (sửa — thêm ghi chú thay đổi dưới `## 2026-11-30`)
- `plans/reports/1095-shadowing-label-{desktop-light,desktop-dark,tablet,mobile}.png` (tạo mới — ảnh POT)

## Tasks & Steps

### Task 1.1 — Viết TDD red test cho nhãn micro shadowing
- **Goal:** Tạo bài test fail trước khi sửa code để xác nhận test bắt đúng nhãn cũ/mới.
- **Target files and symbols:** `packages/ui/src/components/quiz/shadowing-lesson-workspace.test.tsx` (block `describe("ShadowingLessonWorkspace", ...)`).
- **Steps:**
  1. Thêm `it("displays 'Nhấn để nói theo câu mẫu' as the idle microphone prompt label", ...)` vào `packages/ui/src/components/quiz/shadowing-lesson-workspace.test.tsx`.
  2. Render `<ControlledWorkspace />` với mặc định `mode="take"` và `disableMicrophone={false}`.
  3. Assert `expect(screen.getByText("Nhấn để nói theo câu mẫu")).toBeTruthy()` và `expect(screen.queryByText("Nhấn để nói đuổi theo câu mẫu")).toBeNull()`.
- **Success criteria:** Lệnh test đơn file fail vì chưa tìm thấy text `"Nhấn để nói theo câu mẫu"` (đúng trạng thái red).
- **Verify:** `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz/shadowing-lesson-workspace.test.tsx` thoát khác 0 với thông báo không tìm thấy `"Nhấn để nói theo câu mẫu"`.

### Task 1.2 — Cập nhật chuỗi nhãn trên UI & file thiết kế, xác nhận TDD green
- **Goal:** Thay `"Nhấn để nói đuổi theo câu mẫu"` bằng `"Nhấn để nói theo câu mẫu"` đúng phạm vi khóa và làm xanh bộ test.
- **Target files and symbols:**
  - `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx` (`ShadowingLessonWorkspace`, nhánh `recPhase === "idle"` quanh dòng 954)
  - `open-design/shadowing-lesson.html` (phần tử `#rec-label` dòng 397 và hàm `renderRec()` dòng 667)
- **Steps:**
  1. Tại `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx` dòng 954, đổi `: "Nhấn để nói đuổi theo câu mẫu"}` thành `: "Nhấn để nói theo câu mẫu"}`.
  2. Tại `open-design/shadowing-lesson.html` dòng 397, đổi `<p class="strong" id="rec-label">Nhấn để nói đuổi theo câu mẫu</p>` thành `<p class="strong" id="rec-label">Nhấn để nói theo câu mẫu</p>`.
  3. Tại `open-design/shadowing-lesson.html` dòng 667, đổi `p.attempts ? "Nhấn để nói lại" : "Nhấn để nói đuổi theo câu mẫu";` thành `p.attempts ? "Nhấn để nói lại" : "Nhấn để nói theo câu mẫu";`.
  4. Chạy lại unit test đơn file và kiểm tra `git grep -n "Nhấn để nói đuổi theo câu mẫu"`.
- **Success criteria:** Unit test pass 100% và `git grep` không còn kết quả nào của chuỗi cũ.
- **Verify:**
  - `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz/shadowing-lesson-workspace.test.tsx` exits 0 và in tất cả tests passed.
  - `git grep -n "Nhấn để nói đuổi theo câu mẫu"` exits 1 (0 matches).

### Task 1.3 — Bổ sung E2E assertion, chạy cổng kiểm tra local, chụp POT & cập nhật CHANGELOG
- **Goal:** Xác minh nhãn mới trên trình duyệt thật qua E2E đơn spec, qua toàn bộ cổng quality local (`biome`, `check-types`, `vitest`, `design:compare`), lưu 4 ảnh POT và cập nhật `CHANGELOG.md`.
- **Target files and symbols:**
  - `apps/e2e/specs/shadowing-lesson.spec.ts` (sau assertion `Câu 01/03` quanh dòng 188)
  - `CHANGELOG.md` (mục `## 2026-11-30`)
  - `plans/reports/1095-shadowing-label-*.png`
- **Steps:**
  1. Trong `apps/e2e/specs/shadowing-lesson.spec.ts`, ngay sau `await expect(page.getByTestId("shadowing-sentence-pos")).toHaveText("Câu 01/03");`, thêm `await expect(page.getByText("Nhấn để nói theo câu mẫu")).toBeVisible();`.
  2. Chạy `pnpm exec biome check .`, `pnpm exec turbo run check-types --concurrency=2`, `pnpm --filter @teacher-os/ui test`, `pnpm --filter student exec vitest run test/shadowing-student.test.tsx`, và `pnpm --filter web test`.
  3. Chạy `pnpm design:compare`; kiểm tra `git status` và nếu có file ảnh baseline trong `plans/261020-1446-378-redesign-design-v2/screenshots/` bị ghi đè thì chạy `git checkout -- plans/261020-1446-378-redesign-design-v2/screenshots/` để giữ diff sạch.
  4. Chạy E2E đơn spec với cổng cô lập `8100–8105` (bao gồm `E2E_LMS_PORT=8101`) và `CAPTURE_POT_DIR=/tmp/pot-shadowing-label`:
     `CAPTURE_POT_DIR=/tmp/pot-shadowing-label E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_LMS_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/shadowing-lesson.spec.ts`.
  5. Sao chép đúng 4 ảnh nguồn `1091-shadowing-{desktop-light,desktop-dark,tablet,mobile}.png` từ `/tmp/pot-shadowing-label/` sang `plans/reports/1095-shadowing-label-{desktop-light,desktop-dark,tablet,mobile}.png` (bỏ qua `teacher-preview` và `summary`), dọn `/tmp/pot-shadowing-label`, và mở từng ảnh kiểm tra trực quan.
  6. Thêm 1 bullet tiếng Việt trong `CHANGELOG.md` dưới `## 2026-11-30` → `### Changed`, rồi chạy lại `pnpm exec biome check .`.
- **Success criteria:** Tất cả lệnh cổng quality đều exit 0; E2E spec pass `1 passed`; 4 ảnh POT hiển thị rõ `"Nhấn để nói theo câu mẫu"` không cắt chữ hay tràn ngang.
- **Verify:**
  - `pnpm exec biome check .` exits 0.
  - `pnpm exec turbo run check-types --concurrency=2` exits 0.
  - `pnpm --filter @teacher-os/ui test` exits 0.
  - `pnpm --filter student exec vitest run test/shadowing-student.test.tsx` exits 0.
  - `pnpm --filter web test` exits 0.
  - `pnpm design:compare` exits 0.
  - `E2E_API_PORT=8100 ... E2E_LMS_PORT=8101 ... pnpm --filter e2e e2e specs/shadowing-lesson.spec.ts` exits 0 (`1 passed`).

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
