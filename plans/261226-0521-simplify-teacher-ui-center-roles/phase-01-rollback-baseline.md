---
phase: 1
title: "Mốc quay lại và công tắc giao diện"
status: pending
priority: P1
effort: "S"
dependencies: []
---

# Phase 1: Mốc quay lại và công tắc giao diện

## Goal
Có một bản production deploy lại được an toàn, và một công tắc theo từng tài khoản mà super admin bật tắt không cần deploy.

## Bằng chứng
- `/readyz` cộng số cột của mọi bảng rồi so `===` (`apps/server/src/routes/readiness.ts:74-104`). Một tính năng khác thêm cột là bản mốc trả 503.
- So tổng bằng `>=` không an toàn: cột thừa ở bảng này che cột thiếu ở bảng kia. Phải so theo từng bảng.
- Probe hiện là một chuỗi cộng dài bằng số bảng (khoảng 90). Kế hoạch thêm nhiều bảng nữa, nên câu lệnh không được dài theo số bảng.
- Snapshot được nạp lại sau mỗi lần ghi (`apps/web/src/lib/data-provider.tsx:144-160`), nên chế độ giao diện có thể đổi giữa phiên và làm mất nội dung đang gõ.

## Files
- Sửa: `apps/server/src/routes/readiness.ts`, `apps/server/src/readiness.test.ts`, và bốn test đọc `PROBE_QUERY`: `feedback-migration.test.ts`, `quiz-attempt-media-migration.test.ts`, `api-perf-phase2-migration.test.ts`, `grading-feedback-audio-migration.test.ts`.
- Tạo: `packages/db/src/schema/teacher-ui-mode.ts`, migration, export trong `schema/index.ts`.
- Sửa: `apps/server/src/routes/snapshot.ts` (`viewer`), `packages/api/src/contracts.ts:3363`, `apps/web/src/lib/repos/kernel.ts:558` và `:1111`.
- Tạo: `apps/server/src/routes/admin-teacher-ui.ts` + test, mount dưới `/api/admin`; `apps/admin/src/routes/_auth/teacher-ui.tsx` + mục menu.
- Sửa: `docs/production-release-runbook.md` (mục "Rollback code").

## Steps
1. Đổi probe: gửi **một** tham số JSON `{tên bảng: số cột cần}`, đọc bằng `json_each`, trả số bảng thiếu cột. Giữ body `{"ok":false}` giống nhau cho mọi lỗi.
2. Bảng `teacher_ui_mode`: `user_id` khóa chính, `mode` (`classic` | `simple`), `updated_by`, `updated_at`.
3. Server trả `viewer.uiMode` theo quy tắc:
   - `class_teacher` luôn là `simple`, không phụ thuộc công tắc.
   - `teacher` theo công tắc; không có dòng thì là `classic`.
   - Client không thấy trường này thì coi là `classic`.
4. Client **chốt chế độ theo lần tải trang**. Khi snapshot mới trả giá trị khác, hiện nhắc "Tải lại để đổi giao diện", không tự đổi giữa phiên.
5. API cho super admin, gác bằng `createRequireAdmin`: liệt kê giáo viên kèm chế độ, đổi cho một người, "Tắt cho tất cả".
6. **Thử lùi code trên staging là điều kiện chặn phát hành R0:** deploy một nhánh có thêm bảng, cột và migration, rồi deploy lại R0. Phải xác nhận hai điều: `/readyz` trả 200, và Alchemy chấp nhận thư mục migration thiếu file đã áp dụng. Nếu Alchemy từ chối, runbook phải dùng cách khác: giữ thư mục migration mới, chỉ lùi mã ứng dụng.
7. Phát hành R0. **Mốc quay lại là commit của R0**, vì bản trước nó vẫn so `===`. Hỏi người dùng trước khi đẩy tag.
8. Runbook: thứ tự quay lại từng bản, hai mốc cấm trong `plan.md`, và ưu tiên `git revert` riêng bản lỗi thay vì deploy lại mốc cũ nhiều tuần.

## Verification
- `/readyz`: thừa cột vẫn 200; bảng A thiếu một cột trong khi bảng B thừa cột vẫn 503; thiếu bảng vẫn 503.
- Test khẳng định độ dài câu SQL không tăng theo số bảng.
- Snapshot: ba quy tắc ở bước 3; đổi chế độ thì lần tải trang kế tiếp thấy ngay.
- Đổi chế độ khi đang gõ ghi chú lớp: nội dung không mất.
- `teacher` và khách bị từ chối ở API công tắc.

## Quay lại
Deploy lại commit trước. Bảng mới nằm yên. Không mất dữ liệu.
