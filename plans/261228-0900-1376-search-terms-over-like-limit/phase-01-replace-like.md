---
phase: 1
title: "Đổi LIKE sang instr"
status: completed
priority: P2
effort: "1h"
dependencies: []
---

# Phase 1: Đổi LIKE sang instr

## Goal
Không câu truy vấn nào ghép từ khóa người dùng vào mẫu `LIKE`.

## Files
- Tạo: `apps/server/src/lib/contains-text.ts`, `apps/server/src/search-long-terms.test.ts`
- Sửa: `apps/server/src/lib/assignments/assignment-service.ts`, `apps/server/src/lib/vocab/vocab-service.ts`, `apps/server/src/routes/leads.ts`, `apps/server/src/lib/notifications/requeue.ts`, chú thích ở `apps/server/src/routes/notification-logs.ts`, tên hai test ở `apps/server/src/lib/assignments/assignment-service.test.ts`

## Tasks

### Task 1.1: Test đỏ
- Goal: tái hiện lỗi trên cơ sở dữ liệu có giới hạn như D1.
- Target: `apps/server/src/search-long-terms.test.ts`, dùng `createD1TestClient` và `createD1TestDatabase`.
- Steps: nạp mỗi bảng ba dòng (khớp từ khóa tiếng Việt, khớp từ khóa ASCII, không liên quan), gọi sáu chỗ tìm với từ khóa 60 ký tự. Thêm một ca từ khóa ngắn: email hiện tại của học viên chọn được thông báo chỉ gửi trong ứng dụng khi gửi lại hàng loạt, nhưng không hiện nó trong nhật ký. Thêm ca từ khóa ngắn cho khách tiềm năng và bộ từ vựng: hoa thường ASCII, `%`, `_`, `\` hiểu theo nghĩa đen.
- Verify: `cd apps/server && pnpm exec vitest run src/search-long-terms.test.ts` thoát khác 0, 11 ca đỏ (ca email hiện tại xanh sẵn vì nó giữ hành vi cũ) với `LIKE or GLOB pattern too complex` hoặc 500. Xanh hết là sai.

### Task 1.2: Hàm dùng chung
- Goal: một chỗ duy nhất định nghĩa phép tìm chuỗi con.
- Target: `apps/server/src/lib/contains-text.ts`, hàm `containsText(column: SQLWrapper, term: string): SQL`.
- Steps: trả về ``sql`instr(lower(${column}), lower(${term})) > 0` ``; chú thích nêu giới hạn 50 byte của D1 và việc cột NULL cho NULL.
- Verify: no verification needed (Task 1.3 kiểm).

### Task 1.3: Thay ở bốn file
- Goal: cả sáu chỗ tìm dùng `containsText`.
- Steps:
  1. `assignment-service.ts`: `buildLikePatterns` đổi thành `caseVariants`, trả các biến thể không escape, không `%`; hai nơi gọi dùng `or(...variants.flatMap(v => [containsText(cột, v), …]))`.
  2. `vocab-service.ts`: bỏ `escapeLike`, dùng `trimmedQuery.toLowerCase()` cho `title` và `topic`.
  3. `leads.ts`: dùng `trimmedQ.toLowerCase()` cho `name` và `phone`.
  4. `requeue.ts`: dùng cho `student.name`, `recipientEmail`, `student.email`, `title`; giữ điều kiện `recipientEmail IS NOT NULL` khi không bật `matchCurrentStudentEmail`.
- Verify: lệnh ở Task 1.1 thoát 0, mọi ca xanh. `grep -rn "ESCAPE" apps/server/src --include=*.ts` chỉ còn `vocab-media.test.ts`.

### Task 1.4: Không đổi kết quả với từ khóa ngắn
- Goal: chứng minh hai vị từ tương đương.
- Steps: chạy phép so tạm thời (không commit) giữa vị từ cũ và mới trên các chuỗi có hoa thường, dấu, `%`, `_`, `\`, NULL; rồi chạy các test tìm kiếm sẵn có.
- Verify: phép so in `0 differences`; `cd apps/server && pnpm exec vitest run src/lib/assignments/assignment-service.test.ts src/routes/leads.test.ts src/routes/notification-logs.test.ts src/routes/mcp.test.ts src/routes/mcp-vocab.test.ts` thoát 0.

### Task 1.5: Cổng chung
- Verify: `pnpm exec biome check .`, `pnpm check-types` và `pnpm --filter server test` đều thoát 0.

## Rủi ro và lùi lại
Không có migration, không đổi hợp đồng API. Cả hai cách đều quét bảng vì mẫu `%…%` vốn không dùng được index. Lùi lại bằng cách revert commit.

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
