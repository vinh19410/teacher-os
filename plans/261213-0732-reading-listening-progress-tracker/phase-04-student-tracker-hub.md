---
phase: 4
title: "Phase 4: Student Progress Tracker Hub (/tracker)"
status: todo
priority: P2
effort: "0.75d"
dependencies: [1, 2, 3]
---

# Phase 4: Student Progress Tracker Hub (/tracker)

## Goal

Xây dựng màn hình trung tâm `/tracker` ("Tiến độ R/L") trên cổng học viên để tổng hợp mục tiêu, xu hướng điểm theo 3 ngưỡng màu, biểu đồ điểm yếu theo dạng câu & lý do sai, nhật ký bài làm, sổ lỗi sai và bảng Paraphrase Reading — luôn hoạt động trên PROD độc lập với cờ `VITE_STUDENT_PRACTICE_ENABLED`.

## Key Invariants & Pitfalls

- **Độc lập với cờ Practice (`#852`, `#1054`):** Không đặt gate `PRACTICE_ROUTES_LIVE` lên `/tracker`. Trong `student-nav.tsx`, mục `Tiến độ R/L` (`href: "/tracker"`) luôn xuất hiện ở `STUDENT_NAV` trong cả hai trạng thái `PRACTICE_ROUTES_LIVE = false` (PROD) lẫn `true` (Staging/E2E). Kiểm chứng kỹ `apps/lms/src/worker.ts` (đã cho `/student/*` đi qua SPA fallback).
- **Quy ước URL & filter của repo (`AGENTS.md`):** Mọi trạng thái lọc (`skill`, `tab`, `type`, `reason`, `feedback`, `q`, `page`) phải sống trong search params URL của TanStack Router; ô tìm kiếm từ khóa Paraphrase debounce ~300ms mới cập nhật URL; badge đếm gắn `aria-hidden="true"`.
- **Thiết kế responsive 3 viewport & token v2 (`DESIGN.md`):** Sử dụng token màu/typography chuẩn trong `packages/ui/src/styles/globals.css`, kiểm soát layout gọn gàng ở 1440×900, 768×1024 và 375×812 (table chuyển sang card hoặc cuộn ngang an toàn trên mobile).

## Files to Create / Modify

- Create: `apps/student/src/routes/_auth/tracker.tsx`
- Create: `apps/student/src/components/tracker/tracker-goal-card.tsx`
- Create: `apps/student/src/components/tracker/tracker-weakness-summary.tsx`
- Create: `apps/student/src/components/tracker/tracker-attempt-table.tsx`
- Create: `apps/student/src/components/tracker/tracker-mistakes-tab.tsx`
- Create: `apps/student/src/components/tracker/tracker-paraphrase-tab.tsx`
- Create: `apps/student/src/components/tracker/tracker-page.test.tsx`
- Modify: `apps/student/src/components/layout/student-nav.tsx`
- Modify: `apps/student/src/components/layout/student-nav.test.ts`

## Requirements

- [ ] Thêm route `/tracker` vào sidebar học viên (`student-nav.tsx`) và cập nhật `student-nav.test.ts` cho cả hai chế độ `PRACTICE_ROUTES_LIVE` `false`/`true`.
- [ ] Route `/tracker` validate search params chuẩn hóa (`skill`, `tab`, `type`, `reason`, `feedback`, `q`, `page`) và hiển thị segmented switch `Reading` | `Listening`.
- [ ] Tab `Tổng quan`: thẻ mục tiêu `/40` chỉnh sửa tại chỗ + chú giải 3 ngưỡng màu (`>=95%` xanh, `70–94%` vàng, `<70%` đỏ), thống kê Top dạng câu sai & Top lý do sai (bấm vào thanh để lọc nhanh sang tab `Sổ lỗi sai`), và bảng/danh sách bài làm đã nộp kèm trạng thái chữa lỗi & liên kết sang `attempt/$attemptId/detail`.
- [ ] Tab `Sổ lỗi sai`: lọc theo dạng câu, lý do sai, trạng thái nhận xét giáo viên; hiển thị đáp án mình / đúng, nguyên nhân gốc rễ, nhận xét giáo viên và nút `"Mở câu hỏi"` nhảy thẳng tới `#quiz-q-<N>`.
- [ ] Tab `Bảng Paraphrase`: bảng 2 cột (`Câu hỏi` ↔ `Bài đọc`) cho Reading, tìm kiếm debounce 300ms, phân trang và hộp hướng dẫn 3 bước Keyword Table có thể đóng/mở.

## Tasks & Steps

1. **Cập nhật điều hướng (`apps/student/src/components/layout/student-nav.tsx` & test):**
   - Thêm item `{ key: "tracker", label: "Tiến độ R/L", icon: LineChart, href: "/tracker" }` vào `STUDENT_NAV` ngay sau `assignments` (luôn bật).
   - Bổ sung `ACTIVE_KEY_BY_PREFIX["/tracker"] = "tracker"` và `STUDENT_PAGE_LABEL.tracker = "Tiến độ R/L"`.
   - Cập nhật `apps/student/src/components/layout/student-nav.test.ts` khẳng định thứ tự & sự hiện diện của `tracker` ở cả 2 cấu hình env.
2. **Xây dựng các component con trong `apps/student/src/components/tracker/`:**
   - `tracker-goal-card.tsx`: nhập mục tiêu Reading/Listening (`1..40`), hiển thị band quy đổi tham khảo và các chỉ số KPI (tỉ lệ đạt mục tiêu, % lỗi đã tự chữa, số nhận xét của giáo viên).
   - `tracker-weakness-summary.tsx`: thanh tiến độ ngang trực quan theo `questionType` và `reasonCode` kèm callback chọn nhanh bộ lọc.
   - `tracker-attempt-table.tsx`: hiển thị Ngày, Tên bài & nguồn (`Lớp` / `Tự luyện`), Kết quả `correct/total` kèm pill màu mục tiêu, Thời gian làm, Trạng thái chữa lỗi (`Đã chữa / Đang chữa / Chưa chữa / Không có câu sai`), badge số nhận xét GV.
   - `tracker-mistakes-tab.tsx`: thanh bộ lọc URL-driven và danh sách lỗi sai có nút nhảy về câu hỏi gốc.
   - `tracker-paraphrase-tab.tsx`: bảng Paraphrase Reading (hiển thị thông báo nhẹ nhàng hướng dẫn chuyển sang Reading nếu đang chọn tab Listening) + hướng dẫn 3 bước IDP.
3. **Lắp ghép route `apps/student/src/routes/_auth/tracker.tsx` & viết test (`tracker-page.test.tsx`):**
   - Test render trạng thái rỗng khi học viên chưa nộp bài R/L nào.
   - Test chuyển tab `Reading`/`Listening`, cập nhật mục tiêu `/40`, click vào thanh điểm yếu chuyển sang `Sổ lỗi sai` đã pre-filter, debounce search ở `Bảng Paraphrase`.

## Verification

- `pnpm --filter student test`
- `pnpm --filter student build`
- `pnpm check-types`
- `pnpm exec biome check .`
