---
phase: 1
title: "API nơi sử dụng và thay thế"
status: completed
priority: P2
effort: "2.5h"
dependencies: []
---

# Phase 1: API nơi sử dụng và thay thế

## Goal
Server cho biết bản nháp đang nằm ở đâu và thay thế nguyên tử, không làm hỏng bài học viên đã làm.

## Files to Create / Modify
- Create: `apps/server/src/lib/assignments/replace-prompt-service.ts`, `apps/server/src/routes/assignments/prompt-replace.test.ts`
- Modify: `packages/api/src/contracts.ts` (schema body, kiểu usage, mã lỗi)
- Modify: `apps/server/src/lib/assignments/assignment-service.ts` (tách điều kiện xóa, export dọn audio)
- Modify: `apps/server/src/lib/assignments/class-assignment-service.ts` (export `hasValidPromptOptionBank`)
- Modify: `apps/server/src/routes/assignments/index.ts` (hai route, thêm dep `getMediaStore` để dọn file học viên trong bucket `MEDIA`)
- Modify: `apps/server/src/routes/student.ts` và `apps/server/src/routes/student-practice.ts` (chặn bắt đầu làm bài khi đề vừa đổi)

## Hợp đồng
- `GET /prompts/:id/usage` trả `{ classAssignments[], tests[], studyPacks[] }`; mục lớp học và bộ đề thi có `locked`; mục lớp học có thêm `inProgressCount`.
- `POST /prompts/:id/replace` nhận `{ replacementId, confirmedInProgressCount }`, trả `{ id, updated, skipped, deleted, deletedDraftCount }` (`deleted` là 0 hoặc 1). Các trường này đã có trong `KernelWriteEnvelope`.
- Mã lỗi mới: `PROMPT_REPLACEMENT_INVALID` (400), `PROMPT_REPLACEMENT_LOCKED` (409), `PROMPT_REPLACEMENT_CONFLICT` (409), `PROMPT_REPLACEMENT_IN_PROGRESS` (409, số bản làm dở nhiều hơn số giáo viên đã được cảnh báo). Thiếu ngân hàng lựa chọn dùng lại `PROMPT_OPTION_BANK_INVALID`.

## Tasks & Steps
1. Viết test đỏ theo ma trận bên dưới.
2. Usage: đề đã được xác nhận thuộc trung tâm, rồi ba truy vấn theo đề; `locked` tính bằng `EXISTS`. Self Study Plan không lọc theo trung tâm vì giáo viên có thể đặt đề của mình vào bộ hệ thống (`org_id IS NULL`) và lệnh xóa cũng không lọc; bộ thuộc trung tâm khác hiện tên chung, không lộ tiêu đề.
3. Replace: kiểm tra đề cũ (404, `DELETE_NOT_DRAFT`), kiểm tra bài thay thế, rồi một `db.batch`: xóa bản làm dở của các lượt giao được thay, ba UPDATE, một DELETE đề cũ.
4. Mỗi UPDATE mang điều kiện trong SQL: đề cũ còn là nháp của trung tâm, bài thay thế còn Sẵn sàng, nơi đó chưa bị khóa. Lệnh xóa bản dở dùng cùng điều kiện và chạy trước UPDATE. Điều kiện xét từng lượt giao (`ca.id`), gồm cả lượt giao từ Self Study Plan; mỗi bảng một câu lệnh nên batch không phải chia nhỏ. Không dùng lại guard của `recallClassAssignment` vì guard đó gắn với một lượt giao và loại Self Study Plan.
   Mọi câu lệnh còn kèm điều kiện số bản làm dở hiện tại không vượt `confirmedInProgressCount`. DELETE dùng lại điều kiện `NOT EXISTS` hiện có.
5. Trùng khóa `(pack, day, kind, source)` làm batch rollback và trả `PROMPT_REPLACEMENT_CONFLICT`.
6. `POST /api/student/assignments/:assignmentId/quiz/start` thêm điều kiện `class_assignment.prompt_id` vẫn là đề vừa đọc trong câu INSERT; đề vừa đổi thì trả 409 để ứng dụng học viên tự tải lại. `POST /api/student/practice/:testId/attempts` chặn tương tự khi bộ `(part, prompt_id)` đã khác lúc đọc.

## Ma trận test
| Ca | Kỳ vọng |
|---|---|
| Dùng ở cả ba nơi, chưa ai làm | 200, cả ba trỏ bài mới, tên lượt giao đổi, target và hạn nộp giữ nguyên, đề cũ mất |
| Một lượt giao đã nộp, một có bản làm dở | 200, chỉ lượt làm dở đổi, attempt dở và media bị xóa, `deleted: 0`; attempt đã nộp còn nguyên |
| Bị từ chối hoặc rollback khi có bản làm dở | attempt dở còn nguyên |
| Chỉ có `submitted_at`, hoặc bộ đề có attempt luyện tập | 409 `LOCKED`, không đổi |
| Khác kỹ năng, nháp, khác trung tâm, thư viện, chính nó, khác part khi có bộ đề, kèm Writing khi có Self Study Plan | 400 `INVALID`, không đổi |
| Matching thiếu ngân hàng | 400 `PROMPT_OPTION_BANK_INVALID` |
| Có bản làm dở mới xuất hiện sau khi hộp thoại mở | 409 `IN_PROGRESS`, không đổi |
| Lượt giao từ Self Study Plan có bản dở, lượt giao thường đã nộp | chỉ lượt đầu được thay, khóa file trong bucket `MEDIA` được xóa đúng |
| Đề nằm trong Self Study Plan hệ thống | hiện trong usage và được thay |
| Bài mới đã có trong cùng ngày của Self Study Plan | 409 `CONFLICT`, lớp học và bộ đề cũng không đổi |
| Đề cũ Sẵn sàng / khác trung tâm / vai trò trợ giảng | 409 / 404 / 403 |

## Verification
`pnpm --filter server exec vitest run src/routes/assignments src/routes/student`

## Rollback
Revert commit; không có thay đổi schema. Lượt đã thay không tự quay lại, giáo viên thay ngược bằng cùng tính năng hoặc sửa tại nơi dùng.
