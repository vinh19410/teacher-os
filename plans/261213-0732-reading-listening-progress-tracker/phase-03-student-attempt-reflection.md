---
phase: 3
title: "Phase 3: Shared Quiz Review Slot & Student In-Attempt Reflection"
status: todo
priority: P2
effort: "1d"
dependencies: [1, 2]
---

# Phase 3: Shared Quiz Review Slot & Student In-Attempt Reflection

## Goal

Mở rộng slot hiển thị dùng chung trong `@teacher-os/ui` (`QuizReviewItem` và `QuizMcqManyCard`) và tích hợp thẻ phân tích lỗi sai (`MistakeReflectionCard`) trực tiếp vào màn xem lại bài làm của học viên (`attempt/$attemptId/detail`).

## Key Invariants & Pitfalls

- **Ngoài `<fieldset disabled>`:** Trong `QuizQuestionItem` (`packages/ui/src/components/quiz/quiz-question-item.tsx`) và `QuizMcqManyCard` (`packages/ui/src/components/quiz/quiz-paper.tsx`), `<fieldset disabled={reviewMode}>` chỉ bọc phần chọn đáp án; `QuizReviewItem` và khối review của `QuizMcqManyCard` nằm ngoài fieldset khóa để nút/input trong `reviewFooter` luôn bấm được bình thường.
- **Tương thích `QuizInlineInstruction`:** Các câu điền chỗ trống nằm trong `<details data-testid="quiz-inline-review-details">` mặc định đang đóng. Khi URL có hash `#quiz-q-<N>` (nhảy từ trang `/tracker`) hoặc học viên bật bộ lọc `"Chỉ xem câu sai / chưa chữa"`, phải mở sẵn `<details>` chứa câu mục tiêu để học viên nhìn thấy ngay `MistakeReflectionCard`.
- **Chỉ render trên bài hợp lệ:** Chỉ kích hoạt luồng reflection khi `(skill === "reading" || skill === "listening") && !isShadowing`, và chỉ gắn `reviewFooter` cho câu có `verdict === "wrong" || verdict === "skipped"`.
- **Tận dụng dẫn chứng có sẵn:** Với Reading, gợi ý nút 1 chạm điền trích dẫn từ `question.explanationRefs` (`source === "passage"`) vào ô `Diễn đạt trong bài đọc` giúp học viên tiết kiệm thao tác copy-paste.

## Files to Create / Modify

- Create: `apps/student/src/lib/repos/progress-tracker.ts`
- Create: `apps/student/src/components/quiz/mistake-reflection-card.tsx`
- Create: `apps/student/src/components/quiz/mistake-reflection-card.test.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-review-item.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-paper.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-review-item.test.tsx`
- Modify: `packages/ui/src/components/quiz/quiz-paper.test.tsx`
- Modify: `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx`

## Requirements

- [ ] Thêm prop tùy chọn `reviewFooter?: ReactNode` trên `QuizReviewInfo` và render trong `QuizReviewItem` cũng như theo từng câu sai trong `QuizMcqManyCard`.
- [ ] Tạo repo `apps/student/src/lib/repos/progress-tracker.ts` với React Query queries/mutations cho overview, mistakes, paraphrases, goals và attempt reflections (tự invalidate các query key liên quan sau khi lưu/xóa).
- [ ] Tạo `MistakeReflectionCard` với đầy đủ form phân tích: dropdown `Lý do sai` phân nhóm gợi ý theo dạng bài (`recommendedMistakeReasons`), textarea `Nguyên nhân gốc rễ`, cặp ô `Paraphrase pairs` (chỉ hiện với Reading) kèm chip gợi ý từ `explanationRefs`, khối hiển thị `teacherComment` nếu có, nút `Lưu phân tích` và `Xóa phân tích`.
- [ ] Tích hợp thanh tiến độ chữa lỗi + bộ lọc `"Chỉ xem câu sai / chưa chữa"` + xử lý deep-link `#quiz-q-<N>` vào `AttemptDetailScreen`.

## Tasks & Steps

1. **Mở rộng `packages/ui`:**
   - Thêm `reviewFooter?: ReactNode` vào `QuizReviewInfo` trong `packages/ui/src/components/quiz/quiz-review-item.tsx` và render `{info.reviewFooter}` ở cuối `QuizReviewItem`.
   - Trong `QuizMcqManyCard` (`packages/ui/src/components/quiz/quiz-paper.tsx`), render `review[question.q]?.reviewFooter` dưới mỗi câu sai/bỏ qua trong cụm chọn nhiều đáp án (kèm nhãn số câu để phân biệt rõ giữa các câu trong cùng card).
   - Cập nhật unit test ở `quiz-review-item.test.tsx` và `quiz-paper.test.tsx` xác nhận slot tương tác (click button, nhập input) hoạt động bình thường khi `mode="review"`.
2. **Client repository (`apps/student/src/lib/repos/progress-tracker.ts`):**
   - Khai báo query keys và fetchers chuẩn `fetchJson` (`useStudentProgressTracker`, `useTrackerMistakes`, `useTrackerParaphrases`, `useAttemptReflections`, `useSaveTrackerGoals`, `useSaveMistakeReflection`).
   - Sau mutation thành công, invalidate đồng bộ `["student", "progress-tracker"]` và `["student", "attempt-reflections", attemptId]`.
3. **Component `MistakeReflectionCard` & test:**
   - Có trạng thái thu gọn/mở rộng (`Chưa phân tích` / `Đã phân tích` + badge `GV đã nhận xét`).
   - Nút lưu/xóa gọi mutation, hiển thị trạng thái pending, báo `toast.success` / `toast.error`.
   - Viết test kiểm tra hiển thị nhóm gợi ý Reading vs Listening, ẩn ô Paraphrase ở Listening, điền nhanh chip `explanationRefs`, và hiển thị nhận xét giáo viên.
4. **Tích hợp vào `$attemptId.detail.tsx`:**
   - Thêm banner gọn đầu danh sách câu: tiến độ `k/n câu đã phân tích` + số câu có nhận xét giáo viên + nút toggle lọc câu sai/chưa chữa.
   - Bắt `window.location.hash` (`#quiz-q-<N>`) để tự cuộn, set `currentQuestion` và mở `QuizInlineInstruction` `<details>` nếu câu nằm trong nhóm inline.

## Verification

- `pnpm --filter @teacher-os/ui test`
- `pnpm --filter student test`
- `pnpm check-types`
- `pnpm exec biome check .`
