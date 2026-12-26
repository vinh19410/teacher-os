---
phase: 5
title: "Trung tâm, lời mời và khu nền tảng"
status: pending
priority: P1
effort: "L"
dependencies: [4]
---

# Phase 5: Trung tâm, lời mời và khu nền tảng

## Goal
Super admin tạo trung tâm và mời chủ trung tâm từ `/platform`. Người được mời vào đúng trung tâm mà không cần sửa biến môi trường. Có công cụ ngưng và khôi phục thành viên để lùi code an toàn.

## Bằng chứng
- Email ngoài `TEACHER_EMAILS` thành `student` khi đăng ký (`packages/auth/src/role.ts:161-185`) và bị 403 trước khi tra tư cách thành viên (`apps/server/src/app.ts:402-457`, gọi ở `:569`).
- Repo cố ý chặn đăng ký mật khẩu cho email đặc quyền để tránh bị chiếm trước (`packages/auth/src/index.ts:131-139`, `:566`), nhưng chỉ cho email trong hai danh sách cấu hình. Vai trò gán lúc tạo tài khoản, trước khi xác minh email (`:693`).
- Hệ thống lấy tư cách thành viên sớm nhất và tự tạo trung tâm khi không có dòng nào (`app.ts:596-622`).
- `membership` không có cột trạng thái (`packages/db/src/schema/membership.ts:12`). Đổi vai trò sang giá trị lạ không chặn được code cũ; xóa dòng thì code cũ tự tạo trung tâm mới.
- **Nơi nhận đăng ký website không cố định:** `resolve-lead-org.ts:42-87` chọn trung tâm của email đầu tiên trong `TEACHER_EMAILS` có quyền tài chính. Khi người đó thành `class_teacher`, đăng ký mới chảy sang trung tâm của giáo viên kế tiếp. `student-provisioning.ts:41-83` có cùng lỗi, và không đọc trung tâm của lời mời.
- `student_invitation` đã có đủ gửi, gửi lại, hủy, chống trùng (`kernel.ts:968-1197`).
- Quy tắc khảo sát dùng chung tự gửi cho học viên của mọi trung tâm (`apps/server/src/lib/feedback/trigger-engine.ts:181`, `:464`), nên khách hàng mới sẽ nhận khảo sát không phải của mình.

## Files
- Tạo bảng: `center` (`org_id` khóa chính, `display_name`, `status`, `is_default_intake`, `portal_enabled`, `created_by`, `created_at`), `staff_invitation` (chỉ cho `owner` và `class_teacher`: `org_id`, `email`, `role`, băm token, `status`, hạn dùng), `membership_suspension` (dòng gốc, lý do, thời điểm).
- Tạo: `apps/server/src/routes/platform-centers.ts`, `staff-invitations.ts`, `lib/access/membership-suspension.ts` + test; màn "Trung tâm" trong `apps/admin`; màn nhận lời mời trong `apps/lms`.
- Sửa quyền và đăng nhập: `packages/auth/src/role.ts`, `index.ts`, `student-provisioning.ts`, `apps/server/src/app.ts`, `resolve-lead-org.ts`, `lib/feedback/trigger-engine.ts`, `lib/mcp/token-service.ts` (cổng email), `snapshot.ts`, `contracts.ts`, `app-shell.tsx:245` (tên trung tâm).
- Sửa địa chỉ: `apps/admin/vite.config.ts`, `src/main.tsx`, `src/components/not-found.tsx`, `apps/lms/src/worker.ts`, `routes-matcher.ts`, `security-headers.ts`, `legacy-redirect.ts`, `vite.config.ts`, `apps/lms/scripts/assemble-dist.mjs`, `packages/infra/src/topology.ts`, hai workflow deploy, `scripts/topology-drift.test.mjs`.
- Test tham chiếu `/admin`: `apps/e2e/specs/helpers.ts`, `origins.ts`, các spec `admin-auth`, `lms-unified-domain`, `student-wrong-role-redirect`, `student-feedback-form`, `admin-self-study-pack-edit`, `admin-zoom`; unit test ở `apps/admin`, `apps/student`, `apps/web`, `apps/lms`, `packages/infra`.
- Tài liệu: `docs/system-architecture.md`, `docs/project-roadmap.md`, runbook, `AGENTS.md`.

## Steps
1. **Địa chỉ `/platform`:** phục vụ `apps/admin` ở `/platform`. `/admin` chuyển hướng 302 sang `/platform`, giữ path và query. Tên miền cũ `admin.<domain>` đổi đích sang `/platform`. API `/api/admin/*` giữ nguyên. Không giao `/admin` cho mục đích mới trong cùng bản phát hành.
2. **Trung tâm:** super admin tạo trung tâm, xem danh sách và số đếm. Quy tắc và biểu mẫu khảo sát dùng chung **không áp dụng** cho trung tâm có trong bảng `center`; các trung tâm cũ giữ nguyên như hiện nay.
3. **Nhận lời mời là nơi duy nhất nâng quyền.** Đăng ký không bao giờ tự nâng quyền theo lời mời. Khi nhận cần đủ: token còn hạn và chưa dùng, đang đăng nhập, email đã xác minh, email khớp. Nhận xong thì thu hồi các phiên khác và vô hiệu mật khẩu đặt trước khi xác minh. Token lưu dạng băm.
4. **Bảng trạng thái người nhận:**

   | Tình trạng | Kết quả |
   |---|---|
   | Chưa có tài khoản | Tạo tài khoản, xác minh email, rồi nhận |
   | `student` không có ghi danh | Đổi thành `teacher`, dọn hồ sơ học viên tự tạo còn trống |
   | `student` đang học | Từ chối, hướng dẫn dùng email khác |
   | `teacher` đã có trung tâm riêng có dữ liệu | Từ chối, phải qua quy trình gộp |
   | `admin` | Từ chối |

5. **Cổng vào:** đọc tư cách thành viên trước rồi mới xét cổng, cho cả nhánh có và không có cookie. Cho qua nếu email trong `TEACHER_EMAILS` hoặc là `owner`/`class_teacher` của một trung tâm trong bảng `center`. Người có lời mời hoặc từng bị ngưng không được tự tạo trung tâm. Áp dụng cùng quy tắc ở cổng MCP cho `owner`.
6. **Học viên:** giữ `student_invitation`; `provisionStudentForUser` ưu tiên trung tâm của lời mời đang chờ.
7. **Nơi nhận mặc định:** có trung tâm `is_default_intake` thì đăng ký website và học viên lạ vào đó; chưa có thì giữ cách cũ. Áp dụng cả cho các script tự phân giải theo `TEACHER_EMAILS`.
8. **Ngưng và khôi phục thành viên:** `suspend` lưu dòng gốc, chuyển dòng `membership` sang một trung tâm rỗng riêng, xóa phiên đăng nhập. Code cũ hiểu được trạng thái này: người đó vào và thấy trống, không thấy dữ liệu của ai. `restore` trả lại nguyên dòng. Chờ hơn 300 giây rồi mới deploy lùi.

## Verification
- **Kịch bản chiếm tài khoản:** kẻ khác đăng ký trước bằng email được mời; chủ email nhận lời mời; mật khẩu và phiên của kẻ kia không dùng được nữa.
- Test từng dòng ở bảng trạng thái; token hết hạn, dùng lại, sai email, bị thu hồi.
- Cách ly: chủ trung tâm A gọi API của trung tâm B đều bị từ chối.
- Hạ vai trò của email đầu tiên trong `TEACHER_EMAILS` không đổi nơi nhận đăng ký khi đã có trung tâm mặc định.
- Học viên được mời vào trung tâm B không rơi vào trung tâm mặc định.
- Học viên của trung tâm mới không nhận khảo sát dùng chung; học viên trung tâm cũ vẫn nhận như trước.
- **Diễn tập lùi code** trên staging bằng tài khoản **có** trong `TEACHER_EMAILS`: ngưng, chờ, deploy R1, xác nhận không thấy dữ liệu của trung tâm; tiến lại, khôi phục.
- Chạy các spec lẻ tham chiếu `/admin` trước khi merge vào `develop`, vì PR vào `develop` không chạy e2e.
- Rà soát bảo mật riêng trước khi phát hành R3.

## Quay lại
Ngưng mọi thành viên `owner`/`class_teacher` mới, chờ hơn 300 giây, rồi deploy lại R2. Chỉ mời tài khoản thử tới hết phase 6. Giữ nguyên `TEACHER_EMAILS` tới hết phase 8.
