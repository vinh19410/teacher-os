# Phase 7 — Targeted E2E, 3-Viewport POT & Full Quality Gates

## Goal
Viết và chạy spec E2E riêng `apps/e2e/specs/message-templates.spec.ts` (không chạy full E2E ở local theo `AGENTS.md`), chụp đủ ảnh POT 3 viewport Light/Dark, đồng bộ tài liệu (`docs/codebase-summary.md`, `DESIGN.md`, `CHANGELOG.md`), và vượt qua toàn bộ local quality gates.

## Files to Create or Modify
- `apps/e2e/specs/message-templates.spec.ts` (create)
- `plans/reports/<ISSUE_NUM>-message-templates-*.png` (create via E2E POT capture)
- `docs/codebase-summary.md` (modify)
- `DESIGN.md` (modify)
- `CHANGELOG.md` (modify)

## Tasks & Steps

### Task 7.1 — Tạo và chạy `apps/e2e/specs/message-templates.spec.ts`
- **Goal:** Kiểm chứng end-to-end luồng `/templates` (seed, filter URL, CRUD, duplicate, reset defaults), 3 điểm mở nhanh ngữ cảnh trên app thật + DB thật, zero overflow ở 3 viewport (1440×900 Light/Dark, 768×1024 Light, 375×812 Light), và chụp 5 ảnh POT vào `plans/reports/`.
- **Target files and symbols:** `apps/e2e/specs/message-templates.spec.ts`.
- **Steps:**
  1. Dựng test dùng `signUpViaApi`, `assertNoOverflow`, `capturePot` (theo mẫu `apps/e2e/specs/class-session-copy-link.spec.ts`), đọc `const potPrefix = process.env.POT_ISSUE_PREFIX?.trim() || "templates"`.
  2. Flow 1: Đăng nhập → click Sidebar `"Mẫu tin nhắn"` → xác nhận 9 mẫu mặc định hiện đủ → thử chip lọc & tìm kiếm URL → tạo mẫu mới dùng chip chèn biến → sửa → nhân bản → xóa → khôi phục mẫu mặc định → kiểm tra overflow & chụp 4 ảnh trang `/templates`: `${potPrefix}-message-templates-1440-light.png`, `${potPrefix}-message-templates-1440-dark.png`, `${potPrefix}-message-templates-768-light.png`, `${potPrefix}-message-templates-375-light.png`.
  3. Flow 2: Seed 1 học viên + 1 lớp + 1 buổi học + 1 hóa đơn qua API → mở `"Soạn tin mẫu"` ở `/students/$studentId`, `"Soạn tin"` ở `/classes/$classId`, `"Soạn tin học phí"` ở `/tuition/$invoiceId` → xác nhận biến được điền từ DB thật, `Escape` đóng modal, copy clipboard thành công, và chụp ảnh modal composer `${potPrefix}-message-templates-composer-1440-light.png`.
  4. Chạy spec đơn lẻ với port override (thay `<ISSUE_NUM>` bằng số issue thật vừa tạo): `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 CAPTURE_POT_DIR=plans/reports POT_ISSUE_PREFIX=<ISSUE_NUM> pnpm --filter e2e e2e apps/e2e/specs/message-templates.spec.ts`.
- **Success criteria:** Spec pass 100%, 5 ảnh POT tồn tại và có dung lượng > 0.
- **Verify:** Spec command exits 0 and `ls -lh plans/reports/*-message-templates-*.png` shows 5 non-empty PNG files.

### Task 7.2 — Đồng bộ docs & chạy toàn bộ local quality gates
- **Goal:** Cập nhật `docs/codebase-summary.md`, `DESIGN.md`, `CHANGELOG.md` và xác nhận toàn bộ lint, typecheck và test các workspace đều xanh.
- **Target files and symbols:** `docs/codebase-summary.md`, `DESIGN.md`, `CHANGELOG.md`.
- **Steps:**
  1. Cập nhật `docs/codebase-summary.md` và `DESIGN.md` (phạm vi ngắn gọn cho `/templates` và `<TemplateComposerModal>`).
  2. Chạy `pnpm check:fix` (nếu cần format) rồi `pnpm exec biome check .`.
  3. Chạy `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`.
  4. Chạy test các package: `@teacher-os/auth`, `@teacher-os/api`, `@teacher-os/db`, `@teacher-os/infra`, `lms`, `server`, `web`.
- **Success criteria:** Toàn bộ lệnh kiểm tra trả exit code 0, không có regression.
- **Verify:** `pnpm exec biome check . && VITE_SERVER_URL=http://localhost:8000 pnpm check-types && pnpm --filter @teacher-os/auth test && pnpm --filter @teacher-os/api test && pnpm --filter @teacher-os/db test && pnpm --filter @teacher-os/infra test && pnpm --filter lms test && pnpm --filter server test && pnpm --filter web test` exits 0.

## Verification
- Targeted E2E spec `apps/e2e/specs/message-templates.spec.ts` exits 0 with 5 POT screenshots.
- All local quality gates (`biome check`, `check-types`, all unit/integration suites) exit 0.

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
