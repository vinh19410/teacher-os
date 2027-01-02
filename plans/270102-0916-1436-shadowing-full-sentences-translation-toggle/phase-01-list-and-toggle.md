---
phase: 1
title: "Danh sách, nút bật/tắt và cuộn"
status: completed
priority: P1
effort: ""
dependencies: []
---

# Phase 1: Danh sách, nút bật/tắt và cuộn

## Goal
Danh sách câu hiện trọn câu kèm bản dịch, có nút «Bản dịch» được ghi nhớ và tự cuộn tới câu đang luyện.

## Files to Create / Modify
- Create: `packages/ui/src/components/quiz/use-shadowing-translation.ts`
- Create: `packages/ui/src/components/quiz/use-sentence-list-scroll.ts`
- Create: `packages/ui/src/components/quiz/shadowing-sentence-list.tsx`
- Create: `packages/ui/src/components/quiz/shadowing-sentence-list.test.tsx`
- Modify: `packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx`
- Modify: `packages/ui/src/components/quiz/shadowing-lesson-workspace.test.tsx`

## Tasks & Steps

### Task 1.1 — Viết test trước
- Goal: có test mô tả hành vi mới và chúng đỏ vì chưa có code.
- Target files: `shadowing-lesson-workspace.test.tsx`, `shadowing-sentence-list.test.tsx`.
- Steps: xóa `localStorage` trước mỗi test; thay test «toggles Vietnamese translation» cũ; thêm các trường hợp:
  1. Mặc định mọi bản dịch hiện trong danh sách và câu đang luyện; một lần bấm ẩn hết, bấm lại hiện hết.
  2. Tắt rồi đổi câu vẫn tắt; unmount rồi render lại vẫn tắt.
  3. `localStorage` ném lỗi khi đọc và ghi: vẫn hiện bản dịch, nút vẫn hoạt động.
  4. Câu thiếu bản dịch hoặc chỉ có khoảng trắng: dòng đó chỉ có câu tiếng Anh; nút còn khi câu khác có bản dịch và mất khi cả bài không có.
  5. Huy hiệu điểm, số thứ tự, `aria-current` còn nguyên.
  6. Cuộn với khung giả: câu chưa thấy được đưa lên gần mép trên; câu đang thấy thì vị trí không đổi; câu nằm trong `<ol>` nhưng dưới mép màn hình vẫn được đưa lên; lần đầu tức thời, đổi câu cuộn mượt, giảm chuyển động thì tức thời; `scrollIntoView` không được gọi.
  7. Render lại với mảng `sentences` mới cùng nội dung và điểm mới: không có lệnh cuộn.
  8. Bấm «Bản dịch»: câu đang luyện sát đáy vẫn thấy trọn; đã tự cuộn đi chỗ khác thì giữ câu đầu tiên đang thấy.
- Success criteria: test mới đỏ vì thiếu hành vi, không phải vì lỗi cú pháp.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz/shadowing` thoát khác 0 với lỗi assertion hoặc thiếu module mới; nếu xanh là sai.

### Task 1.2 — Ghi nhớ lựa chọn
- Goal: `useShadowingTranslation()` trả `[shown, setShown]`.
- Target files: `use-shadowing-translation.ts`.
- Steps: đọc khóa `teacher-os:shadowing-translation` một lần khi mount trong `try/catch`, chỉ `"off"` là tắt; `setShown` ghi trong `try/catch`.
- Verify: no verification needed (Task 1.4 kiểm tra).

### Task 1.3 — Danh sách câu và cuộn
- Goal: `ShadowingSentenceList` dựng toàn bộ `<aside>`, gồm đầu mục, nút «Bản dịch» và danh sách.
- Target files: `shadowing-sentence-list.tsx`, `use-sentence-list-scroll.ts`.
- Steps:
  1. Chuyển nguyên phần `<aside>` của workspace sang component mới; giữ `aria-label`, `aria-current`, số thứ tự, huy hiệu và class trạng thái.
  2. Bỏ `truncate`; câu `text-sm` cho xuống dòng, bản dịch `lang="vi"` `text-xs text-muted-foreground` ngay bên dưới; căn đỉnh hàng.
  3. Cài phần cuộn theo mục Design trong `plan.md`, dùng `prefersReducedMotion` có sẵn ở `hooks/use-scroll-active-tab.ts`.
- Verify: no verification needed (Task 1.4 kiểm tra).

### Task 1.4 — Nối vào workspace
- Goal: workspace dùng component mới và chỉ còn một nút bản dịch.
- Target files: `shadowing-lesson-workspace.tsx`.
- Steps: bỏ state `showTranslation` và dòng `setShowTranslation(false)` trong `resetSentenceUi`; gỡ nút «Nghĩa tiếng Việt»; hiện bản dịch của câu đang luyện theo lựa chọn chung; thay `<aside>` bằng `ShadowingSentenceList`; nới cột danh sách.
- Success criteria: toàn bộ test shadowing xanh, kể cả `shadowing-video-lesson.test.tsx` không sửa.
- Verify: `pnpm --filter @teacher-os/ui exec vitest run src/components/quiz/shadowing` thoát 0; `pnpm --filter @teacher-os/ui check-types` thoát 0; `grep -rn "Nghĩa tiếng Việt" packages/ui/src/components/quiz/shadowing-*.tsx` không ra dòng nào ngoài test khẳng định nút đã mất.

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
