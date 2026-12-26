---
phase: 4
title: "Quyền theo lớp: server và giao diện của giáo viên đứng lớp"
status: pending
priority: P1
effort: "XL"
dependencies: [1, 3]
---

# Phase 4: Quyền theo lớp

## Goal
`class_teacher` chỉ đọc và ghi được lớp được gán, không thấy tiền, không sửa kho gốc, và có đủ giao diện để làm việc hằng ngày. Vai trò `teacher` và `owner` không đổi hành vi.

## Bằng chứng
- Chưa luồng nào gán `class_teacher`, nên phase này lên production mà không ảnh hưởng ai.
- `loadSnapshot` coi thiếu vai trò là `teacher` (`snapshot.ts:324`); ba nơi gọi không truyền vai trò: `kernel.ts:664`, `kernel.ts:2639`, `assignments/index.ts:135`. Snapshot trả `tuitionFee` (`:961`) và `price` (`:986`) mà không xét vai trò.
- Nhiều route nhận `classId`, `studentId`, `promptId`, `deckIds` trong body và chỉ kiểm theo trung tâm, ví dụ `kernel.ts:2322`, `vocab-teacher.ts:397`, `reporting/index.ts:72`.
- `teacher_notification` không có người nhận; trạng thái đã đọc thuộc cả trung tâm (`packages/db/src/schema/teacher-notification.ts:28-50`). `notification-logs` không kiểm vai trò và trả nội dung có số tiền (`apps/server/src/routes/notification-logs.ts:111-165`).
- Tạo lại phòng Zoom gọi `forceEndLiveMeetingsAcrossPool`, kết thúc phòng đang dạy trên **mọi** tài khoản đang bật (`lib/zoom/zoom-pool.ts:560`; gọi ở `session-zoom-service.ts:1046`, `:1154`).
- `canManageClassStatus` không chỉ gác trạng thái lớp mà còn gác xóa ghi danh, đổi lịch, chốt khai giảng, ghi đè giáo trình và đồng bộ buổi (`kernel.ts:2015`, `:3005`, `:3323`; `syllabus.ts:834`; `curriculum-session-sync-service.ts:1250`).
- `canWriteMaterials` dùng chung cho kho gốc và tài liệu gắn lớp (`materials.ts:182-197`).
- MCP kiểm `TEACHER_EMAILS`, vai trò, trung tâm, không kiểm lớp (`lib/mcp/token-service.ts:246-267`).
- `loadOrgTeacher` hiện cùng một giáo viên cho mọi lớp (`student-class.ts:95`).

## Files
- Tạo bảng: `class_teacher_assignment` (`org_id`, `class_id`, `user_id`, `created_by`, `created_at`; unique `class_id`+`user_id`), `prompt_owner` (đề và bộ đề: người soạn, lớp, đã chia sẻ vào kho hay chưa), `teacher_notification_read` (thông báo, người đọc). Tài liệu dùng `created_by` và `class_material`; bộ từ dùng `class_id` sẵn có.
- Tạo: `apps/server/src/lib/access/route-scope-registry.ts`, `class-scope.ts`, `require-route-scope.ts` + test.
- Sửa server: `app.ts`, `snapshot.ts`, `kernel.ts`, `assignments/index.ts`, `materials.ts`, `vocab-teacher.ts`, `syllabus.ts`, `holidays.ts`, `reporting/index.ts`, `teacher-notifications.ts`, `notification-logs.ts`, `zoom-meeting.ts`, `mcp-tokens.ts`, `lib/zoom/session-zoom-service.ts`, `lib/notifications/teacher-submission-notify.ts`, `lib/mcp/token-service.ts`, `student-class.ts`, `packages/auth/src/role.ts`.
- Sửa giao diện: `packages/api/src/contracts.ts`, `apps/web/src/lib/repos/kernel.ts`, `lib/repos/materials.ts:717`, `class-roster-tab.tsx`, trang học viên, `class-shared-materials-tab.tsx`, `session-materials-modal.tsx`, `class-sessions-section.tsx`, `material-picker.tsx`, trình soạn đề.
- Test khẳng định quyền cũ phải sửa: `role.test.ts`, `class-status.test.ts`, `enrollment-removal.test.ts`, `class-materials.test.ts`, `materials.test.ts`.

## Phạm vi của route

| Phạm vi | Ý nghĩa với `class_teacher` |
|---|---|
| `class` | Mọi lớp suy ra từ path, query **và body** phải là lớp được gán |
| `student` | Học viên phải đang học hoặc từng học một lớp được gán |
| `filtered` | Handler tự lọc theo lớp; bắt buộc có test riêng |
| `bank-read` | Đọc nội dung đã chia sẻ vào kho chung |
| `own-content` | Nội dung mình soạn, hoặc thuộc lớp được gán |
| `self` | Hồ sơ của chính mình |
| `owner-only` | Luôn 403 |

## Steps
1. **Registry từ chối mặc định.** Mỗi route khai báo phạm vi, và **mọi** ID nhận vào kèm hàm phân giải. Middleware chỉ áp dụng cho `class_teacher`; route không khai báo trả 403.
2. **Hai test canh:** liệt kê route thật từ Hono và đỏ khi thiếu khai báo; đối chiếu với schema zod và đỏ khi có trường `*Id`/`*Ids` chưa khai báo.
3. **Snapshot:** bắt buộc nhận `role` và `userId`, bỏ mặc định `teacher`. Lọc lớp, ghi danh, học viên, buổi, bài giao, lượt làm theo lớp được gán. Năm lời gọi trong test cần thêm tham số, không đổi kỳ vọng.
4. **Nhãn đóng phí:** server tính `paid` hoặc `unpaid` cho từng cặp học viên–lớp. Đóng một phần là `unpaid`; không có hóa đơn thì không hiện nhãn. Tab Học viên và trang học viên hiện nhãn này thay cho "Chưa lập phiếu".
5. **Không lộ số tiền:** test quét cả trường lẫn chuỗi theo mẫu tiền tệ, trên mọi route `class_teacher` gọi được. `notification-logs` là `owner-only`.
6. **Thông báo:** lọc danh sách và email theo lớp được gán; trạng thái đã đọc theo từng người qua bảng mới.
7. **Tách quyền đang gộp chung:**
   - `class_teacher` **được**: dời, hủy, thêm buổi, sắp xếp buổi, điểm danh, gắn và thêm tài liệu cho lớp mình, chấm và trả bài, gửi tin từ mẫu có sẵn.
   - **Chỉ `owner`**: tạo, xóa, tạm dừng lớp, chốt khai giảng, ghi danh và xóa ghi danh, sửa giáo trình gốc, sửa kho gốc, sửa mẫu tin, kỳ nghỉ toàn trung tâm.
8. **Nội dung riêng:** đề, tài liệu, bộ từ do giáo viên thêm chỉ người soạn, giáo viên cùng lớp và `owner` thấy. `owner` chọn món nào đưa vào kho chung.
9. **Zoom:** đặt lại toàn bộ là `owner-only`. Với `class_teacher`, tạo lại phòng chỉ kết thúc đúng phòng đã ghim của buổi đó. Giới hạn cả `owner` trong các phòng của trung tâm mình.
10. **MCP tắt với `class_teacher`:** chặn cả bước cấp token lẫn bước dùng token, và ẩn mục MCP trong hồ sơ, để không ai tạo token rồi mới bị từ chối. `teacher` và `owner` vẫn dùng như cũ.
11. Trang học viên hiện giáo viên theo phân công; lớp chưa có phân công thì giữ cách cũ.

## Verification
- Ma trận mỗi phạm vi: lớp được gán, lớp không được gán, trung tâm khác, và **path đúng lớp nhưng body sai lớp**.
- Bộ test của `teacher` và `owner` xanh mà không đổi kỳ vọng.
- E2E lẻ với `class_teacher`: thấy 5 mục, vào buổi, điểm danh, giao đề có sẵn, thêm đề riêng, chấm, gửi tin mẫu, thấy nhãn đóng phí.
- Kiểm cả route trả file, xuất dữ liệu và audio.
- Rà soát bảo mật riêng trước khi phát hành R2.
- Staging: deploy lại R1, ghi biên bản quay lại.

## Quay lại
Deploy lại R1. Chưa ai mang `class_teacher` nên không ai bị ảnh hưởng.
