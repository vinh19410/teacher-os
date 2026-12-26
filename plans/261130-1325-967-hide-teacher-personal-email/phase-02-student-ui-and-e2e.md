# Phase 02 — Student UI, E2E & POT Capture

## Goal

Gỡ hiển thị email giáo viên và nút `mailto:` `"Nhắn giáo viên"` trên `ClassCard`, `ClassInfoCard` và `ClassDetailView` (defense-in-depth), cập nhật unit tests + E2E `student-class-detail.spec.ts`, chụp ảnh POT 3 viewport × Light/Dark và kiểm chứng toàn bộ quality gates local.

## Files to Create or Modify

- `apps/student/test/overview.test.tsx`
- `apps/student/src/components/overview/class-card.test.tsx`
- `apps/student/test/class-detail.test.tsx`
- `apps/student/src/components/overview/class-card.tsx`
- `apps/student/src/components/class/class-info-card.tsx`
- `apps/student/src/components/class/class-detail-view.tsx`
- `apps/e2e/specs/student-class-detail.spec.ts`

## Tasks & Steps

### Task 2.1 — TDD Red: Update & add Student UI unit tests
- **Goal:** Đảm bảo unit test thất bại khi UI vẫn còn hiển thị email giáo viên hoặc nút `"Nhắn giáo viên"` / `mailto:`.
- **Target files and symbols:**
  - `apps/student/test/overview.test.tsx` (`describe("ClassCard", ...)`)
  - `apps/student/src/components/overview/class-card.test.tsx`
  - `apps/student/test/class-detail.test.tsx` (`describe("ClassDetailView", ...)`, `describe("ClassInfoCard", ...)`)
- **Steps:**
  1. Trong `apps/student/test/overview.test.tsx`: cập nhật test `"shows the teacher avatar, name and plain-text email on the card"` thành `"shows the teacher avatar and name without exposing the teacher email on the card"`, giữ `activeClass` có `teacher.email` và assert `expect(html).not.toContain("lan.teacher@example.com")`, `expect(html).not.toContain("mailto:")` cùng với `expect(html).toContain("Cô Lan")`.
  2. Trong `apps/student/src/components/overview/class-card.test.tsx`: thêm test khẳng định `ClassCard` render `"Cô Lan"` và không render `"lan@test.local"` dù `cls.teacher.email` có giá trị.
  3. Trong `apps/student/test/class-detail.test.tsx`: trong `ClassDetailView` và `ClassInfoCard`, đổi assertion từ `toContain('href="mailto:lan@example.com"')` và `toContain("Nhắn giáo viên")` sang `not.toContain("lan@example.com")`, `not.toContain("mailto:")`, `not.toContain("Nhắn giáo viên")`, giữ `toContain("Cô Lan")`.
- **Success criteria:** Chạy vitest trên 3 file test thất bại ở assertion kiểm tra không lộ email / không có nút `"Nhắn giáo viên"`.
- **Verify:** `pnpm --filter student exec vitest run test/overview.test.tsx test/class-detail.test.tsx src/components/overview/class-card.test.tsx` exits non-zero with assertion failure (passing test is a failure).

### Task 2.2 — TDD Green: Remove teacher email & `mailto:` from Student UI components
- **Goal:** Gỡ hoàn toàn hiển thị email giáo viên và liên kết `mailto:` trên UI học viên.
- **Target files and symbols:**
  - `apps/student/src/components/overview/class-card.tsx` (`ClassCard`)
  - `apps/student/src/components/class/class-info-card.tsx` (`ClassInfoCard`)
  - `apps/student/src/components/class/class-detail-view.tsx` (`ClassDetailView`)
- **Steps:**
  1. Trong `class-card.tsx`: gỡ `<p>{cls.teacher.email}</p>` và `<div>` bọc thừa, giữ `TeacherAvatar` và `<p>` hiển thị `Giáo viên: {cls.teacher.name}`.
  2. Trong `class-info-card.tsx`: gỡ `teacherEmail` và nhánh `<a href="mailto:...">`, chỉ giữ `<span className="block truncate">{teacher.name}</span>`.
  3. Trong `class-detail-view.tsx`: gỡ import `MessageSquare` (giữ `buttonVariants`), gỡ `teacher` / `teacherEmail` và khối `<a href="mailto:...">Nhắn giáo viên</a>`.
- **Success criteria:** Cả 3 component chỉ hiển thị tên/avatar giáo viên và không render email hay `mailto:`.
- **Verify:** `pnpm --filter student exec vitest run test/overview.test.tsx test/class-detail.test.tsx src/components/overview/class-card.test.tsx` exits 0.

### Task 2.3 — Update E2E spec `student-class-detail.spec.ts` and capture POT
- **Goal:** Cập nhật test E2E xác nhận không lộ email trên `/student` và `/student/classes/$classId`, sửa test stretched-link click và focus bàn phím, chụp ảnh POT 3 viewport × Light/Dark.
- **Target files and symbols:** `apps/e2e/specs/student-class-detail.spec.ts` (`"class card shows the teacher and opens the class detail page"`, `"clicking anywhere on an active class card opens the class page"`).
- **Steps:**
  1. Trên `ClassCard` (`/student`): đổi `expect(card).toContainText(teacherEmail)` thành `expect(card).not.toContainText(teacherEmail)` và assert `card.locator('a[href^="mailto:"]')` count `0`.
  2. Khi `process.env.CAPTURE_POT === "1"`, đóng modal `[role="dialog"]` nếu hiện (`Escape`), chụp thẻ lớp `/student` tại `plans/reports/${prefix}-student-class-card-{desktop,dark,tablet,mobile}.png` (assert không tràn ngang ở 1440×900, 768×1024, 375×812 và 320×812, xác nhận Dark mode + `localStorage.theme`), rồi đặt lại 1440×900.
  3. Trên `ClassInfoCard` & `ClassDetailView` (`/classes/$classId`): giữ `toContainText(teacherName)`, assert `infoCard` không chứa `teacherEmail`, không có `a[href^="mailto:"]`, không có link `"Nhắn giáo viên"`. Cập nhật test Tab bàn phím từ `"Trang chủ"` → `"Làm ngay"`.
  4. Trong `"clicking anywhere on an active class card opens the class page"`: đổi `.getByText(teacherEmail)` sang `.getByText(teacherName)`.
  5. Chạy spec E2E lẻ với port override `8100-8105` và `CAPTURE_POT=1 POT_PREFIX=967`; ngay sau đó `git checkout -- plans/261019-0648-student-portal-nav-menu/` để hoàn tác side-effect ảnh cũ ngoài phạm vi.
  6. Kiểm tra trực quan từng file `plans/reports/967-*.png` bằng `read_file`.
- **Success criteria:** Spec E2E pass 100%, ảnh POT sắc nét ở cả 3 viewport và Light/Dark, không tràn ngang, không lộ email.
- **Verify:** `CAPTURE_POT=1 POT_PREFIX=967 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e student-class-detail.spec.ts` exits 0.

### Task 2.4 — Run full local quality gates (and `design:compare` check)
- **Goal:** Xác minh lint, typecheck, test các workspace bị ảnh hưởng và build production đều xanh.
- **Target files and symbols:** Toàn repo workspace (`@teacher-os/api`, `server`, `student`).
- **Steps:**
  1. Kiểm tra `pnpm exec biome check .` (nếu format lệch thì chạy `pnpm check:fix` rồi chạy lại `pnpm exec biome check .`).
  2. Chạy `pnpm check-types`.
  3. Chạy `pnpm --filter @teacher-os/api test && pnpm --filter server test && pnpm --filter student test`.
  4. Chạy `pnpm build`.
  5. Kiểm tra `node scripts/design-compare/capture.mjs --help` xem có screen nào phù hợp để chạy hoặc ghi nhận trạng thái theo môi trường VM.
- **Success criteria:** Toàn bộ gates trên exit 0 không lỗi.
- **Verify:** `pnpm exec biome check . && pnpm check-types && pnpm --filter @teacher-os/api test && pnpm --filter server test && pnpm --filter student test && pnpm build` exits 0.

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
