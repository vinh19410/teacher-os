---
phase: 2
title: "Menu 5 mục và trang Hôm nay"
status: pending
priority: P1
effort: "M"
dependencies: [1]
---

# Phase 2: Menu 5 mục và trang Hôm nay

## Goal
Ở chế độ gọn, giáo viên thấy 5 mục cộng nhóm "Quản lý" đóng sẵn, và vào đúng buổi dạy bằng một lần bấm từ Hôm nay.

## Bằng chứng
- `TEACHER_NAV` có 20 mục hiển thị (`apps/web/src/components/layout/sidebar.tsx:35`) và cấp dữ liệu cho ⌘K.
- Thẻ trọng tâm và lịch hôm nay chỉ dẫn sang `/schedule` (`dashboard/focus-session-card.tsx`, `dashboard/today-schedule-section.tsx`).
- `teacherActiveKey`, breadcrumb và thông tin người dùng được tính trong `AppShell`, **ngoài** `DataProvider` (`app-shell.tsx:103-172`). Đọc chế độ ở đó sẽ ném lỗi.
- `NavGroup` chưa có trạng thái đóng/mở. Chân sidebar của app giáo viên là link `/profile`, chưa có menu tài khoản.
- `selectedDateISO` chỉ chọn dòng buổi. Hộp điểm danh mở bằng state nội bộ `modalDateISO` (`class-sessions-section.tsx:185`). Lớp cũ chưa có ngày cho `dateIso: null` (`dashboard-from-kernel.ts:529`).

## Files
- Tạo: `apps/web/src/components/layout/teacher-nav-simple.ts`, `apps/web/src/lib/use-teacher-ui-mode.ts`, `apps/web/src/components/today/*`.
- Sửa: `sidebar.tsx`, `app-shell.tsx`, `command-search/search-index.ts`, `routes/_auth/dashboard.tsx`, `routes/_auth/classes/$classId.tsx`, `components/class-detail/class-sessions-section.tsx`, `packages/ui/src/components/app-shell/nav-group.tsx`, `packages/ui/src/components/app-shell/user-footer.tsx` và test của chúng.

## Steps
1. `useTeacherUiMode()` là nguồn duy nhất cho mọi điểm rẽ nhánh. Dời phần tính theo chế độ vào khung nằm trong `DataProvider`.
2. Nav gọn: Hôm nay (`/dashboard`), Lịch dạy, Lớp học, Học viên, Bài tập & chấm bài (`/assignments`). Hồ sơ và Nhật ký cập nhật vào menu tài khoản ở chân sidebar.
3. Nhóm "Quản lý" đóng sẵn, chứa các mục còn lại theo quyền hiện tại, gồm "Lập lớp mới". `class_teacher` không thấy nhóm này. `NavGroup` thêm thuộc tính đóng/mở, mặc định giữ hành vi cũ để app học viên không đổi.
4. Active key và breadcrumb của chế độ gọn ánh xạ `/grading`, `/attendance`, `/analytics` về đúng 5 mục. ⌘K vẫn tìm được mục trong nhóm "Quản lý".
5. Trang Hôm nay:
   - Ca đang dạy hoặc sắp dạy ở trên cùng, có **Vào buổi dạy**, **Mở Zoom**, **Điểm danh**.
   - Danh sách ca trong ngày; mỗi dòng mở thẳng buổi đó.
   - "Việc cần làm": ca chưa điểm danh, bài chờ chấm, lớp chưa giao bài. Dùng lại dữ liệu của `reminder-cards.tsx`, bỏ nhắc nợ.
   - Ngày không có ca thì hiện ca gần nhất sắp tới.
6. Link sâu tới buổi: `?session=YYYY-MM-DD`, kèm `&action=attendance` để mở hộp điểm danh. **URL là nguồn duy nhất** cho buổi đang chọn: chọn buổi khác thì URL đổi theo, đổi tab không làm mất tham số sai chỗ.
7. Đường lui: lớp cũ chưa có ngày thì mở tab Buổi học và nút Điểm danh dẫn tới `/attendance` của hôm nay. Ngày không tồn tại thì về buổi mặc định.

## Verification
- Unit: nav theo chế độ và vai trò; ⌘K; `?session=` hợp lệ, sai định dạng, không tồn tại, lớp chưa có ngày.
- Mở buổi A, chọn buổi B, tải lại: vẫn ở buổi B.
- Nav cũ không đổi khi công tắc tắt. App học viên không đổi.
- E2E lẻ ở cả hai chế độ: từ Hôm nay bấm một lần tới đúng buổi; bấm một lần mở đúng hộp điểm danh.
- 3 viewport, sáng và tối, bàn phím; `pnpm design:compare`.

## Quay lại
Tắt công tắc, tải lại trang. Giao diện cũ còn nguyên.

## Rủi ro
- Link cũ từ email và thông báo: giữ mọi route cũ, chỉ đổi menu.
- Buổi chưa có phòng Zoom: nút thành "Tạo phòng Zoom" bằng luồng sẵn có.
