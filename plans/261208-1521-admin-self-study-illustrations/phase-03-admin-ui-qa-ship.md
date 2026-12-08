# Phase 3: Admin UI, Targeted E2E, QA & Beta Ship

## Goal

Hoàn thiện giao diện quản lý/chỉnh sửa/tạo ảnh AI minh hoạ bài Reading Self Study trên Admin Console, kiểm chứng qua unit test, targeted E2E 3 viewport Light/Dark, review độc lập và ship beta lên `develop` kèm POT đầy đủ.

## Files to Create or Modify

- `apps/admin/src/components/layout/admin-shell.tsx`
- `apps/admin/src/components/layout/admin-shell.test.tsx`
- `apps/admin/src/components/library/library-error.ts`
- `apps/admin/src/lib/repos/library.ts`
- `apps/admin/src/components/library/self-study-illustrations-panel.tsx` (create)
- `apps/admin/src/routes/_auth/library/packs.tsx`
- `apps/admin/src/routes/_auth/library/packs.test.tsx`
- `apps/e2e/specs/admin-self-study-illustrations.spec.ts` (create)
- `AGENTS.md`
- `CHANGELOG.md`

## Tasks & Steps

### Task 3.1 — Cập nhật `AdminShell`, `libraryErrorMessage` và repo client
- **Goal:** Admin có lối vào trực tiếp `Self Study Plan` ở sidebar, thông báo lỗi đọc được `HttpError.code` cho toàn bộ mã lỗi ảnh, và repo client đủ hàm query/mutation cho `/library/packs`.
- **Target files and symbols:** `apps/admin/src/components/layout/admin-shell.tsx` (`NAV_ITEMS`), `apps/admin/src/components/layout/admin-shell.test.tsx`, `apps/admin/src/components/library/library-error.ts` (`CODE_MESSAGES`, `libraryErrorMessage`), `apps/admin/src/lib/repos/library.ts` (`adminLibraryPackDetailQueryOptions`, `patchAdminLibraryExerciseImage`, `uploadAdminLibraryExerciseImage`, `generateAdminLibraryExerciseImage`).
- **Steps:**
  1. Thêm item `{ to: "/library/packs", label: "Self Study Plan", icon: Images }` vào `NAV_ITEMS` và cập nhật `admin-shell.test.tsx`.
  2. Sửa `libraryErrorMessage` kiểm `isHttpError(error) && error.code` và thêm đầy đủ tiếng Việt cho `EXERCISE_IMAGE_ERROR_CODES`.
  3. Thêm query pack detail và 3 hàm mutation ảnh (validate file PNG/JPG/WebP ≤ 5 MB trước khi `PUT`, parse `{ error, code }` thành `HttpError`) trong `apps/admin/src/lib/repos/library.ts`.
- **Success criteria:** `admin-shell.test.tsx` pass và `admin` typecheck không lỗi.
- **Verify:** `pnpm --filter admin test -- src/components/layout/admin-shell.test.tsx` exits 0.

### Task 3.2 — Viết unit test trước cho UI quản lý ảnh Self Study (TDD Red)
- **Goal:** Bao phủ lọc bài Reading đủ điều kiện, lazy pack filter (`packsCalls === 1` khi mount), chip filter trạng thái ảnh + debounce search, tạo/tạo lại AI (`force`), upload file, lưu/xoá link thủ công, bảo vệ đổi bài khi đang chạy AI, không hiện nút chứa `"Xoá"` khi danh sách Reading rỗng.
- **Target files and symbols:** `apps/admin/src/routes/_auth/library/packs.test.tsx`.
- **Steps:**
  1. Cập nhật mock `@tanstack/react-router` với `useSearch` và `useNavigate`.
  2. Thêm các test case mới cho panel ảnh minh hoạ Reading Self Study.
- **Success criteria:** Các test case mới fail đúng do component chưa tồn tại (TDD Red).
- **Verify:** `pnpm --filter admin test -- src/routes/_auth/library/packs.test.tsx` exits non-zero (Red state expected).

### Task 3.3 — Xây `SelfStudyIllustrationsPanel` và tích hợp vào `/library/packs` (TDD Green)
- **Goal:** Admin thao tác mượt mà trên Desktop/Tablet/Mobile với URL search params, preview 16:9 rõ lỗi, nút tạo/tạo lại AI có optional prompt, upload R2, sửa URL, xoá ảnh và giữ nguyên toàn bộ test cũ.
- **Target files and symbols:** `apps/admin/src/components/library/self-study-illustrations-panel.tsx` (`SelfStudyIllustrationsPanel`), `apps/admin/src/routes/_auth/library/packs.tsx` (`Route.validateSearch`, `AdminLibraryPacksRoute`).
- **Steps:**
  1. Tạo `self-study-illustrations-panel.tsx` theo `DESIGN.md`: bộ lọc pack (lazy `enabled: Boolean(selectedPackId)`), `ChipFilter` (`Tất cả` / `Đã có ảnh` / `Chưa có ảnh`, badge `aria-hidden`), ô tìm kiếm debounce 300ms, master-detail `lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]`, empty state KHÔNG chứa nút có chữ `"Xoá"`, cảnh báo rõ khi URL không resolve hoặc ảnh `onError`, guard `activeOp` + `selectedExerciseIdRef` cập nhật cache theo `res.exercise.id`.
  2. Tích hợp vào `packs.tsx`, nâng container lên `max-w-7xl`, giữ nguyên 2 panel quản lý pack & JSON bên dưới và thêm nút `"Ảnh bài đọc"` trên từng pack.
- **Success criteria:** Toàn bộ `apps/admin` test và typecheck pass.
- **Verify:** `pnpm --filter admin test && pnpm --filter admin check-types` exits 0.

### Task 3.4 — Targeted E2E, 3-Viewport Visual QA, Local Gates, Review & Ship Beta
- **Goal:** Xác minh luồng E2E thật từ Admin Console → R2 → đồng bộ `assignment_prompt` sang Student/Teacher, chụp ảnh POT 3 viewport Light/Dark, qua `code-reviewer` + `kongming`, ship PR vào `develop`, theo dõi `Deploy Staging` xanh và gắn POT comment lên issue.
- **Target files and symbols:** `apps/e2e/specs/admin-self-study-illustrations.spec.ts`, `AGENTS.md`, `CHANGELOG.md`.
- **Steps:**
  1. Viết `admin-self-study-illustrations.spec.ts` kiểm end-to-end: gán pack cho lớp trước, admin vào `/admin/library/packs` tạo lại ảnh AI cho `sysex-first-step-gt2-b01`, xác nhận học viên thấy ảnh `spex-*.png` mới, thử upload WebP + xoá ảnh + tạo ảnh mới, kiểm overflow & keyboard focus ở `1440×900` (Light & Dark), `768×1024` (Light), `375×812` (Light) và lưu ảnh POT vào `plans/reports/`.
  2. Chạy `pnpm exec biome check .`, `pnpm check-types`, unit tests liên quan, `pnpm --filter lms build`, và spec E2E lẻ trên port `8100/8101/8103/8104/8105`.
  3. Kiểm tra 4 ảnh POT bằng `read_file`; chạy `code-reviewer` + `kongming` checkpoint, sửa hết Critical/Important findings.
  4. Cập nhật `AGENTS.md`, `CHANGELOG.md`, `plan.md` (`status: completed`), commit, push, tạo PR vào `develop`, chạy `code-reviewer` + `kongming` post-PR gate, gắn nhãn `ready to ship beta`, merge PR, theo dõi `Quality` & `Deploy Staging` trên `develop` xanh, và đăng POT comment kèm link ảnh SHA trên issue.
- **Success criteria:** Tất cả local gate, targeted E2E, PR checks và `develop` `Deploy Staging` xanh; issue có POT comment xác nhận.
- **Verify:** `pnpm exec biome check . && pnpm check-types` exits 0; targeted E2E spec exits 0; `gh run watch` trên `develop` kết thúc `success`.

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
