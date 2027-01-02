# 2027-01-02 — Fix student class card session progress (#1447)

## Bối cảnh
Trên `/student/classes` và `/student/`, `ClassCard` hiển thị `Buổi 0/N` vì `studentClassColumns` (`apps/server/src/routes/student-class.ts`) đọc cột legacy `class.sessions_done` (không còn writer từ Wave 4). Trong khi đó `ClassDetailView` tự tính tiến độ từ `detail.lessons` qua `computeRingStats`.

## Quyết định kỹ thuật
- Tách pure helper `computeStudentSessionProgress` và `isExcusedShiftLesson` vào `packages/api/src/student-session-progress.ts` để server và client dùng chung một nguồn chân lý duy nhất.
- Giữ nguyên `cancelled` trong mẫu số `total` (loại `holiday` và `excused_shift`) để khớp tuyệt đối với `design-seed.ts` (2/5), `ClassDetailView`, `ClassLessonList` và `/sessions/:date`.
- Không thêm logic `date <= todayVN` (`#973` phía giáo viên) vì cổng học viên cố tình chỉ đếm buổi đã điểm danh (`completed`/`absent`) — `student-class-detail.spec.ts` assert `1/4` khi có buổi quá hạn chưa điểm danh.
- Dùng `lessons.length > 0 ? teaching : safeFallback` để chỉ fallback về `class.sessions_total` khi enrollment chưa có dòng `lesson` nào (`invited` hoặc chưa materialize).
- Gỡ hoàn toàn `classTable.sessionsDone` khỏi `studentClassColumns` và `StudentClassRow`, bắt buộc truyền `progress` vào `toStudentClass`, và tái sử dụng `lessonRows` (nhóm theo `enrollmentId` trước lọc `paused`) ở `/schedule`.
- Giữ nguyên wire schema `studentClassSchema` và không drop cột DB `class.sessions_done` (an toàn khi rolling deploy beta).

## Kiểm chứng
- `rg "classTable\.sessionsDone|sessions_done" apps/server/src/routes/student*.ts` → 0 match.
- `pnpm check` → exit 0; `pnpm check-types` → exit 0.
- Vitest: `@teacher-os/api` 10/10, `server` 84/84, `student` 48/48.
- E2E lẻ `specs/student-class-detail.spec.ts` (`CAPTURE_POT=1 POT_PREFIX=1447`) → 4/4 pass; 8 ảnh POT tại `plans/reports/1447-*.png`.
- Code review độc lập: Approve (`0 Critical / 0 Important / 5 Minor`, Merge Risk `LOW`).

## Follow-up ghi nhận (ngoài scope #1447)
- `apps/student/src/components/class/class-lesson-list.tsx:1359`: `teachingLessons`/`heldCount` bỏ `holiday` nhưng chưa bỏ `excused_shift`.
- `apps/server/src/routes/student.ts:2630`: `inArray(classSessionMeeting.classId, classIds)` chưa chunk theo `STUDENT_D1_IN_ARRAY_CHUNK`.
- `apps/server/src/routes/student.ts` (`/sessions/:date`): `totalTeachingSessions` dedupe theo ngày.
