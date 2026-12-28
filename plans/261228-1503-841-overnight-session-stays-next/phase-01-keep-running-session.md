---
phase: 1
title: "Giữ buổi đang diễn ra qua nửa đêm"
status: completed
priority: P2
effort: "1h"
dependencies: []
---

# Phase 1: Giữ buổi đang diễn ra qua nửa đêm

## Goal
Bốn nơi chọn buổi kế tiếp dùng chung một quy tắc cho buổi bắt đầu hôm qua mà chưa hết giờ.

## Files to Create / Modify
- Modify: `packages/api/src/vietnam-date.ts`, `packages/api/src/vietnam-date.test.ts`
- Modify: `apps/server/src/routes/student-class.ts`, `apps/server/src/student.test.ts`
- Modify: `apps/student/src/lib/student-overview-selectors.ts`, `apps/student/src/lib/student-overview-selectors.test.ts`
- Modify: `apps/student/src/components/class/class-lesson-list.tsx`, `apps/student/test/class-detail.test.tsx`
- Create: `apps/student/src/lib/use-now-ms.ts`
- Modify: `apps/student/src/routes/_auth/index.tsx`, `apps/student/src/routes/_auth/schedule.tsx`
- Create: `apps/student/test/overnight-session-refresh.test.tsx`
- Modify: `apps/student/src/components/schedule/student-schedule-view.tsx`, `apps/student/src/components/schedule/student-schedule-view.test.tsx`

Mọi lệnh test chạy qua `ak host gate -- <lệnh>`.

## Tasks & Steps

### Task 1.1 — Test đỏ ở server
- Goal: có test tái hiện lỗi của issue.
- Target: `apps/server/src/student.test.ts`, khối `nextSession skips ended today sessions (#395)`.
- Steps: thêm khối `session running past midnight (VN)` gọi `loadNextSession` với `now` cố định cho các ca: đang chạy lúc 00:00:00 và 00:29:59; đúng 00:30:00; hôm qua sai giờ; hôm qua `cancelled`; hôm qua `holiday`; hôm qua `completed` còn giờ; buổi cách hai ngày.
- Verify: `pnpm --filter server exec vitest run src/student.test.ts` phải **đỏ** ở hai ca đang chạy, vì nhận buổi tối hôm sau thay cho buổi khuya. Nếu hai ca này xanh thì test sai.

### Task 1.2 — Hàm dùng chung
- Goal: có `isRunningPastMidnight(session: { date: string | null; time: string; dur: number }, now: Date): boolean`.
- Target: `packages/api/src/vietnam-date.ts`, đặt sau `vietnamSessionEndMs`.
- Steps: trả `false` khi `session.date !== addDaysISO(vietnamTodayISO(now), -1)`; sau đó trả `end != null && end > now.getTime()` với `end = vietnamSessionEndMs(date, time, dur)`. Thêm test: đang chạy, `end == now`, hôm nay, cách hai ngày, `date` null, sai giờ, `dur` 0, và 31/12 sang 01/01.
- Verify: `pnpm --filter @teacher-os/api exec vitest run src/vietnam-date.test.ts` thoát mã 0.

### Task 1.3 — Server
- Goal: `loadNextSession` trả buổi khuya đang chạy.
- Target: `loadNextSession` trong `apps/server/src/routes/student-class.ts`.
- Steps:
  1. Đổi cận dưới của truy vấn thành `addDaysISO(todayISO, -1)`.
  2. Trong vòng lặp, khi `row.date < todayISO`: bỏ qua nếu `isRunningPastMidnight(row, now)` sai, hoặc trạng thái là `cancelled` hay `holiday`.
  3. Cập nhật chú thích của hàm.
- Verify: lệnh ở Task 1.1 thoát mã 0, gồm cả các test #395 cũ.

### Task 1.4 — Client
- Goal: ba màn học viên theo cùng quy tắc.
- Steps:
  1. `selectTodaySchedule`, nhánh chính: nhận thêm buổi `upcoming` thỏa `isRunningPastMidnight`; sắp theo ngày, giờ, id.
  2. `selectTodaySchedule`, nhánh dự phòng: buổi hôm qua còn chạy đi vào `todayItems`; buổi hôm qua khác vẫn bị bỏ; sắp theo ngày, giờ, id.
  3. `findNextLessonId`: `l.date >= todayISO || isRunningPastMidnight(l, now)`.
  4. `student-schedule-view.tsx`: cùng thay đổi cho `nextSessionId` và nhánh `upcoming && !ended` của tab "Sắp tới". Không đổi nhánh huỷ, nghỉ lễ và lớp tạm dừng.
  5. Thêm test cho từng nơi, có ca buổi khuya đang chạy đi cùng buổi tối nay, và ca buổi khuya đã `completed` không làm ẩn danh sách sắp tới.
- Verify: `pnpm --filter student exec vitest run src/lib/student-overview-selectors.test.ts src/components/schedule test/class-detail.test.tsx` thoát mã 0.

### Task 1.5 — Màn đang mở tự chuyển buổi
- Goal: buổi khuya rời Dashboard và trang Lịch học sau khi hết giờ mà không cần mở lại trang.
- Steps:
  1. Tách đồng hồ một phút của `_auth/index.tsx` thành hook `useNowMs` và dùng lại ở `student-schedule-view.tsx`; prop `now` vẫn được ưu tiên.
  2. Thêm `hasEndedOvernightSession` vào `student-overview-selectors.ts`; dùng trong effect đổi ngày của `_auth/index.tsx` và trong `_auth/schedule.tsx` để tải lại.
  3. Thêm test dùng đồng hồ giả đi qua 00:30 cho cả hai màn.
- Verify: `pnpm --filter student exec vitest run` thoát mã 0.

### Task 1.6 — Kiểm tra chung
- Verify: `pnpm exec biome check .` và `pnpm check-types` đều thoát mã 0.

## Rủi ro và hoàn tác
Truy vấn đọc thêm tối đa một ngày buổi học của một lớp, theo chỉ mục `lesson_class_date_idx`. Không có migration; hoàn tác bằng cách revert commit.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output, with secrets, tokens and personal
  data redacted and each redaction named,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
