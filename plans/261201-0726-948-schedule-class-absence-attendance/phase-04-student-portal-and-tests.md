# Phase 4: Student Portal Sync & Targeted E2E Specs

## Goal

Đồng bộ hiển thị và bộ đếm chuyên cần ở Student Portal (`apps/student`) cho 3 loại vắng + buổi bù, và cập nhật/bổ sung kiểm thử E2E lẻ mục tiêu (`apps/e2e`, chạy port `8100–8105`, KHÔNG chạy full suite).

## Files to Create or Modify

- `apps/student/src/components/class/class-detail-view.tsx`
- `apps/student/src/components/class/class-lesson-list.tsx`
- `apps/student/src/components/schedule/student-schedule-view.tsx`
- `apps/student/src/components/class/class-detail-view.test.tsx`
- `apps/student/src/components/class/class-lesson-list.test.tsx`
- `apps/e2e/specs/daily-attendance.spec.ts`
- `apps/e2e/specs/schedule-views-and-events.spec.ts`
- `apps/e2e/specs/syllabus-class-curriculum.spec.ts`

## Tasks & Steps

### Task 4.1 — Đồng bộ Student Portal (`apps/student`)
- **Goal:** Giữ đúng mẫu số tổng số buổi khóa học khi học viên có `excused_shift`, phân biệt nhãn 3 loại vắng và hiển thị ngày bù/buổi bù.
- **Target files and symbols:** `class-detail-view.tsx` (`computeRingStats`), `class-lesson-list.tsx`, `student-schedule-view.tsx`, `class-detail-view.test.tsx`, `class-lesson-list.test.tsx`.
- **Steps:**
  1. Trong `computeRingStats`, loại bỏ các dòng `status === "absent" && attendance === "excused_shift"` khỏi `teachingSessions` và `heldLessons` để lớp 12 buổi có 1 `excused_shift` vẫn hiển thị `.../12`.
  2. Trên `ClassLessonList` và `StudentScheduleView`, hiển thị nhãn rõ ràng: `Vắng dời buổi · Bù dd/MM` (`excused_shift`), `Bảo lưu buổi` (`excused`), `Vắng không bù` (`unexcused`), và badge `Buổi bù (từ dd/MM)` khi `makeupFromDate != null`.
  3. Viết unit test kiểm tra số liệu ring và hiển thị 3 loại vắng trong `apps/student`.
- **Success criteria:** Unit test `apps/student` pass 100%, không rò rỉ `attendanceNote`.
- **Verify:** `pnpm --filter student test` exits 0.

### Task 4.2 — Cập nhật và chạy E2E lẻ mục tiêu (`apps/e2e`)
- **Goal:** Xác minh end-to-end luồng `/attendance` 5 trạng thái + hạn mức 3/3 + tự thêm buổi cuối khóa, `/schedule` View Ngày 3 khung giờ & 375px/320px không tràn ngang, và nhãn nút `+ Thêm buổi thủ công`.
- **Target files and symbols:** `apps/e2e/specs/daily-attendance.spec.ts`, `apps/e2e/specs/schedule-views-and-events.spec.ts`, `apps/e2e/specs/syllabus-class-curriculum.spec.ts`.
- **Steps:**
  1. Cập nhật selector nhãn radio mới trong `daily-attendance.spec.ts` và thêm kịch bản `excused_shift` (dùng 3/3, khóa ở lần 4, sinh buổi bù mới).
  2. Cập nhật assertion trong `schedule-views-and-events.spec.ts` kiểm tra 3 khung giờ `schedule-day-period-morning|afternoon|evening` và kiểm tra không tràn ngang ở 375px & 320px.
  3. Cập nhật selector `"+ Thêm buổi thủ công"` trong `syllabus-class-curriculum.spec.ts`.
  4. Chạy các spec lẻ liên quan với port override `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105`.
- **Success criteria:** Cả 4 spec E2E mục tiêu pass 100%.
- **Verify:** `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/daily-attendance.spec.ts specs/schedule-views-and-events.spec.ts specs/schedule-session-modal.spec.ts specs/syllabus-class-curriculum.spec.ts` exits 0.

## Verification

- `pnpm --filter student test` exits 0 và bộ 4 spec E2E lẻ exits 0.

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
