---
phase: 1
title: "Mở khoá bổ sung bank trống"
status: completed
priority: P1
effort: "2h"
dependencies: []
---

# Phase 1: Mở khoá bổ sung bank trống

## Goal
Giáo viên lưu được bank còn thiếu của đề đã có lượt làm mà không nới khoá cho nội dung nào khác.

## Files to Create / Modify
- Create: `packages/api/src/lib/option-bank.ts`, `packages/api/src/lib/option-bank.test.ts`
- Modify: `apps/server/src/lib/assignments/option-bank.ts` (re-export parser)
- Modify: `apps/server/src/lib/assignments/class-assignment-service.ts` (`hasValidPromptOptionBank` gọi hàm chung)
- Modify: `apps/server/src/lib/assignments/assignment-service.ts`
- Modify: `apps/server/src/lib/mcp/server.ts` (thông báo khoá nội dung)
- Modify: `apps/server/src/lib/exam-import/publish-to-bank.ts`
- Test: `apps/server/src/routes/assignments/prompt-content-lock.test.ts`, `apps/server/src/lib/exam-import/publish-to-bank.test.ts`

## Tasks & Steps
1. Viết test đỏ trong `prompt-content-lock.test.ts`: đề headings bank `[]` + có attempt, PATCH `{optionBank}` hợp lệ → 200; GET chi tiết bài của học viên thấy bank mới; `questions_snapshot` không đổi.
2. Viết test giữ khoá: bank đã có nội dung; bank không phủ đáp án; kèm đổi `intro`/`questions`/`wordBank`; bản sao thư viện (`libraryRef`).
3. Chuyển `parseStrictOptionBank` và phần kiểm tra của `hasValidPromptOptionBank` sang `packages/api/src/lib/option-bank.ts` để server và CLI dùng chung một luật.
4. Trong `updateAssignmentPrompt`, tính riêng thay đổi bank và thay đổi nội dung khác. Chỉ bỏ qua khoá khi: chỉ bank đổi, bank đang lưu là `[]`, không có `groups`, không phải bản sao thư viện, và bank mới hợp lệ.
5. Câu UPDATE của nhánh này so khớp `option_bank` cũ để hai lượt lưu đồng thời không ghi đè nhau; không khớp thì trả 409.
6. Import: phần không nhận diện được dạng dùng dạng đầu tiên không cần bank; phần matching thiếu bank khiến đề và bộ đề ở `draft`.

## Bất biến
- `quiz_attempt.option_bank_snapshot` là `NULL` khi mọi bank rỗng (`apps/server/src/lib/quiz-review.ts:56`), nên lượt làm cũ đọc bank live; không ghi vào `quiz_attempt`.
- Đáp án là nhãn theo vị trí nên thêm bank không đổi kết quả chấm.

## Verification
- `pnpm --filter server exec vitest run src/routes/assignments/prompt-content-lock.test.ts src/lib/assignments`
- `pnpm --filter @teacher-os/api exec vitest run src/lib/option-bank.test.ts`
