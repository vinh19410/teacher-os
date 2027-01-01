---
title: "Phase 3: Máy chủ giao bộ đề"
status: done
---

# Phase 3: Máy chủ giao bộ đề

## Goal
Giao, đổi hạn, thu hồi, thêm học viên và đọc một bộ đề như một nhóm.

## Tasks & Steps

### Task 3.1 — Migration
- Goal: ba cột mới và chỉ mục.
- Target files: `packages/db/src/schema/class-assignment.ts`, `packages/db/src/migrations/0147_*.sql` (sinh tự động).
- Steps: thêm `testDeliveryKey` (`test_delivery_key` text), `testTitle` (`test_title` text), `testPosition` (`test_position` integer), đều nullable; chỉ mục `class_assignment_class_delivery_idx` trên `(class_id, test_delivery_key)`; chạy `pnpm --filter @teacher-os/db db:generate`.
- Success criteria: SQL chỉ có `ADD` cột và `CREATE INDEX`, không dựng lại bảng.
- Verify: `grep -ciE "drop|__new_" packages/db/src/migrations/0147_*.sql` prints `0`; `pnpm --filter server exec vitest run src/lib/org-merge` exits 0.

### Task 3.2 — Failing tests
- Goal: mô tả nhóm bằng test.
- Target files: `apps/server/src/routes/class-test-delivery.test.ts` (mới), `student-class.test.ts`.
- Steps: test cho: giao bộ trộn kỹ năng tạo n dòng chung key, vị trí đúng; phần nháp hoặc thiếu ngân hàng lựa chọn từ chối cả bộ và nêu tên phần; bộ trống bị từ chối; vượt trần lớp; bộ đề ngoài trung tâm hoặc giáo viên không đọc được; sửa và xóa bộ đề sau đó không đổi bài đã giao; đổi hạn một phần đổi cả nhóm với một thông báo; thêm học viên vào đủ mọi phần với một thông báo; thu hồi thiếu key trả 409, đúng key xóa cả nhóm, có một phần đã nộp thì không xóa gì; bài buổi thi không lộ nhóm và trả 404 tới khi mở; học viên vào lớp muộn nhận đủ phần; thay đề bằng đề đã có trong nhóm bị từ chối; mở sớm một phần mở cả nhóm với một thông báo mang tên bộ đề; giáo viên đứng lớp giao được bộ đề họ đọc được, bộ đề không đọc được và không tồn tại cùng trả 404; nhóm đã lệch hạn hoặc lệch học viên được đưa về đồng nhất khi đổi hạn và thêm học viên; học viên đã rời lớp nhận 404; gửi lại cùng key không tạo thêm bài hay thông báo; bộ một phần vẫn thông báo bằng tên bộ đề; thu hồi dọn thông báo của bộ đề.
- Success criteria: test đỏ vì thiếu endpoint hoặc hành vi.
- Verify: `pnpm --filter server exec vitest run src/routes/class-test-delivery.test.ts` exits non-zero with assertion failures; a passing run is a failure.

### Task 3.3 — Create delivery
- Goal: `POST /classes/:id/assignments/test`.
- Target files: `packages/api/src/contracts.ts` (`classTestAssignSchema` = `testId` + `deliveryKey` UUID + `classAssignmentBaseFields`), `apps/server/src/lib/assignments/class-assignment-service.ts` (`createClassAssignmentsBulk` nhận `delivery?: { key, title }`), `apps/server/src/lib/assignments/test-delivery-service.ts` (mới), `apps/server/src/routes/kernel.ts`, `apps/server/src/lib/access/route-scope-registry.ts` (route mới, `testId: "handler"`, `studentIds: "student"`), `apps/server/src/lib/notifications/templates.ts`.
- Steps:
  1. Đọc bộ đề theo org và quyền đọc (`canReadTestSql`), phần theo `position`; gọi `refuseUnreadablePrompts`.
  2. Lỗi đề trả thêm nhãn phần, không trả tên đề mà giáo viên không đọc được.
  3. Gọi hàm giao nhiều đề với `delivery`, ghi ba cột trong cùng câu INSERT.
  4. Key đã có trong cùng lớp: trả kết quả cũ, không ghi, không thông báo. Key đã có ở lớp khác: 409. Câu INSERT đầu tự kiểm key chưa tồn tại để hai yêu cầu song song không cùng ghi.
  5. Chèn học viên bằng `INSERT … SELECT … json_each` để cả lần giao nằm trong một `db.batch` (nguyên tử); đường giao nhiều đề cũ giữ nguyên.
  6. Thêm sự kiện thông báo riêng cho bộ đề, dùng cho mọi số phần: `refType = "class_test_delivery"`, `refId` là key, liên kết tới trang bộ đề. Kiểm mọi nơi đọc `refType` trước khi thêm giá trị mới.
- Success criteria: các test giao xanh, test giao nhiều đề cũ không đổi.
- Verify: `pnpm --filter server exec vitest run src/routes/class-test-delivery.test.ts src/routes/class-assignment-bulk.test.ts src/lib/access` exits 0 once the recall, deadline, targets and release cases are excluded with `-t`; those belong to Task 3.4.

### Task 3.4 — Group operations
- Goal: đổi hạn, thu hồi, thêm học viên theo nhóm.
- Target files: `class-assignment-service.ts` (`recallClassAssignment`, `updateClassAssignmentDeadline`), `kernel.ts` (targets, DELETE, PATCH), `replace-prompt-service.ts`.
- Steps:
  1. Thu hồi: mọi câu dùng tập id của nhóm (truy vấn con theo org, lớp và key) trong một `db.batch` chín câu; `?delivery=<key>` phải khớp, không khớp trả 409 `ASSIGNMENT_IN_TEST`.
  2. Đổi hạn: chỉ coi là không đổi khi mọi dòng trong nhóm đã có hạn đó; một UPDATE theo nhóm, người nhận là học viên còn ít nhất một phần chưa nộp, một thông báo.
  3. Thêm học viên: chèn cho mọi dòng trong nhóm, giữ dưới 50 câu mỗi batch bằng `INSERT … SELECT … json_each`. Nâng `target_scope` lên `class` là một điều kiện cho cả nhóm: không học viên đang học nào thiếu phần nào.
  4. Mở sớm và tự mở (`exam-release.ts`): trong câu UPDATE của `openLocked`, mở rộng id ra mọi dòng cùng key, org và lớp; mỗi key một thông báo mang tên bộ đề, các bài lẻ gộp như cũ. Giới hạn 20 id của yêu cầu giữ nguyên vì một id đại diện cả nhóm.
  5. Thu hồi dọn thông báo theo `(class_assignment, id bất kỳ trong nhóm)` hoặc `(class_test_delivery, key)`.
  6. Thay đề: từ chối khi đề thay thế đã có trong nhóm.
- Success criteria: toàn bộ test ở 3.2 xanh.
- Verify: `pnpm --filter server exec vitest run src/routes/class-test-delivery.test.ts src/routes/class-assignment-recall.test.ts src/routes/class-assignment-deadline.test.ts src/routes/class-assignment-targets.test.ts src/routes/exam-session-release.test.ts` exits 0.

### Task 3.5 — Read side
- Goal: client biết nhóm.
- Target files: `contracts.ts` (`KernelClassAssignmentRow.testDelivery`, `studentAssignmentSchema.testDelivery`, optional `{ key, title, position }`), `routes/snapshot.ts`, `routes/student-class.ts`, `routes/student.ts` (`GET /test-deliveries/:key`), `lib/notifications/daily-deadline-reminder.ts`, `lib/notifications/templates.ts`.
- Steps:
  1. Trả `testDelivery` chỉ khi có key. Không thêm trường vào quiz detail và summary: hai schema đó `.strict()` nên tab học viên mở từ trước sẽ lỗi. Màn làm bài lấy key từ `returnTo` (phase 4).
  2. `GET /api/student/test-deliveries/:key` đăng ký `requireStudent` và `openDueExams`, dùng `loadClassAssignmentItems` mode `overview` (bắt buộc đang học lớp) cộng điều kiện key, sắp theo `position`, 404 khi không có dòng nào.
  3. Số bài của buổi học trong `student.ts` (danh sách buổi và chi tiết buổi) đếm mỗi key một lần.
  4. Thư nhắc hạn gộp các phần cùng key thành một mục mang tên bộ đề, kèm `linkPath` tới trang bộ đề ở cả HTML và text.
- Success criteria: học viên khác, trung tâm khác, bài còn khóa đều nhận 404.
- Verify: `pnpm --filter server exec vitest run src/routes/class-test-delivery.test.ts src/routes/student-class.test.ts src/lib/notifications` exits 0.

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
