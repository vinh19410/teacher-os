---
phase: 2
title: "Hộp thoại thay thế"
status: completed
priority: P2
effort: "2.5h"
dependencies: [1]
---

# Phase 2: Hộp thoại thay thế

## Goal
Giáo viên thấy bài đang dùng ở đâu, chọn bài thế chỗ và hoàn tất trong một hộp thoại.

## Files to Create / Modify
- Create: `apps/web/src/lib/repos/prompt-usage.ts`
- Modify: `apps/web/src/components/assignments/delete-draft-prompt-modal.tsx` và test
- Modify: `apps/web/src/lib/data-actions.ts`, `data-store-reducer.ts`, `repos/kernel.ts` (action `replace-assignment-prompt`)
- Modify: `apps/web/src/lib/use-kernel-form-submit.ts` và test (thông báo mã lỗi mới)
- Modify: `apps/web/src/routes/_auth/assignments/index.tsx` (truyền danh sách đề)
- Modify: `apps/student/src/components/quiz/quiz-take-view.tsx` (nộp bài gặp 404 thì tải lại đề và báo bài đã đổi)
- Modify: `apps/e2e/specs/assignment-bank.spec.ts` (một ca thay thế)

## Tasks & Steps
1. Viết test đỏ: không dùng; dùng chưa ai làm; có bản làm dở; dùng một phần bị khóa; khóa hết; không có bài phù hợp; tải usage lỗi; `DELETE_REFERENCED` khi usage đã cũ.
2. Trang chỉ mount hộp thoại khi có đề cần xóa, nên test trang không cần `QueryClient`. Usage tải bằng `useQuery` với `staleTime: 0`, `gcTime: 0`, và tải lại sau mọi lỗi 4xx. Tải lỗi thì giữ luồng xóa cũ vì server vẫn chặn, dùng câu mô tả trung tính.
3. Ô chọn dùng mẫu `Input` tìm kiếm và `Select` của `study-pack-editor-modal.tsx`; lọc theo luật thay thế trong `plan.md`. Luôn có dòng "Chọn bài thay thế", không chọn sẵn bài nào; lọc mất bài đang chọn thì bỏ chọn, để không thay nhầm bài không nhìn thấy.
4. Action mới không nằm trong `SIDE_QUERY_EXEMPT_ACTION_TYPES` để lịch và Self Study Plan của lớp tải lại; đồng thời làm mới query danh sách, chi tiết và từng mục của Self Study Plan.
5. Cảnh báo bản làm dở theo mẫu của hộp thoại thu hồi, kể cả câu nhắc khi số bản dở đang là 0. Thông báo kết quả nêu số bản dở đã xóa. Kết quả: `deleted: 1` đi theo `onDeleted`; `deleted: 0` báo số nơi đã thay, giữ bản nháp và đóng hộp thoại.
6. Sau `outcome-unknown`, nút tải lại đọc snapshot mới từ query cache (không đọc prop cũ) và chỉ gọi `onDeleted` khi bản nháp thật sự không còn; nếu còn thì tải lại usage.

## Verification
- `pnpm --filter web exec vitest run src/components/assignments src/lib/use-kernel-form-submit.test.tsx src/routes/_auth/assignments`
- Spec lẻ `assignment-bank.spec.ts` với port override, kèm ảnh ở ba viewport.
