---
phase: 3
title: "Trang lớp 4 tab và khu Bài tập & chấm bài"
status: pending
priority: P1
effort: "M"
dependencies: [2]
---

# Phase 3: Trang lớp 4 tab và khu Bài tập & chấm bài

## Goal
Trang lớp chỉ còn 4 tab, giao bài và chấm bài ở một chỗ, không viết lại các phần đã chạy tốt.

## Bằng chứng
- Trang lớp hiện có 7 tab, tab đầu có 3 chế độ, tiêu đề có tới 4 nút (`apps/web/src/routes/_auth/classes/$classId.tsx:677-790`).
- Thẻ Ghi chú và hàng "Học phí / Thêm học viên" là JSX viết thẳng trong route (`:932-957`, `:992` trở đi), chưa phải component.
- `?tab=assignments` được phát từ trang chấm, MCP (`apps/server/src/lib/mcp/helpers.ts:48`) và e2e. `?tab=vocab`, `?tab=stats` cũng đang dùng.

## Files
- Tạo: `apps/web/src/components/class-detail/simple/*` (khung 4 tab), `apps/web/src/components/homework-hub/*`.
- Sửa: `$classId.tsx` (một điểm rẽ nhánh, tách phần dùng chung thành component), `routes/_auth/assignments/index.tsx`, `routes/_auth/grading/index.tsx`.

## Ánh xạ tab

| `?tab=` cũ | Tab mới |
|---|---|
| không có, `sessions`, `sessions-practice`, `curriculum` | Buổi học |
| `assignments`, `study-pack`, `stats` | Bài tập (mở đúng mục con) |
| `roster`, `notes` | Học viên |
| `materials`, `vocab` | Học liệu |

## Steps
1. Hàm ánh xạ thuần cho bảng trên, không ghi lại URL để link cũ và e2e không đổi.
2. Tách thẻ Ghi chú và hàng thao tác của tab Học viên thành component dùng chung cho cả hai giao diện. Khung 4 tab bọc:
   - Buổi học: `ClassSessionsSection`, `CurriculumManagementSection`.
   - Bài tập: `ClassAssignmentsTab`, `ClassStudyPackSection`, `QuestionTypeStatsPanel`.
   - Học viên: `ClassRosterTab`, thẻ Ghi chú, hàng thao tác theo quyền.
   - Học liệu: `ClassSharedMaterialsTab`, `VocabDeckList`.
3. Tiêu đề lớp giữ một nút chính theo tab. Chốt khai giảng, Tạm dừng, Chỉnh sửa, Sắp xếp buổi vào menu "Thêm".
4. Khu Bài tập & chấm bài: hai khung nhìn "Cần chấm" (mặc định khi có bài chờ) và "Đã giao", lọc theo lớp trong URL theo quy ước bộ lọc của `AGENTS.md`. Route `/assignments` và `/grading` đều còn.
5. Phát hành R1 với công tắc tắt. Bật cho một giáo viên, thu phản hồi, rồi mở rộng. Danh sách người thử do người dùng chọn.

## Verification
- Test **render**, không chỉ test hàm ánh xạ: mỗi giá trị trong `CLASS_DETAIL_TABS` và `LEGACY_TAB_VALUES` hiện đúng nội dung đặc trưng, gồm `assignmentId` và bộ lọc của `stats`.
- E2E lẻ: "← Về lớp" từ trang chấm; giao bài rồi chấm mà không rời khu Bài tập.
- Diễn tập trên staging: bật, dùng, tắt, tải lại, xác nhận giao diện cũ.
- 3 viewport; `pnpm design:compare`.

## Quay lại
Tắt công tắc. Nếu lỗi nằm ở phần tách dùng chung thì deploy lại R0.

## Điều kiện dừng
Người thử vẫn không tự vào được buổi dạy hoặc không tìm được chỗ giao bài: sửa ở phase 2–3 trước khi mở rộng.
