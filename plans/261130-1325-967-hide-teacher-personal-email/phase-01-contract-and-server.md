# Phase 01 — Contract & Server Privacy Fix

## Goal

Cập nhật `studentTeacherSchema` tương thích ngược (`email: z.string().catch("")`) và sửa `loadOrgTeacher` để không truy vấn hay trả `user.email` của giáo viên trên cả 4 endpoint học viên (`/api/student/overview`, `/api/student/classes/:classId`, `/api/student/classes/:classId/sessions/:date`, `/api/student/schedule`), có kiểm chứng TDD Red → Green.

## Files to Create or Modify

- `packages/api/src/student-session-contracts.test.ts`
- `packages/api/src/contracts.ts`
- `apps/server/src/student.test.ts`
- `apps/server/src/routes/student-session-detail.test.ts`
- `apps/server/src/routes/student-schedule.test.ts`
- `apps/server/src/routes/student-class.ts`

## Tasks & Steps

### Task 1.1 — TDD Red: Add `studentTeacherSchema` compatibility tests
- **Goal:** Xác minh test thất bại khi `studentTeacherSchema` nhận payload thiếu `email` hoặc `email: null`.
- **Target files and symbols:** `packages/api/src/student-session-contracts.test.ts` (imports from `./contracts`, new `describe("studentTeacherSchema", ...)`).
- **Steps:**
  1. Import thêm `studentClassSchema` và `studentTeacherSchema` từ `./contracts`.
  2. Thêm `describe("studentTeacherSchema", ...)` với các test case:
     - Parse `{ name: "Cô Lan", email: "", image: null }` → `{ name: "Cô Lan", email: "", image: null }`.
     - Parse `{ name: "Cô Lan", image: null }` (thiếu key `email`) → `{ name: "Cô Lan", email: "", image: null }`.
     - Parse `{ name: "Cô Lan", email: null, image: null }` → `{ name: "Cô Lan", email: "", image: null }`.
     - Parse trong `studentClassSchema` và `studentSessionDetailResponseSchema` khi `teacher` thiếu `email` hoặc `email: null` → `teacher` vẫn giữ `name` và `image`, không rơi về `null`.
- **Success criteria:** File test được cập nhật, chạy vitest fail đúng ở assertion thiếu/null `email`.
- **Verify:** `pnpm --filter @teacher-os/api exec vitest run src/student-session-contracts.test.ts` exits non-zero with assertion failure (passing test is a failure).

### Task 1.2 — TDD Green: Update `studentTeacherSchema` in `packages/api/src/contracts.ts`
- **Goal:** Cho phép `studentTeacherSchema.email` fallback về `""` khi thiếu hoặc `null`.
- **Target files and symbols:** `packages/api/src/contracts.ts` (`studentTeacherSchema`).
- **Steps:**
  1. Tại `studentTeacherSchema`, đổi `email: z.string()` thành `email: z.string().catch("")` và cập nhật comment mô tả không trả email đăng nhập cá nhân của giáo viên.
- **Success criteria:** `studentTeacherSchema` parse mọi biến thể an toàn mà không làm `teacher` rơi về `null`.
- **Verify:** `pnpm --filter @teacher-os/api exec vitest run src/student-session-contracts.test.ts` exits 0.

### Task 1.3 — TDD Red: Update & add 4-endpoint privacy assertions in server tests
- **Goal:** Khóa kiểm chứng 4 endpoint học viên không bao giờ chứa email giáo viên trong raw JSON và trả `teacher.email === ""`.
- **Target files and symbols:**
  - `apps/server/src/student.test.ts` (`describe("class teacher & GET /api/student/classes/:classId", ...)`)
  - `apps/server/src/routes/student-session-detail.test.ts` (`rawSessionText` assertions)
  - `apps/server/src/routes/student-schedule.test.ts` (test #3 `GET /api/student/schedule`)
- **Steps:**
  1. Trong `apps/server/src/student.test.ts`: ở 2 test `/api/student/overview` và `/api/student/classes/class-1`, đọc `const rawText = await res.text()`, assert `expect(rawText).not.toContain("teacher@test.local")`, parse JSON và assert `teacher` bằng `{ name: "Teacher One", email: "", image: null }`.
  2. Trong `apps/server/src/routes/student-session-detail.test.ts`: thêm `expect(rawSessionText).not.toContain(SESSIONS["teacher-1"].email)` và `expect(ses.class.teacher).toEqual({ name: "Cô Lan", email: "", image: null })`.
  3. Trong `apps/server/src/routes/student-schedule.test.ts`: ở test #3, đọc `const rawText = await res.text()`, assert `expect(rawText).not.toContain("hung@teacher.local")`, parse JSON và assert mọi lớp trong `data.classes` có `teacher` bằng `{ name: "Thầy Hùng", email: "", image: null }`.
- **Success criteria:** Test chạy fail vì `loadOrgTeacher` vẫn đang trả `user.email`.
- **Verify:** `pnpm --filter server exec vitest run src/student.test.ts src/routes/student-session-detail.test.ts src/routes/student-schedule.test.ts` exits non-zero with assertion failure (passing test is a failure).

### Task 1.4 — TDD Green: Stop selecting `user.email` in `loadOrgTeacher`
- **Goal:** `loadOrgTeacher` không đọc `user.email` từ DB và trả `email: ""` để tương thích tab cũ trong rolling deploy.
- **Target files and symbols:** `apps/server/src/routes/student-class.ts` (`loadOrgTeacher`).
- **Steps:**
  1. Sửa `.select({ name: user.name, email: user.email, image: user.image })` thành `.select({ name: user.name, image: user.image })`.
  2. Trả `row ? { name: row.name, email: "", image: row.image } : null`.
  3. Thêm comment ngắn giải thích bất biến không select/trả email đăng nhập cá nhân của giáo viên và giữ `email: ""` để tương thích schema phía client cũ (không dùng plan ID hay số issue).
- **Success criteria:** Không còn truy vấn `user.email` trong `loadOrgTeacher`, toàn bộ 4 endpoint học viên không lộ email.
- **Verify:** `pnpm --filter server exec vitest run src/student.test.ts src/routes/student-session-detail.test.ts src/routes/student-schedule.test.ts` exits 0.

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
