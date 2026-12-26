---
title: "Phase 1: TDD Unit Tests, UI Removal, E2E & Local Gates"
status: todo
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: TDD Unit Tests, UI Removal, E2E & Local Gates

## Goal
Tạo/liên kết GitHub issue, loại bỏ khối mở rộng `Tài liệu:` / `Mục tiêu:` và nút chevron toggle khỏi card buổi học giáo viên trong `ClassSessionsSection` theo quy trình TDD, kèm targeted E2E + 6 ảnh POT và toàn bộ gate kiểm tra local.

## Files to Create / Modify
- Modify: `apps/web/src/routes/_auth/classes/$classId.test.tsx`
- Modify: `apps/web/src/routes/_auth/classes/$classId.sessions.test.tsx`
- Modify: `apps/web/src/components/class-detail/class-sessions-section.tsx`
- Modify: `apps/e2e/specs/class-operations.spec.ts`
- Create: `plans/reports/1158-remove-teacher-session-materials-{desktop|tablet|mobile}-{light|dark}.png` (sau Task 1.0 có `1158` thật)

## Todo

- [x] Task 1.0: Tạo GitHub issue (`--label ai-handle`), gắn label pipeline và liên kết `ak plan update --issue 1158`
- [x] Task 1.1: Cập nhật unit test TDD pha Red trong `$classId.test.tsx` và `$classId.sessions.test.tsx`
- [x] Task 1.2: Gỡ khối `Tài liệu:`/`Mục tiêu:`, nút chevron, spacer và code chết trong `class-sessions-section.tsx` (pha Green)
- [x] Task 1.3: Bổ sung targeted E2E test (gắn giáo trình có `materials`/`objectives`, quyền clipboard) và chụp 6 ảnh POT riêng trong `class-operations.spec.ts`
- [x] Task 1.4: Chạy các local gates (`biome check .`, `check-types`, `pnpm --filter web build`, full web vitest, `design:compare --screens t-class-detail,t-attendance --side app --force`)

## Tasks & Steps

### Task 1.0 — Tạo GitHub issue và đồng bộ label
- **Goal:** Có số `1158` thực tế trên GitHub trước khi viết E2E/POT/docs và chuyển trạng thái issue sang `in progress` trước khi sửa code.
- **Target files and symbols:** GitHub repo `vinh19410/teacher-os`, plan store `teacher-os/261205-1558`.
- **Steps:**
  1. Đảm bảo các label `ready to cook`, `in progress`, `ready to ship beta`, `ready to ship stable`, `ai-handle` tồn tại trong repo.
  2. Tạo issue với `--label ai-handle --label enhancement --label "ready to cook"` và body tiếng Việt (theo `ak-vibe/references/report-templates.md`, gồm `## Advisor Scope Lock`, branch, đường dẫn plan tương đối, ship mode `both`, route `feature`, acceptance criteria).
  3. Ghi nhận `1158` thật và chạy `ak plan update teacher-os/261205-1558 --issue 1158`.
  4. Chuyển label sang đang thực hiện: `gh issue edit 1158 --add-label "in progress" --remove-label "ready to cook"`.
- **Success criteria:** Có `1158` nguyên dương, label trên issue là `in progress` (không còn `ready to cook`), và plan index đã lưu `issue`.
- **Verify:** `gh issue view 1158 --json number,labels --jq '{number, labels: [.labels[].name]}'` exits 0 và chứa `ai-handle`, `in progress`.

### Task 1.1 — Viết và chạy TDD tests pha Red
- **Goal:** Có regression test kiểm chứng card buổi học (cả projected lẫn dated v2 có syllabus + `materials`/`objectives`) không render nút chevron mở rộng hay section `Tài liệu:`/`Mục tiêu:`, đồng thời giữ nút `[paperclip] Tài liệu` ở buổi v2.
- **Target files and symbols:**
  - `apps/web/src/routes/_auth/classes/$classId.test.tsx` (test tại lines 308-319 trong `describe("class detail → Buổi học tab")`)
  - `apps/web/src/routes/_auth/classes/$classId.sessions.test.tsx` (thêm test mới dùng dated v2 fixture gắn syllabus có `materials` & `objectives`, dùng `within(sessionRow(...))` và `materialsHandler([])`)
- **Steps:**
  1. Trong `apps/web/src/routes/_auth/classes/$classId.test.tsx`, thay thế test `"expands a session card into its lesson materials and objectives"` bằng test phủ định xác nhận `screen.queryAllByRole("button", { name: /Mở rộng chi tiết bài học|Thu gọn chi tiết bài học/ })` có độ dài `0`, giữ nguyên `"Module A"`, `"Line chart"`, `"Bar chart"`, và cả 2 `session-row` đều không chứa `"Tài liệu:"`, `"Mục tiêu:"`, `"Cam 15"`, `"So sánh số liệu"`, `"Chưa có tài liệu"`, `"Chưa có mục tiêu"`.
  2. Trong `apps/web/src/routes/_auth/classes/$classId.sessions.test.tsx`, thêm test trên fixture lớp dated v2 dựa trên `mondayClass(["st-1"])` nhưng **gán `topic: ""` trên các `lesson`**, **gắn syllabus `sy-c` có module `"Module 6 — Internet & Changing World"` và lesson `"Buổi 19"` (`materials: "IELTS Bridge Textbook tr. 108–112"`, `objectives: "Speaking chủ đề Internet"`)**, và truyền **`materialsHandler([])`** vào `startKernelServer(snap, materialsHandler([]))`.
  3. Scope các kiểm tra vào `within(sessionRow("12/10"))` (và kiểm tra toàn bộ `screen.queryAllByRole("button", { name: /Mở rộng chi tiết bài học|Thu gọn chi tiết bài học/ })` có length `0`): xác nhận hiển thị `"Module 6 — Internet & Changing World"`, `"Buổi 19"`, có nút `getByRole("button", { name: /^Tài liệu buổi/ })` (click mở được `role="dialog"`), `getByTestId(...)` cho `Sao chép link`, `Điều chỉnh`, và không chứa `"Tài liệu: "`, `"Mục tiêu: "`, `"IELTS Bridge Textbook"`, `"Speaking chủ đề Internet"`, `"Chưa có tài liệu"`, `"Chưa có mục tiêu"`.
- **Success criteria:** Test chạy và FAIL (exit non-zero) trước khi sửa component vì nút `"Mở rộng chi tiết bài học"` vẫn còn tồn tại.
- **Verify:** `pnpm --filter web exec vitest run src/routes/_auth/classes/\$classId.test.tsx src/routes/_auth/classes/\$classId.sessions.test.tsx` exits non-zero với assertion failure (expected Red state).

### Task 1.2 — Gỡ section `Tài liệu:` / `Mục tiêu:` và nút chevron (pha Green)
- **Goal:** Làm sạch JSX, state, handler, imports và JSDoc của cơ chế mở rộng chi tiết bài học trong `ClassSessionsSection`, bảo toàn mọi nút thao tác và `sessionLessonInfo`.
- **Target files and symbols:**
  - `apps/web/src/components/class-detail/class-sessions-section.tsx` (`ClassSessionsSection`, lines 11-12, 86-87, 152-154, 336-346, 548-551, 667-687, 983-994)
- **Steps:**
  1. Gỡ `ChevronDown` và `ChevronRight` khỏi import `lucide-react` (lines 11-12).
  2. Gỡ `, chi tiết bài học mở rộng` khỏi JSDoc của `ClassSessionsSection` (lines 86-87).
  3. Gỡ state `expandedDetails` (lines 152-154) và hàm `toggleDetails` (lines 336-346).
  4. Giữ lại `const info = sessionLessonInfo(s, syllabus);` (line 547), gỡ `isExpanded` và `hasDetails` (lines 548-551).
  5. Gỡ nhánh `{hasDetails ? (<button ...>...</button>) : (<span className="w-5 shrink-0" />)}` (lines 667-687) để dòng ngày/giờ căn thẳng lề trái với tiêu đề bài học và hàng link bên dưới.
  6. Gỡ khối `{hasDetails && isExpanded && (...)}` hiển thị `Tài liệu:` và `Mục tiêu:` (lines 983-994).
- **Success criteria:** Toàn bộ test unit của class detail và class-sessions pass, không còn tham chiếu chết tới `expandedDetails` / `ChevronDown` / `ChevronRight`.
- **Verify:** `pnpm --filter web exec vitest run src/routes/_auth/classes/\$classId.test.tsx src/routes/_auth/classes/\$classId.sessions.test.tsx src/lib/class-sessions.test.ts` exits 0 (`3 passed`, `138` tests passed).

### Task 1.3 — Targeted E2E & 6 ảnh POT (cô lập khỏi test `#1117`)
- **Goal:** Xác minh UI thật trên trình duyệt (kèm gắn syllabus có `materials`/`objectives`, quyền clipboard cho `Sao chép link`, 4 viewports `1440×900`, `768×1024`, `375×812`, `320×568`, keyboard focus, mở `SessionMaterialsModal`, Light/Dark) và tạo đúng 6 file ảnh POT mới trong `plans/reports/` mà không chạm 6 ảnh `#1117`.
- **Target files and symbols:**
  - `apps/e2e/specs/class-operations.spec.ts`
  - `plans/reports/1158-remove-teacher-session-materials-{desktop|tablet|mobile}-{light|dark}.png`
- **Steps:**
  1. Bổ sung test vào `apps/e2e/specs/class-operations.spec.ts` (đặt tiêu đề rõ ràng chứa `(#1158)`):
     - Cấp quyền clipboard qua `await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);`.
     - Sign up via `signUpViaApi(page)`, tạo syllabus template có `modules` + `lessons` chứa `materials` & `objectives`, tạo lớp từ template, enroll + kích hoạt 1 học viên để có buổi v2 thật.
     - Kiểm tra DOM không có chevron (`/Mở rộng chi tiết bài học|Thu gọn chi tiết bài học/`) và không có `Tài liệu:` / `Mục tiêu:`, kiểm tra nút `[paperclip] Tài liệu` mở & đóng được `SessionMaterialsModal`, `Sao chép link` chuyển `"Đã sao chép"` + đọc được clipboard URL, `Điều chỉnh` focus được, không overflow ở 4 viewports (`1440×900`, `768×1024`, `375×812`, `320×568`).
     - Chụp 6 ảnh POT (`1158-remove-teacher-session-materials-{desktop|tablet|mobile}-{light|dark}.png`) chỉ khi `process.env.CAPTURE_POT === "1"`, và ở bước chạy có `CAPTURE_POT=1` dùng `-g "1158"` để KHÔNG kích hoạt test `#1117`; sau đó chạy lại toàn bộ `specs/class-operations.spec.ts` không đặt `CAPTURE_POT=1`.
  2. Kiểm tra `git status` không có bất kỳ thay đổi nào ở các file `1117-*.png`.
  3. Mở xem các ảnh PNG vừa chụp bằng `read_file` để kiểm tra thị giác Light/Dark và căn lề.
- **Success criteria:** Cả targeted capture (`-g`) lẫn toàn file `specs/class-operations.spec.ts` đều pass, không overflow, 6 file ảnh PNG mới hiển thị rõ ràng và đúng yêu cầu, ảnh `#1117` nguyên vẹn.
- **Verify:**
  - `CAPTURE_POT=1 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/class-operations.spec.ts -g "1158"` exits 0 và tạo đúng 6 file PNG không rỗng.
  - `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/class-operations.spec.ts` exits 0 và `git status --short plans/reports/1117-*` rỗng.

### Task 1.4 — Chạy local verification gates, build & `design:compare`
- **Goal:** Đảm bảo lint, typecheck, production build, full unit suite của `apps/web` và đối chiếu `design:compare` xanh trước khi review/ship.
- **Target files and symbols:** Toàn bộ workspace (kiểm tra read-only).
- **Steps:**
  1. Kiểm tra `node -v` là `v24`.
  2. Chạy `pnpm exec biome check .` (dùng `pnpm check:fix` nếu cần format).
  3. Chạy `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`.
  4. Chạy `pnpm --filter web build`.
  5. Chạy `pnpm --filter web exec vitest run --maxWorkers=2`.
  6. Chạy `pnpm design:compare --screens t-class-detail,t-attendance --side app --force` và xác nhận `git status` không có PNG baseline ngoài ý muốn bị sửa.
- **Success criteria:** Mọi lệnh kiểm tra kết thúc với exit code `0`.
- **Verify:** `pnpm exec biome check .` exits 0; `VITE_SERVER_URL=http://localhost:8000 pnpm check-types` exits 0; `pnpm --filter web build` exits 0; `pnpm --filter web exec vitest run --maxWorkers=2` exits 0; `pnpm design:compare --screens t-class-detail,t-attendance --side app --force` exits 0.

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
