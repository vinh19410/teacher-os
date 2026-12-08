---
title: "Phase 4: Teacher Mode Interactive Bell UI"
status: done
---

# Phase 4: Teacher Mode Interactive Bell UI

## Goal

Nâng cấp chuông thông báo trên topbar của `apps/web` thành inbox tương tác có auto-poll 15s, badge đếm số chưa đọc (từ `/api/teacher-notifications`, không sáng từ legacy `data.notifs`), click đánh dấu đã đọc và điều hướng an toàn tới màn chấm/xem bài, nút "Đánh dấu tất cả đã đọc", phím `Escape` để đóng, và cập nhật test harness + unit tests.

## Files to Create or Modify

- Create: `apps/web/src/lib/repos/teacher-notifications.ts`
- Create: `apps/web/src/lib/repos/teacher-notifications.test.ts`
- Modify: `apps/web/src/components/layout/notif-panel.tsx`
- Modify: `apps/web/src/components/layout/topbar.tsx`
- Modify: `apps/web/src/test/kernel-harness.tsx`
- Modify: `apps/web/src/components/layout/topbar.test.tsx`
- Modify: `apps/web/src/components/layout/notif-panel.test.tsx`
- Modify: `apps/web/src/components/layout/app-shell.test.tsx` <!-- Updated: Red Team Review -->

## Requirements

- [x] Mọi POST (`/read`, `/read-all`) gửi header `"content-type": "application/json"` và `body: "{}"` (khớp CSRF/content-type middleware trong `kernel.ts`).
- [x] `parseTeacherNotificationTarget` chặn mọi open redirect / protocol-relative URL, strip tiền tố `/teacher` nếu có, tách `{ to: pathname, search }` để TanStack Router (basepath `/teacher`) điều hướng đúng cả `/leads?status=new` lẫn `/students/:id?tab=profile` và `/grading/:attemptId`.
- [x] Badge chỉ hiện khi `unread > 0` (`1..99`, `>99` → `99+`); `data.notifs` cũ hiển thị ở section phụ read-only `"Lịch nghỉ & hệ thống"` (sắp xếp mới nhất trước).

## Tasks & Steps

### Task 4.1 — Repo Hooks & URL Parser (`apps/web`)

- **Goal:** Tạo repo client + TanStack Query hooks + parser `linkPath` an toàn kèm unit tests TDD.
- **Target files and symbols:**
  - `apps/web/src/lib/repos/teacher-notifications.test.ts`
  - `apps/web/src/lib/repos/teacher-notifications.ts` (`teacherNotificationsQueryKey`, `fetchTeacherNotifications`, `markTeacherNotificationRead`, `markAllTeacherNotificationsRead`, `useTeacherNotifications`, `useMarkTeacherNotificationRead`, `useMarkAllTeacherNotificationsRead`, `parseTeacherNotificationTarget`)
- **Steps:**
  1. Viết `apps/web/src/lib/repos/teacher-notifications.test.ts` kiểm tra `parseTeacherNotificationTarget` (`/grading/att-1`, `/students/st-1?tab=profile`, `/leads?status=new`, `/teacher/grading/att-2`, chặn `https://evil.test` / `//evil.test` / `/\evil`) và kiểm tra `markTeacherNotificationRead` / `markAllTeacherNotificationsRead` gửi POST kèm `content-type: application/json` và `body: "{}"`.
  2. Chạy `pnpm --filter web test src/lib/repos/teacher-notifications.test.ts` (Red).
  3. Tạo `apps/web/src/lib/repos/teacher-notifications.ts` với `staleTime: 10_000`, `refetchInterval: 15_000`, `refetchIntervalInBackground: false`, `401` handling qua `HttpError` và `reauth()` cả ở query lẫn `onError` của `useMarkTeacherNotificationRead` và `useMarkAllTeacherNotificationsRead` (chặn điều hướng khi mutation lỗi `401`). <!-- Updated: Red Team Review -->
- **Success criteria:** Parser và HTTP repo hooks hoạt động chính xác và pass unit tests.
- **Verify:** `pnpm --filter web test src/lib/repos/teacher-notifications.test.ts` exits 0.

### Task 4.2 — Nâng cấp `NotifPanel`, `TopbarActions`, Harness & Component Tests

- **Goal:** Nâng cấp UI chuông topbar, đồng bộ `kernel-harness.tsx` cho `app-shell.test.tsx`, và cập nhật/mở rộng `topbar.test.tsx` + `notif-panel.test.tsx`.
- **Target files and symbols:**
  - `apps/web/src/components/layout/notif-panel.tsx` (`NotifPanel`)
  - `apps/web/src/components/layout/topbar.tsx` (`TopbarActions`)
  - `apps/web/src/test/kernel-harness.tsx` (`startKernelServer`)
  - `apps/web/src/components/layout/notif-panel.test.tsx`
  - `apps/web/src/components/layout/topbar.test.tsx`
  - `apps/web/src/components/layout/app-shell.test.tsx`
- **Steps:**
  1. Cập nhật `apps/web/src/test/kernel-harness.tsx` để `GET /api/teacher-notifications` trả `200 { items: [], unread: 0 }` trước nhánh ghi `server.writes`, VÀ cập nhật `fetchSpy` trong `apps/web/src/components/layout/app-shell.test.tsx` để phân nhánh theo `url.pathname === "/api/teacher-notifications"` trả `{ items: [], unread: 0 }`.
  2. Nâng cấp `apps/web/src/components/layout/notif-panel.tsx`: thêm `role="dialog" aria-label="Danh sách thông báo"`, header có tiêu đề `"Thông báo"`, pill số mới và nút `"Đánh dấu tất cả đã đọc"` (khi `unread > 0`), danh sách `items` tương tác (`data-testid="teacher-notif-item"`), section phụ `"Lịch nghỉ & hệ thống"` cho `[...legacyNotifs].reverse()`, loading/error state, giữ nguyên classes responsive `max-md:fixed ...`.
  3. Nâng cấp `apps/web/src/components/layout/topbar.tsx`: dùng `useTeacherNotifications`, `useMarkTeacherNotificationRead`, `useMarkAllTeacherNotificationsRead`, `useNavigate`, `useQueryClient`; render badge số unread (`99+` nếu > 99) chỉ khi `unread > 0`; xử lý phím `Escape` theo đúng pattern `UserFooter` (listener trên `document`, kiểm `!event.defaultPrevented && !document.querySelector(OPEN_DIALOG_SELECTOR)`, gọi `event.preventDefault()`, đóng popover, trả focus về nút chuông); click bất kỳ item nào (đã đọc lẫn chưa đọc) đều đóng popover + `navigate(target)` (nếu chưa đọc `readAt === null` thì gọi `markReadMutation.mutate(item.id)` và invalidate query đích như `gradingQueueQueryKey` / `leadsAllQueryKey` / `["kernel"]` để vượt `staleTime: Infinity`).
  4. Cập nhật `apps/web/src/components/layout/notif-panel.test.tsx` và `apps/web/src/components/layout/topbar.test.tsx` (bọc `QueryClientProvider` hoặc mock repo hooks) kiểm chứng toàn bộ hành vi mới + legacy `data.notifs` không tạo badge + `Escape` phân tầng + click item đã đọc. <!-- Updated: Red Team Review -->
- **Success criteria:** Tất cả test shell/topbar/panel pass 100%, responsive classes đầy đủ cho desktop/tablet/mobile.
- **Verify:** `pnpm --filter web test src/lib/repos/teacher-notifications.test.ts src/components/layout/topbar.test.tsx src/components/layout/notif-panel.test.tsx src/components/layout/app-shell.test.tsx` exits 0.

## Todo

- [x] Viết test + cài đặt `apps/web/src/lib/repos/teacher-notifications.ts`
- [x] Cập nhật `apps/web/src/test/kernel-harness.tsx`
- [x] Nâng cấp `notif-panel.tsx` và `topbar.tsx`
- [x] Cập nhật `notif-panel.test.tsx` và `topbar.test.tsx`, chạy toàn bộ test shell (Green)

## Verification

```bash
pnpm --filter web test src/lib/repos/teacher-notifications.test.ts src/components/layout/topbar.test.tsx src/components/layout/notif-panel.test.tsx src/components/layout/app-shell.test.tsx
```

## Success Criteria

Toàn bộ unit/component tests của `apps/web` layout & notifications repo pass không lỗi.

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
